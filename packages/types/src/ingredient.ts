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
 * 阶段四分类契约（docs/contracts/ingredient-taxonomy.md）：
 * - 升级为「一级大类（category: IngredientCategory）+ 二级子类（subCategory?: IngredientSubCategory）」两级专业分类体系。
 * - 保留 6 个旧版扁平分类键（LegacyComponentCategory）以保证 v1/v2 导入文件、旧库迁移与既有单测 100% 向后兼容。
 *
 * 注：成本计量模块已按要求移除。原料不再携带价格字段。
 */

/** 阶段四：9 大规范一级专业原料分类 */
export type IngredientCategory =
  | 'spirit' // 烈酒
  | 'liqueur' // 利口酒与开胃酒
  | 'wine_fermented' // 葡萄酒/啤酒/发酵酒
  | 'acid_juice' // 酸味与果汁
  | 'sweetener_syrup' // 甜味剂与糖浆
  | 'bitters_extract' // 苦精/酊剂/风味萃取
  | 'mixer_dairy' // 软饮/茶咖/乳制品
  | 'homemade_prep' // 自制备料（Prep SOP 联动）
  | 'garnish_dry'; // 装饰与干货辅料

/**
 * 阶段一～三旧版扁平分类键（向后兼容保留，迁移与导入期自动映射至两级分类）。
 * @deprecated 请使用两级专业分类 `IngredientCategory` + `IngredientSubCategory`
 */
export type LegacyComponentCategory =
  | 'syrup'
  | 'acid_solution'
  | 'clarified_juice'
  | 'bitters'
  | 'modifier'
  | 'dairy';

/**
 * 原料类别联合类型：同时接受新版 9 大一级分类与旧版 6 个历史键，确保零破坏性升级。
 */
export type ComponentCategory = IngredientCategory | LegacyComponentCategory;

/** 规范 9 大一级分类有序列表（UI 筛选栏、表单选择器、列表分组与校验真源） */
export const INGREDIENT_CATEGORIES: readonly IngredientCategory[] = [
  'spirit',
  'liqueur',
  'wine_fermented',
  'acid_juice',
  'sweetener_syrup',
  'bitters_extract',
  'mixer_dairy',
  'homemade_prep',
  'garnish_dry',
] as const;

/** 旧版历史分类列表（仅用于迁移识别与向后兼容校验） */
export const LEGACY_COMPONENT_CATEGORIES: readonly LegacyComponentCategory[] = [
  'syrup',
  'acid_solution',
  'clarified_juice',
  'bitters',
  'modifier',
  'dairy',
] as const;

/** 运行时一级分类枚举（指向新版 9 大一级专业分类） */
export const COMPONENT_CATEGORIES: readonly IngredientCategory[] = INGREDIENT_CATEGORIES;

