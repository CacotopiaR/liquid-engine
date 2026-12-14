/**
 * 模块 D：内置风味标签库（中英双语）
 *
 * 分两类：
 *   1. 分子标签 —— 具体香气化合物（柠檬烯 / 丁香酚 / 愈创木酚……）
 *      译名按食品科学 / 化学领域标准，括号内注明异名与旧称。
 *   2. 描述标签 —— 无法归到单一分子的风味描述（热带水果 / 烟熏 / 咸鲜……）
 *
 * 用户可以通过 UI 添加自己的标签，存在数据库里，与内置标签合并使用。
 */

import type { AromaFamily, AromaTagDefinition } from '@liquid/types';

/** 内置标签（不可删除，可被用户扩展） */
export const BUILTIN_AROMA_TAGS: readonly AromaTagDefinition[] = [
  // ═══════════════ 柑橘 Citrus ═══════════════
  { id: 'limonene', en: 'Limonene', zh: '柠檬烯', family: 'citrus', noteZh: '柑橘皮、松节油气息；冷榨柑橘油主成分', noteEn: 'Citrus peel, turpentine-like; main component of cold-pressed citrus oils' },
  { id: 'citral', en: 'Citral', zh: '柠檬醛', family: 'citrus', noteZh: '浓烈柠檬香气，近似柠檬糖果；香叶醛与橙花醛的混合物', noteEn: 'Intense lemon, lemon-drop; geranial + neral' },
  { id: 'linalool', en: 'Linalool', zh: '芳樟醇', family: 'citrus', noteZh: '花香柑橘、佛手柑，带薰衣草底韵；亦称沉香醇', noteEn: 'Floral citrus, bergamot, lavender undertone' },
  { id: 'terpinene', en: 'Terpinene', zh: '松油烯', family: 'citrus', noteZh: '清新的柠檬、青柠气息；γ-松油烯为柠檬油特征成分', noteEn: 'Fresh lemon-lime; γ-terpinene typical of lemon oil' },
  { id: 'nootkatone', en: 'Nootkatone', zh: '圆柚酮', family: 'citrus', noteZh: '葡萄柚皮、柚子特征香气；亦称诺卡酮', noteEn: 'Grapefruit peel, pomelo; hallmark grapefruit ketone' },
  { id: 'sinensal', en: 'Sinensal', zh: '甜橙醛', family: 'citrus', noteZh: '甜橙、橙汁的关键香气', noteEn: 'Sweet orange, orange-juice key aroma' },
  { id: 'bergapten', en: 'Bergapten', zh: '佛手柑内酯', family: 'citrus', noteZh: '几乎无气味；冷榨柑橘油中的光毒性成分，调酒用精油需注意', noteEn: 'Essentially odorless; phototoxic furanocoumarin' },

  // ═══════════════ 香料 Spice ═══════════════
  { id: 'eugenol', en: 'Eugenol', zh: '丁香酚', family: 'spice', noteZh: '丁香、多香果、辛香暖调；亦称丁香油酚', noteEn: 'Clove, allspice, warm spice' },
  { id: 'cinnamaldehyde', en: 'Cinnamaldehyde', zh: '肉桂醛', family: 'spice', noteZh: '肉桂、桂皮特征香气', noteEn: 'Cinnamon, cassia' },
  { id: 'anethole', en: 'Anethole', zh: '茴香脑', family: 'spice', noteZh: '茴香、甘草、八角甜香', noteEn: 'Anise, licorice, sweet fennel' },
  { id: 'safrole', en: 'Safrole', zh: '黄樟素', family: 'spice', noteZh: '黄樟、沙士根啤酒香气；具肝毒性，部分国家限用', noteEn: 'Sassafras, root-beer; restricted in many countries' },
  { id: 'estragole', en: 'Estragole', zh: '草蒿脑', family: 'spice', noteZh: '龙蒿、罗勒、茴香气息；亦称甲基胡椒酚', noteEn: 'Tarragon, basil, anise-like' },
  { id: 'piperine', en: 'Piperine', zh: '胡椒碱', family: 'spice', noteZh: '黑胡椒辛辣感的来源', noteEn: 'Pungency of black pepper' },
  { id: 'gingerol', en: 'Gingerol', zh: '姜辣素', family: 'spice', noteZh: '生姜的辛辣与辛香；亦称姜醇', noteEn: 'Pungent, spicy fresh ginger' },
  { id: 'shogaol', en: 'Shogaol', zh: '姜烯酚', family: 'spice', noteZh: '干姜、姜粉的辛辣气息', noteEn: 'Dried-ginger pungency' },
  { id: 'cineole', en: '1,8-Cineole', zh: '1,8-桉叶素', family: 'spice', noteZh: '小豆蔻、桉叶、清凉辛香；亦称桉叶油醇', noteEn: 'Cardamom, eucalyptus, cool spicy; eucalyptol' },
  { id: 'myristicin', en: 'Myristicin', zh: '肉豆蔻醚', family: 'spice', noteZh: '肉豆蔻、胡椒、孜然辛香', noteEn: 'Nutmeg, pepper, cumin' },

  // ═══════════════ 草本 Herbal ═══════════════
  { id: 'menthol', en: 'Menthol', zh: '薄荷脑', family: 'herbal', noteZh: '清凉薄荷、留兰香；亦称薄荷醇', noteEn: 'Cooling mint, peppermint' },
  { id: 'menthone', en: 'Menthone', zh: '薄荷酮', family: 'herbal', noteZh: '薄荷、药草清凉香，略带苦感', noteEn: 'Minty, herbaceous, slightly bitter' },
  { id: 'thymol', en: 'Thymol', zh: '百里香酚', family: 'herbal', noteZh: '百里香、抗菌药草酚香；旧称麝香草酚', noteEn: 'Thyme, phenolic herbaceous' },
  { id: 'carvacrol', en: 'Carvacrol', zh: '香芹酚', family: 'herbal', noteZh: '牛至、百里香酚香；是百里香酚的异构体', noteEn: 'Oregano, thyme-like phenolic' },
  { id: 'camphor', en: 'Camphor', zh: '樟脑', family: 'herbal', noteZh: '迷迭香、艾草的清凉樟木香；亦称莰酮', noteEn: 'Rosemary, mugwort, cooling camphoraceous' },
  { id: 'cis3hexenol', en: 'cis-3-Hexenol', zh: '顺-3-己烯醇', family: 'herbal', noteZh: '青草、鲜叶、割草气息；俗称青叶醇', noteEn: 'Fresh cut grass, green leaf' },
  { id: 'hexanal', en: 'Hexanal', zh: '己醛', family: 'herbal', noteZh: '青草、脂肪、未成熟果香', noteEn: 'Green grass, fatty, unripe fruit' },

  // ═══════════════ 花香 Floral ═══════════════
  { id: 'geraniol', en: 'Geraniol', zh: '香叶醇', family: 'floral', noteZh: '玫瑰、天竺葵、柑橘甜香；旧称牻牛儿醇', noteEn: 'Rose, geranium, sweet citrus' },
  { id: 'nerol', en: 'Nerol', zh: '橙花醇', family: 'floral', noteZh: '清甜橙花、玫瑰花香，比香叶醇更轻柔', noteEn: 'Fresh sweet orange-blossom, rose' },
  { id: 'phenylethyl_alcohol', en: '2-Phenylethyl Alcohol', zh: 'β-苯乙醇', family: 'floral', noteZh: '玫瑰主香成分，清甜花香', noteEn: 'Principal rose alcohol' },
  { id: 'jasmone', en: 'Jasmone', zh: '茉莉酮', family: 'floral', noteZh: '茉莉花特征香，带轻微果香茶感', noteEn: 'Jasmine character, fruity tea nuance' },
  { id: 'methyl_jasmonate', en: 'Methyl Jasmonate', zh: '茉莉酸甲酯', family: 'floral', noteZh: '浓郁茉莉、栀子花香；低阈值极强扩散', noteEn: 'Rich jasmine, gardenia' },
  { id: 'alpha_ionone', en: 'α-Ionone', zh: 'α-紫罗兰酮', family: 'floral', noteZh: '紫罗兰、木质花香，略带覆盆子', noteEn: 'Violet, woody floral, raspberry nuance' },
  { id: 'beta_ionone', en: 'β-Ionone', zh: 'β-紫罗兰酮', family: 'floral', noteZh: '紫罗兰、鸢尾、覆盆子甜香；红茶关键香气', noteEn: 'Violet, orris, raspberry; key black-tea aroma' },
  { id: 'indole', en: 'Indole', zh: '吲哚', family: 'floral', noteZh: '茉莉、橙花的白花香，高浓度转为粪臭', noteEn: 'Jasmine at low levels; fecal at high levels' },

  // ═══════════════ 果香 Fruity ═══════════════
  { id: 'isoamyl_acetate', en: 'Isoamyl Acetate', zh: '乙酸异戊酯', family: 'fruity', noteZh: '香蕉、梨、泡泡糖；啤酒与酵母酯香代表', noteEn: 'Banana, pear, bubblegum' },
  { id: 'ethyl_butyrate', en: 'Ethyl Butyrate', zh: '丁酸乙酯', family: 'fruity', noteZh: '菠萝、朗姆、热带果香；亦称酪酸乙酯', noteEn: 'Pineapple, rum, tropical fruit' },
  { id: 'gamma_decalactone', en: 'γ-Decalactone', zh: 'γ-癸内酯', family: 'fruity', noteZh: '桃、杏、奶油果香', noteEn: 'Peach, apricot, creamy fruit' },
  { id: 'furaneol', en: 'Furaneol', zh: '呋喃酮', family: 'fruity', noteZh: '草莓、焦糖、熟果甜香；亦称草莓呋喃酮', noteEn: 'Strawberry, caramel, cooked-fruit' },
  { id: 'mesifurane', en: 'Mesifurane', zh: '呋喃酮甲醚', family: 'fruity', noteZh: '草莓特有甜香，比呋喃酮更偏焦糖熟果', noteEn: 'Strawberry-specific sweet; caramelized fruit' },
  { id: 'hexyl_acetate', en: 'Hexyl Acetate', zh: '乙酸己酯', family: 'fruity', noteZh: '梨、苹果、青果甜香', noteEn: 'Pear, apple, green-sweet fruit' },
  { id: 'ethyl_hexanoate', en: 'Ethyl Hexanoate', zh: '己酸乙酯', family: 'fruity', noteZh: '苹果、菠萝、白酒果香', noteEn: 'Apple, pineapple; key baijiu ester' },
  { id: 'allyl_hexanoate', en: 'Allyl Hexanoate', zh: '己酸烯丙酯', family: 'fruity', noteZh: '菠萝关键香气', noteEn: 'Key pineapple aroma' },
  { id: 'benzaldehyde', en: 'Benzaldehyde', zh: '苯甲醛', family: 'fruity', noteZh: '樱桃、杏仁、苦杏仁油气息', noteEn: 'Cherry, almond, bitter-almond oil' },
  { id: 'gamma_undecalactone', en: 'γ-Undecalactone', zh: 'γ-十一内酯', family: 'fruity', noteZh: '桃、杏、椰奶甜香；俗称桃醛', noteEn: 'Peach, apricot, creamy; peach aldehyde' },
  { id: 'raspberry_ketone', en: 'Raspberry Ketone', zh: '覆盆子酮', family: 'fruity', noteZh: '覆盆子、浆果甜香；亦称树莓酮', noteEn: 'Raspberry, berry-sweet' },

  // ═══════════════ 木质烟熏 Woody & Smoky ═══════════════
  { id: 'guaiacol', en: 'Guaiacol', zh: '愈创木酚', family: 'woody_smoky', noteZh: '烟熏、炭烤、木馏油气息', noteEn: 'Smoky, charred, creosote' },
  { id: '4_methylguaiacol', en: '4-Methylguaiacol', zh: '4-甲基愈创木酚', family: 'woody_smoky', noteZh: '烟熏、香料、威士忌与橡木桶烟熏调', noteEn: 'Smoky, spicy; key in whisky and oak-smoke' },
  { id: 'syringol', en: 'Syringol', zh: '丁香酚二甲醚', family: 'woody_smoky', noteZh: '烟熏木质、培根香气', noteEn: 'Smoky, woody, bacon' },
  { id: 'oak_lactone', en: 'Oak Lactone', zh: '威士忌内酯', family: 'woody_smoky', noteZh: '椰香、橡木、香草；橡木桶陈化标志', noteEn: 'Coconut, oak, vanilla; marker of oak maturation' },
  { id: 'furfural', en: 'Furfural', zh: '糠醛', family: 'woody_smoky', noteZh: '烤面包、杏仁、焦香', noteEn: 'Toasted bread, almond' },
  { id: '5_methylfurfural', en: '5-Methylfurfural', zh: '5-甲基糠醛', family: 'woody_smoky', noteZh: '焦糖、烘烤、微辣甜香', noteEn: 'Caramel, baked, mildly spicy-sweet' },
  { id: 'p_cresol', en: 'p-Cresol', zh: '对甲酚', family: 'woody_smoky', noteZh: '烟熏、皮革、马厩、泥煤气息；泥煤威士忌特征', noteEn: 'Smoky, leather, stable, peat' },

  // ═══════════════ 甜香 Sweet ═══════════════
  { id: 'vanillin', en: 'Vanillin', zh: '香兰素', family: 'sweet', noteZh: '香草、奶油、甜香；亦称香草醛', noteEn: 'Vanilla, creamy, sweet' },
  { id: 'ethyl_vanillin', en: 'Ethyl Vanillin', zh: '乙基香兰素', family: 'sweet', noteZh: '比香兰素强 3–4 倍的香草甜香', noteEn: '3-4× stronger than vanillin' },
  { id: 'maltol', en: 'Maltol', zh: '麦芽酚', family: 'sweet', noteZh: '焦糖、太妃糖、烤棉花糖', noteEn: 'Caramel, toffee, toasted marshmallow' },
  { id: 'ethyl_maltol', en: 'Ethyl Maltol', zh: '乙基麦芽酚', family: 'sweet', noteZh: '甜香增强剂，棉花糖、焦糖、果香', noteEn: 'Sweetness enhancer; cotton candy, caramel' },
  { id: 'sotolon', en: 'Sotolon', zh: '葫芦巴内酯', family: 'sweet', noteZh: '葫芦巴、咖喱、枫糖、焦糖；亦称索托隆', noteEn: 'Fenugreek, curry, maple, caramel' },
  { id: 'diacetyl', en: 'Diacetyl', zh: '双乙酰', family: 'sweet', noteZh: '黄油、奶油、爆米花；黄油风味的核心', noteEn: 'Butter, cream, popcorn' },

  // ═══════════════ 发酵 Fermented ═══════════════
  { id: 'acetoin', en: 'Acetoin', zh: '乙偶姻', family: 'fermented', noteZh: '黄油、奶油、发酵奶香；亦称乙酰甲基甲醇', noteEn: 'Buttery, creamy, fermented-milk' },
  { id: 'lactic_acid', en: 'Lactic Acid', zh: '乳酸', family: 'fermented', noteZh: '酸乳、发酵酸感，偏味觉酸度', noteEn: 'Yogurt sourness; mainly taste acidity' },
  { id: 'butyric_acid', en: 'Butyric Acid', zh: '丁酸', family: 'fermented', noteZh: '腐臭黄油、奶酪、汗味；低浓度呈奶香', noteEn: 'Rancid butter, cheese; creamy at low levels' },
  { id: 'coconut_lactone', en: 'γ-Nonalactone', zh: '椰子内酯', family: 'fermented', noteZh: '椰子、奶油、甜奶香', noteEn: 'Coconut, creamy, milky-sweet' },

  // ═══════════════ 泥土 Earthy ═══════════════
  { id: 'geosmin', en: 'Geosmin', zh: '土臭素', family: 'earthy', noteZh: '甜菜、湿土、雨后泥土气息；亦称土腥素', noteEn: 'Beetroot, wet earth, petrichor' },
  { id: '2_mib', en: '2-Methylisoborneol', zh: '2-甲基异冰片', family: 'earthy', noteZh: '泥土、霉味、土腥；简称 2-MIB', noteEn: 'Earthy, musty, muddy' },
  { id: 'skatole', en: 'Skatole', zh: '粪臭素', family: 'earthy', noteZh: '粪臭、动物气息；极低浓度下呈花香', noteEn: 'Fecal, animal; floral at trace levels' },

  // ═══════════════ 描述型标签（非单一分子） ═══════════════
  { id: 'tropical', en: 'Tropical', zh: '热带水果', family: 'fruity', noteZh: '菠萝、百香果、芒果一类的综合果香', noteEn: 'Pineapple, passionfruit, mango composite' },
  { id: 'stone_fruit', en: 'Stone Fruit', zh: '核果', family: 'fruity', noteZh: '桃、杏、樱桃一类的果香', noteEn: 'Peach, apricot, cherry' },
  { id: 'berry', en: 'Berry', zh: '浆果', family: 'fruity', noteZh: '莓果类综合香气', noteEn: 'Berry composite' },
  { id: 'honey', en: 'Honey', zh: '蜂蜜', family: 'sweet', noteZh: '蜂蜜、蜂蜡的甜香', noteEn: 'Honey, beeswax sweetness' },
  { id: 'caramel', en: 'Caramel', zh: '焦糖', family: 'sweet', noteZh: '熬糖、太妃糖的焦甜', noteEn: 'Cooked sugar, toffee' },
  { id: 'coffee', en: 'Coffee', zh: '咖啡', family: 'sweet', noteZh: '烘焙咖啡的苦香', noteEn: 'Roasted coffee' },
  { id: 'cocoa', en: 'Cocoa', zh: '可可', family: 'sweet', noteZh: '可可、巧克力的苦甜', noteEn: 'Cocoa, chocolate bittersweet' },
  { id: 'dairy', en: 'Dairy', zh: '乳制品', family: 'fermented', noteZh: '牛奶、奶油、酸奶的乳香', noteEn: 'Milk, cream, yogurt' },
  { id: 'vegetal', en: 'Vegetal', zh: '植物感', family: 'herbal', noteZh: '青椒、芦笋、龙舌兰一类的植物气息', noteEn: 'Green pepper, asparagus, agave' },
  { id: 'saline', en: 'Saline', zh: '咸鲜', family: 'savory', noteZh: '海水、矿物、咸味感知', noteEn: 'Sea spray, mineral, saltiness' },
  { id: 'umami', en: 'Umami', zh: '鲜味', family: 'savory', noteZh: '番茄、昆布、蘑菇的鲜味', noteEn: 'Tomato, kombu, mushroom savoriness' },
  { id: 'bitter_herbal', en: 'Bitter Herbal', zh: '苦草本', family: 'herbal', noteZh: '龙胆、苦艾、金鸡纳一类的苦味草本', noteEn: 'Gentian, wormwood, cinchona' },
  { id: 'smoke', en: 'Smoke', zh: '烟熏', family: 'woody_smoky', noteZh: '烟熏综合气息（非单一分子）', noteEn: 'Smoke composite' },
  { id: 'floral', en: 'Floral', zh: '花香', family: 'floral', noteZh: '通用花香描述', noteEn: 'Generic floral' },
  { id: 'mineral', en: 'Mineral', zh: '矿物', family: 'savory', noteZh: '湿石、粉笔、打火石气息', noteEn: 'Wet stone, chalk, flint' },
];

