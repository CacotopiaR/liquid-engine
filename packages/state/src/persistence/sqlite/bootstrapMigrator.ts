/**
 * 幂等、带事务校验的热迁移引导器（Bootstrap Migrator：Legacy AsyncStorage -> SQLite + SQLite KV）。
 *
 * 强一致不变量：
 *   1. 启动检查 `storage_meta.storage_version`：若已 >= 2 则零写入直接短路返回。
 *   2. 检测到旧 AsyncStorage 数据时，在**单个 SQLite 独占事务**内完成全部业务表、FTS5 索引、
 *      元信息键与非敏感偏好 KV 的迁入。
 *   3. 提交前在**同一事务内逐表读回校验**记录条数与核心业务字段 100% 一致；任意不一致立刻抛出
 *      `StorageMigrationVerificationError` 触发全量回滚。
 *   4. 校验 100% 通过后才在同一事务中写入 `storage_version = '2'`；
 *      **绝不物理删除旧 AsyncStorage 数据**，保留作为只读兜底备份。
 *   5. 安全红线：迁移 `liquid.ai-config.v1` 时强制剥离任何残留 `apiKey` 字段，且严禁读取或迁移
 *      `liquid.llm.api_key.v1` —— LLM 凭证永远只留在原生 Keystore（`secretStorage.ts`）。
 */

import type {
  AromaTagDefinition,
  BatchHistoryEntry,
  Ingredient,
  KeyValueStorageAdapter,
  Recipe,
  RecipeCategory,
} from '@liquid/types';
import { LEGACY_STORAGE_KEYS } from '../database';
import type { SqliteExecutor } from './driver';
import { SQLITE_META_KEYS, STORAGE_ENGINE_VERSION } from './schema';
import {
  replaceShelfRows,
  SqliteDocumentRepositoryAdapter,
  upsertAromaTagRow,
  upsertBatchRow,
  upsertCategoryRow,
  upsertIngredientRow,
  upsertRecipeRow,
  writeMetaRow,
} from './SqliteDocumentRepositoryAdapter';

/** 允许随存储升级迁入新 KV 层的非敏感应用偏好键 */
export const DEFAULT_MIGRATABLE_KV_KEYS = [
  'liquid.themeMode.v1',
  'liquid.ai-config.v1',
  'liquid.feedback-drafts.v1',
] as const;

const AI_CONFIG_KEY = 'liquid.ai-config.v1';

export class StorageMigrationVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageMigrationVerificationError';
  }
}

export interface StorageMigrationCounts {
  readonly ingredients: number;
  readonly recipes: number;
  readonly recipeCategories: number;
  readonly aromaTags: number;
  readonly shelf: number;
  readonly batches: number;
  readonly kvKeys: number;
}

export interface StorageBootstrapMigrationReport {
  readonly status: 'already_migrated' | 'fresh_install' | 'migrated';
  readonly storageVersion: number;
  readonly counts: StorageMigrationCounts;
  readonly verified: boolean;
  readonly legacyPreserved: boolean;
}

export interface BootstrapMigrationOptions {
  /** 额外需要迁移的非敏感 KV 键（禁止含密钥键） */
  readonly extraKvKeys?: readonly string[];
  /** 仅限单测故障注入：写入完成、校验与提交前触发（用于模拟断电/异常回滚与幂等重试） */
  readonly __onBeforeVerifyForTests?: (tx: SqliteExecutor) => Promise<void>;
}

const ZERO_COUNTS: StorageMigrationCounts = {
  ingredients: 0,
  recipes: 0,
  recipeCategories: 0,
  aromaTags: 0,
  shelf: 0,
  batches: 0,
  kvKeys: 0,
};

function parseJsonArray<T>(raw: string | null): T[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id.length > 0) {
      map.set(item.id, item);
    }
  }
  return [...map.values()];
}

function dedupeOrderedStrings(items: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string' || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function isForbiddenSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.includes('api_key') || lower.includes('apikey') || lower.includes('secret');
}

/**
 * 清洗待迁入 SQLite KV 的 `liquid.ai-config.v1`：显式剥离任何 `apiKey` 字段，
 * 确保明文密钥绝不进入 SQLite。旧 AsyncStorage 原值保持不动供 `loadAiConfig()` 走 Keystore 迁移。
 */
function sanitizeAiConfigForKvMigration(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'apiKey' || k.toLowerCase().includes('apikey') || k.toLowerCase().includes('secret')) {
        continue;
      }
      sanitized[k] = v;
    }
    return JSON.stringify(sanitized);
  } catch {
    return null;
  }
}

