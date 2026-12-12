import type { Recipe } from '@liquid/types';
import {
  KeyValueDatabase,
  MemoryStore,
  SCHEMA_VERSION,
  type KeyValueStore,
} from '../src/persistence/database';
import { readStoredSchemaVersion } from '../src/persistence/migrations';
import {
  selectMultiVersionFamilyIds,
  selectRecipeFamilies,
  useLiquidStore,
} from '../src/store/liquidStore';
import { filterRecipes, recipeDal } from '../src/dal/recipeDal';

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

describe('数据库 Schema v1 → v2 幂等非破坏性迁移', () => {
  it('将存量 v1 配方安全回填默认家族与主版本标记，递增版本号至 2，且重复迁移零写入', async () => {
    const store = new MemoryStore();
    const legacyRecipes: Recipe[] = [
      {
        id: 'legacy-daiquiri',
        categoryId: 'cat-classic',
        name: 'Daiquiri',
        technique: 'shaken',
        lines: [{ ingredientId: 'spirit-white-rum', volumeMl: 60 }],
      },
      {
        id: 'legacy-house',
        categoryId: 'cat-signature',
        name: 'House Special',
        familyId: 'custom-family-id',
        versionLabel: '主理人初版',
        variantType: 'house',
        isCanonical: true,
        technique: 'stirred',
        lines: [{ ingredientId: 'spirit-gin-london-dry', volumeMl: 50 }],
      },
    ];

    await store.setItem('liquid.seeded.v1', '1');
    await store.setItem('liquid.schema.v1', '1');
    await store.setItem('liquid.recipes.v1', JSON.stringify(legacyRecipes));

    const db = new KeyValueDatabase(store);
    await db.seed();

    expect(SCHEMA_VERSION).toBe(3);
    expect(await readStoredSchemaVersion(store)).toBe(3);

    const migrated = await db.recipes.all();
    const d = migrated.find((r) => r.id === 'legacy-daiquiri')!;
    expect(d).toMatchObject({
      familyId: 'legacy-daiquiri',
      parentRecipeId: null,
      variantType: 'classic',
      versionLabel: '经典版',
      isCanonical: true,
    });

    // 用户原有自定义字段未被破坏
    const h = migrated.find((r) => r.id === 'legacy-house')!;
    expect(h.familyId).toBe('custom-family-id');
    expect(h.versionLabel).toBe('主理人初版');
    expect(h.variantType).toBe('house');
    expect(h.isCanonical).toBe(true);

    // 幂等性验证：二次调用 migrate() 零改动、零写入
    const secondReport = await db.migrate();
    expect(secondReport.fromVersion).toBe(3);
    expect(secondReport.toVersion).toBe(3);
    expect(secondReport.migratedCount).toBe(0);
    expect(secondReport.migratedIngredientCount).toBe(0);
    expect(secondReport.performedWrite).toBe(false);
  });

  it('无 setMany 能力的降级存储也能安全完成幂等迁移', async () => {
    const map = new Map<string, string>();
    const nonAtomicStore: KeyValueStore = {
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

    const legacy: Recipe[] = [
      {
        id: 'r-old',
        name: 'Old Fashioned',
        technique: 'stirred',
        lines: [],
      },
    ];
    map.set('liquid.seeded.v1', '1');
    map.set('liquid.recipes.v1', JSON.stringify(legacy));

    const db = new KeyValueDatabase(nonAtomicStore);
    const report = await db.migrate();
    expect(report.migratedCount).toBe(1);
    expect(report.toVersion).toBe(3);
    expect(report.performedWrite).toBe(true);

    const after = await db.recipes.all();
    expect(after[0]!.familyId).toBe('r-old');
    expect(after[0]!.isCanonical).toBe(true);

    const repeat = await db.migrate();
    expect(repeat.performedWrite).toBe(false);
  });
});

describe('Store & DAL 多版本 Fork、主版本切换、删除保护与筛选', () => {
  beforeEach(resetStore);

  it('forkRecipe 创建同家族子版本、选中草稿、支持 multi_version 筛选与主版本切换', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await useLiquidStore.getState().bootstrap(db);

    const parent = useLiquidStore.getState().recipes.find((r) => r.id === 'recipe-daiquiri')!;
    expect(parent.familyId).toBe('recipe-daiquiri');
    expect(parent.isCanonical).toBe(true);

    const forked = await recipeDal.fork(parent.id, {
      versionLabel: 'House v2',
      variantType: 'house',
    });
    expect(forked).not.toBeNull();
    expect(forked!.familyId).toBe(parent.familyId);
    expect(forked!.parentRecipeId).toBe(parent.id);
    expect(forked!.versionLabel).toBe('House v2');
    expect(forked!.variantType).toBe('house');
    expect(forked!.isCanonical).toBe(false);

    // 自动进入草稿并选中，可直接跳转编辑
    expect(useLiquidStore.getState().selectedRecipeId).toBe(forked!.id);
    expect(useLiquidStore.getState().draft?.id).toBe(forked!.id);

    // 持久化校验
    const persisted = await db.recipes.findById(forked!.id);
    expect(persisted?.parentRecipeId).toBe(parent.id);

    // multi_version 一级筛选只返回多版本家族成员
    const multiOnly = recipeDal.list({ kind: 'multi_version' });
    expect(multiOnly.map((r) => r.id).sort()).toEqual([parent.id, forked!.id].sort());

    // WeakMap selector 引用稳定性校验（防止 Zustand v5 无限重渲染）
    const state = useLiquidStore.getState();
    expect(selectRecipeFamilies(state)).toBe(selectRecipeFamilies(state));
    expect(selectMultiVersionFamilyIds(state)).toBe(selectMultiVersionFamilyIds(state));

    // 设为主版本
    await recipeDal.setCanonical(forked!.id);
    const updatedFork = useLiquidStore.getState().recipes.find((r) => r.id === forked!.id)!;
    const updatedParent = useLiquidStore.getState().recipes.find((r) => r.id === parent.id)!;
    expect(updatedFork.isCanonical).toBe(true);
    expect(updatedParent.isCanonical).toBe(false);

    // 删除当前主版本后，剩余同家族版本自动接任主版本且不留悬空 parentRecipeId
    await recipeDal.remove(forked!.id);
    const remainingParent = useLiquidStore.getState().recipes.find((r) => r.id === parent.id)!;
    expect(remainingParent.isCanonical).toBe(true);
    expect(filterRecipes(useLiquidStore.getState().recipes, new Map(), { kind: 'multi_version' })).toHaveLength(0);
  });

  it('删除父版本时自动重挂子版本的 parentRecipeId', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await useLiquidStore.getState().bootstrap(db);

    const v2 = await recipeDal.fork('recipe-daiquiri', {
      versionLabel: 'V2',
      variantType: 'house',
    });
    const v3 = await recipeDal.fork(v2!.id, {
      versionLabel: 'V3',
      variantType: 'experiment',
    });
    expect(v3!.parentRecipeId).toBe(v2!.id);

    await recipeDal.remove(v2!.id);
    const v3After = useLiquidStore.getState().recipes.find((r) => r.id === v3!.id)!;
    expect(v3After.parentRecipeId).toBe('recipe-daiquiri');
  });
});