/** 快速索引 */
export const BUILTIN_TAG_MAP: ReadonlyMap<string, AromaTagDefinition> = new Map(
  BUILTIN_AROMA_TAGS.map((t) => [t.id, t]),
);

/** 取标签显示名；找不到时退化到 id 本身 */
export function tagLabel(id: string, registry?: ReadonlyMap<string, AromaTagDefinition>): {
  zh: string;
  en: string;
} {
  const def = registry?.get(id) ?? BUILTIN_TAG_MAP.get(id);
  if (!def) return { zh: id, en: id };
  return { zh: def.zh, en: def.en };
}

/** 批量取标签双语标签 */
export function tagLabels(
  ids: readonly string[],
  registry?: ReadonlyMap<string, AromaTagDefinition>,
): { zh: string; en: string }[] {
  return ids.map((id) => tagLabel(id, registry));
}

/** 合并内置与自定义标签 */
export function mergeTagRegistry(
  custom: readonly AromaTagDefinition[],
): ReadonlyMap<string, AromaTagDefinition> {
  const map = new Map(BUILTIN_TAG_MAP);
  for (const t of custom) map.set(t.id, t);
  return map;
}

/** 家族的展示顺序：从最常用到最少用，UI 分组用 */
export const AROMA_FAMILY_ORDER: readonly AromaFamily[] = [
  'citrus',
  'fruity',
  'floral',
  'herbal',
  'spice',
  'sweet',
  'woody_smoky',
  'fermented',
  'savory',
  'earthy',
];