/** 二级专业子类枚举 */
export type IngredientSubCategory =
  // 1. 烈酒 (spirit)
  | 'gin'
  | 'whisky'
  | 'rum'
  | 'agave'
  | 'brandy'
  | 'vodka'
  | 'asian_spirit'
  | 'botanical_spirit'
  | 'other_spirit'
  // 2. 利口酒与开胃酒 (liqueur)
  | 'citrus_fruit_liqueur'
  | 'herbal_amaro'
  | 'aperitif_bitter'
  | 'nut_coffee_cream_liqueur'
  | 'floral_spice_liqueur'
  | 'other_liqueur'
  // 3. 葡萄酒/啤酒/发酵酒 (wine_fermented)
  | 'vermouth_aromatized'
  | 'fortified_wine'
  | 'sparkling_wine'
  | 'still_wine'
  | 'sake_rice_wine'
  | 'beer_cider'
  // 4. 酸味与果汁 (acid_juice)
  | 'fresh_citrus'
  | 'fruit_juice'
  | 'clarified_juice'
  | 'acid_solution'
  | 'puree_shrub'
  // 5. 甜味剂与糖浆 (sweetener_syrup)
  | 'simple_rich_syrup'
  | 'flavored_syrup'
  | 'honey_agave_maple'
  | 'solid_sugar'
  | 'jam_cordial'
  // 6. 苦精/酊剂/风味萃取 (bitters_extract)
  | 'aromatic_bitters'
  | 'citrus_herbal_bitters'
  | 'tincture_hydrosol'
  | 'saline_seasoning'
  // 7. 软饮/茶咖/乳制品 (mixer_dairy)
  | 'carbonated_mixer'
  | 'water_ice'
  | 'tea_coffee'
  | 'dairy_cream'
  | 'plant_milk'
  | 'foaming_agent'
  // 8. 自制备料 (homemade_prep)
  | 'house_syrup_cordial'
  | 'house_infusion_wash'
  | 'house_clarified'
  | 'house_acid_saline'
  | 'house_bitters_tincture'
  | 'other_prep'
  // 9. 装饰与干货辅料 (garnish_dry)
  | 'citrus_peel_fresh'
  | 'dried_spice_botanical'
  | 'acid_powder_salt'
  | 'hydrocolloid_additive'
  | 'garnish_other';

/** 一级大类 → 有序二级子类列表 */
export const SUBCATEGORIES_BY_CATEGORY: Readonly<
  Record<IngredientCategory, readonly IngredientSubCategory[]>
> = {
  spirit: [
    'gin',
    'whisky',
    'rum',
    'agave',
    'brandy',
    'vodka',
    'asian_spirit',
    'botanical_spirit',
    'other_spirit',
  ],
  liqueur: [
    'citrus_fruit_liqueur',
    'herbal_amaro',
    'aperitif_bitter',
    'nut_coffee_cream_liqueur',
    'floral_spice_liqueur',
    'other_liqueur',
  ],
  wine_fermented: [
    'vermouth_aromatized',
    'fortified_wine',
    'sparkling_wine',
    'still_wine',
    'sake_rice_wine',
    'beer_cider',
  ],
  acid_juice: [
    'fresh_citrus',
    'fruit_juice',
    'clarified_juice',
    'acid_solution',
    'puree_shrub',
  ],
  sweetener_syrup: [
    'simple_rich_syrup',
    'flavored_syrup',
    'honey_agave_maple',
    'solid_sugar',
    'jam_cordial',
  ],
  bitters_extract: [
    'aromatic_bitters',
    'citrus_herbal_bitters',
    'tincture_hydrosol',
    'saline_seasoning',
  ],
  mixer_dairy: [
    'carbonated_mixer',
    'water_ice',
    'tea_coffee',
    'dairy_cream',
    'plant_milk',
    'foaming_agent',
  ],
  homemade_prep: [
    'house_syrup_cordial',
    'house_infusion_wash',
    'house_clarified',
    'house_acid_saline',
    'house_bitters_tincture',
    'other_prep',
  ],
  garnish_dry: [
    'citrus_peel_fresh',
    'dried_spice_botanical',
    'acid_powder_salt',
    'hydrocolloid_additive',
    'garnish_other',
  ],
};

/** 全部二级子类扁平列表 */
export const INGREDIENT_SUBCATEGORIES: readonly IngredientSubCategory[] =
  INGREDIENT_CATEGORIES.flatMap((cat) => SUBCATEGORIES_BY_CATEGORY[cat]);

/** 二级子类 → 所属一级大类反查表 */
export const SUBCATEGORY_PARENT: Readonly<Record<IngredientSubCategory, IngredientCategory>> =
  Object.fromEntries(
    INGREDIENT_CATEGORIES.flatMap((cat) =>
      SUBCATEGORIES_BY_CATEGORY[cat].map((sub) => [sub, cat]),
    ),
  ) as Readonly<Record<IngredientSubCategory, IngredientCategory>>;

