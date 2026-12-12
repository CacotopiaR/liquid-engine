/**
 * 由 ABV 与糖度推导密度等衍生数值
 *
 * 为什么需要这个
 * --------------
 * 品牌数据源（Open Food Facts、维基百科、官网）通常只给 **ABV**。
 * 但配方计算要的是「体积 → 重量」的换算，也就是必须知道密度：
 *
 *     原料 i 重量(g) = v_i × density_i × Scale Factor
 *
 * 糖度(Brix) 与总酸(TA) 更是几乎没人公开。
 * 所以这里用一套**显式声明、可复核**的估算模型把这几个数补齐，
 * 并把估算结果标记为低可信度，而不是假装它们是实测值。
 *
 * 模型（线性近似，20 °C）
 * ----------------------
 *     density ≈ 0.9982 + 0.00489 × Brix − 0.00126 × ABV
 *
 * 系数是这么定的：
 *   - 纯水 20 °C 密度 0.9982 g/mL；
 *   - 65 °Brix 蔗糖溶液实测约 1.3163 g/mL → (1.3163−0.9982)/65 ≈ 0.00489；
 *   - 乙醇项由 Lange 1967 的乙醇-水密度表反推（见下）。
 *
 * 乙醇项对照（Lange 1967，20 °C，**体积分数**口径）
 * -------------------------------------------------
 *   体积%   表值 g/mL   本模型   误差
 *     0     0.99823     0.9982   −0.00003
 *    12.4   0.98187     0.98258  +0.00071
 *    15.0   0.97910     0.97930  +0.00020
 *    20.2   0.97336     0.97275  −0.00061
 *
 * 口径坑：网上很多「20 % 乙醇密度 0.9687」是**质量分数**口径，
 *      换算成体积分数约 24 %。混用会差出 0.005 g/mL，测试里踩过这个坑。
 *
 * 验算：
 *   2:1 糖浆(Brix 65, ABV 0) → 1.316 g/mL  ✓
 *   40 % 烈酒(Brix 0)        → 0.948 g/mL  ✓（真值约 0.949）
 *
 * 已知误差
 * --------
 * 真实的乙醇-糖-水三元体系并非线性叠加，本模型在
 * 「高酒精度 + 高糖度」同时出现时会偏高约 1–3 %，
 * 即 100 mL 换算成重量可能多算 1–3 g。
 * 这对吧台备料完全够用（本来称量也有误差），
 * 但**不能**当作分析化学数据使用。
 */

import type { ComponentCategory } from '@liquid/types';

/** 密度线性模型的系数（公开可复核） */
export interface DensityModel {
  /** 纯水 20 °C 密度 g/mL */
  waterDensity: number;
  /** 每 1 °Brix 带来的密度增量 */
  brixCoefficient: number;
  /** 每 1 % ABV 带来的密度减量 */
  abvCoefficient: number;
}

export const DENSITY_MODEL: DensityModel = {
  waterDensity: 0.9982,
  brixCoefficient: 0.00489,
  abvCoefficient: 0.00126,
};

/** 估算密度的误差带 ±g/mL，用于在 UI 上如实标注 */
export const DENSITY_ERROR_BAND = 0.02;

const MIN_DENSITY = 0.78; // 纯乙醇约 0.789，比这更低一定是数据错了
const MAX_DENSITY = 1.45; // 再高就不是能倒出来的液体了

/**
 * 由 ABV 与 Brix 估算密度 g/mL。
 *
 * @param abv  酒精度 0–100（百分数，40 表示 40 % ABV）
 * @param brix 糖度 0–100（蔗糖当量）
 */
export function estimateDensity(abv: number, brix: number): number {
  const a = clamp(abv, 0, 100);
  const b = clamp(brix, 0, 100);
  const raw =
    DENSITY_MODEL.waterDensity +
    DENSITY_MODEL.brixCoefficient * b -
    DENSITY_MODEL.abvCoefficient * a;
  return round(clamp(raw, MIN_DENSITY, MAX_DENSITY), 4);
}

/**
 * 风格规则：按名称关键词估糖度与总酸。
 *
 * 顺序敏感 —— **先匹配到的先赢**，所以更具体的词必须排在更泛的词前面
 * （'creme de cassis' 要排在 'creme' 前面）。
 *
 * 数值是同类产品的常见区间中位值，不是实测值。
 * 用户拿到货之后可以在原料库里改。
 */
