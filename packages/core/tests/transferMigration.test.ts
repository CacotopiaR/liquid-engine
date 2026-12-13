import { describe, expect, it } from '@jest/globals';
import type { Ingredient, Recipe, TransferMigrator } from '@liquid/types';
import { buildIndex, calculateRecipe } from '../src/physics/calculate';
import {
  createMissingIngredientPlaceholder,
  resolveIngredientRef,
} from '../src/data/resolveIngredient';
import {
  migrateTransferBundle,
  TRANSFER_MIGRATORS,
} from '../src/transfer/migrate';
import {
  mergeImport,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  TransferFormatError,
} from '../src/transfer/transfer';

const makeIngredient = (
  id: string,
  overrides: Partial<Ingredient> = {},
): Ingredient => ({
  id,
  name: `原料-${id}`,
  category: 'spirit',
  subCategory: 'gin',
  abv: 40,
  brix: 0,
  ta: 0,
  density: 0.945,
  aromaTags: ['limonene'],
  isHomemade: false,
  ...overrides,
});

const makeRecipe = (
  id: string,
  lines: Recipe['lines'],
  overrides: Partial<Recipe> = {},
): Recipe => ({
  id,
  name: `配方-${id}`,
  technique: 'shaken',
  lines,
  ...overrides,
});

