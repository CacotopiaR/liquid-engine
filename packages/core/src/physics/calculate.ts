/**
 * 主计算引擎：把一份 Recipe + 原料库 → 完整的 LiquidResult。
 *
 * 这是模块 B 的唯一对外入口。上下两个阶段：
 *   1. 解析（resolve）：逐行查原料，算 ml / g / 贡献量
 *   2. 汇聚（aggregate）：按 V_final 归一，得到 ABV / Brix / TA
 */

import type {
  BalanceScore,
  Ingredient,
  IngredientIndex,
  LiquidResult,
  Recipe,
  ResolvedLine,
} from '@liquid/types';
import { round } from '../utils/numeric';
import { applyDilution, resolveDilutionRate, type DilutionOptions } from './dilution';
import {
  computeAbv,
  computeEthanolWaterContraction,
  estimateCalories,
  standardDrinks,
  totalAlcoholMl,
} from './abv';
import { computeBrix, computeTa, sugarGrams } from './concentration';
import { assessBalance, type BalanceOptions } from './balance';
import { detectCurdlingRisk } from './curdling';

/** 水：融冰水与稀释水的水分 */
export const WATER_DENSITY = 1.0;

export interface CalculateOptions extends DilutionOptions {
  /** 平衡判定：手动指定基准线（一般不用，自动分族更准） */
  balanceBenchmark?: BalanceOptions['benchmark'];
  /** 是否抛错于缺失原料，默认 true */
  strictIngredients?: boolean;
  /** 若配方关联了现代工艺 SOP，传入以便精准识别奶洗澄清等工艺 */
  sopRecipe?: Recipe;
}

export interface CalculateResult {
  liquid: LiquidResult;
  balance: BalanceScore;
  /** 缺失的原料 id（strictIngredients: false 时会被收集） */
  missingIngredientIds: string[];
}

/**
 * 计算一杯配方。
 *
 * @throws {Error} 原料缺失且 strictIngredients 为 true 时
 */
export function calculateRecipe(
  recipe: Recipe,
  index: IngredientIndex,
  options: CalculateOptions = {},
): CalculateResult {
  const { strictIngredients = true } = options;
  const dilutionRate = resolveDilutionRate(recipe.technique, {
    customRate: recipe.customDilution,
    strict: options.strict,
    overrideRate: options.overrideRate,
  });

  const missing: string[] = [];
  const lines: (ResolvedLine & { density: number })[] = [];

  for (const line of recipe.lines) {
    const ing = index.get(line.ingredientId);
    if (!ing) {
      if (strictIngredients) {
        throw new Error(`原料库里找不到 ingredientId="${line.ingredientId}"（配方：${recipe.name}）`);
      }
      missing.push(line.ingredientId);
      continue;
    }
    if (!(line.volumeMl >= 0)) {
      throw new RangeError(`配方行 ${ing.name} 的 volumeMl 必须非负，收到 ${line.volumeMl}`);
    }

    const amountMl = line.volumeMl;
    const weightG = amountMl * ing.density;
    lines.push({
      ingredientId: ing.id,
      name: ing.name,
      ...(ing.nameEn !== undefined ? { nameEn: ing.nameEn } : {}),
      amountMl,
      weightG,
      density: ing.density,
      abv: ing.abv,
      brix: ing.brix,
      ta: ing.ta,
      alcoholMl: amountMl * (ing.abv / 100),
      sugarG: weightG * (ing.brix / 100),
      acidG: weightG * (ing.ta / 100),
    });
  }

  const rawVolumeMl = lines.reduce((s, l) => s + l.amountMl, 0);
  const { finalVolumeMl: nominalFinalVolumeMl, dilutionWaterMl } = applyDilution(rawVolumeMl, dilutionRate);

  const contributions = lines.map((l) => ({ volumeMl: l.amountMl, abv: l.abv }));
  const { contractionFactor, contractedVolumeMl } = computeEthanolWaterContraction(
    contributions,
    nominalFinalVolumeMl,
  );
  const finalVolumeMl = contractedVolumeMl;

  // 重量：各行按密度换算为克，融水密度 1.0 g/ml
  const rawWeightG = lines.reduce((s, l) => s + l.weightG, 0);
  const finalWeightG = rawWeightG + dilutionWaterMl * WATER_DENSITY;

  const abv = computeAbv(contributions, finalVolumeMl);
  const brix = computeBrix(
    lines.map((l) => ({ volumeMl: l.amountMl, brix: l.brix, density: l.density })),
    finalWeightG,
  );
  const ta = computeTa(
    lines.map((l) => ({ volumeMl: l.amountMl, ta: l.ta, density: l.density })),
    finalWeightG,
  );

  const alcoholMl = totalAlcoholMl(contributions);
  const sugar = sugarGrams(
    lines.map((l) => ({ volumeMl: l.amountMl, brix: l.brix, density: l.density })),
    finalWeightG,
  );

  const curdling = detectCurdlingRisk(recipe, index, options.sopRecipe);

  const liquid: LiquidResult = {
    rawVolumeMl: round(rawVolumeMl, 2),
    rawWeightG: round(rawWeightG, 2),
    dilutionRate,
    dilutionWaterMl: round(dilutionWaterMl, 2),
    volumeContractionFactor: round(contractionFactor, 5),
    finalVolumeMl: round(finalVolumeMl, 2),
    finalWeightG: round(finalWeightG, 2),
    calories: round(estimateCalories(alcoholMl, sugar), 1),
    abv: round(abv, 2),
    brix: round(brix, 2),
    ta: round(ta, 3),
    totalAlcoholMl: round(alcoholMl, 2),
    standardDrinks: round(standardDrinks(alcoholMl), 2),
    curdlingRisk: curdling.curdlingRisk,
    ...(curdling.curdlingReason !== undefined ? { curdlingReason: curdling.curdlingReason } : {}),
    lines: lines.map(({ density: _rho, ...l }) => ({
      ...l,
      weightG: round(l.weightG, 2),
      alcoholMl: round(l.alcoholMl, 3),
      sugarG: round(l.sugarG, 3),
      acidG: round(l.acidG, 3),
    })),
  };

  // 苦度加权：配方里带苦精 / 苦味利口酒时传入
  const bitterness = weightedBitterness(lines, index);

  const balance = assessBalance(
    { abv: liquid.abv, brix: liquid.brix, ta: liquid.ta, finalVolumeMl: liquid.finalVolumeMl, bitterness },
    { benchmark: options.balanceBenchmark },
  );

  return { liquid, balance, missingIngredientIds: missing };
}

/** 按体积加权平均苦度（未标注苦度的原料按 0 计） */
export function weightedBitterness(lines: readonly ResolvedLine[], index: IngredientIndex): number {
  const totalMl = lines.reduce((s, l) => s + l.amountMl, 0);
  if (totalMl <= 0) return 0;
  let acc = 0;
  for (const l of lines) {
    const ing: Ingredient | undefined = index.get(l.ingredientId);
    acc += l.amountMl * (ing?.bitterness ?? 0);
  }
  return acc / totalMl;
}

/** 便捷：只要液体结果 */
export function computeLiquid(
  recipe: Recipe,
  index: IngredientIndex,
  options: CalculateOptions = {},
): LiquidResult {
  return calculateRecipe(recipe, index, options).liquid;
}

/** 从数组构建 IngredientIndex */
export function buildIndex(ingredients: readonly Ingredient[]): IngredientIndex {
  return new Map(ingredients.map((i) => [i.id, i]));
}
