/**
 * 模块 C：Pre-batch 商业放大核心换算。
 *
 * 规范公式：
 *   实际所需投料液体总重量 = 目标生成量 / (1 − 损耗率)
 *
 * 工程化时这里有一个必须讲清楚的细节：
 * 「目标生成量」到底指**成品**（含融水）还是**投料原液**？
 * 这两者相差一个 (1 + D) 的因子，5 L 的 batch 会差 1 升多。
 * 本实现选择：**目标一律指成品**（吧台能倒出去的酒），
 * 因为吧台备料的真实意图永远是「我要出 50 杯 Daiquiri」。
 * 反过来，若你要的是「我要一桶 5 L 的浓缩液」，
 * 用 `waterHandling: 'concentrate'` —— 此时目标就是浓缩液本身。
 */

import type { Ingredient, IngredientIndex, Recipe, ResolvedLocale, WaterHandling } from '@liquid/types';
import { applyDilution, resolveDilutionRate } from '../physics/dilution';
import { computeAbv, computeEthanolWaterContraction } from '../physics/abv';
import { computeBrix, computeTa } from '../physics/concentration';
import { round } from '../utils/numeric';
import { calculateRecipe, WATER_DENSITY } from '../physics/calculate';

/** 损耗率合法区间：> 100% 意味着整批消失 */
export const MIN_YIELD_LOSS = 0;
export const MAX_YIELD_LOSS = 0.95;

export interface ScaleOptions {
  /** 目标杯数 */
  servings: number;
  /** 工艺损耗率 0–1（如奶洗 0.15） */
  yieldLossRate?: number;
  /** 水份处理：A=全预制预融水，B=仅浓缩 */
  waterHandling?: WaterHandling;
  /** 覆盖稀释率（例如改用小冰块摇） */
  overrideDilution?: number;
  /** 输出语言，默认 'zh' */
  locale?: ResolvedLocale;
}

/** 放大后的中间量 */
export interface ScaledAmount {
  ingredientId: string;
  name: string;
  category: string;
  /** 单杯用量 ml */
  perServingMl: number;
  /** 未扣损耗的放大用量 ml */
  scaledMl: number;
  /** 未扣损耗的放大重量 g */
  scaledG: number;
  /** 已扣损耗、真正要称的重量 g */
  weighG: number;
  density: number;
  isWater: boolean;
  note?: string;
}

export interface ScaleResult {
  servings: number;
  /** 单杯成品量 ml（含融水） */
  servingVolumeMl: number;
  /** 目标成品总量 ml */
  targetVolumeMl: number;
  yieldLossRate: number;
  /** 投料放大倍率 = 1 / (1 − 损耗率) */
  scaleFactor: number;
  /** 高酒精度混合时的乙醇-水体积收缩修正系数 */
  volumeContractionFactor: number;
  dilutionRate: number;
  /** 每杯的融水量 ml */
  perServingWaterMl: number;
  waterHandling: WaterHandling;
  amounts: ScaledAmount[];
  totalIngredientG: number;
  dilutionWaterG: number;
  totalBatchWeightG: number;
}

/**
 * 把单杯配方放大成整批投料量。
 */
