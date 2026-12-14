/**
 * 移动端统一本地存储与数据访问门面（Unified Mobile Storage Gateway · T2-2 SQLite + FTS5）
 *
 * 职责：
 *   1. 原生端（Android / iOS）：打开 `expo-sqlite`（`liquid-engine.db`），自动运行幂等、
 *      单事务校验的热迁移引导器（`migrateLegacyAsyncStorageToSqlite`），将旧 AsyncStorage
 *      数据无损迁入 SQLite（保留旧 AsyncStorage 作为只读兜底备份），并向 `@liquid/state`
 *      注册 `SqliteKeyValueAdapter` + `SqliteDocumentRepositoryAdapter`。
 *   2. Web 端（`pnpm web`）与无原生 SQLite 环境（如 Node 单测）：自动平滑降级为
 *      `LegacyAsyncStorageAdapter` + `KeyValueDatabase`，零报错。
 *   3. 安全红线：LLM API Key 仍由 `secretStorage.ts` 独占 `expo-secure-store` / 进程内存兜底，
 *      永不进入 SQLite、`kv_store` 或 MMKV。
 */

import {
  getDocumentRepositoryAdapter,
  getKeyValueAdapter,
  hasRegisteredKeyValueAdapter,
  KeyValueDatabase,
  migrateLegacyAsyncStorageToSqlite,
  recipeDal,
  registerStorageAdapters,
  resolveKeyValueCapabilities,
  SqliteDocumentRepositoryAdapter,
  SqliteKeyValueAdapter,
  useLiquidStore,
  useSettingsStore,
  type DocumentRepositoryAdapter,
  type DocumentRepositoryCapabilities,
  type KeyValueStorageAdapter,
  type KeyValueStorageCapabilities,
  type RecipeDataAccess,
  type SqliteDriver,
  type StorageAdapterBundle,
  type StorageBootstrapMigrationReport,
} from '@liquid/state';
import type { ThemeMode } from '../theme/palette';
import { openExpoSqliteDriver } from './expoSqliteDriver';
import { legacyAsyncStorageAdapter } from './LegacyAsyncStorageAdapter';

const THEME_STORAGE_KEY = 'liquid.themeMode.v1';

let lastBootstrapMigrationReport: StorageBootstrapMigrationReport | null = null;
let lastBootstrapMigrationError: string | null = null;

export interface BootstrapLocalLibraryOptions {
  /** 显式覆盖适配器（单测与自定义环境使用） */
  override?: Partial<StorageAdapterBundle>;
  /** 显式注入 SQLite 驱动（单测使用 `node:sqlite` 验证完整原生启动链） */
  sqliteDriver?: SqliteDriver | null;
  /** 显式覆盖旧 AsyncStorage 源（单测验证热迁移） */
  legacySource?: KeyValueStorageAdapter;
}

/**
 * 确保移动端默认适配器已注入 `@liquid/state`。
 * 若测试或启动流程已显式注册自定义适配器，则尊重已注册实例不覆盖。
 */
export function ensureMobileStorageAdapters(
  override?: Partial<StorageAdapterBundle>,
): StorageAdapterBundle {
  if (override) {
    const kv = override.kv ?? getAppKeyValueStorage();
    const documents = override.documents ?? new KeyValueDatabase(kv);
    registerStorageAdapters({ kv, documents });
    return { kv, documents };
  }

  let kv: KeyValueStorageAdapter;
  if (hasRegisteredKeyValueAdapter()) {
    kv = getKeyValueAdapter();
  } else {
    kv = legacyAsyncStorageAdapter;
    registerStorageAdapters({ kv });
  }

  let documents = getDocumentRepositoryAdapter();
  if (!documents) {
    documents = new KeyValueDatabase(kv);
    registerStorageAdapters({ documents });
  }

  return { kv, documents };
}

/**
 * 获取当前应用级轻量 KV 适配器（主题偏好、AI 非敏感配置、离线草稿共用）。
 */
export function getAppKeyValueStorage(): KeyValueStorageAdapter {
  if (!hasRegisteredKeyValueAdapter()) {
    registerStorageAdapters({ kv: legacyAsyncStorageAdapter });
  }
  return getKeyValueAdapter();
}

/**
 * 获取当前应用级结构化文档仓储适配器。
 */
export function getAppDocumentRepository(): DocumentRepositoryAdapter {
  return ensureMobileStorageAdapters().documents;
}

/** 获取最近一次启动热迁移报告（未触发 SQLite 迁移时为 null） */
export function getLastBootstrapMigrationReport(): StorageBootstrapMigrationReport | null {
  return lastBootstrapMigrationReport;
}

