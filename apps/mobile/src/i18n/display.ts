/**
 * 领域对象与内置种子数据的多语言展示映射层（纯展示函数，不改写持久化数据）。
 *
 * 原则：
 *   - 公开种子 JSON (`data/seeds/*.json`) 保持只读 Schema 不变；
 *   - 英文模式下对未改写的内置种子名称/分类/笔记/SOP 步骤提供自然英文呈现；
 *   - 一旦用户编辑了某条记录的文案，则原样展示用户输入的文本，绝不覆盖用户创作。
 */

import type {
  AromaFamily,
  AromaTagDefinition,
  BalanceVerdict,
  ComponentCategory,
  GlasswareShape,
  Ingredient,
  IngredientCategory,
  IngredientSource,
  IngredientSubCategory,
  ModernTechniqueType,
  PairingSource,
  Recipe,
  RecipeCategory,
  RecipeVariantType,
  ResolvedLocale,
  Technique,
} from '@liquid/types';
import {
  AROMA_FAMILY_LABELS,
  BALANCE_VERDICT_LABELS_EN,
  BALANCE_VERDICT_LABELS_ZH,
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  CATEGORY_SHORT_LABELS_EN,
  CATEGORY_SHORT_LABELS_ZH,
  GLASSWARE_SHAPE_LABELS_EN,
  GLASSWARE_SHAPE_LABELS_ZH,
  INGREDIENT_SOURCE_LABELS,
  MODERN_TECHNIQUE_LABELS_EN,
  MODERN_TECHNIQUE_LABELS_ZH,
  PAIRING_SOURCE_LABELS,
  RECIPE_VARIANT_LABELS_EN,
  RECIPE_VARIANT_LABELS_ZH,
  SUBCATEGORY_LABELS_EN,
  SUBCATEGORY_LABELS_ZH,
  TECHNIQUE_DILUTION_EN,
  TECHNIQUE_DILUTION_ZH,
  TECHNIQUE_LABELS_EN,
  TECHNIQUE_LABELS_ZH,
} from '@liquid/types';

// ———————————————————— 内置种子无损英文展示映射 ————————————————————

const SEED_CATEGORY_NAME_EN: Readonly<Record<string, { zhOriginal: string; en: string }>> = {
  'cat-classic': { zhOriginal: '经典鸡尾酒', en: 'Classic Cocktails' },
  'cat-signature': { zhOriginal: '本店特调', en: 'House Signatures' },
  'cat-syrup': { zhOriginal: '糖浆 / 自制原料', en: 'Syrups & Homemade Prep' },
};

const SEED_SOP_NAME_EN: Readonly<Record<string, string>> = {
  'SOP：简单糖浆 1:1（1 L）': 'SOP: Simple Syrup 1:1 (1 L)',
  'SOP：香茅糖浆（1 L）': 'SOP: Lemongrass Syrup (1 L)',
};

const SEED_RECIPE_NOTES_EN: Readonly<Record<string, string>> = {
  'IBA 经典配方：6:2:1.5': 'IBA classic ratio: 6 : 2 : 1.5',
  '香茅与青柠同属萜烯，是稳定的桥接': 'Lemongrass and lime share terpenes, forming a clean natural bridge.',
  '1:1 是默认比例。要更耐稀释（冰化水多）就改做 2:1 浓糖浆。':
    '1:1 is the baseline ratio. For higher dilution resistance, make a 2:1 rich syrup instead.',
  '香茅不是库存原料，所以写进工序而不是成分表。要按重量称它，先在原料库建一条再回来加进成分。':
    'Fresh lemongrass is noted in the procedure rather than the liquid stock list. To weigh it in the BOM, add it as an ingredient first.',
};

const SEED_LINE_NOTE_EN: Readonly<Record<string, string>> = {
  '2 dash 盐水': '2 dashes saline',
  细砂糖: 'Fine white sugar',
  '热水，加速溶解': 'Hot water to speed dissolution',
};