/** 一级分类完整中文标签（兼容旧键回退展示） */
export const CATEGORY_LABELS_ZH: Readonly<Record<ComponentCategory, string>> = {
  spirit: '烈酒',
  liqueur: '利口酒与开胃酒',
  wine_fermented: '葡萄酒 / 啤酒 / 发酵酒',
  acid_juice: '酸味与果汁',
  sweetener_syrup: '甜味剂与糖浆',
  bitters_extract: '苦精 / 酊剂 / 萃取',
  mixer_dairy: '软饮 / 茶咖 / 乳制品',
  homemade_prep: '自制备料',
  garnish_dry: '装饰与干货辅料',
  // Legacy aliases (for graceful rendering of unmigrated records)
  syrup: '甜味剂与糖浆',
  acid_solution: '酸味与果汁',
  clarified_juice: '澄清果汁',
  bitters: '苦精 / 酊剂 / 萃取',
  modifier: '葡萄酒 / 修饰酒',
  dairy: '软饮 / 乳制品 / 辅料',
};

/** 一级分类紧凑中文标签（横向胶囊筛选栏 360px 窄屏友好） */
export const CATEGORY_SHORT_LABELS_ZH: Readonly<Record<IngredientCategory, string>> = {
  spirit: '烈酒',
  liqueur: '利口与开胃',
  wine_fermented: '葡啤发酵',
  acid_juice: '酸味果汁',
  sweetener_syrup: '甜味糖浆',
  bitters_extract: '苦精萃取',
  mixer_dairy: '软饮茶乳',
  homemade_prep: '自制备料',
  garnish_dry: '装饰干货',
};

/** 一级分类紧凑英文标签（横向胶囊筛选栏窄屏友好） */
export const CATEGORY_SHORT_LABELS_EN: Readonly<Record<IngredientCategory, string>> = {
  spirit: 'Spirits',
  liqueur: 'Liqueurs',
  wine_fermented: 'Wine & Beer',
  acid_juice: 'Acids & Juice',
  sweetener_syrup: 'Syrups',
  bitters_extract: 'Bitters',
  mixer_dairy: 'Mixers & Dairy',
  homemade_prep: 'Prep SOP',
  garnish_dry: 'Garnish & Dry',
};

/** 一级分类英文标签（兼容旧键） */
export const CATEGORY_LABELS_EN: Readonly<Record<ComponentCategory, string>> = {
  spirit: 'Spirits',
  liqueur: 'Liqueurs & Aperitifs',
  wine_fermented: 'Wine, Beer & Fermented',
  acid_juice: 'Acids & Juices',
  sweetener_syrup: 'Sweeteners & Syrups',
  bitters_extract: 'Bitters & Extracts',
  mixer_dairy: 'Mixers, Tea & Dairy',
  homemade_prep: 'Homemade Prep (SOP)',
  garnish_dry: 'Garnish & Dry Pantry',
  // Legacy aliases
  syrup: 'Syrups',
  acid_solution: 'Acids & Juices',
  clarified_juice: 'Clarified Juices',
  bitters: 'Bitters',
  modifier: 'Modifiers',
  dairy: 'Dairy & Pantry',
};

