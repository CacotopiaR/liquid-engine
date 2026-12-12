/**
 * 原料两级专业分类引擎与旧分类平滑映射（纯 TypeScript，零 UI/DOM/原生依赖）。
 *
 * 契约文档：docs/contracts/ingredient-taxonomy.md
 *
 * 设计原则：
 *   1. 非破坏性：若原料已具备合法的规范一级大类 `IngredientCategory` 且 `subCategory` 归属于该大类，原样保留。
 *   2. 确定性 & 幂等性：同一条原料重复执行 `resolveIngredientTaxonomy` / `normalizeIngredientTaxonomy` 结果恒等，第二次 `changedCount === 0`。
 *   3. 零数据丢失：旧版 6 个历史分类键（syrup / acid_solution / clarified_juice / bitters / modifier / dairy）以及
 *      早期混入 liqueur 的味美思/强化酒等，均可按确定性语义规则准确归类至 9 大一级类 + 52 个二级专业子类。
 */

import {
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  INGREDIENT_CATEGORIES,
  isIngredientCategory,
  isSubCategoryOf,
  SUBCATEGORIES_BY_CATEGORY,
  SUBCATEGORY_LABELS_EN,
  SUBCATEGORY_LABELS_ZH,
  type ComponentCategory,
  type Ingredient,
  type IngredientCategory,
  type IngredientSubCategory,
} from '@liquid/types';

export interface ResolvedIngredientTaxonomy {
  category: IngredientCategory;
  subCategory: IngredientSubCategory;
}

export interface IngredientTaxonomyInput {
  id?: string;
  name?: string;
  nameEn?: string;
  category?: ComponentCategory | string;
  subCategory?: IngredientSubCategory | string;
  isHomemade?: boolean;
  recipeId?: string;
  isUnclarifiedDairy?: boolean;
  abv?: number;
  brix?: number;
  ta?: number;
  notes?: string;
}

export interface SubCategoryCountEntry {
  subCategory: IngredientSubCategory;
  labelZh: string;
  labelEn: string;
  count: number;
}

export interface NormalizeIngredientsResult {
  ingredients: Ingredient[];
  changedCount: number;
}

function buildHaystack(input: IngredientTaxonomyInput): string {
  return [input.id ?? '', input.name ?? '', input.nameEn ?? ''].join(' ').toLowerCase();
}

// ———————————————————— 语义规则（顺序敏感：精确词在前） ————————————————————

const WINE_VERMOUTH_RE =
  /\b(vermouth|lillet|dubonnet|cocchi\s*americano|byrrh|quinquina|kina|cap\s*corse|barolo\s*chinato|punt\s*e\s*mes|carpano|antica\s*formula|noilly\s*prat|dolin|mancino|cinzano|martini\s*rossi|bordiga|maidenii)\b|味美思|利莱|杜本内|金鸡纳|奎宁开胃酒|加香葡萄酒/i;

const FORTIFIED_WINE_RE =
  /\b(sherry|jerez|fino|manzanilla|amontillado|oloroso|pedro\s*xim[eé]nez|px\s*sherry|cream\s*sherry|east\s*india\s*solera|port|tawny|ruby\s*port|lbv|madeira|bual|malmsey|marsala|pineau\s*des\s*charentes)\b|雪莉|波特酒|马德拉|皮诺利口加强酒|加强葡萄酒/i;

const SPARKLING_WINE_RE =
  /\b(champagne|prosecco|cava|cr[eé]mant|franciacorta|sparkling\s*wine|lambrusco|brut\s*imperial|mo[eë]t|freixenet|la\s*marca)\b|香槟|起泡酒|普罗塞克|卡瓦/i;

const SAKE_RICE_RE =
  /\b(sake|junmai|ginjo|daiginjo|honjozo|nigori|umeshu|mirin|huangjiu|shaoxing|makgeolli)\b|清酒|纯米|吟酿|米酒|黄酒|梅酒/i;

const BEER_CIDER_RE =
  /\b(beer|lager|stout|porter|ipa|ale|pilsner|wheat\s*beer|cider|perry|gueuze|lambic|radler)\b|精酿啤酒|黑啤|世涛|艾尔啤酒|西打|苹果酒/i;

const STILL_WINE_RE =
  /\b(red\s*wine|white\s*wine|ros[eé]\s*wine|cabernet|merlot|pinot\s*noir|chardonnay|sauvignon\s*blanc|riesling|shiraz|syrah|malbec|pinot\s*grigio)\b|红葡萄酒|白葡萄酒|桃红葡萄酒|干红|干白/i;

