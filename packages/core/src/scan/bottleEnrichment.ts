/**
 * 拍照识酒与联网风味富化（模块 A × 模块 D 桥接纯函数）
 *
 * 设计原则：
 *   1. 纯 TypeScript、零 UI / React / 网络 I/O 依赖，可在 Node 与 Hermes 直接运行并单测。
 *   2. 先查本地库（`matchLocalIngredients`）：本地已有的 249 款酒直接秒出完整数据，不走没必要的解析。
 *   3. 外部 AI / 公开库返回的数据一律视为「不可信输入」：
 *      - JSON 解析容忍 Markdown 代码块与前后缀噪音；
 *      - ABV / Brix / TA / Bitterness 强制物理区间裁剪；
 *      - 风味标签必须与内置 78 个分子/描述标签库对齐，新增标签单独归入 `suggestedNewTags`；
 *      - 缺失的糖度、总酸与密度统一经 `deriveNumbers` 物理模型推导并注明误差带。
 */

import {
  AROMA_FAMILY_LABELS,
  isComponentCategory,
  type AromaFamily,
  type AromaTagDefinition,
  type AromaTagId,
  type ComponentCategory,
  type Ingredient,
  type IngredientCategory,
  type IngredientSource,
  type IngredientSubCategory,
} from '@liquid/types';
import {
  AROMA_FAMILY_ORDER,
  BUILTIN_TAG_MAP,
  createCustomTag,
  findTag,
  mergeTagRegistry,
} from '../data/aromaTags';
import { deriveNumbers, type DerivedNumbers } from '../data/derive';
import {
  describeLexiconForPrompt,
  extractAromaTags,
  foldAccents,
} from '../flavor/extractTags';
import { getCachedIngredientIndex, searchIngredients } from '../flavor/search';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';

const EMPTY_CUSTOM_TAGS: readonly AromaTagDefinition[] = [];
const zhCollator: Intl.Collator | null =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator('zh-Hans-CN')
    : null;

// ————————————————————— 类型定义 —————————————————————

export interface BottleLookupQuery {
  query?: string;
  nameZh?: string;
  nameEn?: string;
  brand?: string;
}

export interface LocalIngredientMatch {
  ingredient: Ingredient;
  /** 匹配得分 0–1（1 为精确同名命中） */
  score: number;
  /** 是否为精确名称命中 */
  exact: boolean;
}

export interface SuggestedNewTag {
  zh: string;
  en: string;
  family: AromaFamily;
  noteZh?: string;
  noteEn?: string;
}

export interface ParsedBottleCandidate {
  name: string;
  nameEn?: string;
  category: ComponentCategory;
  subCategory?: IngredientSubCategory;
  abv: number;
  brix?: number;
  ta?: number;
  bitterness?: number;
  origin?: string;
  vendor?: string;
  barcode?: string;
  tastingNotesZh?: string;
  tastingNotesEn?: string;
  aromaTagIds: AromaTagId[];
  suggestedNewTags: SuggestedNewTag[];
  confidence: number;
}

export interface FamilyTagGroup {
  family: AromaFamily;
  familyZh: string;
  familyEn: string;
  color: string;
  builtinTags: AromaTagDefinition[];
  suggestedNewTags: SuggestedNewTag[];
}

export interface EnrichedIngredientResult {
  draft: Ingredient;
  derived: DerivedNumbers;
  familyGroups: FamilyTagGroup[];
  suggestedCustomTags: AromaTagDefinition[];
}

export type AiVisionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export interface AiVisionMessage {
  role: 'system' | 'user';
  content: string | readonly AiVisionContentPart[];
}

// ————————————————————— 1. 本地原料库优先匹配 —————————————————————