async function readLegacyBatch(
  legacy: KeyValueStorageAdapter,
  keys: readonly string[],
): Promise<Map<string, string | null>> {
  if (typeof legacy.getMany === 'function') {
    const map = await legacy.getMany(keys);
    return new Map(map.entries());
  }
  const out = new Map<string, string | null>();
  for (const k of keys) {
    out.set(k, await legacy.getItem(k));
  }
  return out;
}

async function verifyMigratedDataInTransaction(
  tx: SqliteExecutor,
  expected: {
    ingredients: readonly Ingredient[];
    recipes: readonly Recipe[];
    recipeCategories: readonly RecipeCategory[];
    aromaTags: readonly AromaTagDefinition[];
    shelf: readonly string[];
    batches: readonly BatchHistoryEntry[];
    kvEntries: readonly (readonly [string, string])[];
  },
): Promise<void> {
  // 1. 逐表校验记录条数
  const checkCount = async (table: string, want: number): Promise<void> => {
    const row = await tx.getFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${table}`);
    const actual = Number(row?.cnt ?? -1);
    if (actual !== want) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：表 ${table} 条数不一致（expected=${want}, actual=${actual}）`,
      );
    }
  };

  await checkCount('ingredients', expected.ingredients.length);
  await checkCount('recipes', expected.recipes.length);
  await checkCount('recipe_categories', expected.recipeCategories.length);
  await checkCount('aroma_tags', expected.aromaTags.length);
  await checkCount('shelf', expected.shelf.length);
  await checkCount('batches', expected.batches.length);

  // 2. 逐表校验核心业务字段 100% 一致
  const ingRows = await tx.getAll<{ id: string; payload_json: string }>(
    'SELECT id, payload_json FROM ingredients',
  );
  const ingMap = new Map<string, Ingredient>();
  for (const r of ingRows) {
    ingMap.set(r.id, JSON.parse(r.payload_json) as Ingredient);
  }
  for (const src of expected.ingredients) {
    const dst = ingMap.get(src.id);
    if (
      !dst ||
      dst.name !== src.name ||
      dst.category !== src.category ||
      dst.abv !== src.abv ||
      dst.brix !== src.brix ||
      dst.ta !== src.ta ||
      dst.density !== src.density
    ) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：原料 ${src.id} 核心字段不一致`,
      );
    }
  }

  const recRows = await tx.getAll<{ id: string; payload_json: string }>(
    'SELECT id, payload_json FROM recipes',
  );
  const recMap = new Map<string, Recipe>();
  for (const r of recRows) {
    recMap.set(r.id, JSON.parse(r.payload_json) as Recipe);
  }
  for (const src of expected.recipes) {
    const dst = recMap.get(src.id);
    if (
      !dst ||
      dst.name !== src.name ||
      dst.technique !== src.technique ||
      dst.lines.length !== src.lines.length ||
      (dst.categoryId ?? null) !== (src.categoryId ?? null)
    ) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：配方 ${src.id} 核心字段不一致`,
      );
    }
  }

  const catRows = await tx.getAll<{ id: string; payload_json: string }>(
    'SELECT id, payload_json FROM recipe_categories',
  );
  const catMap = new Map<string, RecipeCategory>();
  for (const r of catRows) {
    catMap.set(r.id, JSON.parse(r.payload_json) as RecipeCategory);
  }
  for (const src of expected.recipeCategories) {
    const dst = catMap.get(src.id);
    if (!dst || dst.name !== src.name || dst.kind !== src.kind || dst.order !== src.order) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：配方分类 ${src.id} 核心字段不一致`,
      );
    }
  }

  const tagRows = await tx.getAll<{ id: string; payload_json: string }>(
    'SELECT id, payload_json FROM aroma_tags',
  );
  const tagMap = new Map<string, AromaTagDefinition>();
  for (const r of tagRows) {
    tagMap.set(r.id, JSON.parse(r.payload_json) as AromaTagDefinition);
  }
  for (const src of expected.aromaTags) {
    const dst = tagMap.get(src.id);
    if (!dst || dst.zh !== src.zh || dst.en !== src.en || dst.family !== src.family) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：自定义芳香标签 ${src.id} 核心字段不一致`,
      );
    }
  }

  const shelfRows = await tx.getAll<{ ingredient_id: string }>(
    'SELECT ingredient_id FROM shelf ORDER BY sort_order ASC',
  );
  const actualShelf = shelfRows.map((r) => r.ingredient_id);
  if (
    actualShelf.length !== expected.shelf.length ||
    actualShelf.some((id, idx) => id !== expected.shelf[idx])
  ) {
    throw new StorageMigrationVerificationError('迁移校验失败：本店酒架顺序或条目不一致');
  }

  const batchRows = await tx.getAll<{ id: string; payload_json: string }>(
    'SELECT id, payload_json FROM batches',
  );
  const batchMap = new Map<string, BatchHistoryEntry>();
  for (const r of batchRows) {
    batchMap.set(r.id, JSON.parse(r.payload_json) as BatchHistoryEntry);
  }
  for (const src of expected.batches) {
    const dst = batchMap.get(src.id);
    if (
      !dst ||
      dst.recipeId !== src.recipeId ||
      dst.createdAt !== src.createdAt ||
      dst.totalBatchWeightG !== src.totalBatchWeightG
    ) {
      throw new StorageMigrationVerificationError(
        `迁移校验失败：批次历史 ${src.id} 核心字段不一致`,
      );
    }
  }

  // 3. 校验迁移后的非敏感 KV 键一致且绝不含明文 apiKey
  for (const [k, expectedVal] of expected.kvEntries) {
    const row = await tx.getFirst<{ value: string }>(
      'SELECT value FROM kv_store WHERE key = ? LIMIT 1',
      [k],
    );
    if (!row || row.value !== expectedVal) {
      throw new StorageMigrationVerificationError(`迁移校验失败：KV 键 ${k} 内容不一致`);
    }
    if (k === AI_CONFIG_KEY && row.value.includes('apiKey')) {
      throw new StorageMigrationVerificationError('安全校验失败：KV 迁移中检测到未剥离的 apiKey');
    }
  }
}

