/**
 * 双版本配方理化 Diff 引擎（纯 TypeScript，零 UI/原生依赖）。
 *
 * `diffRecipes(baseRecipe, targetRecipe, engineMetrics?)`：
 *   1. 原料配比变更清单（新增、删除、用量差值与变化百分比、备注/可选标记变更）
 *   2. 调制技法、稀释率、冰型与澄清工艺变化
 *   3. 杯型名称与容量变化
 *   4. 关联 Prep SOP 差异（sopId 变更、投料成分 g/ml 差值、步骤数与内容变更、产出与保质期差值）
 *   5. 关键理化指标差值（ΔABV、ΔBrix、ΔTA、Δ糖酸比、Δ容积、Δ重量、Δ热量、Δ平衡分、絮凝风险变化）
 *   6. 风味标签增删清单
 */

import type {
  PrepComponent,
  PrepComponentDiff,
  Recipe,
  RecipeDiffItemKind,
  RecipeDiffMetricsInput,
  RecipeDiffResult,
  RecipeEngineMetricsSnapshot,
  RecipeGlasswareDiff,
  RecipeLine,
  RecipeLineDiff,
  RecipeMetricsDiff,
  RecipeSopDiff,
  RecipeTechniqueDiff,
} from '@liquid/types';
import { calculateRecipe } from '../physics/calculate';
import { resolveDilutionRate } from '../physics/dilution';
import { round } from '../utils/numeric';
import { resolveRecipeFamilyId, resolveVersionLabel } from '../variants/recipeVariants';

const EPS = 1e-6;

interface AggregatedLine {
  ingredientId: string;
  volumeMl: number;
  note?: string;
  optional?: boolean;
}

interface AggregatedPrep {
  ingredientId: string;
  massG?: number;
  volumeMl?: number;
  note?: string;
}

function normalizeText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function aggregateRecipeLines(lines: readonly RecipeLine[]): Map<string, AggregatedLine> {
  const map = new Map<string, AggregatedLine>();
  for (const line of lines) {
    const existing = map.get(line.ingredientId);
    const note = normalizeText(line.note);
    if (!existing) {
      map.set(line.ingredientId, {
        ingredientId: line.ingredientId,
        volumeMl: line.volumeMl,
        ...(note !== undefined ? { note } : {}),
        ...(line.optional !== undefined ? { optional: line.optional } : {}),
      });
    } else {
      const mergedNote =
        existing.note && note && existing.note !== note
          ? `${existing.note}; ${note}`
          : (existing.note ?? note);
      map.set(line.ingredientId, {
        ingredientId: line.ingredientId,
        volumeMl: existing.volumeMl + line.volumeMl,
        ...(mergedNote !== undefined ? { note: mergedNote } : {}),
        ...(existing.optional !== undefined || line.optional !== undefined
          ? { optional: Boolean(existing.optional) && Boolean(line.optional) }
          : {}),
      });
    }
  }
  return map;
}

function aggregatePrepComponents(components: readonly PrepComponent[]): Map<string, AggregatedPrep> {
  const map = new Map<string, AggregatedPrep>();
  for (const comp of components) {
    const existing = map.get(comp.ingredientId);
    const note = normalizeText(comp.note);
    if (!existing) {
      map.set(comp.ingredientId, {
        ingredientId: comp.ingredientId,
        ...(comp.massG !== undefined ? { massG: comp.massG } : {}),
        ...(comp.volumeMl !== undefined ? { volumeMl: comp.volumeMl } : {}),
        ...(note !== undefined ? { note } : {}),
      });
    } else {
      const massG =
        existing.massG !== undefined || comp.massG !== undefined
          ? (existing.massG ?? 0) + (comp.massG ?? 0)
          : undefined;
      const volumeMl =
        existing.volumeMl !== undefined || comp.volumeMl !== undefined
          ? (existing.volumeMl ?? 0) + (comp.volumeMl ?? 0)
          : undefined;
      const mergedNote =
        existing.note && note && existing.note !== note
          ? `${existing.note}; ${note}`
          : (existing.note ?? note);
      map.set(comp.ingredientId, {
        ingredientId: comp.ingredientId,
        ...(massG !== undefined ? { massG } : {}),
        ...(volumeMl !== undefined ? { volumeMl } : {}),
        ...(mergedNote !== undefined ? { note: mergedNote } : {}),
      });
    }
  }
  return map;
}