function normalizeNameKey(value: string): string {
  return foldAccents(value)
    .replace(/[\s\-_.'’"“”()（）[\]【】·/]+/g, '')
    .trim();
}

/**
 * 在本地原料库中检索最接近的酒款（支持中英文名、品牌名与模糊检索）。
 *
 * @param input       查询字符串或结构化 `{ query, nameZh, nameEn, brand }`
 * @param ingredients 当前原料库列表（内置种子 + 品牌库 + 用户自建）
 * @param options     可选自定义标签与返回条数上限（默认 5）
 */
export function matchLocalIngredients(
  input: BottleLookupQuery | string,
  ingredients: readonly Ingredient[],
  options: {
    customTags?: readonly AromaTagDefinition[];
    limit?: number;
  } = {},
): LocalIngredientMatch[] {
  const limit = Math.max(1, options.limit ?? 5);
  const qObj: BottleLookupQuery = typeof input === 'string' ? { query: input } : input;

  const rawTerms = [qObj.nameZh, qObj.nameEn, qObj.query, qObj.brand]
    .map((s) => (s ?? '').trim())
    .filter((s) => s.length > 0);

  if (rawTerms.length === 0 || ingredients.length === 0) {
    return [];
  }

  const normTerms = rawTerms.map(normalizeNameKey).filter((s) => s.length > 0);
  const byId = new Map<string, Ingredient>(ingredients.map((i) => [i.id, i]));
  const scored = new Map<string, { score: number; exact: boolean }>();

  const recordHit = (id: string, score: number, exact: boolean): void => {
    const prev = scored.get(id);
    if (!prev || score > prev.score || (exact && !prev.exact)) {
      scored.set(id, {
        score: Math.max(prev?.score ?? 0, score),
        exact: Boolean(prev?.exact || exact),
      });
    }
  };

  // 第一层：归一化精确匹配与包含匹配
  for (const ing of ingredients) {
    const nZh = normalizeNameKey(ing.name);
    const nEn = normalizeNameKey(ing.nameEn ?? '');
    const nVendor = normalizeNameKey(ing.vendor ?? '');

    for (const term of normTerms) {
      if (term.length === 0) continue;
      if ((nZh.length > 0 && nZh === term) || (nEn.length > 0 && nEn === term)) {
        recordHit(ing.id, 1.0, true);
      } else if (
        (nZh.length >= 2 && (nZh.includes(term) || term.includes(nZh))) ||
        (nEn.length >= 3 && (nEn.includes(term) || term.includes(nEn)))
      ) {
        const ratio = Math.min(
          nZh.length > 0 ? Math.min(term.length, nZh.length) / Math.max(term.length, nZh.length) : 0,
          1,
        );
        const enRatio =
          nEn.length > 0 ? Math.min(term.length, nEn.length) / Math.max(term.length, nEn.length) : 0;
        const bestRatio = Math.max(ratio, enRatio);
        recordHit(ing.id, Number((0.82 + bestRatio * 0.15).toFixed(3)), false);
      } else if (nVendor.length >= 3 && (nVendor === term || nVendor.includes(term))) {
        recordHit(ing.id, 0.76, false);
      }
    }
  }

  // 第二层：复用内存缓存的 Fuse + CJK 汉字全覆盖索引做模糊兜底（不重复建索引）
  const searchIndex = getCachedIngredientIndex(ingredients, options.customTags ?? EMPTY_CUSTOM_TAGS);
  for (const term of rawTerms) {
    const hits = searchIngredients(searchIndex, term, { limit: limit * 2 });
    hits.forEach((id, idx) => {
      const fuzzyScore = Math.max(0.45, Number((0.74 - idx * 0.04).toFixed(3)));
      recordHit(id, fuzzyScore, false);
    });
  }

  return [...scored.entries()]
    .map(([id, meta]) => {
      const ingredient = byId.get(id);
      return ingredient ? { ingredient, score: meta.score, exact: meta.exact } : null;
    })
    .filter((item): item is LocalIngredientMatch => item !== null)
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        b.score - a.score ||
        (zhCollator
          ? zhCollator.compare(a.ingredient.name, b.ingredient.name)
          : a.ingredient.name.localeCompare(b.ingredient.name, 'zh-Hans-CN')),
    )
    .slice(0, limit);
}

// ————————————————————— 2. AI 视觉/文本识酒 Prompt 构建 —————————————————————

/**
 * 构建 OpenAI 兼容的多模态（或纯文本）识酒与风味解构请求消息。
 */
export function buildBottleVisionMessages(opts: {
  imageBase64?: string;
  mimeType?: string;
  hintText?: string;
  customTags?: readonly AromaTagDefinition[];
  /** 多模态图片解析清晰度（默认 'auto'） */
  visionDetail?: 'low' | 'high' | 'auto';
  /** 吧台自定义提示词补充（限 300 字符内，用于指定译名习惯或关注风味） */
  extraPromptHint?: string;
}): AiVisionMessage[] {
  const lexiconSummary = describeLexiconForPrompt();
  const customList =
    opts.customTags && opts.customTags.length > 0
      ? `\n用户已扩展标签：\n${opts.customTags.map((t) => `- ${t.id} (${t.zh} / ${t.en}, family=${t.family})`).join('\n')}`
      : '';
  const extraHint = opts.extraPromptHint?.trim().slice(0, 300) ?? '';
  const extraHintBlock =
    extraHint.length > 0 ? `\n调酒师附加偏好要求（须在不破坏 JSON 结构前提下遵循）：\n${extraHint}` : '';

  const systemPrompt = [
    '你是专业调酒师与酒类风味化学顾问。请根据酒瓶照片或用户提供的酒款线索，识别该酒款并解构其理化参数与香气分子标签。',
    '必须只输出一个合法的 JSON 对象，不要包含任何 Markdown 解释文字或代码块以外的前后缀。',
    'JSON 字段规范如下：',
    '{',
    '  "name": "中文标准译名（必填，含品牌与酒款，如 亨利爵士金酒）",',
    '  "nameEn": "英文全称（必填，如 Hendrick\'s Gin）",',
    '  "category": "spirit | liqueur | wine_fermented | acid_juice | sweetener_syrup | bitters_extract | mixer_dairy | homemade_prep | garnish_dry 之一（味美思/雪莉/波特/起泡酒/清酒归入 wine_fermented，碳酸软饮/乳制品归入 mixer_dairy）",',
    '  "abv": 40, // 酒精度百分数 0-96（数字，按瓶标或官方标准值）',
    '  "brix": 0, // 可选：糖度 0-100（干烈酒为 0，利口酒常见 18-40，甜味美思约 15，干味美思约 4）',
    '  "ta": 0, // 可选：总酸 0-100（烈酒为 0，味美思/雪莉约 0.4-0.6）',
    '  "bitterness": 0, // 可选：苦度 0-100（苦精/阿玛罗/金巴利填写）',
    '  "origin": "国家与产区，如 United Kingdom, Scotland",',
    '  "vendor": "生产商或品牌名",',
    '  "tastingNotesZh": "50-100字中文专业品鉴笔记（前中后调、主体风味与酒体结构）",',
    '  "tastingNotesEn": "English tasting notes covering nose, palate, and finish",',
    '  "aromaTagIds": ["limonene", "terpinene"], // 从下方内置标签 ID 表中选出 3-7 个最核心的标签 ID',
    '  "suggestedNewTags": [ // 仅当存在关键香气未被内置标签覆盖时填写（0-2 个），family 必须为 10 大风味家族之一',
    '    { "zh": "黄瓜醛", "en": "Cucumber Aldehyde", "family": "herbal" }',
    '  ],',
    '  "confidence": 0.92 // 识别置信度 0-1',
    '}',
    '',
    '10 大合法风味家族（family 枚举）：citrus, spice, herbal, floral, fruity, woody_smoky, sweet, savory, fermented, earthy。',
    '内置可用风味标签 ID 与同义词表：',
    lexiconSummary + customList + extraHintBlock,
  ].join('\n');

  const hint = opts.hintText?.trim();
  const userInstruction = hint
    ? `请识别并富化这款酒的参数与风味分子标签。用户补充线索：「${hint}」。仅返回 JSON。`
    : '请识别图中酒瓶的品牌、酒款、酒精度（ABV）、类别、中英品鉴词以及对应的风味分子标签。仅返回 JSON。';

  const rawBase64 = opts.imageBase64?.trim();
  if (rawBase64 && rawBase64.length > 0) {
    const mime = opts.mimeType?.trim() || 'image/jpeg';
    const dataUrl = rawBase64.startsWith('data:')
      ? rawBase64
      : `data:${mime};base64,${rawBase64}`;
    const detail = opts.visionDetail ?? 'auto';
    return [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl, detail } },
          { type: 'text', text: userInstruction },
        ],
      },
    ];
  }

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userInstruction },
  ];
}