/** 二级子类中文标签 */
export const SUBCATEGORY_LABELS_ZH: Readonly<Record<IngredientSubCategory, string>> = {
  gin: '金酒',
  whisky: '威士忌',
  rum: '朗姆酒',
  agave: '龙舌兰与梅斯卡尔',
  brandy: '白兰地与干邑',
  vodka: '伏特加',
  asian_spirit: '白酒与烧酒',
  botanical_spirit: '茴香与草本烈酒',
  other_spirit: '其他烈酒',

  citrus_fruit_liqueur: '柑橘与果味利口酒',
  herbal_amaro: '草本与阿玛罗',
  aperitif_bitter: '苦味开胃酒',
  nut_coffee_cream_liqueur: '坚果 / 咖啡 / 奶油',
  floral_spice_liqueur: '花香与香料利口酒',
  other_liqueur: '其他利口酒',

  vermouth_aromatized: '味美思与加香酒',
  fortified_wine: '雪莉 / 波特 / 马德拉',
  sparkling_wine: '香槟与起泡酒',
  still_wine: '静止葡萄酒',
  sake_rice_wine: '清酒与米酒',
  beer_cider: '啤酒与西打',

  fresh_citrus: '鲜榨柑橘汁',
  fruit_juice: '非柑橘果汁',
  clarified_juice: '澄清果汁',
  acid_solution: '调配酸液',
  puree_shrub: '果泥与果醋',

  simple_rich_syrup: '基础糖浆',
  flavored_syrup: '风味糖浆',
  honey_agave_maple: '蜂蜜 / 龙舌兰 / 枫糖',
  solid_sugar: '结晶糖与干糖',
  jam_cordial: '果酱与康迪尔',

  aromatic_bitters: '芳香苦精',
  citrus_herbal_bitters: '柑橘与草本苦精',
  tincture_hydrosol: '酊剂与花水',
  saline_seasoning: '盐水与调味液',

  carbonated_mixer: '汤力水与碳酸软饮',
  water_ice: '饮用水',
  tea_coffee: '茶饮与咖啡',
  dairy_cream: '乳制品与奶油',
  plant_milk: '植物奶与椰浆',
  foaming_agent: '蛋清与发泡剂',

  house_syrup_cordial: '自制糖浆 / 康迪尔',
  house_infusion_wash: '浸泡酒与脂肪洗',
  house_clarified: '自制澄清 / 奶洗',
  house_acid_saline: '自制酸液 / 盐水',
  house_bitters_tincture: '自制苦精 / 酊剂',
  other_prep: '其他自制备料',

  citrus_peel_fresh: '鲜果皮与鲜草本',
  dried_spice_botanical: '干香料与花茶',
  acid_powder_salt: '酸粉与盐类',
  hydrocolloid_additive: '胶体与澄清添加剂',
  garnish_other: '其他装饰与干货',
};

