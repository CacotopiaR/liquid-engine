/**
 * 糖酸平衡判定 —— 模块 B 第 2 节的判定层。
 *
 * ⚠️ 这里有一个必须讲清楚的设计取舍：
 *
 * 「糖酸比」只在**含酸的那一类酒**里可比。
 * 一个真实的坑：Manhattan 的糖酸比是 30，Negroni 是 61，Daiquiri 只有 7.4。
 * 如果直接拿比值跟 Daiquiri 比，Negroni 会被判成「严重偏甜」——
 * 但 Negroni 的绝对糖度只有 10 Brix，它根本不甜，它是苦的。
 *
 * 所以本模块**先分族，再比较**：
 *
 *   sour_family     TA ≥ 0.3%  —— Daiquiri / Sour / Margarita / 酸类
 *                   → 按糖酸比判定（这一族糖酸比才有意义）
 *   spirit_forward  TA 低 + ABV ≥ 20%  —— Manhattan / Negroni / Martini
 *                   → 按绝对糖度与酒感判定，糖酸比不参与
 *   highball        ABV < 12%  —— Highball / Spritz
 *                   → 按风味浓度判定（防止「一杯冰水」）
 *   aromatic        其余 —— 味美思主导、低度加味酒
 *                   → 按绝对糖度判定
 *
 * 这套规则是本项目自己的判断，不是行业标准 —— 但它能避免上面那个明显的误判。
 */

import type { BalanceBenchmark, BalanceScore, BalanceVerdict, ResolvedLocale } from '@liquid/types';
import { CLASSIC_BENCHMARKS } from '@liquid/types';
import { clamp, round } from '../utils/numeric';

/** TA 低于此值视为「无酸」 */
export const TA_FLOOR = 0.05;
/** 进入「含酸族」的 TA 门槛（%） */
export const ACID_FAMILY_THRESHOLD = 0.3;

/** 含酸族的目标糖酸比（Daiquiri 7.42 / Sour 7.85 的中位） */
export const SOUR_TARGET_RATIO = 7.6;

/**
 * 含酸族的对数容差（0.42 ≈ 允许 ratio 落在目标的 0.75× – 1.34× 之间）。
 * 这条线既用于「判平衡」，也用于「判偏酸/偏甜」，所以只有一个常量。
 */
const SOUR_VERDICT_TOLERANCE = 0.42;

/** Spirit Forward 族：糖度超过此值开始觉得甜 */
const SF_SWEET_BRIX = 18;
/** Spirit Forward 族：ABV 超过此值即酒感突出 */
const SF_ABV_THRESHOLD = 22;
/** highball 族：风味强度下限（brix + 2×ta）；G&T 约 5.7，苏打水 0 */
const HIGHBALL_MIN_INTENSITY = 4;
/** Spirit Forward 族：「几乎无糖」的门槛，Martini 量级 */
const SF_DRY_BRIX = 1.0;
/** Spirit Forward 族：「酒感很强」的门槛 */
const SF_STRONG_ABV = 35;

export type DrinkFamily = 'sour_family' | 'spirit_forward' | 'highball' | 'aromatic';

export const FAMILY_LABELS_ZH: Readonly<Record<DrinkFamily, string>> = {
  sour_family: '含酸族（Sour 系）',
  spirit_forward: '烈酒主导（Spirit Forward）',
  highball: '长饮 / Highball',
  aromatic: '加味酒（Aromatic）',
};

export const FAMILY_LABELS_EN: Readonly<Record<DrinkFamily, string>> = {
  sour_family: 'Sour Family',
  spirit_forward: 'Spirit Forward',
  highball: 'Highball / Long',
  aromatic: 'Aromatic',
};

export interface BalanceInput {
  abv: number;
  brix: number;
  ta: number;
  /** 成品总量 ml */
  finalVolumeMl: number;
  /** 苦度 0–100，会压制甜感 —— 不填按 0 处理 */
  bitterness?: number;
}

