/**
 * 备料单生成器 —— 模块 C 的最终出口。
 *
 * 产出一份「吧台拿着就能上秤」的清单：
 *   - 每行都是克（g），不是毫升
 *   - 已经按损耗率放大
 *   - 水源单列，并可选择排除（浓缩 batch）
 *   - 附操作 SOP
 *
 * 注：成本 / COGS 已按要求移除，备料单只关心称重与工艺。
 */

import type {
  BatchTarget,
  IngredientIndex,
  PrepLine,
  PrepSheet,
  Recipe,
  ResolvedLocale,
  WaterHandling,
} from '@liquid/types';
import { TECHNIQUE_LABELS_EN, TECHNIQUE_LABELS_ZH } from '@liquid/types';
import { round } from '../utils/numeric';
import { calculateRecipe } from '../physics/calculate';
import { scaleRecipe, scaleToBottles, scaleToVolume, batchConcentration } from './scale';

export interface GenerateOptions {
  /** 目标：总容量 或 杯数 */
  target: BatchTarget;
  /** 工艺损耗率 0–1，默认 0 */
  yieldLossRate?: number;
  /** 水份处理，默认 premixed（全预制） */
  waterHandling?: WaterHandling;
  /** 覆盖稀释率（例如改用小冰块摇） */
  overrideDilution?: number;
  /** 输出语言，默认 'zh' */
  locale?: ResolvedLocale;
}

/** 工艺损耗经验值，供 UI 预设 */
export const YIELD_LOSS_PRESETS = {
  none: 0,
  milkWash: 0.15,
  supercel: 0.08,
  centrifuge: 0.05,
  iceMelt: 0.03,
} as const;

/**
 * 生成备料单。
 */
export function generatePrepSheet(
  recipe: Recipe,
  index: IngredientIndex,
  options: GenerateOptions,
): PrepSheet {
  const {
    target,
    yieldLossRate = 0,
    waterHandling = 'premixed',
    overrideDilution,
    locale = 'zh',
  } = options;
  const isEn = locale === 'en';
  const techniqueLabels = isEn ? TECHNIQUE_LABELS_EN : TECHNIQUE_LABELS_ZH;

  const scaled =
    target.kind === 'servings'
      ? scaleRecipe(recipe, index, {
          servings: target.servings,
          yieldLossRate,
          waterHandling,
          overrideDilution,
          locale,
        })
      : target.kind === 'volume'
        ? scaleToVolume(recipe, index, target.totalVolumeMl, {
            yieldLossRate,
            waterHandling,
            overrideDilution,
            locale,
          })
        : scaleToBottles(
            recipe,
            index,
            {
              ingredientId: target.ingredientId,
              bottleCount: target.bottleCount,
              bottleSizeMl: target.bottleSizeMl,
            },
            {
              yieldLossRate,
              waterHandling,
              overrideDilution,
              locale,
            },
          );

  const lines: PrepLine[] = scaled.amounts.map((a) => ({
    ingredientId: a.ingredientId,
    name: a.name,
    category: a.category,
    perServingMl: a.perServingMl,
    scaledMl: a.scaledMl,
    scaledG: a.scaledG,
    weighG: a.weighG,
    density: a.density,
    isWater: a.isWater,
    ...(a.note !== undefined ? { note: a.note } : {}),
  }));

  const concentration = batchConcentration(recipe, index, waterHandling, overrideDilution);
  // 按当前批次实际水份模式（concentrate 时稀释率 = 0）评估非理想溶液边界
  const batchLiquid = calculateRecipe(recipe, index, {
    overrideRate: waterHandling === 'concentrate' ? 0 : overrideDilution,
    locale,
  }).liquid;

  const targetIng = target.kind === 'bottle' ? index.get(target.ingredientId) : undefined;
  const targetIngName = isEn
    ? (targetIng?.nameEn?.trim() || targetIng?.name || (target.kind === 'bottle' ? target.ingredientId : ''))
    : (targetIng?.name ?? (target.kind === 'bottle' ? target.ingredientId : ''));

  const targetDescription =
    target.kind === 'servings'
      ? isEn
        ? `${target.servings} drinks × ${round(scaled.servingVolumeMl, 0)} ml`
        : `${target.servings} 杯 × ${round(scaled.servingVolumeMl, 0)} ml`
      : target.kind === 'volume'
        ? isEn
          ? `${round(target.totalVolumeMl / 1000, 2)} L finished`
          : `${round(target.totalVolumeMl / 1000, 2)} L 成品`
        : isEn
          ? `${target.bottleCount} × ${target.bottleSizeMl} ml ${targetIngName}`
          : `${target.bottleCount} 瓶 × ${target.bottleSizeMl} ml ${targetIngName}`;

  return {
    meta: {
      recipeId: recipe.id,
      recipeName: recipe.name,
      targetDescription,
      waterHandling,
      servings: round(scaled.servings, 2),
      servingVolumeMl: scaled.servingVolumeMl,
      targetVolumeMl: scaled.targetVolumeMl,
      yieldLossRate,
      scaleFactor: scaled.scaleFactor,
      volumeContractionFactor: scaled.volumeContractionFactor,
      technique: techniqueLabels[recipe.technique] ?? recipe.technique,
      generatedAt: new Date().toISOString(),
    },
    lines,
    totalIngredientG: scaled.totalIngredientG,
    dilutionWaterG: scaled.dilutionWaterG,
    totalBatchWeightG: scaled.totalBatchWeightG,
    yieldServings: round(scaled.servings, 2),
    finishedAbv: concentration.abv,
    finishedBrix: concentration.brix,
    finishedTa: concentration.ta,
    ...(batchLiquid.physicsAccuracy !== undefined
      ? { physicsAccuracy: batchLiquid.physicsAccuracy }
      : {}),
    instructions: buildInstructions(recipe, scaled, waterHandling, locale),
  };
}

