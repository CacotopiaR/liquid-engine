/**
 * 配方多版本谱系与双版本理化 Diff 契约（阶段二）
 *
 * 注：遵循 docs/DATA_SCHEMA.md 与 packages/types/src/liquid.ts，成本/价格字段已全仓禁用，
 * 理化 Diff 聚焦现有引擎支持的核心指标（ABV / Brix / TA / 糖酸比 / 容积 / 重量 / 热量 / 平衡分 / 絮凝风险）。
 */

import type { IngredientIndex } from './ingredient';
import type { BalanceScore, BalanceVerdict, LiquidResult } from './liquid';
import type { ModernTechniqueType, Recipe, RecipeVariantType, Technique } from './recipe';

/** 配方行或 SOP 投料行的变更类别 */
export type RecipeDiffItemKind = 'added' | 'removed' | 'changed' | 'unchanged';

/** 单个原料投料行对比结果 */
export interface RecipeLineDiff {
  ingredientId: string;
  name: string;
  nameEn?: string;
  kind: RecipeDiffItemKind;
  /** 基准版本用量 ml（新增项为 0） */
  baseVolumeMl: number;
  /** 目标版本用量 ml（删除项为 0） */
  targetVolumeMl: number;
  /** 用量差值 = targetVolumeMl - baseVolumeMl */
  deltaVolumeMl: number;
  /** 相对变化百分比（%）；基准为 0 时为 null */
  deltaPercent: number | null;
  baseNote?: string;
  targetNote?: string;
  noteChanged: boolean;
  baseOptional?: boolean;
  targetOptional?: boolean;
  optionalChanged: boolean;
}

/** 自制原料 / 关联 Prep SOP 投料成分对比结果 */
export interface PrepComponentDiff {
  ingredientId: string;
  name: string;
  kind: RecipeDiffItemKind;
  baseMassG?: number;
  targetMassG?: number;
  deltaMassG: number | null;
  baseVolumeMl?: number;
  targetVolumeMl?: number;
  deltaVolumeMl: number | null;
  baseNote?: string;
  targetNote?: string;
  noteChanged: boolean;
}

/** 调制技法、稀释率、冰型与澄清工艺对比 */
export interface RecipeTechniqueDiff {
  changed: boolean;
  baseTechnique: Technique;
  targetTechnique: Technique;
  techniqueChanged: boolean;
  baseDilutionRate: number;
  targetDilutionRate: number;
  deltaDilutionRate: number;
  dilutionChanged: boolean;
  baseIceType?: string;
  targetIceType?: string;
  iceTypeChanged: boolean;
  baseClarificationMethod?: ModernTechniqueType;
  targetClarificationMethod?: ModernTechniqueType;
  clarificationChanged: boolean;
}

/** 杯型与杯容量对比 */
export interface RecipeGlasswareDiff {
  changed: boolean;
  baseGlassware?: string;
  targetGlassware?: string;
  glasswareChanged: boolean;
  baseGlasswareMl?: number;
  targetGlasswareMl?: number;
  deltaGlasswareMl: number | null;
  glasswareMlChanged: boolean;
}

/** 关联 Prep SOP 差异对比（适用于成品酒关联 sopId 或直接对比两份自制 SOP） */
export interface RecipeSopDiff {
  changed: boolean;
  baseSopId?: string;
  targetSopId?: string;
  baseSopName?: string;
  targetSopName?: string;
  sopIdChanged: boolean;
  prepComponents: PrepComponentDiff[];
  baseStepCount: number;
  targetStepCount: number;
  stepsChanged: boolean;
  baseYieldMl?: number;
  targetYieldMl?: number;
  deltaYieldMl: number | null;
  baseShelfLifeDays?: number;
  targetShelfLifeDays?: number;
  deltaShelfLifeDays: number | null;
}

/** 单个理化数值的基准、目标与差值 */
export interface MetricDelta {
  base: number;
  target: number;
  delta: number;
}

