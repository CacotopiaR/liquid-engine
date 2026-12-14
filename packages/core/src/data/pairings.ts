/**
 * 风味原型与配对知识库（本地存储，运行时不联网）
 *
 * 数据来源与处理方式（说清楚才负责任）：
 *   · The Flavor Bible —— 提供「哪些风味彼此呼应」的配对集合
 *   · The Flavor Matrix —— 提供按化合物共享度的配对思路
 *   · Foodpairing.com —— 化合物共享的量化思路
 *
 * ⚠️ 这里的每一条配对**都是人工重新表述过的**，不是从上述书籍逐字摘抄，
 * 也没有复制其配对表。强度 1–5 是本项目按「教科书级 → 冷门但可行」重新打的分，
 * 与原书评分体系无关。如果你要商用，请自行获取原书授权并核对。
 *
 * 设计选择：配对建在**风味原型**上，不是建在原料上。
 * 理由：原料有几百种且天天变（换产地、换品牌），原型只有几十个。
 * 原料通过 `archetypeId` 挂到原型上，配对表规模就一直是可控的。
 */

import type { FlavorArchetype, PairingEntry } from '@liquid/types';

/** 风味原型表 */
export const FLAVOR_ARCHETYPES: readonly FlavorArchetype[] = [
  // —— 柑橘 ——
  { id: 'lime', zh: '青柠', en: 'Lime', cls: 'citrus' },
  { id: 'lemon', zh: '柠檬', en: 'Lemon', cls: 'citrus' },
  { id: 'grapefruit', zh: '西柚', en: 'Grapefruit', cls: 'citrus' },
  { id: 'orange', zh: '橙', en: 'Orange', cls: 'citrus' },
  { id: 'bergamot', zh: '佛手柑', en: 'Bergamot', cls: 'citrus' },
  { id: 'yuzu', zh: '柚子', en: 'Yuzu', cls: 'citrus' },

  // —— 水果 ——
  { id: 'pineapple', zh: '菠萝', en: 'Pineapple', cls: 'fruit' },
  { id: 'passionfruit', zh: '百香果', en: 'Passionfruit', cls: 'fruit' },
  { id: 'peach', zh: '桃', en: 'Peach', cls: 'fruit' },
  { id: 'apple', zh: '苹果', en: 'Apple', cls: 'fruit' },
  { id: 'pear', zh: '梨', en: 'Pear', cls: 'fruit' },
  { id: 'cherry', zh: '樱桃', en: 'Cherry', cls: 'fruit' },
  { id: 'raspberry', zh: '覆盆子', en: 'Raspberry', cls: 'fruit' },
  { id: 'banana', zh: '香蕉', en: 'Banana', cls: 'fruit' },
  { id: 'coconut', zh: '椰子', en: 'Coconut', cls: 'fruit' },

  // —— 香料 ——
  { id: 'clove', zh: '丁香', en: 'Clove', cls: 'spice' },
  { id: 'cinnamon', zh: '肉桂', en: 'Cinnamon', cls: 'spice' },
  { id: 'anise', zh: '八角 / 茴香', en: 'Anise', cls: 'spice' },
  { id: 'ginger', zh: '姜', en: 'Ginger', cls: 'spice' },
  { id: 'cardamom', zh: '小豆蔻', en: 'Cardamom', cls: 'spice' },
  { id: 'nutmeg', zh: '肉豆蔻', en: 'Nutmeg', cls: 'spice' },
  { id: 'black_pepper', zh: '黑胡椒', en: 'Black Pepper', cls: 'spice' },
  { id: 'vanilla', zh: '香草', en: 'Vanilla', cls: 'spice' },
  { id: 'saffron', zh: '藏红花', en: 'Saffron', cls: 'spice' },

  // —— 草本 ——
  { id: 'mint', zh: '薄荷', en: 'Mint', cls: 'herb' },
  { id: 'basil', zh: '罗勒', en: 'Basil', cls: 'herb' },
  { id: 'rosemary', zh: '迷迭香', en: 'Rosemary', cls: 'herb' },
  { id: 'thyme', zh: '百里香', en: 'Thyme', cls: 'herb' },
  { id: 'tarragon', zh: '龙蒿', en: 'Tarragon', cls: 'herb' },
  { id: 'lemongrass', zh: '香茅', en: 'Lemongrass', cls: 'herb' },
  { id: 'sage', zh: '鼠尾草', en: 'Sage', cls: 'herb' },
  { id: 'dill', zh: '莳萝', en: 'Dill', cls: 'herb' },
  { id: 'wormwood', zh: '苦艾', en: 'Wormwood', cls: 'herb' },

  // —— 花香 ——
  { id: 'rose', zh: '玫瑰', en: 'Rose', cls: 'floral' },
  { id: 'jasmine', zh: '茉莉', en: 'Jasmine', cls: 'floral' },
  { id: 'elderflower', zh: '接骨木花', en: 'Elderflower', cls: 'floral' },
  { id: 'lavender', zh: '薰衣草', en: 'Lavender', cls: 'floral' },
  { id: 'violet', zh: '紫罗兰', en: 'Violet', cls: 'floral' },
  { id: 'orange_blossom', zh: '橙花', en: 'Orange Blossom', cls: 'floral' },

  // —— 蔬菜 / 植物 ——
  { id: 'tomato', zh: '番茄', en: 'Tomato', cls: 'vegetable' },
  { id: 'cucumber', zh: '黄瓜', en: 'Cucumber', cls: 'vegetable' },
  { id: 'celery', zh: '芹菜', en: 'Celery', cls: 'vegetable' },
  { id: 'beetroot', zh: '甜菜根', en: 'Beetroot', cls: 'vegetable' },
  { id: 'agave', zh: '龙舌兰', en: 'Agave', cls: 'vegetable' },

  // —— 乳 / 甜 ——
  { id: 'cream', zh: '奶油', en: 'Cream', cls: 'dairy' },
  { id: 'milk', zh: '牛奶', en: 'Milk', cls: 'dairy' },
  { id: 'butter', zh: '黄油', en: 'Butter', cls: 'dairy' },
  { id: 'honey', zh: '蜂蜜', en: 'Honey', cls: 'sweet' },
  { id: 'caramel', zh: '焦糖', en: 'Caramel', cls: 'sweet' },
  { id: 'maple', zh: '枫糖', en: 'Maple', cls: 'sweet' },
  { id: 'chocolate', zh: '巧克力', en: 'Chocolate', cls: 'sweet' },
  { id: 'coffee', zh: '咖啡', en: 'Coffee', cls: 'sweet' },

  // —— 烘焙 / 烟熏 ——
  { id: 'smoke', zh: '烟熏', en: 'Smoke', cls: 'roasted' },
  { id: 'toasted_oak', zh: '烤橡木', en: 'Toasted Oak', cls: 'roasted' },
  { id: 'toast', zh: '烤面包', en: 'Toast', cls: 'roasted' },
  { id: 'burnt_sugar', zh: '焦糖化糖', en: 'Burnt Sugar', cls: 'roasted' },

  // —— 烈酒基底 ——
  { id: 'rum', zh: '朗姆', en: 'Rum', cls: 'spirit' },
  { id: 'gin', zh: '金酒', en: 'Gin', cls: 'spirit' },
  { id: 'whisky', zh: '威士忌', en: 'Whisky', cls: 'spirit' },
  { id: 'bourbon', zh: '波本', en: 'Bourbon', cls: 'spirit' },
  { id: 'tequila', zh: '龙舌兰酒', en: 'Tequila', cls: 'spirit' },
  { id: 'brandy', zh: '白兰地', en: 'Brandy', cls: 'spirit' },
  { id: 'calvados', zh: '苹果白兰地', en: 'Calvados', cls: 'spirit' },
  { id: 'vodka', zh: '伏特加', en: 'Vodka', cls: 'spirit' },

  // —— 咸鲜 ——
  { id: 'salt', zh: '盐', en: 'Salt', cls: 'savory' },
  { id: 'seaweed', zh: '海藻', en: 'Seaweed', cls: 'savory' },
  { id: 'olive', zh: '橄榄', en: 'Olive', cls: 'savory' },
  { id: 'mushroom', zh: '蘑菇', en: 'Mushroom', cls: 'savory' },

  // —— 补充：配对表中引用的其余原型 ——
  { id: 'almond', zh: '杏仁', en: 'Almond', cls: 'savory' },
  { id: 'strawberry', zh: '草莓', en: 'Strawberry', cls: 'fruit' },
  { id: 'lychee', zh: '荔枝', en: 'Lychee', cls: 'fruit' },
  { id: 'pea', zh: '青豆', en: 'Pea', cls: 'vegetable' },
  { id: 'chili', zh: '辣椒', en: 'Chili', cls: 'spice' },
  { id: 'green_tea', zh: '绿茶', en: 'Green Tea', cls: 'herb' },
  { id: 'tonic', zh: '汤力水', en: 'Tonic', cls: 'savory' },
  { id: 'campari', zh: '金巴利', en: 'Campari', cls: 'spirit' },
  { id: 'absinthe', zh: '苦艾酒', en: 'Absinthe', cls: 'spirit' },
  { id: 'brown_butter', zh: '焦化黄油', en: 'Brown Butter', cls: 'dairy' },
  { id: 'lamb', zh: '羊肉', en: 'Lamb', cls: 'savory' },
];

