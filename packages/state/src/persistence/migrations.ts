/**
 * 数据库幂等、非破坏性迁移模块（Schema v1 → v2 → v3）。
 *
 * 版本演进：
 *   - v1 → v2：为存量配方回填多版本谱系字段（familyId / parentRecipeId / versionLabel / variantType / isCanonical）
 *   - v2 → v3：为存量原料无损迁移至两级专业分类（category: IngredientCategory + subCategory: IngredientSubCategory）
 *
 * 底层存储说明：
 *   - Android 端通过 AsyncStorageAdapter 调用原生 `multiSet`（底层包裹于 Android SQLite 事务），
 *     因此优先通过 `store.setMany` 一次性原子提交迁移后的配方表、原料表与版本号。
 *   - 若适配器不支持 `setMany`，则按「先写数据、后升版本号」顺序落盘，确保中途异常中断后
 *     下次启动可安全重入并幂等完成。
 */

import type { Ingredient, Recipe } from '@liquid/types';
import { normalizeIngredientTaxonomy, normalizeRecipeVariants } from '@liquid/core';
import type { KeyValueStore } from './database';

/** 当前持久化数据结构版本：v3 新增原料两级专业分类与储存条件 */
export const SCHEMA_VERSION = 3;

export const STORAGE_MIGRATION_KEYS = {
  ingredients: 'liquid.ingredients.v1',
  recipes: 'liquid.recipes.v1',
  schemaVersion: 'liquid.schema.v1',
} as const;

export interface DatabaseMigrationReport {
  fromVersion: number;
  toVersion: number;
  /** 本次迁移补齐的配方条数（v1 → v2） */
  migratedCount: number;
  /** 本次迁移规范化的原料条数（v2 → v3） */
  migratedIngredientCount: number;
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
 * 幂等、非破坏性地将存量配方与原料迁移至最新 Schema 版本（v3）。
 *
 * 规则：
 *   1. 配方（v1 → v2）：已具备用户自定义版本字段的配方原样保留，缺省项自动回填家族与主版本标记。
 *   2. 原料（v2 → v3）：已具备合法规范两级分类的原料原样保留；旧版扁平分类与缺失子类按确定性规则无损映射，
 *      保留全部用户自定义理化参数、标签、备注与 SOP 引用。
 *   3. 已在 v3 且无缺省字段时零写入短路返回。
 */
export async function migrateDatabaseToLatest(
  store: KeyValueStore,
  currentRecipes: readonly Recipe[],
  currentIngredients: readonly Ingredient[] = [],
): Promise<DatabaseMigrationReport & { recipes: Recipe[]; ingredients: Ingredient[] }> {
  const fromVersion = await readStoredSchemaVersion(store);
  const { recipes: normalizedRecipes, changedCount: recipeChanged } =
    normalizeRecipeVariants(currentRecipes);
  const { ingredients: normalizedIngredients, changedCount: ingredientChanged } =
    normalizeIngredientTaxonomy(currentIngredients);
  const needsVersionBump = fromVersion < SCHEMA_VERSION;

  if (recipeChanged === 0 && ingredientChanged === 0 && !needsVersionBump) {
    return {
      fromVersion,
      toVersion: fromVersion,
      migratedCount: 0,
      migratedIngredientCount: 0,
      performedWrite: false,
      recipes: normalizedRecipes,
      ingredients: normalizedIngredients,
    };
  }

  const targetVersion = Math.max(fromVersion, SCHEMA_VERSION);
  const entries: [string, string][] = [];
  if (recipeChanged > 0) {
    entries.push([STORAGE_MIGRATION_KEYS.recipes, JSON.stringify(normalizedRecipes)]);
  }
  if (ingredientChanged > 0) {
    entries.push([STORAGE_MIGRATION_KEYS.ingredients, JSON.stringify(normalizedIngredients)]);
  }
  entries.push([STORAGE_MIGRATION_KEYS.schemaVersion, JSON.stringify(targetVersion)]);

  if (typeof store.setMany === 'function' && store.capabilities?.atomicBatch !== false) {
    await store.setMany(entries);
  } else {
    for (const [k, v] of entries) {
      await store.setItem(k, v);
    }
  }

  return {
    fromVersion,
    toVersion: targetVersion,
    migratedCount: recipeChanged,
    migratedIngredientCount: ingredientChanged,
    performedWrite: true,
    recipes: normalizedRecipes,
    ingredients: normalizedIngredients,
  };
}
