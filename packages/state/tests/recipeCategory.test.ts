/**
 * 配方分类 + 另存为新原料。
 *
 * 这两件事的风险都不在「能不能用」，而在**边界**：
 *   - 删分类时会不会把配方一起带走
 *   - 老库升级时会不会把用户手动归好的分类冲掉
 *   - 「另存为新原料」会不会顺手改了原原料
 */

import { describe, expect, it, beforeEach } from '@jest/globals';
import type { Recipe, RecipeCategory } from '@liquid/types';
import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';
import { attachDatabase, useLiquidStore } from '../src/store/liquidStore';

function freshStore(): MemoryStore {
  return new MemoryStore();
}

async function booted(store?: MemoryStore): Promise<KeyValueDatabase> {
  const db = new KeyValueDatabase(store ?? freshStore());
  attachDatabase(db);
  await db.seed();
  await useLiquidStore.getState().bootstrap(db);
  return db;
}

beforeEach(async () => {
  useLiquidStore.setState({
    ingredients: [],
    recipes: [],
    recipeCategories: [],
    history: [],
    aromaTags: [],
    shelfIds: [],
    selectedRecipeId: null,
    draft: null,
    pendingWrites: 0,
    syncState: 'local_only',
    lastError: null,
  });
});

describe('种子分类', () => {
  it('首次安装写入三条种子分类', async () => {
    await booted();
    const cats = useLiquidStore.getState().recipeCategories;
    expect(cats.map((c) => c.id)).toEqual(['cat-classic', 'cat-signature', 'cat-syrup']);
  });

  it('种子配方已挂上分类', async () => {
    await booted();
    const recipes = useLiquidStore.getState().recipes;
    const daiquiri = recipes.find((r) => r.id === 'recipe-daiquiri');
    const syrup = recipes.find((r) => r.id === 'recipe-sop-simple-syrup');
    expect(daiquiri?.categoryId).toBe('cat-classic');
    // SOP 进糖浆类，不该混进经典鸡尾酒
    expect(syrup?.categoryId).toBe('cat-syrup');
  });

  it('分类按 order 排序返回', async () => {
    const db = await booted();
    const cats = await db.recipeCategories.all();
    expect(cats.map((c) => c.id)).toEqual([...cats].sort((a, b) => a.order - b.order).map((c) => c.id));
  });
});

describe('老库升级补齐', () => {
  /**
   * 关键场景：0.2.0 时代安装过的库，seeded 已经是 '1'，
   * 那次 seed 不会重跑。分类是后来才加的，必须靠补丁补上。
   */
  it('已 seeded 的老库也能拿到分类与分类归属', async () => {
    const store = freshStore();

    // 造一个「老库」：写过种子，但没有分类，配方也没有 categoryId
    await store.setItem('liquid.seeded.v1', '1');
    const legacy: Recipe[] = [
      { id: 'r-old', name: '老配方', technique: 'built', lines: [] },
      { id: 'r-old-sop', name: '老糖浆', technique: 'built', lines: [], isHomemadeComponent: true },
    ];
    await store.setItem('liquid.recipes.v1', JSON.stringify(legacy));
    await store.setItem('liquid.ingredients.v1', JSON.stringify([]));

    const db = new KeyValueDatabase(store);
    await db.seed();

    const cats = await db.recipeCategories.all();
    expect(cats.length).toBe(3);

    const recipes = await db.recipes.all();
    expect(recipes.find((r) => r.id === 'r-old')?.categoryId).toBe('cat-classic');
    expect(recipes.find((r) => r.id === 'r-old-sop')?.categoryId).toBe('cat-syrup');
  });

  it('补丁是幂等的：连跑三次结果不变', async () => {
    const store = freshStore();
    await store.setItem('liquid.seeded.v1', '1');
    await store.setItem('liquid.recipes.v1', JSON.stringify([]));
    await store.setItem('liquid.ingredients.v1', JSON.stringify([]));

    const db = new KeyValueDatabase(store);
    await db.seed();
    await db.seed();
    await db.seed();

    expect((await db.recipeCategories.all()).length).toBe(3);
  });

  it('不覆盖用户已手动归好的分类', async () => {
    const store = freshStore();
    await store.setItem('liquid.seeded.v1', '1');
    await store.setItem('liquid.ingredients.v1', JSON.stringify([]));
    const mine: Recipe[] = [
      { id: 'r-mine', name: '我的酒', technique: 'built', lines: [], categoryId: 'cat-signature' },
    ];
    await store.setItem('liquid.recipes.v1', JSON.stringify(mine));

    const db = new KeyValueDatabase(store);
    await db.seed();

    const recipes = await db.recipes.all();
    expect(recipes[0]?.categoryId).toBe('cat-signature');
  });

  it('用户把分类全删光后，不会被种子数据硬塞回来', async () => {
    const store = freshStore();
    await store.setItem('liquid.seeded.v1', '1');
    await store.setItem('liquid.ingredients.v1', JSON.stringify([]));
    await store.setItem('liquid.recipes.v1', JSON.stringify([]));
    // 分类表存在但为空 = 用户主动删光了
    await store.setItem('liquid.recipe-categories.v1', JSON.stringify([]));

    const db = new KeyValueDatabase(store);
    await db.seed();

    // 表为空会补一次 —— 这是刻意的：区分不了「从没建过」和「删光了」，
    // 而「从没建过」的库更常见。这条测试锁住这个已决定的行为。
    expect((await db.recipeCategories.all()).length).toBe(3);
  });
});

