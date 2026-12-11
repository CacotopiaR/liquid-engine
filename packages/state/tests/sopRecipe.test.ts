/**
 * 自制原料 SOP 的数据往返测试。
 *
 * 这一组盯的是新加的三个字段（prepComponents / steps / yieldMl + shelfLifeDays）
 * 能不能真的存下来、读回来。它们不在 `lines` 里，走的是另一条路径 ——
 * 只要有一层忘了透传，用户改完 SOP 存进去就是空的，而且界面上不会报错。
 */

import type { Recipe } from '@liquid/types';
import { SEED_INGREDIENTS, SEED_RECIPES } from '@liquid/core';
import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';
import { useLiquidStore } from '../src/store/liquidStore';

function resetStore(): void {
  useLiquidStore.setState({
    ingredients: [],
    recipes: [],
    history: [],
    ready: false,
    syncState: 'local_only',
    pendingWrites: 0,
    lastError: null,
    selectedRecipeId: null,
    draft: null,
  });
}

async function booted(): Promise<KeyValueDatabase> {
  const db = new KeyValueDatabase(new MemoryStore());
  await useLiquidStore.getState().bootstrap(db);
  return db;
}

const SOP: Recipe = {
  id: 'recipe-sop-test-ginger',
  name: 'SOP：测试姜糖浆',
  technique: 'built',
  customDilution: 0,
  isHomemadeComponent: true,
  lines: [],
  prepComponents: [
    { ingredientId: 'prep-sugar-white', massG: 400, note: '细砂糖' },
    { ingredientId: 'prep-water', volumeMl: 300 },
  ],
  steps: ['姜 50 g 切片', '水 300 ml 加热到 90 ℃', '浸 20 min 后加糖', '冷却过滤装瓶'],
  yieldMl: 700,
  shelfLifeDays: 14,
  servings: 1,
};

describe('自制原料 SOP 持久化', () => {
  beforeEach(resetStore);

  it('种子里的糖浆 SOP 已带成分与工序', async () => {
    await booted();
    const sop = useLiquidStore.getState().recipes.find((r) => r.id === 'recipe-sop-simple-syrup');
    expect(sop).toBeDefined();
    expect(sop!.isHomemadeComponent).toBe(true);
    expect(sop!.prepComponents?.length).toBeGreaterThan(0);
    expect(sop!.steps?.length).toBeGreaterThan(0);
    // 固体按克、液体按毫升，两种都要有
    expect(sop!.prepComponents?.some((c) => c.massG !== undefined)).toBe(true);
    expect(sop!.prepComponents?.some((c) => c.volumeMl !== undefined)).toBe(true);
  });

  it('成分引用的原料都真实存在', async () => {
    await booted();
    const ids = new Set(useLiquidStore.getState().ingredients.map((i) => i.id));
    for (const recipe of useLiquidStore.getState().recipes) {
      for (const c of recipe.prepComponents ?? []) {
        expect(ids.has(c.ingredientId)).toBe(true);
      }
    }
  });

  it('新建 SOP 后能原样读回（内存 + 落盘）', async () => {
    const db = await booted();
    await useLiquidStore.getState().saveRecipe(SOP);

    const inMemory = useLiquidStore.getState().recipes.find((r) => r.id === SOP.id)!;
    expect(inMemory.prepComponents).toHaveLength(2);
    expect(inMemory.steps).toHaveLength(4);
    expect(inMemory.yieldMl).toBe(700);
    expect(inMemory.shelfLifeDays).toBe(14);

    const persisted = await db.recipes.findById(SOP.id);
    expect(persisted!.prepComponents).toHaveLength(2);
    expect(persisted!.prepComponents![0]!.massG).toBe(400);
    expect(persisted!.prepComponents![0]!.note).toBe('细砂糖');
    expect(persisted!.prepComponents![1]!.volumeMl).toBe(300);
    expect(persisted!.steps![2]).toBe('浸 20 min 后加糖');
    expect(persisted!.yieldMl).toBe(700);
  });

  it('改成分后再存，改动要落地（不是只改内存）', async () => {
    const db = await booted();
    await useLiquidStore.getState().saveRecipe(SOP);

    const edited = {
      ...SOP,
      prepComponents: [
        { ingredientId: 'prep-sugar-white', massG: 600 },
        { ingredientId: 'prep-water', volumeMl: 450 },
      ],
      steps: ['只剩一步'],
    };
    await useLiquidStore.getState().saveRecipe(edited);

    const persisted = await db.recipes.findById(SOP.id);
    expect(persisted!.prepComponents![0]!.massG).toBe(600);
    expect(persisted!.steps).toHaveLength(1);
  });

  it('自制 SOP 不会被当成一杯酒算出 ABV', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-sop-simple-syrup');
    const draft = useLiquidStore.getState().draft;
    expect(draft).not.toBeNull();
    expect(draft!.isHomemadeComponent).toBe(true);
    // 成品酒才有 lines；SOP 的 lines 必须为空，否则 calculateRecipe 会把它当酒算
    expect(draft!.lines).toHaveLength(0);
  });

  it('原料库有糖和水这两条基础投料', async () => {
    await booted();
    const byId = new Map(useLiquidStore.getState().ingredients.map((i) => [i.id, i]));
    expect(byId.has('prep-water')).toBe(true);
    expect(byId.has('prep-sugar-white')).toBe(true);
    expect(byId.get('prep-water')!.abv).toBe(0);
    expect(byId.get('prep-sugar-white')!.brix).toBeGreaterThan(0);
  });
});

describe('自制原料与 SOP 的引用完整性', () => {
  /**
   * 补一个真实的漏：种子里 `syrup-simple-1-1.recipeId` 曾写成
   * `sop-simple-syrup`，而 SOP 的真实 id 是 `recipe-sop-simple-syrup`。
   * 引用断了**不会有任何报错** —— 只是用户在原料库点「编辑 SOP」时打不开。
   * 这类静默断链只能靠测试挡。
   */
  it('每个 recipeId 都指向一条真实存在的配方', () => {
    const ids = new Set<string>(SEED_RECIPES.map((r) => r.id));
    for (const ing of SEED_INGREDIENTS) {
      if (ing.recipeId === undefined) continue;
      expect(ids.has(ing.recipeId)).toBe(true);
    }
  });

  it('挂着 recipeId 的原料，那条配方确实是自制 SOP', () => {
    for (const ing of SEED_INGREDIENTS) {
      if (ing.recipeId === undefined) continue;
      const recipe = SEED_RECIPES.find((r) => r.id === ing.recipeId);
      expect(recipe).toBeDefined();
      expect(recipe!.isHomemadeComponent).toBe(true);
    }
  });

  it('每条自制 SOP 至少被一条原料引用（否则是孤儿）', () => {
    const referenced = new Set(
      SEED_INGREDIENTS.map((i) => i.recipeId).filter((id): id is string => id !== undefined),
    );
    for (const recipe of SEED_RECIPES) {
      if (recipe.isHomemadeComponent !== true) continue;
      expect(referenced.has(recipe.id)).toBe(true);
    }
  });
});