/**
 * 模块 A：原料与物理化学数据库 —— 领域模型定义
 *
 * 单位约定（全工程统一，不可混用）：
 * - 体积：毫升 ml
 * - 重量：克 g
 * - 酒精度 abv：百分数 0–100（即 40 表示 40% ABV，不是 0.4）
 * - 糖度 brix：百分数 0–100（蔗糖当量，g 蔗糖 / 100 g 溶液）
 * - 总酸 ta：百分数 0–100（以柠檬酸一水合物当量 % w/v 计）
 * - 密度 density：g/ml
 *
 * 注：成本计量模块已按要求移除。原料不再携带价格字段。
 */

/** 原料类别 */
export type ComponentCategory =
  | 'spirit' // 烈酒 / 基酒
  | 'liqueur' // 利口酒
  | 'syrup' // 糖浆
  | 'acid_solution' // 混酸 / 酸液 / 鲜榨果汁
  | 'clarified_juice' // 澄清果汁 / 液体
  | 'bitters' // 苦精
  | 'modifier' // 修饰 / 加味酒
  | 'dairy'; // 乳制品 / 高蛋白植物奶 / 澄清辅料

/** 运行时枚举，用于表单下拉与校验 */
export const COMPONENT_CATEGORIES: readonly ComponentCategory[] = [
  'spirit',
  'liqueur',
  'syrup',
  'acid_solution',
  'clarified_juice',
  'bitters',
  'modifier',
  'dairy',
];

export const CATEGORY_LABELS_ZH: Readonly<Record<ComponentCategory, string>> = {
  spirit: '烈酒 / 基酒',
  liqueur: '利口酒',
  syrup: '糖浆',
  acid_solution: '酸液 / 鲜榨酸',
  clarified_juice: '澄清果汁',
  bitters: '苦精',
  modifier: '修饰酒',
  dairy: '乳制品 / 辅料',
};

export const CATEGORY_LABELS_EN: Readonly<Record<ComponentCategory, string>> = {
  spirit: 'Spirit',
  liqueur: 'Liqueur',
  syrup: 'Syrup',
  acid_solution: 'Acid / Juice',
  clarified_juice: 'Clarified Juice',
  bitters: 'Bitters',
  modifier: 'Modifier',
  dairy: 'Dairy & Clarifiers',
};

/** 家乡味标签（风味图谱用，中英双语见 flavorTags.ts） */
export type AromaTagId = string;

/**
 * 一条风味标签的完整定义（中英双语 + 分子注释）。
 *
 * 设计：标签不再是裸字符串，而是有 id / 中文名 / 英文名 / 所属家族 / 分子注释。
 * 这样 UI 可以双语展示，用户也能自己加标签。
 */
export interface AromaTagDefinition {
  /** 稳定 id，用于图谱连线，如 'limonene' */
  id: AromaTagId;
  /** 英文名，如 'Limonene' */
  en: string;
  /** 中文名，如 '柠檬烯' */
  zh: string;
  /** 所属风味家族 */
  family: AromaFamily;
  /** 中文注释：这个分子闻起来像什么 */
  noteZh?: string;
  /** 英文注释 */
  noteEn?: string;
  /** 是否为用户自定义（自定义标签可删除，内置的不可） */
  isCustom?: boolean;
}

/** 风味家族 */
export type AromaFamily =
  | 'citrus'
  | 'spice'
  | 'herbal'
  | 'floral'
  | 'fruity'
  | 'woody_smoky'
  | 'sweet'
  | 'savory'
  | 'fermented'
  | 'earthy';

export const AROMA_FAMILY_LABELS: Readonly<
  Record<AromaFamily, { zh: string; en: string; color: string }>
> = {
  citrus: { zh: '柑橘', en: 'Citrus', color: '#FFB020' },
  spice: { zh: '香料', en: 'Spice', color: '#E8734A' },
  herbal: { zh: '草本', en: 'Herbal', color: '#3DDC97' },
  floral: { zh: '花香', en: 'Floral', color: '#FF6B9D' },
  fruity: { zh: '果香', en: 'Fruity', color: '#FF9F45' },
  woody_smoky: { zh: '木质烟熏', en: 'Woody & Smoky', color: '#A78BFA' },
  sweet: { zh: '甜香', en: 'Sweet', color: '#F5C26B' },
  savory: { zh: '咸鲜', en: 'Savory', color: '#5B8DEF' },
  fermented: { zh: '发酵', en: 'Fermented', color: '#9B8B7E' },
  earthy: { zh: '泥土', en: 'Earthy', color: '#7A8B5C' },
};

/**
 * 数据来源。
 *
 * 区分「系统给的」和「用户自己建的」，是两件事：
 *   1. 界面上要标注出处，调酒师得知道这条 ABV 是官方标示还是估算；
 *   2. 全局库只读，用户库可改，混在一起会互相覆盖。
 */