// ————————————————————— 3. AI 响应与公开库数据解析 —————————————————————

const DEFAULT_ABV_BY_CATEGORY: Readonly<Record<ComponentCategory, number>> = {
  spirit: 40,
  liqueur: 24,
  wine_fermented: 15,
  acid_juice: 0,
  sweetener_syrup: 0,
  bitters_extract: 40,
  mixer_dairy: 0,
  homemade_prep: 0,
  garnish_dry: 0,
  // Legacy keys
  modifier: 16,
  bitters: 40,
  syrup: 0,
  acid_solution: 0,
  clarified_juice: 0,
  dairy: 0,
};

function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/%/g, '').trim();
    if (cleaned.length === 0) return undefined;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** 从商品名/分类描述推断原料所属规范一级分类 */
export function inferCategoryFromText(text: string): IngredientCategory {
  const lower = foldAccents(text);
  if (/\bbitters?\b|苦精/.test(lower)) return 'bitters_extract';
  if (/\bsyrup\b|grenadine|orgeat|糖浆/.test(lower)) return 'sweetener_syrup';
  if (/\b(lemon|lime|citric|malic|lactic)\s+(juice|acid)|酸液|鲜榨.*汁|clarified|澄清.*汁|\bjuice\b|果汁/.test(lower)) {
    return 'acid_juice';
  }
  if (
    /\b(milk|cream|yogurt|oat milk|soy milk|almond milk|coconut milk|half and half|tonic|ginger beer|ginger ale|soda)\b|牛奶|鲜奶|奶油|淡奶油|燕麦奶|豆奶|椰奶|酸奶|汤力|苏打|姜汁啤酒|干姜水/.test(
      lower,
    )
  ) {
    return 'mixer_dairy';
  }
  if (
    /vermouth|sherry|jerez|fino|manzanilla|amontillado|oloroso|pedro ximenez|port|tawny|madeira|lillet|dubonnet|cocchi|quinquina|byrrh|prosecco|champagne|cava|sake|beer|cider|味美思|雪莉|波特|马德拉|起泡酒|香槟|清酒|啤酒/.test(
      lower,
    )
  ) {
    return 'wine_fermented';
  }
  if (
    /liqueur|amaro|aperol|campari|chartreuse|benedictine|maraschino|cointreau|triple sec|curacao|sambuca|amaretto|kahlua|baileys|frangelico|chambord|creme de|limoncello|midori|falernum|allspice dram|fernet|cynar|suze|pimm|利口酒|甜酒|苦味酒|阿玛罗|开胃酒/.test(
      lower,
    )
  ) {
    return 'liqueur';
  }
  return 'spirit';
}