export interface StyleRule {
  /** 匹配名称用小写关键词（对 nameEn + slug 做小写匹配） */
  match: readonly string[];
  /** 典型糖度 °Brix */
  brix: number;
  /** 典型总酸 TA % */
  ta: number;
  /** 这个数字代表什么风格，用于溯源说明 */
  label: string;
}

export const STYLE_RULES: readonly StyleRule[] = [
  // ——— 苦精 / 糖浆 / 碳酸饮料（先于果味与花香利口酒匹配，避免糖浆或汤力水误入利口酒） ———
  { match: ['angostura', 'peychaud', 'bitters'], brix: 5, ta: 0.3, label: '苦精' },
  { match: ['grenadine'], brix: 55, ta: 0.8, label: '石榴糖浆' },
  { match: ['rich demerara', 'demerara syrup', 'rich simple', 'gum syrup', 'demerara gum', 'agave syrup', 'agave nectar'], brix: 65, ta: 0.05, label: '2:1 浓糖浆' },
  { match: ['orgeat'], brix: 52, ta: 0.05, label: '杏仁糖浆' },
  { match: ['cinnamon syrup', 'vanilla syrup', 'caramel syrup', 'gingerbread syrup', 'rose syrup', 'lavender syrup', 'elderflower syrup'], brix: 58, ta: 0.05, label: '风味糖浆' },
  { match: ['raspberry syrup', 'hibiscus syrup', 'passion fruit syrup', 'yuzu syrup', 'pineapple gum'], brix: 56, ta: 0.6, label: '果酸风味糖浆' },
  { match: ['fiery ginger', 'ginger syrup'], brix: 54, ta: 0.15, label: '姜味糖浆' },
  { match: ['pink grapefruit soda', 'grapefruit soda'], brix: 9, ta: 0.35, label: '西柚苏打' },
  { match: ['tonic water', 'indian tonic', 'mediterranean tonic', 'elderflower tonic'], brix: 8.5, ta: 0.25, label: '汤力水' },
  { match: ['ginger beer', 'ginger ale'], brix: 9, ta: 0.15, label: '姜味碳酸饮料' },
  { match: ['club soda', 'soda water'], brix: 0, ta: 0.05, label: '苏打水' },
  { match: ['old tom gin'], brix: 3, ta: 0, label: '老汤姆金酒' },

  // ——— 糖度很高的果味利口酒 ———
  { match: ['creme de cassis', 'crème de cassis', 'cassis'], brix: 40, ta: 0.4, label: '黑加仑利口酒' },
  { match: ['creme de mure', 'blackberry liqueur'], brix: 35, ta: 0.3, label: '黑莓利口酒' },
  { match: ['creme de cacao', 'cacao'], brix: 40, ta: 0.1, label: '可可利口酒' },
  { match: ['creme de menthe', 'menthe-pastille', 'menthe'], brix: 40, ta: 0.1, label: '薄荷利口酒' },
  { match: ['creme de violette'], brix: 35, ta: 0.1, label: '紫罗兰利口酒' },
  { match: ['maraschino'], brix: 35, ta: 0.2, label: '黑樱桃利口酒' },
  { match: ['creme de banane', 'banane du bresil', 'banana liqueur'], brix: 35, ta: 0.1, label: '香蕉利口酒' },
  { match: ['dry curacao', 'dry curaçao'], brix: 21, ta: 0.15, label: '干型库拉索橙酒' },
  { match: ['triple sec', 'cointreau', 'grand marnier', 'combier', 'curacao', 'curaçao', 'creole shrubb', 'mandarine napoleon', 'solerno', 'citronge', 'triplum', 'parfait amour'], brix: 28, ta: 0.2, label: '橙味利口酒' },
  { match: ['advocaat'], brix: 30, ta: 0.2, label: '蛋黄利口酒' },
  { match: ['limoncello'], brix: 30, ta: 0.3, label: '柠檬利口酒' },
  { match: ['italicus', 'rosolio'], brix: 22, ta: 0.25, label: '佛手柑利口酒' },
  { match: ['pamplemousse'], brix: 32, ta: 0.35, label: '西柚利口酒' },
  { match: ['midori', 'melon liqueur'], brix: 35, ta: 0.2, label: '蜜瓜利口酒' },
  { match: ['sambuca', 'anisette', 'anise'], brix: 35, ta: 0.1, label: '茴香利口酒' },
  { match: ['amaretto', 'disaronno', 'creme de noyaux', 'noyaux'], brix: 32, ta: 0.1, label: '杏仁利口酒' },
  { match: ['frangelico', 'hazelnut'], brix: 28, ta: 0.1, label: '榛子利口酒' },
  { match: ['chocolate liqueur', 'mozart', 'godiva'], brix: 34, ta: 0.1, label: '巧克力利口酒' },
  { match: ['mr black', 'cold brew coffee'], brix: 18, ta: 0.25, label: '冷萃咖啡利口酒' },
  { match: ['kahlua', 'tia maria', 'coffee liqueur', 'borghetti', 'heering coffee'], brix: 35, ta: 0.2, label: '咖啡利口酒' },
  { match: ['baileys', 'irish cream', 'cream liqueur'], brix: 30, ta: 0.25, label: '奶油利口酒' },
  { match: ['chambord', 'framboise liqueur', 'raspberry liqueur', 'raspicello'], brix: 30, ta: 0.4, label: '覆盆子利口酒' },
  { match: ['abricot', 'orchard apricot', 'apricot liqueur', 'apry'], brix: 30, ta: 0.3, label: '杏味利口酒' },
  { match: ['creme de peche', 'peachtree', 'peach liqueur', 'peach schnapps', 'peach'], brix: 30, ta: 0.2, label: '桃味利口酒' },
  { match: ['passoa', 'passoã', 'chinola', 'passion fruit liqueur'], brix: 28, ta: 0.45, label: '百香果利口酒' },
  { match: ['pineapple liqueur', 'caribbean pineapple'], brix: 30, ta: 0.35, label: '菠萝利口酒' },
  { match: ['lychee liqueur', 'rhubarb liqueur', 'hibiscus liqueur', 'sorel', 'creme yvette'], brix: 28, ta: 0.35, label: '花果利口酒' },
  { match: ['vanille', 'vanilla liqueur', 'licor 43', 'tuaca'], brix: 30, ta: 0.1, label: '香草利口酒' },
  { match: ['cherry heering', 'sangue morlacco', 'cherry brandy', 'cherry liqueur'], brix: 30, ta: 0.3, label: '樱桃利口酒' },
  { match: ['malibu'], brix: 28, ta: 0.1, label: '椰香朗姆' },
  { match: ['apfelkorn', 'apple liqueur', 'schnapps'], brix: 22, ta: 0.2, label: '苹果利口酒' },
  { match: ['falernum'], brix: 32, ta: 0.25, label: '法勒南利口酒' },
  { match: ['allspice dram', 'pimento dram'], brix: 28, ta: 0.1, label: '多香果利口酒' },
  { match: ['domaine de canton', 'ginger liqueur', 'ginger of the indies'], brix: 28, ta: 0.15, label: '生姜利口酒' },
  { match: ['ancho reyes'], brix: 24, ta: 0.2, label: '辣椒利口酒' },
  { match: ['drambuie'], brix: 35, ta: 0.1, label: '蜂蜜威士忌利口酒' },
  { match: ['galliano', 'strega', 'benedictine', 'bénédictine', 'chartreuse', 'genepy', 'génépy', 'verveine', 'sapin', 'elisir'], brix: 30, ta: 0.1, label: '草本利口酒' },
  { match: ['elderflower', 'st-germain', 'st germain', 'fiorente'], brix: 25, ta: 0.3, label: '接骨木花利口酒' },
  { match: ['southern comfort'], brix: 25, ta: 0.1, label: '南方安逸' },
  { match: ['goldschlager'], brix: 25, ta: 0.1, label: '金箔肉桂酒' },
  { match: ['jagermeister', 'jägermeister', 'becherovka', 'underberg'], brix: 24, ta: 0.1, label: '草本苦酒' },

  // ——— 苦味开胃酒 / 阿玛罗 ———
  { match: ['campari', 'bitter bianco', 'gran classico', 'contratto bitter'], brix: 20, ta: 0.2, label: '金巴利类苦酒' },
  { match: ['aperol'], brix: 18, ta: 0.3, label: '阿佩罗' },
  { match: ['select aperitivo', 'contratto aperitivo'], brix: 18, ta: 0.3, label: '开胃酒' },
  { match: ['branca menta'], brix: 14, ta: 0.1, label: '薄荷苦精酒' },
  { match: ['fernet'], brix: 8, ta: 0.1, label: '费奈布兰卡类苦酒' },
  { match: ['amaro', 'averna', 'montenegro', 'ramazzotti', 'nonino', 'cynar', 'lucano', 'meletti', 'ciociaro', 'braulio', 'rabarbaro', 'cardamaro', 'sibilla', 'abano', 'nardini', 'vecchia romana'], brix: 18, ta: 0.2, label: '阿玛罗苦酒' },
  { match: ['pimm'], brix: 20, ta: 0.2, label: '皮姆杯' },
  { match: ['lillet', 'dubonnet', 'cocchi americano', 'byrrh', 'quinquina', 'kina', 'cap corse', 'barolo chinato'], brix: 15, ta: 0.35, label: '加香葡萄酒' },
  { match: ['suze', 'salers', 'gentiane'], brix: 12, ta: 0.2, label: '龙胆开胃酒' },

  // ——— 加香葡萄酒 / 味美思 ———
  { match: ['dolin blanc', 'vermouth bianco', 'martini bianco', 'cinzano bianco', 'carpano bianco', 'mancino bianco', 'contratto bianco'], brix: 13, ta: 0.45, label: '半干白味美思' },
  { match: ['carpano', 'antica', 'punt e mes', 'vermouth di torino', 'sweet vermouth', 'rosso', 'rouge vermouth', 'dolin rouge', 'riserva speciale rubino', 'maidenii sweet'], brix: 15, ta: 0.5, label: '甜味美思' },
  { match: ['noilly prat', 'dolin dry', 'dry vermouth', 'extra dry', 'bianco', 'blanc vermouth', 'secco', 'maidenii dry'], brix: 5, ta: 0.6, label: '干味美思' },

  // ——— 无糖水果白兰地 / 渣酿白兰地 ———
  { match: ['kirsch', 'poire williams', 'eau-de-vie', 'eau de vie', 'grappa'], brix: 0, ta: 0, label: '无糖水果 / 渣酿白兰地' },

  // ——— 茴香烈酒 ———
  { match: ['pastis', 'absinthe', 'ricard', 'pernod'], brix: 3, ta: 0.1, label: '茴香烈酒' },

  // ——— 加强葡萄酒（具体雪莉/马德拉/皮诺子风格必须排在泛词之前） ———
  { match: ['pedro ximenez', 'pedro ximénez', 'px sherry'], brix: 40, ta: 0.5, label: '佩德罗希梅内斯雪莉' },
  { match: ['cream sherry', 'east india solera', 'malmsey', 'bual', 'pineau des charentes'], brix: 15, ta: 0.5, label: '甜型加强葡萄酒' },
  { match: ['oloroso', 'amontillado'], brix: 4, ta: 0.5, label: '氧化型雪莉' },
  { match: ['fino', 'manzanilla', 'sherry', 'jerez'], brix: 2, ta: 0.5, label: '菲诺雪莉' },
  { match: ['port', 'tawny', 'ruby'], brix: 10, ta: 0.4, label: '波特酒' },
  { match: ['madeira'], brix: 8, ta: 0.5, label: '马德拉' },
  { match: ['prosecco', 'champagne', 'cava', 'sparkling wine'], brix: 1.5, ta: 0.6, label: '起泡葡萄酒' },

  // ——— 清酒 / 发酵酒 ———
  { match: ['sake', 'junmai', 'ginjo'], brix: 5, ta: 0.2, label: '清酒' },
  { match: ['soju'], brix: 1, ta: 0.05, label: '烧酒' },
  { match: ['baijiu'], brix: 0, ta: 0.1, label: '白酒' },
];

