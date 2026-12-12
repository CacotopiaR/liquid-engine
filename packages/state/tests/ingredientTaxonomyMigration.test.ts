import type { Ingredient, Recipe } from '@liquid/types';
import {
  KeyValueDatabase,
  MemoryStore,
  SCHEMA_VERSION,
  type KeyValueStore,
} from '../src/persistence/database';
import { readStoredSchemaVersion } from '../src/persistence/migrations';
import {
  selectIngredientRecipeBacklinks,
  useLiquidStore,
} from '../src/store/liquidStore';

function resetStore(): void {
  useLiquidStore.setState({
    ingredients: [],
    recipes: [],
    recipeCategories: [],
    history: [],
    aromaTags: [],
    shelfIds: [],
    ready: false,
    syncState: 'local_only',
    pendingWrites: 0,
    lastError: null,
    selectedRecipeId: null,
    draft: null,
  });
}

describe('数据库 Schema v2 → v3 原料两级分类幂等非破坏性迁移', () => {
  it('原子迁移旧版扁平分类原料至两级专业分类，保留所有自定义参数，且二次执行零写入', async () => {
    const store = new MemoryStore();
    const legacyIngredients: Ingredient[] = [
      {
        id: 'legacy-gin',
        name: '店藏干金酒',
        nameEn: 'House Dry Gin',
        category: 'spirit',
        abv: 43.5,
        brix: 0,
        ta: 0,
        density: 0.938,
        aromaTags: ['limonene'],
        isHomemade: false,
        notes: '自定义手写笔记不能丢失',
      },
      {
        id: 'legacy-syrup',
        name: '自制百里香糖浆',
        nameEn: 'House Thyme Syrup',
        category: 'syrup',
        abv: 0,
        brix: 54,
        ta: 0.1,
        density: 1.22,
        aromaTags: ['thymol'],
        isHomemade: true,
        recipeId: 'sop-thyme',
        shelfLifeDays: 14,
      },
      {
        id: 'legacy-agar',
        name: '琼脂粉',
        nameEn: 'Agar-Agar Powder',
        category: 'dairy',
        abv: 0,
        brix: 0,
        ta: 0,
        density: 1.0,
        aromaTags: [],
        isHomemade: false,
        isUnclarifiedDairy: false,
      },
      {
        id: 'already-v3',
        name: '用户明确归类的调味液',
        category: 'bitters_extract',
        subCategory: 'saline_seasoning',
        abv: 0,
        brix: 0,
        ta: 0,
        density: 1.15,
        aromaTags: ['saline'],
        isHomemade: true,
      },
    ];

    await store.setItem('liquid.seeded.v1', '1');
    await store.setItem('liquid.schema.v1', '2');
    await store.setItem('liquid.ingredients.v1', JSON.stringify(legacyIngredients));
    await store.setItem('liquid.recipes.v1', JSON.stringify([]));
    await store.setItem('liquid.seeded-ingredient-ids.v1', JSON.stringify([]));

    const db = new KeyValueDatabase(store);
    const report = await db.migrate();

    expect(SCHEMA_VERSION).toBe(3);
    expect(report.fromVersion).toBe(2);
    expect(report.toVersion).toBe(3);
    expect(report.migratedIngredientCount).toBe(3);
    expect(report.performedWrite).toBe(true);
    expect(await readStoredSchemaVersion(store)).toBe(3);

    const migrated = await db.ingredients.all();
    expect(migrated.find((i) => i.id === 'legacy-gin')).toMatchObject({
      category: 'spirit',
      subCategory: 'gin',
      abv: 43.5,
      notes: '自定义手写笔记不能丢失',
    });
    expect(migrated.find((i) => i.id === 'legacy-syrup')).toMatchObject({
      category: 'homemade_prep',
      subCategory: 'house_syrup_cordial',
      recipeId: 'sop-thyme',
      shelfLifeDays: 14,
    });
    expect(migrated.find((i) => i.id === 'legacy-agar')).toMatchObject({
      category: 'garnish_dry',
      subCategory: 'hydrocolloid_additive',
      isUnclarifiedDairy: false,
    });
    // 已是规范两级分类的条目不被覆盖
    expect(migrated.find((i) => i.id === 'already-v3')).toMatchObject({
      category: 'bitters_extract',
      subCategory: 'saline_seasoning',
    });

    // 幂等性校验：二次执行零修改、零写入
    const second = await db.migrate();
    expect(second.fromVersion).toBe(3);
    expect(second.toVersion).toBe(3);
    expect(second.migratedCount).toBe(0);
    expect(second.migratedIngredientCount).toBe(0);
    expect(second.performedWrite).toBe(false);
  });

  it('降级非原子存储（无 setMany）也能安全幂等完成 v2 → v3 迁移', async () => {
    const map = new Map<string, string>();
    const nonAtomic: KeyValueStore = {
      async getItem(k) {
        return map.get(k) ?? null;
      },
      async setItem(k, v) {
        map.set(k, v);
      },
      async removeItem(k) {
        map.delete(k);
      },
    };

    const legacy: Ingredient[] = [
      {
        id: 'old-tonic',
        name: '汤力水',
        nameEn: 'Tonic Water',
        category: 'modifier',
        abv: 0,
        brix: 9,
        ta: 0,
        density: 1.04,
        aromaTags: [],
        isHomemade: false,
      },
    ];
    map.set('liquid.seeded.v1', '1');
    map.set('liquid.schema.v1', '2');
    map.set('liquid.ingredients.v1', JSON.stringify(legacy));
    map.set('liquid.recipes.v1', JSON.stringify([]));

    const db = new KeyValueDatabase(nonAtomic);
    const report = await db.migrate();
    expect(report.migratedIngredientCount).toBe(1);
    expect(report.toVersion).toBe(3);

    const after = await db.ingredients.all();
    expect(after[0]).toMatchObject({
      category: 'mixer_dairy',
      subCategory: 'carbonated_mixer',
    });

    const repeat = await db.migrate();
    expect(repeat.performedWrite).toBe(false);
  });
});