/** 获取最近一次启动热迁移降级错误（正常时为 null） */
export function getLastBootstrapMigrationError(): string | null {
  return lastBootstrapMigrationError;
}

/**
 * 初始化本地离线数据库并灌入 Zustand 状态树：
 *   - 传入 `override` 时直接使用传入适配器；
 *   - 原生端（或显式注入 `sqliteDriver`）启用 SQLite + FTS5 并自动执行无损热迁移；
 *   - 若 SQLite 不可用（Web 端）或热迁移意外异常，自动安全回退至旧 AsyncStorage（数据零损坏），
 *     下次启动可幂等重试。
 */
export async function bootstrapLocalLibrary(
  options?: Partial<StorageAdapterBundle> | BootstrapLocalLibraryOptions,
): Promise<void> {
  lastBootstrapMigrationReport = null;
  lastBootstrapMigrationError = null;

  const isLegacyBundleArg =
    options !== undefined &&
    !('override' in options) &&
    !('sqliteDriver' in options) &&
    !('legacySource' in options);

  const normalized: BootstrapLocalLibraryOptions = isLegacyBundleArg
    ? { override: options as Partial<StorageAdapterBundle> }
    : ((options as BootstrapLocalLibraryOptions | undefined) ?? {});

  if (normalized.override) {
    const { kv, documents } = ensureMobileStorageAdapters(normalized.override);
    await Promise.all([
      useLiquidStore.getState().bootstrap(documents),
      useSettingsStore.getState().hydrate(kv),
    ]);
    return;
  }

  const sqliteDriver =
    normalized.sqliteDriver !== undefined
      ? normalized.sqliteDriver
      : await openExpoSqliteDriver('liquid-engine.db');

  if (sqliteDriver) {
    const sqliteDb = new SqliteDocumentRepositoryAdapter(sqliteDriver);
    const sqliteKv = new SqliteKeyValueAdapter(sqliteDriver);
    const legacySource = normalized.legacySource ?? legacyAsyncStorageAdapter;

    try {
      await sqliteDb.ensureReady();
      lastBootstrapMigrationReport = await migrateLegacyAsyncStorageToSqlite(
        legacySource,
        sqliteDb,
      );
      registerStorageAdapters({ kv: sqliteKv, documents: sqliteDb });
      await Promise.all([
        useLiquidStore.getState().bootstrap(sqliteDb),
        useSettingsStore.getState().hydrate(sqliteKv),
      ]);
      return;
    } catch (err) {
      // 迁移失败时 SQLite 事务已回滚，旧 AsyncStorage 完整保留；回退旧适配器避免吧台无法开工
      lastBootstrapMigrationError = err instanceof Error ? err.message : String(err);
    }
  }

  // Web 端或降级回退：使用 LegacyAsyncStorageAdapter + KeyValueDatabase
  const fallbackKv = normalized.legacySource ?? legacyAsyncStorageAdapter;
  const fallbackDocs = new KeyValueDatabase(fallbackKv);
  registerStorageAdapters({ kv: fallbackKv, documents: fallbackDocs });
  await Promise.all([
    useLiquidStore.getState().bootstrap(fallbackDocs),
    useSettingsStore.getState().hydrate(fallbackKv),
  ]);
}

/**
 * 查询当前已装配的存储能力快照（供启动提示、导入前原子性检查与诊断页使用）。
 */
export function getStorageCapabilities(): {
  kv: KeyValueStorageCapabilities;
  documents: DocumentRepositoryCapabilities;
} {
  const { kv, documents } = ensureMobileStorageAdapters();
  return {
    kv: resolveKeyValueCapabilities(kv),
    documents: documents.capabilities,
  };
}

/** 当前是否具备真实本地持久化能力 */
export function hasPersistentStorage(): boolean {
  return getStorageCapabilities().documents.persistent;
}

/** 当前是否具备原子批量提交能力（导入四表全成或全败） */
export function canCommitAtomically(): boolean {
  return getStorageCapabilities().documents.atomicCommit;
}

/**
 * 读取本地持久化的主题偏好。
 */
export async function loadThemePreference(): Promise<ThemeMode | null> {
  try {
    const raw = await getAppKeyValueStorage().getItem(THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'light') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 持久化保存主题偏好。
 */
export async function saveThemePreference(mode: ThemeMode): Promise<void> {
  await getAppKeyValueStorage().setItem(THEME_STORAGE_KEY, mode);
}

/** 统一配方数据访问层入口 */
export const recipeAccess: RecipeDataAccess = recipeDal;