/** 找不到风格规则时的兜底：按类别给个保守值（兼容新版 9 大类与旧版 6 类） */
const CATEGORY_FALLBACK: Readonly<Record<ComponentCategory, { brix: number; ta: number; label: string }>> = {
  spirit: { brix: 0, ta: 0, label: '蒸馏烈酒' },
  liqueur: { brix: 25, ta: 0.15, label: '利口酒（通用推定）' },
  wine_fermented: { brix: 8, ta: 0.5, label: '葡萄酒 / 发酵酒（通用推定）' },
  acid_juice: { brix: 8, ta: 4.5, label: '酸味与果汁（通用推定）' },
  sweetener_syrup: { brix: 52, ta: 0, label: '甜味剂与糖浆（通用推定）' },
  bitters_extract: { brix: 5, ta: 0.3, label: '苦精 / 酊剂（通用推定）' },
  mixer_dairy: { brix: 6, ta: 0.15, label: '软饮 / 茶咖 / 乳制品（通用推定）' },
  homemade_prep: { brix: 40, ta: 0.2, label: '自制备料（通用推定）' },
  garnish_dry: { brix: 0, ta: 0, label: '装饰与干货辅料（通用推定）' },
  // Legacy keys
  modifier: { brix: 12, ta: 0.3, label: '修饰酒（通用推定）' },
  bitters: { brix: 5, ta: 0.3, label: '苦精（通用推定）' },
  syrup: { brix: 48, ta: 0, label: '糖浆（通用推定）' },
  acid_solution: { brix: 0, ta: 6, label: '酸液（通用推定）' },
  clarified_juice: { brix: 10, ta: 0.8, label: '澄清果汁（通用推定）' },
  dairy: { brix: 4.8, ta: 0.15, label: '乳制品 / 植物奶（通用推定）' },
};

