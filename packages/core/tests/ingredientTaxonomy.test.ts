/**
 * 原料两级专业分类与存量迁移单元测试（阶段四契约验收）。
 *
 * 覆盖：
 *   1. 9 大一级分类 × 52 个二级子类结构完整性与父子归属关系
 *   2. 6 个旧版扁平分类键（syrup / acid_solution / clarified_juice / bitters / modifier / dairy）平滑无损映射
 *   3. 自制备料（isHomemade / recipeId）优先联动 homemade_prep 且不覆盖用户已选定规范两级分类
 *   4. 严格幂等性（二次执行 changedCount === 0）
 *   5. 一级数量统计 & 二级子类数量统计（自动隐藏空子类）
 *   6. JSON Transfer（v1/v2 → v3）与 CSV 导入导出无缝兼容
 */

import { describe, expect, it } from '@jest/globals';
import {
  INGREDIENT_CATEGORIES,
  INGREDIENT_SUBCATEGORIES,
  isIngredientCategory,
  isSubCategoryOf,
  SUBCATEGORIES_BY_CATEGORY,
  SUBCATEGORY_LABELS_EN,
  SUBCATEGORY_LABELS_ZH,
  SUBCATEGORY_PARENT,
  type Ingredient,
} from '@liquid/types';
import {
  BRAND_INGREDIENTS,
  computeCategoryCounts,
  computeSubCategoryCounts,
  formatIngredientCategoryPath,
  formatIngredientsCsv,
  normalizeIngredientTaxonomy,
  parseIngredientsCsv,
  parseTransfer,
  resolveIngredientTaxonomy,
  SEED_INGREDIENTS,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
} from '../src';

describe('两级专业分类契约完整性', () => {
  it('覆盖全部 9 大一级专业分类，且所有二级子类具备中英文标签与唯一父级', () => {
    expect(INGREDIENT_CATEGORIES).toEqual([
      'spirit',
      'liqueur',
      'wine_fermented',
      'acid_juice',
      'sweetener_syrup',
      'bitters_extract',
      'mixer_dairy',
      'homemade_prep',
      'garnish_dry',
    ]);

    for (const cat of INGREDIENT_CATEGORIES) {
      expect(SUBCATEGORIES_BY_CATEGORY[cat].length).toBeGreaterThanOrEqual(4);
      for (const sub of SUBCATEGORIES_BY_CATEGORY[cat]) {
        expect(SUBCATEGORY_PARENT[sub]).toBe(cat);
        expect(isSubCategoryOf(sub, cat)).toBe(true);
        expect(SUBCATEGORY_LABELS_ZH[sub].trim().length).toBeGreaterThan(0);
        expect(SUBCATEGORY_LABELS_EN[sub].trim().length).toBeGreaterThan(0);
      }
    }
    expect(new Set(INGREDIENT_SUBCATEGORIES).size).toBe(INGREDIENT_SUBCATEGORIES.length);
  });

  it('全部 546 条内置种子与品牌库原料均已具备合法的两级分类，且重复归一化零改动', () => {
    const all = [...SEED_INGREDIENTS, ...BRAND_INGREDIENTS];
    expect(all.length).toBeGreaterThanOrEqual(540);

    for (const ing of all) {
      expect(isIngredientCategory(ing.category)).toBe(true);
      expect(isSubCategoryOf(ing.subCategory, ing.category as never)).toBe(true);
    }

    const secondPass = normalizeIngredientTaxonomy(all);
    expect(secondPass.changedCount).toBe(0);
  });
});

