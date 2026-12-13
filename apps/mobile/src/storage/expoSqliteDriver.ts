/**
 * `expo-sqlite@~15.1.4` 驱动桥接 —— 将 Expo 原生 SQLite 适配到 `@liquid/state` 的 `SqliteDriver`。
 *
 * 兼容性保障：
 *   - 原生端（Android / iOS，`newArchEnabled=false`）：打开 `liquid-engine.db`，启用独占事务与 FTS5；
 *   - Web 端（`Platform.OS === 'web'`）或纯 Node 单测环境：不强依赖原生模块，安全返回 `null`，
 *     交由 `localStorage.ts` 平滑降级至 Web/内存兼容适配器，绝不崩溃。
 */

import type { SqlBindValue, SqliteDriver, SqliteExecutor, SqlRunResult } from '@liquid/state';

interface ExpoSqliteTransactionLike {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: unknown[]): Promise<{ changes?: number }>;
  getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]>;
}

interface ExpoSqliteDatabaseLike extends ExpoSqliteTransactionLike {
  withExclusiveTransactionAsync(
    task: (txn: ExpoSqliteTransactionLike) => Promise<void>,
  ): Promise<void>;
  closeAsync(): Promise<void>;
}

interface ExpoSqliteModuleLike {
  openDatabaseAsync(databaseName: string): Promise<ExpoSqliteDatabaseLike>;
}

function detectPlatformOs(): string {
  try {
    const rn = require('react-native') as { Platform?: { OS?: string } };
    if (rn?.Platform && typeof rn.Platform.OS === 'string') {
      return rn.Platform.OS;
    }
  } catch {
    // 非 React Native 运行时（如纯 Node 单测）
  }
  return 'unknown';
}

function loadExpoSqliteModule(platformOs: string): ExpoSqliteModuleLike | null {
  // Web 端跳过原生 SQLite（避免 WASM / COOP-COEP 阻塞 `pnpm web`），由上层平滑降级
  if (platformOs === 'web' || platformOs === 'unknown') {
    return null;
  }
  try {
    const mod = require('expo-sqlite') as Partial<ExpoSqliteModuleLike> | null;
    if (mod && typeof mod.openDatabaseAsync === 'function') {
      return mod as ExpoSqliteModuleLike;
    }
  } catch {
    // 未链接原生模块时安全降级
  }
  return null;
}

function wrapExecutor(handle: ExpoSqliteTransactionLike): SqliteExecutor {
  return {
    async exec(sql: string): Promise<void> {
      await handle.execAsync(sql);
    },
    async run(sql: string, params: readonly SqlBindValue[] = []): Promise<SqlRunResult> {
      const res =
        params.length > 0
          ? await handle.runAsync(sql, [...params])
          : await handle.runAsync(sql);
      return { changes: Number(res?.changes ?? 0) };
    },
    async getFirst<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ): Promise<T | null> {
      const row =
        params.length > 0
          ? await handle.getFirstAsync<T>(sql, [...params])
          : await handle.getFirstAsync<T>(sql);
      return row ?? null;
    },
    async getAll<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlBindValue[] = [],
    ): Promise<T[]> {
      const rows =
        params.length > 0
          ? await handle.getAllAsync<T>(sql, [...params])
          : await handle.getAllAsync<T>(sql);
      return rows ?? [];
    },
  };
}

/**
 * 将已打开的 `ExpoSqliteDatabaseLike` 包装为 `@liquid/state` 的 `SqliteDriver`。
 * 导出供单测使用 mock 数据库实例验证驱动桥接行为。
 */
export function createExpoSqliteDriverFromDatabase(
  db: ExpoSqliteDatabaseLike,
  options?: { persistent?: boolean },
): SqliteDriver {
  const baseExec = wrapExecutor(db);
  return {
    persistent: options?.persistent ?? true,
    exec: baseExec.exec,
    run: baseExec.run,
    getFirst: baseExec.getFirst,
    getAll: baseExec.getAll,
    async withTransaction<T>(task: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      let result!: T;
      await db.withExclusiveTransactionAsync(async (txn) => {
        result = await task(wrapExecutor(txn));
      });
      return result;
    },
    async close(): Promise<void> {
      await db.closeAsync();
    },
  };
}

/**
 * 打开移动端原生 SQLite 数据库；Web 或非原生环境返回 `null` 以触发兼容回退。
 */
export async function openExpoSqliteDriver(
  databaseName = 'liquid-engine.db',
  platformOsOverride?: string,
): Promise<SqliteDriver | null> {
  const os = platformOsOverride ?? detectPlatformOs();
  const mod = loadExpoSqliteModule(os);
  if (!mod) return null;

  try {
    const db = await mod.openDatabaseAsync(databaseName);
    return createExpoSqliteDriverFromDatabase(db, { persistent: true });
  } catch {
    return null;
  }
}
