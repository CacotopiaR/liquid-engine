/**
 * 糖度与酸度计算 —— 模块 B 第 2 节（01-mixology-engine.md 质量分数加权规范）。
 *
 * 物理公式（% w/w 质量分数加权）：
 *   m_i      = v_i × ρ_i
 *   m_sugar  = Σ(m_i × Brix_i / 100)
 *   m_acid   = Σ(m_i × TA_i   / 100)
 *   Brix%    = (m_sugar / M_final) × 100 = Σ(v_i × ρ_i × Brix_i) / M_final
 *   TA%      = (m_acid  / M_final) × 100 = Σ(v_i × ρ_i × TA_i)   / M_final
 *
 * 其中 M_final = Σ(v_i × ρ_i) + V_water × 1.0（g）。
 * 高糖糖浆（如 2:1 富糖浆，ρ ≈ 1.33 g/ml）若直接按体积加权会产生 >30% 糖度低估；
 * 本模块严格先按密度将体积换算为质量再计算糖度与柠檬酸当量酸度。
 * 若调用方未传入 density，默认按 1.0 g/ml 向后兼容。
 */

import { assertRange, safeDivide } from '../utils/numeric';

export interface ConcentrationContribution {
  volumeMl: number;
  /** 0–100 百分数（°Bx，% w/w） */
  brix: number;
  /** 液体密度 g/ml（默认 1.0；高糖糖浆如 2:1 为 1.33） */
  density?: number;
}

export interface AcidityContribution {
  volumeMl: number;
  /** 0–100 百分数（柠檬酸当量 % w/w） */
  ta: number;
  /** 液体密度 g/ml（默认 1.0） */
  density?: number;
}

function validateDensity(density: number | undefined): number {
  const rho = density ?? 1.0;
  if (!Number.isFinite(rho) || rho <= 0) {
    throw new RangeError(`density 必须为正数，收到 ${rho}`);
  }
  return rho;
}

/** 成品糖度 Brix %（质量分数 % w/w） */
export function computeBrix(contributions: readonly ConcentrationContribution[], finalWeightG: number): number {
  if (!(finalWeightG > 0)) return 0;
  let sugarWeighted = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.brix, 0, 100, 'brix');
    const rho = validateDensity(c.density);
    sugarWeighted += c.volumeMl * rho * c.brix;
  }
  return safeDivide(sugarWeighted, finalWeightG, 0);
}

/** 成品总酸度 TA %（柠檬酸当量质量分数 % w/w） */
export function computeTa(contributions: readonly AcidityContribution[], finalWeightG: number): number {
  if (!(finalWeightG > 0)) return 0;
  let acidWeighted = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.ta, 0, 100, 'ta');
    const rho = validateDensity(c.density);
    acidWeighted += c.volumeMl * rho * c.ta;
  }
  return safeDivide(acidWeighted, finalWeightG, 0);
}

/** 糖重 g = Σ(v_i × ρ_i × Brix_i / 100) */
export function sugarGrams(contributions: readonly ConcentrationContribution[], finalWeightG?: number): number {
  if (finalWeightG !== undefined && !(finalWeightG > 0)) return 0;
  let total = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.brix, 0, 100, 'brix');
    const rho = validateDensity(c.density);
    total += (c.volumeMl * rho * c.brix) / 100;
  }
  return total;
}

/** 酸重 g（柠檬酸当量）= Σ(v_i × ρ_i × TA_i / 100) */
export function acidGrams(contributions: readonly AcidityContribution[], finalWeightG?: number): number {
  if (finalWeightG !== undefined && !(finalWeightG > 0)) return 0;
  let total = 0;
  for (const c of contributions) {
    if (!Number.isFinite(c.volumeMl) || c.volumeMl < 0) {
      throw new RangeError(`volumeMl 必须非负，收到 ${c.volumeMl}`);
    }
    assertRange(c.ta, 0, 100, 'ta');
    const rho = validateDensity(c.density);
    total += (c.volumeMl * rho * c.ta) / 100;
  }
  return total;
}

/**
 * 糖酸比 —— 调酒师口中的「平衡」最常用的单指标。
 * 经典 Sour 落在 4–8 之间；Daiquiri 约 8–10；Lemon Drop 约 12。
 * TA 趋近 0 时返回 Infinity（纯 Spirit Forward）。
 */
export function sugarAcidRatio(brix: number, ta: number): number {
  if (!(ta > 0)) return brix > 0 ? Number.POSITIVE_INFINITY : 0;
  return brix / ta;
}