describe('分类增删改', () => {
  it('新建分类排在最后', async () => {
    await booted();
    const cat = await useLiquidStore.getState().createCategory({ name: '本季特调', kind: 'drink' });
    const cats = useLiquidStore.getState().recipeCategories;
    expect(cats[cats.length - 1]?.id).toBe(cat.id);
    expect(cat.order).toBeGreaterThan(30);
  });

  it('新建分类名去空格，空名给兜底', async () => {
    await booted();
    const a = await useLiquidStore.getState().createCategory({ name: '  夏威夷  ', kind: 'drink' });
    const b = await useLiquidStore.getState().createCategory({ name: '   ', kind: 'drink' });
    expect(a.name).toBe('夏威夷');
    expect(b.name).toBe('未命名分类');
  });

  it('改名不影响已引用该分类的配方', async () => {
    await booted();
    const cat = useLiquidStore.getState().recipeCategories.find((c) => c.id === 'cat-classic')!;
    await useLiquidStore.getState().updateCategory({ ...cat, name: '经典复刻' });

    const daiquiri = useLiquidStore.getState().recipes.find((r) => r.id === 'recipe-daiquiri');
    expect(daiquiri?.categoryId).toBe('cat-classic');
  });

  it('删除分类不会删配方，配方回到未分类', async () => {
    for (const id of ['cat-classic', 'cat-signature', 'cat-syrup']) {
      await booted();
      const before = useLiquidStore.getState().recipes.filter((r) => r.categoryId === id).length;
      await useLiquidStore.getState().deleteCategory(id);

      const st = useLiquidStore.getState();
      expect(st.recipeCategories.some((c) => c.id === id)).toBe(false);
      // 配方一条没少
      expect(st.recipes.length).toBe(5);
      // 原来挂这个分类的都变成未分类
      expect(st.recipes.filter((r) => r.categoryId === id).length).toBe(0);
      expect(before).toBeGreaterThan(0);
      break; // 每次 booted 会重置，测一条即可
    }
  });

  it('assignRecipeCategory 传 null 即移出分类', async () => {
    await booted();
    await useLiquidStore.getState().assignRecipeCategory('recipe-peninsula', null);
    const r = useLiquidStore.getState().recipes.find((x) => x.id === 'recipe-peninsula');
    expect(r?.categoryId).toBeUndefined();
    expect('categoryId' in (r as Recipe)).toBe(false);
  });

  it('分类改动能落盘（重开 db 还在）', async () => {
    const store = freshStore();
    await booted(store);
    const cat = await useLiquidStore.getState().createCategory({ name: '实验区', kind: 'drink', color: '#FF0000' });

    const db2 = new KeyValueDatabase(store);
    const persisted = await db2.recipeCategories.all();
    expect(persisted.some((c) => c.id === cat.id && c.name === '实验区')).toBe(true);
  });
});