function inferWineFermentedSubCategory(haystack: string, abv?: number): IngredientSubCategory | null {
  if (WINE_VERMOUTH_RE.test(haystack)) return 'vermouth_aromatized';
  if (FORTIFIED_WINE_RE.test(haystack)) return 'fortified_wine';
  if (SPARKLING_WINE_RE.test(haystack)) return 'sparkling_wine';
  if (SAKE_RICE_RE.test(haystack)) return 'sake_rice_wine';
  if (/\b(ginger\s*beer|ginger\s*ale)\b|姜汁啤酒|干姜水/.test(haystack)) return null;
  if (BEER_CIDER_RE.test(haystack) && (abv === undefined || abv > 0)) return 'beer_cider';
  if (STILL_WINE_RE.test(haystack)) return 'still_wine';
  return null;
}

function inferSpiritSubCategory(haystack: string): IngredientSubCategory {
  if (/\b(absinthe|pastis|pernod|ricard|aquavit|akvavit|ouzo|raki|arak|sambuca|genever|jenever)\b|苦艾酒|茴香酒|阿夸维特|杜松子原酒/.test(haystack)) {
    // Genever/Jenever sits nicely under gin or botanical; put genever under gin, anise spirits under botanical_spirit
    if (/\b(genever|jenever)\b/.test(haystack)) return 'gin';
    return 'botanical_spirit';
  }
  if (/\bgin\b|金酒|琴酒|杜松子酒/.test(haystack)) return 'gin';
  if (
    /\b(whisk(?:e)?y|bourbon|rye|scotch|single\s*malt|blended\s*malt|suntory\s*toki|monkey\s*shoulder|bruichladdich|islay|speyside|highland|lowland|irish\s*whisk|japanese\s*whisk|tennessee|yamazaki|hakushu|hibiki|nikka|yoichi|miyagikyo|laphroaig|ardbeg|lagavulin|talisker|macallan|glenfiddich|glenlivet|balvenie|springbank|makers?\s*mark|buffalo\s*trace|woodford|wild\s*turkey|bulleit|rittenhouse|sazerac\s*rye|knob\s*creek|elijah\s*craig|jameson|redbreast|bushmills)\b|威士忌|波本|黑麦|单一麦芽|调和麦芽|苏格兰|艾雷|三得利季/.test(
      haystack,
    )
  ) {
    return 'whisky';
  }
  if (
    /\b(rum|rhum|cacha[cç]a|agricole|demerara\s*rum|overproof|bacardi|havana\s*club|plantaray|plantation|appleton|mount\s*gay|diplomatico|zacapa|goslings|smith\s*&\s*cross|wray\s*&\s*nephew|el\s*dorado|flor\s*de\s*cana|myers|clement|clairin|leblon|avua)\b|朗姆|卡沙萨/.test(
      haystack,
    )
  ) {
    return 'rum';
  }
  if (
    /\b(tequila|mezcal|sotol|raicilla|bacanora|agave\s*spirit|blanco|reposado|a[nñ]ejo|espad[ií]n|tobal[aá]|del\s*maguey|patr[oó]n|don\s*julio|fortaleza|ocho|el\s*tesoro|espol[oò]n|casamigos|herradura|cimarron|siete\s*leguas|arett?e|montelobos|vida\s*mezcal)\b|龙舌兰|梅斯卡尔|索托尔/.test(
      haystack,
    )
  ) {
    return 'agave';
  }
  if (
    /\b(cognac|armagnac|brandy|calvados|pisco|grappa|kirsch|eau[\s-]de[\s-]vie|poire\s*williams|applejack|laird|hennessy|r[eé]my\s*martin|martell|courvoisier|pierre\s*ferrand|hine|barsol|macchu|lopez\s*pisco|boulard|drouin)\b|干邑|雅文邑|白兰地|人头马|卡尔瓦多斯|皮斯科|渣酿|生命之水/.test(
      haystack,
    )
  ) {
    return 'brandy';
  }
  if (
    /\b(vodka|grey\s*goose|ketel\s*one|tito'?s|absolut|belvedere|stolichnaya|stoli|smirnoff|chopin|haku\s*vodka|zubrowka|skyy|ciroc|reyka)\b|伏特加/.test(
      haystack,
    )
  ) {
    return 'vodka';
  }
  if (
    /\b(baijiu|soju|shochu|awamori|moutai|maotai|fenjiu|wuliangye|luzhou|jinro|iichiko)\b|白酒|烧酒|烧酎|泡盛|茅台|汾酒|五粮液/.test(
      haystack,
    )
  ) {
    return 'asian_spirit';
  }
  if (/\b(neutral\s*spirit|grain\s*spirit|everclear|spirytus)\b|中性.*烈酒|谷物烈酒/.test(haystack)) {
    return 'other_spirit';
  }
  return 'other_spirit';
}