describe('T1-3 · transfer 跨版本迁移管道（migrateTransferBundle）', () => {
  it('v1 黄金样本按顺序迁移至当前版本（v1 -> v2 -> v3），补全谱系与两级分类并输出清晰警告', () => {
    const v1GoldenBundle = {
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2025-11-01T10:00:00Z',
      exportedBy: '老版本吧台备份',
      futureExtensionNote: 'tolerant-unknown-metadata',
      ingredients: [
        {
          id: 'legacy-syrup-1',
          name: '自制1:1糖浆',
          category: 'syrup',
          abv: 0,
          brix: 50,
          ta: 0,
          density: 1.23,
          aromaTags: ['caramel'],
          isHomemade: true,
        },
        {
          id: 'legacy-lime',
          name: '鲜榨青柠汁',
          category: 'acid_solution',
          abv: 0,
          brix: 8,
          ta: 6.0,
          density: 1.03,
          aromaTags: ['citral'],
          isHomemade: false,
        },
      ],
      recipes: [
        {
          id: 'r-v1-daiquiri',
          name: 'V1 Daiquiri',
          technique: 'shaken',
          lines: [
            { ingredientId: 'legacy-syrup-1', volumeMl: 15 },
            { ingredientId: 'legacy-lime', volumeMl: 20 },
          ],
        },
      ],
      recipeCategories: [],
      aromaTags: [],
    };

    const result = migrateTransferBundle(JSON.stringify(v1GoldenBundle));
    expect(result.sourceVersion).toBe(1);
    expect(result.targetVersion).toBe(TRANSFER_VERSION);
    expect(result.status).toBe('migrated');
    expect(result.payload.version).toBe(TRANSFER_VERSION);

    // v1 -> v2 回填谱系默认字段
    const rec = result.payload.recipes[0]!;
    expect(rec.familyId).toBe('r-v1-daiquiri');
    expect(rec.parentRecipeId).toBeNull();
    expect(rec.isCanonical).toBe(true);

    // v2 -> v3 升级扁平旧分类为两级专业分类（自制糖浆归 homemade_prep，酸液归 acid_juice）
    const syrup = result.payload.ingredients.find((i) => i.id === 'legacy-syrup-1')!;
    const lime = result.payload.ingredients.find((i) => i.id === 'legacy-lime')!;
    expect(syrup.category).toBe('homemade_prep');
    expect(syrup.subCategory).toBe('house_syrup_cordial');
    expect(lime.category).toBe('acid_juice');
    expect(lime.subCategory).toBeDefined();

    // 保留未知非敏感字段宽容并产出警告（不崩溃、不污染 payload）
    expect(result.warnings.some((w) => w.includes('futureExtensionNote'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('v1 -> v2'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('v2 -> v3'))).toBe(true);
    expect('futureExtensionNote' in (result.payload as unknown as Record<string, unknown>)).toBe(false);
  });

  it('兼容 schemaVersion 别名并在迁移全链路严格剥离敏感凭据字段', () => {
    const rawWithSchemaVersion = {
      format: TRANSFER_FORMAT,
      schemaVersion: 1,
      exportedAt: '2026-01-01T00:00:00Z',
      apiKey: 'demo-leaked-credential-should-strip',
      ingredients: [
        {
          id: 'gin-1',
          name: '伦敦干金',
          category: 'spirit',
          abv: 45,
          brix: 0,
          ta: 0,
          density: 0.94,
          aromaTags: ['limonene'],
          isHomemade: false,
          accessToken: 'demo-nested-token-strip',
        },
      ],
      recipes: [],
      recipeCategories: [],
      aromaTags: [],
    };

    const res = migrateTransferBundle(rawWithSchemaVersion);
    const serialized = JSON.stringify(res.payload);
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('accessToken');
    expect(serialized).not.toContain('demo-leaked-credential-should-strip');
    expect(serialized).not.toContain('demo-nested-token-strip');
    expect(res.warnings.some((w) => w.includes('敏感凭据'))).toBe(true);
  });

  it('支持顺序扩展至未来版本（模拟 v3 -> v4 自定义迁移器）与拒绝更高未知版本', () => {
    const v3ToV4: TransferMigrator = {
      fromVersion: 3,
      toVersion: 4,
      migrate(raw) {
        return {
          raw: { ...raw, version: 4 },
          warnings: ['v3 -> v4：模拟未来结构迁移成功。'],
        };
      },
    };
    const v1Raw = {
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2026-02-01T00:00:00Z',
      ingredients: [makeIngredient('gin-a')],
      recipes: [],
      recipeCategories: [],
      aromaTags: [],
    };

    const res = migrateTransferBundle(v1Raw, {
      targetVersion: 4,
      migrators: [...TRANSFER_MIGRATORS, v3ToV4],
    });
    expect(res.sourceVersion).toBe(1);
    expect(res.targetVersion).toBe(4);
    expect(res.status).toBe('migrated');
    expect(res.warnings.some((w) => w.includes('v3 -> v4'))).toBe(true);

    expect(() =>
      migrateTransferBundle({ ...v1Raw, version: TRANSFER_VERSION + 1 }),
    ).toThrow(TransferFormatError);
  });

  it('重复导入同一个迁移后的 v1 备份包保持完全幂等（不产生重复原料或重复配方）', () => {
    const v1Raw = {
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2026-03-01T00:00:00Z',
      ingredients: [
        {
          id: 'gin-house',
          name: '招牌干金',
          category: 'spirit',
          abv: 44,
          brix: 0,
          ta: 0,
          density: 0.94,
          aromaTags: ['limonene'],
          isHomemade: false,
        },
      ],
      recipes: [
        {
          id: 'r-martini',
          name: '招牌马天尼',
          technique: 'stirred',
          lines: [{ ingredientId: 'gin-house', volumeMl: 60 }],
        },
      ],
      recipeCategories: [],
      aromaTags: [],
    };

    const migrated = migrateTransferBundle(v1Raw).payload;
    const emptyLocal = {
      ingredients: [] as Ingredient[],
      recipes: [] as Recipe[],
      recipeCategories: [],
      aromaTags: [],
    };

    const first = mergeImport(emptyLocal, migrated);
    expect(first.summary.ingredients.added).toBe(1);
    expect(first.summary.recipes.added).toBe(1);

    const second = mergeImport(
      {
        ingredients: first.ingredients,
        recipes: first.recipes,
        recipeCategories: first.recipeCategories,
        aromaTags: first.aromaTags,
      },
      migrated,
    );
    expect(second.summary.ingredients.added).toBe(0);
    expect(second.summary.ingredients.renamed).toBe(0);
    expect(second.summary.ingredients.skipped).toBe(1);
    expect(second.summary.recipes.added).toBe(0);
    expect(second.summary.recipes.renamed).toBe(0);
    expect(second.summary.recipes.skipped).toBe(1);
    expect(second.ingredients).toHaveLength(1);
    expect(second.recipes).toHaveLength(1);
  });
});

describe('T1-3 · 废弃原料 ID 自动重定向与缺失原料安全占位降级（零 NaN 保证）', () => {
  it('resolveIngredientRef 支持单跳/多跳 replacedBy 自动重定向与循环引用防死循环保护', () => {
    const ingNew = makeIngredient('brand_gin_v3', { name: '新版干金', abv: 47 });
    const ingMid = makeIngredient('brand_gin_v2', {
      name: '中版干金',
      abv: 45,
      deprecated: true,
      replacedBy: 'brand_gin_v3',
    });
    const ingOld = makeIngredient('brand_gin_v1', {
      name: '旧版干金',
      abv: 40,
      deprecated: true,
      replacedBy: 'brand_gin_v2',
    });

    const index = buildIndex([ingOld, ingMid, ingNew]);
    const outcome = resolveIngredientRef('brand_gin_v1', index);
    expect(outcome).not.toBeNull();
    expect(outcome!.wasRedirected).toBe(true);
    expect(outcome!.resolvedId).toBe('brand_gin_v3');
    expect(outcome!.ingredient.abv).toBe(47);
    expect(outcome!.warning?.kind).toBe('deprecated_redirect');

    // 循环链防死循环保护（A -> B -> A）
    const cycA = makeIngredient('cyc-a', { deprecated: true, replacedBy: 'cyc-b' });
    const cycB = makeIngredient('cyc-b', { deprecated: true, replacedBy: 'cyc-a' });
    const cycIndex = buildIndex([cycA, cycB]);
    const cycOut = resolveIngredientRef('cyc-a', cycIndex);
    expect(cycOut).not.toBeNull();
    expect(cycOut!.warning?.kind).toBe('cycle_detected');
  });

  it('calculateRecipe 自动透明重定向已废弃原料 ID，并使用替代原料理化参数计算', () => {
    const newLime = makeIngredient('acid-lime-fresh', {
      name: '鲜青柠汁（新）',
      category: 'acid_juice',
      subCategory: 'fresh_citrus',
      abv: 0,
      brix: 8,
      ta: 6.0,
      density: 1.03,
    });
    const oldLime = makeIngredient('acid-lime-legacy', {
      name: '旧青柠汁',
      category: 'acid_juice',
      subCategory: 'fresh_citrus',
      abv: 0,
      brix: 1,
      ta: 1.0,
      density: 1.0,
      deprecated: true,
      replacedBy: 'acid-lime-fresh',
    });
    const rum = makeIngredient('spirit-rum', {
      name: '白朗姆',
      abv: 40,
      brix: 0,
      ta: 0,
      density: 0.945,
    });

    const index = buildIndex([oldLime, newLime, rum]);
    const rec = makeRecipe('r-deprecated', [
      { ingredientId: 'spirit-rum', volumeMl: 60 },
      { ingredientId: 'acid-lime-legacy', volumeMl: 30 },
    ]);

    const res = calculateRecipe(rec, index);
    expect(res.missingIngredientIds).toEqual([]);
    expect(res.resolutionWarnings).toHaveLength(1);
    expect(res.resolutionWarnings[0]?.kind).toBe('deprecated_redirect');
    const redirectedLine = res.liquid.lines.find((l) => l.ingredientId === 'acid-lime-fresh');
    expect(redirectedLine).toBeDefined();
    expect(redirectedLine!.redirectedFromId).toBe('acid-lime-legacy');
    expect(redirectedLine!.ta).toBe(6.0);
    expect(Number.isFinite(res.liquid.abv)).toBe(true);
    expect(Number.isFinite(res.liquid.ta)).toBe(true);
  });

  it('缺失原料 ID 在 placeholder 模式下安全降级且全项理化指标零 NaN（含全缺失极端场景）', () => {
    const rum = makeIngredient('spirit-rum', { abv: 40, brix: 0, ta: 0, density: 0.945 });
    const index = buildIndex([rum]);

    // 场景 1：部分原料缺失
    const partialRecipe = makeRecipe('r-partial-missing', [
      { ingredientId: 'spirit-rum', volumeMl: 50 },
      { ingredientId: 'deleted-seed-cordial', volumeMl: 25 },
    ]);
    const partialRes = calculateRecipe(partialRecipe, index, {
      strictIngredients: false,
      missingPolicy: 'placeholder',
    });
    expect(partialRes.missingIngredientIds).toEqual(['deleted-seed-cordial']);
    expect(partialRes.liquid.rawVolumeMl).toBe(75);
    expect(partialRes.resolutionWarnings).toHaveLength(1);
    expect(partialRes.resolutionWarnings[0]?.kind).toBe('missing_placeholder');

    const placeholderLine = partialRes.liquid.lines.find(
      (l) => l.ingredientId === 'deleted-seed-cordial',
    );
    expect(placeholderLine?.isMissingPlaceholder).toBe(true);
    expect(placeholderLine?.abv).toBe(0);
    expect(placeholderLine?.weightG).toBe(25);

    for (const metric of [
      partialRes.liquid.abv,
      partialRes.liquid.brix,
      partialRes.liquid.ta,
      partialRes.liquid.finalVolumeMl,
      partialRes.liquid.finalWeightG,
      partialRes.liquid.calories,
      partialRes.liquid.standardDrinks,
      partialRes.balance.balanceScore,
    ]) {
      expect(Number.isFinite(metric)).toBe(true);
    }

    // 场景 2：全部原料均缺失（无论 placeholder 还是 omit 模式，严禁 NaN）
    const allMissingRecipe = makeRecipe('r-all-missing', [
      { ingredientId: 'vanished-a', volumeMl: 45 },
      { ingredientId: 'vanished-b', volumeMl: 15 },
    ]);
    for (const missingPolicy of ['placeholder', 'omit'] as const) {
      const r = calculateRecipe(allMissingRecipe, buildIndex([]), {
        strictIngredients: false,
        missingPolicy,
      });
      expect(r.missingIngredientIds).toEqual(['vanished-a', 'vanished-b']);
      expect(Number.isNaN(r.liquid.abv)).toBe(false);
      expect(Number.isNaN(r.liquid.brix)).toBe(false);
      expect(Number.isNaN(r.liquid.ta)).toBe(false);
      expect(Number.isNaN(r.liquid.finalVolumeMl)).toBe(false);
      expect(Number.isNaN(r.liquid.finalWeightG)).toBe(false);
      expect(Number.isNaN(r.liquid.calories)).toBe(false);
      expect(Number.isNaN(r.balance.balanceScore)).toBe(false);
    }

    const directPlaceholder = createMissingIngredientPlaceholder('brand_gone');
    expect(directPlaceholder.density).toBe(1.0);
    expect(directPlaceholder.abv).toBe(0);
  });

  it('mergeImport 自动重定向废弃 ID，并在 missingIngredientFallback=placeholder 时构造安全占位避免丢失配方行', () => {
    const activeSeed = makeIngredient('brand_new_gin', { name: '新金酒', abv: 43 });
    const deprecatedSeed = makeIngredient('brand_old_gin', {
      name: '旧金酒',
      abv: 40,
      deprecated: true,
      replacedBy: 'brand_new_gin',
    });

    const incoming = migrateTransferBundle({
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2026-04-01T00:00:00Z',
      ingredients: [],
      recipes: [
        makeRecipe('r-old-refs', [
          { ingredientId: 'brand_old_gin', volumeMl: 45 },
          { ingredientId: 'completely-gone-syrup', volumeMl: 15 },
        ]),
      ],
      recipeCategories: [],
      aromaTags: [],
    }).payload;

    const merged = mergeImport(
      {
        ingredients: [activeSeed, deprecatedSeed],
        recipes: [],
        recipeCategories: [],
        aromaTags: [],
      },
      incoming,
      { missingIngredientFallback: 'placeholder' },
    );

    const importedRecipe = merged.recipes.find((r) => r.id === 'r-old-refs')!;
    expect(importedRecipe.lines.map((l) => l.ingredientId)).toEqual([
      'brand_new_gin',
      'completely-gone-syrup',
    ]);
    expect(merged.summary.deprecatedRedirects).toEqual([
      { from: 'brand_old_gin', to: 'brand_new_gin', recipeName: '配方-r-old-refs' },
    ]);
    expect(merged.ingredients.some((i) => i.id === 'completely-gone-syrup')).toBe(true);
    expect(merged.summary.warnings.length).toBeGreaterThanOrEqual(2);

    // 用合并后的库直接计算该配方：无崩溃、无 NaN
    const calc = calculateRecipe(importedRecipe, buildIndex(merged.ingredients));
    expect(Number.isFinite(calc.liquid.abv)).toBe(true);
    expect(Number.isFinite(calc.liquid.brix)).toBe(true);
    expect(Number.isFinite(calc.liquid.ta)).toBe(true);
  });
});
