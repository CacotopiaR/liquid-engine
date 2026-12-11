/**
 * 移动端统一本地存储与数据访问门面（Unified Mobile Data Gateway）
 *
 * 收拢底层离线持久化驱动（Android SQLite via AsyncStorage / Web / 内存兜底）与
 * 业务数据访问层（`@liquid/state` recipeDal），确保 UI 组件与 Provider 不再直接
 * 引用 `@react-native-async-storage/async-storage` 或手动实例化 `KeyValueDatabase`。
 */

import { KeyValueDatabase, recipeDal, useLiquidStore, type RecipeDataAccess } from '@liquid/state';
import type { ThemeMode } from '../theme/palette';
import {
  AsyncStorageAdapter,
  canCommitAtomically,
  hasPersistentStorage,
  readStorageKey,
  writeStorageKey,
} from './AsyncStorageAdapter';

const THEME_STORAGE_KEY = 'liquid.themeMode.v1';

/**
 * 初始化本地离线数据库并灌入 Zustand 状态树。
 */
export async function bootstrapLocalLibrary(): Promise<void> {
  const db = new KeyValueDatabase(new AsyncStorageAdapter());
  await useLiquidStore.getState().bootstrap(db);
}

/**
 * 读取本地持久化的主题偏好。
 */
export async function loadThemePreference(): Promise<ThemeMode | null> {
  try {
    const raw = await readStorageKey(THEME_STORAGE_KEY);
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
  await writeStorageKey(THEME_STORAGE_KEY, mode);
}

/** 统一配方数据访问层入口 */
export const recipeAccess: RecipeDataAccess = recipeDal;

export { canCommitAtomically, hasPersistentStorage };