function inferLiqueurSubCategory(haystack: string): IngredientSubCategory {
  if (
    /\b(campari|aperol|select\s*aperitivo|contratto\s*(?:bitter|aperitivo)|bitter\s*bianco|gran\s*classico|suze|salers|gentiane|pimm'?s|cappelletti|luxardo\s*bitter|bruto\s*americano)\b|金巴利|阿佩罗|开胃酒|龙胆|苦味开胃|皮姆/.test(
      haystack,
    )
  ) {
    return 'aperitif_bitter';
  }
  if (
    /\b(amaro|chartreuse|b[eé]n[eé]dictine|fernet|branca|averna|montenegro|ramazzotti|nonino|cynar|lucano|meletti|ciociaro|braulio|rabarbaro|cardamaro|sibilla|abano|nardini|vecchia\s*romana|j[aä]germeister|becherovka|underberg|strega|galliano|g[eé]n[eé]py|verveine|sapin|elisir|creme\s*de\s*menthe|menthe|herbal)\b|阿玛罗|查特|修道院|费奈|洋蓟|野格|草本利口|草本苦酒|薄荷利口|消化苦酒/.test(
      haystack,
    )
  ) {
    return 'herbal_amaro';
  }
  if (
    /\b(kahl[uú]a|mr\s*black|tia\s*maria|coffee|borghetti|baileys|irish\s*cream|cream\s*liqueur|advocaat|amaretto|disaronno|frangelico|hazelnut|noyaux|cacao|chocolate|mozart|godiva|coconut|malibu|rumchata)\b|咖啡利口|冷萃咖啡|百利甜|奶油利口|蛋黄利口|杏仁利口|榛子利口|可可利口|巧克力利口|椰香/.test(
      haystack,
    )
  ) {
    return 'nut_coffee_cream_liqueur';
  }
  if (
    /\b(elderflower|st[\s-]*germain|fiorente|violette|rose\s*liqueur|lavender|hibiscus|sorel|italicus|rosolio|falernum|allspice|pimento\s*dram|ginger|domaine\s*de\s*canton|ancho\s*reyes|cinnamon|goldschl[aä]ger|k[uü]mmel|vanilla|vanille|licor\s*43|tuaca|drambuie|sambuca|anisette|anise|honey\s*liqueur)\b|接骨木花|紫罗兰|佛手柑|法勒南|多香果|生姜利口|辣椒利口|肉桂|金箔酒|葛缕子|香草利口|茴香利口|蜂蜜威士忌/.test(
      haystack,
    )
  ) {
    return 'floral_spice_liqueur';
  }
  if (
    /\b(cointreau|triple\s*sec|cura[cç]ao|grand\s*marnier|combier|mandarine|solerno|citronge|triplum|creole\s*shrubb|limoncello|pamplemousse|grapefruit|orange|yuzu|maraschino|cherry|heering|cassis|m[uû]re|blackberry|chambord|framboise|raspberry|apricot|abricot|peachtree|peach|p[eê]che|midori|melon|passoa|passo[aã]|chinola|passion\s*fruit|pineapple|banana|banane|lychee|apple|apfelkorn|pear|plum|rhubarb|berry|fruit|southern\s*comfort)\b|君度|橙酒|库拉索|柑曼怡|柠檬利口|西柚利口|黑樱桃|樱桃|黑加仑|黑莓|覆盆子|杏味|桃树|桃味|蜜瓜|百香果|菠萝|香蕉|荔枝|苹果|大黄|果味/.test(
      haystack,
    )
  ) {
    return 'citrus_fruit_liqueur';
  }
  return 'other_liqueur';
}

function inferHomemadeSubCategory(
  haystack: string,
  legacyCategory?: string,
): IngredientSubCategory {
  if (
    legacyCategory === 'clarified_juice' ||
    /\b(clarified|milk\s*wash|milk\s*punch|agar|centrifuge)\b|澄清|奶洗/.test(haystack)
  ) {
    return 'house_clarified';
  }
  if (
    legacyCategory === 'bitters' ||
    /\b(bitters?|tincture|extract|essence)\b|苦精|酊剂|萃取/.test(haystack)
  ) {
    return 'house_bitters_tincture';
  }
  if (
    legacyCategory === 'acid_solution' ||
    /\b(acid|citric|malic|lactic|tartaric|saline|salt\s*solution|verjus)\b|酸液|柠檬酸|苹果酸|乳酸|盐水/.test(
      haystack,
    )
  ) {
    return 'house_acid_saline';
  }
  if (
    legacyCategory === 'syrup' ||
    /\b(syrup|cordial|oleo|shrub|grenadine|orgeat|falernum|honey\s*syrup|gum\s*syrup)\b|糖浆|康迪尔|糖蜜|果醋/.test(
      haystack,
    )
  ) {
    return 'house_syrup_cordial';
  }
  if (
    /\b(infus|fat[\s-]*wash|butter[\s-]*wash|smoked|sous[\s-]*vide|macerat)\b|自浸|浸泡|脂肪洗|黄油洗|烟熏|慢煮/.test(
      haystack,
    )
  ) {
    return 'house_infusion_wash';
  }
  return 'other_prep';
}