describe('旧版分类映射与非破坏性迁移', () => {
  it('准确将旧版 6 类扁平原料与味美思/加强酒/干货辅料映射至新版两级分类', () => {
    expect(
      resolveIngredientTaxonomy({
        id: 'old-gin',
        name: '伦敦干金酒',
        nameEn: 'London Dry Gin',
        category: 'spirit',
        abv: 43,
      }),
    ).toEqual({ category: 'spirit', subCategory: 'gin' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-vermouth',
        name: '甜味美思',
        nameEn: 'Sweet Vermouth',
        category: 'liqueur',
        abv: 16,
      }),
    ).toEqual({ category: 'wine_fermented', subCategory: 'vermouth_aromatized' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-campari',
        name: '金巴利',
        nameEn: 'Campari',
        category: 'liqueur',
        abv: 25,
      }),
    ).toEqual({ category: 'liqueur', subCategory: 'aperitif_bitter' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-ginger-beer',
        name: '姜汁啤酒（无酒精）',
        nameEn: 'Ginger Beer (Non-Alcoholic)',
        category: 'modifier',
        abv: 0,
      }),
    ).toEqual({ category: 'mixer_dairy', subCategory: 'carbonated_mixer' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-lime',
        name: '鲜榨青柠汁',
        nameEn: 'Fresh Lime Juice',
        category: 'acid_solution',
        abv: 0,
      }),
    ).toEqual({ category: 'acid_juice', subCategory: 'fresh_citrus' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-syrup-homemade',
        name: '自制香茅糖浆',
        nameEn: 'House Lemongrass Syrup',
        category: 'syrup',
        isHomemade: true,
        recipeId: 'recipe-sop-lemongrass-syrup',
      }),
    ).toEqual({ category: 'homemade_prep', subCategory: 'house_syrup_cordial' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-syrup-commercial',
        name: '莫林杏仁糖浆',
        nameEn: 'Monin Orgeat Syrup',
        category: 'syrup',
        isHomemade: false,
      }),
    ).toEqual({ category: 'sweetener_syrup', subCategory: 'flavored_syrup' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-bitters',
        name: '安高天娜苦精',
        nameEn: 'Angostura Bitters',
        category: 'bitters',
        abv: 44.7,
      }),
    ).toEqual({ category: 'bitters_extract', subCategory: 'aromatic_bitters' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-agar',
        name: '琼脂粉',
        nameEn: 'Agar-Agar Powder',
        category: 'dairy',
        isUnclarifiedDairy: false,
      }),
    ).toEqual({ category: 'garnish_dry', subCategory: 'hydrocolloid_additive' });

    expect(
      resolveIngredientTaxonomy({
        id: 'old-oat-milk',
        name: '燕麦奶',
        nameEn: 'Oat Milk',
        category: 'dairy',
        isUnclarifiedDairy: true,
      }),
    ).toEqual({ category: 'mixer_dairy', subCategory: 'plant_milk' });
  });

  it('非破坏性且严格幂等：保留用户已指定的规范两级分类，二次运行 changedCount === 0', () => {
    const legacyList: Ingredient[] = [
      {
        id: 'user-custom-1',
        name: '自制冷萃咖啡糖浆',
        category: 'syrup',
        abv: 0,
        brix: 52,
        ta: 0.2,
        density: 1.21,
        aromaTags: ['coffee'],
        isHomemade: true,
        notes: '店用配方保留字段',
        shelfLifeDays: 10,
      },
      {
        id: 'user-explicit-2',
        name: '自制风味糖浆（用户明确归在甜味剂）',
        category: 'sweetener_syrup',
        subCategory: 'flavored_syrup',
        abv: 0,
        brix: 50,
        ta: 0,
        density: 1.2,
        aromaTags: [],
        isHomemade: true,
      },
    ];

    const first = normalizeIngredientTaxonomy(legacyList);
    expect(first.changedCount).toBe(1);
    expect(first.ingredients[0]).toMatchObject({
      id: 'user-custom-1',
      category: 'homemade_prep',
      subCategory: 'house_syrup_cordial',
      brix: 52,
      notes: '店用配方保留字段',
      shelfLifeDays: 10,
    });
    // 用户已明确选定合法两级分类时绝不覆盖
    expect(first.ingredients[1]).toMatchObject({
      id: 'user-explicit-2',
      category: 'sweetener_syrup',
      subCategory: 'flavored_syrup',
    });

    const second = normalizeIngredientTaxonomy(first.ingredients);
    expect(second.changedCount).toBe(0);
  });

  it('统计一级大类与二级子类数量时默认隐藏空子类，并能格式化路径', () => {
    const sample: Ingredient[] = [
      {
        id: 'g1',
        name: '金酒 A',
        category: 'spirit',
        subCategory: 'gin',
        abv: 43,
        brix: 0,
        ta: 0,
        density: 0.94,
        aromaTags: [],
        isHomemade: false,
      },
      {
        id: 'w1',
        name: '波本 A',
        category: 'spirit',
        subCategory: 'whisky',
        abv: 45,
        brix: 0,
        ta: 0,
        density: 0.936,
        aromaTags: [],
        isHomemade: false,
      },
      {
        id: 'w2',
        name: '黑麦 B',
        category: 'spirit',
        subCategory: 'whisky',
        abv: 50,
        brix: 0,
        ta: 0,
        density: 0.93,
        aromaTags: [],
        isHomemade: false,
      },
    ];

    const catCounts = computeCategoryCounts(sample);
    expect(catCounts.spirit).toBe(3);
    expect(catCounts.liqueur).toBe(0);

    const subCounts = computeSubCategoryCounts(sample, 'spirit');
    expect(subCounts.map((s) => [s.subCategory, s.count])).toEqual([
      ['gin', 1],
      ['whisky', 2],
    ]);
    expect(formatIngredientCategoryPath(sample[0]!, ' › ')).toBe('烈酒 › 金酒');
  });
});