export interface StyleEstimate {
  brix: number;
  ta: number;
  /** 命中的规则说明，写进 provenance 便于复核 */
  label: string;
  /** 是命中风格规则还是走了类别兜底 */
  matched: boolean;
}

/**
 * 按名称与类别估糖度 / 总酸。
 *
 * @param nameEn   英文名或 slug（用于关键词匹配）
 * @param category 原料类别（兜底用）
 */
export function estimateStyle(nameEn: string, category: ComponentCategory): StyleEstimate {
  const haystack = nameEn.toLowerCase();
  for (const rule of STYLE_RULES) {
    if (rule.match.some((m) => haystack.includes(m))) {
      return { brix: rule.brix, ta: rule.ta, label: rule.label, matched: true };
    }
  }
  const fb = CATEGORY_FALLBACK[category];
  return { brix: fb.brix, ta: fb.ta, label: fb.label, matched: false };
}

export interface DerivedNumbers {
  brix: number;
  ta: number;
  density: number;
  /** 人话说明这几个数怎么来的 */
  method: string;
  /** 是否全部来自显式提供（没有估算成分） */
  fullyProvided: boolean;
}

export interface DeriveInput {
  category: ComponentCategory;
  nameEn: string;
  abv: number;
  /** 数据源明确给出的糖度；没有就留空让它估 */
  brix?: number;
  /** 数据源明确给出的总酸 */
  ta?: number;
}