function inferAcidJuiceSubCategory(
  haystack: string,
  legacyCategory?: string,
): IngredientSubCategory {
  if (
    legacyCategory === 'clarified_juice' ||
    /\bclarified\b|澄清/.test(haystack)
  ) {
    return 'clarified_juice';
  }
  if (
    /\b(puree|pur[eé]e|shrub|vinegar)\b|果泥|果茸|果醋/.test(haystack)
  ) {
    return 'puree_shrub';
  }
  if (
    /\b(acid\s*solution|citric\s*acid|malic\s*acid|lactic\s*acid|tartaric\s*acid|phosphoric|acid\s*adjust|verjus)\b|酸液|混酸|酸调/.test(
      haystack,
    )
  ) {
    return 'acid_solution';
  }
  if (
    /\b(lime|lemon|yuzu|grapefruit|orange|tangerine|mandarin|kumquat|bergamot|calamansi|citrus)\b|青柠|柠檬|柚子|西柚|葡萄柚|橙汁|橘|柑橘/.test(
      haystack,
    )
  ) {
    return 'fresh_citrus';
  }
  return 'fruit_juice';
}

function inferSweetenerSyrupSubCategory(haystack: string): IngredientSubCategory {
  if (/\b(jam|marmalade|preserve|confit|compote|cordial)\b|果酱|康迪尔/.test(haystack)) {
    return 'jam_cordial';
  }
  if (
    /\b(caster\s*sugar|white\s*sugar|demerara\s*sugar|brown\s*sugar|muscovado|rock\s*sugar|fructose|glucose|dextrose|powdered\s*sugar|granulated\s*sugar|sugar\s*cube)\b|细砂糖|白砂糖|黄糖|红糖|黑糖|冰糖|结晶果糖|葡萄糖粉/.test(
      haystack,
    )
  ) {
    return 'solid_sugar';
  }
  if (
    /\b(honey|maple|agave)\b|蜂蜜|原蜜|枫糖|龙舌兰蜜/.test(haystack) &&
    !/\bsimple\b/.test(haystack)
  ) {
    return 'honey_agave_maple';
  }
  if (
    /\b(simple\s*syrup|rich\s*simple|rich\s*demerara|demerara\s*syrup|gum\s*syrup|gomme|cane\s*syrup)\b|简单糖浆|浓糖浆|富糖浆|基础糖浆|蔗糖糖浆/.test(
      haystack,
    )
  ) {
    return 'simple_rich_syrup';
  }
  return 'flavored_syrup';
}

function inferBittersExtractSubCategory(haystack: string): IngredientSubCategory {
  if (/\b(saline|salt\s*solution|msg\s*solution|umami\s*drop)\b|盐水|咸味液/.test(haystack)) {
    return 'saline_seasoning';
  }
  if (
    /\b(tincture|hydrosol|blossom\s*water|rose\s*water|orange\s*flower|essence|extract|spray|atomizer)\b|酊剂|花水|橙花水|玫瑰水|萃取液/.test(
      haystack,
    )
  ) {
    return 'tincture_hydrosol';
  }
  if (
    /\b(orange\s*bitters|grapefruit\s*bitters|lemon\s*bitters|yuzu\s*bitters|celery|lavender|mint|rhubarb|cardamom|peach|cherry|plum|olive|chili|firewater|hibiscus|burlesque|hopped|boston\s*bittahs)\b|橙味苦精|西柚苦精|葡萄柚苦精|芹菜苦精|西芹苦精|薰衣草苦精|薄荷苦精|大黄苦精|豆蔻苦精|桃味苦精|樱桃苦精|李子苦精|橄榄苦精|辣椒|柑橘/.test(
      haystack,
    )
  ) {
    return 'citrus_herbal_bitters';
  }
  return 'aromatic_bitters';
}