function safeDilutionRate(recipe: Recipe): number {
  if (recipe.isHomemadeComponent === true) return 0;
  try {
    return resolveDilutionRate(recipe.technique, { customRate: recipe.customDilution });
  } catch {
    return 0;
  }
}

function resolveName(
  ingredientId: string,
  engineMetrics?: RecipeDiffMetricsInput,
): { name: string; nameEn?: string } {
  const fromIndex = engineMetrics?.ingredientIndex?.get(ingredientId);
  if (fromIndex) {
    return {
      name: fromIndex.name,
      ...(fromIndex.nameEn !== undefined ? { nameEn: fromIndex.nameEn } : {}),
    };
  }
  const fromBase = engineMetrics?.base?.liquid.lines.find((l) => l.ingredientId === ingredientId);
  if (fromBase) {
    return {
      name: fromBase.name,
      ...(fromBase.nameEn !== undefined ? { nameEn: fromBase.nameEn } : {}),
    };
  }
  const fromTarget = engineMetrics?.target?.liquid.lines.find((l) => l.ingredientId === ingredientId);
  if (fromTarget) {
    return {
      name: fromTarget.name,
      ...(fromTarget.nameEn !== undefined ? { nameEn: fromTarget.nameEn } : {}),
    };
  }
  return { name: ingredientId };
}

function resolveStepsSignature(recipe: Recipe | undefined): { count: number; signature: string } {
  if (!recipe) return { count: 0, signature: '' };
  if (recipe.structuredSteps && recipe.structuredSteps.length > 0) {
    return {
      count: recipe.structuredSteps.length,
      signature: JSON.stringify(recipe.structuredSteps),
    };
  }
  const plain = recipe.steps ?? [];
  return {
    count: plain.length,
    signature: JSON.stringify(plain),
  };
}

function resolveSnapshot(
  recipe: Recipe,
  provided: RecipeEngineMetricsSnapshot | null | undefined,
  engineMetrics?: RecipeDiffMetricsInput,
): RecipeEngineMetricsSnapshot | null {
  if (provided) return provided;
  if (recipe.isHomemadeComponent === true || recipe.lines.length === 0) return null;
  const index = engineMetrics?.ingredientIndex;
  if (!index) return null;
  try {
    const sopRecipe =
      recipe.sopId !== undefined ? engineMetrics?.recipesById?.get(recipe.sopId) : undefined;
    const computed = calculateRecipe(recipe, index, {
      strictIngredients: false,
      ...(sopRecipe ? { sopRecipe } : {}),
    });
    return { liquid: computed.liquid, balance: computed.balance };
  } catch {
    return null;
  }
}

function computeSugarAcidRatio(snapshot: RecipeEngineMetricsSnapshot): number | null {
  const ta = snapshot.liquid.ta;
  if (!(ta > 0.0001)) return null;
  const fromBalance = snapshot.balance?.sugarAcidRatio;
  if (fromBalance !== undefined && Number.isFinite(fromBalance)) {
    return round(fromBalance, 2);
  }
  const raw = snapshot.liquid.brix / ta;
  return Number.isFinite(raw) ? round(raw, 2) : null;
}