/** 从带有 Markdown 围栏或前后解释的文本中提取顶层 JSON 对象字符串 */
export function extractJsonObjectString(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 优先尝试剥离 ```json ... ``` 围栏
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    const inner = fenceMatch[1].trim();
    const first = inner.indexOf('{');
    const last = inner.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return inner.slice(first, last + 1);
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

/**
 * 解析并校验大模型返回的酒瓶 JSON。
 * 非法字段会被清洗或裁剪，完全无法解析时返回 `null`。
 */
export function parseAiBottleJson(
  rawText: string,
  customTags: readonly AromaTagDefinition[] = [],
): ParsedBottleCandidate | null {
  const jsonSlice = extractJsonObjectString(rawText);
  if (!jsonSlice) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const nameZh = asNonEmptyString(obj.name) ?? asNonEmptyString(obj.nameZh);
  const nameEn = asNonEmptyString(obj.nameEn);
  const name = nameZh ?? nameEn;
  if (!name) return null;

  const rawCategory = asNonEmptyString(obj.category);
  const category: ComponentCategory =
    rawCategory && isComponentCategory(rawCategory)
      ? rawCategory
      : inferCategoryFromText(`${name} ${nameEn ?? ''} ${rawCategory ?? ''}`);

  const rawAbv = asFiniteNumber(obj.abv);
  const abv =
    rawAbv !== undefined
      ? Number(clampNum(rawAbv, 0, 96).toFixed(1))
      : DEFAULT_ABV_BY_CATEGORY[category];

  const rawBrix = asFiniteNumber(obj.brix);
  const brix = rawBrix !== undefined ? Number(clampNum(rawBrix, 0, 100).toFixed(1)) : undefined;

  const rawTa = asFiniteNumber(obj.ta);
  const ta = rawTa !== undefined ? Number(clampNum(rawTa, 0, 100).toFixed(2)) : undefined;

  const rawBitterness = asFiniteNumber(obj.bitterness);
  const bitterness =
    rawBitterness !== undefined ? Number(clampNum(rawBitterness, 0, 100).toFixed(0)) : undefined;

  const registry = mergeTagRegistry(customTags);
  const aromaTagIds: AromaTagId[] = [];
  const rawTags = Array.isArray(obj.aromaTagIds)
    ? obj.aromaTagIds
    : Array.isArray(obj.aromaTags)
      ? obj.aromaTags
      : [];

  for (const item of rawTags) {
    const id = asNonEmptyString(item);
    if (id && registry.has(id) && !aromaTagIds.includes(id)) {
      aromaTagIds.push(id);
    }
  }

  const suggestedNewTags: SuggestedNewTag[] = [];
  if (Array.isArray(obj.suggestedNewTags)) {
    for (const item of obj.suggestedNewTags) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      const zh = asNonEmptyString(rec.zh);
      const en = asNonEmptyString(rec.en);
      const fam = asNonEmptyString(rec.family) as AromaFamily | undefined;
      if (!zh || !en || !fam || !AROMA_FAMILY_ORDER.includes(fam)) continue;
      // 若已与内置标签重名则直接归入 aromaTagIds，不重复建议新建
      const candidateTag = createCustomTag({ zh, en, family: fam });
      if (registry.has(candidateTag.id)) {
        if (!aromaTagIds.includes(candidateTag.id)) {
          aromaTagIds.push(candidateTag.id);
        }
        continue;
      }
      if (!suggestedNewTags.some((t) => t.zh === zh || t.en.toLowerCase() === en.toLowerCase())) {
        const noteZh = asNonEmptyString(rec.noteZh);
        const noteEn = asNonEmptyString(rec.noteEn);
        suggestedNewTags.push({
          zh,
          en,
          family: fam,
          ...(noteZh ? { noteZh } : {}),
          ...(noteEn ? { noteEn } : {}),
        });
      }
    }
  }

  const rawConfidence = asFiniteNumber(obj.confidence);
  const confidence =
    rawConfidence !== undefined ? Number(clampNum(rawConfidence, 0.1, 1).toFixed(2)) : 0.75;

  const origin = asNonEmptyString(obj.origin);
  const vendor = asNonEmptyString(obj.vendor) ?? asNonEmptyString(obj.brand);
  const barcode = asNonEmptyString(obj.barcode);
  const tastingNotesZh = asNonEmptyString(obj.tastingNotesZh) ?? asNonEmptyString(obj.notesZh);
  const tastingNotesEn = asNonEmptyString(obj.tastingNotesEn) ?? asNonEmptyString(obj.notesEn);

  return {
    name,
    ...(nameEn ? { nameEn } : {}),
    category,
    abv,
    ...(brix !== undefined ? { brix } : {}),
    ...(ta !== undefined ? { ta } : {}),
    ...(bitterness !== undefined ? { bitterness } : {}),
    ...(origin ? { origin } : {}),
    ...(vendor ? { vendor } : {}),
    ...(barcode ? { barcode } : {}),
    ...(tastingNotesZh ? { tastingNotesZh } : {}),
    ...(tastingNotesEn ? { tastingNotesEn } : {}),
    aromaTagIds,
    suggestedNewTags,
    confidence,
  };
}