export interface BalanceOptions {
  /**
   * 手动指定基准线，覆盖自动分族。
   * 一般不用传 —— 除非你想强制用某个经典鸡尾当尺子。
   */
  benchmark?: BalanceBenchmark;
  /** 用于「怎么调」建议的糖浆糖度，默认 65（2:1） */
  syrupBrix?: number;
  /** 用于建议的酸液酸度，默认 10% */
  acidSolutionTa?: number;
  /** 输出语言，默认 'zh' */
  locale?: ResolvedLocale;
}

/** 自动分族 */
export function classifyFamily(input: Pick<BalanceInput, 'abv' | 'brix' | 'ta'>): DrinkFamily {
  if (input.ta >= ACID_FAMILY_THRESHOLD) return 'sour_family';
  if (input.abv < 12) return 'highball';
  if (input.abv >= SF_ABV_THRESHOLD) return 'spirit_forward';
  return 'aromatic';
}

/**
 * 算出「要加多少糖浆 / 酸液」才能回到目标糖酸比。
 *
 * 推导（100 ml 基准，V 在等式两边约掉）：
 *   (sugar + x·B/100) / acid = target   →   x = (target·acid − sugar) × 100 / B
 */
export function suggestAdjustment(
  brix: number,
  ta: number,
  targetRatio: number,
  options: BalanceOptions = {},
): { addSyrupMl: number; addAcidMl: number; note: string } {
  const syrupBrix = options.syrupBrix ?? 65;
  const acidTa = options.acidSolutionTa ?? 10;
  const locale: ResolvedLocale = options.locale ?? 'zh';

  const sugar = (brix / 100) * 100;
  const acid = (ta / 100) * 100;
  const target =
    Number.isFinite(targetRatio) && targetRatio > 0 ? targetRatio : SOUR_TARGET_RATIO;

  if (acid <= 0) {
    return {
      addSyrupMl: 0,
      addAcidMl: 0,
      note:
        locale === 'en'
          ? 'No-acid structure; sugar/acid ratio does not apply. Adjust by flavor intensity and spirit warmth.'
          : '无酸结构，糖酸比不适用；按风味浓度与酒感调整。',
    };
  }

  if (sugar > target * acid) {
    const neededAcid = sugar / target - acid;
    const addAcidMl = (neededAcid * 100) / acidTa;
    return {
      addSyrupMl: 0,
      addAcidMl: round(addAcidMl, 1),
      note:
        locale === 'en'
          ? `Too sweet: add ${round(addAcidMl, 1)} ml of ${acidTa}% acid solution to restore ratio to ${round(target, 1)}`
          : `甜度超出，加 ${round(addAcidMl, 1)} ml ${acidTa}% 酸液可把糖酸比拉回 ${round(target, 1)}`,
    };
  }

  const neededSugar = target * acid - sugar;
  const addSyrupMl = (neededSugar * 100) / syrupBrix;
  return {
    addSyrupMl: round(addSyrupMl, 1),
    addAcidMl: 0,
    note:
      locale === 'en'
        ? `Too sour: add ${round(addSyrupMl, 1)} ml of ${syrupBrix} Brix syrup to restore ratio to ${round(target, 1)}`
        : `酸度超出，加 ${round(addSyrupMl, 1)} ml ${syrupBrix} Brix 糖浆可把糖酸比拉回 ${round(target, 1)}`,
  };
}

/** 含酸族判定 */
function judgeSourFamily(input: BalanceInput, options: BalanceOptions): {
  verdict: BalanceVerdict;
  log2Offset: number;
  benchmarkId: string;
} {
  const ratio = input.brix / Math.max(input.ta, TA_FLOOR);
  const log2Offset = Math.log2(Math.max(ratio, 1e-6) / SOUR_TARGET_RATIO);

  let verdict: BalanceVerdict;
  if (log2Offset < -SOUR_VERDICT_TOLERANCE) verdict = 'too_sour';
  else if (log2Offset > SOUR_VERDICT_TOLERANCE) verdict = 'too_sweet';
  else verdict = 'balanced';

  // 苦味修正：明显带苦的酒不该被判「偏甜」
  if (verdict === 'too_sweet' && (input.bitterness ?? 0) >= 25) verdict = 'balanced';

  void options;
  return { verdict, log2Offset, benchmarkId: 'sour_band' };
}