function inferMixerDairySubCategory(
  haystack: string,
  input: IngredientTaxonomyInput,
): IngredientSubCategory {
  if (/\b(egg\s*white|aquafaba|albumen|foamer|fee\s*foam)\b|蛋清|蛋白|鹰嘴豆水|发泡/.test(haystack)) {
    return 'foaming_agent';
  }
  if (
    /\b(oat\s*milk|soy\s*milk|soymilk|almond\s*milk|coconut\s*milk|coconut\s*cream|rice\s*milk|cashew\s*milk)\b|燕麦奶|豆奶|豆浆|杏仁奶|椰奶|椰浆/.test(
      haystack,
    )
  ) {
    return 'plant_milk';
  }
  if (
    input.isUnclarifiedDairy === true ||
    /\b(whole\s*milk|milk|heavy\s*cream|whipping\s*cream|cream|butter|yogurt|yoghurt|half\s*and\s*half|condensed\s*milk|evaporated\s*milk|whey|mascarpone)\b|牛奶|鲜奶|奶油|黄油|酸奶|炼乳|乳清/.test(
      haystack,
    )
  ) {
    return 'dairy_cream';
  }
  if (
    /\b(espresso|coffee|cold\s*brew|tea|matcha|oolong|earl\s*grey|jasmine\s*tea|chai|kombucha)\b|浓缩咖啡|冷萃|咖啡液|茶汤|抹茶/.test(
      haystack,
    )
  ) {
    return 'tea_coffee';
  }
  if (
    /\b(tonic|club\s*soda|soda\s*water|sparkling\s*water|ginger\s*beer|ginger\s*ale|cola|coke|sprite|7up|grapefruit\s*soda|seltzer|lemonade)\b|汤力水|苏打水|气泡水|姜汁啤酒|干姜水|可乐|西柚苏打/.test(
      haystack,
    )
  ) {
    return 'carbonated_mixer';
  }
  if (/\b(water|mineral\s*water|spring\s*water|ice)\b|纯净水|矿泉水|软水|冰块/.test(haystack)) {
    return 'water_ice';
  }
  return 'carbonated_mixer';
}

function inferGarnishDrySubCategory(haystack: string): IngredientSubCategory {
  if (
    /\b(agar|xanthan|gum\s*arabic|acacia\s*gum|pectinex|pectinase|lecithin|maltodextrin|glycerin|gelatin|bentonite|chitosan|kieselsol|carrageenan|methylcellulose|ticaloid)\b|琼脂|黄原胶|阿拉伯胶|果胶酶|卵磷脂|麦芽糊精|甘油|明胶/.test(
      haystack,
    )
  ) {
    return 'hydrocolloid_additive';
  }
  if (
    /\b(citric\s*acid|malic\s*acid|tartaric\s*acid|lactic\s*acid|ascorbic\s*acid|sodium\s*citrate|sea\s*salt|salt|msg|monosodium\s*glutamate|baking\s*soda|sodium\s*bicarb|maldon)\b|柠檬酸|苹果酸|酒石酸|乳酸|维生素\s*c|抗坏血酸|柠檬酸钠|海盐|食盐|味精|谷氨酸钠|小苏打|碳酸氢钠/.test(
      haystack,
    )
  ) {
    return 'acid_powder_salt';
  }
  if (
    /\b(peel|zest|fresh\s*mint|fresh\s*rosemary|fresh\s*basil|fresh\s*thyme|fresh\s*lemongrass|fresh\s*ginger|cucumber|celery\s*stalk|mint\s*leaves|basil\s*leaves)\b|果皮|柠檬皮|青柠皮|甜橙皮|西柚皮|柚子皮|鲜薄荷|鲜迷迭香|鲜罗勒|鲜百里香|鲜香茅|鲜生姜/.test(
      haystack,
    ) &&
    !/\b(chenpi|dried)\b|陈皮|干橘皮/.test(haystack)
  ) {
    return 'citrus_peel_fresh';
  }
  if (
    /\b(cinnamon|clove|star\s*anise|cardamom|nutmeg|peppercorn|vanilla\s*bean|allspice|coriander|chili|sichuan\s*pepper|rose\s*petal|lavender|hibiscus|earl\s*grey|jasmine|tea|coffee\s*bean|cacao\s*nibs|chenpi|dried|spice|botanical)\b|陈皮|肉桂|丁香|八角|豆蔻|肉豆蔻|胡椒|香草荚|多香果|芫荽籽|干辣椒|花椒|干玫瑰|干薰衣草|干洛神花|红茶|花茶|咖啡豆|可可碎|香料/.test(
      haystack,
    )
  ) {
    return 'dried_spice_botanical';
  }
  return 'garnish_other';
}

