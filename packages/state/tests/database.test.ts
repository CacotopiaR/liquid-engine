import { BRAND_INGREDIENTS, SEED_INGREDIENTS } from '@liquid/core';
import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';

describe('MemoryStore', () => {
  it('存取与删除', async () => {
    const s = new MemoryStore();
    expect(await s.getItem('a')).toBeNull();
    await s.setItem('a', '1');
    expect(await s.getItem('a')).toBe('1');
    await s.removeItem('a');
    expect(await s.getItem('a')).toBeNull();
  });

  it('size / snapshot 反映内部状态', async () => {
    const s = new MemoryStore();
    await s.setItem('x', '1');
    await s.setItem('y', '2');
    expect(s.size()).toBe(2);
    expect(s.snapshot()).toEqual({ x: '1', y: '2' });
  });
});

describe('KeyValueDatabase —— 种子数据', () => {
  it('seed() 写入种子原料与配方', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.seed();
    const ingredients = await db.ingredients.all();
    const recipes = await db.recipes.all();
    expect(ingredients.length).toBeGreaterThan(30);
    expect(recipes.length).toBeGreaterThan(3);
  });

  it('seed() 是幂等的，重复调用不会翻倍', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.seed();
    const first = (await db.ingredients.all()).length;
    await db.seed();
    const second = (await db.ingredients.all()).length;
    expect(second).toBe(first);
  });

  it('reseed() 丢弃用户改动，回到种子状态', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.seed();
    await db.ingredients.upsert({
      id: 'custom-x',
      name: '临时原料',
      category: 'syrup',
      abv: 0,
      brix: 10,
      ta: 0,
      density: 1,
      aromaTags: [],
      isHomemade: true,
    });
    expect((await db.ingredients.all()).some((i) => i.id === 'custom-x')).toBe(true);

    await db.reseed();
    expect((await db.ingredients.all()).some((i) => i.id === 'custom-x')).toBe(false);
  });

  it('全新安装 seed() 写入全部内置原料并记录 seededIngredientIds，但酒架只放 SEED_INGREDIENTS', async () => {
    const store = new MemoryStore();
    const db = new KeyValueDatabase(store);
    await db.seed();

    const allBuiltInIds = [...SEED_INGREDIENTS, ...BRAND_INGREDIENTS].map((i) => i.id);
    const ingredients = await db.ingredients.all();
    expect(ingredients).toHaveLength(allBuiltInIds.length);

    const shelf = await db.shelf.all();
    expect(shelf).toEqual(SEED_INGREDIENTS.map((i) => i.id));
    expect(shelf.some((id) => id.startsWith('brand_'))).toBe(false);

    const rawSeededIds = await store.getItem('liquid.seeded-ingredient-ids.v1');
    expect(rawSeededIds).not.toBeNull();
    expect(JSON.parse(rawSeededIds!)).toEqual(allBuiltInIds);
  });

  it('老库升级（seeded=1 且无 seededIngredientIds）增量补入缺失内置原料，不覆盖用户修改、不污染酒架', async () => {
    const store = new MemoryStore();
    const db = new KeyValueDatabase(store);

    // 模拟 0.2.6 老库：只有前 5 条基础原料（其中第 1 条被用户改过 ABV 与备注）+ 1 条用户自建原料
    const editedFirst = {
      ...SEED_INGREDIENTS[0]!,
      abv: 57.5,
      notes: '吧台实测度数',
    };
    const customIng = {
      id: 'ing-user-custom-1',
      name: '自制紫苏利口酒',
      category: 'liqueur' as const,
      abv: 22,
      brix: 25,
      ta: 0.4,
      density: 1.05,
      aromaTags: ['herbal'],
      isHomemade: true,
      isCustom: true,
    };
    const legacyIngredients = [editedFirst, ...SEED_INGREDIENTS.slice(1, 5), customIng];
    const customShelf = [editedFirst.id, customIng.id];

    await store.setItem('liquid.ingredients.v1', JSON.stringify(legacyIngredients));
    await store.setItem('liquid.shelf.v1', JSON.stringify(customShelf));
    await store.setItem('liquid.seeded.v1', '1');

    await db.seed();

    const after = await db.ingredients.all();
    const allBuiltInIds = [...SEED_INGREDIENTS, ...BRAND_INGREDIENTS].map((i) => i.id);
    // 全部内置原料 + 1 条用户自建都在
    expect(after).toHaveLength(allBuiltInIds.length + 1);

    // 用户改过的内置原料字段原封不动
    const preserved = after.find((i) => i.id === editedFirst.id);
    expect(preserved?.abv).toBe(57.5);
    expect(preserved?.notes).toBe('吧台实测度数');

    // 用户自建原料原封不动
    expect(after.find((i) => i.id === customIng.id)?.name).toBe('自制紫苏利口酒');

    // 用户的「我的酒架」绝不被新增品牌原料污染
    expect(await db.shelf.all()).toEqual(customShelf);
  });

  it('尊重用户删除：已投递过的内置原料被用户删除后，再次运行 seed() 或跨版本补种绝不复活', async () => {
    const store = new MemoryStore();
    const db = new KeyValueDatabase(store);
    await db.seed();

    const deletedSeedId = SEED_INGREDIENTS[0]!.id;
    const deletedBrandId = BRAND_INGREDIENTS[0]!.id;
    await db.ingredients.remove(deletedSeedId);
    await db.ingredients.remove(deletedBrandId);

    // 常规重启调用 seed()：已删条目不复活
    await db.seed();
    expect(await db.ingredients.findById(deletedSeedId)).toBeNull();
    expect(await db.ingredients.findById(deletedBrandId)).toBeNull();

    // 模拟跨版本升级：假设最后 3 条品牌原料是新版本刚加的（不在旧的 seeded-ingredient-ids 中，也不在当前表里）
    const newBrandItems = BRAND_INGREDIENTS.slice(-3);
    const newBrandIds = new Set(newBrandItems.map((i) => i.id));
    for (const id of newBrandIds) {
      await db.ingredients.remove(id);
    }
    const previousSeededIds = [...SEED_INGREDIENTS, ...BRAND_INGREDIENTS]
      .map((i) => i.id)
      .filter((id) => !newBrandIds.has(id));
    await store.setItem('liquid.seeded-ingredient-ids.v1', JSON.stringify(previousSeededIds));

    // 执行升级后的 seed()
    await db.seed();

    // 新版本的 3 条品牌原料被补入全局库
    for (const id of newBrandIds) {
      expect(await db.ingredients.findById(id)).not.toBeNull();
    }
    // 用户之前删掉的旧内置原料依然保持删除，没有被顺手复活
    expect(await db.ingredients.findById(deletedSeedId)).toBeNull();
    expect(await db.ingredients.findById(deletedBrandId)).toBeNull();
  });
});