/** Spirit Forward 族判定 */
function judgeSpiritForward(input: BalanceInput): {
  verdict: BalanceVerdict;
  log2Offset: number;
  benchmarkId: string;
} {
  const sweetOffset = Math.log2(Math.max(input.brix, 1e-3) / SF_SWEET_BRIX);
  let verdict: BalanceVerdict;

  if (input.brix > SF_SWEET_BRIX * 1.6) verdict = 'too_sweet';
  else if (input.brix <= SF_DRY_BRIX && input.abv >= SF_STRONG_ABV) verdict = 'spirit_forward';
  else verdict = 'balanced';

  if (verdict === 'too_sweet' && (input.bitterness ?? 0) >= 25) verdict = 'balanced';

  return { verdict, log2Offset: sweetOffset, benchmarkId: 'spirit_forward_band' };
}

/** highball 族判定 */
function judgeHighball(input: BalanceInput): {
  verdict: BalanceVerdict;
  log2Offset: number;
  benchmarkId: string;
} {
  const intensity = input.brix + input.ta * 2;
  const log2Offset = Math.log2(Math.max(intensity, 1e-3) / 12);
  const verdict: BalanceVerdict = intensity < HIGHBALL_MIN_INTENSITY ? 'watery' : 'balanced';
  return { verdict, log2Offset, benchmarkId: 'highball_band' };
}

/** aromatic 族判定 */
function judgeAromatic(input: BalanceInput): {
  verdict: BalanceVerdict;
  log2Offset: number;
  benchmarkId: string;
} {
  const log2Offset = Math.log2(Math.max(input.brix, 1e-3) / 12);
  let verdict: BalanceVerdict;
  if (input.brix > 26) verdict = 'too_sweet';
  else if (input.brix < 3) verdict = 'too_sour';
  else verdict = 'balanced';
  if (verdict === 'too_sweet' && (input.bitterness ?? 0) >= 25) verdict = 'balanced';
  return { verdict, log2Offset, benchmarkId: 'aromatic_band' };
}

/**
 * 主入口：算平衡指征并给判定。
 */
export function assessBalance(input: BalanceInput, options: BalanceOptions = {}): BalanceScore {
  const family = options.benchmark ? inferFamilyFromBenchmark(options.benchmark) : classifyFamily(input);

  let verdict: BalanceVerdict;
  let log2Offset: number;
  let benchmarkId: string;

  if (options.benchmark) {
    // 强制用指定基准：按糖酸比对齐
    const benchRatio = options.benchmark.brix / Math.max(options.benchmark.ta, TA_FLOOR);
    const ratio = input.brix / Math.max(input.ta, TA_FLOOR);
    log2Offset = Math.log2(Math.max(ratio, 1e-6) / Math.max(benchRatio, 1e-6));
    if (log2Offset < -SOUR_VERDICT_TOLERANCE) verdict = 'too_sour';
    else if (log2Offset > SOUR_VERDICT_TOLERANCE) verdict = 'too_sweet';
    else verdict = 'balanced';
    benchmarkId = options.benchmark.id;
  } else {
    const judged =
      family === 'sour_family'
        ? judgeSourFamily(input, options)
        : family === 'spirit_forward'
          ? judgeSpiritForward(input)
          : family === 'highball'
            ? judgeHighball(input)
            : judgeAromatic(input);
    verdict = judged.verdict;
    log2Offset = judged.log2Offset;
    benchmarkId = judged.benchmarkId;
  }

  // 甜度 / 酸度滑条指数：以 Daiquiri 量级做尺子，方便 UI 画出「你在哪个位置」
  const sweetnessIndex = clamp(50 + 22 * Math.log2(Math.max(input.brix, 1e-3) / 8), 0, 100);
  const sournessIndex = clamp(
    50 + 22 * Math.log2(Math.max(input.ta, TA_FLOOR) / Math.max(CLASSIC_BENCHMARKS.daiquiri.ta, TA_FLOOR)),
    0,
    100,
  );

  const ratio = input.ta > 0 ? input.brix / input.ta : Number.POSITIVE_INFINITY;
  const balanceScore = round(clamp(100 - Math.abs(log2Offset) * 40, 0, 100), 1);

  const adjustment = suggestAdjustment(input.brix, input.ta, SOUR_TARGET_RATIO, options);

  return {
    sugarAcidRatio: Number.isFinite(ratio) ? round(ratio, 2) : Number.POSITIVE_INFINITY,
    sweetnessIndex: round(sweetnessIndex, 1),
    sournessIndex: round(sournessIndex, 1),
    balanceScore,
    verdict,
    benchmarkId,
    advice: buildAdvice(verdict, family, adjustment.note, input, ratio, options.locale ?? 'zh'),
  };
}

