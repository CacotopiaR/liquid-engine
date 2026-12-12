/**
 * 数据库幂等、非破坏性迁移模块（Schema v1 → v2）。
 *
 * 底层存储说明：
 *   - Android 端通过 AsyncStorageAdapter 调用原生 `multiSet`（底层包裹于 Android SQLite 事务），
 *     因此优先通过 `store.setMany` 一次性原子提交迁移后的配方表与版本号。
 *   - 若适配器不支持 `setMany`，则按「先写数据、后升版本号」顺序落盘，确保中途异常中断后
 *     下次启动可安全重入并幂等完成。
 */

import type { Recipe } from '@liquid/types';
import { normalizeRecipeVariants } from '@liquid/core';
import type { KeyValueStore } from './database';

/** 当前持久化数据结构版本：v2 新增多版本配方谱系字段 */
export const SCHEMA_VERSION = 2;

export const STORAGE_MIGRATION_KEYS = {
  recipes: 'liquid.recipes.v1',
  schemaVersion: 'liquid.schema.v1',
} as const;

export interface DatabaseMigrationReport {
  fromVersion: number;
  toVersion: number;
  migratedCount: number;
  performedWrite: boolean;
}

/** 读取当前持久化的 schema 版本号（缺失或损坏时视为 v1 存量库） */
export async function readStoredSchemaVersion(store: KeyValueStore): Promise<number> {
  const raw = await store.getItem(STORAGE_MIGRATION_KEYS.schemaVersion);
  if (raw === null) return 1;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'number' && Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
    return 1;
  } catch {
    return 1;
  }
}

/**
 * 幂等、非破坏性地将存量配方迁移至最新 Schema 版本（v2）。
 *
 * 规则：
 *   1. 若配方已具备用户自定义的 `familyId` / `parentRecipeId` / `versionLabel` / `variantType` / `isCanonical`，
 *      原样保留，绝不覆盖。
 *   2. 对缺少版本字段的存量配方，自动回填默认家族 ID、版本类型、版本标签与主版本标记（`isCanonical`）。
 *   3. 已在 v2 且无缺省字段时零写入短路返回。
 */
export async function migrateDatabaseToLatest(
  store: KeyValueStore,
  currentRecipes: readonly Recipe[],
): Promise<DatabaseMigrationReport & { recipes: Recipe[] }> {
  const fromVersion = await readStoredSchemaVersion(store);
  const { recipes: normalized, changedCount } = normalizeRecipeVariants(currentRecipes);
  const needsVersionBump = fromVersion < SCHEMA_VERSION;

  if (changedCount === 0 && !needsVersionBump) {
    return {
      fromVersion,
      toVersion: fromVersion,
      migratedCount: 0,
      performedWrite: false,
      recipes: normalized,
    };
  }

  const targetVersion = Math.max(fromVersion, SCHEMA_VERSION);
  const entries: [string, string][] = [];
  if (changedCount > 0) {
    entries.push([STORAGE_MIGRATION_KEYS.recipes, JSON.stringify(normalized)]);
  }
  entries.push([STORAGE_MIGRATION_KEYS.schemaVersion, JSON.stringify(targetVersion)]);

  if (typeof store.setMany === 'function') {
    await store.setMany(entries);
  } else {
    for (const [k, v] of entries) {
      await store.setItem(k, v);
    }
  }

  return {
    fromVersion,
    toVersion: targetVersion,
    migratedCount: changedCount,
    performedWrite: true,
    recipes: normalized,
  };
}
