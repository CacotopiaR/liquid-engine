/**
 * 描述词 → 风味标签 的映射词典（中英双语）
 *
 * 为什么需要这一层
 * ----------------
 * 内置标签是**分子级**的（limonene / eugenol / vanillin），
 * 而现实中的数据源给的是**描述级**文本：
 *
 *   "带有浓郁的苦橙皮香气，中段伴随刺槐花与香草的甜美"
 *   "Bitter orange peel up front, acacia blossom and vanilla mid-palate"
 *
 * 这两者之间没有任何字符串相似度可言 —— "苦橙皮" 和 "柠檬烯" 一个字都不一样。
 * 所以必须有一张显式的对照表，把描述语汇落到分子上。
 *
 * 这张表同时服务三个场景：
 *   1. 离线分类器（extractAromaTags）—— 零依赖、可复算、可测试；
 *   2. 大模型清洗的 prompt —— 把候选标签和它们的同义词一起喂进去，
 *      模型不需要认识 limonene，只需要认出 "orange peel"；
 *   3. 人工复核 —— 看到某个标签为什么被打上，可以回查命中了哪个词。
 *
 * 维护约定
 * --------
 * - 只收「描述性风味词」，不收品牌名和产地；
 * - 一个词可以指向多个标签（"橙皮" 既有柠檬烯也有甜橙醛），这是真实的；
 * - weight 表示线索强度：1.0 = 直接命名，0.5 = 弱暗示（如 "sweet" 只能算弱线索）；
 * - 匹配是「最长优先」的：命中 "orange peel" 之后不会再退回去算 "orange"。
 */

import type { AromaTagId } from '@liquid/types';

export interface TagLexemes {
  /** 英文匹配词（小写，可多词短语） */
  en?: readonly string[];
  /** 中文匹配词 */
  zh?: readonly string[];
  /**
   * 线索强度 0–1。默认 1。
   * 之所以要区分：文本里出现 "sweet" 不代表含香兰素，
   * 但出现 "vanilla" 基本就代表含香兰素。
   */
  weight?: number;
}

/**
 * 每个标签对应的描述语汇。
 *
 * 键是 AromaTagDefinition.id。新增内置标签时记得回来补这里，
 * 否则那个标签只能靠人工填写，无法从文本自动提取。
 */
