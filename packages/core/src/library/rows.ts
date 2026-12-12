/**
 * 原料库列表的行构建 —— 两级专业分类分组 + 折叠 + 无限滚动
 *
 * 为什么放在 core 而不是屏幕组件里：
 * 这里的「加载预算」算法有两条容易写错的规则 ——
 *   1. 收起的分类只留表头，**不消耗**加载预算
 *   2. 预算用尽时立刻停，不能留下一个没有任何条目的空表头
 * 放进纯函数才能被测试覆盖；写在组件里只能靠肉眼，改一次赌一次。
 *
 * 性能设计：
 *   - 复用单个 `Intl.Collator('zh-Hans-CN')` 实例，避免在 O(N log N) 排序里
 *     每次 `localeCompare` 重复解析 locale / 构建 ICU collator（Android Hermes 差距极大）。
 *   - 单趟 O(N) 分桶 + 仅对非空桶排序；上层把全量分组结果按引用缓存在内存里，
 *     后续筛选 / 折叠 / 分页切片全部走 `filterGroupedIngredients` 与
 *     `buildIngredientListRowsFromGroups`，**零重复分组、零重复排序**。
 */

import type {
  Ingredient,
  IngredientCategory,
  IngredientSubCategory,
} from '@liquid/types';
import {
  INGREDIENT_CATEGORIES,
  isIngredientCategory,
  isSubCategoryOf,
} from '@liquid/types';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';

/** 复用中文排序器；极端精简环境无 Intl.Collator 时优雅退回 localeCompare */
const zhNameCollator: Intl.Collator | null =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator('zh-Hans-CN')
    : null;

function compareZhName(a: Ingredient, b: Ingredient): number {
  return zhNameCollator
    ? zhNameCollator.compare(a.name, b.name)
    : a.name.localeCompare(b.name, 'zh-Hans-CN');
}

/** 一级分类 → 该分类下按中文名排好序的原料列表 */
export type GroupedIngredients = ReadonlyMap<IngredientCategory, readonly Ingredient[]>;

/** 列表里的一行：分类表头，或一条原料 */
export type IngredientListRow =
  | {
      kind: 'header';
      key: string;
      cat: IngredientCategory;
      /** 该分类的总条数（不受折叠与已加载数量影响） */
      total: number;
      /** 本次实际渲染的条数；< total 说明后面还有没加载的 */
      shown: number;
      collapsed: boolean;
    }
  | { kind: 'item'; key: string; ingredient: Ingredient };

export interface BuildIngredientRowsOptions {
  /** 已收起的分类；不传视为全展开 */
  collapsed?: ReadonlySet<IngredientCategory>;
  /** 最多放出多少条（分页/无限滚动已加载量）；不传视为不限 */
  loaded?: number;
}

export interface IngredientRowsResult {
  rows: IngredientListRow[];
  /** 展开分类加起来一共多少条 —— 收起的分类不计入 */
  expandedTotal: number;
  /** 还没加载出来的条数，0 表示到底了 */
  hiddenCount: number;
}

function canonicalCategoryOf(ing: Ingredient): IngredientCategory {
  return isIngredientCategory(ing.category)
    ? ing.category
    : resolveIngredientTaxonomy(ing).category;
}

function canonicalSubCategoryOf(ing: Ingredient, cat: IngredientCategory): IngredientSubCategory {
  return isSubCategoryOf(ing.subCategory, cat)
    ? ing.subCategory
    : resolveIngredientTaxonomy(ing).subCategory;
}

/** 分类 → 该分类下按中文名排序的原料（单趟 O(N) 分桶 + 复用 Collator 排序） */
export function groupIngredientsByCategory(
  matched: readonly Ingredient[],
): Map<IngredientCategory, Ingredient[]> {
  const buckets = new Map<IngredientCategory, Ingredient[]>();
  for (const ing of matched) {
    const cat = canonicalCategoryOf(ing);
    let bucket = buckets.get(cat);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(cat, bucket);
    }
    bucket.push(ing);
  }

  const map = new Map<IngredientCategory, Ingredient[]>();
  for (const cat of INGREDIENT_CATEGORIES) {
    const list = buckets.get(cat);
    if (list !== undefined && list.length > 0) {
      if (list.length > 1) list.sort(compareZhName);
      map.set(cat, list);
    }
  }
  return map;
}

