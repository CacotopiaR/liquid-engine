/**
 * 参数化 / 矢量酒液缩略图推导引擎（纯 TypeScript，零 DOM / React / 原生依赖）。
 *
 * 架构边界（01-mixology-engine.md）：
 *   本模块仅输出纯数据结构的 `CocktailVisualSpec`，不包含任何 SVG 标签、JSX 或 UI 主题依赖。
 *   渲染层（`CocktailGlassThumbnail`）仅将此规格映射为矢量图元。
 */

import type {
  CocktailVisualSpec,
  ComponentCategory,
  GarnishType,
  GlasswareShape,
  IceVisualType,
  Ingredient,
  IngredientIndex,
  LiquidClarity,
  LiquidResult,
  Recipe,
  VisualLiquidLayer,
} from '@liquid/types';
import { applyDilution, resolveDilutionRate } from '../physics/dilution';
import { isUnclarifiedDairyIngredient } from '../physics/curdling';
import { clamp, round } from '../utils/numeric';

export interface DeriveVisualOptions {
  /** 若调用方已完成理化计算，可透传 LiquidResult 避免重复估算容量 */
  liquid?: LiquidResult;
  /** 若配方关联了现代工艺 SOP，可传入用于精准识别澄清工艺 */
  sopRecipe?: Recipe;
}

interface OpticalProfile {
  hex: string;
  /** 光学染色权重：苦精/金巴利/咖啡高，无色透明烈酒/水低 */
  tintWeight: number;
  /** 浑浊度 0（水般清澈）– 1（奶油/果泥完全不透明） */
  turbidity: number;
  isSparkling: boolean;
  isFoamAgent: boolean;
}

const HEX_6_RE = /^#([0-9A-Fa-f]{6})$/;
const HEX_3_RE = /^#([0-9A-Fa-f]{3})$/;

/** 各杯型的默认容量参考（ml），用于未填 glasswareMl 时推导液位比例 */
const DEFAULT_GLASS_CAPACITY_ML: Readonly<Record<GlasswareShape, number>> = {
  rocks: 240,
  coupe: 150,
  nick_nora: 130,
  highball: 300,
  collins: 330,
  martini: 165,
  flute: 180,
  tiki: 360,
  mug: 320,
  generic: 200,
};

/** 透明无色基础液色（水 / 纯净烈酒基底） */
const CRYSTAL_CLEAR_HEX = '#DDF0F6';
const DEFAULT_AMBER_HEX = '#C98A3A';
const DEFAULT_FOAM_HEX = '#FAF6EE';
const ESPRESSO_FOAM_HEX = '#D8B78E';

// ———————————————————— 色彩纯函数 ————————————————————