function diffMetrics(
  baseSnap: RecipeEngineMetricsSnapshot | null,
  targetSnap: RecipeEngineMetricsSnapshot | null,
): RecipeMetricsDiff | null {
  if (!baseSnap || !targetSnap) return null;

  const bl = baseSnap.liquid;
  const tl = targetSnap.liquid;

  const baseRatio = computeSugarAcidRatio(baseSnap);
  const targetRatio = computeSugarAcidRatio(targetSnap);
  const deltaRatio =
    baseRatio !== null && targetRatio !== null ? round(targetRatio - baseRatio, 2) : null;

  const baseScore = baseSnap.balance?.balanceScore;
  const targetScore = targetSnap.balance?.balanceScore;
  const balanceScore =
    baseScore !== undefined && targetScore !== undefined
      ? {
          base: round(baseScore, 1),
          target: round(targetScore, 1),
          delta: round(targetScore - baseScore, 1),
        }
      : null;

  const baseVerdict = baseSnap.balance?.verdict;
  const targetVerdict = targetSnap.balance?.verdict;
  const baseCurdlingRisk = bl.curdlingRisk === true;
  const targetCurdlingRisk = tl.curdlingRisk === true;

  return {
    abv: { base: round(bl.abv, 2), target: round(tl.abv, 2), delta: round(tl.abv - bl.abv, 2) },
    brix: { base: round(bl.brix, 2), target: round(tl.brix, 2), delta: round(tl.brix - bl.brix, 2) },
    ta: { base: round(bl.ta, 3), target: round(tl.ta, 3), delta: round(tl.ta - bl.ta, 3) },
    sugarAcidRatio: { base: baseRatio, target: targetRatio, delta: deltaRatio },
    rawVolumeMl: {
      base: round(bl.rawVolumeMl, 2),
      target: round(tl.rawVolumeMl, 2),
      delta: round(tl.rawVolumeMl - bl.rawVolumeMl, 2),
    },
    finalVolumeMl: {
      base: round(bl.finalVolumeMl, 2),
      target: round(tl.finalVolumeMl, 2),
      delta: round(tl.finalVolumeMl - bl.finalVolumeMl, 2),
    },
    finalWeightG: {
      base: round(bl.finalWeightG, 2),
      target: round(tl.finalWeightG, 2),
      delta: round(tl.finalWeightG - bl.finalWeightG, 2),
    },
    dilutionWaterMl: {
      base: round(bl.dilutionWaterMl, 2),
      target: round(tl.dilutionWaterMl, 2),
      delta: round(tl.dilutionWaterMl - bl.dilutionWaterMl, 2),
    },
    calories: {
      base: round(bl.calories, 1),
      target: round(tl.calories, 1),
      delta: round(tl.calories - bl.calories, 1),
    },
    balanceScore,
    ...(baseVerdict !== undefined ? { baseVerdict } : {}),
    ...(targetVerdict !== undefined ? { targetVerdict } : {}),
    verdictChanged: baseVerdict !== targetVerdict,
    baseCurdlingRisk,
    targetCurdlingRisk,
    curdlingRiskChanged: baseCurdlingRisk !== targetCurdlingRisk,
  };
}

function diffPrepComponents(
  baseList: readonly PrepComponent[],
  targetList: readonly PrepComponent[],
  engineMetrics?: RecipeDiffMetricsInput,
): PrepComponentDiff[] {
  const baseMap = aggregatePrepComponents(baseList);
  const targetMap = aggregatePrepComponents(targetList);
  const orderedIds: string[] = [];
  for (const id of baseMap.keys()) orderedIds.push(id);
  for (const id of targetMap.keys()) {
    if (!baseMap.has(id)) orderedIds.push(id);
  }

  return orderedIds.map((ingredientId) => {
    const b = baseMap.get(ingredientId);
    const t = targetMap.get(ingredientId);
    const { name } = resolveName(ingredientId, engineMetrics);

    let kind: RecipeDiffItemKind;
    const deltaMassG =
      b?.massG !== undefined || t?.massG !== undefined
        ? round((t?.massG ?? 0) - (b?.massG ?? 0), 2)
        : null;
    const deltaVolumeMl =
      b?.volumeMl !== undefined || t?.volumeMl !== undefined
        ? round((t?.volumeMl ?? 0) - (b?.volumeMl ?? 0), 2)
        : null;
    const noteChanged = (b?.note ?? '') !== (t?.note ?? '');

    if (!b && t) {
      kind = 'added';
    } else if (b && !t) {
      kind = 'removed';
    } else if (
      (deltaMassG !== null && Math.abs(deltaMassG) > EPS) ||
      (deltaVolumeMl !== null && Math.abs(deltaVolumeMl) > EPS) ||
      noteChanged
    ) {
      kind = 'changed';
    } else {
      kind = 'unchanged';
    }

    return {
      ingredientId,
      name,
      kind,
      ...(b?.massG !== undefined ? { baseMassG: round(b.massG, 2) } : {}),
      ...(t?.massG !== undefined ? { targetMassG: round(t.massG, 2) } : {}),
      deltaMassG,
      ...(b?.volumeMl !== undefined ? { baseVolumeMl: round(b.volumeMl, 2) } : {}),
      ...(t?.volumeMl !== undefined ? { targetVolumeMl: round(t.volumeMl, 2) } : {}),
      deltaVolumeMl,
      ...(b?.note !== undefined ? { baseNote: b.note } : {}),
      ...(t?.note !== undefined ? { targetNote: t.note } : {}),
      noteChanged,
    };
  });
}

