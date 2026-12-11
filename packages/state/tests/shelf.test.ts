/**
 * 酒架 + 品牌库播种 的回归测试
 *
 * 这一层容易悄悄坏：酒架是「哪些酒能进配方」的唯一开关，
 * 数据库播种又只在首次运行时跑一次 —— 坏了用户看不出来，只会觉得「酒不见了」。
 */

import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';
import { ShelfRepo } from '../src/persistence/database';

describe('ShelfRepo', () => {
  function repo(): ShelfRepo {
    return new ShelfRepo(new MemoryStore());
  }

  it('新建时是空的', async () => {
    expect(await repo().all()).toEqual([]);
  });

  it('set 后能读回，且保持顺序', async () => {
    const r = repo();
    await r.set(['b', 'a', 'c']);
    expect(await r.all()).toEqual(['b', 'a', 'c']);
  });

  it('set 会去重，保留首次出现的顺序', async () => {
    const r = repo();
    await r.set(['a', 'b', 'a', 'c', 'b']);
    expect(await r.all()).toEqual(['a', 'b', 'c']);
  });

  it('set 空数组等于清空', async () => {
    const r = repo();
    await r.set(['a', 'b']);
    await r.set([]);
    expect(await r.all()).toEqual([]);
  });

  it('add 只加一次，重复 add 不产生重复项', async () => {
    const r = repo();
    await r.add('a');
    await r.add('a');
    await r.add('b');
    expect(await r.all()).toEqual(['a', 'b']);
  });

  it('remove 摘掉指定项，其余顺序不变', async () => {
    const r = repo();
    await r.set(['a', 'b', 'c']);
    await r.remove('b');
    expect(await r.all()).toEqual(['a', 'c']);
  });

  it('remove 不存在的项是安全的空操作', async () => {
    const r = repo();
    await r.set(['a']);
    await r.remove('zzz');
    expect(await r.all()).toEqual(['a']);
  });

  it('不校验 id 是否真实存在 —— 脏 id 由显示层过滤', async () => {
    const r = repo();
    await r.add('ghost_ingredient_that_does_not_exist');
    expect(await r.all()).toEqual(['ghost_ingredient_that_does_not_exist']);
  });

  it('两次写入的数据能跨实例读到（真落盘语义）', async () => {
    const store = new MemoryStore();
    await new ShelfRepo(store).set(['x', 'y']);
    expect(await new ShelfRepo(store).all()).toEqual(['x', 'y']);
  });
});

describe('播种：品牌库与默认酒架', () => {
  async function fresh(): Promise<KeyValueDatabase> {
    const db = new KeyValueDatabase(new MemoryStore());
    await db.seed();
    return db;
  }

  it('品牌原料进了原料库', async () => {
    const db = await fresh();
    const all = await db.ingredients.all();
    const brands = all.filter((i) => i.id.startsWith('brand_'));
    expect(brands.length).toBeGreaterThanOrEqual(80);
  });

  it('每条品牌原料都有来源与置信度，数值可追溯', async () => {
    const db = await fresh();
    const brands = (await db.ingredients.all()).filter((i) => i.id.startsWith('brand_'));
    for (const b of brands) {
      expect(b.provenance).toBeDefined();
      expect(b.provenance?.source).toBe('curated');
      expect(typeof b.provenance?.confidence).toBe('number');
      expect(b.provenance?.confidence).toBeGreaterThan(0);
      expect(b.provenance?.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('品牌原料一个成本字段都没有', async () => {
    const db = await fresh();
    const brands = (await db.ingredients.all()).filter((i) => i.id.startsWith('brand_'));
    for (const b of brands) {
      const keys = Object.keys(b);
      for (const forbidden of ['cost', 'costPerMl', 'price', 'pricePerMl', 'totalCost']) {
        expect(keys).not.toContain(forbidden);
      }
    }
  });

  it('品牌原料的物理数值都在合理区间', async () => {
    const db = await fresh();
    const brands = (await db.ingredients.all()).filter((i) => i.id.startsWith('brand_'));
    for (const b of brands) {
      expect(b.abv).toBeGreaterThanOrEqual(0);
      expect(b.abv).toBeLessThanOrEqual(96);
      expect(b.brix).toBeGreaterThanOrEqual(0);
      expect(b.brix).toBeLessThanOrEqual(70);
      expect(b.density).toBeGreaterThan(0.9);
      // 2:1 浓糖浆（65–70 °Bx）真实密度可达 ~1.316–1.341 g/mL
      expect(b.density).toBeLessThanOrEqual(1.35);
    }
  });

  it('酒架默认只放内置种子原料，品牌库不自动上架', async () => {
    const db = await fresh();
    const shelf = await db.shelf.all();
    expect(shelf.length).toBeGreaterThan(0);
    expect(shelf.some((id) => id.startsWith('brand_'))).toBe(false);
  });

  it('酒架上的每个 id 都真实存在于原料库', async () => {
    const db = await fresh();
    const known = new Set((await db.ingredients.all()).map((i) => i.id));
    for (const id of await db.shelf.all()) {
      expect(known.has(id)).toBe(true);
    }
  });

  it('重复 seed 不会把酒架重置回去（用户改过的要留住）', async () => {
    const db = await fresh();
    await db.shelf.set(['brand_cointreau']);
    await db.seed();
    expect(await db.shelf.all()).toEqual(['brand_cointreau']);
  });

  it('factoryReset 会把酒架恢复成种子默认', async () => {
    const db = await fresh();
    const defaultShelf = await db.shelf.all();
    await db.shelf.set(['brand_cointreau']);
    await db.factoryReset();
    expect(await db.shelf.all()).toEqual(defaultShelf);
  });
});