export function normalizeHexColor(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const m6 = HEX_6_RE.exec(trimmed);
  if (m6) return `#${m6[1]!.toUpperCase()}`;
  const m3 = HEX_3_RE.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1]!.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number): string =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function blendHex(hexA: string, hexB: string, ratioB: number): string {
  const t = clamp(ratioB, 0, 1);
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

function mixWeightedHex(samples: readonly { hex: string; weight: number }[]): string {
  let totalW = 0;
  let rAcc = 0;
  let gAcc = 0;
  let bAcc = 0;
  for (const s of samples) {
    if (!(s.weight > 0)) continue;
    const [r, g, b] = hexToRgb(s.hex);
    rAcc += r * s.weight;
    gAcc += g * s.weight;
    bAcc += b * s.weight;
    totalW += s.weight;
  }
  if (totalW <= 0) return CRYSTAL_CLEAR_HEX;
  return rgbToHex(rAcc / totalW, gAcc / totalW, bAcc / totalW);
}

function deriveTopGradientHex(primaryHex: string, clarity: LiquidClarity): string {
  if (clarity === 'crystal') return blendHex(primaryHex, '#F2FAFD', 0.34);
  if (clarity === 'creamy') return blendHex(primaryHex, '#FFFDF9', 0.22);
  if (clarity === 'cloudy') return blendHex(primaryHex, '#FFF9EB', 0.18);
  return blendHex(primaryHex, '#FFEBD2', 0.16);
}

// ———————————————————— 原料光学特征规则 ————————————————————

const FOAM_AGENT_RE = /\b(egg\s*white|aquafaba|albumen|espresso|pineapple)\b|蛋清|蛋白|鹰嘴豆水|浓缩咖啡|菠萝/i;
const SPARKLING_RE =
  /\b(soda|tonic|ginger\s*beer|ginger\s*ale|cola|champagne|prosecco|cava|sparkling|seltzer|fizzy)\b|苏打|汤力|气泡水|姜汁啤酒|干姜水|可乐|香槟|起泡/i;
const FLOAT_NOTE_RE = /\b(float|layered?|top(?:ped)?\s*with|sink)\b|漂浮|分层|顶层|沉底/i;

interface KeywordOpticalRule {
  re: RegExp;
  profile: OpticalProfile;
}

const OPTICAL_RULES: readonly KeywordOpticalRule[] = [
  // 深红 / 宝石红（金巴利、红石榴、洛神花、樱桃、佩肖苦精、红酒）
  {
    re: /\b(campari|peychaud|grenadine|hibiscus|cherry|cranberry|raspberry|strawberry|red\s*wine|shiraz|cabernet|select\s*aperitivo)\b|金巴利|佩肖|红石榴|洛神|樱桃|蔓越莓|覆盆子|草莓|红酒/i,
    profile: { hex: '#C82233', tintWeight: 1.9, turbidity: 0.22, isSparkling: false, isFoamAgent: false },
  },
  // 亮橙红（阿佩罗、血橙）
  {
    re: /\b(aperol|blood\s*orange|contratto\s*aperitivo)\b|阿佩罗|血橙/i,
    profile: { hex: '#F25C24', tintWeight: 1.65, turbidity: 0.22, isSparkling: false, isFoamAgent: false },
  },
  // 极深棕黑（浓缩咖啡、咖啡利口酒、可乐、安高天娜、费奈布兰卡）
  {
    re: /\b(espresso|cold\s*brew|coffee|kahlua|mr\s*black|tia\s*maria)\b|浓缩咖啡|咖啡利口|冷萃/i,
    profile: { hex: '#381D12', tintWeight: 2.3, turbidity: 0.72, isSparkling: false, isFoamAgent: true },
  },
  {
    re: /\b(angostura|aromatic\s*bitters|fernet|cynar|jagermeister|jägermeister|averna|ramazzotti|cola)\b|安高天娜|芳香苦精|费奈|洋蓟|野格|可乐/i,
    profile: { hex: '#5C1F16', tintWeight: 2.4, turbidity: 0.26, isSparkling: false, isFoamAgent: false },
  },
  // 红褐 / 深琥珀（甜味美思、黑朗姆、阿玛罗、雪莉 PX、波特酒）
  {
    re: /\b(sweet\s*vermouth|rosso|rouge\s*vermouth|carpano|antica|punt\s*e\s*mes|dark\s*rum|black\s*rum|amaro|montenegro|pedro\s*ximenez|port|tawny|ruby|benedictine|bénédictine)\b|甜味美思|黑朗姆|阿玛罗|波特酒|红味美思/i,
    profile: { hex: '#7A2D1E', tintWeight: 1.5, turbidity: 0.2, isSparkling: false, isFoamAgent: false },
  },
  // 翠绿 / 草本绿（绿查特、蜜瓜、薄荷、抹茶）
  {
    re: /\b(green\s*chartreuse|midori|melon|creme\s*de\s*menthe|matcha|pandan|pandanus|basil)\b|绿查特|蜜瓜|薄荷利口|抹茶|斑兰|罗勒/i,
    profile: { hex: '#55B454', tintWeight: 1.45, turbidity: 0.24, isSparkling: false, isFoamAgent: false },
  },
  // 蓝 / 紫（蓝柑、紫罗兰、蝶豆花、黑加仑）
  {
    re: /\b(blue\s*curacao|blue\s*curaçao)\b|蓝柑|蓝橙/i,
    profile: { hex: '#1CA6E6', tintWeight: 1.75, turbidity: 0.16, isSparkling: false, isFoamAgent: false },
  },
  {
    re: /\b(violette|creme\s*de\s*violette|butterfly\s*pea|lavender|cassis|blackberry|blueberry)\b|紫罗兰|蝶豆花|薰衣草|黑加仑|黑莓|蓝莓/i,
    profile: { hex: '#7A42B8', tintWeight: 1.5, turbidity: 0.26, isSparkling: false, isFoamAgent: false },
  },
  // 琥珀金（波本、黑麦、苏格兰威士忌、干邑、陈年朗姆、德梅拉拉、蜂蜜、枫糖、杏仁酒）
  {
    re: /\b(bourbon|rye|whiskey|whisky|scotch|cognac|brandy|armagnac|calvados|aged\s*rum|gold\s*rum|anejo|añejo|reposado|demerara|maple|honey|amaretto|drambuie|grand\s*marnier|falernum|caramel)\b|波本|黑麦|威士忌|干邑|白兰地|陈年朗姆|金朗姆|德梅拉拉|黄糖|枫糖|蜂蜜|杏仁利口|焦糖/i,
    profile: { hex: '#C97B27', tintWeight: 1.05, turbidity: 0.14, isSparkling: false, isFoamAgent: false },
  },
  // 亮黄（黄查特、柠檬利口、苏兹、菠萝、百香果、芒果、橙汁）
  {
    re: /\b(pineapple|mango|passion\s*fruit|passionfruit|orange\s*juice|tangerine|apricot|peach)\b|菠萝|芒果|百香果|橙汁|杏|桃/i,
    profile: { hex: '#F0A830', tintWeight: 1.05, turbidity: 0.82, isSparkling: false, isFoamAgent: false },
  },
  {
    re: /\b(yellow\s*chartreuse|strega|galliano|suze|limoncello|lemon|yuzu)\b|黄查特|苏兹|柠檬|柚子/i,
    profile: { hex: '#EED055', tintWeight: 0.85, turbidity: 0.62, isSparkling: false, isFoamAgent: false },
  },
  // 西柚粉橙
  {
    re: /\b(grapefruit|pamplemousse|paloma)\b|西柚|葡萄柚/i,
    profile: { hex: '#EE867A', tintWeight: 0.9, turbidity: 0.72, isSparkling: false, isFoamAgent: false },
  },
  // 青柠淡黄绿
  {
    re: /\b(lime|lemongrass|cucumber|celery)\b|青柠|香茅|黄瓜|芹菜/i,
    profile: { hex: '#C6DC6A', tintWeight: 0.72, turbidity: 0.66, isSparkling: false, isFoamAgent: false },
  },
  // 乳白 / 奶油 / 植物奶 / 杏仁糖浆
  {
    re: /\b(whole\s*milk|milk|heavy\s*cream|cream|coconut\s*cream|coconut\s*milk|oat\s*milk|soy\s*milk|almond\s*milk|baileys|irish\s*cream|orgeat|advocaat)\b|牛奶|奶油|椰浆|椰奶|燕麦奶|豆奶|百利甜|杏仁糖浆/i,
    profile: { hex: '#F2E9D8', tintWeight: 1.15, turbidity: 0.95, isSparkling: false, isFoamAgent: false },
  },
  // 蛋清 / Aquafaba
  {
    re: /\b(egg\s*white|aquafaba)\b|蛋清|蛋白|鹰嘴豆水/i,
    profile: { hex: '#F6F2EA', tintWeight: 0.25, turbidity: 0.45, isSparkling: false, isFoamAgent: true },
  },
  // 淡麦秆黄（干味美思、起泡酒、雪莉 Fino、清酒、姜汁汽水、接骨木花）
  {
    re: /\b(dry\s*vermouth|vermouth\s*bianco|dolin|lillet|cocchi|fino|manzanilla|champagne|prosecco|cava|sparkling\s*wine|elderflower|st[\s-]*germain|ginger\s*beer|ginger\s*ale|sake)\b|干味美思|白味美思|利莱|香槟|起泡酒|接骨木|姜汁|干姜水|清酒/i,
    profile: { hex: '#E6DC9C', tintWeight: 0.35, turbidity: 0.14, isSparkling: false, isFoamAgent: false },
  },
  // 透明无色（金酒、伏特加、白朗姆、银龙舌兰、君度、简单糖浆、苏打水、汤力水、盐水）
  {
    re: /\b(gin|vodka|white\s*rum|silver\s*rum|tequila\s*blanco|blanco|mezcal|cointreau|triple\s*sec|maraschino|simple\s*syrup|soda|tonic|water|saline|coconut\s*water)\b|金酒|伏特加|白朗姆|龙舌兰|梅斯卡尔|君度|橙皮酒|简单糖浆|糖浆|苏打|汤力|矿泉水|盐水|椰子水/i,
    profile: { hex: CRYSTAL_CLEAR_HEX, tintWeight: 0.14, turbidity: 0.06, isSparkling: false, isFoamAgent: false },
  },
];

const CATEGORY_OPTICAL_FALLBACK: Readonly<Record<ComponentCategory, OpticalProfile>> = {
  spirit: { hex: '#D8C9AD', tintWeight: 0.32, turbidity: 0.08, isSparkling: false, isFoamAgent: false },
  liqueur: { hex: '#D98C3B', tintWeight: 0.85, turbidity: 0.2, isSparkling: false, isFoamAgent: false },
  wine_fermented: { hex: '#DCD8BE', tintWeight: 0.45, turbidity: 0.14, isSparkling: false, isFoamAgent: false },
  acid_juice: { hex: '#E4D466', tintWeight: 0.72, turbidity: 0.72, isSparkling: false, isFoamAgent: false },
  sweetener_syrup: { hex: '#E3C26E', tintWeight: 0.4, turbidity: 0.14, isSparkling: false, isFoamAgent: false },
  bitters_extract: { hex: '#682018', tintWeight: 2.2, turbidity: 0.22, isSparkling: false, isFoamAgent: false },
  mixer_dairy: { hex: '#DCD8BE', tintWeight: 0.35, turbidity: 0.15, isSparkling: false, isFoamAgent: false },
  homemade_prep: { hex: '#E3C26E', tintWeight: 0.45, turbidity: 0.18, isSparkling: false, isFoamAgent: false },
  garnish_dry: { hex: '#C98A3A', tintWeight: 0.2, turbidity: 0.1, isSparkling: false, isFoamAgent: false },
  // Legacy keys
  syrup: { hex: '#E3C26E', tintWeight: 0.4, turbidity: 0.14, isSparkling: false, isFoamAgent: false },
  acid_solution: { hex: '#E4D466', tintWeight: 0.72, turbidity: 0.72, isSparkling: false, isFoamAgent: false },
  clarified_juice: { hex: '#DFECBE', tintWeight: 0.32, turbidity: 0.08, isSparkling: false, isFoamAgent: false },
  bitters: { hex: '#682018', tintWeight: 2.2, turbidity: 0.22, isSparkling: false, isFoamAgent: false },
  modifier: { hex: '#DCD8BE', tintWeight: 0.32, turbidity: 0.12, isSparkling: false, isFoamAgent: false },
  dairy: { hex: '#F2E9D8', tintWeight: 1.0, turbidity: 0.9, isSparkling: false, isFoamAgent: false },
};

function resolveIngredientOptical(
  ingredient: Ingredient | undefined,
  fallbackId: string,
): OpticalProfile {
  const combined = ingredient
    ? `${ingredient.id} ${ingredient.name} ${ingredient.nameEn ?? ''}`
    : fallbackId;
  const isSparkling = SPARKLING_RE.test(combined);
  const isFoamAgent = FOAM_AGENT_RE.test(combined);
  const explicitHex = normalizeHexColor(ingredient?.colorHex);

  const isClarifiedJuice =
    ingredient?.category === 'clarified_juice' ||
    ingredient?.subCategory === 'clarified_juice' ||
    ingredient?.subCategory === 'house_clarified';
  const isCloudyAcidJuice =
    !isClarifiedJuice &&
    (ingredient?.category === 'acid_solution' || ingredient?.category === 'acid_juice');

  if (explicitHex) {
    const baseTurbidity = isClarifiedJuice
      ? 0.08
      : isCloudyAcidJuice
        ? 0.7
        : ingredient && isUnclarifiedDairyIngredient(ingredient)
          ? 0.94
          : 0.2;
    return {
      hex: explicitHex,
      tintWeight: 1.35,
      turbidity: baseTurbidity,
      isSparkling,
      isFoamAgent,
    };
  }

  for (const rule of OPTICAL_RULES) {
    if (rule.re.test(combined)) {
      return {
        hex: rule.profile.hex,
        tintWeight: isClarifiedJuice ? rule.profile.tintWeight * 0.5 : rule.profile.tintWeight,
        turbidity: isClarifiedJuice ? 0.08 : rule.profile.turbidity,
        isSparkling: isSparkling || rule.profile.isSparkling,
        isFoamAgent: isFoamAgent || rule.profile.isFoamAgent,
      };
    }
  }

  if (ingredient) {
    const fb = CATEGORY_OPTICAL_FALLBACK[ingredient.category];
    return {
      ...fb,
      turbidity: isUnclarifiedDairyIngredient(ingredient) ? 0.94 : fb.turbidity,
      isSparkling,
      isFoamAgent,
    };
  }

  return {
    hex: DEFAULT_AMBER_HEX,
    tintWeight: 0.5,
    turbidity: 0.25,
    isSparkling,
    isFoamAgent,
  };
}

// ———————————————————— 澄清 / 杯型 / 冰型 / 装饰推导 ————————————————————

function hasClarification(recipe: Recipe, sopRecipe?: Recipe): boolean {
  const clarifiedMethods = new Set(['clarification_milk', 'clarification_agar', 'centrifuge']);
  if (recipe.clarificationMethod && clarifiedMethods.has(recipe.clarificationMethod)) {
    return true;
  }
  if ((recipe.structuredSteps ?? []).some((s) => s.techniqueType && clarifiedMethods.has(s.techniqueType))) {
    return true;
  }
  if (sopRecipe) {
    if (sopRecipe.clarificationMethod && clarifiedMethods.has(sopRecipe.clarificationMethod)) {
      return true;
    }
    if ((sopRecipe.structuredSteps ?? []).some((s) => s.techniqueType && clarifiedMethods.has(s.techniqueType))) {
      return true;
    }
  }
  return false;
}

function parseGlasswareText(raw: string | undefined): GlasswareShape | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  if (text === '') return null;
  if (/nick\s*[&/and]+\s*nora|尼克|诺拉/.test(text)) return 'nick_nora';
  if (/coupe|碟形|香槟碟|阔口/.test(text)) return 'coupe';
  if (/martini|马天尼|马提尼|三角/.test(text)) return 'martini';
  if (/collins|柯林|长饮/.test(text)) return 'collins';
  if (/highball|高球|海波/.test(text)) return 'highball';
  if (/flute|笛形|香槟笛/.test(text)) return 'flute';
  if (/tiki|提基/.test(text)) return 'tiki';
  if (/mug|copper|铜杯|骡子|马克/.test(text)) return 'mug';
  if (/rocks|old\s*fashioned|dof|tumbler|古典|洛克|威士忌杯|矮杯/.test(text)) return 'rocks';
  return null;
}

