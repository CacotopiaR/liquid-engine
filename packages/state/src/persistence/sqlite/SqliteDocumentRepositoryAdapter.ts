/**
 * SQLite（含 FTS5）结构化文档仓储适配器（T2-2）。
 *
 * 完整实现 `@liquid/types` 的 `DocumentRepositoryAdapter` 与 `LiquidDatabase` 契约：
 *   - 核心集合表：`ingredients`、`recipes`、`recipe_categories`、`aroma_tags`、`shelf`、`batches`、
 *     `sop_runs`、`snapshots`、`storage_meta`
 *   - 原子提交：`commitLibrary()` 在单次 SQLite 独占事务中替换四表并重建 FTS5 索引
 *   - 全文检索：`searchIngredients()` / `searchRecipes()` 优先命中 FTS5 虚拟表（中英文 + 品牌 + 78 芳香分子），
 *     在不支持 FTS5 的环境中自动降级为 SQL/内存检索无报错
 *   - 大数据量突破：无 Android AsyncStorage 6MB CursorWindow 限制，轻松承载 >10MB 与 500 配方 / 2,500+ 原料
 */

import type {
  AromaTagDefinition,
  AromaTagRepository,
  BatchHistoryEntry,
  BatchHistoryRepository,
  DocumentRepositoryAdapter,
  DocumentRepositoryCapabilities,
  DocumentSearchQuery,
  Ingredient,
  IngredientRepository,
  LibrarySnapshot,
  LibrarySnapshotRecord,
  LibrarySnapshotSummary,
  LiquidDatabase,
  Recipe,
  RecipeCategory,
  RecipeCategoryRepository,
  RecipeRepository,
  ShelfRepository,
} from '@liquid/types';
import { UNCATEGORIZED_ID } from '@liquid/types';
import {
  getBrandIngredients,
  getBrandSeedIds,
  normalizeIngredientTaxonomy,
  normalizeRecipeVariants,
  resolveRecipeFamilyId,
  SEED_INGREDIENTS,
  SEED_RECIPE_CATEGORIES,
  SEED_RECIPES,
} from '@liquid/core';
import { SCHEMA_VERSION, type DatabaseMigrationReport } from '../migrations';
import { toSnapshotSummary } from '../snapshots';
import type { SqlBindValue, SqliteDriver, SqliteExecutor } from './driver';
import {
  buildFtsMatchQuery,
  buildIngredientFtsRow,
  buildRecipeFtsRow,
  initializeSqliteSchema,
  SQLITE_META_KEYS,
} from './schema';

export interface SopRunRecord {
  id: string;
  recipeId: string;
  status: 'active' | 'completed' | 'aborted';
  startedAt: string;
  updatedAt: string;
  completedStepIndices?: number[];
  notes?: string;
}

export type { LibrarySnapshotRecord };

export interface SqliteDocumentRepositoryOptions {
  /** 仅用于测试验证无 FTS5 环境下的自动降级路径 */
  disableFts5?: boolean;
}

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function upsertIngredientRow(
  tx: SqliteExecutor,
  ingredient: Ingredient,
  now: string,
  fts5Enabled: boolean,
  customTagMap?: ReadonlyMap<string, AromaTagDefinition>,
): Promise<void> {
  await tx.run(
    `INSERT INTO ingredients (
       id, name, name_en, vendor, category, sub_category,
       is_custom, is_homemade, aroma_tags_text, updated_at, payload_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       name_en = excluded.name_en,
       vendor = excluded.vendor,
       category = excluded.category,
       sub_category = excluded.sub_category,
       is_custom = excluded.is_custom,
       is_homemade = excluded.is_homemade,
       aroma_tags_text = excluded.aroma_tags_text,
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json`,
    [
      ingredient.id,
      ingredient.name,
      ingredient.nameEn ?? '',
      ingredient.vendor ?? '',
      ingredient.category,
      ingredient.subCategory ?? '',
      ingredient.isCustom === true ? 1 : 0,
      ingredient.isHomemade === true ? 1 : 0,
      ingredient.aromaTags.join(' '),
      now,
      JSON.stringify(ingredient),
    ],
  );

  if (fts5Enabled) {
    const fts = buildIngredientFtsRow(ingredient, customTagMap);
    await tx.run('DELETE FROM ingredients_fts WHERE id = ?', [ingredient.id]);
    await tx.run(
      'INSERT INTO ingredients_fts (id, name_text, brand_text, tags_text, notes_text) VALUES (?, ?, ?, ?, ?)',
      [fts.id, fts.nameText, fts.brandText, fts.tagsText, fts.notesText],
    );
  }
}

async function upsertRecipeRow(
  tx: SqliteExecutor,
  recipe: Recipe,
  now: string,
  fts5Enabled: boolean,
  ingredientNames?: ReadonlyMap<string, string>,
  customTagMap?: ReadonlyMap<string, AromaTagDefinition>,
): Promise<void> {
  await tx.run(
    `INSERT INTO recipes (
       id, name, family_id, category_id, is_homemade, is_canonical,
       aroma_tags_text, updated_at, payload_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       family_id = excluded.family_id,
       category_id = excluded.category_id,
       is_homemade = excluded.is_homemade,
       is_canonical = excluded.is_canonical,
       aroma_tags_text = excluded.aroma_tags_text,
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json`,
    [
      recipe.id,
      recipe.name,
      resolveRecipeFamilyId(recipe),
      recipe.categoryId ?? null,
      recipe.isHomemadeComponent === true ? 1 : 0,
      recipe.isCanonical === false ? 0 : 1,
      (recipe.aromaTags ?? []).join(' '),
      now,
      JSON.stringify(recipe),
    ],
  );

  if (fts5Enabled) {
    const fts = buildRecipeFtsRow(recipe, ingredientNames, customTagMap);
    await tx.run('DELETE FROM recipes_fts WHERE id = ?', [recipe.id]);
    await tx.run(
      'INSERT INTO recipes_fts (id, name_text, tags_text, notes_text) VALUES (?, ?, ?, ?)',
      [fts.id, fts.nameText, fts.tagsText, fts.notesText],
    );
  }
}

