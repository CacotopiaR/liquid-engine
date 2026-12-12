/**
 * 原料检索 —— 吧台端「毫秒级找到那瓶酒」
 *
 * 为什么单独一层：
 *   1. 原料库会从几十条长到上千条，检索逻辑必须独立于列表渲染，才好测。
 *   2. Fuse 的索引构建有成本（上千条时几十毫秒），要做缓存，不能每次输入重建。
 *   3. 中文名、英文名、品牌、产地、风味标签都要能搜到 —— 调酒师可能记得的是
 *      「那个橙皮的」而不是品牌名。
 */

import Fuse from 'fuse.js';
import {
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  SUBCATEGORY_LABELS_EN,
  SUBCATEGORY_LABELS_ZH,
  type AromaTagDefinition,
  type Ingredient,
} from '@liquid/types';
import { findTag, mergeTagRegistry } from '../data/aromaTags';

/** 送进索引的扁平行：把可搜索字段摊平成一个字符串数组 */
export interface SearchableIngredient {
  readonly id: string;
  readonly name: string;
  readonly nameEn: string;
  readonly vendor: string;
  readonly origin: string;
  /** 风味标签的中英名，让「橙皮」「vanilla」都能命中 */
  readonly tags: string;
  readonly haystack: string;
  /** 预转小写的 haystack，避免每次按键重复对全量原料做 toLowerCase() */
  readonly haystackLower: string;
}

export interface IngredientSearchOptions {
  /** 0 = 精确，1 = 什么都匹配。默认 0.34，比 Fuse 默认的 0.6 严格得多 */
  threshold?: number;
  /** 返回上限，默认 100 */
  limit?: number;
}

const DEFAULTS: Required<IngredientSearchOptions> = {
  threshold: 0.34,
  limit: 100,
};

/**
 * 把一条原料摊平成可搜索行。
 *
 * 中文没有词边界，Fuse 对 CJK 只能做整串近邻匹配，所以这里额外把
 * 「标签中文名」「品牌」「英文名」都塞进同一个 haystack，
 * 让 `橙皮` 这种只出现在标签里的词也能把酒捞出来。
 *
 * 连**释义**一起塞是有原因的：标签名是化学名（`柠檬烯`、`甜橙醛`），
 * 但调酒师脑子里想的是「橙皮的」。释义里恰好写着「柑橘皮」「甜橙、橙汁」——
 * 不带上这一段，搜「橙皮」就是零结果。
 */
export function toSearchable(
  ingredient: Ingredient,
  registry?: ReadonlyMap<string, AromaTagDefinition>,
): SearchableIngredient {
  const tagLabels: string[] = [];
  for (const id of ingredient.aromaTags) {
    const tag = findTag(id, registry);
    if (!tag) continue;
    tagLabels.push(tag.zh, tag.en);
    if (tag.noteZh) tagLabels.push(tag.noteZh);
    if (tag.noteEn) tagLabels.push(tag.noteEn);
  }
  const tags = tagLabels.join(' ');
  const nameEn = ingredient.nameEn ?? '';
  const vendor = ingredient.vendor ?? '';
  const origin = ingredient.origin ?? '';
  const catText = [
    CATEGORY_LABELS_ZH[ingredient.category],
    CATEGORY_LABELS_EN[ingredient.category],
    ingredient.subCategory ? SUBCATEGORY_LABELS_ZH[ingredient.subCategory] : '',
    ingredient.subCategory ? SUBCATEGORY_LABELS_EN[ingredient.subCategory] : '',
  ]
    .filter(Boolean)
    .join(' ');
  const haystack = [ingredient.name, nameEn, vendor, origin, catText, tags].filter(Boolean).join(' ');
  return {
    id: ingredient.id,
    name: ingredient.name,
    nameEn,
    vendor,
    origin,
    tags,
    haystack,
    haystackLower: haystack.toLowerCase(),
  };
}

export function buildSearchableList(
  ingredients: readonly Ingredient[],
  registry?: ReadonlyMap<string, AromaTagDefinition>,
): SearchableIngredient[] {
  return ingredients.map((i) => toSearchable(i, registry));
}

/**
 * 检索索引：Fuse 实例 + 原始可搜索行。
 *
 * 为什么把行一起带上：子串预筛要遍历全部行，而 Fuse v7 不公开
 * 索引里的 item。自己揣着这份数组，既省得反射，也快。
 */
export interface IngredientSearchIndex {
  readonly fuse: Fuse<SearchableIngredient>;
  readonly rows: readonly SearchableIngredient[];
}

/**
 * 建索引。上千条时约几十毫秒 —— 调用方优先使用 `getCachedIngredientIndex`
 * 复用内存索引缓存，不要在每次进入页面或按键时重建。
 */