/**
 * 解析 Open Food Facts 公开检索或条码查询返回的 JSON。
 * 支持 `{ products: [...] }` 搜索响应与 `{ product: {...} }` 单品响应。
 */
export function parseOpenFoodFactsResponse(
  json: unknown,
  fallbackQuery = '',
): ParsedBottleCandidate | null {
  if (typeof json !== 'object' || json === null) return null;
  const root = json as Record<string, unknown>;

  let candidates: Record<string, unknown>[] = [];
  if (Array.isArray(root.products)) {
    candidates = root.products.filter(
      (p): p is Record<string, unknown> => typeof p === 'object' && p !== null,
    );
  } else if (typeof root.product === 'object' && root.product !== null) {
    candidates = [root.product as Record<string, unknown>];
  }

  if (candidates.length === 0) return null;

  // 挑选最相关的产品：优先带酒精数值或有完整名称的条目
  const picked =
    candidates.find((p) => {
      const name =
        asNonEmptyString(p.product_name_zh) ??
        asNonEmptyString(p.product_name) ??
        asNonEmptyString(p.product_name_en);
      return Boolean(name);
    }) ?? candidates[0];

  if (!picked) return null;

  const nameZh =
    asNonEmptyString(picked.product_name_zh) ??
    asNonEmptyString(picked.generic_name_zh);
  const nameEn =
    asNonEmptyString(picked.product_name_en) ??
    asNonEmptyString(picked.product_name) ??
    asNonEmptyString(picked.generic_name);
  const name = nameZh ?? nameEn ?? asNonEmptyString(fallbackQuery);
  if (!name) return null;

  const vendor = asNonEmptyString(picked.brands);
  const origin =
    asNonEmptyString(picked.origins) ??
    asNonEmptyString(picked.countries);
  const barcode = asNonEmptyString(picked.code);

  const categoriesText = [
    asNonEmptyString(picked.categories),
    Array.isArray(picked.categories_tags) ? picked.categories_tags.join(' ') : undefined,
    asNonEmptyString(picked.generic_name),
    asNonEmptyString(picked.ingredients_text),
  ]
    .filter(Boolean)
    .join(' ');

  const category = inferCategoryFromText(`${name} ${nameEn ?? ''} ${categoriesText}`);

  const nutriments =
    typeof picked.nutriments === 'object' && picked.nutriments !== null
      ? (picked.nutriments as Record<string, unknown>)
      : {};

  let abv =
    asFiniteNumber(nutriments.alcohol_100g) ??
    asFiniteNumber(nutriments.alcohol_value) ??
    asFiniteNumber(nutriments.alcohol);

  if (abv === undefined) {
    const abvMatch = /(\d{1,2}(?:\.\d)?)\s*%\s*(?:vol|abv)?/i.exec(
      `${name} ${nameEn ?? ''} ${categoriesText}`,
    );
    if (abvMatch && abvMatch[1]) {
      abv = Number(abvMatch[1]);
    }
  }

  const finalAbv =
    abv !== undefined
      ? Number(clampNum(abv, 0, 96).toFixed(1))
      : DEFAULT_ABV_BY_CATEGORY[category];

  const rawSugars =
    asFiniteNumber(nutriments.sugars_100g) ??
    asFiniteNumber(nutriments.carbohydrates_100g);
  const brix =
    rawSugars !== undefined ? Number(clampNum(rawSugars, 0, 100).toFixed(1)) : undefined;

  const notesEn = [
    asNonEmptyString(picked.generic_name_en) ?? asNonEmptyString(picked.generic_name),
    asNonEmptyString(picked.ingredients_text_en) ?? asNonEmptyString(picked.ingredients_text),
    asNonEmptyString(picked.categories),
  ]
    .filter(Boolean)
    .join('. ');

  const notesZh = [
    asNonEmptyString(picked.generic_name_zh),
    asNonEmptyString(picked.ingredients_text_zh),
  ]
    .filter(Boolean)
    .join('；');

  const extracted = extractAromaTags(`${name} ${nameEn ?? ''} ${notesZh} ${notesEn}`, {
    limit: 8,
    minScore: 0.8,
  });

  return {
    name,
    ...(nameEn ? { nameEn } : {}),
    category,
    abv: finalAbv,
    ...(brix !== undefined ? { brix } : {}),
    ...(origin ? { origin } : {}),
    ...(vendor ? { vendor } : {}),
    ...(barcode ? { barcode } : {}),
    ...(notesZh ? { tastingNotesZh: notesZh } : {}),
    ...(notesEn ? { tastingNotesEn: notesEn } : {}),
    aromaTagIds: [...extracted.tags],
    suggestedNewTags: [],
    confidence: abv !== undefined ? 0.72 : 0.55,
  };
}