function diffSop(
  baseRecipe: Recipe,
  targetRecipe: Recipe,
  engineMetrics?: RecipeDiffMetricsInput,
): RecipeSopDiff {
  const comparingDirectSops =
    baseRecipe.isHomemadeComponent === true || targetRecipe.isHomemadeComponent === true;

  const baseSopId = comparingDirectSops ? baseRecipe.id : normalizeText(baseRecipe.sopId);
  const targetSopId = comparingDirectSops ? targetRecipe.id : normalizeText(targetRecipe.sopId);
  const sopIdChanged = !comparingDirectSops && baseSopId !== targetSopId;

  const baseSop = comparingDirectSops
    ? baseRecipe
    : baseSopId !== undefined
      ? engineMetrics?.recipesById?.get(baseSopId)
      : undefined;
  const targetSop = comparingDirectSops
    ? targetRecipe
    : targetSopId !== undefined
      ? engineMetrics?.recipesById?.get(targetSopId)
      : undefined;

  const prepComponents = diffPrepComponents(
    baseSop?.prepComponents ?? [],
    targetSop?.prepComponents ?? [],
    engineMetrics,
  );
  const prepChanged = prepComponents.some((c) => c.kind !== 'unchanged');

  const baseSteps = resolveStepsSignature(baseSop);
  const targetSteps = resolveStepsSignature(targetSop);
  const stepsChanged = baseSteps.signature !== targetSteps.signature;

  const baseYieldMl = baseSop?.yieldMl;
  const targetYieldMl = targetSop?.yieldMl;
  const deltaYieldMl =
    baseYieldMl !== undefined && targetYieldMl !== undefined
      ? round(targetYieldMl - baseYieldMl, 2)
      : null;
  const yieldChanged = (baseYieldMl ?? null) !== (targetYieldMl ?? null);

  const baseShelfLifeDays = baseSop?.shelfLifeDays;
  const targetShelfLifeDays = targetSop?.shelfLifeDays;
  const deltaShelfLifeDays =
    baseShelfLifeDays !== undefined && targetShelfLifeDays !== undefined
      ? round(targetShelfLifeDays - baseShelfLifeDays, 1)
      : null;
  const shelfChanged = (baseShelfLifeDays ?? null) !== (targetShelfLifeDays ?? null);

  const changed = sopIdChanged || prepChanged || stepsChanged || yieldChanged || shelfChanged;

  return {
    changed,
    ...(baseSopId !== undefined ? { baseSopId } : {}),
    ...(targetSopId !== undefined ? { targetSopId } : {}),
    ...(baseSop?.name !== undefined ? { baseSopName: baseSop.name } : {}),
    ...(targetSop?.name !== undefined ? { targetSopName: targetSop.name } : {}),
    sopIdChanged,
    prepComponents,
    baseStepCount: baseSteps.count,
    targetStepCount: targetSteps.count,
    stepsChanged,
    ...(baseYieldMl !== undefined ? { baseYieldMl } : {}),
    ...(targetYieldMl !== undefined ? { targetYieldMl } : {}),
    deltaYieldMl,
    ...(baseShelfLifeDays !== undefined ? { baseShelfLifeDays } : {}),
    ...(targetShelfLifeDays !== undefined ? { targetShelfLifeDays } : {}),
    deltaShelfLifeDays,
  };
}