/**
 * 推导并规范化任意原料（新版或旧版）的两级专业分类。
 *
 * 严格遵守非破坏性原则：
 *   - 若已具备合法 `IngredientCategory` 且 `subCategory` 归属于该大类，直接原样返回；
 *   - 若已具备合法 `IngredientCategory` 但缺少 `subCategory`，仅补全子类（例外：历史上归在 `liqueur` 下的味美思/加强酒，
 *     仅在未显式指定 `subCategory` 且命中高置信度葡萄酒/味美思规则时迁入 `wine_fermented`）；
 *   - 若仍使用旧版 `LegacyComponentCategory`（syrup / acid_solution / clarified_juice / bitters / modifier / dairy），
 *     精准映射至对应的新版 9 大一级分类 + 二级子类。
 */
export function resolveIngredientTaxonomy(
  input: IngredientTaxonomyInput,
): ResolvedIngredientTaxonomy {
  const rawCat = typeof input.category === 'string' ? input.category.trim() : '';
  const rawSub = typeof input.subCategory === 'string' ? input.subCategory.trim() : '';

  // 1. 已经是完整合法的两级分类 → 绝对保留，零覆盖
  if (isIngredientCategory(rawCat) && isSubCategoryOf(rawSub, rawCat)) {
    return { category: rawCat, subCategory: rawSub };
  }

  const haystack = buildHaystack(input);
  const isHomemadeLegacy = input.isHomemade === true || Boolean(input.recipeId);

  // 2. 新版独有大类（不会与旧键混淆）：尊重用户大类，仅补全最合适子类
  if (isIngredientCategory(rawCat) && rawCat !== 'spirit' && rawCat !== 'liqueur') {
    switch (rawCat) {
      case 'wine_fermented':
        return {
          category: 'wine_fermented',
          subCategory: inferWineFermentedSubCategory(haystack, input.abv) ?? 'still_wine',
        };
      case 'acid_juice':
        return { category: 'acid_juice', subCategory: inferAcidJuiceSubCategory(haystack) };
      case 'sweetener_syrup':
        return { category: 'sweetener_syrup', subCategory: inferSweetenerSyrupSubCategory(haystack) };
      case 'bitters_extract':
        return { category: 'bitters_extract', subCategory: inferBittersExtractSubCategory(haystack) };
      case 'mixer_dairy':
        return { category: 'mixer_dairy', subCategory: inferMixerDairySubCategory(haystack, input) };
      case 'homemade_prep':
        return { category: 'homemade_prep', subCategory: inferHomemadeSubCategory(haystack) };
      case 'garnish_dry':
        return { category: 'garnish_dry', subCategory: inferGarnishDrySubCategory(haystack) };
    }
  }

  // 3. 历史旧键或 spirit / liqueur（无 subCategory）：执行高精度平滑迁移
  if (rawCat === 'spirit') {
    // 历史上清酒偶发放在 spirit 或 modifier 中；若明确为清酒/米酒则归入 wine_fermented
    if (SAKE_RICE_RE.test(haystack) && (input.abv ?? 40) < 22) {
      return { category: 'wine_fermented', subCategory: 'sake_rice_wine' };
    }
    return { category: 'spirit', subCategory: inferSpiritSubCategory(haystack) };
  }

  if (rawCat === 'liqueur') {
    // 历史上甜/干味美思、雪莉、波特曾挂在 liqueur 下
    const wineSub = inferWineFermentedSubCategory(haystack, input.abv);
    if (wineSub !== null) {
      return { category: 'wine_fermented', subCategory: wineSub };
    }
    return { category: 'liqueur', subCategory: inferLiqueurSubCategory(haystack) };
  }

  // 4. 自制备料（仅对历史旧分类键生效，避免改写已显式选定其他规范大类的新条目）
  if (isHomemadeLegacy) {
    return {
      category: 'homemade_prep',
      subCategory: inferHomemadeSubCategory(haystack, rawCat),
    };
  }

  if (rawCat === 'syrup') {
    return {
      category: 'sweetener_syrup',
      subCategory: inferSweetenerSyrupSubCategory(haystack),
    };
  }

  if (rawCat === 'acid_solution' || rawCat === 'clarified_juice') {
    // 椰子水虽曾标在 clarified_juice，归到 acid_juice -> fruit_juice
    if (/\bcoconut\s*water\b|椰子水/.test(haystack)) {
      return { category: 'acid_juice', subCategory: 'fruit_juice' };
    }
    return {
      category: 'acid_juice',
      subCategory: inferAcidJuiceSubCategory(haystack, rawCat),
    };
  }

  if (rawCat === 'bitters') {
    return {
      category: 'bitters_extract',
      subCategory: inferBittersExtractSubCategory(haystack),
    };
  }

  if (rawCat === 'modifier') {
    // 1) 葡萄酒 / 味美思 / 加强酒 / 起泡酒 / 清酒 / 啤酒
    const wineSub = inferWineFermentedSubCategory(haystack, input.abv);
    if (wineSub !== null) {
      return { category: 'wine_fermented', subCategory: wineSub };
    }
    // 2) 茴香烈酒（如 Absinthe）
    if (/\b(absinthe|pastis|pernod|ricard)\b|苦艾酒|茴香酒/.test(haystack)) {
      return { category: 'spirit', subCategory: 'botanical_spirit' };
    }
    // 3) 干糖（如 prep-sugar-white 细砂糖）
    if (/\b(caster\s*sugar|sugar)\b|砂糖|白糖/.test(haystack) && (input.brix ?? 0) >= 85) {
      return { category: 'sweetener_syrup', subCategory: 'solid_sugar' };
    }
    // 4) 花水 / 盐水 / 酊剂
    if (/\b(orange\s*blossom\s*water|rose\s*water|hydrosol|tincture|saline)\b|橙花水|玫瑰水|花水|盐水/.test(haystack)) {
      return { category: 'bitters_extract', subCategory: inferBittersExtractSubCategory(haystack) };
    }
    // 5) 软饮 / 水 / 咖啡 / 茶
    return {
      category: 'mixer_dairy',
      subCategory: inferMixerDairySubCategory(haystack, input),
    };
  }

  if (rawCat === 'dairy') {
    // 1) 真正的乳制品 / 植物奶 / 蛋清 / 鹰嘴豆水 / 黄油
    if (
      input.isUnclarifiedDairy === true ||
      /\b(whole\s*milk|milk|heavy\s*cream|whipping\s*cream|cream|coconut\s*cream|coconut\s*milk|oat\s*milk|soy\s*milk|almond\s*milk|butter|egg\s*white|aquafaba|yogurt)\b|牛奶|奶油|椰浆|椰奶|燕麦奶|豆奶|黄油|蛋清|鹰嘴豆水|酸奶/.test(
        haystack,
      )
    ) {
      return {
        category: 'mixer_dairy',
        subCategory: inferMixerDairySubCategory(haystack, input),
      };
    }
    // 2) 结晶糖 / 干糖
    if (
      /\b(sugar|fructose|glucose|dextrose|muscovado|demerara)\b|黄糖|红糖|黑糖|冰糖|果糖|葡萄糖|砂糖/.test(
        haystack,
      )
    ) {
      return { category: 'sweetener_syrup', subCategory: 'solid_sugar' };
    }
    // 3) 果酱
    if (/\b(jam|marmalade|preserve|confit)\b|果酱/.test(haystack)) {
      return { category: 'sweetener_syrup', subCategory: 'jam_cordial' };
    }
    // 4) 果泥
    if (/\b(puree|pur[eé]e)\b|果泥|果茸/.test(haystack)) {
      return { category: 'acid_juice', subCategory: 'puree_shrub' };
    }
    // 5) 其余历史 dairy 辅料（果皮、香料、花茶、酸粉、盐、亲水胶体添加剂）统一归入 garnish_dry
    return {
      category: 'garnish_dry',
      subCategory: inferGarnishDrySubCategory(haystack),
    };
  }

  // 兜底：根据文本特征推断
  const wineFallback = inferWineFermentedSubCategory(haystack, input.abv);
  if (wineFallback !== null) return { category: 'wine_fermented', subCategory: wineFallback };
  if (/\bbitters?\b|苦精/.test(haystack)) {
    return { category: 'bitters_extract', subCategory: inferBittersExtractSubCategory(haystack) };
  }
  if (/\bsyrup\b|糖浆/.test(haystack)) {
    return { category: 'sweetener_syrup', subCategory: inferSweetenerSyrupSubCategory(haystack) };
  }
  if (/\bjuice\b|酸液|果汁/.test(haystack)) {
    return { category: 'acid_juice', subCategory: inferAcidJuiceSubCategory(haystack) };
  }
  if ((input.abv ?? 0) >= 30) {
    return { category: 'spirit', subCategory: inferSpiritSubCategory(haystack) };
  }
  if ((input.abv ?? 0) > 0) {
    return { category: 'liqueur', subCategory: inferLiqueurSubCategory(haystack) };
  }
  return { category: 'mixer_dairy', subCategory: inferMixerDairySubCategory(haystack, input) };
}