/** 可空理化数值的差值（如糖酸比在 TA=0 时不可用） */
export interface NullableMetricDelta {
  base: number | null;
  target: number | null;
  delta: number | null;
}

/** 双版本理化指标差值 */
export interface RecipeMetricsDiff {
  /** ΔABV（百分点，%） */
  abv: MetricDelta;
  /** ΔBrix（质量分数 °Bx） */
  brix: MetricDelta;
  /** ΔTA（柠檬酸当量 % w/w） */
  ta: MetricDelta;
  /** Δ糖酸比（Brix / TA） */
  sugarAcidRatio: NullableMetricDelta;
  /** Δ原液总容积 ml */
  rawVolumeMl: MetricDelta;
  /** Δ成品总容积 ml（含稀释与收缩修正） */
  finalVolumeMl: MetricDelta;
  /** Δ成品总重量 g */
  finalWeightG: MetricDelta;
  /** Δ融水稀释量 ml */
  dilutionWaterMl: MetricDelta;
  /** Δ热量 kcal */
  calories: MetricDelta;
  /** Δ平衡分（0–100） */
  balanceScore: MetricDelta | null;
  baseVerdict?: BalanceVerdict;
  targetVerdict?: BalanceVerdict;
  verdictChanged: boolean;
  baseCurdlingRisk: boolean;
  targetCurdlingRisk: boolean;
  curdlingRiskChanged: boolean;
}

/** 单侧预计算引擎指标 */
export interface RecipeEngineMetricsSnapshot {
  liquid: LiquidResult;
  balance?: BalanceScore;
}

/** 传给 diffRecipes 的可选理化与上下文参数 */
export interface RecipeDiffMetricsInput {
  /** 已预计算的基准配方理化指标 */
  base?: RecipeEngineMetricsSnapshot | null;
  /** 已预计算的目标配方理化指标 */
  target?: RecipeEngineMetricsSnapshot | null;
  /** 原料索引：用于解析原料名称，并在未传入预计算指标时自动调用 calculateRecipe */
  ingredientIndex?: IngredientIndex;
  /** 配方索引：用于解析成品酒关联的 sopId 对应 SOP 内容 */
  recipesById?: ReadonlyMap<string, Recipe>;
}

/** 双版本完整 Diff 输出 */
export interface RecipeDiffResult {
  baseRecipeId: string;
  targetRecipeId: string;
  baseName: string;
  targetName: string;
  baseVersionLabel: string;
  targetVersionLabel: string;
  baseVariantType?: RecipeVariantType;
  targetVariantType?: RecipeVariantType;
  sameFamily: boolean;
  hasChanges: boolean;
  lines: RecipeLineDiff[];
  lineSummary: {
    added: number;
    removed: number;
    changed: number;
    unchanged: number;
  };
  technique: RecipeTechniqueDiff;
  glassware: RecipeGlasswareDiff;
  sop: RecipeSopDiff;
  metrics: RecipeMetricsDiff | null;
  aromaTags: {
    added: string[];
    removed: string[];
    unchanged: string[];
  };
}

/** 按酒款家族聚合后的版本组（供列表折叠视图与谱系面板使用） */
export interface RecipeFamilyGroup {
  familyId: string;
  /** 家族代表主版本（优先 isCanonical === true，其次根版本，否则首条） */
  canonical: Recipe;
  /** 该家族下的全部版本（已按主版本优先、根版本优先排序） */
  variants: Recipe[];
  variantCount: number;
  isMultiVersion: boolean;
}

/** Fork 派生新版本入参 */
export interface ForkRecipeInput {
  /** 新版本标签（必填，如「House v2」「奶洗实验」） */
  versionLabel: string;
  /** 版本类型 */
  variantType: RecipeVariantType;
  /** 可选自定义名称，默认沿用父版本酒款名 */
  name?: string;
}
