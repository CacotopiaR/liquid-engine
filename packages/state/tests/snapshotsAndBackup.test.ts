import { buildExportPayload } from '@liquid/core';
import type { Ingredient, Recipe } from '@liquid/types';
import {
  DEFAULT_MAX_ROLLING_SNAPSHOTS,
  evaluateBackupReminder,
  KeyValueDatabase,
  MemoryKeyValueAdapter,
  registerStorageAdapters,
  resetStorageAdapters,
  sanitizeLibrarySnapshot,
  SqliteDocumentRepositoryAdapter,
  SqliteKeyValueAdapter,
  useLiquidStore,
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

function createNodeSqliteDriver(): SqliteDriver {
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
    persistent: true,
    ...executor,
    async withTransaction<T>(task: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await task(executor);
        db.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}

describe('T3-2 滚动快照与备份提醒', () => {
  beforeEach(() => {
    resetStorageAdapters();
  });

  it('sanitizeLibrarySnapshot 严格剥离敏感键与未知字段（0 泄密）', () => {
    const poisonedIng = {
      id: 'ing-secret-test',
      name: '测试原料',
      category: 'spirit',
      abv: 40,
      brix: 0,
      ta: 0,
      density: 0.94,
      aromaTags: [],
      apiKey: 'FAKE_KEY_MUST_STRIP',
      token: 'FAKE_TOKEN_MUST_STRIP',
    } as unknown as Ingredient;

    const clean = sanitizeLibrarySnapshot({
      ingredients: [poisonedIng],
      recipes: [],
      recipeCategories: [],
      aromaTags: [],
    });

    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('FAKE_KEY_MUST_STRIP');
    expect(serialized).not.toContain('FAKE_TOKEN_MUST_STRIP');
    expect(clean.ingredients[0]?.id).toBe('ing-secret-test');
  });

  it('KV 与 SQLite 双后端均支持滚动裁剪（保留最新 N 份且按时间倒序）', async () => {
    const kv = new MemoryKeyValueAdapter();
    const kvDb = new KeyValueDatabase(kv);
    const driver = createNodeSqliteDriver();
    const sqlDb = new SqliteDocumentRepositoryAdapter(driver);
    await sqlDb.ensureReady();

    for (let i = 0; i < 10; i += 1) {
      const rec = {
        id: `snap-${i}`,
        reason: 'manual' as const,
        createdAt: new Date(Date.UTC(2026, 11, 1 + i, 12, 0, 0)).toISOString(),
        payload: { ingredients: [], recipes: [], recipeCategories: [], aromaTags: [] },
      };
      await kvDb.saveSnapshot(rec);
      await sqlDb.saveSnapshot(rec);
    }

    const kvRemoved = await kvDb.pruneSnapshots(DEFAULT_MAX_ROLLING_SNAPSHOTS);
    const sqlRemoved = await sqlDb.pruneSnapshots(DEFAULT_MAX_ROLLING_SNAPSHOTS);
    expect(kvRemoved).toBe(3);
    expect(sqlRemoved).toBe(3);

    const kvList = await kvDb.listSnapshots(20);
    const sqlList = await sqlDb.listSnapshots(20);
    expect(kvList.map((s) => s.id)).toEqual([
      'snap-9',
      'snap-8',
      'snap-7',
      'snap-6',
      'snap-5',
      'snap-4',
      'snap-3',
    ]);
    expect(sqlList.map((s) => s.id)).toEqual(kvList.map((s) => s.id));
    expect((await sqlDb.getSnapshotById('snap-9'))?.id).toBe('snap-9');
    expect(await sqlDb.getSnapshotById('snap-0')).toBeNull();

    await sqlDb.close();
  });

  it('applyImport 导入前自动拍 pre_import 快照，支持一键原子回滚且回滚前自动保护', async () => {
    const driver = createNodeSqliteDriver();
    const sqlDb = new SqliteDocumentRepositoryAdapter(driver);
    const sqlKv = new SqliteKeyValueAdapter(driver);
    registerStorageAdapters({ kv: sqlKv, documents: sqlDb });

    await useLiquidStore.getState().bootstrap(sqlDb);
    const initialCount = useLiquidStore.getState().recipes.length;

    const incomingRecipe: Recipe = {
      id: 'imported-martini-v99',
      name: '导入马天尼测试',
      technique: 'stirred',
      lines: [{ ingredientId: 'spirit-gin', volumeMl: 60 }],
    };
    const transferJson = JSON.stringify(
      buildExportPayload({
        ingredients: [],
        recipes: [incomingRecipe],
        recipeCategories: [],
        aromaTags: [],
      }),
    );

    const preview = useLiquidStore.getState().previewImport(transferJson);
    await useLiquidStore.getState().applyImport(preview);

    expect(useLiquidStore.getState().recipes.some((r) => r.id === 'imported-martini-v99')).toBe(
      true,
    );
    const preImport = useLiquidStore
      .getState()
      .snapshots.find((s) => s.reason === 'pre_import');
    expect(preImport).toBeDefined();
    expect(preImport?.recipeCount).toBe(initialCount);

    // 一键回滚至导入前快照
    const restored = await useLiquidStore.getState().restoreSnapshot(preImport!.id);
    expect(restored).toBe(true);
    expect(useLiquidStore.getState().recipes.length).toBe(initialCount);
    expect(useLiquidStore.getState().recipes.some((r) => r.id === 'imported-martini-v99')).toBe(
      false,
    );
    // 回滚前也自动保留了 pre_restore 快照，随时可反悔
    expect(
      useLiquidStore.getState().snapshots.some((s) => s.reason === 'pre_restore'),
    ).toBe(true);

    await sqlDb.close();
  });

  it('连续编辑触发备份提醒与自动滚动快照，外部备份和稍后提醒正确更新状态', async () => {
    const kv = new MemoryKeyValueAdapter();
    const db = new KeyValueDatabase(kv);
    registerStorageAdapters({ kv, documents: db });
    await useLiquidStore.getState().bootstrap(db);

    expect(useLiquidStore.getState().backupReminder.shouldRemind).toBe(false);

    // 连续创建 5 个配方：既触发首次未备份提醒（>=3），又触发一次 auto 滚动快照（>=5）
    for (let i = 1; i <= 5; i += 1) {
      await useLiquidStore.getState().createRecipe({ name: `实验配方 #${i}` });
    }

    expect(useLiquidStore.getState().backupReminder.shouldRemind).toBe(true);
    expect(useLiquidStore.getState().backupReminder.level).toBe('gentle');
    expect(useLiquidStore.getState().backupReminder.changesSinceBackup).toBe(5);
    expect(useLiquidStore.getState().snapshots.some((s) => s.reason === 'auto')).toBe(true);

    // 延后提醒 3 天
    const t0 = new Date('2026-12-13T10:00:00.000Z');
    await useLiquidStore.getState().snoozeBackupReminder(3, t0);
    expect(useLiquidStore.getState().backupReminder.shouldRemind).toBe(false);

    // 4 天后静默期结束，重新提醒
    const t4Days = new Date('2026-12-17T10:00:00.000Z');
    const afterSnooze = await useLiquidStore.getState().refreshBackupReminder(t4Days);
    expect(afterSnooze.shouldRemind).toBe(true);

    // 外部备份完成后，未备份计数清零，提醒消失
    await useLiquidStore.getState().recordExternalBackup(t4Days);
    expect(useLiquidStore.getState().backupReminder.shouldRemind).toBe(false);
    expect(useLiquidStore.getState().backupReminder.changesSinceBackup).toBe(0);
  });

  it('evaluateBackupReminder 时间与紧急级别阈值判定准确', () => {
    const backupTime = '2026-12-01T00:00:00.000Z';

    // 5 天前备份，仅 2 次改动 -> 不提醒
    const calm = evaluateBackupReminder(
      {
        lastExternalBackupAt: backupTime,
        lastMutationAt: '2026-12-05T00:00:00.000Z',
        changesSinceBackup: 2,
        snoozedUntil: null,
        lastAutoSnapshotAt: null,
      },
      '2026-12-06T00:00:00.000Z',
    );
    expect(calm.shouldRemind).toBe(false);

    // 10 天前备份，有 1 次改动 -> gentle
    const gentle = evaluateBackupReminder(
      {
        lastExternalBackupAt: backupTime,
        lastMutationAt: '2026-12-05T00:00:00.000Z',
        changesSinceBackup: 1,
        snoozedUntil: null,
        lastAutoSnapshotAt: null,
      },
      '2026-12-11T00:00:00.000Z',
    );
    expect(gentle.shouldRemind).toBe(true);
    expect(gentle.level).toBe('gentle');
    expect(gentle.daysSinceBackup).toBe(10);

    // 25 天前备份 -> urgent
    const urgent = evaluateBackupReminder(
      {
        lastExternalBackupAt: backupTime,
        lastMutationAt: '2026-12-05T00:00:00.000Z',
        changesSinceBackup: 1,
        snoozedUntil: null,
        lastAutoSnapshotAt: null,
      },
      '2026-12-26T00:00:00.000Z',
    );
    expect(urgent.shouldRemind).toBe(true);
    expect(urgent.level).toBe('urgent');
  });

  it('SQLite listSnapshotSummaries 兼容新写入 summary_json 与旧行 NULL 回退且与全量解析一致', async () => {
    const driver = createNodeSqliteDriver();
    const sqlDb = new SqliteDocumentRepositoryAdapter(driver);
    try {
      await sqlDb.ensureReady();
      const rec1 = {
        id: 'snap-new',
        reason: 'manual' as const,
        createdAt: '2026-12-13T12:00:00.000Z',
        note: '新版带 summary_json',
        payload: {
          ingredients: [
            {
              id: 'i1',
              name: 'Gin',
              category: 'spirit' as const,
              abv: 40,
              brix: 0,
              ta: 0,
              density: 0.94,
              aromaTags: [],
              isHomemade: false,
            },
          ],
          recipes: [],
          recipeCategories: [],
          aromaTags: [],
        },
      };
      const rec2 = {
        id: 'snap-legacy',
        reason: 'auto' as const,
        createdAt: '2026-12-12T12:00:00.000Z',
        note: '模拟老版本无 summary_json',
        payload: {
          ingredients: [],
          recipes: [
            {
              id: 'r1',
              name: 'Martini',
              technique: 'stirred' as const,
              lines: [],
            },
          ],
          recipeCategories: [],
          aromaTags: [],
        },
      };

      await sqlDb.saveSnapshot(rec1);
      await sqlDb.saveSnapshot(rec2);
      // 模拟老版本写入的行：清空 summary_json 验证 JSON1 回退路径
      await driver.run('UPDATE snapshots SET summary_json = NULL WHERE id = ?', ['snap-legacy']);

      const summaries = await sqlDb.listSnapshotSummaries(10);
      expect(summaries).toEqual([
        {
          id: 'snap-new',
          reason: 'manual',
          createdAt: '2026-12-13T12:00:00.000Z',
          note: '新版带 summary_json',
          recipeCount: 0,
          ingredientCount: 1,
          categoryCount: 0,
          aromaTagCount: 0,
        },
        {
          id: 'snap-legacy',
          reason: 'auto',
          createdAt: '2026-12-12T12:00:00.000Z',
          note: '模拟老版本无 summary_json',
          recipeCount: 1,
          ingredientCount: 0,
          categoryCount: 0,
          aromaTagCount: 0,
        },
      ]);
    } finally {
      await sqlDb.close();
    }
  });
});