function inferFamilyFromBenchmark(b: BalanceBenchmark): DrinkFamily {
  if (b.ta >= ACID_FAMILY_THRESHOLD) return 'sour_family';
  if (b.abv < 12) return 'highball';
  if (b.abv >= SF_ABV_THRESHOLD) return 'spirit_forward';
  return 'aromatic';
}

function buildAdvice(
  verdict: BalanceVerdict,
  family: DrinkFamily,
  adjustmentNote: string,
  input: BalanceInput,
  ratio: number,
  locale: ResolvedLocale = 'zh',
): string {
  if (locale === 'en') {
    const famEn = FAMILY_LABELS_EN[family];
    switch (verdict) {
      case 'too_sour':
        return `[${famEn}] Too sour. ${adjustmentNote}`;
      case 'too_sweet':
        return `[${famEn}] Too sweet. ${adjustmentNote}`;
      case 'spirit_forward':
        return `[${famEn}] Dry, spirit-forward build at ${round(input.abv, 1)}% ABV — intentional style, not unbalanced.`;
      case 'watery':
        return `[${famEn}] Low flavor intensity (Brix ${round(input.brix, 2)}% / TA ${round(input.ta, 2)}%). Reduce dilution or increase pour.`;
      case 'balanced':
      default:
        return `[${famEn}] Balanced. Sugar/acid ratio ${Number.isFinite(ratio) ? round(ratio, 2) : '∞ (no acid)'}, Brix ${round(input.brix, 2)}% / TA ${round(input.ta, 2)}%.`;
    }
  }
  const famZh = FAMILY_LABELS_ZH[family];
  switch (verdict) {
    case 'too_sour':
      return `【${famZh}】偏酸。${adjustmentNote}`;
    case 'too_sweet':
      return `【${famZh}】偏甜。${adjustmentNote}`;
    case 'spirit_forward':
      return `【${famZh}】无糖无酸的纯烈酒结构，${round(input.abv, 1)}% ABV，属设计意图，不是失衡。`;
    case 'watery':
      return `【${famZh}】风味太淡（糖 ${round(input.brix, 2)}% / 酸 ${round(input.ta, 2)}%），减冰或提高投料量。`;
    case 'balanced':
    default:
      return `【${famZh}】平衡。糖酸比 ${Number.isFinite(ratio) ? round(ratio, 2) : '∞（无酸）'}，糖 ${round(input.brix, 2)}% / 酸 ${round(input.ta, 2)}%。`;
  }
}

/** 便捷：按名称取基准线 */
export function benchmarkByName(name: keyof typeof CLASSIC_BENCHMARKS): BalanceBenchmark {
  return CLASSIC_BENCHMARKS[name];
}
