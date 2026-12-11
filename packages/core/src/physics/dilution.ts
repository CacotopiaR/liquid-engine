/**
 * 稀释率表 —— 模块 B 规范中的 D 值。
 *
 *   D = 0.28  摇酒 Shaken
 *   D = 0.22  搅拌 Stirred
 *   D = 0.15  直饮 / 打气 Built · Carbonated
 *   D = 自定义 Custom
 *
 * 规范只给了三档，但现实吧台还有两个高频场景：
 * - Blended（电动搅拌 / 碎冰）: 冰表面积最大，融水最多 → 0.35
 * - On the rocks（加大冰块直调）: 介于 built 与 stirred 之间 → 0.18
 *
 * 这些是**扩展档位**，默认关闭。开启方式见 `DilutionOptions.strict`，
 * 严格模式下未在规范表中列出的技法一律回退到 built 的 0.15，
 * 保证与 PROMPT_SPECS_ZH 第三种公式完全一致。
 */

import type { Technique } from '@liquid/types';
import { assertRange, safeDivide } from '../utils/numeric';

/** 规范内置稀释率（不可被覆盖） */
export const CANONICAL_DILUTION_RATES: Readonly<Record<'shaken' | 'stirred' | 'built' | 'carbonated', number>> = {
  shaken: 0.28,
  stirred: 0.22,
  built: 0.15,
  carbonated: 0.15,
};

/** 扩展档位（仅在 non-strict 模式下生效） */
export const EXTENDED_DILUTION_RATES: Readonly<Record<'blended' | 'custom', number>> = {
  blended: 0.35,
  custom: 0,
};

/** 稀释率上下限 —— 融水超过 60% 已经是「冰水」了，直接挡住 */
export const MIN_DILUTION = 0;
export const MAX_DILUTION = 0.6;

export interface DilutionOptions {
  /** technique === 'custom' 时的自定义稀释率 0–1 */
  customRate?: number;
  /**
   * 严格模式：只认规范三档，blended 回退到 built(0.15)。
   * 默认 true —— 交付标准要求与规范公式逐位对齐。
   */
  strict?: boolean;
  /** 覆盖技法（如「摇 8 秒」比标准摇 12 秒融水少），0–1 */
  overrideRate?: number;
}

/**
 * 解析稀释率 D。
 *
 * @example
 * resolveDilutionRate('shaken')            // 0.28
 * resolveDilutionRate('custom', { customRate: 0.1 }) // 0.1
 * resolveDilutionRate('stirred', { overrideRate: 0.2 }) // 0.2
 */
export function resolveDilutionRate(technique: Technique, options: DilutionOptions = {}): number {
  const { customRate, strict = true, overrideRate } = options;

  if (overrideRate !== undefined) {
    assertRange(overrideRate, MIN_DILUTION, MAX_DILUTION, 'overrideRate');
    return overrideRate;
  }

  if (technique === 'custom') {
    if (customRate === undefined) {
      throw new RangeError('technique 为 custom 时必须提供 customRate');
    }
    assertRange(customRate, MIN_DILUTION, MAX_DILUTION, 'customRate');
    return customRate;
  }

  const canonical = CANONICAL_DILUTION_RATES[technique as keyof typeof CANONICAL_DILUTION_RATES];
  if (canonical !== undefined) return canonical;

  // 走到这里只剩 blended
  if (strict) return CANONICAL_DILUTION_RATES.built;
  return EXTENDED_DILUTION_RATES.blended;
}

/**
 * 由稀释率反算融水量与最终总量。
 *
 *   V_final = V_raw × (1 + D)
 *   V_water = V_raw × D
 */
export function applyDilution(
  rawVolumeMl: number,
  dilutionRate: number,
): { rawVolumeMl: number; dilutionWaterMl: number; finalVolumeMl: number; dilutionRate: number } {
  assertRange(dilutionRate, MIN_DILUTION, MAX_DILUTION, 'dilutionRate');
  if (!Number.isFinite(rawVolumeMl) || rawVolumeMl < 0) {
    throw new RangeError(`rawVolumeMl 必须是非负有限数，收到 ${rawVolumeMl}`);
  }
  const dilutionWaterMl = rawVolumeMl * dilutionRate;
  return {
    rawVolumeMl,
    dilutionRate,
    dilutionWaterMl,
    finalVolumeMl: rawVolumeMl + dilutionWaterMl,
  };
}

/**
 * 反向推导：想做 V_final 的成品，需要投多少原液？
 *   V_raw = V_final / (1 + D)
 */
export function invertDilution(finalVolumeMl: number, dilutionRate: number): number {
  assertRange(dilutionRate, MIN_DILUTION, MAX_DILUTION, 'dilutionRate');
  return safeDivide(finalVolumeMl, 1 + dilutionRate, 0);
}