function parseIceTypeText(raw: string | undefined): IceVisualType | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  if (text === '') return null;
  if (/无冰|纯饮|直饮|neat|\bup\b|none|no\s*ice/.test(text)) return 'none';
  if (/老冰|大冰|大块|king|large|big\s*cube|sphere|冰球/.test(text)) return 'large_cube';
  if (/冰柱|长冰|spear|column/.test(text)) return 'spear';
  if (/碎冰|crushed|shaved/.test(text)) return 'crushed';
  if (/颗粒|pebble|nugget/.test(text)) return 'pebble';
  if (/方冰|标准冰|冰块|cube|rocks/.test(text)) return 'cubes';
  return null;
}

function inferGlasswareShape(
  recipe: Recipe,
  hasSparkling: boolean,
  estimatedFinalVolumeMl: number,
  parsedIce: IceVisualType | null,
): GlasswareShape {
  if (recipe.visualOverride?.glasswareShape) {
    return recipe.visualOverride.glasswareShape;
  }

  const fromText = parseGlasswareText(recipe.glassware);
  if (fromText) return fromText;

  // 空配方且未指定杯型时，平稳降级为通用默认杯型
  if (recipe.lines.length === 0) {
    return 'generic';
  }

  const nameLower = `${recipe.name} ${recipe.notes ?? ''}`.toLowerCase();
  if (/martini|马天尼|马提尼/.test(nameLower)) return 'martini';
  if (/manhattan|曼哈顿/.test(nameLower)) return 'nick_nora';
  if (/negroni|old\s*fashioned|boulevardier|尼格罗尼|古典/.test(nameLower)) return 'rocks';
  if (/mule|骡子/.test(nameLower)) return 'mug';
  if (/mojito|collins|莫吉托|柯林/.test(nameLower)) return 'collins';
  if (/spritz|french\s*75|kir\s*royale|香槟/.test(nameLower)) return 'flute';
  if (/mai\s*tai|zombie|tiki|迈泰|僵尸/.test(nameLower)) return 'tiki';

  if (recipe.technique === 'blended') return 'tiki';
  if (recipe.technique === 'carbonated') {
    return estimatedFinalVolumeMl <= 165 ? 'flute' : 'highball';
  }
  if (hasSparkling && estimatedFinalVolumeMl >= 145) {
    return estimatedFinalVolumeMl >= 240 ? 'collins' : 'highball';
  }
  if (recipe.technique === 'stirred') {
    if (parsedIce === 'large_cube' || parsedIce === 'cubes') return 'rocks';
    if (recipe.glasswareMl !== undefined && recipe.glasswareMl <= 125) return 'nick_nora';
    if (recipe.glasswareMl !== undefined && recipe.glasswareMl >= 200) return 'rocks';
    return 'nick_nora';
  }
  if (recipe.technique === 'shaken') {
    if (parsedIce === 'crushed' || parsedIce === 'pebble') return 'tiki';
    if (parsedIce === 'large_cube' || parsedIce === 'cubes') return 'rocks';
    return 'coupe';
  }
  if (recipe.technique === 'built') {
    if (estimatedFinalVolumeMl >= 160 || hasSparkling) return 'highball';
    return 'rocks';
  }

  return 'generic';
}