/**
 * 幂等、非破坏性地将原料列表迁移至规范两级专业分类（category + subCategory）。
 * 重复执行返回 `changedCount === 0`。
 */
export function normalizeIngredientTaxonomy(
  ingredients: readonly Ingredient[],
): NormalizeIngredientsResult {
  let changedCount = 0;
  const out: Ingredient[] = ingredients.map((ing) => {
    const resolved = resolveIngredientTaxonomy(ing);
    if (ing.category === resolved.category && ing.subCategory === resolved.subCategory) {
      return ing;
    }
    changedCount += 1;
    return {
      ...ing,
      category: resolved.category,
      subCategory: resolved.subCategory,
    };
  });

  return { ingredients: out, changedCount };
}

/** 快捷将任意旧/新分类规范化为新版一级分类 */
export function toCanonicalCategory(
  category: ComponentCategory | string,
  hint?: Omit<IngredientTaxonomyInput, 'category'>,
): IngredientCategory {
  if (isIngredientCategory(category)) return category;
  return resolveIngredientTaxonomy({ ...hint, category }).category;
}

/** 获取某一级大类下的默认推荐二级子类 */
export function getDefaultSubCategory(category: IngredientCategory): IngredientSubCategory {
  return SUBCATEGORIES_BY_CATEGORY[category][0]!;
}

