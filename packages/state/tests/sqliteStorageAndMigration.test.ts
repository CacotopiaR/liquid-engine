import { BUILTIN_AROMA_TAGS, SEED_INGREDIENTS, SEED_RECIPE_CATEGORIES } from '@liquid/core';
import type { AromaTagDefinition, BatchHistoryEntry, Ingredient, Recipe } from '@liquid/types';
import {
  KeyValueDatabase,
  LEGACY_STORAGE_KEYS,
  MemoryKeyValueAdapter,
  migrateLegacyAsyncStorageToSqlite,
  SQLITE_META_KEYS,
  SqliteDocumentRepositoryAdapter,
  SqliteKeyValueAdapter,
  STORAGE_ENGINE_VERSION,
  StorageMigrationVerificationError,
  type SqlBindValue,
  type SqliteDriver,
  type SqliteExecutor,
} from '../src';

interface NodeSqliteStatementLike {
  run(...params: unknown[]): { changes?: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

interface NodeSqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatementLike;
  close(): void;
}

/**
 * 使用 Node 22 内置 `node:sqlite`（真实 SQLite + FTS5 引擎）构造测试驱动，
 * 零第三方 C++ 插件即可验证真实事务回滚、FTS5 检索、>10MB 写入与性能基准。
 */
function createNodeSqliteDriver(options?: { persistent?: boolean }): SqliteDriver {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => NodeSqliteDatabaseLike;
  };
  const db = new DatabaseSync(':memory:');

  const executor: SqliteExecutor = {
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
    async run(sql: string, params: readonly SqlBindValue[] = []) {
      const stmt = db.prepare(sql);
      const res = stmt.run(...params);
      return { changes: Number(res?.changes ?? 0) };
    },
    async getFirst<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...params);
      return (row as T | undefined) ?? null;
    },
    async getAll<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ): Promise<T[]> {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
  };

  return {
    persistent: options?.persistent ?? true,
    ...executor,
    async withTransaction<T>(task: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await task(executor);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // 忽略二次回滚错误
        }
        throw err;
      }
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}

function makeSampleBatch(id: string, createdAt: string): BatchHistoryEntry {
  return {
    id,
    recipeId: 'rec-custom-1',
    recipeName: '烟熏迷迭香尼格罗尼',
    servings: 12,
    targetVolumeMl: 1200,
    waterHandling: 'premixed',
    yieldLossRate: 0.03,
    totalBatchWeightG: 1185.5,
    sheet: {
      meta: {
        recipeId: 'rec-custom-1',
        recipeName: '烟熏迷迭香尼格罗尼',
        targetDescription: '12 杯',
        waterHandling: 'premixed',
        servings: 12,
        servingVolumeMl: 100,
        targetVolumeMl: 1200,
        yieldLossRate: 0.03,
        scaleFactor: 1 / 0.97,
        technique: 'stirred',
        generatedAt: createdAt,
      },
      lines: [],
      totalIngredientG: 985.5,
      dilutionWaterG: 200,
      totalBatchWeightG: 1185.5,
      yieldServings: 12,
      finishedAbv: 24.5,
      finishedBrix: 9.2,
      finishedTa: 0.12,
      instructions: [],
    },
    createdAt,
  };
}

