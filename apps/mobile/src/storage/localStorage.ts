/**
 * 移动端统一本地存储与数据访问门面（Unified Mobile Storage Gateway）
 *
 * 职责：
 *   1. 将平台存储适配器（T2-1 为 LegacyAsyncStorageAdapter + KeyValueDatabase，
 *      T2-2 将切换为 MMKV + SQLite FTS5）通过依赖注入注册到 `@liquid/state`。
 *   2. 向上层屏幕、Provider、服务（主题、AI 非敏感配置、离线反馈草稿）暴露统一
 *      `KeyValueStorageAdapter` 访问与能力查询，彻底消除散落的 `AsyncStorage` 直接耦合。
 *   3. 安全红线：LLM API Key 仍由 `secretStorage.ts` 独占 `expo-secure-store` / 进程内存兜底，
 *      不经过本模块的普通 KV 或文档仓储。
 */

import {
  getDocumentRepositoryAdapter,
  getKeyValueAdapter,
  hasRegisteredKeyValueAdapter,
  KeyValueDatabase,
  recipeDal,
  registerStorageAdapters,
  resolveKeyValueCapabilities,
  useLiquidStore,
  type DocumentRepositoryAdapter,
  type DocumentRepositoryCapabilities,
  type KeyValueStorageAdapter,
  type KeyValueStorageCapabilities,
  type RecipeDataAccess,
  type StorageAdapterBundle,
} from '@liquid/state';
import type { ThemeMode } from '../theme/palette';
import { legacyAsyncStorageAdapter } from './LegacyAsyncStorageAdapter';

const THEME_STORAGE_KEY = 'liquid.themeMode.v1';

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

/**
 * 初始化本地离线数据库并灌入 Zustand 状态树。
 */
export async function bootstrapLocalLibrary(
  override?: Partial<StorageAdapterBundle>,
): Promise<void> {
  const { documents } = ensureMobileStorageAdapters(override);
  await useLiquidStore.getState().bootstrap(documents);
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