/** 原型 id 集合，用于校验配对表没有指向不存在的原型 */
export const ARCHETYPE_IDS: ReadonlySet<string> = new Set(FLAVOR_ARCHETYPES.map((a) => a.id));

export const ARCHETYPE_MAP: ReadonlyMap<string, FlavorArchetype> = new Map(
  FLAVOR_ARCHETYPES.map((a) => [a.id, a]),
);

/**
 * 配对表。无向，每对只写一次。
 * strength: 5 = 教科书级经典，4 = 强推荐，3 = 常见好搭配，2 = 可行，1 = 冷门但有趣
 */
export const PAIRINGS: readonly PairingEntry[] = [
  // ═══ 柑橘 × 其他 ═══
  { a: 'lime', b: 'mint', strength: 5, source: 'flavor_bible', noteZh: 'Mojito 的核心结构，清凉与酸度互补', noteEn: 'Core of the Mojito; cooling complements acidity' },
  { a: 'lime', b: 'ginger', strength: 5, source: 'flavor_bible', noteZh: '酸辣互补，姜的辛辣被酸度提亮', noteEn: 'Sour-heat contrast; acidity brightens ginger' },
  { a: 'lime', b: 'lemongrass', strength: 4, source: 'flavor_matrix', noteZh: '共享柠檬醛与柠檬烯，同族萜烯，天然桥接', noteEn: 'Shared citral/limonene; natural terpene bridge' },
  { a: 'lime', b: 'tequila', strength: 5, source: 'flavor_bible', noteZh: 'Margarita 原型；植物感与酸度互相托举', noteEn: 'Margarita archetype; vegetal and acid lift each other' },
  { a: 'lime', b: 'rum', strength: 5, source: 'flavor_bible', noteZh: 'Daiquiri 原型，最干净的酸糖结构', noteEn: 'Daiquiri archetype, cleanest sour structure' },
  { a: 'lime', b: 'salt', strength: 5, source: 'flavor_bible', noteZh: '盐抑制苦味、放大甜感与果香', noteEn: 'Salt suppresses bitterness, lifts sweetness' },
  { a: 'lime', b: 'coconut', strength: 4, source: 'flavor_bible', noteZh: '热带经典；椰奶的脂肪包裹酸度', noteEn: 'Tropical classic; fat buffers acidity' },
  { a: 'lime', b: 'basil', strength: 4, source: 'flavor_bible', noteZh: '东南亚风味骨架，罗勒的茴香脑接柑橘', noteEn: 'Southeast Asian backbone; estragole meets citrus' },
  { a: 'lime', b: 'cucumber', strength: 4, source: 'flavor_matrix', noteZh: '共享青叶醇类，清爽叠加', noteEn: 'Shared green leaf alcohols; clean crispness' },
  { a: 'lemon', b: 'thyme', strength: 5, source: 'flavor_bible', noteZh: '共享百里香酚与柠檬烯，地中海经典', noteEn: 'Shared thymol/limonene; Mediterranean classic' },
  { a: 'lemon', b: 'rosemary', strength: 5, source: 'flavor_bible', noteZh: '樟脑与柠檬烯同源，草本柑橘', noteEn: 'Camphor and limonene kin; herbaceous citrus' },
  { a: 'lemon', b: 'honey', strength: 5, source: 'flavor_bible', noteZh: '酸与蜜的经典平衡，Bee\u2019s Knees 原型', noteEn: 'Acid-honey balance; Bee\u2019s Knees archetype' },
  { a: 'lemon', b: 'lavender', strength: 4, source: 'flavor_bible', noteZh: '芳樟醇同时存在于两者，花香柑橘', noteEn: 'Linalool bridges both; floral citrus' },
  { a: 'lemon', b: 'vodka', strength: 3, source: 'flavor_bible', noteZh: '柠檬 drop 结构，靠糖与酸撑起', noteEn: 'Lemon drop structure' },
  { a: 'grapefruit', b: 'rosemary', strength: 5, source: 'flavor_matrix', noteZh: '圆柚酮与萜烯同族，苦香对苦香', noteEn: 'Nootkatone and terpenes; bitter meets bitter' },
  { a: 'grapefruit', b: 'campari', strength: 4, source: 'flavor_bible', noteZh: '苦味叠加，柑橘托底', noteEn: 'Bitters on bitters, citrus underneath' },
  { a: 'grapefruit', b: 'salt', strength: 4, source: 'foodpairing', noteZh: '咸味压低苦味，突出果香', noteEn: 'Salt suppresses bitterness, lifts fruit' },
  { a: 'orange', b: 'chocolate', strength: 5, source: 'flavor_bible', noteZh: '教科书级配对，萜烯与可可碱', noteEn: 'Textbook pairing; terpenes and cocoa' },
  { a: 'orange', b: 'vanilla', strength: 4, source: 'flavor_bible', noteZh: '甜香叠加， Dreamsicle 风格', noteEn: 'Sweet on sweet, Dreamsicle style' },
  { a: 'orange', b: 'coffee', strength: 4, source: 'flavor_matrix', noteZh: '共享呋喃酮类，苦甜柑橘', noteEn: 'Shared furanones; bittersweet citrus' },
  { a: 'bergamot', b: 'gin', strength: 5, source: 'flavor_bible', noteZh: 'Earl Grey 与金酒共享佛手柑', noteEn: 'Earl Grey and gin share bergamot' },
  { a: 'yuzu', b: 'honey', strength: 4, source: 'flavor_bible', noteZh: '日式经典，酸香配蜜甜', noteEn: 'Japanese classic; fragrant acid with honey' },

  // ═══ 水果 × 其他 ═══
  { a: 'pineapple', b: 'rum', strength: 5, source: 'flavor_bible', noteZh: '共享丁酸乙酯，Piña Colada 基础', noteEn: 'Shared ethyl butyrate; Piña Colada base' },
  { a: 'pineapple', b: 'vanilla', strength: 5, source: 'flavor_bible', noteZh: '香兰素与菠萝酯同向，热带甜', noteEn: 'Vanillin and pineapple esters align' },
  { a: 'pineapple', b: 'clove', strength: 4, source: 'flavor_bible', noteZh: '丁香酚压住菠萝的尖酸', noteEn: 'Eugenol tames pineapple sharpness' },
  { a: 'pineapple', b: 'black_pepper', strength: 4, source: 'flavor_matrix', noteZh: '胡椒碱对菠萝酯，辛香提亮', noteEn: 'Piperine lifts pineapple esters' },
  { a: 'passionfruit', b: 'vanilla', strength: 5, source: 'flavor_bible', noteZh: 'Pornstar Martini 原型', noteEn: 'Pornstar Martini archetype' },
  { a: 'passionfruit', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: '热带酯香叠加', noteEn: 'Tropical esters stack' },
  { a: 'peach', b: 'basil', strength: 4, source: 'flavor_matrix', noteZh: 'γ-癸内酯与草蒿脑，果香配草本', noteEn: 'γ-decalactone meets estragole' },
  { a: 'peach', b: 'bourbon', strength: 5, source: 'flavor_bible', noteZh: '核果与香草橡木，经典 Southern', noteEn: 'Stone fruit and vanilla oak; Southern classic' },
  { a: 'apple', b: 'cinnamon', strength: 5, source: 'flavor_bible', noteZh: '教科书配对', noteEn: 'Textbook pairing' },
  { a: 'apple', b: 'calvados', strength: 4, source: 'flavor_bible', noteZh: '同源强化', noteEn: 'Same-origin amplification' },
  { a: 'pear', b: 'ginger', strength: 4, source: 'flavor_bible', noteZh: '乙酸己酯配姜辣素', noteEn: 'Hexyl acetate meets gingerol' },
  { a: 'cherry', b: 'almond', strength: 5, source: 'flavor_bible', noteZh: '苯甲醛同时是两者主香，最强桥接之一', noteEn: 'Benzaldehyde dominates both; strongest bridges' },
  { a: 'cherry', b: 'chocolate', strength: 5, source: 'flavor_bible', noteZh: '经典甜点组合', noteEn: 'Classic dessert pairing' },
  { a: 'cherry', b: 'brandy', strength: 4, source: 'flavor_bible', noteZh: '樱桃白兰地同源', noteEn: 'Kirsch same-origin' },
  { a: 'raspberry', b: 'rose', strength: 4, source: 'flavor_matrix', noteZh: 'β-紫罗兰酮与覆盆子酮同族', noteEn: 'β-ionone and raspberry ketone kin' },
  { a: 'raspberry', b: 'chocolate', strength: 4, source: 'flavor_bible', noteZh: '果酸切油脂', noteEn: 'Fruit acid cuts fat' },
  { a: 'banana', b: 'rum', strength: 5, source: 'flavor_matrix', noteZh: '共享乙酸异戊酯，香蕉朗姆天然同源', noteEn: 'Shared isoamyl acetate' },
  { a: 'banana', b: 'coffee', strength: 3, source: 'flavor_bible', noteZh: '酯香配烘焙苦', noteEn: 'Ester meets roast bitter' },
  { a: 'coconut', b: 'rum', strength: 5, source: 'flavor_bible', noteZh: '热带经典', noteEn: 'Tropical classic' },
  { a: 'coconut', b: 'lime', strength: 4, source: 'flavor_bible', noteZh: '脂肪配酸，解腻', noteEn: 'Fat meets acid' },

  // ═══ 香料 × 其他 ═══
  { a: 'clove', b: 'orange', strength: 5, source: 'flavor_bible', noteZh: '丁香酚与柠檬烯，冬日香料经典', noteEn: 'Eugenol and limonene; winter spice classic' },
  { a: 'clove', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: 'Tiki 常见，香料托底', noteEn: 'Tiki staple' },
  { a: 'cinnamon', b: 'whisky', strength: 4, source: 'flavor_bible', noteZh: '肉桂醛与橡木内酯同向', noteEn: 'Cinnamaldehyde and oak lactone align' },
  { a: 'cinnamon', b: 'coffee', strength: 4, source: 'flavor_bible', noteZh: '辛香配烘焙', noteEn: 'Spice meets roast' },
  { a: 'anise', b: 'absinthe', strength: 5, source: 'flavor_bible', noteZh: '茴香脑同源', noteEn: 'Anethole same-origin' },
  { a: 'anise', b: 'coffee', strength: 4, source: 'flavor_matrix', noteZh: '茴香脑与烘焙呋喃酮', noteEn: 'Anethole with roasted furanones' },
  { a: 'anise', b: 'beetroot', strength: 3, source: 'foodpairing', noteZh: '土臭素与茴香脑的泥土共鸣', noteEn: 'Geosmin and anethole earthy resonance' },
  { a: 'ginger', b: 'honey', strength: 5, source: 'flavor_bible', noteZh: 'Penicillin 原型', noteEn: 'Penicillin archetype' },
  { a: 'ginger', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '姜辣素切油脂，辛辣对橡木', noteEn: 'Gingerol cuts fat; heat meets oak' },
  { a: 'ginger', b: 'pear', strength: 4, source: 'flavor_bible', noteZh: '清甜配辛辣', noteEn: 'Sweet meets heat' },
  { a: 'cardamom', b: 'coffee', strength: 5, source: 'flavor_bible', noteZh: '中东经典，桉叶素提亮烘焙', noteEn: 'Middle Eastern classic; cineole brightens roast' },
  { a: 'cardamom', b: 'gin', strength: 4, source: 'flavor_bible', noteZh: '金酒植物配方常客', noteEn: 'Common gin botanical' },
  { a: 'nutmeg', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: 'Tiki 与蛋酒常见', noteEn: 'Tiki and eggnog staple' },
  { a: 'nutmeg', b: 'cream', strength: 5, source: 'flavor_bible', noteZh: '蛋酒原型', noteEn: 'Eggnog archetype' },
  { a: 'black_pepper', b: 'strawberry', strength: 4, source: 'flavor_matrix', noteZh: '胡椒碱压甜，果香更立体', noteEn: 'Piperine tempers sweetness' },
  { a: 'black_pepper', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '辛辣对杜松子', noteEn: 'Heat meets juniper' },
  { a: 'vanilla', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '香兰素与橡木内酯同源', noteEn: 'Vanillin and oak lactone kin' },
  { a: 'vanilla', b: 'cream', strength: 5, source: 'flavor_bible', noteZh: '教科书配对', noteEn: 'Textbook pairing' },
  { a: 'saffron', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '稀有但优雅，花香配植物', noteEn: 'Rare but elegant' },

  // ═══ 草本 × 其他 ═══
  { a: 'mint', b: 'rum', strength: 5, source: 'flavor_bible', noteZh: 'Mojito 原型', noteEn: 'Mojito archetype' },
  { a: 'mint', b: 'chocolate', strength: 4, source: 'flavor_bible', noteZh: '薄荷脑清凉对可可苦', noteEn: 'Menthol cool meets cocoa bitter' },
  { a: 'mint', b: 'pea', strength: 3, source: 'foodpairing', noteZh: '青绿同族', noteEn: 'Green-on-green' },
  { a: 'basil', b: 'strawberry', strength: 4, source: 'flavor_matrix', noteZh: '草蒿脑与呋喃酮', noteEn: 'Estragole and furaneol' },
  { a: 'basil', b: 'tomato', strength: 5, source: 'flavor_bible', noteZh: '共享青叶醇与己烯醛', noteEn: 'Shared green leaf volatiles' },
  { a: 'basil', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '植物对植物', noteEn: 'Botanical on botanical' },
  { a: 'rosemary', b: 'lamb', strength: 5, source: 'flavor_bible', noteZh: '经典，也适用于咸鲜鸡尾酒', noteEn: 'Classic; works in savory cocktails' },
  { a: 'rosemary', b: 'gin', strength: 4, source: 'flavor_bible', noteZh: '樟脑与杜松子共鸣', noteEn: 'Camphor meets juniper' },
  { a: 'thyme', b: 'honey', strength: 4, source: 'flavor_bible', noteZh: '百里香酚配蜜甜', noteEn: 'Thymol with honey' },
  { a: 'thyme', b: 'whisky', strength: 3, source: 'flavor_bible', noteZh: '草本切油脂', noteEn: 'Herb cuts fat' },
  { a: 'tarragon', b: 'anise', strength: 4, source: 'flavor_matrix', noteZh: '草蒿脑同源，茴香家族', noteEn: 'Estragole kin, anise family' },
  { a: 'lemongrass', b: 'ginger', strength: 4, source: 'flavor_bible', noteZh: '柠檬醛与姜辣素，东南亚骨架', noteEn: 'Citral and gingerol; SE Asian backbone' },
  { a: 'lemongrass', b: 'coconut', strength: 5, source: 'flavor_bible', noteZh: '泰式经典', noteEn: 'Thai classic' },
  { a: 'sage', b: 'brown_butter', strength: 5, source: 'flavor_bible', noteZh: '樟脑配双乙酰，坚果奶油', noteEn: 'Camphor with diacetyl' },
  { a: 'dill', b: 'cucumber', strength: 5, source: 'flavor_bible', noteZh: '共享青叶醇，北欧经典', noteEn: 'Shared green notes; Nordic classic' },
  { a: 'wormwood', b: 'anise', strength: 5, source: 'flavor_bible', noteZh: '苦艾酒核心结构', noteEn: 'Absinthe core structure' },

  // ═══ 花香 × 其他 ═══
  { a: 'rose', b: 'lychee', strength: 5, source: 'flavor_matrix', noteZh: '共享香叶醇与橙花醇，几乎同源', noteEn: 'Shared geraniol/nerol; near-identical' },
  { a: 'rose', b: 'gin', strength: 4, source: 'flavor_bible', noteZh: '花香配植物', noteEn: 'Floral meets botanical' },
  { a: 'rose', b: 'raspberry', strength: 4, source: 'flavor_matrix', noteZh: '紫罗兰酮桥接', noteEn: 'Ionone bridge' },
  { a: 'jasmine', b: 'green_tea', strength: 5, source: 'flavor_bible', noteZh: '茉莉花茶即两者合体', noteEn: 'Jasmine tea is literally both' },
  { a: 'jasmine', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '白花香配杜松子', noteEn: 'White floral meets juniper' },
  { a: 'elderflower', b: 'gin', strength: 5, source: 'flavor_bible', noteZh: '接骨木花与金酒的经典搭配', noteEn: 'Elderflower and gin classic' },
  { a: 'elderflower', b: 'cucumber', strength: 4, source: 'flavor_bible', noteZh: '清新叠加', noteEn: 'Freshness stacks' },
  { a: 'lavender', b: 'honey', strength: 4, source: 'flavor_bible', noteZh: '芳樟醇配蜜甜', noteEn: 'Linalool with honey' },
  { a: 'lavender', b: 'lemon', strength: 4, source: 'flavor_bible', noteZh: '同一分子的两种表达', noteEn: 'Two expressions of linalool' },
  { a: 'violet', b: 'chocolate', strength: 4, source: 'flavor_matrix', noteZh: '紫罗兰酮配可可', noteEn: 'Ionone with cocoa' },
  { a: 'orange_blossom', b: 'almond', strength: 5, source: 'flavor_bible', noteZh: '苯甲醛与橙花醇，经典甜点组合', noteEn: 'Benzaldehyde and nerol; classic dessert' },

  // ═══ 蔬菜 / 植物 × 其他 ═══
  { a: 'tomato', b: 'basil', strength: 5, source: 'flavor_bible', noteZh: '共享青叶挥发物', noteEn: 'Shared green leaf volatiles' },
  { a: 'tomato', b: 'vodka', strength: 5, source: 'flavor_bible', noteZh: 'Bloody Mary 原型', noteEn: 'Bloody Mary archetype' },
  { a: 'tomato', b: 'celery', strength: 5, source: 'flavor_bible', noteZh: '咸鲜骨架', noteEn: 'Savory backbone' },
  { a: 'cucumber', b: 'gin', strength: 5, source: 'flavor_bible', noteZh: '青叶醇配杜松子', noteEn: 'Green alcohols meet juniper' },
  { a: 'cucumber', b: 'mint', strength: 4, source: 'flavor_bible', noteZh: '清凉叠加', noteEn: 'Cool stacks' },
  { a: 'celery', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '植物感延伸', noteEn: 'Vegetal extension' },
  { a: 'beetroot', b: 'gin', strength: 3, source: 'flavor_matrix', noteZh: '土臭素配植物', noteEn: 'Geosmin meets botanical' },
  { a: 'beetroot', b: 'honey', strength: 4, source: 'flavor_bible', noteZh: '土甜互补', noteEn: 'Earthy-sweet complement' },
  { a: 'agave', b: 'lime', strength: 5, source: 'flavor_bible', noteZh: '龙舌兰酒与青柠的原生搭配', noteEn: 'Native tequila-lime pairing' },
  { a: 'agave', b: 'grapefruit', strength: 4, source: 'flavor_bible', noteZh: 'Paloma 原型', noteEn: 'Paloma archetype' },

  // ═══ 乳 / 甜 × 其他 ═══
  { a: 'cream', b: 'coffee', strength: 5, source: 'flavor_bible', noteZh: 'Irish Coffee 原型', noteEn: 'Irish Coffee archetype' },
  { a: 'cream', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '奶油利口酒结构', noteEn: 'Cream liqueur structure' },
  { a: 'milk', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: '奶洗朗姆的经典结构', noteEn: 'Milk-washed rum classic' },
  { a: 'butter', b: 'rum', strength: 5, source: 'flavor_bible', noteZh: 'Hot Buttered Rum 原型', noteEn: 'Hot Buttered Rum archetype' },
  { a: 'honey', b: 'whisky', strength: 4, source: 'flavor_bible', noteZh: '蜜甜配橡木', noteEn: 'Honey meets oak' },
  { a: 'caramel', b: 'salt', strength: 5, source: 'flavor_bible', noteZh: '咸焦糖，盐提甜', noteEn: 'Salted caramel; salt lifts sweet' },
  { a: 'caramel', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '共享麦芽酚与呋喃酮', noteEn: 'Shared maltol/furanones' },
  { a: 'maple', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '枫糖与橡木，北美经典', noteEn: 'Maple and oak; North American classic' },
  { a: 'maple', b: 'coffee', strength: 4, source: 'flavor_bible', noteZh: '葫芦巴内酯在两者中都存在', noteEn: 'Sotolon exists in both' },
  { a: 'chocolate', b: 'chili', strength: 5, source: 'flavor_bible', noteZh: '墨西哥经典，辛辣提香', noteEn: 'Mexican classic' },
  { a: 'chocolate', b: 'whisky', strength: 4, source: 'flavor_bible', noteZh: '可可配橡木', noteEn: 'Cocoa with oak' },
  { a: 'coffee', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: 'Espresso Martini 变体', noteEn: 'Espresso Martini variant' },
  { a: 'coffee', b: 'tonic', strength: 3, source: 'foodpairing', noteZh: 'Espresso Tonic，苦对苦', noteEn: 'Espresso Tonic; bitter on bitter' },

  // ═══ 烟熏 / 烘焙 × 其他 ═══
  { a: 'smoke', b: 'honey', strength: 5, source: 'flavor_bible', noteZh: '烟熏配蜜甜，Penicillin 结构', noteEn: 'Smoke and honey; Penicillin structure' },
  { a: 'smoke', b: 'orange', strength: 4, source: 'flavor_matrix', noteZh: '愈创木酚与柠檬烯，一暗一亮', noteEn: 'Guaiacol and limonene; dark and bright' },
  { a: 'smoke', b: 'lime', strength: 4, source: 'flavor_matrix', noteZh: '同族萜烯托住烟熏', noteEn: 'Terpenes carry the smoke' },
  { a: 'smoke', b: 'ginger', strength: 4, source: 'flavor_bible', noteZh: '两者都带刺激感', noteEn: 'Both bring heat' },
  { a: 'smoke', b: 'maple', strength: 5, source: 'flavor_bible', noteZh: '烟熏枫糖，北美烧烤经典', noteEn: 'Smoked maple; BBQ classic' },
  { a: 'toasted_oak', b: 'vanilla', strength: 5, source: 'flavor_bible', noteZh: '橡木桶陈化的双主角', noteEn: 'Both key to oak maturation' },
  { a: 'toasted_oak', b: 'whisky', strength: 5, source: 'flavor_bible', noteZh: '威士忌的本质', noteEn: 'The essence of whisky' },
  { a: 'toast', b: 'butter', strength: 5, source: 'flavor_bible', noteZh: '糠醛配双乙酰', noteEn: 'Furfural with diacetyl' },
  { a: 'burnt_sugar', b: 'rum', strength: 4, source: 'flavor_bible', noteZh: '深色朗姆的焦糖调', noteEn: 'Dark rum caramel notes' },

  // ═══ 咸鲜 × 其他 ═══
  { a: 'salt', b: 'caramel', strength: 5, source: 'flavor_bible', noteZh: '盐提甜、压苦', noteEn: 'Salt lifts sweet, suppresses bitter' },
  { a: 'salt', b: 'grapefruit', strength: 4, source: 'foodpairing', noteZh: '咸味突出柑橘', noteEn: 'Salt amplifies citrus' },
  { a: 'seaweed', b: 'gin', strength: 3, source: 'flavor_bible', noteZh: '海洋咸鲜配植物', noteEn: 'Ocean savory meets botanical' },
  { a: 'olive', b: 'gin', strength: 4, source: 'flavor_bible', noteZh: 'Dirty Martini', noteEn: 'Dirty Martini' },
  { a: 'mushroom', b: 'whisky', strength: 3, source: 'flavor_matrix', noteZh: '泥土与橡木，鲜味叠加', noteEn: 'Earthy oak, umami stacks' },
];