function inferIceVisual(
  recipe: Recipe,
  shape: GlasswareShape,
  parsedIce: IceVisualType | null,
  isEmpty: boolean,
): IceVisualType {
  if (recipe.visualOverride?.iceVisual) {
    return recipe.visualOverride.iceVisual;
  }
  if (parsedIce) return parsedIce;
  if (isEmpty) return 'none';

  switch (shape) {
    case 'coupe':
    case 'nick_nora':
    case 'martini':
    case 'flute':
      return 'none';
    case 'rocks':
      return recipe.technique === 'stirred' ? 'large_cube' : 'cubes';
    case 'highball':
      return 'spear';
    case 'collins':
      return 'cubes';
    case 'tiki':
    case 'mug':
      return 'crushed';
    case 'generic':
    default:
      return recipe.technique === 'built' || recipe.technique === 'carbonated' ? 'cubes' : 'none';
  }
}

function inferGarnish(
  recipe: Recipe,
  resolvedIngredients: readonly (Ingredient | undefined)[],
  shape: GlasswareShape,
  hasFoam: boolean,
): { garnish: GarnishType; garnishColorHex?: string } {
  const override = recipe.visualOverride?.garnish;
  if (override) {
    return {
      garnish: override,
      ...(override !== 'none' ? { garnishColorHex: defaultGarnishColor(override) } : {}),
    };
  }

  if (recipe.lines.length === 0) {
    return { garnish: 'none' };
  }

  const haystack = [
    recipe.name,
    recipe.notes ?? '',
    ...(recipe.aromaTags ?? []),
    ...resolvedIngredients.map((i) => (i ? `${i.id} ${i.name} ${i.nameEn ?? ''}` : '')),
  ]
    .join(' ')
    .toLowerCase();

  if (/\bespresso\b|浓缩咖啡|咖啡马天尼/.test(haystack) && hasFoam) {
    return { garnish: 'espresso_beans', garnishColorHex: '#3B2316' };
  }
  if (/\bolive\b|橄榄|dirty\s*martini/.test(haystack) || (shape === 'martini' && /dry\s*vermouth|干味美思/.test(haystack))) {
    return { garnish: 'olive', garnishColorHex: '#7A9A45' };
  }
  if (/\bcherry\b|樱桃|manhattan|曼哈顿|maraschino/.test(haystack)) {
    return { garnish: 'cherry', garnishColorHex: '#B81D2A' };
  }
  if (/\bmint\b|menthol|薄荷|mojito|julep|莫吉托/.test(haystack)) {
    return { garnish: 'mint_sprig', garnishColorHex: '#3EC47C' };
  }
  if (/\bsalt\s*rim\b|盐边|margarita|玛格丽特/.test(haystack)) {
    return { garnish: 'salt_rim', garnishColorHex: '#E8EEF2' };
  }
  if (hasFoam && /\bbitters\b|苦精|angostura|安高天娜/.test(haystack)) {
    return { garnish: 'foam_art', garnishColorHex: '#9C2B22' };
  }
  if (/\blime\b|青柠/.test(haystack)) {
    return {
      garnish: shape === 'rocks' || recipe.technique === 'stirred' ? 'citrus_twist' : 'citrus_wheel',
      garnishColorHex: '#9CD44A',
    };
  }
  if (/\borange\b|血橙|甜橙|negroni|old\s*fashioned|campari|aperol|尼格罗尼|古典/.test(haystack)) {
    return { garnish: 'citrus_twist', garnishColorHex: '#F59E0B' };
  }
  if (/\blemon\b|yuzu|citral|limonene|柠檬|柚子/.test(haystack)) {
    return {
      garnish: recipe.technique === 'stirred' ? 'citrus_twist' : 'citrus_wheel',
      garnishColorHex: '#F3D24A',
    };
  }

  return { garnish: 'none' };
}