describe('selectIngredientRecipeBacklinks —— 关联配方反查与引用稳定性', () => {
  beforeEach(resetStore);

  it('反查成品配方 lines 与自制 SOP prepComponents，且 WeakMap 缓存引用稳定', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await useLiquidStore.getState().bootstrap(db);

    const state = useLiquidStore.getState();
    const map1 = selectIngredientRecipeBacklinks(state);
    const map2 = selectIngredientRecipeBacklinks(state);
    expect(map1).toBe(map2);

    // 种子白朗姆被 Daiquiri 引用
    const rumUsages = map1.get('spirit-white-rum') ?? [];
    expect(rumUsages.some((u) => u.recipe.id === 'recipe-daiquiri' && u.volumeMl === 60)).toBe(true);

    // 细砂糖被简单糖浆 SOP 的 prepComponents 引用
    const sugarUsages = map1.get('prep-sugar-white') ?? [];
    expect(
      sugarUsages.some(
        (u) =>
          u.recipe.id === 'recipe-sop-simple-syrup' &&
          u.role === 'prep_component' &&
          u.massG === 500,
      ),
    ).toBe(true);

    // 新增配方后索引自动刷新
    const customRecipe: Recipe = {
      id: 'recipe-test-backlink',
      name: 'Gin & Tonic Test',
      technique: 'built',
      lines: [
        { ingredientId: 'spirit-gin-london-dry', volumeMl: 45 },
        { ingredientId: 'modifier-tonic-water', volumeMl: 120 },
      ],
    };
    await useLiquidStore.getState().saveRecipe(customRecipe);

    const updatedMap = selectIngredientRecipeBacklinks(useLiquidStore.getState());
    expect(updatedMap).not.toBe(map1);
    const tonicUsages = updatedMap.get('modifier-tonic-water') ?? [];
    expect(tonicUsages.some((u) => u.recipe.id === 'recipe-test-backlink' && u.volumeMl === 120)).toBe(true);
  });
});