export const TAG_LEXICON: Readonly<Record<AromaTagId, TagLexemes>> = {
  // ═══════════════ 柑橘 Citrus ═══════════════
  limonene: {
    en: ['lemon peel', 'orange peel', 'citrus peel', 'lemon zest', 'orange zest', 'limonene', 'citrus oil', 'lemon', 'orange', 'grapefruit peel', 'bergamot peel', 'mandarin peel', 'tangerine'],
    zh: ['柠檬烯', '柠檬皮', '橙皮', '柑橘皮', '柚皮', '柠檬', '橙', '柑橘', '佛手柑皮', '陈皮', '橘子皮'],
  },
  citral: {
    en: ['citral', 'lemongrass', 'lemon drop', 'lemon candy', 'lemon verbena', 'lemon sherbet'],
    zh: ['柠檬醛', '柠檬草', '香茅', '柠檬糖', '柠檬软糖'],
  },
  linalool: {
    en: ['linalool', 'bergamot', 'lavender', 'earl grey', 'orange blossom', 'coriander seed'],
    zh: ['芳樟醇', '沉香醇', '佛手柑', '薰衣草', '伯爵茶', '橙花', '芫荽籽'],
  },
  terpinene: {
    en: ['terpinene', 'lime peel', 'lime zest', 'kaffir lime', 'lime', 'petitgrain'],
    zh: ['松油烯', '青柠皮', '青柠', '莱姆', '卡菲尔青柠', '苦橙叶'],
  },
  nootkatone: {
    en: ['nootkatone', 'grapefruit', 'pomelo', 'yuzu', 'grapefruit zest'],
    zh: ['圆柚酮', '诺卡酮', '葡萄柚', '西柚', '柚子', '日本柚子'],
  },
  sinensal: {
    en: ['sinensal', 'orange juice', 'sweet orange', 'blood orange', 'orange marmalade', 'tangerine', 'candied orange', 'candied citrus', 'candied peel'],
    zh: ['甜橙醛', '橙汁', '甜橙', '血橙', '橙子果酱', '橘子', '橙皮糖', '糖渍橙皮'],
  },
  bergapten: {
    en: ['bergapten', 'bergamot oil'],
    zh: ['佛手柑内酯', '佛手柑油'],
  },

  // ═══════════════ 香料 Spice ═══════════════
  eugenol: {
    en: ['eugenol', 'clove', 'allspice', 'pimento', 'clove spice', 'clove note', 'carnation'],
    zh: ['丁香酚', '丁香', '多香果', '众香子', '康乃馨'],
  },
  cinnamaldehyde: {
    en: ['cinnamaldehyde', 'cinnamon', 'cassia', 'cinnamon bark', 'cinnamon stick'],
    zh: ['肉桂醛', '肉桂', '桂皮', '玉桂'],
  },
  anethole: {
    en: ['anethole', 'anise', 'aniseed', 'licorice', 'liquorice', 'fennel', 'star anise', 'black jelly bean', 'pastis', 'absinthe', 'sambuca', 'ouzo'],
    zh: ['茴香脑', '茴香', '八角', '甘草', '大茴香', '小茴香', '苦艾', '茴香酒'],
  },
  safrole: {
    en: ['safrole', 'sassafras', 'root beer', 'sarsaparilla', 'filé'],
    zh: ['黄樟素', '黄樟', '沙士', '菝葜', '根汁汽水'],
  },
  estragole: {
    en: ['estragole', 'tarragon', 'basil', 'chervil'],
    zh: ['草蒿脑', '龙蒿', '罗勒', '细叶芹'],
  },
  piperine: {
    en: ['piperine', 'black pepper', 'white pepper', 'peppercorn', 'pink pepper', 'peppery', 'cubeb'],
    zh: ['胡椒碱', '黑胡椒', '白胡椒', '胡椒', '粉红胡椒', '荜澄茄'],
  },
  gingerol: {
    en: ['gingerol', 'fresh ginger', 'ginger root', 'ginger', 'galangal'],
    zh: ['姜辣素', '生姜', '鲜姜', '姜', '南姜'],
  },
  shogaol: {
    en: ['shogaol', 'dried ginger', 'ground ginger', 'ginger powder'],
    zh: ['姜烯酚', '干姜', '姜粉'],
  },
  cineole: {
    en: ['cineole', 'eucalyptol', 'cardamom', 'eucalyptus', 'bay leaf', 'mint eucalyptus', 'menthol cool'],
    zh: ['桉叶素', '桉叶油醇', '小豆蔻', '豆蔻', '桉树', '月桂叶'],
  },
  myristicin: {
    en: ['myristicin', 'nutmeg', 'mace', 'cumin'],
    zh: ['肉豆蔻醚', '肉豆蔻', '肉豆蔻衣', '孜然'],
  },

  // ═══════════════ 草本 Herbal ═══════════════
  menthol: {
    en: ['menthol', 'peppermint', 'mint', 'spearmint', 'creme de menthe', 'cooling mint'],
    zh: ['薄荷脑', '薄荷', '留兰香', '绿薄荷', '薄荷酒'],
  },
  menthone: {
    en: ['menthone', 'minty herbal', 'pennyroyal'],
    zh: ['薄荷酮', '薄荷草本', '除蚤薄荷'],
  },
  thymol: {
    en: ['thymol', 'thyme', 'oregano herb'],
    zh: ['百里香酚', '百里香', '麝香草'],
  },
  carvacrol: {
    en: ['carvacrol', 'oregano', 'marjoram', 'savory herb'],
    zh: ['香芹酚', '牛至', '马郁兰'],
  },
  camphor: {
    en: ['camphor', 'rosemary', 'mugwort', 'wormwood', 'sage', 'woody herb'],
    zh: ['樟脑', '莰酮', '迷迭香', '艾草', '苦艾草', '鼠尾草'],
  },
  cis3hexenol: {
    en: ['cis-3-hexenol', 'cut grass', 'green grass', 'green leaf', 'fresh cut grass', 'grassy green', 'pea shoot'],
    zh: ['顺-3-己烯醇', '青叶醇', '青草', '割草', '绿叶', '青豆'],
  },
  hexanal: {
    en: ['hexanal', 'grassy', 'unripe', 'green banana', 'fatty green'],
    zh: ['己醛', '生青', '未熟', '青香蕉', '青涩'],
  },

  // ═══════════════ 花香 Floral ═══════════════
  geraniol: {
    en: ['geraniol', 'geranium', 'rose', 'rose petal', 'pelargonium'],
    zh: ['香叶醇', '牻牛儿醇', '天竺葵', '玫瑰', '玫瑰花瓣'],
  },
  nerol: {
    en: ['nerol', 'orange flower', 'orange blossom', 'orange blossom water', 'neroli', 'acacia', 'elderflower'],
    zh: ['橙花醇', '橙花', '橙花水', '苦橙花', '刺槐花', '接骨木花'],
  },
  phenylethyl_alcohol: {
    en: ['2-phenylethyl alcohol', 'phenylethyl alcohol', 'rose alcohol', 'honey rose'],
    zh: ['β-苯乙醇', '苯乙醇', '玫瑰醇', '蜜玫瑰'],
  },
  jasmone: {
    en: ['jasmone', 'jasmine', 'jasmine flower', 'jasmine tea'],
    zh: ['茉莉酮', '茉莉', '茉莉花', '茉莉花茶'],
  },
  methyl_jasmonate: {
    en: ['methyl jasmonate', 'gardenia', 'tuberose', 'rich jasmine'],
    zh: ['茉莉酸甲酯', '栀子', '晚香玉', '浓郁茉莉'],
  },
  alpha_ionone: {
    en: ['alpha-ionone', 'violet', 'violet flower', 'orris'],
    zh: ['α-紫罗兰酮', '紫罗兰', '鸢尾'],
  },
  beta_ionone: {
    en: ['beta-ionone', 'raspberry floral', 'black tea', 'violet sweet'],
    zh: ['β-紫罗兰酮', '覆盆子花香', '红茶', '紫罗兰甜香'],
  },
  indole: {
    en: ['indole', 'white flower', 'narcissus', 'animal floral'],
    zh: ['吲哚', '白花', '水仙', '动物花香'],
  },

  // ═══════════════ 果香 Fruity ═══════════════
  isoamyl_acetate: {
    en: ['isoamyl acetate', 'banana', 'banana ester', 'pear drop', 'bubblegum', 'banana candy'],
    zh: ['乙酸异戊酯', '香蕉', '香蕉酯', '梨', '泡泡糖'],
  },
  ethyl_butyrate: {
    en: ['ethyl butyrate', 'pineapple', 'tropical ester', 'rum ester'],
    zh: ['丁酸乙酯', '酪酸乙酯', '菠萝', '热带酯香', '朗姆酯'],
  },
  gamma_decalactone: {
    en: ['gamma-decalactone', 'peach', 'apricot', 'creamy peach'],
    zh: ['γ-癸内酯', '桃', '桃子', '杏'],
  },
  furaneol: {
    en: ['furaneol', 'strawberry', 'strawberry jam', 'cooked strawberry'],
    zh: ['呋喃酮', '草莓', '草莓酱', '熟草莓'],
  },
  mesifurane: {
    en: ['mesifurane', 'strawberry caramel', 'wild strawberry'],
    zh: ['呋喃酮甲醚', '草莓焦糖', '野草莓'],
  },
  hexyl_acetate: {
    en: ['hexyl acetate', 'apple', 'pear', 'green apple', 'apple peel'],
    zh: ['乙酸己酯', '苹果', '青苹果', '苹果皮'],
  },
  ethyl_hexanoate: {
    en: ['ethyl hexanoate', 'apple ester', 'pineapple ester', 'baijiu ester'],
    zh: ['己酸乙酯', '苹果酯', '菠萝酯', '白酒酯香'],
  },
  allyl_hexanoate: {
    en: ['allyl hexanoate', 'pineapple note', 'pineapple flesh'],
    zh: ['己酸烯丙酯', '菠萝香'],
  },
  benzaldehyde: {
    en: ['benzaldehyde', 'cherry', 'almond', 'marzipan', 'bitter almond', 'amaretto', 'cherry pit', 'frangipane'],
    zh: ['苯甲醛', '樱桃', '杏仁', '苦杏仁', '杏仁膏', '马卡龙', '樱桃核'],
  },
  gamma_undecalactone: {
    en: ['gamma-undecalactone', 'peach aldehyde', 'apricot creamy', 'nectarine'],
    zh: ['γ-十一内酯', '桃醛', '杏奶油', '油桃'],
  },
  raspberry_ketone: {
    en: ['raspberry ketone', 'raspberry', 'framboise', 'berry ketone'],
    zh: ['覆盆子酮', '树莓酮', '覆盆子', '树莓'],
  },
  tropical: {
    en: ['tropical', 'passionfruit', 'passion fruit', 'mango', 'guava', 'papaya', 'lychee', 'coconut tropical', 'kiwi'],
    zh: ['热带水果', '百香果', '西番莲', '芒果', '番石榴', '木瓜', '荔枝', '奇异果'],
  },
  stone_fruit: {
    en: ['stone fruit', 'peach pit', 'plum', 'cherry stone', 'nectarine stone'],
    zh: ['核果', '桃核', '李子', '樱桃核', '油桃核'],
  },
  berry: {
    en: ['berry', 'blackberry', 'blueberry', 'blackcurrant', 'cassis', 'currant', 'cranberry', 'mulberry', 'boysenberry'],
    zh: ['浆果', '黑莓', '蓝莓', '黑加仑', '黑醋栗', '红醋栗', '蔓越莓', '桑葚'],
  },

  // ═══════════════ 木质烟熏 Woody & Smoky ═══════════════
  guaiacol: {
    en: ['guaiacol', 'smoky', 'charred', 'creosote', 'campfire', 'wood smoke', 'bonfire'],
    zh: ['愈创木酚', '烟熏', '焦木', '木馏油', '篝火', '炭烤'],
  },
  '4_methylguaiacol': {
    en: ['4-methylguaiacol', 'smoky spice', 'oak smoke', 'whisky smoke'],
    zh: ['4-甲基愈创木酚', '烟熏香料', '橡木烟熏', '威士忌烟熏'],
  },
  syringol: {
    en: ['syringol', 'bacon', 'smoked meat', 'smoky wood'],
    zh: ['丁香酚二甲醚', '培根', '熏肉', '烟熏木'],
  },
  oak_lactone: {
    en: ['oak lactone', 'whisky lactone', 'oak', 'coconut oak', 'barrel', 'oaky', 'toast oak', 'cask', 'wood aged'],
    zh: ['威士忌内酯', '橡木', '橡木桶', '桶陈', '木桶', '椰香橡木'],
  },
  furfural: {
    en: ['furfural', 'toasted bread', 'toast', 'baked almond', 'caramelized sugar', 'burnt sugar'],
    zh: ['糠醛', '烤面包', '吐司', '烘焙杏仁', '焦糖化', '焦糖'],
  },
  '5_methylfurfural': {
    en: ['5-methylfurfural', 'baked', 'bready sweet', 'caramel baked', 'malted'],
    zh: ['5-甲基糠醛', '烘焙', '烤甜', '麦芽香'],
  },
  p_cresol: {
    en: ['p-cresol', 'peat', 'peaty', 'leather', 'medicinal', 'iodine', 'band-aid', 'stable', 'tar'],
    zh: ['对甲酚', '泥煤', '泥煤味', '皮革', '药味', '碘酒', '马厩', '焦油'],
  },
  smoke: {
    en: ['smoke', 'smoked', 'smoky', 'smokiness', 'ash', 'ashen', 'bonfire smoke', 'smoldering'],
    zh: ['烟熏感', '烟熏气息', '灰烬', '烟灰', '闷烧', '烟熏味'],
    weight: 0.85,
  },

  // ═══════════════ 甜香 Sweet ═══════════════
  vanillin: {
    en: ['vanillin', 'vanilla', 'vanilla bean', 'vanilla pod', 'creamy vanilla', 'custard', 'creme brulee', 'vanilla ice cream'],
    zh: ['香兰素', '香草醛', '香草', '香荚兰', '香草荚', '蛋奶', '焦糖布丁', '香草冰淇淋'],
  },
  ethyl_vanillin: {
    en: ['ethyl vanillin', 'strong vanilla', 'vanilla extract'],
    zh: ['乙基香兰素', '浓香草', '香草精'],
  },
  maltol: {
    en: ['maltol', 'toffee', 'caramel toffee', 'marshmallow', 'cotton candy', 'butterscotch', 'dulce de leche'],
    zh: ['麦芽酚', '太妃糖', '焦糖太妃', '棉花糖', '奶油糖', '牛奶焦糖'],
  },
  ethyl_maltol: {
    en: ['ethyl maltol', 'candy floss', 'sweet candy', 'confection'],
    zh: ['乙基麦芽酚', '棉花糖甜', '糖果', '甜点'],
  },
  sotolon: {
    en: ['sotolon', 'fenugreek', 'maple', 'maple syrup', 'curry', 'walnut sweet', 'molasses'],
    zh: ['葫芦巴内酯', '葫芦巴', '枫糖', '枫糖浆', '咖喱', '黑糖', '糖蜜'],
  },
  diacetyl: {
    en: ['diacetyl', 'butter', 'buttery', 'butterscotch creamy', 'popcorn', 'buttered toast', 'cream'],
    zh: ['双乙酰', '黄油', '奶油', '爆米花', '黄油吐司', '忌廉'],
  },
  honey: {
    en: ['honey', 'honeyed', 'beeswax', 'acacia honey', 'heather honey', 'mead', 'honeysuckle'],
    zh: ['蜂蜜', '蜜香', '蜂蜡', '洋槐蜜', '百花蜜', '蜂蜜酒', '金银花'],
  },
  caramel: {
    en: ['caramel', 'caramelized', 'burnt caramel', 'sugar syrup', 'treacle', 'golden syrup', 'panela'],
    zh: ['焦糖', '焦糖化', '熬糖', '糖浆', '黑糖蜜', '黄金糖浆'],
  },
  coffee: {
    en: ['coffee', 'espresso', 'roasted coffee', 'cold brew', 'mocha coffee', 'coffee bean'],
    zh: ['咖啡', '浓缩咖啡', '烘焙咖啡', '冷萃', '咖啡豆'],
  },
  cocoa: {
    en: ['cocoa', 'chocolate', 'dark chocolate', 'cacao', 'milk chocolate', 'chocolate bitter', 'creme de cacao'],
    zh: ['可可', '巧克力', '黑巧克力', '可可豆', '牛奶巧克力', '可可酒'],
  },

  // ═══════════════ 发酵 Fermented ═══════════════
  acetoin: {
    en: ['acetoin', 'creamy fermented', 'yogurt note', 'buttermilk'],
    zh: ['乙偶姻', '发酵奶香', '酸奶', '酪乳'],
  },
  lactic_acid: {
    en: ['lactic acid', 'lactic', 'yogurt', 'sour milk', 'kefir', 'creamy sour'],
    zh: ['乳酸', '酸奶感', '酸乳', '开菲尔', '奶酸'],
  },
  butyric_acid: {
    en: ['butyric acid', 'rancid', 'cheesy', 'cheese', 'parmesan', 'funky'],
    zh: ['丁酸', '腐臭', '奶酪', '芝士', '帕玛森', '臭'],
  },
  coconut_lactone: {
    en: ['gamma-nonalactone', 'coconut', 'coconut milk', 'creamy coconut', 'piña colada', 'coco'],
    zh: ['椰子内酯', '椰子', '椰奶', '椰香', '椰浆'],
  },
  dairy: {
    en: ['dairy', 'milk', 'cream', 'creamy', 'ice cream', 'custard cream', 'lactose', 'irish cream'],
    zh: ['乳制品', '牛奶', '奶油', '奶香', '冰淇淋', '奶味', '爱尔兰奶油'],
    weight: 0.9,
  },

  // ═══════════════ 泥土 Earthy ═══════════════
  geosmin: {
    en: ['geosmin', 'beetroot', 'wet earth', 'petrichor', 'soil', 'earthy beet'],
    zh: ['土臭素', '土腥素', '甜菜根', '湿土', '雨后泥土', '泥土'],
  },
  '2_mib': {
    en: ['2-methylisoborneol', 'musty', 'moldy', 'damp cellar', 'corked'],
    zh: ['2-甲基异冰片', '霉味', '陈腐', '潮湿地窖', '木塞味'],
  },
  skatole: {
    en: ['skatole', 'fecal', 'barnyard', 'animal', 'manure'],
    zh: ['粪臭素', '粪便', '畜栏', '动物', '厩肥'],
  },

  // ═══════════════ 咸鲜 Savory ═══════════════
  saline: {
    en: ['saline', 'salt', 'salty', 'sea spray', 'brine', 'sea salt', 'mineral salt', 'olive brine'],
    zh: ['咸鲜', '咸味', '海盐', '海水', '盐渍', '橄榄盐水'],
  },
  umami: {
    en: ['umami', 'savory', 'broth', 'mushroom', 'kombu', 'seaweed', 'tomato savory', 'soy'],
    zh: ['鲜味', '鲜咸', '高汤', '蘑菇', '昆布', '海藻', '番茄鲜', '酱油'],
  },
  mineral: {
    en: ['mineral', 'flint', 'wet stone', 'chalk', 'slate', 'gunflint', 'limestone'],
    zh: ['矿物', '打火石', '湿石', '粉笔', '板岩', '石灰岩'],
  },

  // ═══════════════ 植物感 Vegetal / Bitter ═══════════════
  vegetal: {
    en: ['vegetal', 'green pepper', 'bell pepper', 'asparagus', 'agave', 'cucumber', 'olive', 'tomato leaf', 'artichoke'],
    zh: ['植物感', '青椒', '甜椒', '芦笋', '龙舌兰', '黄瓜', '橄榄', '番茄叶', '朝鲜蓟'],
  },
  bitter_herbal: {
    en: ['bitter herbal', 'gentian', 'cinchona', 'quinine', 'tonic', 'wormwood', 'rhubarb bitter', 'burnt orange', 'bitter orange', 'amaro', 'aperitivo', 'chicory', 'dandelion', 'angelica', 'hyssop', 'yarrow', 'goldenrod'],
    zh: ['苦草本', '苦味草本', '龙胆', '龙胆草', '金鸡纳', '奎宁', '汤力', '苦艾', '大黄苦', '苦橙', '阿玛罗', '开胃酒', '菊苣', '蒲公英', '当归', '神香草', '蓍草', '一枝黄花'],
    weight: 0.95,
  },
  floral: {
    en: ['floral', 'flower', 'blossom', 'petal', 'perfumed', 'perfume', 'potpourri', 'hibiscus', 'chamomile', 'rose water'],
    zh: ['花香', '花', '花瓣', '香氛', '香水感', '干花', '洛神花', '洋甘菊', '玫瑰花水'],
    weight: 0.8,
  },
};