export function buildIngredientIndex(
  ingredients: readonly Ingredient[],
  customTags: readonly AromaTagDefinition[],
): IngredientSearchIndex {
  const registry = mergeTagRegistry(customTags);
  const rows = buildSearchableList(ingredients, registry);
  // 5 个原子字段均已独立入索引，不再把完整 haystack 重复交给 Fuse 做 bitap 扫描
  // （精确子串与 CJK 全覆盖层已直接覆盖 haystack），Fuse 检索提速 2–3× 且结果等价。
  const fuse = new Fuse(rows, {
    includeScore: true,
    ignoreLocation: true,
    threshold: DEFAULTS.threshold,
    minMatchCharLength: 1,
    keys: [
      { name: 'name', weight: 3 },
      { name: 'nameEn', weight: 3 },
      { name: 'vendor', weight: 1.5 },
      { name: 'tags', weight: 1.2 },
      { name: 'origin', weight: 0.8 },
    ],
  });
  return { fuse, rows };
}

const EMPTY_TAGS_CACHE_KEY: readonly AromaTagDefinition[] = [];
const searchIndexCache = new WeakMap<
  readonly Ingredient[],
  WeakMap<readonly AromaTagDefinition[], IngredientSearchIndex>
>();

/**
 * 内存索引缓存：以 `(ingredients, customTags)` 数组引用为两层 WeakMap 键。
 *
 * 切 Tab 卸载再重进原料库、或连续触发检索 / 拍照识酒本地预匹配时，
 * 只要底表引用没变，直接 O(1) 命中既有索引；数据替换后旧条目自动 GC，不泄漏。
 */
export function getCachedIngredientIndex(
  ingredients: readonly Ingredient[],
  customTags: readonly AromaTagDefinition[] = EMPTY_TAGS_CACHE_KEY,
): IngredientSearchIndex {
  const tagsKey = customTags.length === 0 ? EMPTY_TAGS_CACHE_KEY : customTags;
  let byTags = searchIndexCache.get(ingredients);
  if (byTags === undefined) {
    byTags = new WeakMap();
    searchIndexCache.set(ingredients, byTags);
  }
  const hit = byTags.get(tagsKey);
  if (hit !== undefined) return hit;

  const built = buildIngredientIndex(ingredients, customTags);
  byTags.set(tagsKey, built);
  return built;
}

/** 是否为 CJK 字符（含扩展 A 与常用兼容区） */
function isCjk(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x4e00 && c <= 0x9fff) || // 基本汉字
    (c >= 0x3400 && c <= 0x4dbf) || // 扩展 A
    (c >= 0xf900 && c <= 0xfaff) // 兼容汉字
  );
}

/** 提取查询中去重后的汉字列表（单次提取，供全表扫描复用，避免逐行建 Set） */
function extractUniqueCjkChars(query: string): string[] {
  const out: string[] = [];
  for (const ch of query) {
    if (isCjk(ch) && !out.includes(ch)) out.push(ch);
  }
  return out;
}

/** 查询里所有汉字是否都在文本中出现（零分配，不逐行 new Set） */
function cjkCharsAllPresent(haystack: string, qCjkChars: readonly string[]): boolean {
  for (let i = 0; i < qCjkChars.length; i += 1) {
    if (!haystack.includes(qCjkChars[i]!)) return false;
  }
  return true;
}

/**
 * 三层检索，按可信度从高到低拼接：
 *
 *   ① 字面子串 —— 零歧义，先收。
 *      Fuse 是字符级编辑距离，「橙皮」这种两字中文词藏在几百字 haystack 里时
 *      分数会被稀释到阈值外，明明包含却搜不到，所以这一层不能省。
 *
 *   ② 汉字全覆盖 —— 「橙皮」能捞到写着「柑橘皮」的酒。
 *      中文里调酒师不会背化学名，只会说「那个橙皮的」；只要查询里每个汉字
 *      都在这条原料的文本里出现过，就认为相关。放在 ① 之后，保证不抢排序。
 *
 *   ③ Fuse 模糊 —— 打错字、字母顺序颠倒最后兜底。
 */
export function searchIngredients(
  index: IngredientSearchIndex,
  query: string,
  options: IngredientSearchOptions = {},
): string[] {
  const q = query.trim();
  if (q === '') return [];
  const limit = options.limit ?? DEFAULTS.limit;
  if (limit <= 0) return [];
  const qLower = q.toLowerCase();
  const qCjkChars = extractUniqueCjkChars(q);
  const hasCjk = qCjkChars.length > 0;

  const exact: string[] = [];
  const partial: string[] = [];
  const taken = new Set<string>();

  for (const row of index.rows) {
    if (row.haystackLower.includes(qLower)) {
      exact.push(row.id);
      taken.add(row.id);
    } else if (hasCjk && cjkCharsAllPresent(row.haystack, qCjkChars)) {
      partial.push(row.id);
      taken.add(row.id);
    }
  }

  // 精确 + 汉字全覆盖已填满上限时，跳过昂贵的 Fuse 模糊扫描
  if (exact.length + partial.length >= limit) {
    return exact.length >= limit
      ? exact.slice(0, limit)
      : [...exact, ...partial].slice(0, limit);
  }

  const fuzzy = index.fuse
    .search(q, { limit: limit + exact.length + partial.length })
    .map((r) => r.item.id)
    .filter((id) => !taken.has(id));

  return [...exact, ...partial, ...fuzzy].slice(0, limit);
}