/**
 * 酒精度与浓度计算。
 *
 *   ABV% = Σ(v_i × ABV_i) / V_final
 *
 * 关键点：分母是 **融水后的总量**，不是投料总量。
 * 这是全项目最容易写错的一行 —— 冰融水把酒精稀释了。
 *
 * 另一种等价写法（供交叉校验）：
 *   ABV% = Σ(v_i × ABV_i) / (V_raw × (1 + D))
 */

import { assertRange, safeDivide } from '../utils/numeric';

/** 触发乙醇-水体积收缩修正的高酒精度门槛（01-mixology-engine.md：> 20% ABV） */
export const HIGH_ABV_CONTRACTION_THRESHOLD = 20;

/**
 * OIML R22 / 20°C 乙醇-水二元体系体积收缩率参考点（abv% -> 分数收缩率 δ）。
 * 物理含义：纯乙醇 + 纯水混合至目标 ABV 时，相对理想体积之和缩小的比例（峰值约 3.65% @ 55% ABV）。
 */
const ETHANOL_WATER_CONTRACTION_TABLE: readonly (readonly [number, number])[] = [
  [0, 0.0],
  [10, 0.0068],
  [20, 0.0165],
  [30, 0.0265],
  [40, 0.034],
  [50, 0.0363],
  [55, 0.0365],
  [60, 0.0355],
  [70, 0.0312],
  [80, 0.024],
  [90, 0.0138],
  [100, 0.0],
];

/**
 * 查表插值获取指定 ABV% 乙醇-水溶液的理想二元体积收缩率 δ(abv) ∈ [0, 0.0365]。
 */
export function ethanolWaterExcessContraction(abvPercent: number): number {
  assertRange(abvPercent, 0, 100, 'abvPercent');
  for (let i = 0; i < ETHANOL_WATER_CONTRACTION_TABLE.length - 1; i += 1) {
    const [a0, d0] = ETHANOL_WATER_CONTRACTION_TABLE[i]!;
    const [a1, d1] = ETHANOL_WATER_CONTRACTION_TABLE[i + 1]!;
    if (abvPercent >= a0 && abvPercent <= a1) {
      const t = (abvPercent - a0) / (a1 - a0);
      return d0 + t * (d1 - d0);
    }
  }
  return 0;
}

/**
 * 计算高酒精度混合（名义 ABV > 20%）的乙醇-水差分体积收缩修正系数。
 *
 * 物理原理：每种输入烈酒本身已经是乙醇-水溶液（已发生过 δ(abv_i) 的收缩），
 * 混合不同 ABV 原料与稀释水时，净新增收缩率为目标混合液收缩率与各组分体积加权收缩率之差：
 *   netContraction = max(0, δ(nominalAbv) - Σ(v_i × δ(abv_i)) / V_nominal)
 *   contractionFactor = 1 - netContraction
 *
 * - 当名义 ABV ≤ 20% 时不启用修正（返回 1.0）。
 * - 单一纯原料不加水混合时，净收缩为 0（返回 1.0）。
 * - 高酒精度原酒（如 45%–95%）与水/低度酒混调时，准确反映装瓶体积收缩。
 */
export function computeEthanolWaterContraction(
  contributions: readonly AbvContribution[],
  nominalFinalVolumeMl: number,
): { contractionFactor: number; contractedVolumeMl: number; nominalAbv: number } {
  if (!(nominalFinalVolumeMl > 0)) {
    return { contractionFactor: 1, contractedVolumeMl: 0, nominalAbv: 0 };
  }
  let alcoholMl = 0;
  let preContractedWeighted = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.abv, 0, 100, 'abv');
    alcoholMl += c.volumeMl * (c.abv / 100);
    preContractedWeighted += c.volumeMl * ethanolWaterExcessContraction(c.abv);
  }

  const nominalAbv = safeDivide(alcoholMl, nominalFinalVolumeMl, 0) * 100;
  if (nominalAbv <= HIGH_ABV_CONTRACTION_THRESHOLD) {
    return { contractionFactor: 1, contractedVolumeMl: nominalFinalVolumeMl, nominalAbv };
  }

  const targetDelta = ethanolWaterExcessContraction(Math.min(nominalAbv, 100));
  const initialDelta = safeDivide(preContractedWeighted, nominalFinalVolumeMl, 0);
  const netContraction = Math.max(0, targetDelta - initialDelta);
  const contractionFactor = 1 - netContraction;
  return {
    contractionFactor,
    contractedVolumeMl: nominalFinalVolumeMl * contractionFactor,
    nominalAbv,
  };
}

/** 单条投料的酒精贡献 */
export interface AbvContribution {
  volumeMl: number;
  /** 0–100 的百分数 */
  abv: number;
}

/**
 * 计算成品酒精度。
 *
 * @param contributions 各投料行
 * @param finalVolumeMl 融水后的成品总量 ml
 * @returns ABV %（0–100）
 */
export function computeAbv(contributions: readonly AbvContribution[], finalVolumeMl: number): number {
  if (!(finalVolumeMl > 0)) return 0;
  let alcoholMl = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.abv, 0, 100, 'abv');
    alcoholMl += c.volumeMl * (c.abv / 100);
  }
  return safeDivide(alcoholMl, finalVolumeMl, 0) * 100;
}

/** 纯酒精体积 ml */
export function totalAlcoholMl(contributions: readonly AbvContribution[]): number {
  return contributions.reduce((sum, c) => sum + c.volumeMl * (c.abv / 100), 0);
}

/**
 * 比重近似（Proof / 密度）—— 用于吧台快速校验。
 * 乙醇密度 0.789 g/ml，水 1.0（20 °C）。
 * 忽略糖分带来的轻微增重，误差 < 2%，够用。
 */
export function estimateSpecificGravity(abv: number, brix = 0): number {
  assertRange(abv, 0, 100, 'abv');
  assertRange(brix, 0, 100, 'brix');
  const ethanolSG = 1 - (abv / 100) * (1 - 0.789);
  return ethanolSG + (brix / 100) * 0.4;
}

/**
 * 标准杯数：1 标准杯 = 10 g 纯酒精（中国居民膳食指南口径）。
 * 欧美常用 14 g（US）或 10 g（UK/AU），此处采用 10 g 并允许覆盖。
 */
export function standardDrinks(alcoholMl: number, gramsPerDrink = 10): number {
  const grams = alcoholMl * 0.789;
  return safeDivide(grams, gramsPerDrink, 0);
}

/**
 * 热量估算 kcal。
 * 酒精 7 kcal/g，糖 4 kcal/g。
 * 忽略酸、蛋白，实测误差约 ±8%，只用于菜单标注。
 */
export function estimateCalories(alcoholMl: number, sugarG: number): number {
  return alcoholMl * 0.789 * 7 + sugarG * 4;
}