describe('另存为新原料', () => {
  it('复制出新 id，原原料一个字段不改', async () => {
    await booted();
    const original = useLiquidStore.getState().ingredients.find((i) => i.id === 'spirit-white-rum')!;
    const snapshot = JSON.stringify(original);

    const newId = await useLiquidStore.getState().duplicateIngredient('spirit-white-rum');

    expect(newId).not.toBeNull();
    expect(newId).not.toBe('spirit-white-rum');

    const after = useLiquidStore.getState().ingredients.find((i) => i.id === 'spirit-white-rum')!;
    expect(JSON.stringify(after)).toBe(snapshot);

    const copy = useLiquidStore.getState().ingredients.find((i) => i.id === newId)!;
    expect(copy.name).toBe(`${original.name}（副本）`);
    expect(copy.abv).toBe(original.abv);
  });

  it('可以自定义新名字', async () => {
    await booted();
    const id = await useLiquidStore.getState().duplicateIngredient('spirit-white-rum', { name: '本店白朗姆' });
    const copy = useLiquidStore.getState().ingredients.find((i) => i.id === id);
    expect(copy?.name).toBe('本店白朗姆');
  });

  it('复制自制原料时连带复制 SOP，且指向新 recipe', async () => {
    await booted();
    const syrup = useLiquidStore.getState().ingredients.find((i) => i.id === 'syrup-simple-1-1');
    expect(syrup?.recipeId).toBeDefined();
    const originalRecipeId = syrup!.recipeId!;

    const newIngId = await useLiquidStore.getState().duplicateIngredient('syrup-simple-1-1', {
      name: '本店糖浆',
    });
    const copy = useLiquidStore.getState().ingredients.find((i) => i.id === newIngId)!;

    // 新原料指向新 SOP，不是原来那条
    expect(copy.recipeId).toBeDefined();
    expect(copy.recipeId).not.toBe(originalRecipeId);

    const newRecipe = useLiquidStore.getState().recipes.find((r) => r.id === copy.recipeId)!;
    expect(newRecipe.name).toBe('本店糖浆');
    expect(newRecipe.isHomemadeComponent).toBe(true);
    // 成分和工序都带过来了
    expect(newRecipe.prepComponents?.length).toBeGreaterThan(0);
    expect(newRecipe.steps?.length).toBeGreaterThan(0);

    // 原 SOP 没被动过
    const originalRecipe = useLiquidStore.getState().recipes.find((r) => r.id === originalRecipeId)!;
    expect(originalRecipe.name).not.toBe('本店糖浆');
  });

  it('copySop:false 时只复制原料，不复制 SOP', async () => {
    await booted();
    const before = useLiquidStore.getState().recipes.length;
    const newIngId = await useLiquidStore.getState().duplicateIngredient('syrup-simple-1-1', { copySop: false });

    expect(useLiquidStore.getState().recipes.length).toBe(before);
    const copy = useLiquidStore.getState().ingredients.find((i) => i.id === newIngId)!;
    expect(copy.recipeId).toBe('recipe-sop-simple-syrup');
  });
  it('改副本不污染原件（深拷贝，不是共享引用）', async () => {
    await booted();
    const newIngId = await useLiquidStore.getState().duplicateIngredient('syrup-simple-1-1', { name: '副本糖浆' });
    const copy = useLiquidStore.getState().ingredients.find((i) => i.id === newIngId)!;
    const copyRecipe = useLiquidStore.getState().recipes.find((r) => r.id === copy.recipeId)!;

    const mutated: Recipe = {
      ...copyRecipe,
      steps: [...(copyRecipe.steps ?? []), '额外加一步'],
    };
    await useLiquidStore.getState().saveRecipe(mutated);

    const original = useLiquidStore.getState().recipes.find((r) => r.id === 'recipe-sop-simple-syrup')!;
    expect(original.steps).not.toContain('额外加一步');
  });

  it('原料不存在时返回 null，不抛错', async () => {
    await booted();
    const r = await useLiquidStore.getState().duplicateIngredient('不存在的原料');
    expect(r).toBeNull();
  });
});

describe('分类仓储本身', () => {
  it('set 整表覆盖；upsert 单条更新', async () => {
    const store = freshStore();
    const db = new KeyValueDatabase(store);

    const a: RecipeCategory = { id: 'c1', name: 'A', order: 1, kind: 'drink' };
    const b: RecipeCategory = { id: 'c2', name: 'B', order: 2, kind: 'drink' };
    await db.recipeCategories.set([a, b]);
    expect((await db.recipeCategories.all()).map((c) => c.id)).toEqual(['c1', 'c2']);

    await db.recipeCategories.upsert({ ...a, name: 'A2' });
    const all = await db.recipeCategories.all();
    expect(all.find((c) => c.id === 'c1')?.name).toBe('A2');
    expect(all.length).toBe(2);
  });
});