/**
 * 对比两份配方（通常为同酒款家族的两个版本），输出结构化配比、技法/杯型、Prep SOP 与理化差值。
 *
 * 签名兼容：
 *   - 仅传 `(baseRecipe, targetRecipe)`：输出配比、技法、杯型、SOP 差异（`metrics: null`）。
 *   - 传入 `engineMetrics.base` / `engineMetrics.target`（预计算结果）：直接计算所有理化差值。
 *   - 传入 `engineMetrics.ingredientIndex`：自动解析原料名并按需调用 `calculateRecipe` 计算理化差值。
 */
export function diffRecipes(
  baseRecipe: Recipe,
  targetRecipe: Recipe,
  engineMetrics?: RecipeDiffMetricsInput,
): RecipeDiffResult {
  const baseSnap = resolveSnapshot(baseRecipe, engineMetrics?.base, engineMetrics);
  const targetSnap = resolveSnapshot(targetRecipe, engineMetrics?.target, engineMetrics);

  const enrichedContext: RecipeDiffMetricsInput = {
    ...engineMetrics,
    ...(baseSnap ? { base: baseSnap } : {}),
    ...(targetSnap ? { target: targetSnap } : {}),
  };

  // 1. 原料配比 Diff
  const baseLines = aggregateRecipeLines(baseRecipe.lines);
  const targetLines = aggregateRecipeLines(targetRecipe.lines);
  const orderedIds: string[] = [];
  for (const id of baseLines.keys()) orderedIds.push(id);
  for (const id of targetLines.keys()) {
    if (!baseLines.has(id)) orderedIds.push(id);
  }

  const lineSummary = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  const lines: RecipeLineDiff[] = orderedIds.map((ingredientId) => {
    const b = baseLines.get(ingredientId);
    const t = targetLines.get(ingredientId);
    const baseVolumeMl = round(b?.volumeMl ?? 0, 2);
    const targetVolumeMl = round(t?.volumeMl ?? 0, 2);
    const deltaVolumeMl = round(targetVolumeMl - baseVolumeMl, 2);
    const deltaPercent =
      baseVolumeMl > EPS ? round((deltaVolumeMl / baseVolumeMl) * 100, 1) : null;
    const noteChanged = (b?.note ?? '') !== (t?.note ?? '');
    const optionalChanged = Boolean(b?.optional) !== Boolean(t?.optional);
    const { name, nameEn } = resolveName(ingredientId, enrichedContext);

    let kind: RecipeDiffItemKind;
    if (!b && t) {
      kind = 'added';
      lineSummary.added += 1;
    } else if (b && !t) {
      kind = 'removed';
      lineSummary.removed += 1;
    } else if (Math.abs(deltaVolumeMl) > EPS || noteChanged || optionalChanged) {
      kind = 'changed';
      lineSummary.changed += 1;
    } else {
      kind = 'unchanged';
      lineSummary.unchanged += 1;
    }

    return {
      ingredientId,
      name,
      ...(nameEn !== undefined ? { nameEn } : {}),
      kind,
      baseVolumeMl,
      targetVolumeMl,
      deltaVolumeMl,
      deltaPercent,
      ...(b?.note !== undefined ? { baseNote: b.note } : {}),
      ...(t?.note !== undefined ? { targetNote: t.note } : {}),
      noteChanged,
      ...(b?.optional !== undefined ? { baseOptional: b.optional } : {}),
      ...(t?.optional !== undefined ? { targetOptional: t.optional } : {}),
      optionalChanged,
    };
  });

  // 2. 技法 / 稀释 / 冰型 / 澄清工艺 Diff
  const baseDilutionRate = round(safeDilutionRate(baseRecipe), 4);
  const targetDilutionRate = round(safeDilutionRate(targetRecipe), 4);
  const deltaDilutionRate = round(targetDilutionRate - baseDilutionRate, 4);
  const techniqueChanged = baseRecipe.technique !== targetRecipe.technique;
  const dilutionChanged = Math.abs(deltaDilutionRate) > EPS;
  const baseIceType = normalizeText(baseRecipe.iceType);
  const targetIceType = normalizeText(targetRecipe.iceType);
  const iceTypeChanged = baseIceType !== targetIceType;
  const clarificationChanged =
    baseRecipe.clarificationMethod !== targetRecipe.clarificationMethod;

  const technique: RecipeTechniqueDiff = {
    changed: techniqueChanged || dilutionChanged || iceTypeChanged || clarificationChanged,
    baseTechnique: baseRecipe.technique,
    targetTechnique: targetRecipe.technique,
    techniqueChanged,
    baseDilutionRate,
    targetDilutionRate,
    deltaDilutionRate,
    dilutionChanged,
    ...(baseIceType !== undefined ? { baseIceType } : {}),
    ...(targetIceType !== undefined ? { targetIceType } : {}),
    iceTypeChanged,
    ...(baseRecipe.clarificationMethod !== undefined
      ? { baseClarificationMethod: baseRecipe.clarificationMethod }
      : {}),
    ...(targetRecipe.clarificationMethod !== undefined
      ? { targetClarificationMethod: targetRecipe.clarificationMethod }
      : {}),
    clarificationChanged,
  };

  // 3. 杯型与容量 Diff
  const baseGlassware = normalizeText(baseRecipe.glassware);
  const targetGlassware = normalizeText(targetRecipe.glassware);
  const glasswareChanged = baseGlassware !== targetGlassware;
  const baseGlasswareMl = baseRecipe.glasswareMl;
  const targetGlasswareMl = targetRecipe.glasswareMl;
  const deltaGlasswareMl =
    baseGlasswareMl !== undefined && targetGlasswareMl !== undefined
      ? round(targetGlasswareMl - baseGlasswareMl, 1)
      : null;
  const glasswareMlChanged = (baseGlasswareMl ?? null) !== (targetGlasswareMl ?? null);

  const glassware: RecipeGlasswareDiff = {
    changed: glasswareChanged || glasswareMlChanged,
    ...(baseGlassware !== undefined ? { baseGlassware } : {}),
    ...(targetGlassware !== undefined ? { targetGlassware } : {}),
    glasswareChanged,
    ...(baseGlasswareMl !== undefined ? { baseGlasswareMl } : {}),
    ...(targetGlasswareMl !== undefined ? { targetGlasswareMl } : {}),
    deltaGlasswareMl,
    glasswareMlChanged,
  };

  // 4. 关联 Prep SOP Diff
  const sop = diffSop(baseRecipe, targetRecipe, enrichedContext);

  // 5. 理化指标 Diff
  const metrics = diffMetrics(baseSnap, targetSnap);

  // 6. 风味标签 Diff
  const baseTagSet = new Set(baseRecipe.aromaTags ?? []);
  const targetTagSet = new Set(targetRecipe.aromaTags ?? []);
  const addedTags = [...targetTagSet].filter((t) => !baseTagSet.has(t));
  const removedTags = [...baseTagSet].filter((t) => !targetTagSet.has(t));
  const unchangedTags = [...baseTagSet].filter((t) => targetTagSet.has(t));

  const hasChanges =
    lineSummary.added > 0 ||
    lineSummary.removed > 0 ||
    lineSummary.changed > 0 ||
    technique.changed ||
    glassware.changed ||
    sop.changed ||
    addedTags.length > 0 ||
    removedTags.length > 0;

  return {
    baseRecipeId: baseRecipe.id,
    targetRecipeId: targetRecipe.id,
    baseName: baseRecipe.name,
    targetName: targetRecipe.name,
    baseVersionLabel: resolveVersionLabel(baseRecipe),
    targetVersionLabel: resolveVersionLabel(targetRecipe),
    ...(baseRecipe.variantType !== undefined ? { baseVariantType: baseRecipe.variantType } : {}),
    ...(targetRecipe.variantType !== undefined
      ? { targetVariantType: targetRecipe.variantType }
      : {}),
    sameFamily: resolveRecipeFamilyId(baseRecipe) === resolveRecipeFamilyId(targetRecipe),
    hasChanges,
    lines,
    lineSummary,
    technique,
    glassware,
    sop,
    metrics,
    aromaTags: {
      added: addedTags,
      removed: removedTags,
      unchanged: unchangedTags,
    },
  };
}
