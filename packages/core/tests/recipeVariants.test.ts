import type { Ingredient, Recipe } from '@liquid/types';
import {
  buildForkedRecipe,
  getMultiVersionFamilyIds,
  groupRecipesByFamily,
  normalizeRecipeVariants,
  suggestNextVersionLabel,
} from '../src/variants/recipeVariants';
import {
  buildExportPayload,
  mergeImport,
  parseTransfer,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  TransferFormatError,
} from '../src/transfer/transfer';

const ING_GIN: Ingredient = {
  id: 'ing-gin',
  name: '金酒',
  category: 'spirit',
  abv: 40,
  brix: 0,
  ta: 0,
  density: 0.94,
  aromaTags: ['limonene'],
  isHomemade: false,
};

describe('normalizeRecipeVariants —— 幂等非破坏性版本字段规范化', () => {
  it('为存量 v1 配方回填默认 familyId / variantType / versionLabel / isCanonical，且二次运行幂等', () => {
    const legacy: Recipe[] = [
      {
        id: 'r-classic',
        categoryId: 'cat-classic',
        name: 'Daiquiri',
        technique: 'shaken',
        lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }],
      },
      {
        id: 'r-sig',
        categoryId: 'cat-signature',
        name: 'Peninsula',
        technique: 'shaken',
        lines: [{ ingredientId: 'ing-gin', volumeMl: 45 }],
      },
    ];

    const first = normalizeRecipeVariants(legacy);
    expect(first.changedCount).toBe(2);
    expect(first.recipes[0]).toMatchObject({
      id: 'r-classic',
      familyId: 'r-classic',
      parentRecipeId: null,
      variantType: 'classic',
      versionLabel: '经典版',
      isCanonical: true,
    });
    expect(first.recipes[1]).toMatchObject({
      id: 'r-sig',
      familyId: 'r-sig',
      parentRecipeId: null,
      variantType: 'house',
      versionLabel: '招牌主版',
      isCanonical: true,
    });

    // 幂等校验：再次执行零改动且复用引用
    const second = normalizeRecipeVariants(first.recipes);
    expect(second.changedCount).toBe(0);
    expect(second.recipes[0]).toBe(first.recipes[0]);
    expect(second.recipes[1]).toBe(first.recipes[1]);
  });

  it('绝不覆盖用户已有版本字段，并沿 parentRecipeId 自动继承家族 ID', () => {
    const mixed: Recipe[] = [
      {
        id: 'r-root',
        name: 'Negroni',
        familyId: 'fam-negroni',
        parentRecipeId: null,
        versionLabel: 'IBA 原版',
        variantType: 'classic',
        isCanonical: true,
        technique: 'stirred',
        lines: [],
      },
      {
        id: 'r-child',
        name: 'Negroni',
        parentRecipeId: 'r-root',
        versionLabel: '烟熏版',
        variantType: 'experiment',
        technique: 'stirred',
        lines: [],
      },
    ];

    const res = normalizeRecipeVariants(mixed);
    expect(res.changedCount).toBe(1);
    expect(res.recipes[0]).toBe(mixed[0]);
    expect(res.recipes[1]).toMatchObject({
      familyId: 'fam-negroni',
      parentRecipeId: 'r-root',
      versionLabel: '烟熏版',
      variantType: 'experiment',
      isCanonical: false,
    });
  });
});

describe('groupRecipesByFamily & buildForkedRecipe', () => {
  it('按 familyId 聚合版本，主版本优先排序并识别多版本家族', () => {
    const root: Recipe = {
      id: 'r-1',
      name: 'Manhattan',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }],
    };

    const { forked, updatedParent } = buildForkedRecipe(
      root,
      { versionLabel: 'House v2', variantType: 'house' },
      'r-2',
    );
    expect(updatedParent).not.toBeNull();
    expect(updatedParent!.familyId).toBe('r-1');
    expect(updatedParent!.isCanonical).toBe(true);
    expect(forked.familyId).toBe('r-1');
    expect(forked.parentRecipeId).toBe('r-1');
    expect(forked.versionLabel).toBe('House v2');
    expect(forked.variantType).toBe('house');
    expect(forked.isCanonical).toBe(false);
    // 深拷贝隔离
    expect(forked.lines).not.toBe(root.lines);

    const standalone: Recipe = {
      id: 'r-solo',
      familyId: 'r-solo',
      name: 'Gimlet',
      technique: 'shaken',
      lines: [],
      isCanonical: true,
    };

    const groups = groupRecipesByFamily([forked, standalone, updatedParent!]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.familyId).toBe('r-1');
    expect(groups[0]!.canonical.id).toBe('r-1');
    expect(groups[0]!.variantCount).toBe(2);
    expect(groups[0]!.isMultiVersion).toBe(true);
    expect(groups[1]!.isMultiVersion).toBe(false);

    const multiIds = getMultiVersionFamilyIds([forked, standalone, updatedParent!]);
    expect([...multiIds]).toEqual(['r-1']);

    const nextLabel = suggestNextVersionLabel([updatedParent!, forked], 'house');
    expect(nextLabel).toBe('House v3');
  });
});

