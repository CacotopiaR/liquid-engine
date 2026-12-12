/**
 * 原料库列表行构建的测试。
 *
 * 重点盯两条容易写错的规则：
 *   - 收起的分类只留表头，不消耗加载预算
 *   - 预算用尽时不能留下空表头
 */

import { describe, expect, it } from '@jest/globals';
import type { ComponentCategory, Ingredient, IngredientCategory, IngredientSubCategory } from '@liquid/types';
import { COMPONENT_CATEGORIES } from '@liquid/types';
import {
  buildIngredientListRows,
  buildIngredientListRowsFromGroups,
  filterGroupedIngredients,
  groupIngredientsByCategory,
} from '../src/library/rows';

function ing(
  id: string,
  name: string,
  category: ComponentCategory,
  subCategory?: IngredientSubCategory,
): Ingredient {
  return {
    id,
    name,
    category,
    ...(subCategory ? { subCategory } : {}),
    abv: 0,
    brix: 0,
    ta: 0,
    density: 1,
    aromaTags: [],
    isHomemade: false,
  };
}

/** 造 3 个分类：spirit 3 条、liqueur 2 条、sweetener_syrup 2 条 */
function sample(): Ingredient[] {
  return [
    ing('s2', '波本', 'spirit', 'whisky'),
    ing('s1', '阿夸维特', 'spirit', 'botanical_spirit'),
    ing('s3', '金酒', 'spirit', 'gin'),
    ing('l1', '柑曼怡', 'liqueur', 'citrus_fruit_liqueur'),
    ing('l2', '君度', 'liqueur', 'citrus_fruit_liqueur'),
    ing('y1', '简单糖浆', 'sweetener_syrup', 'simple_rich_syrup'),
    ing('y2', '香茅糖浆', 'sweetener_syrup', 'flavored_syrup'),
  ];
}

function headerOf(rows: ReturnType<typeof buildIngredientListRows>['rows'], cat: IngredientCategory) {
  return rows.find((r) => r.kind === 'header' && r.cat === cat);
}

describe('groupIngredientsByCategory', () => {
  it('按 COMPONENT_CATEGORIES 的顺序分组，空的分类不出现', () => {
    const grouped = groupIngredientsByCategory(sample());
    expect([...grouped.keys()]).toEqual(['spirit', 'liqueur', 'sweetener_syrup']);
  });

  it('分类内按中文名排序', () => {
    const grouped = groupIngredientsByCategory(sample());
    expect(grouped.get('spirit')!.map((i) => i.name)).toEqual(['阿夸维特', '波本', '金酒']);
  });

  it('顺序跟着 COMPONENT_CATEGORIES 走，不是插入顺序', () => {
    const reversed = [...sample()].reverse();
    const grouped = groupIngredientsByCategory(reversed);
    expect([...grouped.keys()]).toEqual(['spirit', 'liqueur', 'sweetener_syrup']);
  });
});