describe('IngredientRepo', () => {
  it('upsert 新增', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.ingredients.upsert({
      id: 'i1',
      name: 'A',
      category: 'spirit',
      abv: 40,
      brix: 0,
      ta: 0,
      density: 0.94,
      aromaTags: ['smoke'],
      isHomemade: false,
    });
    expect(await db.ingredients.findById('i1')).not.toBeNull();
  });

  it('upsert 同 id 是覆盖而不是追加', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    const base = {
      id: 'i1',
      name: 'A',
      category: 'spirit' as const,
      abv: 40,
      brix: 0,
      ta: 0,
      density: 0.94,
      aromaTags: [],
      isHomemade: false,
    };
    await db.ingredients.upsert(base);
    await db.ingredients.upsert({ ...base, name: 'A2' });
    const all = await db.ingredients.all();
    expect(all).toHaveLength(1);
    expect(all[0]!.name).toBe('A2');
  });

  it('findById 找不到返回 null', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    expect(await db.ingredients.findById('nope')).toBeNull();
  });

  it('remove 删除', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.ingredients.upsert({
      id: 'i1',
      name: 'A',
      category: 'spirit',
      abv: 40,
      brix: 0,
      ta: 0,
      density: 0.94,
      aromaTags: [],
      isHomemade: false,
    });
    await db.ingredients.remove('i1');
    expect(await db.ingredients.findById('i1')).toBeNull();
  });

  it('upsertMany 批量合并', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    const mk = (id: string) => ({
      id,
      name: id,
      category: 'syrup' as const,
      abv: 0,
      brix: 50,
      ta: 0,
      density: 1.2,
      aromaTags: [],
      isHomemade: true,
    });
    await db.ingredients.upsertMany([mk('a'), mk('b')]);
    await db.ingredients.upsertMany([mk('b'), mk('c')]);
    const all = await db.ingredients.all();
    expect(all.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('RecipeRepo', () => {
  it('CRUD 正常', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    const r = {
      id: 'r1',
      name: 'R',
      technique: 'shaken' as const,
      lines: [{ ingredientId: 'x', volumeMl: 30 }],
    };
    await db.recipes.upsert(r);
    expect((await db.recipes.findById('r1'))?.name).toBe('R');

    await db.recipes.upsert({ ...r, name: 'R2' });
    expect((await db.recipes.all())).toHaveLength(1);

    await db.recipes.remove('r1');
    expect(await db.recipes.findById('r1')).toBeNull();
  });
});

describe('BatchHistoryRepo', () => {
  const mkEntry = (id: string, createdAt: string) => ({
    id,
    recipeId: 'r1',
    recipeName: 'R',
    servings: 10,
    targetVolumeMl: 1200,
    waterHandling: 'premixed' as const,
    yieldLossRate: 0,
    totalBatchWeightG: 1000,
    sheet: {} as never,
    createdAt,
  });

  it('recent 按时间倒序', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.batches.append(mkEntry('a', '2026-01-01T00:00:00.000Z'));
    await db.batches.append(mkEntry('b', '2026-03-01T00:00:00.000Z'));
    await db.batches.append(mkEntry('c', '2026-02-01T00:00:00.000Z'));
    const recent = await db.batches.recent(10);
    expect(recent.map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('recent 受 limit 限制', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    for (let i = 0; i < 5; i += 1) {
      await db.batches.append(mkEntry(`e${i}`, `2026-01-0${i + 1}T00:00:00.000Z`));
    }
    expect(await db.batches.recent(2)).toHaveLength(2);
  });

  it('超过上限时自动裁剪最旧的', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    for (let i = 0; i < 205; i += 1) {
      const d = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
      await db.batches.append(mkEntry(`e${i}`, d));
    }
    const all = await db.batches.recent(1000);
    expect(all.length).toBeLessThanOrEqual(200);
    // 最新的还在
    expect(all[0]!.id).toBe('e204');
  });

  it('remove 删除指定记录', async () => {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.batches.append(mkEntry('a', '2026-01-01T00:00:00.000Z'));
    await db.batches.remove('a');
    expect(await db.batches.recent(10)).toHaveLength(0);
  });
});

describe('坏数据容错', () => {
  it('存储里是非法 JSON 时返回空数组而不是崩溃', async () => {
    const store = new MemoryStore();
    await store.setItem('liquid.ingredients.v1', '{ this is not json');
    const db = new KeyValueDatabase(store);
    expect(await db.ingredients.all()).toEqual([]);
  });

  it('坏数据会被顺手清掉，下次写入正常', async () => {
    const store = new MemoryStore();
    await store.setItem('liquid.recipes.v1', 'garbage');
    const db = new KeyValueDatabase(store);
    await db.recipes.all();
    expect(await store.getItem('liquid.recipes.v1')).toBeNull();
  });
});