async function seedLegacyFixture(): Promise<{
  legacyKv: MemoryKeyValueAdapter;
  expectedIngredientCount: number;
  expectedRecipeCount: number;
  legacyCredential: string;
}> {
  const legacyKv = new MemoryKeyValueAdapter();
  const legacyDb = new KeyValueDatabase(legacyKv);
  await legacyDb.seed();

  const customIng: Ingredient = {
    id: 'ing-legacy-custom-rosemary',
    name: '自制烟熏迷迭香糖浆',
    nameEn: 'Smoked Rosemary Syrup',
    vendor: 'BarLab Studio',
    category: 'homemade_prep',
    subCategory: 'house_syrup_cordial',
    abv: 0,
    brix: 52,
    ta: 0.1,
    density: 1.24,
    aromaTags: ['limonene', 'cineole', 'custom-rosemary-tag'],
    isHomemade: true,
    isCustom: true,
    notes: '65℃ 水浴慢煮 40 分钟',
  };
  await legacyDb.ingredients.upsert(customIng);

  const customTag: AromaTagDefinition = {
    id: 'custom-rosemary-tag',
    zh: '焦糖迷迭香',
    en: 'Caramelized Rosemary',
    family: 'herbal',
    isCustom: true,
  };
  await legacyDb.aromaTags.upsert(customTag);

  await legacyDb.recipeCategories.upsert({
    id: 'cat-house-special',
    name: '门店特调',
    kind: 'drink',
    order: 99,
  });

  const customRecipe: Recipe = {
    id: 'rec-custom-1',
    name: '烟熏迷迭香尼格罗尼',
    categoryId: 'cat-house-special',
    technique: 'stirred',
    lines: [
      { ingredientId: SEED_INGREDIENTS[0]!.id, volumeMl: 30 },
      { ingredientId: customIng.id, volumeMl: 15 },
    ],
    aromaTags: ['limonene', 'custom-rosemary-tag'],
    notes: '橙皮喷香，老冰搅拌 25 秒',
  };
  await legacyDb.recipes.upsert(customRecipe);
  await legacyDb.shelf.add(customIng.id);
  await legacyDb.batches.append(makeSampleBatch('batch-1', '2026-12-01T12:00:00.000Z'));

  const legacyCredential = 'demo-legacy-plaintext-credential-never-in-sqlite';
  await legacyKv.setItem('liquid.themeMode.v1', 'light');
  await legacyKv.setItem(
    'liquid.ai-config.v1',
    JSON.stringify({
      preset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: legacyCredential,
      enablePublicFallback: true,
    }),
  );
  await legacyKv.setItem('liquid.feedback-drafts.v1', JSON.stringify([{ id: 'fb-1' }]));

  const expectedIngredientCount = (await legacyDb.ingredients.all()).length;
  const expectedRecipeCount = (await legacyDb.recipes.all()).length;

  return { legacyKv, expectedIngredientCount, expectedRecipeCount, legacyCredential };
}