/** 二级子类英文标签 */
export const SUBCATEGORY_LABELS_EN: Readonly<Record<IngredientSubCategory, string>> = {
  gin: 'Gin',
  whisky: 'Whisky & Whiskey',
  rum: 'Rum & Cachaça',
  agave: 'Tequila & Mezcal',
  brandy: 'Brandy & Cognac',
  vodka: 'Vodka',
  asian_spirit: 'Baijiu & Shochu',
  botanical_spirit: 'Anise & Botanical',
  other_spirit: 'Other Spirits',

  citrus_fruit_liqueur: 'Citrus & Fruit',
  herbal_amaro: 'Herbal & Amaro',
  aperitif_bitter: 'Bitter Aperitif',
  nut_coffee_cream_liqueur: 'Nut, Coffee & Cream',
  floral_spice_liqueur: 'Floral & Spice',
  other_liqueur: 'Other Liqueurs',

  vermouth_aromatized: 'Vermouth & Aromatized',
  fortified_wine: 'Fortified Wine',
  sparkling_wine: 'Sparkling & Champagne',
  still_wine: 'Still Wine',
  sake_rice_wine: 'Sake & Rice Wine',
  beer_cider: 'Beer & Cider',

  fresh_citrus: 'Fresh Citrus',
  fruit_juice: 'Fruit Juice',
  clarified_juice: 'Clarified Juice',
  acid_solution: 'Acid Solution',
  puree_shrub: 'Puree & Shrub',

  simple_rich_syrup: 'Simple & Rich Syrup',
  flavored_syrup: 'Flavored Syrup',
  honey_agave_maple: 'Honey, Agave & Maple',
  solid_sugar: 'Solid Sugars',
  jam_cordial: 'Jams & Cordials',

  aromatic_bitters: 'Aromatic Bitters',
  citrus_herbal_bitters: 'Citrus & Herbal Bitters',
  tincture_hydrosol: 'Tinctures & Hydrosols',
  saline_seasoning: 'Saline & Seasonings',

  carbonated_mixer: 'Carbonated Mixers',
  water_ice: 'Water',
  tea_coffee: 'Tea & Coffee',
  dairy_cream: 'Dairy & Cream',
  plant_milk: 'Plant Milks',
  foaming_agent: 'Foaming Agents',

  house_syrup_cordial: 'House Syrups & Cordials',
  house_infusion_wash: 'Infusions & Fat-Wash',
  house_clarified: 'Clarified & Milk Wash',
  house_acid_saline: 'House Acids & Salines',
  house_bitters_tincture: 'House Bitters & Tinctures',
  other_prep: 'Other Prep',

  citrus_peel_fresh: 'Fresh Peels & Herbs',
  dried_spice_botanical: 'Dried Spices & Tea',
  acid_powder_salt: 'Acid Powders & Salts',
  hydrocolloid_additive: 'Hydrocolloids & Additives',
  garnish_other: 'Other Garnish',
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
  /** 公开种子生命周期标记：废弃时设为 true，禁止硬删除已发布 ID */
  deprecated?: boolean;
  /** 当 deprecated 为 true 时可选指向替代标签 ID */
  replacedBy?: AromaTagId;
  /** 数据来源或口径备注（如公开文献 / 实验室自测） */
  dataSourceNote?: string;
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
  /** 一级专业分类（向后兼容旧键，运行期与迁移期统一规范化为 IngredientCategory） */
  category: ComponentCategory;
  /** 二级专业子类（可选，向后兼容 v1/v2；迁移与新建时自动补齐） */
  subCategory?: IngredientSubCategory;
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
  /** 储存温度与避光条件（如「2–4℃ 密封冷藏」「常温避光」） */
  storageCondition?: string;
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

  // —— 公开种子 ID 生命周期契约（T1-2，全部可选向后兼容） ——
  /** 是否已废弃；公开种子 ID 永不硬删除，淘汰时置为 true */
  deprecated?: boolean;
  /** 若 deprecated 为 true，可选指向替代原料的 Ingredient.id */
  replacedBy?: string;
  /** 数据来源与标称口径说明（如「公开酒厂标称 ABV / 实验室折光仪实测」） */
  dataSourceNote?: string;
}

/** 按 id 索引的原料表 */
export type IngredientIndex = ReadonlyMap<string, Ingredient>;

const CANONICAL_SET = new Set<string>(INGREDIENT_CATEGORIES);
const LEGACY_SET = new Set<string>(LEGACY_COMPONENT_CATEGORIES);
const SUBCATEGORY_SET = new Set<string>(INGREDIENT_SUBCATEGORIES);

/** 是否为新版 9 大规范一级分类 */
export function isIngredientCategory(value: string): value is IngredientCategory {
  return CANONICAL_SET.has(value);
}

/** 是否为旧版历史扁平分类键 */
export function isLegacyComponentCategory(value: string): value is LegacyComponentCategory {
  return LEGACY_SET.has(value);
}

/** 是否为任意合法原料分类（含新版 9 类与旧版 6 类） */
export function isComponentCategory(value: string): value is ComponentCategory {
  return CANONICAL_SET.has(value) || LEGACY_SET.has(value);
}

/** 是否为合法二级专业子类 */
export function isIngredientSubCategory(value: string): value is IngredientSubCategory {
  return SUBCATEGORY_SET.has(value);
}

/** 校验某二级子类是否归属于指定一级大类 */
export function isSubCategoryOf(
  subCategory: string | undefined,
  category: IngredientCategory,
): subCategory is IngredientSubCategory {
  if (!subCategory || !SUBCATEGORY_SET.has(subCategory)) return false;
  return SUBCATEGORY_PARENT[subCategory as IngredientSubCategory] === category;
}
