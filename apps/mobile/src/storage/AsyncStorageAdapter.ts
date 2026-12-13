/**
 * 向后兼容门面 —— 保留旧模块导出名以避免破坏外部验证脚本与历史单测。
 *
 * 新代码请直接消费：
 *   - `LegacyAsyncStorageAdapter`（`./LegacyAsyncStorageAdapter`）
 *   - 统一存储门面与依赖注入入口（`./localStorage`：`getAppKeyValueStorage` / `bootstrapLocalLibrary`）
 */

import {
  createLegacyAsyncStorageAdapter,
  LegacyAsyncStorageAdapter,
  legacyAsyncStorageAdapter,
  type AsyncStorageLike,
} from './LegacyAsyncStorageAdapter';
import {
  canCommitAtomically,
  getAppKeyValueStorage,
  hasPersistentStorage,
} from './localStorage';

/** @deprecated 请使用 `LegacyAsyncStorageAdapter` */
export const AsyncStorageAdapter = LegacyAsyncStorageAdapter;
export type AsyncStorageAdapter = LegacyAsyncStorageAdapter;

export {
  canCommitAtomically,
  createLegacyAsyncStorageAdapter,
  hasPersistentStorage,
  LegacyAsyncStorageAdapter,
  legacyAsyncStorageAdapter,
  type AsyncStorageLike,
};

/** @deprecated 请通过 `getAppKeyValueStorage().getItem(key)` 读写 */
export async function readStorageKey(key: string): Promise<string | null> {
  return getAppKeyValueStorage().getItem(key);
}

/** @deprecated 请通过 `getAppKeyValueStorage().setItem(key, value)` 读写 */
export async function writeStorageKey(key: string, value: string): Promise<void> {
  await getAppKeyValueStorage().setItem(key, value);
}

/** @deprecated 请通过 `getAppKeyValueStorage().removeItem(key)` 读写 */
export async function removeStorageKey(key: string): Promise<void> {
  await getAppKeyValueStorage().removeItem(key);
}