// ————————————————————— 4. 风味家族分类聚合与完整 Ingredient 组装 —————————————————————

/**
 * 将原料命中的内置/自定义风味标签与建议新增标签按 10 大风味家族归类，
 * 供前端确认卡片按风味家族色块清晰展示。
 */
export function groupTagsByFamily(
  tagIds: readonly AromaTagId[],
  suggestedNewTags: readonly SuggestedNewTag[] = [],
  customTags: readonly AromaTagDefinition[] = [],
): FamilyTagGroup[] {
  const registry = mergeTagRegistry(customTags);
  const byFamily = new Map<
    AromaFamily,
    { builtinTags: AromaTagDefinition[]; suggestedNewTags: SuggestedNewTag[] }
  >();

  for (const fam of AROMA_FAMILY_ORDER) {
    byFamily.set(fam, { builtinTags: [], suggestedNewTags: [] });
  }

  for (const id of tagIds) {
    const def = findTag(id, registry);
    if (!def) continue;
    const bucket = byFamily.get(def.family);
    if (bucket && !bucket.builtinTags.some((t) => t.id === def.id)) {
      bucket.builtinTags.push(def);
    }
  }

  for (const item of suggestedNewTags) {
    const bucket = byFamily.get(item.family);
    if (
      bucket &&
      !bucket.suggestedNewTags.some(
        (t) => t.zh === item.zh || t.en.toLowerCase() === item.en.toLowerCase(),
      )
    ) {
      bucket.suggestedNewTags.push(item);
    }
  }

  const groups: FamilyTagGroup[] = [];
  for (const fam of AROMA_FAMILY_ORDER) {
    const bucket = byFamily.get(fam);
    if (!bucket || (bucket.builtinTags.length === 0 && bucket.suggestedNewTags.length === 0)) {
      continue;
    }
    const meta = AROMA_FAMILY_LABELS[fam];
    groups.push({
      family: fam,
      familyZh: meta.zh,
      familyEn: meta.en,
      color: meta.color,
      builtinTags: bucket.builtinTags,
      suggestedNewTags: bucket.suggestedNewTags,
    });
  }

  return groups;
}