export function scaleRecipe(
  recipe: Recipe,
  index: IngredientIndex,
  options: ScaleOptions,
): ScaleResult {
  const {
    servings,
    yieldLossRate = 0,
    waterHandling = 'premixed',
    overrideDilution,
    locale = 'zh',
  } = options;
  const isEn = locale === 'en';

  if (!Number.isFinite(servings) || servings <= 0) {
    throw new RangeError(`servings 必须为正数，收到 ${servings}`);
  }
  if (!Number.isFinite(yieldLossRate) || yieldLossRate < MIN_YIELD_LOSS || yieldLossRate > MAX_YIELD_LOSS) {
    throw new RangeError(`yieldLossRate 必须在 ${MIN_YIELD_LOSS}–${MAX_YIELD_LOSS} 之间，收到 ${yieldLossRate}`);
  }

  const dilutionRate = resolveDilutionRate(recipe.technique, {
    customRate: recipe.customDilution,
    overrideRate: overrideDilution,
  });

  // 先按单杯算一遍，拿到基准体积 / 浓度
  const base = calculateRecipe(recipe, index, { overrideRate: overrideDilution, locale });
  const perServingWaterMl = base.liquid.dilutionWaterMl;

  /**
   * 目标成品（选项 A）或 目标浓缩液（选项 B）。
   * 选项 B 时稀释水不进 batch，所以单杯体积就是 raw。
   */
  const servingVolumeMl =
    waterHandling === 'premixed' ? base.liquid.finalVolumeMl : base.liquid.rawVolumeMl;
  const targetVolumeMl = servingVolumeMl * servings;

  const scaleFactor = 1 / (1 - yieldLossRate);

  const amounts: ScaledAmount[] = [];
  for (const line of recipe.lines) {
    const ing: Ingredient | undefined = index.get(line.ingredientId);
    if (!ing) {
      throw new Error(`原料库里找不到 ingredientId="${line.ingredientId}"（配方：${recipe.name}）`);
    }
    const scaledMl = line.volumeMl * servings * scaleFactor;
    const scaledG = scaledMl * ing.density;
    amounts.push({
      ingredientId: ing.id,
      name: isEn ? (ing.nameEn?.trim() || ing.name) : ing.name,
      category: ing.category,
      perServingMl: line.volumeMl,
      scaledMl: round(scaledMl, 2),
      scaledG: round(scaledG, 2),
      weighG: round(scaledG, 1),
      density: ing.density,
      isWater: false,
      note: line.note,
    });
  }

  const totalIngredientG = amounts.reduce((s, a) => s + a.scaledG, 0);

  // 稀释水：选项 A 计入备料单，并按同样倍率放大（水也一起损耗）
  const dilutionWaterG =
    waterHandling === 'premixed'
      ? round(perServingWaterMl * servings * scaleFactor * 1.0, 1)
      : 0;

  if (waterHandling === 'premixed' && dilutionWaterG > 0) {
    amounts.push({
      ingredientId: '__dilution_water__',
      name: isEn ? 'Dilution Water (Pre-diluted)' : '稀释水（预融水）',
      category: 'water',
      perServingMl: round(perServingWaterMl, 2),
      scaledMl: round(perServingWaterMl * servings * scaleFactor, 2),
      scaledG: dilutionWaterG,
      weighG: dilutionWaterG,
      density: 1.0,
      isWater: true,
      note: isEn
        ? 'Ice-melt equivalent; top up with chilled or room-temp filtered water'
        : '冰融水当量，室温 / 冷藏纯水补足',
    });
  }

  return {
    servings,
    servingVolumeMl: round(servingVolumeMl, 2),
    targetVolumeMl: round(targetVolumeMl, 2),
    yieldLossRate,
    scaleFactor: round(scaleFactor, 4),
    volumeContractionFactor: base.liquid.volumeContractionFactor ?? 1,
    dilutionRate,
    perServingWaterMl: round(perServingWaterMl, 2),
    waterHandling,
    amounts,
    totalIngredientG: round(totalIngredientG, 1),
    dilutionWaterG,
    totalBatchWeightG: round(totalIngredientG + dilutionWaterG, 1),
  };
}

/**
 * 按目标总容量（ml）放大 —— 吧台更常说「我要做 5 升」。
 */
export function scaleToVolume(
  recipe: Recipe,
  index: IngredientIndex,
  targetVolumeMl: number,
  options: Omit<ScaleOptions, 'servings'> = {},
): ScaleResult {
  if (!Number.isFinite(targetVolumeMl) || targetVolumeMl <= 0) {
    throw new RangeError(`targetVolumeMl 必须为正数，收到 ${targetVolumeMl}`);
  }
  const waterHandling = options.waterHandling ?? 'premixed';
  const base = calculateRecipe(recipe, index, { overrideRate: options.overrideDilution });
  const perServing =
    waterHandling === 'premixed' ? base.liquid.finalVolumeMl : base.liquid.rawVolumeMl;
  if (!(perServing > 0)) {
    throw new RangeError('配方单杯体积为 0，无法按容量放大');
  }
  return scaleRecipe(recipe, index, { ...options, servings: targetVolumeMl / perServing });
}

