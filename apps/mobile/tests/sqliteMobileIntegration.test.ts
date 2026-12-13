/**
 * T2-2 移动端集成测试：
 *   1. Web 端自动降级回退兼容适配器无报错；
 *   2. 移动端启动引导（bootstrapLocalLibrary）驱动 SQLite 热迁移并隔离 LLM API Key；
 *   3. 可选 MmkvKeyValueAdapter 适配壳契约验证。
 * 运行方式：pnpm --filter @liquid/app test
 */

import {
  KeyValueDatabase,
  MemoryKeyValueAdapter,
  resetStorageAdapters,
  useLiquidStore,
  type SqlBindValue,
  type SqliteDriver,
  type SqliteExecutor,
} from '@liquid/state';
import { openExpoSqliteDriver } from '../src/storage/expoSqliteDriver';
import {
  bootstrapLocalLibrary,
  canCommitAtomically,
  getAppKeyValueStorage,
  getLastBootstrapMigrationReport,
  getStorageCapabilities,
  hasPersistentStorage,
  loadThemePreference,
  saveThemePreference,
} from '../src/storage/localStorage';
import {
  MmkvKeyValueAdapter,
  type MmkvInstanceLike,
} from '../src/storage/MmkvKeyValueAdapter';
import {
  AI_CONFIG_STORAGE_KEY,
  loadAiConfig,
} from '../src/storage/aiConfig';
import {
  __setSecretStorageDriverForTests,
  LLM_API_KEY_STORAGE_KEY,
  type SecureStoreLike,
} from '../src/storage/secretStorage';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed: ${message} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`,
    );
  }
}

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
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => NodeSqliteDatabaseLike;
  };
  const db = new DatabaseSync(':memory:');
  const exec: SqliteExecutor = {
    async exec(sql: string) {
      db.exec(sql);
    },
    async run(sql: string, params: readonly SqlBindValue[] = []) {
      const res = db.prepare(sql).run(...params);
      return { changes: Number(res?.changes ?? 0) };
    },
    async getFirst<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async getAll<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ) {
      return db.prepare(sql).all(...params) as T[];
    },
  };
  return {
    persistent: true,
    ...exec,
    async withTransaction<T>(task: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await task(exec);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    async close() {
      db.close();
    },
  };
}

function createMockSecureStore(): { driver: SecureStoreLike; store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    driver: {
      async isAvailableAsync() {
        return true;
      },
      async getItemAsync(key: string) {
        return store.get(key) ?? null;
      },
      async setItemAsync(key: string, value: string) {
        store.set(key, value);
      },
      async deleteItemAsync(key: string) {
        store.delete(key);
      },
    },
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    resetStorageAdapters();
    __setSecretStorageDriverForTests(null);
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    resetStorageAdapters();
    __setSecretStorageDriverForTests(null);
  }
}

async function run(): Promise<void> {
  await test('Web fallback: openExpoSqliteDriver returns null on web and bootstrapLocalLibrary boots without error', async () => {
    const webDriver = await openExpoSqliteDriver('liquid-engine.db', 'web');
    assertEqual(webDriver, null, 'web must skip native expo-sqlite');

    const webMemoryLegacy = new MemoryKeyValueAdapter();
    await bootstrapLocalLibrary({ sqliteDriver: null, legacySource: webMemoryLegacy });

    assertEqual(useLiquidStore.getState().ready, true, 'Zustand store ready on web fallback');
    assert(useLiquidStore.getState().ingredients.length > 30, 'seed ingredients loaded on web');
    assertEqual(getStorageCapabilities().documents.driver, 'memory', 'fallback driver is memory');
    assertEqual(getStorageCapabilities().documents.fullTextSearch, false, 'no FTS5 on web fallback');
  });

  await test('Native SQLite bootstrap: migrates legacy data, activates FTS5 + SQLite KV, and keeps apiKey out of SQLite', async () => {
    const legacySource = new MemoryKeyValueAdapter();
    const legacyDb = new KeyValueDatabase(legacySource);
    await legacyDb.seed();
    await legacySource.setItem('liquid.themeMode.v1', 'light');

    const secretCred = 'demo-mobile-t2-2-secret-never-in-sqlite';
    await legacySource.setItem(
      AI_CONFIG_STORAGE_KEY,
      JSON.stringify({
        preset: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        model: 'glm-4v-flash',
        apiKey: secretCred,
        enablePublicFallback: true,
      }),
    );

    const { driver: secureDriver } = createMockSecureStore();
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: secureDriver });

    const sqliteDriver = createNodeSqliteDriver();
    try {
      await bootstrapLocalLibrary({ sqliteDriver, legacySource });

      const report = getLastBootstrapMigrationReport();
      assert(report !== null && report.status === 'migrated', 'migration report recorded');
      assertEqual(report!.verified, true, 'migration verified');
      assertEqual(hasPersistentStorage(), true, 'SQLite reports persistent');
      assertEqual(canCommitAtomically(), true, 'SQLite supports atomic commit');
      assertEqual(getStorageCapabilities().kv.driver, 'sqlite-kv', 'KV driver is sqlite-kv');
      assertEqual(getStorageCapabilities().documents.driver, 'sqlite', 'doc driver is sqlite');
      assertEqual(getStorageCapabilities().documents.fullTextSearch, true, 'FTS5 enabled');

      // Theme migrated and writable on SQLite KV
      assertEqual(await loadThemePreference(), 'light', 'theme migrated to SQLite KV');
      await saveThemePreference('dark');
      assertEqual(await loadThemePreference(), 'dark', 'theme updated in SQLite KV');

      // SQLite KV must never hold plaintext apiKey
      const rawAiInSqlite = await getAppKeyValueStorage().getItem(AI_CONFIG_STORAGE_KEY);
      assert(rawAiInSqlite !== null, 'non-sensitive AI config migrated to SQLite KV');
      assert(!rawAiInSqlite!.includes('apiKey'), 'SQLite KV stripped apiKey field');
      assert(!rawAiInSqlite!.includes(secretCred), 'SQLite KV contains zero credential value');

      const loadedAi = await loadAiConfig();
      assertEqual(loadedAi.preset, 'zhipu', 'AI preset preserved');
      assertEqual(loadedAi.model, 'glm-4v-flash', 'AI model preserved');
    } finally {
      await sqliteDriver.close();
    }
  });

  await test('MmkvKeyValueAdapter optional shell: implements KeyValueStorageAdapter cleanly', async () => {
    const map = new Map<string, string>();
    const mockMmkv: MmkvInstanceLike = {
      getString: (k) => map.get(k),
      set: (k, v) => {
        map.set(k, v);
      },
      delete: (k) => {
        map.delete(k);
      },
      getAllKeys: () => [...map.keys()],
    };

    const adapter = new MmkvKeyValueAdapter(mockMmkv);
    assertEqual(adapter.capabilities.driver, 'mmkv', 'driver is mmkv');
    assertEqual(adapter.capabilities.persistent, true, 'persistent is true');
    await adapter.setItem('pref.unit', 'ml');
    assertEqual(await adapter.getItem('pref.unit'), 'ml', 'roundtrips string');
    assertEqual((await adapter.getAllKeys()).join(','), 'pref.unit', 'lists keys');
    await adapter.removeItem('pref.unit');
    assertEqual(await adapter.getItem('pref.unit'), null, 'deletes key');
    assert(!map.has(LLM_API_KEY_STORAGE_KEY), 'never holds LLM API key');
  });

  console.log(`Mobile SQLite integration tests: ${passed}/${passed + failed} passed`);
  if (failed > 0) {
    throw new Error(`${failed} mobile SQLite integration test(s) failed`);
  }
}

void run().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  const proc = (globalThis as { process?: { exitCode?: number } }).process;
  if (proc) proc.exitCode = 1;
});