function defaultGarnishColor(garnish: GarnishType): string {
  switch (garnish) {
    case 'citrus_wheel':
      return '#C7DF56';
    case 'citrus_twist':
      return '#F59E0B';
    case 'cherry':
      return '#B81D2A';
    case 'olive':
      return '#7A9A45';
    case 'mint_sprig':
      return '#3EC47C';
    case 'salt_rim':
      return '#E8EEF2';
    case 'espresso_beans':
      return '#3B2316';
    case 'foam_art':
      return '#9C2B22';
    case 'none':
    default:
      return '#F59E0B';
  }
}

function toIngredientMap(
  ingredients?: IngredientIndex | readonly Ingredient[],
): IngredientIndex {
  if (!ingredients) return new Map();
  if (Array.isArray(ingredients)) {
    return new Map(ingredients.map((i) => [i.id, i]));
  }
  return ingredients as IngredientIndex;
}

// ———————————————————— 主推导入口 ————————————————————

/**
 * 根据配方及原料库推导参数化酒液缩略图渲染规格。
 *
 * 特性：
 *   - 缺失 `ingredients` 或可选字段时平稳降级，绝不抛异常；
 *   - 若 `recipe.visualOverride` 存在手动配置，对应维度严格优先；
 *   - 支持澄清工艺降浊提亮、分层/Float 识别、泡沫层与冰型几何推导。
 */