async function upsertCategoryRow(
  tx: SqliteExecutor,
  category: RecipeCategory,
  now: string,
): Promise<void> {
  await tx.run(
    `INSERT INTO recipe_categories (id, name, kind, sort_order, updated_at, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       kind = excluded.kind,
       sort_order = excluded.sort_order,
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json`,
    [category.id, category.name, category.kind, category.order, now, JSON.stringify(category)],
  );
}

async function upsertAromaTagRow(
  tx: SqliteExecutor,
  tag: AromaTagDefinition,
  now: string,
): Promise<void> {
  const stored: AromaTagDefinition = { ...tag, isCustom: true };
  await tx.run(
    `INSERT INTO aroma_tags (id, zh, en, family, is_custom, updated_at, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       zh = excluded.zh,
       en = excluded.en,
       family = excluded.family,
       is_custom = excluded.is_custom,
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json`,
    [stored.id, stored.zh, stored.en, stored.family, 1, now, JSON.stringify(stored)],
  );
}

const INGREDIENT_BATCH_SIZE = 45;
const INGREDIENT_FTS_BATCH_SIZE = 80;
const RECIPE_BATCH_SIZE = 50;
const RECIPE_FTS_BATCH_SIZE = 100;
const SHELF_BATCH_SIZE = 150;

async function upsertIngredientRowsBatch(
  tx: SqliteExecutor,
  items: readonly Ingredient[],
  now: string,
  fts5Enabled: boolean,
  customTagMap?: ReadonlyMap<string, AromaTagDefinition>,
  replaceExistingFts = true,
): Promise<void> {
  if (items.length === 0) return;

  for (let start = 0; start < items.length; start += INGREDIENT_BATCH_SIZE) {
    const chunk = items.slice(start, start + INGREDIENT_BATCH_SIZE);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: SqlBindValue[] = [];
    for (const ingredient of chunk) {
      params.push(
        ingredient.id,
        ingredient.name,
        ingredient.nameEn ?? '',
        ingredient.vendor ?? '',
        ingredient.category,
        ingredient.subCategory ?? '',
        ingredient.isCustom === true ? 1 : 0,
        ingredient.isHomemade === true ? 1 : 0,
        ingredient.aromaTags.join(' '),
        now,
        JSON.stringify(ingredient),
      );
    }
    await tx.run(
      `INSERT INTO ingredients (
         id, name, name_en, vendor, category, sub_category,
         is_custom, is_homemade, aroma_tags_text, updated_at, payload_json
       ) VALUES ${placeholders}
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         name_en = excluded.name_en,
         vendor = excluded.vendor,
         category = excluded.category,
         sub_category = excluded.sub_category,
         is_custom = excluded.is_custom,
         is_homemade = excluded.is_homemade,
         aroma_tags_text = excluded.aroma_tags_text,
         updated_at = excluded.updated_at,
         payload_json = excluded.payload_json`,
      params,
    );
  }

  if (fts5Enabled) {
    for (let start = 0; start < items.length; start += INGREDIENT_FTS_BATCH_SIZE) {
      const chunk = items.slice(start, start + INGREDIENT_FTS_BATCH_SIZE);
      if (replaceExistingFts) {
        const idPlaceholders = chunk.map(() => '?').join(', ');
        await tx.run(
          `DELETE FROM ingredients_fts WHERE id IN (${idPlaceholders})`,
          chunk.map((item) => item.id),
        );
      }
      const placeholders = chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
      const ftsParams: SqlBindValue[] = [];
      for (const ingredient of chunk) {
        const fts = buildIngredientFtsRow(ingredient, customTagMap);
        ftsParams.push(fts.id, fts.nameText, fts.brandText, fts.tagsText, fts.notesText);
      }
      await tx.run(
        `INSERT INTO ingredients_fts (id, name_text, brand_text, tags_text, notes_text) VALUES ${placeholders}`,
        ftsParams,
      );
    }
  }
}

async function upsertRecipeRowsBatch(
  tx: SqliteExecutor,
  items: readonly Recipe[],
  now: string,
  fts5Enabled: boolean,
  ingredientNames?: ReadonlyMap<string, string>,
  customTagMap?: ReadonlyMap<string, AromaTagDefinition>,
  replaceExistingFts = true,
): Promise<void> {
  if (items.length === 0) return;

  for (let start = 0; start < items.length; start += RECIPE_BATCH_SIZE) {
    const chunk = items.slice(start, start + RECIPE_BATCH_SIZE);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: SqlBindValue[] = [];
    for (const recipe of chunk) {
      params.push(
        recipe.id,
        recipe.name,
        resolveRecipeFamilyId(recipe),
        recipe.categoryId ?? null,
        recipe.isHomemadeComponent === true ? 1 : 0,
        recipe.isCanonical === false ? 0 : 1,
        (recipe.aromaTags ?? []).join(' '),
        now,
        JSON.stringify(recipe),
      );
    }
    await tx.run(
      `INSERT INTO recipes (
         id, name, family_id, category_id, is_homemade, is_canonical,
         aroma_tags_text, updated_at, payload_json
       ) VALUES ${placeholders}
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         family_id = excluded.family_id,
         category_id = excluded.category_id,
         is_homemade = excluded.is_homemade,
         is_canonical = excluded.is_canonical,
         aroma_tags_text = excluded.aroma_tags_text,
         updated_at = excluded.updated_at,
         payload_json = excluded.payload_json`,
      params,
    );
  }

  if (fts5Enabled) {
    for (let start = 0; start < items.length; start += RECIPE_FTS_BATCH_SIZE) {
      const chunk = items.slice(start, start + RECIPE_FTS_BATCH_SIZE);
      if (replaceExistingFts) {
        const idPlaceholders = chunk.map(() => '?').join(', ');
        await tx.run(
          `DELETE FROM recipes_fts WHERE id IN (${idPlaceholders})`,
          chunk.map((item) => item.id),
        );
      }
      const placeholders = chunk.map(() => '(?, ?, ?, ?)').join(', ');
      const ftsParams: SqlBindValue[] = [];
      for (const recipe of chunk) {
        const fts = buildRecipeFtsRow(recipe, ingredientNames, customTagMap);
        ftsParams.push(fts.id, fts.nameText, fts.tagsText, fts.notesText);
      }
      await tx.run(
        `INSERT INTO recipes_fts (id, name_text, tags_text, notes_text) VALUES ${placeholders}`,
        ftsParams,
      );
    }
  }
}