describe('T2-2 SQLite + FTS5 + 无损热迁移引导器', () => {
  it('正常热迁移：单事务全量迁入并 100% 校验一致，保留旧 AsyncStorage 只读备份，且绝不将 apiKey 写入 SQLite', async () => {
    const { legacyKv, expectedIngredientCount, expectedRecipeCount, legacyCredential } =
      await seedLegacyFixture();
    const legacySnapshotBefore = legacyKv.snapshot();

    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);
    const sqliteKv = new SqliteKeyValueAdapter(driver);

    try {
      const report = await migrateLegacyAsyncStorageToSqlite(legacyKv, sqliteDb);
      expect(report.status).toBe('migrated');
      expect(report.storageVersion).toBe(STORAGE_ENGINE_VERSION);
      expect(report.verified).toBe(true);
      expect(report.legacyPreserved).toBe(true);
      expect(report.counts.ingredients).toBe(expectedIngredientCount);
      expect(report.counts.recipes).toBe(expectedRecipeCount);
      expect(report.counts.aromaTags).toBe(1);
      expect(report.counts.batches).toBe(1);
      expect(report.counts.kvKeys).toBe(3);

      // 数据完整可读
      expect((await sqliteDb.ingredients.all())).toHaveLength(expectedIngredientCount);
      expect((await sqliteDb.recipes.all())).toHaveLength(expectedRecipeCount);
      expect((await sqliteDb.ingredients.findById('ing-legacy-custom-rosemary'))?.brix).toBe(52);
      expect((await sqliteDb.recipes.findById('rec-custom-1'))?.categoryId).toBe(
        'cat-house-special',
      );
      expect((await sqliteDb.batches.recent(10)).map((b) => b.id)).toEqual(['batch-1']);
      expect(await sqliteDb.shelf.all()).toContain('ing-legacy-custom-rosemary');
      expect(await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion)).toBe('2');

      // 非敏感 KV 已迁移，且明文 apiKey 被严格剥离
      expect(await sqliteKv.getItem('liquid.themeMode.v1')).toBe('light');
      const migratedAiRaw = await sqliteKv.getItem('liquid.ai-config.v1');
      expect(migratedAiRaw).not.toBeNull();
      expect(migratedAiRaw).not.toContain('apiKey');
      expect(migratedAiRaw).not.toContain(legacyCredential);

      // 旧 AsyncStorage 数据零删除，完整保留为只读兜底备份
      expect(legacyKv.snapshot()).toEqual(legacySnapshotBefore);

      // 再次调用完全幂等短路
      const second = await migrateLegacyAsyncStorageToSqlite(legacyKv, sqliteDb);
      expect(second.status).toBe('already_migrated');
      expect(second.storageVersion).toBe(STORAGE_ENGINE_VERSION);
    } finally {
      await sqliteDb.close();
    }
  });

  it('中断回滚与幂等重试：迁移中途异常时事务完整回滚、旧数据零损坏、下次启动可幂等成功', async () => {
    const { legacyKv, expectedIngredientCount } = await seedLegacyFixture();
    const legacySnapshotBefore = legacyKv.snapshot();

    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);

    try {
      // 第一次启动模拟写入完成但尚未提交前进程崩溃
      await expect(
        migrateLegacyAsyncStorageToSqlite(legacyKv, sqliteDb, {
          __onBeforeVerifyForTests: async () => {
            throw new Error('simulated crash mid-migration');
          },
        }),
      ).rejects.toThrow('simulated crash mid-migration');

      // SQLite 事务完整回滚：0 条残留、未标记 storage_version
      expect(await sqliteDb.ingredients.all()).toEqual([]);
      expect(await sqliteDb.recipes.all()).toEqual([]);
      expect(await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion)).toBeNull();
      // 旧 AsyncStorage 完好无损
      expect(legacyKv.snapshot()).toEqual(legacySnapshotBefore);

      // 第二次启动幂等重试并成功
      const retryReport = await migrateLegacyAsyncStorageToSqlite(legacyKv, sqliteDb);
      expect(retryReport.status).toBe('migrated');
      expect(await sqliteDb.ingredients.all()).toHaveLength(expectedIngredientCount);
      expect(await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion)).toBe('2');
    } finally {
      await sqliteDb.close();
    }
  });

  it('事务校验拦截：若写入结果与旧数据条数不一致则抛出 StorageMigrationVerificationError 并全量回滚', async () => {
    const { legacyKv } = await seedLegacyFixture();
    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);

    try {
      await expect(
        migrateLegacyAsyncStorageToSqlite(legacyKv, sqliteDb, {
          __onBeforeVerifyForTests: async (tx) => {
            await tx.run('DELETE FROM ingredients WHERE id = ?', ['ing-legacy-custom-rosemary']);
          },
        }),
      ).rejects.toBeInstanceOf(StorageMigrationVerificationError);

      expect(await sqliteDb.ingredients.all()).toEqual([]);
      expect(await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion)).toBeNull();
    } finally {
      await sqliteDb.close();
    }
  });

  it('全新安装：无旧 AsyncStorage 数据时直接标记 storage_version=2 并正常 seed()', async () => {
    const emptyLegacy = new MemoryKeyValueAdapter();
    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);

    try {
      const report = await migrateLegacyAsyncStorageToSqlite(emptyLegacy, sqliteDb);
      expect(report.status).toBe('fresh_install');
      expect(await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion)).toBe('2');

      await sqliteDb.seed();
      expect((await sqliteDb.ingredients.all()).length).toBeGreaterThan(500);
      expect((await sqliteDb.recipes.all()).length).toBeGreaterThanOrEqual(5);
      expect(await sqliteDb.shelf.all()).toEqual(SEED_INGREDIENTS.map((i) => i.id));
    } finally {
      await sqliteDb.close();
    }
  });

  it('FTS5 全文/前缀检索（中英文、品牌、78 芳香分子）与无 FTS5 降级兼容', async () => {
    const { legacyKv } = await seedLegacyFixture();

    // 1. 启用 FTS5
    const ftsDriver = createNodeSqliteDriver();
    const ftsDb = new SqliteDocumentRepositoryAdapter(ftsDriver);
    try {
      await migrateLegacyAsyncStorageToSqlite(legacyKv, ftsDb);
      expect(ftsDb.capabilities.fullTextSearch).toBe(true);

      // 中文子串命中
      expect((await ftsDb.searchIngredients({ query: '迷迭香' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      // 英文前缀命中
      expect((await ftsDb.searchIngredients({ query: 'Smok' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      // 品牌/供应商命中
      expect((await ftsDb.searchIngredients({ query: 'BarLab' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      // 78 芳香分子标签（中文名「柠檬烯」与英文 ID「limonene」）均命中
      expect((await ftsDb.searchIngredients({ query: '柠檬烯' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      expect((await ftsDb.searchIngredients({ query: 'limon' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      // 配方 FTS5 + categoryId 组合筛选
      expect(
        (await ftsDb.searchRecipes({ query: '尼格罗尼', categoryId: 'cat-house-special' })).map(
          (r) => r.id,
        ),
      ).toEqual(['rec-custom-1']);
      expect(
        await ftsDb.searchRecipes({ query: '尼格罗尼', categoryId: 'cat-syrup' }),
      ).toEqual([]);
      // 特殊标点符号不触发 FTS5 语法错误
      await expect(ftsDb.searchIngredients({ query: '1:1 (糖浆) "quoted"* - ^' })).resolves.toBeDefined();
    } finally {
      await ftsDb.close();
    }

    // 2. 禁用 FTS5 降级模式
    const fallbackDriver = createNodeSqliteDriver();
    const fallbackDb = new SqliteDocumentRepositoryAdapter(fallbackDriver, { disableFts5: true });
    try {
      await migrateLegacyAsyncStorageToSqlite(legacyKv, fallbackDb);
      expect(fallbackDb.capabilities.fullTextSearch).toBe(false);
      expect((await fallbackDb.searchIngredients({ query: 'BarLab' })).map((i) => i.id)).toContain(
        'ing-legacy-custom-rosemary',
      );
      expect((await fallbackDb.searchRecipes({ query: '尼格罗尼' })).map((r) => r.id)).toEqual([
        'rec-custom-1',
      ]);
    } finally {
      await fallbackDb.close();
    }
  });

  it('突破 AsyncStorage 6MB 限制：写入 >10MB 业务数据正常落盘读回且支持 sop_runs / snapshots', async () => {
    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);
    const sqliteKv = new SqliteKeyValueAdapter(driver);

    try {
      await sqliteDb.ensureReady();
      // 构造 ~11MB 原料库（550 条 × ~20KB 备注载荷），远超 Android AsyncStorage 6MB 上限
      const bigNote = 'L'.repeat(20_000);
      const largeIngredients: Ingredient[] = Array.from({ length: 550 }, (_, idx) => ({
        id: `ing-big-${idx}`,
        name: `大容量原料 ${idx}`,
        category: 'spirit',
        subCategory: 'gin',
        abv: 40,
        brix: 0,
        ta: 0,
        density: 0.95,
        aromaTags: ['limonene'],
        isHomemade: false,
        notes: bigNote,
      }));
      const totalBytes = Buffer.byteLength(JSON.stringify(largeIngredients), 'utf8');
      expect(totalBytes).toBeGreaterThan(10 * 1024 * 1024);

      await sqliteDb.commitLibrary({
        ingredients: largeIngredients,
        recipes: [],
        recipeCategories: SEED_RECIPE_CATEGORIES,
        aromaTags: [],
      });

      const reloaded = await sqliteDb.ingredients.all();
      expect(reloaded).toHaveLength(550);
      expect(reloaded[549]!.notes?.length).toBe(20_000);

      // SQLite KV 同步验证原子批写
      await sqliteKv.setMany([
        ['kv.a', 'alpha'],
        ['kv.b', 'beta'],
      ]);
      expect(await sqliteKv.getItem('kv.a')).toBe('alpha');
      expect(await sqliteKv.getItem('kv.b')).toBe('beta');

      // sop_runs 与 snapshots 表读写验证
      await sqliteDb.upsertSopRun({
        id: 'sop-run-1',
        recipeId: 'rec-sop-1',
        status: 'active',
        startedAt: '2026-12-13T10:00:00.000Z',
        updatedAt: '2026-12-13T10:05:00.000Z',
        completedStepIndices: [0, 1],
      });
      expect((await sqliteDb.listSopRuns(10))[0]?.id).toBe('sop-run-1');

      await sqliteDb.saveSnapshot({
        id: 'snap-1',
        reason: 'pre_import',
        createdAt: '2026-12-13T10:06:00.000Z',
        payload: {
          ingredients: [],
          recipes: [],
          recipeCategories: [],
          aromaTags: [],
        },
      });
      expect((await sqliteDb.listSnapshots(10))[0]?.id).toBe('snap-1');
    } finally {
      await sqliteDb.close();
    }
  });

  it('性能基准：写入 500 条配方 + 2,500 条原料后的全量加载与 FTS5 关键词检索耗时达标', async () => {
    const driver = createNodeSqliteDriver();
    const sqliteDb = new SqliteDocumentRepositoryAdapter(driver);

    const tagIds = BUILTIN_AROMA_TAGS.map((t) => t.id);
    const ingredients: Ingredient[] = Array.from({ length: 2500 }, (_, i) => ({
      id: `bench-ing-${i}`,
      name: i === 1888 ? '京都季之美干金酒限定版' : `基准测试原料-${i}-金酒风味`,
      nameEn: i === 1888 ? 'Ki No Bi Kyoto Dry Gin' : `Benchmark Spirit ${i}`,
      vendor: i === 1888 ? 'Kyoto Distillery' : `Vendor-${i % 40}`,
      category: 'spirit',
      subCategory: 'gin',
      abv: 40 + (i % 15),
      brix: i % 10,
      ta: 0,
      density: 0.945,
      aromaTags: [
        tagIds[i % tagIds.length]!,
        tagIds[(i * 7 + 3) % tagIds.length]!,
      ],
      isHomemade: false,
      notes: `批次测试备注 #${i}`,
    }));

    const recipes: Recipe[] = Array.from({ length: 500 }, (_, i) => ({
      id: `bench-rec-${i}`,
      name: i === 333 ? '京都柚子金汤力特调' : `经典基准配方-${i}`,
      categoryId: i % 2 === 0 ? 'cat-classic' : 'cat-syrup',
      technique: i % 2 === 0 ? 'shaken' : 'stirred',
      lines: [
        { ingredientId: `bench-ing-${(i * 3) % 2500}`, volumeMl: 45 },
        { ingredientId: `bench-ing-${(i * 5 + 1) % 2500}`, volumeMl: 15 },
      ],
      aromaTags: [tagIds[i % tagIds.length]!],
      notes: i === 333 ? '柚子皮扭香配高山杜松子' : `基准测试酒单说明 ${i}`,
    }));

    try {
      const tWriteStart = performance.now();
      await sqliteDb.commitLibrary({
        ingredients,
        recipes,
        recipeCategories: SEED_RECIPE_CATEGORIES,
        aromaTags: [],
      });
      const writeMs = performance.now() - tWriteStart;

      const tLoadStart = performance.now();
      const [loadedIngs, loadedRecs] = await Promise.all([
        sqliteDb.ingredients.all(),
        sqliteDb.recipes.all(),
      ]);
      const loadMs = performance.now() - tLoadStart;

      const tSearchIngStart = performance.now();
      const ingHitsZh = await sqliteDb.searchIngredients({ query: '季之美', limit: 20 });
      const ingHitsEn = await sqliteDb.searchIngredients({ query: 'Kyoto', limit: 20 });
      const ingHitsTag = await sqliteDb.searchIngredients({ query: '柠檬烯', limit: 50 });
      const searchIngMs = performance.now() - tSearchIngStart;

      const tSearchRecStart = performance.now();
      const recHits = await sqliteDb.searchRecipes({ query: '柚子金汤力', limit: 20 });
      const searchRecMs = performance.now() - tSearchRecStart;

      expect(loadedIngs).toHaveLength(2500);
      expect(loadedRecs).toHaveLength(500);
      expect(ingHitsZh.map((x) => x.id)).toContain('bench-ing-1888');
      expect(ingHitsEn.map((x) => x.id)).toContain('bench-ing-1888');
      expect(ingHitsTag.length).toBeGreaterThan(0);
      expect(recHits.map((x) => x.id)).toContain('bench-rec-333');

      console.log(
        `[T2-2 Benchmark 500 recipes + 2500 ingredients] write=${writeMs.toFixed(1)}ms, load=${loadMs.toFixed(1)}ms, searchIng(3 queries)=${searchIngMs.toFixed(1)}ms, searchRec=${searchRecMs.toFixed(1)}ms`,
      );

      // 宽松且有意义的性能门限（防止严重退化，同时避免 CI 波动误报）
      expect(loadMs).toBeLessThan(1000);
      expect(searchIngMs).toBeLessThan(200);
      expect(searchRecMs).toBeLessThan(100);
    } finally {
      await sqliteDb.close();
    }
  });
});

// 确认 LEGACY_STORAGE_KEYS 持续导出无破坏
describe('T2-2 Legacy Keys 兼容性检查', () => {
  it('保留完整 LEGACY_STORAGE_KEYS 集合供迁移器读取', () => {
    expect(LEGACY_STORAGE_KEYS.ingredients).toBe('liquid.ingredients.v1');
    expect(LEGACY_STORAGE_KEYS.recipes).toBe('liquid.recipes.v1');
    expect(LEGACY_STORAGE_KEYS.schemaVersion).toBe('liquid.schema.v1');
  });
});