/**
 * 补齐一条原料的 brix / ta / density。
 *
 * 显式给出的值优先，缺的那部分才估算 —— 这样将来接入更准的数据源
 * （比如厂商给了糖度）时不用改代码。
 */
export function deriveNumbers(input: DeriveInput): DerivedNumbers {
  const style = estimateStyle(input.nameEn, input.category);
  const brixProvided = typeof input.brix === 'number';
  const taProvided = typeof input.ta === 'number';

  const brix = brixProvided ? clamp(input.brix as number, 0, 100) : style.brix;
  const ta = taProvided ? clamp(input.ta as number, 0, 100) : style.ta;
  const density = estimateDensity(input.abv, brix);

  const parts: string[] = [];
  parts.push(brixProvided ? `糖度 ${brix}（数据源给出）` : `糖度 ${brix}（按「${style.label}」推定）`);
  parts.push(taProvided ? `总酸 ${ta}（数据源给出）` : `总酸 ${ta}（按「${style.label}」推定）`);
  parts.push(`密度 ${density}（由糖度与酒精度按线性模型算出，误差 ±${DENSITY_ERROR_BAND}）`);

  return {
    brix,
    ta,
    density,
    method: parts.join('；'),
    fullyProvided: brixProvided && taProvided,
  };
}

// ————————————————— 小工具 —————————————————

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}