export type IngredientSource =
  | 'builtin' // 项目内置种子，手工核对过
  | 'curated' // 针对品牌补充的手工整理数据
  | 'open_food_facts' // Open Food Facts（ODbL 许可）
  | 'wikipedia' // 维基百科条目（CC BY-SA）
  | 'user'; // 用户自建

export const INGREDIENT_SOURCE_LABELS: Readonly<
  Record<IngredientSource, { zh: string; en: string }>
> = {
  builtin: { zh: '内置', en: 'Built-in' },
  curated: { zh: '人工整理', en: 'Curated' },
  open_food_facts: { zh: 'Open Food Facts', en: 'Open Food Facts' },
  wikipedia: { zh: '维基百科', en: 'Wikipedia' },
  user: { zh: '自建', en: 'Custom' },
};

/** 风味标签是怎么来的 —— 便于回溯和纠错 */
export type AromaTagOrigin =
  | 'manual' // 人工填写
  | 'lexicon' // 离线词典分类器
  | 'llm'; // 大模型清洗

/**
 * 溯源信息。
 *
 * 不加这个字段的话，导入上千条数据之后没人说得清哪条能信。
 * 尤其 ABV：官方标示值和一个爬虫猜的值，在配方计算里权重完全不同。
 */
export interface IngredientProvenance {
  source: IngredientSource;
  /** 原始页面或 API 地址，便于复查 */
  sourceUrl?: string;
  /** 数据许可，如 'ODbL-1.0' / 'CC-BY-SA-4.0' */
  license?: string;
  /** 抓取 / 录入日期 ISO 字符串 */
  retrievedAt?: string;
  /**
   * 可信度 0–1。
   * 手工核对 = 1，官方 API 直读 ≈ 0.9，文本推断 ≈ 0.5。
   * UI 对低可信值要显式提醒。
   */
  confidence?: number;
  /** aromaTags 的生成方式 */
  tagOrigin?: AromaTagOrigin;
}

/** 原料（模块 A 核心实体） */
export interface Ingredient {
  id: string;
  /** 原料名称（如：自制香茅糖浆） */
  name: string;
  /** 英文名，便于双语显示与数据对接（可选） */
  nameEn?: string;
  category: ComponentCategory;
  /** 酒精度 0–100 (%) */
  abv: number;
  /** 糖度 0–100 (%)，蔗糖当量 */
  brix: number;
  /** 总酸度 TA %（柠檬酸当量） */
  ta: number;
  /** 液体密度 g/ml，默认 1.0 */
  density: number;
  /** 风味分子 / 香气标签 id 列表（对应 AromaTagDefinition.id） */
  aromaTags: AromaTagId[];
  /** 是否为自制原料 */
  isHomemade: boolean;
  /** 若为自制原料，关联其制作 SOP（Recipe.id） */
  recipeId?: string;

  // —— 扩展字段，全部可选，不填写不影响核心计算 ——
  /**
   * 苦度 0–100（扩展）。
   * 糖与酸描述不了 Campari / 苦精这类原料的平衡感，
   * 该项仅在 `assessBalance` 中用于修正「偏甜」误判。
   */
  bitterness?: number;
  /** 供应商 / 品牌 */
  vendor?: string;
  /** 采购包装规格 ml */
  packSizeMl?: number;
  /** 开瓶 / 制作后保质期（天） */
  shelfLifeDays?: number;
  notes?: string;
  /** 用户自定义原料标记 */
  isCustom?: boolean;

  // —— 溯源与品牌信息（导入数据用） ——
  /** 数据出处、许可与可信度 */
  provenance?: IngredientProvenance;
  /** 商品条码（Open Food Facts 的 code 字段） */
  barcode?: string;
  /** 产地 / 产区，如 'France, Angers' */
  origin?: string;

  // —— 现代工艺与感官安全扩展（02-flavor-sop-schema.md，全部可选向后兼容） ——
  /** pH 值（0–14，用于高酸絮凝风险精确拦截，pH < 3.8 视为高酸） */
  ph?: number;
  /** 过敏原标签（如 ['dairy', 'tree_nuts', 'egg']） */
  allergens?: string[];
  /** 是否为未澄清乳制品或高蛋白植物奶（与高酸混调触发絮凝预警） */
  isUnclarifiedDairy?: boolean;
  /** 可选固有液色（#RRGGBB），用于参数化酒液缩略图光学混色 */
  colorHex?: string;
}

/** 按 id 索引的原料表 */
export type IngredientIndex = ReadonlyMap<string, Ingredient>;

export function isComponentCategory(value: string): value is ComponentCategory {
  return (COMPONENT_CATEGORIES as readonly string[]).includes(value);
}