/** 按家族分组的内置标签 */
export function tagsByFamily(
  registry?: ReadonlyMap<string, AromaTagDefinition>,
): Map<AromaFamily, AromaTagDefinition[]> {
  const source = registry ? [...registry.values()] : [...BUILTIN_AROMA_TAGS];
  const grouped = new Map<AromaFamily, AromaTagDefinition[]>();
  for (const family of AROMA_FAMILY_ORDER) grouped.set(family, []);
  for (const tag of source) {
    // AROMA_FAMILY_ORDER 覆盖了全部家族；真有额外家族时兜底新建桶，
    // 免得自定义标签凭空消失（覆盖测试不需要，但导入脏数据时会用上）
    const bucket = grouped.get(tag.family) ?? [];
    bucket.push(tag);
    grouped.set(tag.family, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.sort((a, b) => a.zh.localeCompare(b.zh, 'zh-Hans-CN'));
  }
  return grouped;
}

/** 查一个标签；用户自定义的优先（调用方传入 registry） */
export function findTag(
  id: string,
  registry?: ReadonlyMap<string, AromaTagDefinition>,
): AromaTagDefinition | undefined {
  return registry?.get(id) ?? BUILTIN_TAG_MAP.get(id);
}

/** 新建自定义标签的输入 */
export interface CustomTagInput {
  /** 中文名（必填），同时用来生成 id */
  zh: string;
  /** 英文名（必填） */
  en: string;
  family: AromaFamily;
  noteZh?: string;
  noteEn?: string;
}

/**
 * 由用户输入生成一个自定义标签。
 *
 * id 从英文名派生：小写、非字母数字转下划线。
 * 如果撞上内置标签，调用方应先查重（见 `validateCustomTag`）。
 */
export function createCustomTag(input: CustomTagInput): AromaTagDefinition {
  const id = slugify(input.en || input.zh);
  return {
    id,
    zh: input.zh.trim(),
    en: input.en.trim(),
    family: input.family,
    ...(input.noteZh?.trim() ? { noteZh: input.noteZh.trim() } : {}),
    ...(input.noteEn?.trim() ? { noteEn: input.noteEn.trim() } : {}),
    isCustom: true,
  };
}

/**
 * 生成 id：保留 a-z0-9，其余转下划线，压缩连续下划线。
 *
 * 纯中文输入（英文名留空）会得到空串 —— 此时**不能退化成时间戳**，
 * 否则同一个标签每次生成的 id 都不同，导入 / 云同步会不断产生重复条目。
 * 改用输入内容的确定性哈希：同输入必得同 id。
 */
function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
  if (slug.length > 0) return slug;
  const trimmed = value.trim();
  if (trimmed.length === 0) return 'tag_empty';
  return `tag_${fnv1a(trimmed)}`;
}

