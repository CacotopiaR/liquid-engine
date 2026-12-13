/**
 * 可选 MMKV 轻量键值适配器壳层（T2-2 架构预留）。
 *
 * 背景：
 *   当前仓库锁定 Expo SDK 52 / React Native 0.76.5 / `newArchEnabled=false`（Old Architecture），
 *   主路径采用 `expo-sqlite`（`SqliteKeyValueAdapter` + `SqliteDocumentRepositoryAdapter`）实现
 *   零 CMake 风险的原生持久化。未来开启 New Architecture 并引入 `react-native-mmkv` v3+ 时，
 *   仅需在 `localStorage.ts` 注入本适配器，无需改动任何业务或状态层代码。
 *
 * 安全红线：LLM API Key 严禁写入本适配器（由 `secretStorage.ts` 独占原生 Keystore / 内存兜底）。
 */

import type {
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
} from '@liquid/state';

export interface MmkvInstanceLike {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  getAllKeys(): string[];
}

export class MmkvKeyValueAdapter implements KeyValueStorageAdapter {
  readonly capabilities: KeyValueStorageCapabilities = {
    driver: 'mmkv',
    persistent: true,
    atomicBatch: false,
  };

  constructor(private readonly mmkv: MmkvInstanceLike) {}

  async getItem(key: string): Promise<string | null> {
    const val = this.mmkv.getString(key);
    return val === undefined ? null : val;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.mmkv.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.mmkv.delete(key);
  }

  async getMany(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    const out = new Map<string, string | null>();
    for (const key of keys) {
      const val = this.mmkv.getString(key);
      out.set(key, val === undefined ? null : val);
    }
    return out;
  }

  async removeMany(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this.mmkv.delete(key);
    }
  }

  async getAllKeys(): Promise<string[]> {
    return this.mmkv.getAllKeys();
  }
}