export function deriveCocktailVisualSpec(
  recipe: Recipe,
  ingredients?: IngredientIndex | readonly Ingredient[],
  options: DeriveVisualOptions = {},
): CocktailVisualSpec {
  const index = toIngredientMap(ingredients);
  const override = recipe.visualOverride;
  const parsedIce = parseIceTypeText(recipe.iceType);

  const activeLines = (recipe.lines ?? []).filter(
    (l) => Number.isFinite(l.volumeMl) && l.volumeMl > 0,
  );
  const hasExplicitColorOverride =
    normalizeHexColor(override?.liquidColorHex) !== null ||
    (override?.layers !== undefined && override.layers.length > 0);
  const isEmpty = activeLines.length === 0 && !hasExplicitColorOverride;

  const resolvedEntries = activeLines.map((line) => {
    const ing = index.get(line.ingredientId);
    const optical = resolveIngredientOptical(ing, line.ingredientId);
    const isFloat = FLOAT_NOTE_RE.test(line.note ?? '');
    return { line, ing, optical, isFloat };
  });

  const hasSparkling =
    recipe.technique === 'carbonated' || resolvedEntries.some((e) => e.optical.isSparkling);

  // 估算成品容量（优先复用已传入的 LiquidResult）
  let finalVolumeMl = options.liquid?.finalVolumeMl ?? 0;
  if (finalVolumeMl <= 0 && activeLines.length > 0) {
    const rawMl = activeLines.reduce((sum, l) => sum + l.volumeMl, 0);
    let dilutionRate = 0;
    try {
      dilutionRate = resolveDilutionRate(recipe.technique, { customRate: recipe.customDilution });
    } catch {
      dilutionRate = 0;
    }
    finalVolumeMl = applyDilution(rawMl, dilutionRate).finalVolumeMl;
  }

  const glasswareShape = inferGlasswareShape(recipe, hasSparkling, finalVolumeMl, parsedIce);
  const iceVisual = inferIceVisual(recipe, glasswareShape, parsedIce, isEmpty);

  if (isEmpty) {
    const garnish = override?.garnish ?? 'none';
    return {
      glasswareShape,
      fillRatio: 0,
      primaryColorHex: CRYSTAL_CLEAR_HEX,
      topColorHex: '#EFF8FB',
      opacity: 0.2,
      clarity: 'crystal',
      iceVisual,
      hasFoam: override?.foamLayer === true,
      ...(override?.foamLayer === true ? { foamColorHex: DEFAULT_FOAM_HEX } : {}),
      hasBubbles: false,
      layers: [],
      garnish,
      ...(garnish !== 'none' ? { garnishColorHex: defaultGarnishColor(garnish) } : {}),
      isOverfilled: false,
      isEmpty: true,
    };
  }

  // 光学浑浊度与澄清度评估
  const clarified = hasClarification(recipe, options.sopRecipe);
  const totalRawMl = resolvedEntries.reduce((sum, e) => sum + e.line.volumeMl, 0);
  const hasUnclarifiedDairy = resolvedEntries.some(
    (e) => e.ing !== undefined && isUnclarifiedDairyIngredient(e.ing),
  );

  let weightedTurbidity = 0;
  let weightedPigment = 0;
  if (totalRawMl > 0) {
    for (const e of resolvedEntries) {
      const share = e.line.volumeMl / totalRawMl;
      weightedTurbidity += share * e.optical.turbidity;
      weightedPigment += share * e.optical.tintWeight;
    }
  }

  // 摇酒带果汁会引入微气泡与乳化感，轻度提升浑浊度
  if (recipe.technique === 'shaken' && !clarified && weightedTurbidity > 0.15) {
    weightedTurbidity = Math.min(1, weightedTurbidity + 0.12);
  }

  let clarity: LiquidClarity;
  let derivedOpacity: number;
  if (clarified) {
    clarity = 'crystal';
    derivedOpacity = round(clamp(0.38 + weightedPigment * 0.12, 0.36, 0.54), 2);
  } else if (hasUnclarifiedDairy || weightedTurbidity >= 0.78) {
    clarity = 'creamy';
    derivedOpacity = 0.93;
  } else if (weightedTurbidity >= 0.3) {
    clarity = 'cloudy';
    derivedOpacity = round(clamp(0.76 + weightedTurbidity * 0.14, 0.76, 0.88), 2);
  } else if (weightedPigment < 0.28) {
    clarity = 'crystal';
    derivedOpacity = round(clamp(0.38 + weightedPigment * 0.45, 0.38, 0.52), 2);
  } else {
    clarity = 'translucent';
    derivedOpacity = round(clamp(0.64 + weightedPigment * 0.14, 0.64, 0.82), 2);
  }

  const opacity =
    override?.opacity !== undefined && Number.isFinite(override.opacity)
      ? round(clamp(override.opacity, 0.15, 0.98), 2)
      : derivedOpacity;

  // 光学混色（区分普通单层与 Float 分层）
  const baseEntries = resolvedEntries.filter((e) => !e.isFloat);
  const floatEntries = resolvedEntries.filter((e) => e.isFloat);

  const computeGroupColor = (entries: typeof resolvedEntries): string => {
    if (entries.length === 0) return CRYSTAL_CLEAR_HEX;
    const samples = entries.map((e) => ({
      hex: e.optical.hex,
      weight: e.line.volumeMl * e.optical.tintWeight,
    }));
    let mixed = mixWeightedHex(samples);
    if (clarified) {
      // 奶洗/琼脂/离心澄清后去除悬浮色素与浊度，呈现透亮浅金/水晶色调
      mixed = blendHex(mixed, '#EEF6F8', 0.42);
    }
    return mixed;
  };

  const derivedBaseHex = computeGroupColor(baseEntries.length > 0 ? baseEntries : resolvedEntries);
  const manualPrimaryHex = normalizeHexColor(override?.liquidColorHex);
  const manualTopHex = normalizeHexColor(override?.topColorHex);

  let layers: VisualLiquidLayer[];
  let primaryColorHex: string;
  let topColorHex: string;

  if (override?.layers && override.layers.length > 0) {
    const cleaned = override.layers
      .map((l) => {
        const hex = normalizeHexColor(l.colorHex);
        if (!hex || !(l.ratio > 0)) return null;
        return {
          colorHex: hex,
          ratio: l.ratio,
          ...(l.opacity !== undefined && Number.isFinite(l.opacity)
            ? { opacity: round(clamp(l.opacity, 0.15, 0.98), 2) }
            : {}),
        };
      })
      .filter((x): x is VisualLiquidLayer => x !== null);

    const ratioSum = cleaned.reduce((s, l) => s + l.ratio, 0);
    layers =
      cleaned.length > 0 && ratioSum > 0
        ? cleaned.map((l) => ({ ...l, ratio: round(l.ratio / ratioSum, 3) }))
        : [{ colorHex: manualPrimaryHex ?? derivedBaseHex, ratio: 1, opacity }];
    primaryColorHex = manualPrimaryHex ?? layers[0]!.colorHex;
    topColorHex = manualTopHex ?? layers[layers.length - 1]!.colorHex;
  } else if (floatEntries.length > 0 && baseEntries.length > 0 && !manualPrimaryHex) {
    const floatHex = computeGroupColor(floatEntries);
    const floatMl = floatEntries.reduce((s, e) => s + e.line.volumeMl, 0);
    const rawFloatRatio = totalRawMl > 0 ? floatMl / totalRawMl : 0.25;
    const floatRatio = round(clamp(rawFloatRatio, 0.18, 0.42), 2);
    const baseRatio = round(1 - floatRatio, 2);
    primaryColorHex = derivedBaseHex;
    topColorHex = manualTopHex ?? floatHex;
    layers = [
      { colorHex: primaryColorHex, ratio: baseRatio, opacity },
      { colorHex: topColorHex, ratio: floatRatio, opacity: round(Math.min(0.96, opacity + 0.08), 2) },
    ];
  } else {
    primaryColorHex = manualPrimaryHex ?? derivedBaseHex;
    topColorHex = manualTopHex ?? deriveTopGradientHex(primaryColorHex, clarity);
    layers = [{ colorHex: primaryColorHex, ratio: 1, opacity }];
  }

  // 泡沫层推导（蛋清 / Aquafaba / 意式浓缩 / 菠萝摇酒 或手动覆写）
  const hasEspresso = resolvedEntries.some((e) =>
    /\b(espresso|coffee|cold\s*brew)\b|浓缩咖啡|咖啡/i.test(
      `${e.line.ingredientId} ${e.ing?.name ?? ''} ${e.ing?.nameEn ?? ''}`,
    ),
  );
  const hasFoamAgent = resolvedEntries.some((e) => e.optical.isFoamAgent);
  const derivedFoam =
    !clarified &&
    (hasFoamAgent && (recipe.technique === 'shaken' || recipe.technique === 'blended' || hasEspresso));
  const hasFoam = override?.foamLayer !== undefined ? override.foamLayer : derivedFoam;
  const foamColorHex = hasFoam ? (hasEspresso ? ESPRESSO_FOAM_HEX : DEFAULT_FOAM_HEX) : undefined;

  // 液位填充比与溢杯判断
  const glassCapacity =
    recipe.glasswareMl !== undefined && recipe.glasswareMl > 0
      ? recipe.glasswareMl
      : DEFAULT_GLASS_CAPACITY_ML[glasswareShape];
  const iceDisplacementFactor =
    iceVisual === 'none'
      ? 1.0
      : iceVisual === 'crushed' || iceVisual === 'pebble'
        ? 1.35
        : 1.2;
  const effectiveFill =
    finalVolumeMl > 0 ? (finalVolumeMl * iceDisplacementFactor) / glassCapacity : 0.65;
  const isOverfilled = finalVolumeMl > glassCapacity * 1.05;
  const fillRatio =
    override?.fillRatio !== undefined && Number.isFinite(override.fillRatio)
      ? round(clamp(override.fillRatio, 0.15, 0.95), 2)
      : round(clamp(effectiveFill, 0.34, 0.88), 2);

  // 装饰推导
  const { garnish, garnishColorHex } = inferGarnish(
    recipe,
    resolvedEntries.map((e) => e.ing),
    glasswareShape,
    hasFoam,
  );

  return {
    glasswareShape,
    fillRatio,
    primaryColorHex,
    topColorHex,
    opacity,
    clarity,
    iceVisual,
    hasFoam,
    ...(foamColorHex !== undefined ? { foamColorHex } : {}),
    hasBubbles: hasSparkling && !hasFoam,
    layers,
    garnish,
    ...(garnishColorHex !== undefined ? { garnishColorHex } : {}),
    isOverfilled,
    isEmpty: false,
  };
}