/** 格式化两级分类路径（如「烈酒 / 金酒」） */
export function formatIngredientCategoryPath(
  ingredient: Pick<Ingredient, 'category' | 'subCategory'>,
  separator = ' / ',
  lang: 'zh' | 'en' = 'zh',
): string {
  const catLabel =
    lang === 'zh'
      ? (CATEGORY_LABELS_ZH[ingredient.category] ?? String(ingredient.category))
      : (CATEGORY_LABELS_EN[ingredient.category] ?? String(ingredient.category));
  if (!ingredient.subCategory) return catLabel;
  const subLabel =
    lang === 'zh'
      ? SUBCATEGORY_LABELS_ZH[ingredient.subCategory]
      : SUBCATEGORY_LABELS_EN[ingredient.subCategory];
  return subLabel ? `${catLabel}${separator}${subLabel}` : catLabel;
}

/** 统计各一级大类的条目数量（键覆盖全部 9 大分类） */
export function computeCategoryCounts(
  ingredients: readonly Ingredient[],
): Readonly<Record<IngredientCategory, number>> {
  const counts: Record<IngredientCategory, number> = {
    spirit: 0,
    liqueur: 0,
    wine_fermented: 0,
    acid_juice: 0,
    sweetener_syrup: 0,
    bitters_extract: 0,
    mixer_dairy: 0,
    homemade_prep: 0,
    garnish_dry: 0,
  };
  for (const ing of ingredients) {
    const cat = isIngredientCategory(ing.category)
      ? ing.category
      : resolveIngredientTaxonomy(ing).category;
    counts[cat] += 1;
  }
  return counts;
}

/**
 * 统计指定一级大类下的二级子类数量，默认隐藏数量为 0 的空子类（供顶部动态展开胶囊栏使用）。
 */
export function computeSubCategoryCounts(
  ingredients: readonly Ingredient[],
  category: IngredientCategory,
  options: { includeEmpty?: boolean } = {},
): SubCategoryCountEntry[] {
  const counts = new Map<IngredientSubCategory, number>();
  for (const sub of SUBCATEGORIES_BY_CATEGORY[category]) {
    counts.set(sub, 0);
  }
  for (const ing of ingredients) {
    const resolved =
      isIngredientCategory(ing.category) && isSubCategoryOf(ing.subCategory, ing.category)
        ? { category: ing.category, subCategory: ing.subCategory }
        : resolveIngredientTaxonomy(ing);
    if (resolved.category !== category) continue;
    counts.set(resolved.subCategory, (counts.get(resolved.subCategory) ?? 0) + 1);
  }

  const result: SubCategoryCountEntry[] = [];
  for (const sub of SUBCATEGORIES_BY_CATEGORY[category]) {
    const count = counts.get(sub) ?? 0;
    if (!options.includeEmpty && count === 0) continue;
    result.push({
      subCategory: sub,
      labelZh: SUBCATEGORY_LABELS_ZH[sub],
      labelEn: SUBCATEGORY_LABELS_EN[sub],
      count,
    });
  }
  return result;
}

/** 校验一级分类是否为已知规范分类（便于列表按顺序遍历） */
export const CANONICAL_INGREDIENT_CATEGORIES: readonly IngredientCategory[] = INGREDIENT_CATEGORIES;
