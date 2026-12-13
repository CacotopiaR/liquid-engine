/**
 * Legacy AsyncStorage 适配器（T2-1 收拢实现，T2-2 热迁移阶段保留为只读兜底源）。
 *
 * 职责与原子性事实依据：
 *   1. 实现 `@liquid/state` 的 `KeyValueStorageAdapter` 契约，并显式声明 `capabilities`。
 *   2. `@react-native-async-storage/async-storage` 1.23.1 的 Android 实现
 *      `AsyncStorageModule.java` 中，`multiSet` 全程包裹在 SQLite 事务内
 *      （`beginTransaction` / `setTransactionSuccessful` / `endTransaction`），
 *      在 `newArchEnabled=false`（Old Architecture）下提供单次原子批量提交。
 *   3. Web 端或未安装原生模块时：
 *      - 未安装驱动 → 纯内存兜底（Map 同步批写，天然原子，`persistent: false`）
 *      - 安装驱动但缺少 `multiSet`（如部分 Web shim）→ 显式声明 `atomicBatch: false`，
 *        绝不伪造原子提交，`setMany` 会直接拒绝。
 *
 * 安全红线：LLM API Key 严禁写入本适配器（由 `secretStorage.ts` 独占处理）。
 */

import type {
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
} from '@liquid/state';

export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiGet?(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiSet?(pairs: [string, string][]): Promise<void>;
  multiRemove?(keys: readonly string[]): Promise<void>;
  getAllKeys?(): Promise<readonly string[]>;
}

let defaultAsyncStorageDriver: AsyncStorageLike | null = null;

try {
  // 故意用 require 而非顶层 import：无原生模块（Node 单测 / Expo Go）下可优雅降级为内存兜底。
  defaultAsyncStorageDriver = require('@react-native-async-storage/async-storage')
    .default as AsyncStorageLike;
} catch {
  defaultAsyncStorageDriver = null;
}

export function getDefaultAsyncStorageDriver(): AsyncStorageLike | null {
  return defaultAsyncStorageDriver;
}

export class LegacyAsyncStorageAdapter implements KeyValueStorageAdapter {
  private readonly driver: AsyncStorageLike | null;
  private readonly fallback = new Map<string, string>();

  constructor(driver?: AsyncStorageLike | null) {
    this.driver = driver === undefined ? defaultAsyncStorageDriver : driver;
  }

  get capabilities(): KeyValueStorageCapabilities {
    if (!this.driver) {
      return {
        driver: 'memory',
        persistent: false,
        atomicBatch: true,
      };
    }
    return {
      driver: 'async-storage',
      persistent: true,
      atomicBatch: typeof this.driver.multiSet === 'function',
    };
  }

  async getItem(key: string): Promise<string | null> {
    if (this.driver) return this.driver.getItem(key);
    return this.fallback.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    if (this.driver) {
      await this.driver.setItem(key, value);
      return;
    }
    this.fallback.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    if (this.driver) {
      await this.driver.removeItem(key);
      return;
    }
    this.fallback.delete(key);
  }

  async getMany(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    const result = new Map<string, string | null>();
    if (keys.length === 0) return result;

    if (this.driver && typeof this.driver.multiGet === 'function') {
      const pairs = await this.driver.multiGet([...keys]);
      for (const [k, v] of pairs) {
        result.set(k, v ?? null);
      }
      for (const k of keys) {
        if (!result.has(k)) {
          result.set(k, null);
        }
      }
      return result;
    }

    if (this.driver) {
      for (const key of keys) {
        result.set(key, await this.driver.getItem(key));
      }
      return result;
    }

    for (const key of keys) {
      result.set(key, this.fallback.get(key) ?? null);
    }
    return result;
  }

  /**
   * 原子批量写入 —— 仅走原生 `multiSet`（单事务）或纯内存同步批写；
   * 缺少 `multiSet` 时直接报错，绝不降级成循环 `setItem`。
   */
  async setMany(entries: readonly (readonly [string, string])[]): Promise<void> {
    if (entries.length === 0) return;

    if (this.driver && typeof this.driver.multiSet === 'function') {
      const pairs: [string, string][] = entries.map(([k, v]) => [k, v]);
      await this.driver.multiSet(pairs);
      return;
    }

    if (this.driver) {
      throw new Error('当前存储版本不支持批量写入，无法安全导入。');
    }

    for (const [k, v] of entries) {
      if (typeof k !== 'string' || typeof v !== 'string') {
        throw new Error('批量写入的键和值都必须是字符串。');
      }
    }
    for (const [k, v] of entries) {
      this.fallback.set(k, v);
    }
  }

  async removeMany(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;

    if (this.driver && typeof this.driver.multiRemove === 'function') {
      await this.driver.multiRemove([...keys]);
      return;
    }

    if (this.driver) {
      for (const key of keys) {
        await this.driver.removeItem(key);
      }
      return;
    }

    for (const key of keys) {
      this.fallback.delete(key);
    }
  }

  async getAllKeys(): Promise<string[]> {
    if (this.driver && typeof this.driver.getAllKeys === 'function') {
      return [...(await this.driver.getAllKeys())];
    }
    if (this.driver) {
      return [];
    }
    return [...this.fallback.keys()];
  }
}

/** 工厂函数：便于测试注入自定义 mock 驱动或切换纯内存模式 */
export function createLegacyAsyncStorageAdapter(
  driver?: AsyncStorageLike | null,
): LegacyAsyncStorageAdapter {
  return new LegacyAsyncStorageAdapter(driver);
}

/** 移动端默认 Legacy AsyncStorage 单例（供本地存储门面注册给 `@liquid/state`） */
export const legacyAsyncStorageAdapter = new LegacyAsyncStorageAdapter();