/**
 * 在「已分组且已排好序」的映射上做条件过滤（支持一级大类 + 二级子类 + 任意谓词）。
 *
 * 因为每个桶内部本来就是按中文名排好序的，顺序过滤天然保持有序，
 * 无需再次分桶或 `localeCompare` 排序。
 */
export function filterGroupedIngredients(
  grouped: GroupedIngredients,
  options: {
    category?: IngredientCategory | 'all';
    subCategory?: IngredientSubCategory | 'all';
    predicate?: (ingredient: Ingredient) => boolean;
  } = {},
): { grouped: Map<IngredientCategory, readonly Ingredient[]>; total: number } {
  const { category = 'all', subCategory = 'all', predicate } = options;
  const result = new Map<IngredientCategory, readonly Ingredient[]>();
  let total = 0;

  const filterList = (
    cat: IngredientCategory,
    list: readonly Ingredient[],
  ): readonly Ingredient[] => {
    const needSub = subCategory !== 'all';
    if (!needSub && !predicate) return list;
    return list.filter((ing) => {
      if (needSub && canonicalSubCategoryOf(ing, cat) !== subCategory) return false;
      if (predicate && !predicate(ing)) return false;
      return true;
    });
  };

  if (category !== 'all') {
    const list = grouped.get(category);
    if (list !== undefined && list.length > 0) {
      const next = filterList(category, list);
      if (next.length > 0) {
        result.set(category, next);
        total = next.length;
      }
    }
    return { grouped: result, total };
  }

  for (const [cat, list] of grouped) {
    const next = filterList(cat, list);
    if (next.length > 0) {
      result.set(cat, next);
      total += next.length;
    }
  }
  return { grouped: result, total };
}

/**
 * 直接从已分组映射切片出当前页要渲染的行。
 *
 * 复杂度仅与「分类数 + loaded 切片量」成正比，折叠/展开或滚动翻页时
 * 不会重新遍历或重排全量原料库。
 */
export function buildIngredientListRowsFromGroups(
  grouped: GroupedIngredients,
  options: BuildIngredientRowsOptions = {},
): IngredientRowsResult {
  const collapsed = options.collapsed;
  // 负数或缺失都当作「全部放开」，避免调用方传 0 导致整页空白
  const loaded = options.loaded === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.loaded);

  let expandedTotal = 0;
  for (const [cat, list] of grouped) {
    if (!collapsed?.has(cat)) expandedTotal += list.length;
  }

  const rows: IngredientListRow[] = [];
  let budget = loaded;

  for (const [cat, list] of grouped) {
    // 收起的分类：只占一行表头，不消耗预算
    if (collapsed?.has(cat)) {
      rows.push({ kind: 'header', key: `h-${cat}`, cat, total: list.length, shown: 0, collapsed: true });
      continue;
    }
    // 预算用尽就停 —— 不能推一个 shown 为 0 的空表头出去
    if (budget <= 0) break;

    const take = Math.min(list.length, budget);
    budget -= take;
    rows.push({ kind: 'header', key: `h-${cat}`, cat, total: list.length, shown: take, collapsed: false });
    for (let i = 0; i < take; i += 1) {
      const ing = list[i]!;
      rows.push({ kind: 'item', key: ing.id, ingredient: ing });
    }
  }

  const hiddenCount = Math.max(0, expandedTotal - Math.min(loaded, expandedTotal));

  return { rows, expandedTotal, hiddenCount };
}

export function buildIngredientListRows(
  matched: readonly Ingredient[],
  options: BuildIngredientRowsOptions = {},
): IngredientRowsResult {
  return buildIngredientListRowsFromGroups(groupIngredientsByCategory(matched), options);
}