const SEED_SOP_STEP_EN: Readonly<Record<string, string>> = {
  '水烧至刚沸后离火（继续滚沸会蒸发失量，比例就不准了）。':
    'Bring water just to a boil and remove from heat (continued boiling causes evaporation and shifts the ratio).',
  '倒入细砂糖，搅拌至完全溶解、液体澄清。':
    'Add fine white sugar and stir until completely dissolved and crystal clear.',
  '冷却至室温后装瓶，贴日期标签。': 'Cool to room temperature, bottle, and label with date.',
  '冷藏保存，21 天内用完。': 'Store refrigerated; use within 21 days.',
  '香茅 60 g 拍碎出香（拍裂即可，别切太细，后面要滤）。':
    'Bruise 60 g lemongrass lightly to release aromatics (crush without mincing finely for easier straining).',
  '水 600 ml 加热到 85 ℃。': 'Heat 600 ml water to 85 °C.',
  '下香茅浸 25 min，保持 85 ℃，不要沸腾。':
    'Steep lemongrass for 25 min, holding at 85 °C without boiling.',
  '捞出香茅，加细砂糖 800 g 搅拌至全溶。':
    'Remove lemongrass, add 800 g white sugar, and stir until completely dissolved.',
  '冷却后过滤装瓶，冷藏 30 天内用完。':
    'Cool, strain, bottle, and refrigerate; use within 30 days.',
};

// ———————————————————— 实体名称展示 ————————————————————

export function getIngredientName(
  ing: Pick<Ingredient, 'name' | 'nameEn'>,
  locale: ResolvedLocale,
): string {
  if (locale === 'en') {
    const en = ing.nameEn?.trim();
    if (en && en.length > 0) return en;
  }
  return ing.name;
}

export function getIngredientSubName(
  ing: Pick<Ingredient, 'name' | 'nameEn'>,
  locale: ResolvedLocale,
): string | null {
  if (locale === 'en') {
    return null;
  }
  const en = ing.nameEn?.trim();
  if (en && en.length > 0 && en !== ing.name.trim()) {
    return en;
  }
  return null;
}

export function getCategoryDisplayName(
  cat: Pick<RecipeCategory, 'id' | 'name'>,
  locale: ResolvedLocale,
): string {
  if (locale === 'en') {
    const mapped = SEED_CATEGORY_NAME_EN[cat.id];
    if (mapped && cat.name.trim() === mapped.zhOriginal) {
      return mapped.en;
    }
  }
  return cat.name;
}

export function getSeedSopName(rawName: string, locale: ResolvedLocale): string {
  if (locale === 'en') {
    const mapped = SEED_SOP_NAME_EN[rawName.trim()];
    if (mapped) return mapped;
  }
  return rawName;
}

export function getRecipeNotesDisplay(
  notes: string | undefined,
  locale: ResolvedLocale,
): string | undefined {
  if (!notes) return notes;
  if (locale === 'en') {
    return SEED_RECIPE_NOTES_EN[notes.trim()] ?? notes;
  }
  return notes;
}

export function getLineNoteDisplay(
  note: string | undefined,
  locale: ResolvedLocale,
): string | undefined {
  if (!note) return note;
  if (locale === 'en') {
    return SEED_LINE_NOTE_EN[note.trim()] ?? note;
  }
  return note;
}

export function getSopStepDisplay(step: string, locale: ResolvedLocale): string {
  if (locale === 'en') {
    return SEED_SOP_STEP_EN[step.trim()] ?? step;
  }
  return step;
}

export function getRecipeDisplayTitle(
  recipe: Pick<Recipe, 'id' | 'name'>,
  locale: ResolvedLocale,
): string {
  if (locale === 'en') {
    const sopMapped = SEED_SOP_NAME_EN[recipe.name.trim()];
    if (sopMapped) return sopMapped;
  }
  return recipe.name;
}

// ———————————————————— 枚举标签查找 ————————————————————

export function getCategoryLabel(
  category: ComponentCategory,
  locale: ResolvedLocale,
): string {
  return locale === 'en' ? CATEGORY_LABELS_EN[category] : CATEGORY_LABELS_ZH[category];
}