/**
 * 常见「风味形容词」，但当前标签库覆盖不到的词。
 *
 * 用途：分类器跑完之后，报告哪些风味词没被识别。
 * 这有三个好处：
 *   1. 能算出覆盖率，知道该补哪些标签；
 *   2. 用户看得见「这条数据的哪些描述没被采纳」，不会默默丢信息；
 *   3. 大模型清洗时可以把这些词作为「建议新增标签」反馈出来。
 */
export const UNMAPPED_FLAVOR_WORDS: readonly string[] = [
  // 英文
  'minty', 'spicy', 'sweet', 'sour', 'tart', 'dry', 'crisp', 'smooth', 'silky', 'velvety',
  'rich', 'bold', 'delicate', 'bright', 'fresh', 'warm', 'cool', 'lingering', 'long finish',
  'balanced', 'complex', 'rounded', 'sharp', 'astringent', 'tannic', 'syrupy', 'viscous',
  'oily', 'waxy', 'resinous', 'balsamic', 'medicinal herbal', 'tobacco', 'leathery', 'cedar',
  'sandalwood', 'pine', 'eucalyptus fresh', 'sea buckthorn', 'quince', 'fig', 'date', 'raisin',
  'prune', 'sultana', 'grape', 'wine', 'sherry', 'port', 'madeira', 'beer', 'cider', 'sake',
  'soju', 'baijiu', 'tequila', 'mezcal', 'rum', 'brandy', 'cognac', 'armagnac', 'calvados',
  // 中文
  '辛辣', '甜美', '酸', '干', '清爽', '顺滑', '丝滑', '醇厚', '浓郁', '细腻', '明亮', '清新',
  '温热', '清凉', '余味悠长', '平衡', '复杂', '圆润', '尖锐', '涩', '单宁', '糖浆感', '黏稠',
  '油润', '蜡质', '树脂', '香脂', '药草', '烟草', '皮革感', '雪松', '檀香', '松木',
  '沙棘', '榅桲', '无花果', '枣', '葡萄干', '西梅', '葡萄', '葡萄酒', '雪莉', '波特', '马德拉',
  '啤酒', '苹果酒', '清酒', '烧酒', '白酒', '龙舌兰酒', '梅斯卡尔', '朗姆', '白兰地', '干邑', '雅文邑', '苹果白兰地',
];

/** 语言判别：文本里是否含中日韩统一表意文字 */
export function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}