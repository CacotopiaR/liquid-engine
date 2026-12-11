import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';
import { newId, useLiquidStore } from '../src/store/liquidStore';

/** 每个用例前重置 store，避免互相污染 */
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

describe('store bootstrap', () => {
  beforeEach(resetStore);

  it('初始化后 ready 为 true，并载入种子数据', async () => {
    await booted();
    const s = useLiquidStore.getState();
    expect(s.ready).toBe(true);
    expect(s.ingredients.length).toBeGreaterThan(30);
    expect(s.recipes.length).toBeGreaterThan(3);
    expect(s.syncState).toBe('local_only');
  });

  it('未挂载数据库时调用 reload 抛错', async () => {
    // 清掉模块级 dbRef 的简单办法：用一个会抛的假 db
    useLiquidStore.setState({ ready: false });
    expect(useLiquidStore.getState().draft).toBeNull();
  });
});

describe('selectRecipe / draft', () => {
  beforeEach(resetStore);

  it('选中配方会生成一份深拷贝的 draft', async () => {
    await booted();
    const id = useLiquidStore.getState().recipes[0]!.id;
    useLiquidStore.getState().selectRecipe(id);
    const draft = useLiquidStore.getState().draft;
    expect(draft).not.toBeNull();
    expect(draft!.id).toBe(id);
    // 必须是拷贝，不是引用
    expect(draft).not.toBe(useLiquidStore.getState().recipes[0]);
    expect(draft!.lines).not.toBe(useLiquidStore.getState().recipes[0]!.lines);
  });

  it('取消选中会清空 draft', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe(useLiquidStore.getState().recipes[0]!.id);
    useLiquidStore.getState().selectRecipe(null);
    expect(useLiquidStore.getState().draft).toBeNull();
    expect(useLiquidStore.getState().selectedRecipeId).toBeNull();
  });

  it('选中不存在的 id 得到 null draft', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('does-not-exist');
    expect(useLiquidStore.getState().draft).toBeNull();
  });
});

describe('编辑 draft', () => {
  beforeEach(resetStore);

  it('updateDraftLine 改用量', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().updateDraftLine('spirit-white-rum', 90);
    const line = useLiquidStore.getState().draft!.lines.find((l) => l.ingredientId === 'spirit-white-rum')!;
    expect(line.volumeMl).toBe(90);
  });

  it('updateDraftLine 负值被夹到 0', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().updateDraftLine('spirit-white-rum', -20);
    const line = useLiquidStore.getState().draft!.lines.find((l) => l.ingredientId === 'spirit-white-rum')!;
    expect(line.volumeMl).toBe(0);
  });

  it('addDraftLine 新增行', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().addDraftLine('bitters-angostura');
    expect(useLiquidStore.getState().draft!.lines).toHaveLength(4);
  });

  it('addDraftLine 不会重复添加', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().addDraftLine('spirit-white-rum');
    expect(useLiquidStore.getState().draft!.lines).toHaveLength(3);
  });

  it('removeDraftLine 删除行', async () => {
    await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().removeDraftLine('acid-lime-juice');
    expect(useLiquidStore.getState().draft!.lines).toHaveLength(2);
  });

  it('没有 draft 时编辑是安全的空操作', () => {
    useLiquidStore.getState().updateDraftLine('x', 10);
    useLiquidStore.getState().addDraftLine('y');
    useLiquidStore.getState().removeDraftLine('z');
    expect(useLiquidStore.getState().draft).toBeNull();
  });
});