/** 配对索引：按 (a,b) 无序查找 */
export function buildPairingIndex(
  entries: readonly PairingEntry[] = PAIRINGS,
): ReadonlyMap<string, PairingEntry> {
  const map = new Map<string, PairingEntry>();
  for (const e of entries) {
    map.set(`${e.a}|${e.b}`, e);
    map.set(`${e.b}|${e.a}`, e);
  }
  return map;
}

/**
 * 原料 → 风味原型 的映射。
 * 用标签推断 + 显式覆盖，避免为每条原料手写原型。
 */
export const INGREDIENT_ARCHETYPE_HINTS: Readonly<Record<string, readonly string[]>> = {
  'acid-lime-juice': ['lime'],
  'acid-lemon-juice': ['lemon'],
  'juice-grapefruit': ['grapefruit'],
  'spirit-white-rum': ['rum'],
  'spirit-gin-london-dry': ['gin'],
  'spirit-rye-whiskey': ['whisky'],
  'spirit-bourbon': ['whisky', 'bourbon'],
  'spirit-islay-scotch': ['whisky', 'smoke'],
  'spirit-tequila-blanco': ['tequila', 'agave'],
  'spirit-cognac-vsop': ['brandy'],
  'spirit-vodka': ['vodka'],
  'syrup-honey': ['honey'],
  'syrup-lemongrass': ['lemongrass'],
  'syrup-ginger': ['ginger'],
  'syrup-orgeat': ['almond'],
  'syrup-passion': ['passionfruit'],
  'syrup-simple-1-1': [],
  'syrup-simple-2-1': [],
  'liqueur-campari': ['orange'],
  'liqueur-sweet-vermouth': ['wormwood'],
  'liqueur-dry-vermouth': ['wormwood'],
  'liqueur-cointreau': ['orange'],
  'liqueur-green-chartreuse': ['anise', 'mint'],
  'liqueur-maraska': ['cherry'],
  'liqueur-coffee': ['coffee'],
  'bitters-angostura': ['clove', 'cinnamon'],
  'bitters-orange': ['orange'],
  'bitters-peychauds': ['anise'],
  'modifier-absinthe': ['anise', 'wormwood'],
  'modifier-smoked-water': ['smoke'],
  'modifier-tonic-water': ['lemon'],
  'modifier-saline-20': ['salt'],
  'juice-pineapple-clarified': ['pineapple'],
  'juice-tomato-clarified': ['tomato'],
  // —— 基础辅料、果皮、香料、乳制品、果酱与果泥 ——
  'prep-water': [],
  'prep-sugar-white': [],
  'prep-water-mineral': [],
  'prep-soda-water': [],
  'prep-ginger-beer': ['ginger'],
  'prep-ginger-ale': ['ginger'],
  'prep-cola': ['caramel', 'cinnamon'],
  'prep-coconut-water': ['coconut'],
  'prep-orange-juice': ['orange'],
  'prep-espresso': ['coffee'],
  'prep-water-orange-blossom': ['orange_blossom'],
  'prep-water-rose': ['rose'],
  'prep-sugar-demerara': ['caramel'],
  'prep-sugar-brown': ['caramel', 'burnt_sugar'],
  'prep-sugar-rock': ['caramel'],
  'prep-sugar-fructose': [],
  'prep-sugar-glucose': [],
  'prep-honey-raw': ['honey'],
  'prep-maple-syrup': ['maple'],
  'prep-agave-nectar': ['agave'],
  'prep-peel-lemon': ['lemon'],
  'prep-peel-lime': ['lime'],
  'prep-peel-orange': ['orange'],
  'prep-peel-grapefruit': ['grapefruit'],
  'prep-peel-yuzu': ['yuzu'],
  'prep-peel-chenpi': ['orange'],
  'prep-spice-cinnamon': ['cinnamon'],
  'prep-spice-clove': ['clove'],
  'prep-spice-star-anise': ['anise'],
  'prep-spice-cardamom': ['cardamom'],
  'prep-spice-nutmeg': ['nutmeg'],
  'prep-spice-black-pepper': ['black_pepper'],
  'prep-spice-vanilla-bean': ['vanilla'],
  'prep-spice-ginger-fresh': ['ginger'],
  'prep-spice-allspice': ['clove', 'cinnamon', 'nutmeg'],
  'prep-spice-chili': ['chili'],
  'prep-spice-lemongrass': ['lemongrass'],
  'prep-spice-mint': ['mint'],
  'prep-spice-rosemary': ['rosemary'],
  'prep-spice-basil': ['basil'],
  'prep-spice-thyme': ['thyme'],
  'prep-spice-rose-petals': ['rose'],
  'prep-spice-lavender': ['lavender'],
  'prep-spice-tea-earl-grey': ['bergamot'],
  'prep-spice-tea-jasmine': ['jasmine', 'green_tea'],
  'prep-spice-coffee-bean': ['coffee'],
  'prep-spice-cacao-nibs': ['chocolate'],
  'prep-additive-salt-sea': ['salt'],
  'dairy-whole-milk': ['milk'],
  'dairy-heavy-cream': ['cream'],
  'dairy-coconut-cream': ['coconut', 'cream'],
  'dairy-butter-unsalted': ['butter'],
  'prep-jam-orange-marmalade': ['orange'],
  'prep-jam-strawberry': ['strawberry'],
  'prep-jam-raspberry': ['raspberry'],
  'prep-jam-yuzu-honey': ['yuzu', 'honey'],
  'prep-puree-passionfruit': ['passionfruit'],
  'prep-puree-peach': ['peach'],
  'prep-puree-strawberry': ['strawberry'],
  'prep-puree-raspberry': ['raspberry'],
  'prep-puree-yuzu': ['yuzu'],
  'prep-puree-pineapple': ['pineapple'],
  'prep-puree-lychee': ['lychee'],
  'prep-puree-banana': ['banana'],
};
