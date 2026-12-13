/**
 * 基于 SQLite `kv_store` 表的轻量键值存储适配器（T2-2）。
 *
 * 特点：
 *   1. 无 Android AsyncStorage 6MB CursorWindow 上限，支持 WAL 并发读写。
 *   2. `setMany` 与 `removeMany` 包裹在单次 SQLite 事务中，具备真正的原子批量提交语义。
 *   3. 面向主题偏好、筛选态、AI 非敏感配置、离线草稿与非敏元信息；
 *      LLM API Key 严禁写入本适配器（由 `secretStorage.ts` 独占原生 Keystore / 内存兜底）。
 */

import type {
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
} from '@liquid/types';
import type { SqliteDriver } from './driver';
import { initializeSqliteSchema } from './schema';

export class SqliteKeyValueAdapter implements KeyValueStorageAdapter {
  private initPromise: Promise<void> | null = null;

  constructor(private readonly driver: SqliteDriver) {}

  get capabilities(): KeyValueStorageCapabilities {
    return {
      driver: 'sqlite-kv',
      persistent: this.driver.persistent,
      atomicBatch: true,
    };
  }

  private async ensureReady(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = initializeSqliteSchema(this.driver).then(() => undefined);
    }
    await this.initPromise;
  }

  async getItem(key: string): Promise<string | null> {
    await this.ensureReady();
    const row = await this.driver.getFirst<{ value: string }>(
      'SELECT value FROM kv_store WHERE key = ? LIMIT 1',
      [key],
    );
    return row ? row.value : null;
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.ensureReady();
    const now = new Date().toISOString();
    await this.driver.run(
      `INSERT INTO kv_store (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, now],
    );
  }

  async removeItem(key: string): Promise<void> {
    await this.ensureReady();
    await this.driver.run('DELETE FROM kv_store WHERE key = ?', [key]);
  }

  async getMany(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    await this.ensureReady();
    const out = new Map<string, string | null>();
    if (keys.length === 0) return out;
    for (const k of keys) {
      out.set(k, null);
    }

    const placeholders = keys.map(() => '?').join(', ');
    const rows = await this.driver.getAll<{ key: string; value: string }>(
      `SELECT key, value FROM kv_store WHERE key IN (${placeholders})`,
      [...keys],
    );
    for (const row of rows) {
      out.set(row.key, row.value);
    }
    return out;
  }

  async setMany(entries: readonly (readonly [string, string])[]): Promise<void> {
    if (entries.length === 0) return;
    for (const [k, v] of entries) {
      if (typeof k !== 'string' || typeof v !== 'string') {
        throw new Error('批量写入的键和值都必须是字符串。');
      }
    }
    await this.ensureReady();
    const now = new Date().toISOString();
    await this.driver.withTransaction(async (tx) => {
      for (const [key, value] of entries) {
        await tx.run(
          `INSERT INTO kv_store (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [key, value, now],
        );
      }
    });
  }

  async removeMany(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.ensureReady();
    await this.driver.withTransaction(async (tx) => {
      for (const key of keys) {
        await tx.run('DELETE FROM kv_store WHERE key = ?', [key]);
      }
    });
  }

  async getAllKeys(): Promise<string[]> {
    await this.ensureReady();
    const rows = await this.driver.getAll<{ key: string }>('SELECT key FROM kv_store ORDER BY key ASC');
    return rows.map((r) => r.key);
  }
}
