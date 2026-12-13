import type { KeyValueStorageAdapter } from '@liquid/types';
import {
  AtomicCommitUnsupportedError,
  createMemoryStorageAdapters,
  getDocumentRepositoryAdapter,
  getKeyValueAdapter,
  hasRegisteredKeyValueAdapter,
  KeyValueDatabase,
  MemoryKeyValueAdapter,
  registerDocumentRepositoryAdapter,
  registerKeyValueAdapter,
  registerStorageAdapters,
  resetStorageAdapters,
  resolveKeyValueCapabilities,
  supportsAtomicBatch,
  useLiquidStore,
} from '../src';

describe('T2-1 Storage Adapter 契约与 DI 注册中心', () => {
  beforeEach(() => {
    resetStorageAdapters();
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
  });

  afterEach(() => {
    resetStorageAdapters();
  });

  it('未显式注册时 getKeyValueAdapter 自动回退至进程内存适配器', async () => {
    expect(hasRegisteredKeyValueAdapter()).toBe(false);
    const kv = getKeyValueAdapter();
    expect(resolveKeyValueCapabilities(kv)).toEqual({
      driver: 'memory',
      persistent: false,
      atomicBatch: true,
    });

    await kv.setItem('theme', 'dark');
    expect(await kv.getItem('theme')).toBe('dark');
    expect(await kv.getAllKeys?.()).toEqual(['theme']);
  });

  it('MemoryKeyValueAdapter 完整支持 getMany / setMany / removeMany / getAllKeys', async () => {
    const kv = new MemoryKeyValueAdapter();
    await kv.setMany([
      ['k1', 'v1'],
      ['k2', 'v2'],
      ['k3', 'v3'],
    ]);

    const batch = await kv.getMany(['k1', 'k3', 'missing']);
    expect(batch.get('k1')).toBe('v1');
    expect(batch.get('k3')).toBe('v3');
    expect(batch.get('missing')).toBeNull();
    expect((await kv.getAllKeys()).sort()).toEqual(['k1', 'k2', 'k3']);

    await kv.removeMany(['k1', 'k2']);
    expect(await kv.getAllKeys()).toEqual(['k3']);
  });

  it('registerStorageAdapters 支持 KV 与 DocumentRepository 独立或组合注入并可重置', async () => {
    const bundle = createMemoryStorageAdapters();
    registerStorageAdapters(bundle);

    expect(hasRegisteredKeyValueAdapter()).toBe(true);
    expect(getKeyValueAdapter()).toBe(bundle.kv);
    expect(getDocumentRepositoryAdapter()).toBe(bundle.documents);

    const nextKv = new MemoryKeyValueAdapter();
    registerKeyValueAdapter(nextKv);
    expect(getKeyValueAdapter()).toBe(nextKv);
    expect(getDocumentRepositoryAdapter()).toBe(bundle.documents);

    const nextDocs = new KeyValueDatabase(nextKv);
    registerDocumentRepositoryAdapter(nextDocs);
    expect(getDocumentRepositoryAdapter()).toBe(nextDocs);

    resetStorageAdapters();
    expect(hasRegisteredKeyValueAdapter()).toBe(false);
    expect(getDocumentRepositoryAdapter()).toBeNull();
  });

  it('KeyValueDatabase 正确透传底层适配器能力，并在声明不支持原子批写时拒绝 commitLibrary', async () => {
    let writes = 0;
    const nonAtomicKv: KeyValueStorageAdapter = {
      capabilities: {
        driver: 'async-storage',
        persistent: true,
        atomicBatch: false,
      },
      async getItem() {
        return null;
      },
      async setItem() {
        writes += 1;
      },
      async removeItem() {
        writes += 1;
      },
      async setMany() {
        writes += 1;
      },
    };

    expect(supportsAtomicBatch(nonAtomicKv)).toBe(false);
    const db = new KeyValueDatabase(nonAtomicKv);
    expect(db.capabilities).toEqual({
      driver: 'async-storage',
      persistent: true,
      atomicCommit: false,
      fullTextSearch: false,
    });

    await expect(
      db.commitLibrary({
        ingredients: [],
        recipes: [],
        recipeCategories: [],
        aromaTags: [],
      }),
    ).rejects.toBeInstanceOf(AtomicCommitUnsupportedError);
    expect(writes).toBe(0);
  });

  it('KeyValueDatabase.searchIngredients 与 searchRecipes 提供等价检索回退并遵循 limit / categoryId', async () => {
    const db = new KeyValueDatabase(new MemoryKeyValueAdapter());
    await db.seed();
    await db.ingredients.upsert({
      id: 'ing-search-probe',
      name: '烟熏迷迭香糖浆',
      nameEn: 'Smoked Rosemary Syrup',
      vendor: 'BarLab House',
      category: 'homemade_prep',
      subCategory: 'house_syrup_cordial',
      abv: 0,
      brix: 52,
      ta: 0,
      density: 1.24,
      aromaTags: ['rosemary', 'smoke'],
      isHomemade: true,
      notes: '低温慢煮萃取',
    });
    await db.recipes.upsert({
      id: 'rec-search-probe',
      name: '迷迭香金菲士',
      categoryId: 'cat-classic',
      technique: 'shaken',
      lines: [{ ingredientId: 'ing-search-probe', volumeMl: 20 }],
      aromaTags: ['rosemary'],
      notes: '夏季招牌酸甜清爽',
    });

    expect((await db.searchIngredients({ query: 'BarLab' })).map((i) => i.id)).toContain(
      'ing-search-probe',
    );
    expect((await db.searchIngredients({ query: 'rosemary' })).map((i) => i.id)).toContain(
      'ing-search-probe',
    );
    expect(await db.searchIngredients({ query: '', limit: 3 })).toHaveLength(3);

    expect((await db.searchRecipes({ query: '夏季招牌' })).map((r) => r.id)).toEqual([
      'rec-search-probe',
    ]);
    expect(
      (await db.searchRecipes({ query: '烟熏迷迭香糖浆', categoryId: 'cat-classic' })).map(
        (r) => r.id,
      ),
    ).toEqual(['rec-search-probe']);
    expect(
      await db.searchRecipes({ query: '烟熏迷迭香糖浆', categoryId: 'cat-syrup' }),
    ).toEqual([]);
  });

  it('useLiquidStore.bootstrap() 不传参时自动消费已注册 DocumentRepositoryAdapter，未注册时明确报错', async () => {
    await expect(useLiquidStore.getState().bootstrap()).rejects.toThrow('尚未注册');

    const bundle = createMemoryStorageAdapters();
    registerStorageAdapters(bundle);

    await useLiquidStore.getState().bootstrap();
    const state = useLiquidStore.getState();
    expect(state.ready).toBe(true);
    expect(state.ingredients.length).toBeGreaterThan(30);
    expect(state.recipes.length).toBeGreaterThan(3);
  });
});