describe('buildIngredientListRows', () => {
  it('不传限制时全部展开', () => {
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample());
    expect(expandedTotal).toBe(7);
    expect(hiddenCount).toBe(0);
    expect(rows.filter((r) => r.kind === 'item')).toHaveLength(7);
    expect(rows.filter((r) => r.kind === 'header')).toHaveLength(3);
  });

  it('表头 key 与条目 key 不会撞', () => {
    const { rows } = buildIngredientListRows(sample());
    const keys = rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    // 表头统一 h- 前缀
    for (const r of rows) {
      if (r.kind === 'header') expect(r.key.startsWith('h-')).toBe(true);
    }
  });

  it('loaded 限制只放出前 N 条，hiddenCount 报出剩余', () => {
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample(), { loaded: 4 });
    expect(expandedTotal).toBe(7);
    expect(hiddenCount).toBe(3);
    expect(rows.filter((r) => r.kind === 'item')).toHaveLength(4);
  });

  it('预算正好用完时不产生空表头', () => {
    // spirit 3 条正好吃满 3 条预算，liqueur 不该再出现表头
    const { rows } = buildIngredientListRows(sample(), { loaded: 3 });
    const items = rows.filter((r) => r.kind === 'item');
    expect(items).toHaveLength(3);
    expect(headerOf(rows, 'liqueur')).toBeUndefined();
    expect(headerOf(rows, 'sweetener_syrup')).toBeUndefined();
    // 每个表头下面都至少有一条
    for (const r of rows) {
      if (r.kind === 'header') expect(r.shown).toBeGreaterThan(0);
    }
  });

  it('收起的分类只留表头，且不消耗加载预算', () => {
    // spirit 收起后，3 条预算全给 liqueur + syrup
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample(), {
      collapsed: new Set<IngredientCategory>(['spirit']),
      loaded: 3,
    });
    expect(expandedTotal).toBe(4); // 7 - spirit 3
    expect(hiddenCount).toBe(1);
    const spiritHeader = headerOf(rows, 'spirit');
    expect(spiritHeader).toMatchObject({ collapsed: true, shown: 0, total: 3 });
    // spirit 下没有条目
    expect(rows.filter((r) => r.kind === 'item' && r.ingredient.category === 'spirit')).toHaveLength(0);
    // 预算被 liqueur(2) + sweetener_syrup 的第一条吃掉
    expect(rows.filter((r) => r.kind === 'item')).toHaveLength(3);
    expect(headerOf(rows, 'liqueur')).toMatchObject({ collapsed: false, shown: 2, total: 2 });
    expect(headerOf(rows, 'sweetener_syrup')).toMatchObject({ collapsed: false, shown: 1, total: 2 });
  });

  it('全部收起时只剩表头，且没有隐藏条目', () => {
    const all = new Set<IngredientCategory>(COMPONENT_CATEGORIES);
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample(), { collapsed: all });
    expect(expandedTotal).toBe(0);
    expect(hiddenCount).toBe(0);
    expect(rows.every((r) => r.kind === 'header')).toBe(true);
  });

  it('loaded 超过总数时不重复、不报负数', () => {
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample(), { loaded: 999 });
    expect(rows.filter((r) => r.kind === 'item')).toHaveLength(7);
    expect(expandedTotal).toBe(7);
    expect(hiddenCount).toBe(0);
  });

  it('loaded 为 0 时没有任何条目，也不留空表头', () => {
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows(sample(), { loaded: 0 });
    expect(rows.filter((r) => r.kind === 'item')).toHaveLength(0);
    expect(rows.filter((r) => r.kind === 'header')).toHaveLength(0);
    expect(expandedTotal).toBe(7);
    expect(hiddenCount).toBe(7);
  });

  it('空输入不炸', () => {
    const { rows, expandedTotal, hiddenCount } = buildIngredientListRows([]);
    expect(rows).toEqual([]);
    expect(expandedTotal).toBe(0);
    expect(hiddenCount).toBe(0);
  });
});

describe('filterGroupedIngredients & buildIngredientListRowsFromGroups（内存分桶复用）', () => {
  it('按分类或谓词过滤时保持组内既有中文名排序，且结果与全量重建等价', () => {
    const data = sample();
    const grouped = groupIngredientsByCategory(data);

    const onlySpirit = filterGroupedIngredients(grouped, { category: 'spirit' });
    expect(onlySpirit.total).toBe(3);
    expect([...onlySpirit.grouped.keys()]).toEqual(['spirit']);
    expect(onlySpirit.grouped.get('spirit')!.map((i) => i.name)).toEqual(['阿夸维特', '波本', '金酒']);

    const onlyGin = filterGroupedIngredients(grouped, { category: 'spirit', subCategory: 'gin' });
    expect(onlyGin.total).toBe(1);
    expect(onlyGin.grouped.get('spirit')!.map((i) => i.name)).toEqual(['金酒']);

    const filtered = filterGroupedIngredients(grouped, {
      predicate: (i) => i.id !== 's2' && i.id !== 'l1',
    });
    expect(filtered.total).toBe(5);
    expect(buildIngredientListRowsFromGroups(filtered.grouped, { loaded: 3 })).toEqual(
      buildIngredientListRows(
        data.filter((i) => i.id !== 's2' && i.id !== 'l1'),
        { loaded: 3 },
      ),
    );
  });

  it('从已分组缓存切片首批 20 条在 1000 条库规模下耗时远低于 100ms', () => {
    const big: Ingredient[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const cat = COMPONENT_CATEGORIES[i % COMPONENT_CATEGORIES.length]!;
      big.push(ing(`ing_${i}`, `原料样品_${999 - i}`, cat));
    }
    const grouped = groupIngredientsByCategory(big);
    const t0 = Date.now();
    const page1 = buildIngredientListRowsFromGroups(grouped, { loaded: 20 });
    const elapsedMs = Date.now() - t0;

    expect(page1.rows.filter((r) => r.kind === 'item')).toHaveLength(20);
    expect(page1.expandedTotal).toBe(1000);
    expect(page1.hiddenCount).toBe(980);
    expect(elapsedMs).toBeLessThan(100);
  });
});