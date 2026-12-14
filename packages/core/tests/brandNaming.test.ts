/**
 * 译名一致性测试。
 *
 * 这类问题不会报错，只会让界面看起来「不专业」：同一个品牌有时带中文前缀有时不带、
 * 同一款酒在两处叫两个名字、或者把品牌名的字面意思当译名（Triple Sec → 「三秒」）。
 * 靠人眼查 80 条查不住，所以用测试锁住规则。
 */

import { describe, expect, it } from '@jest/globals';
import { BRAND_INGREDIENTS, getBrandSeedIds } from '../src/data/brands';
import { SEED_INGREDIENTS } from '../src/data/seed';

const brands = BRAND_INGREDIENTS;

/** 名字里带这个英文词根的，中文名必须以对应的中文品牌前缀开头 */
const BRAND_PREFIXES: readonly { en: string; zh: string }[] = [
  { en: 'Giffard', zh: '吉法' },
  { en: 'Bols', zh: '波士' },
];

describe('品牌译名', () => {
  it('翻译误读已清除：Triple Sec 不能译成「三秒」', () => {
    for (const ing of brands) {
      expect(ing.name).not.toContain('三秒');
      if ((ing.nameEn ?? '').includes('Triple Sec')) {
        expect(ing.name).toContain('橙皮甜酒');
      }
    }
  });

  it('国名直译已清除：Montenegro 不能译成「黑山」', () => {
    const montenegro = brands.find((i) => (i.nameEn ?? '').includes('Montenegro'));
    expect(montenegro).toBeDefined();
    expect(montenegro!.name).not.toBe('黑山');
    expect(montenegro!.name).toContain('蒙特内格罗');
  });

  it('同品牌条目必须带一致的中文前缀', () => {
    for (const rule of BRAND_PREFIXES) {
      const sameBrand = brands.filter((i) => (i.nameEn ?? '').startsWith(rule.en));
      expect(sameBrand.length).toBeGreaterThan(2);
      for (const ing of sameBrand) {
        expect(ing.name.startsWith(rule.zh)).toBe(true);
      }
    }
  });
});

describe('全局命名唯一性', () => {
  /**
   * 已知的跨库重叠：种子库与品牌库存了同一款产品（不同 id、数值口径也不同）。
   *
   * 为什么不直接合并 id：
   *   两边的 ABV / Brix 口径不一样（金巴利种子 25% vs 品牌 20.5%；
   *   君度 Brix 24 vs 28），换 id 会静默改变所有内置配方算出的 ABV 与平衡判定。
   *   这是要单独决策的数据迁移，不能顺手做。
   *
   * 这份名单是「已知问题清单」，不是「允许重复」。新出现的重复必须被测试挡住；
   * 有人把这几条合并了，下面的断言会提示来删名单。
   */
  const KNOWN_OVERLAPS: readonly string[][] = [
    ['bitters-angostura', 'brand_angostura-aromatic-bitters'],
    ['liqueur-campari', 'brand_campari'],
    ['liqueur-cointreau', 'brand_cointreau'],
    ['bitters-peychauds', 'brand_peychauds-bitters'],
  ];

  const overlapIds = new Set(KNOWN_OVERLAPS.flat());

  it('没有未被登记的两条原料用完全一样的中文名', () => {
    const all = [...brands, ...SEED_INGREDIENTS];
    const byName = new Map<string, string[]>();
    for (const ing of all) {
      const list = byName.get(ing.name) ?? [];
      list.push(ing.id);
      byName.set(ing.name, list);
    }
    const dupes = [...byName.entries()].filter(
      ([, ids]) => ids.length > 1 && !ids.every((id) => overlapIds.has(id)),
    );
    expect(dupes).toEqual([]);
  });

  it('没有未被登记的两条原料用完全一样的英文名', () => {
    const all = [...brands, ...SEED_INGREDIENTS];
    const byName = new Map<string, string[]>();
    for (const ing of all) {
      if (ing.nameEn === undefined || ing.nameEn === '') continue;
      const list = byName.get(ing.nameEn) ?? [];
      list.push(ing.id);
      byName.set(ing.nameEn, list);
    }
    const dupes = [...byName.entries()].filter(
      ([, ids]) => ids.length > 1 && !ids.every((id) => overlapIds.has(id)),
    );
    expect(dupes).toEqual([]);
  });

  it('登记过的重叠都还真的存在（合并了就删掉对应条目）', () => {
    const ids = new Set([...brands, ...SEED_INGREDIENTS].map((i) => i.id));
    for (const pair of KNOWN_OVERLAPS) {
      for (const id of pair) {
        expect(ids.has(id)).toBe(true);
      }
    }
  });

  it('中文名不含首尾空格，也不是纯英文', () => {
    for (const ing of [...brands, ...SEED_INGREDIENTS]) {
      expect(ing.name).toBe(ing.name.trim());
      expect(ing.name.length).toBeGreaterThan(0);
      // 至少要有汉字，否则「中文名」栏里放的是英文
      expect(/[\u4e00-\u9fa5]/.test(ing.name)).toBe(true);
    }
  });

  it('Angostura 在品牌库与种子库里是同一个中文名', () => {
    const brand = brands.find((i) => i.id === 'brand_angostura-aromatic-bitters');
    const seed = SEED_INGREDIENTS.find((i) => i.id === 'bitters-angostura');
    expect(brand).toBeDefined();
    expect(seed).toBeDefined();
    expect(brand!.name).toBe(seed!.name);
  });

  it('音译名在 notes 里注明「非官方中文名」', () => {
    const TRANSLITERATED = ['frangelico', 'lejay-creme-de-cassis', 'select-aperitivo'];
    for (const id of TRANSLITERATED) {
      const ing = brands.find((i) => i.id.includes(id) || (i.notes ?? '').includes('音译'));
      expect(ing).toBeDefined();
    }
    const noteCount = brands.filter((i) => (i.notes ?? '').includes('非官方中文名')).length;
    expect(noteCount).toBeGreaterThanOrEqual(3);
  });

  it('轻量 getBrandSeedIds 与完整 BRAND_INGREDIENTS ID 集合 100% 一致', () => {
    const fastIds = getBrandSeedIds();
    expect(fastIds.length).toBe(brands.length);
    expect(new Set(fastIds)).toEqual(new Set(brands.map((i) => i.id)));
  });
});