export interface BottleScaleTarget {
  /** 核心基酒 ingredientId（必须存在于 recipe.lines 中且单杯用量 > 0） */
  ingredientId: string;
  /** 整瓶数量（如 1 / 2 / 3） */
  bottleCount: number;
  /** 单瓶容量 ml（如 700 / 750 / 1000） */
  bottleSizeMl: number;
}

/**
 * 按核心基酒整瓶数量反推（01-mixology-engine.md 第 2.3 节）。
 *
 * 吧台实操逻辑：
 * 开 `bottleCount` 瓶 `bottleSizeMl` ml 核心基酒全量倒入预调桶（零剩酒），
 * 其余原料与稀释水按比例同步放大，最终实际可出杯数已扣除工艺损耗率：
 *   servings = (bottleCount × bottleSizeMl × (1 − yieldLossRate)) / baseLine.volumeMl
 */
export function scaleToBottles(
  recipe: Recipe,
  index: IngredientIndex,
  bottleTarget: BottleScaleTarget,
  options: Omit<ScaleOptions, 'servings'> = {},
): ScaleResult {
  const { ingredientId, bottleCount, bottleSizeMl } = bottleTarget;
  const yieldLossRate = options.yieldLossRate ?? 0;

  if (!Number.isFinite(bottleCount) || bottleCount <= 0) {
    throw new RangeError(`bottleCount 必须为正数，收到 ${bottleCount}`);
  }
  if (!Number.isFinite(bottleSizeMl) || bottleSizeMl <= 0) {
    throw new RangeError(`bottleSizeMl 必须为正数，收到 ${bottleSizeMl}`);
  }
  if (!Number.isFinite(yieldLossRate) || yieldLossRate < MIN_YIELD_LOSS || yieldLossRate > MAX_YIELD_LOSS) {
    throw new RangeError(`yieldLossRate 必须在 ${MIN_YIELD_LOSS}–${MAX_YIELD_LOSS} 之间，收到 ${yieldLossRate}`);
  }

  const baseVolumePerServing = recipe.lines
    .filter((l) => l.ingredientId === ingredientId)
    .reduce((sum, l) => sum + l.volumeMl, 0);

  if (!(baseVolumePerServing > 0)) {
    throw new RangeError(`配方中找不到有效基酒行 ingredientId="${ingredientId}"，无法按整瓶反推`);
  }

  const totalBaseMl = bottleCount * bottleSizeMl;
  const servings = (totalBaseMl * (1 - yieldLossRate)) / baseVolumePerServing;
  return scaleRecipe(recipe, index, { ...options, servings });
}

/**
 * 选项 B 的浓缩液浓度 —— 出杯时还会加冰稀释，所以这里算的是 batch 本身的 ABV / Brix / TA。
 */
export function batchConcentration(
  recipe: Recipe,
  index: IngredientIndex,
  waterHandling: WaterHandling,
  overrideDilution?: number,
): { abv: number; brix: number; ta: number } {
  const dilutionRate = resolveDilutionRate(recipe.technique, {
    customRate: recipe.customDilution,
    overrideRate: overrideDilution,
  });
  const rawVolume = recipe.lines.reduce((s, l) => s + l.volumeMl, 0);
  const dilution = applyDilution(rawVolume, dilutionRate);
  const nominalVolume = waterHandling === 'premixed' ? dilution.finalVolumeMl : rawVolume;
  const waterWeightG = waterHandling === 'premixed' ? dilution.dilutionWaterMl * WATER_DENSITY : 0;

  const contributions = recipe.lines.map((line) => {
    const ing = index.get(line.ingredientId);
    if (!ing) throw new Error(`原料库里找不到 ingredientId="${line.ingredientId}"`);
    return {
      volumeMl: line.volumeMl,
      density: ing.density,
      abv: ing.abv,
      brix: ing.brix,
      ta: ing.ta,
    };
  });

  const { contractedVolumeMl } = computeEthanolWaterContraction(contributions, nominalVolume);
  const rawWeightG = contributions.reduce((sum, c) => sum + c.volumeMl * c.density, 0);
  const finalWeightG = rawWeightG + waterWeightG;

  return {
    abv: round(computeAbv(contributions, contractedVolumeMl), 2),
    brix: round(computeBrix(contributions, finalWeightG), 2),
    ta: round(computeTa(contributions, finalWeightG), 3),
  };
}