/**
 * 执行启动热迁移引导（幂等、单事务原子校验、旧 AsyncStorage 保留只读兜底）。
 */
export async function migrateLegacyAsyncStorageToSqlite(
  legacyKv: KeyValueStorageAdapter,
  sqliteDb: SqliteDocumentRepositoryAdapter,
  options: BootstrapMigrationOptions = {},
): Promise<StorageBootstrapMigrationReport> {
  await sqliteDb.ensureReady();

  // 1. 启动短路检查：已完成 v2 迁移则直接返回
  const rawStorageVersion = await sqliteDb.getMeta(SQLITE_META_KEYS.storageVersion);
  const currentVersion = rawStorageVersion ? Number.parseInt(rawStorageVersion, 10) : 0;
  if (Number.isInteger(currentVersion) && currentVersion >= STORAGE_ENGINE_VERSION) {
    return {
      status: 'already_migrated',
      storageVersion: currentVersion,
      counts: ZERO_COUNTS,
      verified: true,
      legacyPreserved: true,
    };
  }

  // 2. 读取旧 AsyncStorage 全部业务键 + 允许迁移的非敏感 KV 键
  const legacyDocKeys = Object.values(LEGACY_STORAGE_KEYS);
  const kvKeys = [
    ...new Set([
      ...DEFAULT_MIGRATABLE_KV_KEYS,
      ...(options.extraKvKeys ?? []).filter((k) => !isForbiddenSecretKey(k)),
    ]),
  ];
  const rawMap = await readLegacyBatch(legacyKv, [...legacyDocKeys, ...kvKeys]);

  const hasAnyLegacyDocKey = legacyDocKeys.some((k) => rawMap.get(k) !== null);
  const kvEntries: [string, string][] = [];
  for (const k of kvKeys) {
    if (isForbiddenSecretKey(k)) continue;
    const val = rawMap.get(k);
    if (val === null || val === undefined) continue;
    if (k === AI_CONFIG_KEY) {
      const sanitized = sanitizeAiConfigForKvMigration(val);
      if (sanitized !== null) {
        kvEntries.push([k, sanitized]);
      }
      continue;
    }
    kvEntries.push([k, val]);
  }

  // 全新安装（旧 AsyncStorage 无任何数据）：直接标记 storage_version=2
  if (!hasAnyLegacyDocKey && kvEntries.length === 0) {
    await sqliteDb.setMeta(SQLITE_META_KEYS.storageVersion, String(STORAGE_ENGINE_VERSION));
    return {
      status: 'fresh_install',
      storageVersion: STORAGE_ENGINE_VERSION,
      counts: ZERO_COUNTS,
      verified: true,
      legacyPreserved: true,
    };
  }

  const ingredients = dedupeById(
    parseJsonArray<Ingredient>(rawMap.get(LEGACY_STORAGE_KEYS.ingredients) ?? null),
  );
  const recipes = dedupeById(
    parseJsonArray<Recipe>(rawMap.get(LEGACY_STORAGE_KEYS.recipes) ?? null),
  );
  const recipeCategories = dedupeById(
    parseJsonArray<RecipeCategory>(rawMap.get(LEGACY_STORAGE_KEYS.recipeCategories) ?? null),
  );
  const aromaTags = dedupeById(
    parseJsonArray<AromaTagDefinition>(rawMap.get(LEGACY_STORAGE_KEYS.aromaTags) ?? null),
  );
  const shelf = dedupeOrderedStrings(
    parseJsonArray<unknown>(rawMap.get(LEGACY_STORAGE_KEYS.shelf) ?? null),
  );
  const batches = dedupeById(
    parseJsonArray<BatchHistoryEntry>(rawMap.get(LEGACY_STORAGE_KEYS.batches) ?? null),
  );

  const legacySeeded = rawMap.get(LEGACY_STORAGE_KEYS.seeded);
  const legacySeededIds = rawMap.get(LEGACY_STORAGE_KEYS.seededIngredientIds);
  const legacySchemaVersion = rawMap.get(LEGACY_STORAGE_KEYS.schemaVersion);

  const fts5Enabled = sqliteDb.capabilities.fullTextSearch;
  const customTagMap = new Map<string, AromaTagDefinition>(
    aromaTags.map((t) => [t.id, { ...t, isCustom: true }]),
  );
  const ingredientNames = new Map<string, string>(ingredients.map((i) => [i.id, i.name]));
  const now = new Date().toISOString();

  const counts: StorageMigrationCounts = {
    ingredients: ingredients.length,
    recipes: recipes.length,
    recipeCategories: recipeCategories.length,
    aromaTags: aromaTags.length,
    shelf: shelf.length,
    batches: batches.length,
    kvKeys: kvEntries.length,
  };

  // 3. 单事务迁入 + 事务内 100% 校验 + 校验通过后再标记 storage_version=2
  const driver = sqliteDb.getDriver();
  await driver.withTransaction(async (tx) => {
    await tx.run('DELETE FROM ingredients');
    await tx.run('DELETE FROM recipes');
    await tx.run('DELETE FROM recipe_categories');
    await tx.run('DELETE FROM aroma_tags');
    await tx.run('DELETE FROM shelf');
    await tx.run('DELETE FROM batches');
    if (fts5Enabled) {
      await tx.run('DELETE FROM ingredients_fts');
      await tx.run('DELETE FROM recipes_fts');
    }

    for (const tag of aromaTags) {
      await upsertAromaTagRow(tx, tag, now);
    }
    for (const cat of recipeCategories) {
      await upsertCategoryRow(tx, cat, now);
    }
    for (const ing of ingredients) {
      await upsertIngredientRow(tx, ing, now, fts5Enabled, customTagMap);
    }
    for (const rec of recipes) {
      await upsertRecipeRow(tx, rec, now, fts5Enabled, ingredientNames, customTagMap);
    }
    await replaceShelfRows(tx, shelf, now);
    for (const batch of batches) {
      await upsertBatchRow(tx, batch, now);
    }

    for (const [k, v] of kvEntries) {
      await tx.run(
        `INSERT INTO kv_store (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [k, v, now],
      );
    }

    if (legacySeeded === '1') {
      await writeMetaRow(tx, SQLITE_META_KEYS.seeded, '1', now);
    }
    if (legacySeededIds !== null && legacySeededIds !== undefined) {
      await writeMetaRow(tx, SQLITE_META_KEYS.seededIngredientIds, legacySeededIds, now);
    }
    if (legacySchemaVersion !== null && legacySchemaVersion !== undefined) {
      await writeMetaRow(tx, SQLITE_META_KEYS.schemaVersion, legacySchemaVersion, now);
    }

    if (options.__onBeforeVerifyForTests) {
      await options.__onBeforeVerifyForTests(tx);
    }

    await verifyMigratedDataInTransaction(tx, {
      ingredients,
      recipes,
      recipeCategories,
      aromaTags,
      shelf,
      batches,
      kvEntries,
    });

    await writeMetaRow(
      tx,
      SQLITE_META_KEYS.migrationReport,
      JSON.stringify({ migratedAt: now, counts }),
      now,
    );
    await writeMetaRow(tx, SQLITE_META_KEYS.storageVersion, String(STORAGE_ENGINE_VERSION), now);
  });

  // 4. 严禁物理删除旧 AsyncStorage 数据：保留作为只读兜底备份
  return {
    status: 'migrated',
    storageVersion: STORAGE_ENGINE_VERSION,
    counts,
    verified: true,
    legacyPreserved: true,
  };
}