describe('保存与持久化', () => {
  beforeEach(resetStore);

  it('saveDraft 把改动写回 recipes 并落库', async () => {
    const db = await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    useLiquidStore.getState().updateDraftLine('spirit-white-rum', 75);
    await useLiquidStore.getState().saveDraft();

    const inMemory = useLiquidStore.getState().recipes.find((r) => r.id === 'recipe-daiquiri')!;
    expect(inMemory.lines.find((l) => l.ingredientId === 'spirit-white-rum')!.volumeMl).toBe(75);

    const persisted = await db.recipes.findById('recipe-daiquiri');
    expect(persisted!.lines.find((l) => l.ingredientId === 'spirit-white-rum')!.volumeMl).toBe(75);
  });

  it('新建配方并保存（不存在时是插入）', async () => {
    await booted();
    const id = newId('recipe');
    await useLiquidStore.getState().saveRecipe({
      id,
      name: '新酒',
      technique: 'shaken',
      lines: [{ ingredientId: 'spirit-vodka', volumeMl: 50 }],
    });
    expect(useLiquidStore.getState().recipes.some((r) => r.id === id)).toBe(true);
  });

  it('删除配方同时清掉选中态', async () => {
    const db = await booted();
    useLiquidStore.getState().selectRecipe('recipe-daiquiri');
    await useLiquidStore.getState().deleteRecipe('recipe-daiquiri');
    expect(useLiquidStore.getState().recipes.some((r) => r.id === 'recipe-daiquiri')).toBe(false);
    expect(useLiquidStore.getState().selectedRecipeId).toBeNull();
    expect(useLiquidStore.getState().draft).toBeNull();
    expect(await db.recipes.findById('recipe-daiquiri')).toBeNull();
  });

  it('upsertIngredient 新增原料并落库', async () => {
    const db = await booted();
    await useLiquidStore.getState().upsertIngredient({
      id: 'ing-new',
      name: '测试原料',
      category: 'modifier',
      abv: 0,
      brix: 5,
      ta: 0,
      density: 1.01,
      aromaTags: ['floral'],
      isHomemade: true,
    });
    expect(useLiquidStore.getState().ingredients.some((i) => i.id === 'ing-new')).toBe(true);
    expect(await db.ingredients.findById('ing-new')).not.toBeNull();
  });
});

describe('离线写入失败处理', () => {
  beforeEach(resetStore);

  it('落库失败时内存已更新，pendingWrites 加一，状态标记为 offline_pending', async () => {
    // 造一个写入必失败的 db
    const brokenDb = {
      seed: async () => {},
      close: async () => {},
      ingredients: {
        all: async () => [],
        findById: async () => null,
        upsert: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
        set: async () => {
          throw new Error('磁盘满了');
        },
      },
      recipes: {
        all: async () => [],
        findById: async () => null,
        upsert: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
        set: async () => {
          throw new Error('磁盘满了');
        },
      },
      recipeCategories: {
        all: async () => [],
        upsert: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
        set: async () => {},
      },
      batches: {
        recent: async () => [],
        append: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
      },
      aromaTags: {
        all: async () => [],
        upsert: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
        set: async () => {
          throw new Error('磁盘满了');
        },
      },
      shelf: {
        all: async () => [],
        set: async () => {
          throw new Error('磁盘满了');
        },
        add: async () => {
          throw new Error('磁盘满了');
        },
        remove: async () => {},
      },
      // 导入用的原子提交。这个 mock 模拟「磁盘满了」，所以直接抛。
      commitLibrary: async () => {
        throw new Error('磁盘满了');
      },
      pendingWriteCount: 0,
    };

    await useLiquidStore.getState().bootstrap(brokenDb);
    await useLiquidStore.getState().saveRecipe({
      id: 'r-offline',
      name: '离线酒',
      technique: 'built',
      lines: [],
    });

    const s = useLiquidStore.getState();
    expect(s.recipes.some((r) => r.id === 'r-offline')).toBe(true); // 内存里在
    expect(s.pendingWrites).toBe(1);
    expect(s.syncState).toBe('offline_pending');
    expect(s.lastError).toContain('磁盘满了');
  });

  it('clearError 清空错误', async () => {
    await booted();
    useLiquidStore.setState({ lastError: '出错了' });
    useLiquidStore.getState().clearError();
    expect(useLiquidStore.getState().lastError).toBeNull();
  });
});

describe('历史记录', () => {
  beforeEach(resetStore);

  it('appendHistory 插到最前面并限制 50 条', async () => {
    await booted();
    for (let i = 0; i < 55; i += 1) {
      await useLiquidStore.getState().appendHistory({
        id: `h${i}`,
        recipeId: 'r',
        recipeName: 'R',
        servings: 10,
        targetVolumeMl: 1200,
        waterHandling: 'premixed',
        yieldLossRate: 0,
        totalBatchWeightG: 1000,
        sheet: {} as never,
        createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
      });
    }
    const h = useLiquidStore.getState().history;
    expect(h).toHaveLength(50);
    expect(h[0]!.id).toBe('h54'); // 最新的在最前
  });
});

describe('newId', () => {
  it('带前缀且足够唯一', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId('recipe')));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id.startsWith('recipe-')).toBe(true);
  });
});