describe('JSON Transfer（v1/v2 → v3）与 CSV 两级分类导入导出兼容', () => {
  it('parseTransfer 接受旧版 v1 文件并自动平滑补齐两级专业分类，零数据丢失', () => {
    const v1Json = JSON.stringify({
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2026-06-01T00:00:00.000Z',
      ingredients: [
        {
          id: 'legacy-ing-1',
          name: '鲜榨柠檬汁',
          nameEn: 'Fresh Lemon Juice',
          category: 'acid_solution',
          abv: 0,
          brix: 8,
          ta: 5.5,
          density: 1.03,
          aromaTags: ['limonene'],
          isHomemade: false,
        },
      ],
      recipes: [],
      recipeCategories: [],
    });

    const parsed = parseTransfer(v1Json);
    expect(TRANSFER_VERSION).toBe(3);
    expect(parsed.ingredients[0]).toMatchObject({
      id: 'legacy-ing-1',
      category: 'acid_juice',
      subCategory: 'fresh_citrus',
      ta: 5.5,
    });
  });

  it('formatIngredientsCsv 与 parseIngredientsCsv 支持新版两级分类往返及旧版单列 CSV 兼容', () => {
    const items: Ingredient[] = [
      {
        id: 'csv-1',
        name: '伦敦干金酒',
        nameEn: 'London Dry Gin',
        category: 'spirit',
        subCategory: 'gin',
        abv: 43.5,
        brix: 0,
        ta: 0,
        density: 0.938,
        aromaTags: ['terpinene', 'limonene'],
        isHomemade: false,
        vendor: 'Beefeater',
        storageCondition: '常温避光',
      },
    ];

    const csv = formatIngredientsCsv(items);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('subCategory');
    expect(csv).toContain('烈酒');
    expect(csv).toContain('金酒');

    const roundTrip = parseIngredientsCsv(csv);
    expect(roundTrip).toHaveLength(1);
    expect(roundTrip[0]).toMatchObject({
      id: 'csv-1',
      name: '伦敦干金酒',
      category: 'spirit',
      subCategory: 'gin',
      abv: 43.5,
      density: 0.938,
      storageCondition: '常温避光',
    });

    // 旧版仅含单列 category 的 CSV 也能平滑升级
    const legacyCsv = [
      'id,name,nameEn,category,abv,brix,ta,density',
      'old-1,安高天娜苦精,Angostura Bitters,bitters,44.7,1,0.3,0.95',
    ].join('\n');
    const migratedCsv = parseIngredientsCsv(legacyCsv);
    expect(migratedCsv[0]).toMatchObject({
      id: 'old-1',
      category: 'bitters_extract',
      subCategory: 'aromatic_bitters',
      abv: 44.7,
    });
  });
});
