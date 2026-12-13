/**
 * 模块 B 的输出类型：液态物理与酸糖平衡计算结果
 *
 * 注：成本字段已移除。
 */

import type { IngredientResolutionWarning } from './transfer';

/** 单行原料的解析结果 */
export interface ResolvedLine {
  ingredientId: string;
  name: string;
  nameEn?: string;
  amountMl: number;
  /** amountMl × density */
  weightG: number;
  abv: number;
  brix: number;
  ta: number;
  /** 该行贡献的纯酒精体积 ml */
  alcoholMl: number;
  /** 该行贡献的糖重 g */
  sugarG: number;
  /** 该行贡献的酸重 g */
  acidG: number;
  /** 是否由缺失外键自动降级生成的未知占位原料（UI 应标红提示修复） */
  isMissingPlaceholder?: boolean;
  /** 若由已废弃原料 ID 通过 replacedBy 自动重定向，记录原始请求的 ID */
  redirectedFromId?: string;
}

/** 平衡评估状态 */
export type BalanceVerdict =
  | 'too_sour'
  | 'too_sweet'
  | 'balanced'
  | 'spirit_forward'
  | 'watery';

export const BALANCE_VERDICT_LABELS_ZH: Readonly<Record<BalanceVerdict, string>> = {
  too_sour: '偏酸 Too Sour',
  too_sweet: '偏甜 Too Sweet',
  balanced: '完美平衡 Balanced',
  spirit_forward: '酒感突出 Spirit Forward',
  watery: '偏水 Watery',
};

export const BALANCE_VERDICT_LABELS_EN: Readonly<Record<BalanceVerdict, string>> = {
  too_sour: 'Too Sour',
  too_sweet: 'Too Sweet',
  balanced: 'Balanced',
  spirit_forward: 'Spirit Forward',
  watery: 'Watery',
};

/** 平衡指数（0–100，50 为正中） */
export interface BalanceScore {
  /** 糖酸比 = Brix / TA；TA→0 时为 Infinity */
  sugarAcidRatio: number;
  sweetnessIndex: number;
  sournessIndex: number;
  /** 综合平衡分 0–100 */
  balanceScore: number;
  verdict: BalanceVerdict;
  benchmarkId: string;
  /** 人话建议 */
  advice: string;
}

/** 溶液物理体系分类（T3-1 非理想溶液边界诊断） */
export type SolutionRegime =
  | 'ideal_dilute'
  | 'ethanol_water_binary'
  | 'ternary_high_sugar_alcohol'
  | 'extreme_concentration'
  | 'heterogeneous_colloid';

/** 非理想溶液边界预警类型 */
export type PhysicsBoundaryWarningKind =
  | 'high_abv_contraction'
  | 'ternary_ethanol_sugar'
  | 'extreme_abv'
  | 'extreme_brix'
  | 'heterogeneous_suspension'
  | 'density_anomaly';

/** 单条物理模型边界预警 */
export interface PhysicsBoundaryWarning {
  kind: PhysicsBoundaryWarningKind;
  severity: 'info' | 'caution';
  title: string;
  message: string;
  advice: string;
}

/** 理化估算误差带（±绝对值或相对百分比，面向吧台工程复核） */
export interface PhysicsErrorBand {
  /** ABV 估算误差带（± 百分点，如 0.5 表示 ±0.5% ABV） */
  abvMarginPct: number;
  /** Brix 估算误差带（± °Bx） */
  brixMarginPct: number;
  /** 成品总体积相对误差带（± %） */
  volumeMarginPct: number;
  /** 成品总质量相对误差带（± %） */
  weightMarginPct: number;
}

/** 物理模型精度与非理想溶液边界诊断摘要 */
export interface PhysicsAccuracyProfile {
  regime: SolutionRegime;
  /** 中文体系名称（如「理想稀溶液」「乙醇-水二元高醇体系」「乙醇-蔗糖-水三元非理想体系」） */
  label: string;
  /** 是否进入非理想溶液或高误差边界区域 */
  isNonIdeal: boolean;
  errorBand: PhysicsErrorBand;
  warnings: PhysicsBoundaryWarning[];
  /** 一句话面向调酒师的工程校准结论 */
  summary: string;
}

/** 完整计算结果 */
export interface LiquidResult {
  /** 投料原液总量 ml */
  rawVolumeMl: number;
  /** 投料原液总质量 g（按各自密度换算） */
  rawWeightG?: number;
  /** 实际融水稀释率（0–1） */
  dilutionRate: number;
  /** 融水加入量 ml */
  dilutionWaterMl: number;
  /** 乙醇-水体积收缩修正系数（高酒精度 >20% 时 <1.0，否则 1.0） */
  volumeContractionFactor?: number;
  /** 成品总量 ml（含稀释与乙醇-水收缩修正） */
  finalVolumeMl: number;
  /** 成品总重量 g */
  finalWeightG: number;
  /** 成品总热量 kcal */
  calories: number;
  /** 成品 ABV % */
  abv: number;
  /** 成品 Brix %（质量分数 % w/w，基于密度换算） */
  brix: number;
  /** 成品 TA %（柠檬酸当量质量分数 % w/w） */
  ta: number;
  /** 纯酒精总量 ml */
  totalAlcoholMl: number;
  /** 按 10 g 纯酒精 = 1 标准杯折算 */
  standardDrinks: number;
  /** 感官絮凝冲突预警（高酸 + 未澄清乳制品且未标注奶洗澄清） */
  curdlingRisk?: boolean;
  /** 絮凝风险说明与工艺建议 */
  curdlingReason?: string;
  /** 非理想溶液边界诊断与误差带披露（T3-1） */
  physicsAccuracy?: PhysicsAccuracyProfile;
  /** 逐行解析 */
  lines: ResolvedLine[];
  /** 原料外键解析预警（废弃自动重定向、缺失占位降级或环路保护） */
  resolutionWarnings?: IngredientResolutionWarning[];
}
