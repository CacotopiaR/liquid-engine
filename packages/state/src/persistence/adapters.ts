/**
 * `@liquid/state` 持久化适配器注册中心（Dependency Injection Registry）。
 *
 * 职责：
 *   1. 将上层业务代码与底层存储驱动彻底解耦：
 *      - `KeyValueStorageAdapter`：主题偏好、筛选态、AI 非敏感配置、离线草稿、内部元信息键；
 *      - `DocumentRepositoryAdapter`：配方、原料、分类、芳香标签、酒架、Pre-batch 历史、自制 SOP。
 *   2. 移动端应用启动时注入具体平台驱动（T2-1 为 LegacyAsyncStorageAdapter + KeyValueDatabase，
 *      T2-2 平滑切换为 MMKV + SQLite FTS5，业务与状态层零改动）。
 *   3. Node 单元测试与 SSR 无需手动注册即可自动回退至进程内 `MemoryKeyValueAdapter`。
 *
 * 安全红线：LLM API Key 等高敏凭证禁止注册或写入本模块的 KV / Document 适配器。
 */

import type {
  DocumentRepositoryAdapter,
  DocumentRepositoryCapabilities,
  DocumentRepositoryDriver,
  DocumentSearchQuery,
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
  KeyValueStorageDriver,
  StorageAdapterBundle,
} from '@liquid/types';
import {
  KeyValueDatabase,
  MemoryKeyValueAdapter,
  resolveKeyValueCapabilities,
  supportsAtomicBatch,
} from './database';

export type {
  DocumentRepositoryAdapter,
  DocumentRepositoryCapabilities,
  DocumentRepositoryDriver,
  DocumentSearchQuery,
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
  KeyValueStorageDriver,
  StorageAdapterBundle,
};

export { resolveKeyValueCapabilities, supportsAtomicBatch };

let registeredKvAdapter: KeyValueStorageAdapter | null = null;
let registeredDocumentAdapter: DocumentRepositoryAdapter | null = null;
let defaultFallbackKvAdapter: MemoryKeyValueAdapter | null = null;

function getDefaultFallbackKvAdapter(): MemoryKeyValueAdapter {
  if (!defaultFallbackKvAdapter) {
    defaultFallbackKvAdapter = new MemoryKeyValueAdapter();
  }
  return defaultFallbackKvAdapter;
}

/**
 * 创建一套纯内存的适配器组合（用于 Node 单测、SSR 或无持久化降级）。
 */
export function createMemoryStorageAdapters(): StorageAdapterBundle {
  const kv = new MemoryKeyValueAdapter();
  const documents = new KeyValueDatabase(kv);
  return { kv, documents };
}

/** 注册轻量键值存储适配器 */
export function registerKeyValueAdapter(adapter: KeyValueStorageAdapter): void {
  registeredKvAdapter = adapter;
}

/** 注册结构化文档仓储适配器 */
export function registerDocumentRepositoryAdapter(adapter: DocumentRepositoryAdapter): void {
  registeredDocumentAdapter = adapter;
}

/** 一次性注册 KV 与文档仓储适配器（支持局部更新） */
export function registerStorageAdapters(bundle: Partial<StorageAdapterBundle>): void {
  if (bundle.kv !== undefined) {
    registeredKvAdapter = bundle.kv;
  }
  if (bundle.documents !== undefined) {
    registeredDocumentAdapter = bundle.documents;
  }
}

/** 获取当前已注册的 KV 适配器；未注册时回退至默认进程内存适配器 */
export function getKeyValueAdapter(): KeyValueStorageAdapter {
  return registeredKvAdapter ?? getDefaultFallbackKvAdapter();
}

/** 获取当前已注册的文档仓储适配器；未注册时返回 null */
export function getDocumentRepositoryAdapter(): DocumentRepositoryAdapter | null {
  return registeredDocumentAdapter;
}

/** 是否已显式注册 KV 适配器 */
export function hasRegisteredKeyValueAdapter(): boolean {
  return registeredKvAdapter !== null;
}

/** 重置已注册适配器与默认内存兜底（测试隔离专用） */
export function resetStorageAdapters(): void {
  registeredKvAdapter = null;
  registeredDocumentAdapter = null;
  defaultFallbackKvAdapter = null;
}