function buildInstructions(
  recipe: Recipe,
  scaled: ReturnType<typeof scaleRecipe>,
  waterHandling: WaterHandling,
  locale: ResolvedLocale = 'zh',
): string[] {
  const steps: string[] = [];
  const isEn = locale === 'en';
  const technique = (isEn ? TECHNIQUE_LABELS_EN : TECHNIQUE_LABELS_ZH)[recipe.technique] ?? recipe.technique;

  if (isEn) {
    steps.push(
      `1. Tare the container to 0 g and weigh each ingredient in order (total net weight ${round(scaled.totalBatchWeightG, 0)} g).`,
    );

    if (waterHandling === 'premixed') {
      steps.push(
        `2. Add ${scaled.dilutionWaterG} g dilution water (${round(scaled.perServingWaterMl, 1)} ml × ${round(scaled.servings, 1)} drinks + loss), stir until homogeneous, and seal.`,
      );
      steps.push('3. Chill at 4 °C for at least 2 hours. Pour straight to serve — no extra ice dilution needed.');
    } else {
      steps.push('2. Concentrate batch — do not add water. Seal and store chilled.');
      steps.push(
        `3. To serve, pour ${round(scaled.servingVolumeMl, 0)} ml concentrate per drink and finish "${technique}" with ice (~${round(scaled.perServingWaterMl, 1)} ml melt/drink).`,
      );
    }

    steps.push(
      `4. Label: ${recipe.name} · ${new Date().toISOString().slice(0, 10)} · ${technique} · Loss ${round(scaled.yieldLossRate * 100, 1)}%.`,
    );
    return steps;
  }

  steps.push(`1. 容器去皮归零，按清单从上到下依次称重（总净重 ${round(scaled.totalBatchWeightG, 0)} g）。`);

  if (waterHandling === 'premixed') {
    steps.push(
      `2. 加入稀释水 ${scaled.dilutionWaterG} g（等效 ${round(scaled.perServingWaterMl, 1)} ml × ${round(scaled.servings, 1)} 杯 + 损耗），搅拌溶解后密封。`,
    );
    steps.push('3. 冷藏 4 ℃ 静置 ≥ 2 小时，出杯时直倒，无需再加冰。');
  } else {
    steps.push('2. 本批次为**无水浓缩**，不加水。密封冷藏保存。');
    steps.push(
      `3. 出品时每杯取 ${round(scaled.servingVolumeMl, 0)} ml 浓缩液，按「${technique}」现场加冰出品（融水 ${round(scaled.perServingWaterMl, 1)} ml/杯）。`,
    );
  }

  steps.push(
    `4. 贴标：${recipe.name} · ${new Date().toISOString().slice(0, 10)} · ${technique} · 损耗 ${round(scaled.yieldLossRate * 100, 1)}%。`,
  );
  return steps;
}