/** FNV-1a 32 位哈希，输出 8 位 36 进制 —— 稳定、够短、无依赖 */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    // 乘以 16777619，用移位避免 32 位溢出丢精度
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, '0');
}

/**
 * 校验自定义标签输入。
 *
 * 返回错误信息数组；空数组表示可以保存。
 * 之所以把这些规则放在 core 而不是 UI：UI 换了，规则不该跟着变。
 */
export function validateCustomTag(
  input: CustomTagInput,
  existing?: readonly AromaTagDefinition[],
  locale: 'zh' | 'en' = 'zh',
): string[] {
  const errors: string[] = [];
  const isEn = locale === 'en';

  const zh = input.zh.trim();
  const en = input.en.trim();
  if (zh.length === 0) errors.push(isEn ? 'Please enter a Chinese name (or primary label)' : '请填写中文名');
  if (en.length === 0) errors.push(isEn ? 'Please enter an English name' : '请填写英文名');
  if (zh.length > 40) errors.push(isEn ? 'Chinese name must be 40 characters or fewer' : '中文名不超过 40 字');
  if (en.length > 60) errors.push(isEn ? 'English name must be 60 characters or fewer' : '英文名不超过 60 字');

  const id = slugify(en || zh);

  // 撞内置标签
  if (BUILTIN_TAG_MAP.has(id)) {
    const builtin = BUILTIN_TAG_MAP.get(id);
    errors.push(
      isEn
        ? `Built-in tag "${builtin?.en ?? id}" already exists.`
        : `内置标签库已有「${builtin?.zh ?? id}」，无需重复添加`,
    );
  }

  // 撞用户已加的标签（中文名或英文名重复都算）
  if (existing) {
    const dup = existing.find(
      (t) => t.id === id || t.zh.trim() === zh || t.en.trim().toLowerCase() === en.toLowerCase(),
    );
    if (dup) {
      errors.push(
        isEn ? `Tag "${dup.en || dup.zh}" already exists.` : `已存在同名标签「${dup.zh}」`,
      );
    }
  }

  if (!AROMA_FAMILY_ORDER.includes(input.family)) {
    errors.push(isEn ? 'Please choose an aroma family' : '请选择风味家族');
  }

  return errors;
}