describe('JSON 导入导出（liquid-engine.transfer v1 / v2 双向兼容）', () => {
  it('兼容解析旧版 v1 导出文件（不含版本谱系字段）', () => {
    const v1Json = JSON.stringify({
      format: TRANSFER_FORMAT,
      version: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      ingredients: [ING_GIN],
      recipes: [
        {
          id: 'r-legacy',
          name: 'Legacy Martini',
          technique: 'stirred',
          lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }],
        },
      ],
      recipeCategories: [],
    });

    const parsed = parseTransfer(v1Json);
    expect(parsed.version).toBe(1);
    expect(parsed.recipes).toHaveLength(1);
    expect(parsed.recipes[0]!.id).toBe('r-legacy');
  });

  it('新版 v2 导出保留完整版本谱系字段，且导入拒绝非法 variantType', () => {
    const base: Recipe = {
      id: 'r-base',
      familyId: 'fam-martini',
      parentRecipeId: null,
      versionLabel: '经典版',
      variantType: 'classic',
      isCanonical: true,
      name: 'Martini',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }],
    };
    const child: Recipe = {
      id: 'r-child',
      familyId: 'fam-martini',
      parentRecipeId: 'r-base',
      versionLabel: 'Dirty House',
      variantType: 'house',
      isCanonical: false,
      name: 'Martini',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 55 }],
    };

    const exported = buildExportPayload({
      ingredients: [ING_GIN],
      recipes: [base, child],
      recipeCategories: [],
      aromaTags: [],
    });
    expect(exported.version).toBe(TRANSFER_VERSION);
    expect(TRANSFER_VERSION).toBe(2);

    const parsed = parseTransfer(JSON.stringify(exported));
    expect(parsed.recipes[1]).toMatchObject({
      familyId: 'fam-martini',
      parentRecipeId: 'r-base',
      versionLabel: 'Dirty House',
      variantType: 'house',
      isCanonical: false,
    });

    const invalidPayload = {
      ...exported,
      recipes: [{ ...child, variantType: 'unknown_type' }],
    };
    expect(() => parseTransfer(JSON.stringify(invalidPayload))).toThrow(TransferFormatError);
  });

  it('keep_both 冲突重映射时自动重建 parentRecipeId 与 familyId，保持导入家族内聚', () => {
    const localRecipe: Recipe = {
      id: 'r-base',
      familyId: 'r-base',
      parentRecipeId: null,
      versionLabel: '本地版',
      variantType: 'house',
      isCanonical: true,
      name: 'Martini',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 70 }],
    };

    const incomingBase: Recipe = {
      id: 'r-base',
      familyId: 'r-base',
      parentRecipeId: null,
      versionLabel: '对方原版',
      variantType: 'classic',
      isCanonical: true,
      name: 'Martini',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }],
    };
    const incomingChild: Recipe = {
      id: 'r-child',
      familyId: 'r-base',
      parentRecipeId: 'r-base',
      versionLabel: '对方实验版',
      variantType: 'experiment',
      isCanonical: false,
      name: 'Martini',
      technique: 'stirred',
      lines: [{ ingredientId: 'ing-gin', volumeMl: 50 }],
    };

    const result = mergeImport(
      { ingredients: [ING_GIN], recipes: [localRecipe], recipeCategories: [], aromaTags: [] },
      {
        format: TRANSFER_FORMAT,
        version: 2,
        exportedAt: '2026-12-01T00:00:00.000Z',
        ingredients: [ING_GIN],
        recipes: [incomingBase, incomingChild],
        recipeCategories: [],
      },
    );

    // 本地原版完好无损
    expect(result.recipes.find((r) => r.id === 'r-base')).toEqual(localRecipe);

    // 导入父版获得新 id，导入子版的 parentRecipeId 与 familyId 同步指向该新 id
    const importedBase = result.recipes.find((r) => r.versionLabel === '对方原版')!;
    const importedChild = result.recipes.find((r) => r.versionLabel === '对方实验版')!;
    expect(importedBase.id).not.toBe('r-base');
    expect(importedBase.familyId).toBe(importedBase.id);
    expect(importedChild.parentRecipeId).toBe(importedBase.id);
    expect(importedChild.familyId).toBe(importedBase.id);
  });
});
