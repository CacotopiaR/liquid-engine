/**
 * 感官絮凝冲突拦截引擎（01-mixology-engine.md 第 3 节）。
 *
 * 强制预警规则：
 * 当配方中同时包含高酸度原料（pH < 3.8 或 TA > 1.5%）与未澄清乳制品/高蛋白植物奶，
 * 且未标注「奶洗澄清（Milk Wash）」工艺时，必须返回 curdlingRisk: true。
 */

import type { Ingredient, IngredientIndex, Recipe, ResolvedLocale } from '@liquid/types';
import { resolveIngredientRef } from '../data/resolveIngredient';

/** 高酸度 pH 阈值：低于此值会迅速使酪蛋白/植物蛋白等电点沉淀 */
export const HIGH_ACID_PH_THRESHOLD = 3.8;

/** 高酸度可滴定酸（TA %）阈值 */
export const HIGH_ACID_TA_THRESHOLD = 1.5;

const CLARIFIED_DAIRY_RE = /clarified|milk\s*wash|milk\s*punch|whey|lactic|澄清|奶洗|乳清|乳酸/i;
const UNCLARIFIED_DAIRY_RE =
  /\b(whole\s*milk|fresh\s*milk|milk|heavy\s*cream|whipping\s*cream|double\s*cream|cream|half\s*and\s*half|yogurt|yoghurt|buttermilk|condensed\s*milk|evaporated\s*milk|oat\s*milk|soy\s*milk|soymilk|almond\s*milk|coconut\s*milk|coconut\s*cream|baileys|irish\s*cream)\b|全脂牛奶|全脂奶|鲜牛奶|鲜奶|牛奶|纯牛奶|淡奶油|稀奶油|鲜奶油|重奶油|动物奶油|奶油利口酒|百利甜|酸奶|炼乳|燕麦奶|豆奶|豆浆|杏仁奶|椰奶|椰浆/i;

export interface CurdlingAssessment {
  curdlingRisk: boolean;
  curdlingReason?: string;
  acidIngredients: string[];
  dairyIngredients: string[];
}

/** 判断原料是否属于高酸度原料（pH < 3.8 或 TA > 1.5%） */
export function isHighAcidIngredient(ing: Ingredient): boolean {
  if (ing.ph !== undefined && Number.isFinite(ing.ph) && ing.ph < HIGH_ACID_PH_THRESHOLD) {
    return true;
  }
  return Number.isFinite(ing.ta) && ing.ta > HIGH_ACID_TA_THRESHOLD;
}

/** 判断原料是否为未澄清乳制品或高蛋白植物奶 */
export function isUnclarifiedDairyIngredient(ing: Ingredient): boolean {
  if (ing.isUnclarifiedDairy === true) return true;
  if (ing.isUnclarifiedDairy === false) return false;

  const combinedText = `${ing.name} ${ing.nameEn ?? ''} ${ing.notes ?? ''}`;
  if (CLARIFIED_DAIRY_RE.test(combinedText)) return false;

  if (ing.category === 'dairy') return true;
  if (ing.subCategory === 'dairy_cream' || ing.subCategory === 'plant_milk') return true;
  if ((ing.allergens ?? []).some((a) => /dairy|milk|soy|乳|奶/i.test(a))) return true;

  return UNCLARIFIED_DAIRY_RE.test(combinedText);
}

/** 判断配方或关联 SOP 是否已明确标注「奶洗澄清（Milk Wash）」工艺 */
export function hasMilkWashClarification(recipe: Recipe, sopRecipe?: Recipe): boolean {
  if (recipe.clarificationMethod === 'clarification_milk') return true;
  if ((recipe.structuredSteps ?? []).some((s) => s.techniqueType === 'clarification_milk')) {
    return true;
  }
  if (sopRecipe) {
    if (sopRecipe.clarificationMethod === 'clarification_milk') return true;
    if ((sopRecipe.structuredSteps ?? []).some((s) => s.techniqueType === 'clarification_milk')) {
      return true;
    }
  }
  return false;
}

/**
 * 评估配方是否存在高酸 + 未澄清乳制品感官絮凝风险。
 */
export function detectCurdlingRisk(
  recipe: Recipe,
  index: IngredientIndex,
  sopRecipe?: Recipe,
  locale: ResolvedLocale = 'zh',
): CurdlingAssessment {
  const acidIngredients: string[] = [];
  const dairyIngredients: string[] = [];

  for (const line of recipe.lines) {
    if (!(line.volumeMl > 0)) continue;
    const resolved = resolveIngredientRef(line.ingredientId, index);
    if (!resolved) continue;
    const ing = resolved.ingredient;
    const displayName = locale === 'en' ? (ing.nameEn?.trim() || ing.name) : ing.name;
    if (isHighAcidIngredient(ing)) {
      acidIngredients.push(displayName);
    }
    if (isUnclarifiedDairyIngredient(ing)) {
      dairyIngredients.push(displayName);
    }
  }

  if (acidIngredients.length === 0 || dairyIngredients.length === 0) {
    return { curdlingRisk: false, acidIngredients, dairyIngredients };
  }

  if (hasMilkWashClarification(recipe, sopRecipe)) {
    return { curdlingRisk: false, acidIngredients, dairyIngredients };
  }

  return {
    curdlingRisk: true,
    curdlingReason:
      locale === 'en'
        ? `Curdling risk: combining high-acid ingredients (${acidIngredients.join(', ')}) directly with unclarified dairy or plant milk (${dairyIngredients.join(', ')}) can curdle proteins. If making a clarified milk punch, mark the clarification method as Milk Wash.`
        : `感官絮凝警告：高酸原料（${acidIngredients.join('、')}）与未澄清乳制品/植物奶（${dairyIngredients.join('、')}）直接混调易产生蛋白结块。若计划制作奶洗澄清，请标注「奶洗澄清（Milk Wash）」工艺。`,
    acidIngredients,
    dairyIngredients,
  };
}