/**
 * 将解析后的酒款候选对象（来自 AI 或 Open Food Facts）结合离线词典抽取与物理模型推导，
 * 组装成可直接写入原料库的 `Ingredient` 草稿及按家族分类的标签视图。
 */
export function buildEnrichedIngredientDraft(
  candidate: ParsedBottleCandidate,
  options: {
    id?: string;
    source?: IngredientSource;
    sourceUrl?: string;
    customTags?: readonly AromaTagDefinition[];
  } = {},
): EnrichedIngredientResult {
  const registry = mergeTagRegistry(options.customTags ?? []);

  // 1. 合并显式标签与品鉴文本离线抽取的标签
  const combinedText = [
    candidate.name,
    candidate.nameEn,
    candidate.tastingNotesZh,
    candidate.tastingNotesEn,
  ]
    .filter(Boolean)
    .join(' 。 ');

  const extracted = extractAromaTags(combinedText, { limit: 10, minScore: 0.8 });
  const mergedTagIds = new Set<AromaTagId>();
  for (const id of candidate.aromaTagIds) {
    if (registry.has(id) || BUILTIN_TAG_MAP.has(id)) {
      mergedTagIds.add(id);
    }
  }
  for (const id of extracted.tags) {
    mergedTagIds.add(id);
  }

  // 2. 将建议新增的标签转为规范的 AromaTagDefinition（调用方可一并存入 customTags）
  const suggestedCustomTags: AromaTagDefinition[] = [];
  for (const item of candidate.suggestedNewTags) {
    const customDef = createCustomTag({
      zh: item.zh,
      en: item.en,
      family: item.family,
      ...(item.noteZh ? { noteZh: item.noteZh } : {}),
      ...(item.noteEn ? { noteEn: item.noteEn } : {}),
    });
    if (!registry.has(customDef.id) && !suggestedCustomTags.some((t) => t.id === customDef.id)) {
      suggestedCustomTags.push(customDef);
    }
    mergedTagIds.add(customDef.id);
  }

  // 3. 推导缺失的糖度、总酸与密度
  const derived = deriveNumbers({
    category: candidate.category,
    nameEn: candidate.nameEn ?? candidate.name,
    abv: candidate.abv,
    ...(candidate.brix !== undefined ? { brix: candidate.brix } : {}),
    ...(candidate.ta !== undefined ? { ta: candidate.ta } : {}),
  });

  // 4. 组装说明文本与溯源信息
  const noteParts: string[] = [];
  if (candidate.tastingNotesZh) noteParts.push(candidate.tastingNotesZh);
  else if (candidate.tastingNotesEn) noteParts.push(candidate.tastingNotesEn);
  noteParts.push(derived.method);

  const familyGroups = groupTagsByFamily(
    [...mergedTagIds].filter((id) => registry.has(id) || BUILTIN_TAG_MAP.has(id)),
    candidate.suggestedNewTags,
    options.customTags ?? [],
  );

  const draftId =
    options.id ??
    `scan_${foldAccents(candidate.nameEn ?? candidate.name)
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'bottle'}`;

  const resolvedTax = resolveIngredientTaxonomy({
    id: draftId,
    name: candidate.name,
    ...(candidate.nameEn ? { nameEn: candidate.nameEn } : {}),
    category: candidate.category,
    ...(candidate.subCategory ? { subCategory: candidate.subCategory } : {}),
    abv: candidate.abv,
    brix: derived.brix,
    ta: derived.ta,
    isHomemade: false,
  });

  const draft: Ingredient = {
    id: draftId,
    name: candidate.name,
    ...(candidate.nameEn ? { nameEn: candidate.nameEn } : {}),
    category: resolvedTax.category,
    subCategory: resolvedTax.subCategory,
    abv: candidate.abv,
    brix: derived.brix,
    ta: derived.ta,
    density: derived.density,
    ...(candidate.bitterness !== undefined ? { bitterness: candidate.bitterness } : {}),
    aromaTags: [...mergedTagIds],
    isHomemade: false,
    isCustom: true,
    ...(candidate.vendor ? { vendor: candidate.vendor } : {}),
    ...(candidate.origin ? { origin: candidate.origin } : {}),
    ...(candidate.barcode ? { barcode: candidate.barcode } : {}),
    notes: noteParts.join('；'),
    provenance: {
      source: options.source ?? 'user',
      ...(options.sourceUrl ? { sourceUrl: options.sourceUrl } : {}),
      confidence: candidate.confidence,
      tagOrigin: candidate.aromaTagIds.length > 0 ? 'llm' : 'lexicon',
    },
  };

  return {
    draft,
    derived,
    familyGroups,
    suggestedCustomTags,
  };
}
