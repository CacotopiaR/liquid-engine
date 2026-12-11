/**
 * AsyncStorage 适配器 —— 真机上的离线持久化。
 *
 * 除了单个键的读写，还提供 `setMany()`：把多个键**一次**写下去。
 * 导入配方库要同时改四张表，分四次写会在中途失败时留下
 * 「原料是新的、配方还是旧的」这种不一致状态，而且不会报错。
 *
 * 关于原子性的事实依据（不是推测）：
 * `@react-native-async-storage/async-storage` 1.23.1 的 Android 实现
 * `AsyncStorageModule.java` 里，`multiSet` 全程包在
 * `beginTransaction` / `setTransactionSuccessful` / `endTransaction` 之中。
 * 项目 `gradle.properties` 的 `newArchEnabled=false`，走的是这条 classic 路径。
 *
 * 但这条保证只在**真原生**上成立：
 *   - 没装 AsyncStorage（Expo Go / web）→ 内存兜底，`setMany` 是同步批量，天然原子
 *   - 装上但跑在 web 上 → 空 shim，不声明能力（见 canCommitAtomically）
 */

import type { KeyValueStore } from '@liquid/state';

interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiSet?(pairs: [string, string][]): Promise<void>;
}

let asyncStorage: AsyncStorageLike | null = null;

try {
  // 故意用 require 而非 import：AsyncStorage 可能根本没装，
  // 顶层 import 会让整个 App 在没装时直接崩掉，而这里要能优雅降级。
  asyncStorage = require('@react-native-async-storage/async-storage').default as AsyncStorageLike;
} catch {
  asyncStorage = null;
}

const sharedMemoryFallback = new Map<string, string>();

export async function readStorageKey(key: string): Promise<string | null> {
  if (asyncStorage) return asyncStorage.getItem(key);
  return sharedMemoryFallback.get(key) ?? null;
}

export async function writeStorageKey(key: string, value: string): Promise<void> {
  if (asyncStorage) {
    await asyncStorage.setItem(key, value);
    return;
  }
  sharedMemoryFallback.set(key, value);
}

export async function removeStorageKey(key: string): Promise<void> {
  if (asyncStorage) {
    await asyncStorage.removeItem(key);
    return;
  }
  sharedMemoryFallback.delete(key);
}

export class AsyncStorageAdapter implements KeyValueStore {
  private readonly fallback = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    if (asyncStorage) return asyncStorage.getItem(key);
    return this.fallback.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    if (asyncStorage) {
      await asyncStorage.setItem(key, value);
      return;
    }
    this.fallback.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    if (asyncStorage) {
      await asyncStorage.removeItem(key);
      return;
    }
    this.fallback.delete(key);
  }

  /**
   * 多个键一次写入 —— 导入的四张表靠它保证「全写或不写」。
   *
   * 两条硬要求：
   *   1. 必须走原生的 `multiSet`（单次调用 = 单次事务），**不能循环 setItem**。
   *      循环就等于四次独立写入，事务保证一点不剩，只是看起来像原子的。
   *   2. 错误必须**原样抛出去**。吞掉或包装成别的东西会让上层以为写成功了，
   *      于是内存更新了、磁盘没有 —— 重启后数据凭空消失。
   */
  async setMany(entries: readonly (readonly [string, string])[]): Promise<void> {
    if (entries.length === 0) return;

    // 有真原生：一次 multiSet，Android 侧在事务里
    if (asyncStorage && typeof asyncStorage.multiSet === 'function') {
      // 复制成可变数组：某些原生实现会就地修改传进去的数组
      const pairs: [string, string][] = entries.map(([k, v]) => [k, v]);
      // 不 catch —— 让错误带原始堆栈往上走
      await asyncStorage.multiSet(pairs);
      return;
    }

    // 装上了但没有 multiSet：这个版本的接口不完整，不能假装原子
    if (asyncStorage) {
      throw new Error('当前存储版本不支持批量写入，无法安全导入。');
    }

    // 没装 AsyncStorage：内存兜底。Map 写入是同步的，
    // 校验全部通过后才逐个写入，中途不会让出事件循环，所以整体是原子的。
    for (const [k, v] of entries) {
      if (typeof k !== 'string' || typeof v !== 'string') {
        throw new Error('批量写入的键和值都必须是字符串。');
      }
    }
    for (const [k, v] of entries) {
      this.fallback.set(k, v);
    }
  }
}

/** 当前是否有真持久化 */
export function hasPersistentStorage(): boolean {
  return asyncStorage !== null;
}

/**
 * 当前是否能做原子批量提交。
 *
 * 不声明能力时，导入会被明确拒绝（而不是偷偷降级成四次写入）。
 * 这里返回 false 意味着「别让用户导入」，不是「可以凑合」。
 */
export function canCommitAtomically(): boolean {
  if (!asyncStorage) return true; // 内存兜底是同步批量，天然原子
  return typeof asyncStorage.multiSet === 'function';
}