export function getCategoryShortLabel(
  category: IngredientCategory,
  locale: ResolvedLocale,
): string {
  return locale === 'en' ? CATEGORY_SHORT_LABELS_EN[category] : CATEGORY_SHORT_LABELS_ZH[category];
}

export function getSubCategoryLabel(
  subCategory: IngredientSubCategory,
  locale: ResolvedLocale,
): string {
  return locale === 'en'
    ? SUBCATEGORY_LABELS_EN[subCategory]
    : SUBCATEGORY_LABELS_ZH[subCategory];
}

export function getTechniqueLabel(
  technique: Technique,
  locale: ResolvedLocale,
  compact = false,
): string {
  if (locale === 'en') {
    return TECHNIQUE_LABELS_EN[technique] ?? technique;
  }
  const full = TECHNIQUE_LABELS_ZH[technique] ?? technique;
  return compact ? full.split(' ')[0] ?? full : full;
}

export function getTechniqueDilutionLabel(
  technique: Technique,
  locale: ResolvedLocale,
): string {
  return locale === 'en'
    ? TECHNIQUE_DILUTION_EN[technique]
    : TECHNIQUE_DILUTION_ZH[technique];
}

export function getModernTechniqueLabel(
  technique: ModernTechniqueType,
  locale: ResolvedLocale,
): string {
  return locale === 'en'
    ? MODERN_TECHNIQUE_LABELS_EN[technique]
    : MODERN_TECHNIQUE_LABELS_ZH[technique];
}

export function getVariantTypeLabel(
  variantType: RecipeVariantType,
  locale: ResolvedLocale,
  compact = false,
): string {
  if (locale === 'en') {
    return RECIPE_VARIANT_LABELS_EN[variantType];
  }
  const full = RECIPE_VARIANT_LABELS_ZH[variantType];
  return compact ? full.split(' ')[0] ?? full : full;
}

export function getVerdictLabel(
  verdict: BalanceVerdict,
  locale: ResolvedLocale,
  compact = false,
): string {
  if (locale === 'en') {
    return BALANCE_VERDICT_LABELS_EN[verdict];
  }
  const full = BALANCE_VERDICT_LABELS_ZH[verdict];
  return compact ? full.split(' ')[0] ?? full : full;
}

export function getGlasswareLabel(
  shape: GlasswareShape,
  locale: ResolvedLocale,
): string {
  return locale === 'en' ? GLASSWARE_SHAPE_LABELS_EN[shape] : GLASSWARE_SHAPE_LABELS_ZH[shape];
}

export function getAromaFamilyLabel(
  family: AromaFamily,
  locale: ResolvedLocale,
): string {
  return locale === 'en' ? AROMA_FAMILY_LABELS[family].en : AROMA_FAMILY_LABELS[family].zh;
}

export function getAromaTagLabel(
  def: AromaTagDefinition | undefined,
  fallbackId: string,
  locale: ResolvedLocale,
): string {
  if (!def) return fallbackId;
  return locale === 'en' ? def.en || def.zh || fallbackId : def.zh || def.en || fallbackId;
}

export function getAromaTagNote(
  def: AromaTagDefinition | undefined,
  locale: ResolvedLocale,
): string | undefined {
  if (!def) return undefined;
  return locale === 'en' ? def.noteEn ?? def.noteZh : def.noteZh ?? def.noteEn;
}

export function getIngredientSourceLabel(
  source: IngredientSource,
  locale: ResolvedLocale,
): string {
  return locale === 'en'
    ? INGREDIENT_SOURCE_LABELS[source].en
    : INGREDIENT_SOURCE_LABELS[source].zh;
}

export function getPairingSourceLabel(
  source: PairingSource,
  locale: ResolvedLocale,
): string {
  return locale === 'en' ? PAIRING_SOURCE_LABELS[source].en : PAIRING_SOURCE_LABELS[source].zh;
}