async function replaceShelfRows(
  tx: SqliteExecutor,
  ids: readonly string[],
  now: string,
): Promise<void> {
  await tx.run('DELETE FROM shelf');
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const id of ids) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    deduped.push(id);
  }
  for (let start = 0; start < deduped.length; start += SHELF_BATCH_SIZE) {
    const chunk = deduped.slice(start, start + SHELF_BATCH_SIZE);
    const placeholders = chunk.map(() => '(?, ?, ?)').join(', ');
    const params: SqlBindValue[] = [];
    for (let i = 0; i < chunk.length; i += 1) {
      params.push(chunk[i]!, start + i, now);
    }
    await tx.run(
      `INSERT INTO shelf (ingredient_id, sort_order, updated_at) VALUES ${placeholders}`,
      params,
    );
  }
}

async function upsertBatchRow(
  tx: SqliteExecutor,
  entry: BatchHistoryEntry,
  now: string,
): Promise<void> {
  await tx.run(
    `INSERT INTO batches (id, recipe_id, created_at, updated_at, payload_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       recipe_id = excluded.recipe_id,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json`,
    [entry.id, entry.recipeId, entry.createdAt, now, JSON.stringify(entry)],
  );
}

async function writeMetaRow(tx: SqliteExecutor, key: string, value: string, now: string): Promise<void> {
  await tx.run(
    `INSERT INTO storage_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, now],
  );
}

export class SqliteDocumentRepositoryAdapter implements DocumentRepositoryAdapter, LiquidDatabase {
  static readonly MAX_BATCH_ENTRIES = 200;

  readonly ingredients: IngredientRepository & {
    upsertMany(items: readonly Ingredient[]): Promise<void>;
    insertMissing(items: readonly Ingredient[]): Promise<number>;
  };
  readonly recipes: RecipeRepository & {
    upsertMany(items: readonly Recipe[]): Promise<void>;
  };
  readonly recipeCategories: RecipeCategoryRepository;
  readonly batches: BatchHistoryRepository;
  readonly aromaTags: AromaTagRepository & {
    findById(id: string): Promise<AromaTagDefinition | null>;
  };
  readonly shelf: ShelfRepository;

  private initPromise: Promise<void> | null = null;
  private fts5Enabled = false;
  private pendingOps = 0;

  constructor(
    private readonly driver: SqliteDriver,
    private readonly options: SqliteDocumentRepositoryOptions = {},
  ) {
    this.ingredients = {
      all: async () => {
        await this.ensureReady();
        const rows = await this.driver.getAll<{ payload_json: string }>(
          'SELECT payload_json FROM ingredients ORDER BY rowid ASC',
        );
        return rows
          .map((r) => safeParseJson<Ingredient>(r.payload_json))
          .filter((x): x is Ingredient => x !== null);
      },
      findById: async (id) => {
        await this.ensureReady();
        const row = await this.driver.getFirst<{ payload_json: string }>(
          'SELECT payload_json FROM ingredients WHERE id = ? LIMIT 1',
          [id],
        );
        return row ? safeParseJson<Ingredient>(row.payload_json) : null;
      },
      upsert: async (ingredient) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const customTags = await this.loadCustomTagMap(this.driver);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertIngredientRow(tx, ingredient, now, this.fts5Enabled, customTags);
          });
        }),
      upsertMany: async (items) => {
        if (items.length === 0) return;
        await this.trackWrite(async () => {
          await this.ensureReady();
          const customTags = await this.loadCustomTagMap(this.driver);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertIngredientRowsBatch(tx, items, now, this.fts5Enabled, customTags, true);
          });
        });
      },
      insertMissing: async (items) => {
        if (items.length === 0) return 0;
        return this.trackWrite(async () => {
          await this.ensureReady();
          const existingRows = await this.driver.getAll<{ id: string }>('SELECT id FROM ingredients');
          const existingIds = new Set(existingRows.map((r) => r.id));
          const toAdd = items.filter((item) => !existingIds.has(item.id));
          if (toAdd.length === 0) return 0;
          const customTags = await this.loadCustomTagMap(this.driver);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertIngredientRowsBatch(tx, toAdd, now, this.fts5Enabled, customTags, false);
          });
          return toAdd.length;
        });
      },
      set: async (items) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const customTags = await this.loadCustomTagMap(this.driver);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM ingredients');
            if (this.fts5Enabled) {
              await tx.run('DELETE FROM ingredients_fts');
            }
            await upsertIngredientRowsBatch(tx, items, now, this.fts5Enabled, customTags, false);
          });
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM ingredients WHERE id = ?', [id]);
            if (this.fts5Enabled) {
              await tx.run('DELETE FROM ingredients_fts WHERE id = ?', [id]);
            }
          });
        }),
    };

    this.recipes = {
      all: async () => {
        await this.ensureReady();
        const rows = await this.driver.getAll<{ payload_json: string }>(
          'SELECT payload_json FROM recipes ORDER BY rowid ASC',
        );
        return rows
          .map((r) => safeParseJson<Recipe>(r.payload_json))
          .filter((x): x is Recipe => x !== null);
      },
      findById: async (id) => {
        await this.ensureReady();
        const row = await this.driver.getFirst<{ payload_json: string }>(
          'SELECT payload_json FROM recipes WHERE id = ? LIMIT 1',
          [id],
        );
        return row ? safeParseJson<Recipe>(row.payload_json) : null;
      },
      upsert: async (recipe) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const [ingredientNames, customTags] = await Promise.all([
            this.loadIngredientNameMap(this.driver),
            this.loadCustomTagMap(this.driver),
          ]);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertRecipeRow(tx, recipe, now, this.fts5Enabled, ingredientNames, customTags);
          });
        }),
      upsertMany: async (items) => {
        if (items.length === 0) return;
        await this.trackWrite(async () => {
          await this.ensureReady();
          const [ingredientNames, customTags] = await Promise.all([
            this.loadIngredientNameMap(this.driver),
            this.loadCustomTagMap(this.driver),
          ]);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertRecipeRowsBatch(tx, items, now, this.fts5Enabled, ingredientNames, customTags, true);
          });
        });
      },
      set: async (items) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const [ingredientNames, customTags] = await Promise.all([
            this.loadIngredientNameMap(this.driver),
            this.loadCustomTagMap(this.driver),
          ]);
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM recipes');
            if (this.fts5Enabled) {
              await tx.run('DELETE FROM recipes_fts');
            }
            await upsertRecipeRowsBatch(tx, items, now, this.fts5Enabled, ingredientNames, customTags, false);
          });
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM recipes WHERE id = ?', [id]);
            if (this.fts5Enabled) {
              await tx.run('DELETE FROM recipes_fts WHERE id = ?', [id]);
            }
          });
        }),
    };

    this.recipeCategories = {
      all: async () => {
        await this.ensureReady();
        const rows = await this.driver.getAll<{ payload_json: string }>(
          'SELECT payload_json FROM recipe_categories ORDER BY sort_order ASC, name ASC',
        );
        const list = rows
          .map((r) => safeParseJson<RecipeCategory>(r.payload_json))
          .filter((x): x is RecipeCategory => x !== null);
        return list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
      },
      upsert: async (category) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await upsertCategoryRow(this.driver, category, now);
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.run('DELETE FROM recipe_categories WHERE id = ?', [id]);
        }),
      set: async (items) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM recipe_categories');
            for (const item of items) {
              await upsertCategoryRow(tx, item, now);
            }
          });
        }),
    };

    this.batches = {
      recent: async (limit) => {
        await this.ensureReady();
        const safeLimit = Math.max(0, Math.floor(limit));
        if (safeLimit === 0) return [];
        const rows = await this.driver.getAll<{ payload_json: string }>(
          'SELECT payload_json FROM batches ORDER BY created_at DESC LIMIT ?',
          [safeLimit],
        );
        return rows
          .map((r) => safeParseJson<BatchHistoryEntry>(r.payload_json))
          .filter((x): x is BatchHistoryEntry => x !== null);
      },
      append: async (entry) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await upsertBatchRow(tx, entry, now);
            await tx.run(
              `DELETE FROM batches
               WHERE id NOT IN (
                 SELECT id FROM batches ORDER BY created_at DESC LIMIT ?
               )`,
              [SqliteDocumentRepositoryAdapter.MAX_BATCH_ENTRIES],
            );
          });
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.run('DELETE FROM batches WHERE id = ?', [id]);
        }),
    };

    this.aromaTags = {
      all: async () => {
        await this.ensureReady();
        const rows = await this.driver.getAll<{ payload_json: string }>(
          'SELECT payload_json FROM aroma_tags ORDER BY rowid ASC',
        );
        return rows
          .map((r) => safeParseJson<AromaTagDefinition>(r.payload_json))
          .filter((x): x is AromaTagDefinition => x !== null);
      },
      findById: async (id) => {
        await this.ensureReady();
        const row = await this.driver.getFirst<{ payload_json: string }>(
          'SELECT payload_json FROM aroma_tags WHERE id = ? LIMIT 1',
          [id],
        );
        return row ? safeParseJson<AromaTagDefinition>(row.payload_json) : null;
      },
      upsert: async (tag) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await upsertAromaTagRow(this.driver, tag, now);
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.run('DELETE FROM aroma_tags WHERE id = ?', [id]);
        }),
      set: async (items) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await tx.run('DELETE FROM aroma_tags');
            for (const item of items) {
              await upsertAromaTagRow(tx, item, now);
            }
          });
        }),
    };

    this.shelf = {
      all: async () => {
        await this.ensureReady();
        const rows = await this.driver.getAll<{ ingredient_id: string }>(
          'SELECT ingredient_id FROM shelf ORDER BY sort_order ASC',
        );
        return rows.map((r) => r.ingredient_id);
      },
      set: async (ids) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            await replaceShelfRows(tx, ids, now);
          });
        }),
      add: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          const now = new Date().toISOString();
          await this.driver.withTransaction(async (tx) => {
            const exists = await tx.getFirst<{ ingredient_id: string }>(
              'SELECT ingredient_id FROM shelf WHERE ingredient_id = ? LIMIT 1',
              [id],
            );
            if (exists) return;
            const maxRow = await tx.getFirst<{ max_order: number | null }>(
              'SELECT MAX(sort_order) AS max_order FROM shelf',
            );
            const nextOrder = (maxRow?.max_order ?? -1) + 1;
            await tx.run(
              'INSERT INTO shelf (ingredient_id, sort_order, updated_at) VALUES (?, ?, ?)',
              [id, nextOrder, now],
            );
          });
        }),
      remove: async (id) =>
        this.trackWrite(async () => {
          await this.ensureReady();
          await this.driver.run('DELETE FROM shelf WHERE ingredient_id = ?', [id]);
        }),
    };
  }

  /** 显式初始化表结构与 FTS5 探测（幂等） */
  async ensureReady(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = initializeSqliteSchema(this.driver, {
        ...(this.options.disableFts5 !== undefined ? { disableFts5: this.options.disableFts5 } : {}),
      }).then(({ fts5Available }) => {
        this.fts5Enabled = fts5Available;
      });
    }
    await this.initPromise;
  }

  get pendingWriteCount(): number {
    return this.pendingOps;
  }

  get capabilities(): DocumentRepositoryCapabilities {
    return {
      driver: 'sqlite',
      persistent: this.driver.persistent,
      atomicCommit: true,
      fullTextSearch: this.fts5Enabled,
    };
  }

  /** 读取底层驱动（仅供同层热迁移器在同一事务内写入） */
  getDriver(): SqliteDriver {
    return this.driver;
  }

  async getMeta(key: string): Promise<string | null> {
    await this.ensureReady();
    const row = await this.driver.getFirst<{ value: string }>(
      'SELECT value FROM storage_meta WHERE key = ? LIMIT 1',
      [key],
    );
    return row ? row.value : null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.ensureReady();
    await writeMetaRow(this.driver, key, value, new Date().toISOString());
  }

  // ─────────────── SOP 执行记录与滚动快照表操作（为 T3-2 预置） ───────────────

  async listSopRuns(limit = 50): Promise<SopRunRecord[]> {
    await this.ensureReady();
    const rows = await this.driver.getAll<{ payload_json: string }>(
      'SELECT payload_json FROM sop_runs ORDER BY updated_at DESC LIMIT ?',
      [Math.max(0, Math.floor(limit))],
    );
    return rows
      .map((r) => safeParseJson<SopRunRecord>(r.payload_json))
      .filter((x): x is SopRunRecord => x !== null);
  }

  async upsertSopRun(record: SopRunRecord): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      await this.driver.run(
        `INSERT INTO sop_runs (id, recipe_id, status, started_at, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           recipe_id = excluded.recipe_id,
           status = excluded.status,
           started_at = excluded.started_at,
           updated_at = excluded.updated_at,
           payload_json = excluded.payload_json`,
        [
          record.id,
          record.recipeId,
          record.status,
          record.startedAt,
          record.updatedAt,
          JSON.stringify(record),
        ],
      );
    });
  }

  async listSnapshots(limit = 10): Promise<LibrarySnapshotRecord[]> {
    await this.ensureReady();
    const rows = await this.driver.getAll<{ payload_json: string }>(
      'SELECT payload_json FROM snapshots ORDER BY created_at DESC LIMIT ?',
      [Math.max(0, Math.floor(limit))],
    );
    return rows
      .map((r) => safeParseJson<LibrarySnapshotRecord>(r.payload_json))
      .filter((x): x is LibrarySnapshotRecord => x !== null);
  }

  /**
   * 轻量读取快照摘要：优先直接读取 ~120B 的 `summary_json` 列（完全不碰数 MB 的 `payload_json` 溢出页）；
   * 仅对老版本写入、尚无 `summary_json` 的行按需回退至 SQLite JSON1 或完整解析。
   */
  async listSnapshotSummaries(limit = 10): Promise<LibrarySnapshotSummary[]> {
    await this.ensureReady();
    const safeLimit = Math.max(0, Math.floor(limit));
    if (safeLimit === 0) return [];
    try {
      const rows = await this.driver.getAll<{
        id: string;
        reason: string;
        created_at: string;
        summary_json: string | null;
      }>(
        `SELECT id, reason, created_at, summary_json
         FROM snapshots
         ORDER BY created_at DESC
         LIMIT ?`,
        [safeLimit],
      );

      const summaries: LibrarySnapshotSummary[] = [];
      const legacyIds: string[] = [];
      const summaryById = new Map<string, LibrarySnapshotSummary>();

      for (const row of rows) {
        if (typeof row.summary_json === 'string' && row.summary_json.length > 0) {
          const parsed = safeParseJson<LibrarySnapshotSummary>(row.summary_json);
          if (parsed && typeof parsed.recipeCount === 'number') {
            summaryById.set(row.id, parsed);
            continue;
          }
        }
        legacyIds.push(row.id);
      }

      if (legacyIds.length > 0) {
        const placeholders = legacyIds.map(() => '?').join(', ');
        const fallbackRows = await this.driver.getAll<{
          id: string;
          reason: string;
          created_at: string;
          note: string | null;
          recipe_count: number | null;
          ingredient_count: number | null;
          category_count: number | null;
          aroma_tag_count: number | null;
        }>(
          `SELECT
             id,
             reason,
             created_at,
             json_extract(payload_json, '$.note') AS note,
             json_array_length(payload_json, '$.payload.recipes') AS recipe_count,
             json_array_length(payload_json, '$.payload.ingredients') AS ingredient_count,
             json_array_length(payload_json, '$.payload.recipeCategories') AS category_count,
             json_array_length(payload_json, '$.payload.aromaTags') AS aroma_tag_count
           FROM snapshots
           WHERE id IN (${placeholders})`,
          legacyIds,
        );
        for (const row of fallbackRows) {
          summaryById.set(row.id, {
            id: row.id,
            reason: row.reason,
            createdAt: row.created_at,
            ...(typeof row.note === 'string' ? { note: row.note } : {}),
            recipeCount: Number(row.recipe_count ?? 0),
            ingredientCount: Number(row.ingredient_count ?? 0),
            categoryCount: Number(row.category_count ?? 0),
            aromaTagCount: Number(row.aroma_tag_count ?? 0),
          });
        }
      }

      for (const row of rows) {
        const item = summaryById.get(row.id);
        if (item) summaries.push(item);
      }
      return summaries;
    } catch {
      const full = await this.listSnapshots(safeLimit);
      return full.map(toSnapshotSummary);
    }
  }

  async getSnapshotById(id: string): Promise<LibrarySnapshotRecord | null> {
    await this.ensureReady();
    const row = await this.driver.getFirst<{ payload_json: string }>(
      'SELECT payload_json FROM snapshots WHERE id = ? LIMIT 1',
      [id],
    );
    return row ? safeParseJson<LibrarySnapshotRecord>(row.payload_json) : null;
  }

  async saveSnapshot(record: LibrarySnapshotRecord): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      const summary = toSnapshotSummary(record);
      await this.driver.run(
        `INSERT INTO snapshots (id, reason, created_at, updated_at, summary_json, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           reason = excluded.reason,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           summary_json = excluded.summary_json,
           payload_json = excluded.payload_json`,
        [
          record.id,
          record.reason,
          record.createdAt,
          new Date().toISOString(),
          JSON.stringify(summary),
          JSON.stringify(record),
        ],
      );
    });
  }

  async deleteSnapshot(id: string): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      await this.driver.run('DELETE FROM snapshots WHERE id = ?', [id]);
    });
  }

  async pruneSnapshots(maxCount: number): Promise<number> {
    const keep = Math.max(0, Math.floor(maxCount));
    return this.trackWrite(async () => {
      await this.ensureReady();
      if (keep === 0) {
        const res = await this.driver.run('DELETE FROM snapshots');
        return res.changes;
      }
      const res = await this.driver.run(
        `DELETE FROM snapshots
         WHERE id NOT IN (
           SELECT id FROM snapshots ORDER BY created_at DESC LIMIT ?
         )`,
        [keep],
      );
      return res.changes;
    });
  }

  /**
   * 单事务原子提交整份配方库（四张表 + FTS5 同步重建）。
   * 任意异常自动回滚，绝不留下半新半旧状态。
   */
  async commitLibrary(snapshot: LibrarySnapshot): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      const now = new Date().toISOString();
      const customTagMap = new Map<string, AromaTagDefinition>(
        snapshot.aromaTags.map((t) => [t.id, { ...t, isCustom: true }]),
      );
      const ingredientNames = new Map<string, string>(
        snapshot.ingredients.map((i) => [i.id, i.name]),
      );

      await this.driver.withTransaction(async (tx) => {
        await tx.run('DELETE FROM ingredients');
        await tx.run('DELETE FROM recipes');
        await tx.run('DELETE FROM recipe_categories');
        await tx.run('DELETE FROM aroma_tags');
        if (this.fts5Enabled) {
          await tx.run('DELETE FROM ingredients_fts');
          await tx.run('DELETE FROM recipes_fts');
        }

        for (const tag of snapshot.aromaTags) {
          await upsertAromaTagRow(tx, tag, now);
        }
        for (const cat of snapshot.recipeCategories) {
          await upsertCategoryRow(tx, cat, now);
        }
        await upsertIngredientRowsBatch(
          tx,
          snapshot.ingredients,
          now,
          this.fts5Enabled,
          customTagMap,
          false,
        );
        await upsertRecipeRowsBatch(
          tx,
          snapshot.recipes,
          now,
          this.fts5Enabled,
          ingredientNames,
          customTagMap,
          false,
        );
      });
    });
  }

  /**
   * 幂等写入内置种子与老库补种 / Schema 迁移。
   *
   * 常规冷启动快路径：
   *   - 单次 SQL 批量读取 seeded / schema_version / seeded_ingredient_ids；
   *   - 仅查询 category count 与 category_id IS NULL 行，避免读取并反序列化全表 JSON；
   *   - 仅用轻量 getBrandSeedIds() 做差集比对，无新增时不构造 420+ 品牌对象；
   *   - schema_version >= SCHEMA_VERSION 时零扫描短路跳过全表迁移。
   */
  async seed(): Promise<void> {
    await this.ensureReady();
    const metaRows = await this.driver.getAll<{ key: string; value: string }>(
      'SELECT key, value FROM storage_meta WHERE key IN (?, ?, ?)',
      [
        SQLITE_META_KEYS.seeded,
        SQLITE_META_KEYS.schemaVersion,
        SQLITE_META_KEYS.seededIngredientIds,
      ],
    );
    const metaMap = new Map<string, string>(metaRows.map((r) => [r.key, r.value]));

    if (metaMap.get(SQLITE_META_KEYS.seeded) === '1') {
      await this.backfillRecipeCategories();
      await this.backfillSeedIngredients(metaMap.get(SQLITE_META_KEYS.seededIngredientIds) ?? null);
      await this.migrate(metaMap.get(SQLITE_META_KEYS.schemaVersion) ?? null);
      return;
    }

    await this.trackWrite(async () => {
      const brandIngredients = getBrandIngredients();
      const allBuiltInIds: readonly string[] = [
        ...SEED_INGREDIENTS.map((i) => i.id),
        ...brandIngredients.map((i) => i.id),
      ];
      const { ingredients: normalizedBase } = normalizeIngredientTaxonomy(SEED_INGREDIENTS);
      const { ingredients: normalizedBrands } = normalizeIngredientTaxonomy(brandIngredients);
      const { recipes: normalizedSeeds } = normalizeRecipeVariants(SEED_RECIPES);
      const allNormalized = [...normalizedBase, ...normalizedBrands];
      const ingredientNames = new Map<string, string>(allNormalized.map((i) => [i.id, i.name]));
      const now = new Date().toISOString();

      await this.driver.withTransaction(async (tx) => {
        await upsertIngredientRowsBatch(tx, allNormalized, now, this.fts5Enabled, undefined, false);
        await upsertRecipeRowsBatch(tx, normalizedSeeds, now, this.fts5Enabled, ingredientNames, undefined, false);
        await tx.run('DELETE FROM recipe_categories');
        for (const cat of SEED_RECIPE_CATEGORIES) {
          await upsertCategoryRow(tx, cat, now);
        }
        await replaceShelfRows(
          tx,
          SEED_INGREDIENTS.map((i) => i.id),
          now,
        );
        await writeMetaRow(
          tx,
          SQLITE_META_KEYS.seededIngredientIds,
          JSON.stringify(allBuiltInIds),
          now,
        );
        await writeMetaRow(tx, SQLITE_META_KEYS.schemaVersion, String(SCHEMA_VERSION), now);
        await writeMetaRow(tx, SQLITE_META_KEYS.seeded, '1', now);
      });
    });
  }

  /**
   * 幂等执行 Schema v1 -> v2 -> v3 迁移（单事务提交）。
   * 当已记录的 `schema_version >= SCHEMA_VERSION` 时零扫描直接短路返回。
   */
  async migrate(preloadedRawVersion?: string | null): Promise<DatabaseMigrationReport> {
    return this.trackWrite(async () => {
      await this.ensureReady();
      const rawVersion =
        preloadedRawVersion !== undefined
          ? preloadedRawVersion
          : await this.getMeta(SQLITE_META_KEYS.schemaVersion);
      const parsedVersion = rawVersion ? Number.parseInt(rawVersion, 10) : 1;
      const fromVersion =
        Number.isInteger(parsedVersion) && parsedVersion >= 1 ? parsedVersion : 1;

      if (fromVersion >= SCHEMA_VERSION) {
        return {
          fromVersion,
          toVersion: fromVersion,
          migratedCount: 0,
          migratedIngredientCount: 0,
          performedWrite: false,
        };
      }

      const [recipes, ingredients] = await Promise.all([
        this.recipes.all(),
        this.ingredients.all(),
      ]);
      const { recipes: normalizedRecipes, changedCount: recipeChanged } =
        normalizeRecipeVariants(recipes);
      const { ingredients: normalizedIngredients, changedCount: ingredientChanged } =
        normalizeIngredientTaxonomy(ingredients);

      const targetVersion = Math.max(fromVersion, SCHEMA_VERSION);
      const customTags = await this.loadCustomTagMap(this.driver);
      const ingredientNames = new Map<string, string>(
        normalizedIngredients.map((i) => [i.id, i.name]),
      );
      const now = new Date().toISOString();

      await this.driver.withTransaction(async (tx) => {
        if (ingredientChanged > 0) {
          await upsertIngredientRowsBatch(tx, normalizedIngredients, now, this.fts5Enabled, customTags, true);
        }
        if (recipeChanged > 0) {
          await upsertRecipeRowsBatch(tx, normalizedRecipes, now, this.fts5Enabled, ingredientNames, customTags, true);
        }
        await writeMetaRow(tx, SQLITE_META_KEYS.schemaVersion, String(targetVersion), now);
      });

      return {
        fromVersion,
        toVersion: targetVersion,
        migratedCount: recipeChanged,
        migratedIngredientCount: ingredientChanged,
        performedWrite: true,
      };
    });
  }

  /**
   * 高速关键词检索原料：优先走 FTS5 虚拟表（中英文名称、品牌/供应商、备注、78 芳香分子标签），
   * 无 FTS5 时自动退回内存/SQL 过滤。
   */
  async searchIngredients(options: DocumentSearchQuery): Promise<Ingredient[]> {
    await this.ensureReady();
    const trimmed = options.query.trim();
    const limit =
      options.limit !== undefined && options.limit >= 0 ? Math.floor(options.limit) : undefined;

    if (trimmed.length === 0) {
      const sql =
        limit !== undefined
          ? 'SELECT payload_json FROM ingredients ORDER BY rowid ASC LIMIT ?'
          : 'SELECT payload_json FROM ingredients ORDER BY rowid ASC';
      const rows = await this.driver.getAll<{ payload_json: string }>(
        sql,
        limit !== undefined ? [limit] : [],
      );
      return rows
        .map((r) => safeParseJson<Ingredient>(r.payload_json))
        .filter((x): x is Ingredient => x !== null);
    }

    if (this.fts5Enabled) {
      const ftsQuery = buildFtsMatchQuery(trimmed);
      if (ftsQuery) {
        try {
          const sql =
            limit !== undefined
              ? `SELECT i.payload_json
                 FROM ingredients_fts f
                 INNER JOIN ingredients i ON i.id = f.id
                 WHERE ingredients_fts MATCH ?
                 ORDER BY bm25(ingredients_fts, 1.0, 2.0, 1.5, 1.2, 0.8)
                 LIMIT ?`
              : `SELECT i.payload_json
                 FROM ingredients_fts f
                 INNER JOIN ingredients i ON i.id = f.id
                 WHERE ingredients_fts MATCH ?
                 ORDER BY bm25(ingredients_fts, 1.0, 2.0, 1.5, 1.2, 0.8)`;
          const rows = await this.driver.getAll<{ payload_json: string }>(
            sql,
            limit !== undefined ? [ftsQuery, limit] : [ftsQuery],
          );
          return rows
            .map((r) => safeParseJson<Ingredient>(r.payload_json))
            .filter((x): x is Ingredient => x !== null);
        } catch {
          // FTS5 查询异常时平滑降级为非 FTS 过滤，绝不崩溃
        }
      }
    }

    const q = trimmed.toLowerCase();
    const all = await this.ingredients.all();
    const customTags = await this.loadCustomTagMap(this.driver);
    const filtered = all.filter((ing) => {
      if (ing.name.toLowerCase().includes(q)) return true;
      if ((ing.nameEn ?? '').toLowerCase().includes(q)) return true;
      if ((ing.vendor ?? '').toLowerCase().includes(q)) return true;
      if ((ing.origin ?? '').toLowerCase().includes(q)) return true;
      if ((ing.barcode ?? '').toLowerCase().includes(q)) return true;
      if ((ing.notes ?? '').toLowerCase().includes(q)) return true;
      for (const tagId of ing.aromaTags) {
        if (tagId.toLowerCase().includes(q)) return true;
        const custom = customTags.get(tagId);
        if (custom && (custom.zh.toLowerCase().includes(q) || custom.en.toLowerCase().includes(q))) {
          return true;
        }
      }
      return false;
    });
    return limit !== undefined ? filtered.slice(0, limit) : filtered;
  }

  /**
   * 高速关键词检索配方/自制 SOP：优先走 FTS5，支持 `categoryId` 过滤与降级兼容。
   */
  async searchRecipes(options: DocumentSearchQuery): Promise<Recipe[]> {
    await this.ensureReady();
    const trimmed = options.query.trim();
    const categoryId = options.categoryId;
    const limit =
      options.limit !== undefined && options.limit >= 0 ? Math.floor(options.limit) : undefined;

    if (trimmed.length === 0) {
      const all = await this.recipes.all();
      const filtered =
        categoryId !== undefined && categoryId !== null
          ? all.filter((r) => (r.categoryId ?? UNCATEGORIZED_ID) === categoryId)
          : all;
      return limit !== undefined ? filtered.slice(0, limit) : filtered;
    }

    if (this.fts5Enabled) {
      const ftsQuery = buildFtsMatchQuery(trimmed);
      if (ftsQuery) {
        try {
          let sql = `SELECT r.payload_json
                     FROM recipes_fts f
                     INNER JOIN recipes r ON r.id = f.id
                     WHERE recipes_fts MATCH ?`;
          const params: (string | number)[] = [ftsQuery];
          if (categoryId !== undefined && categoryId !== null) {
            if (categoryId === UNCATEGORIZED_ID) {
              sql += ' AND r.category_id IS NULL';
            } else {
              sql += ' AND r.category_id = ?';
              params.push(categoryId);
            }
          }
          sql += ' ORDER BY bm25(recipes_fts, 1.0, 2.0, 1.2, 0.8)';
          if (limit !== undefined) {
            sql += ' LIMIT ?';
            params.push(limit);
          }
          const rows = await this.driver.getAll<{ payload_json: string }>(sql, params);
          return rows
            .map((r) => safeParseJson<Recipe>(r.payload_json))
            .filter((x): x is Recipe => x !== null);
        } catch {
          // 降级为非 FTS 过滤
        }
      }
    }

    const q = trimmed.toLowerCase();
    const [allRecipes, ingredientNames] = await Promise.all([
      this.recipes.all(),
      this.loadIngredientNameMap(this.driver),
    ]);
    const filtered = allRecipes.filter((r) => {
      if (categoryId !== undefined && categoryId !== null) {
        if ((r.categoryId ?? UNCATEGORIZED_ID) !== categoryId) return false;
      }
      if (r.name.toLowerCase().includes(q)) return true;
      if ((r.versionLabel ?? '').toLowerCase().includes(q)) return true;
      if ((r.notes ?? '').toLowerCase().includes(q)) return true;
      if ((r.aromaTags ?? []).some((t) => t.toLowerCase().includes(q))) return true;
      if (r.lines.some((l) => (ingredientNames.get(l.ingredientId) ?? '').toLowerCase().includes(q))) {
        return true;
      }
      if (
        (r.prepComponents ?? []).some((c) =>
          (ingredientNames.get(c.ingredientId) ?? '').toLowerCase().includes(q),
        )
      ) {
        return true;
      }
      return false;
    });
    return limit !== undefined ? filtered.slice(0, limit) : filtered;
  }

  async reseed(): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      await this.driver.withTransaction(async (tx) => {
        await tx.run('DELETE FROM ingredients');
        await tx.run('DELETE FROM recipes');
        await tx.run('DELETE FROM recipe_categories');
        if (this.fts5Enabled) {
          await tx.run('DELETE FROM ingredients_fts');
          await tx.run('DELETE FROM recipes_fts');
        }
        await tx.run('DELETE FROM storage_meta WHERE key IN (?, ?)', [
          SQLITE_META_KEYS.seeded,
          SQLITE_META_KEYS.seededIngredientIds,
        ]);
      });
    });
    await this.seed();
  }

  async factoryReset(): Promise<void> {
    await this.trackWrite(async () => {
      await this.ensureReady();
      await this.driver.withTransaction(async (tx) => {
        await tx.run('DELETE FROM ingredients');
        await tx.run('DELETE FROM recipes');
        await tx.run('DELETE FROM recipe_categories');
        await tx.run('DELETE FROM batches');
        await tx.run('DELETE FROM aroma_tags');
        await tx.run('DELETE FROM shelf');
        await tx.run('DELETE FROM sop_runs');
        await tx.run('DELETE FROM snapshots');
        if (this.fts5Enabled) {
          await tx.run('DELETE FROM ingredients_fts');
          await tx.run('DELETE FROM recipes_fts');
        }
        await tx.run('DELETE FROM storage_meta WHERE key IN (?, ?)', [
          SQLITE_META_KEYS.seeded,
          SQLITE_META_KEYS.seededIngredientIds,
        ]);
      });
    });
    await this.seed();
  }

  async close(): Promise<void> {
    await this.driver.close();
  }

  private async backfillRecipeCategories(): Promise<void> {
    const [catCountRow, nullCategoryRows] = await Promise.all([
      this.driver.getFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM recipe_categories'),
      this.driver.getAll<{ payload_json: string }>(
        'SELECT payload_json FROM recipes WHERE category_id IS NULL',
      ),
    ]);
    if (Number(catCountRow?.cnt ?? 0) === 0) {
      await this.recipeCategories.set(SEED_RECIPE_CATEGORIES);
    }
    if (nullCategoryRows.length === 0) return;

    const orphaned = nullCategoryRows
      .map((r) => safeParseJson<Recipe>(r.payload_json))
      .filter((r): r is Recipe => r !== null && r.categoryId === undefined);
    if (orphaned.length === 0) return;

    const patched = orphaned.map((r) => ({
      ...r,
      categoryId: r.isHomemadeComponent === true ? 'cat-syrup' : 'cat-classic',
    }));
    await this.recipes.upsertMany(patched);
  }

  private async backfillSeedIngredients(preloadedRawSeededIds?: string | null): Promise<void> {
    const allBuiltInIds: readonly string[] = [
      ...SEED_INGREDIENTS.map((i) => i.id),
      ...getBrandSeedIds(),
    ];
    const raw =
      preloadedRawSeededIds !== undefined
        ? preloadedRawSeededIds
        : await this.getMeta(SQLITE_META_KEYS.seededIngredientIds);

    let previouslySeeded: string[] | null = null;
    if (raw !== null) {
      const parsed = safeParseJson<unknown>(raw);
      if (Array.isArray(parsed)) {
        previouslySeeded = parsed.filter((id): id is string => typeof id === 'string');
      }
    }

    if (previouslySeeded !== null) {
      const prevSet = new Set(previouslySeeded);
      const unseenIds = allBuiltInIds.filter((id) => !prevSet.has(id));
      if (unseenIds.length === 0) return;

      const unseenIdSet = new Set(unseenIds);
      const allBuiltIn: readonly Ingredient[] = [...SEED_INGREDIENTS, ...getBrandIngredients()];
      const unseen = allBuiltIn.filter((i) => unseenIdSet.has(i.id));
      await this.ingredients.insertMissing(unseen);
      const mergedIds = [...new Set([...previouslySeeded, ...allBuiltInIds])];
      await this.setMeta(SQLITE_META_KEYS.seededIngredientIds, JSON.stringify(mergedIds));
      return;
    }

    const allBuiltIn: readonly Ingredient[] = [...SEED_INGREDIENTS, ...getBrandIngredients()];
    await this.ingredients.insertMissing(allBuiltIn);
    await this.setMeta(SQLITE_META_KEYS.seededIngredientIds, JSON.stringify(allBuiltInIds));
  }

  private async loadCustomTagMap(exec: SqliteExecutor): Promise<Map<string, AromaTagDefinition>> {
    const rows = await exec.getAll<{ payload_json: string }>('SELECT payload_json FROM aroma_tags');
    const map = new Map<string, AromaTagDefinition>();
    for (const r of rows) {
      const parsed = safeParseJson<AromaTagDefinition>(r.payload_json);
      if (parsed) map.set(parsed.id, parsed);
    }
    return map;
  }

  private async loadIngredientNameMap(exec: SqliteExecutor): Promise<Map<string, string>> {
    const rows = await exec.getAll<{ id: string; name: string }>('SELECT id, name FROM ingredients');
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async trackWrite<T>(fn: () => Promise<T>): Promise<T> {
    this.pendingOps += 1;
    try {
      return await fn();
    } finally {
      this.pendingOps -= 1;
    }
  }
}

export {
  upsertAromaTagRow,
  upsertBatchRow,
  upsertCategoryRow,
  upsertIngredientRow,
  upsertIngredientRowsBatch,
  upsertRecipeRow,
  upsertRecipeRowsBatch,
  replaceShelfRows,
  writeMetaRow,
};
