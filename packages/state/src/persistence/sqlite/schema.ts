/**
 * SQLite 表结构、二级索引、FTS5 全文检索虚拟表与双语分词工具（T2-2）。
 *
 * 核心设计：
 *   1. 每张业务表同时保留结构化索引列（id / name / category / updated_at 等）与完整 `payload_json`，
 *      兼顾按列高效过滤排序与领域模型向前演进无须频繁 ALTER TABLE。
 *   2. FTS5 虚拟表（`ingredients_fts` / `recipes_fts`）自动索引中英文名称、品牌/供应商、
 *      备注与 78 项芳香分子标签（同时展开 tag id + 中文名 + 英文名），并对中文字符补齐
 *      unigram / bigram 分词，确保在默认 `unicode61` 分词器下中英文子串与前缀均可毫秒级命中。
 *   3. 若运行环境未编译 FTS5 扩展，初始化自动降级为 `fts5Available = false`，上层退回 SQL/内存检索无报错。
 */

import type { AromaTagDefinition, Ingredient, Recipe } from '@liquid/types';
import { BUILTIN_AROMA_TAGS } from '@liquid/core';
import type { SqliteExecutor } from './driver';

/** 当前存储引擎代际版本：1 = Legacy AsyncStorage，2 = SQLite + FTS5 + SQLite KV */
export const STORAGE_ENGINE_VERSION = 2;

export const SQLITE_META_KEYS = {
  storageVersion: 'storage_version',
  schemaVersion: 'schema_version',
  seeded: 'seeded',
  seededIngredientIds: 'seeded_ingredient_ids',
  migrationReport: 'migration_report_v2',
} as const;

const BUILTIN_TAG_MAP: ReadonlyMap<string, AromaTagDefinition> = new Map(
  BUILTIN_AROMA_TAGS.map((t) => [t.id, t]),
);

/** 核心结构化表与索引 DDL（幂等 CREATE IF NOT EXISTS） */
export const CORE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS storage_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_store (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  vendor TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  sub_category TEXT NOT NULL DEFAULT '',
  is_custom INTEGER NOT NULL DEFAULT 0,
  is_homemade INTEGER NOT NULL DEFAULT 0,
  aroma_tags_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  family_id TEXT NOT NULL DEFAULT '',
  category_id TEXT,
  is_homemade INTEGER NOT NULL DEFAULT 0,
  is_canonical INTEGER NOT NULL DEFAULT 1,
  aroma_tags_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aroma_tags (
  id TEXT PRIMARY KEY NOT NULL,
  zh TEXT NOT NULL,
  en TEXT NOT NULL,
  family TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shelf (
  ingredient_id TEXT PRIMARY KEY NOT NULL,
  sort_order INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY NOT NULL,
  recipe_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sop_runs (
  id TEXT PRIMARY KEY NOT NULL,
  recipe_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL DEFAULT 'auto',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  summary_json TEXT,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingredients_category ON ingredients(category, sub_category);
CREATE INDEX IF NOT EXISTS idx_ingredients_custom ON ingredients(is_custom);
CREATE INDEX IF NOT EXISTS idx_ingredients_updated ON ingredients(updated_at);
CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category_id);
CREATE INDEX IF NOT EXISTS idx_recipes_family ON recipes(family_id);
CREATE INDEX IF NOT EXISTS idx_recipes_homemade ON recipes(is_homemade);
CREATE INDEX IF NOT EXISTS idx_recipes_updated ON recipes(updated_at);
CREATE INDEX IF NOT EXISTS idx_recipe_categories_order ON recipe_categories(sort_order, name);
CREATE INDEX IF NOT EXISTS idx_shelf_order ON shelf(sort_order);
CREATE INDEX IF NOT EXISTS idx_batches_created ON batches(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sop_runs_recipe ON sop_runs(recipe_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_created ON snapshots(created_at DESC);
`;

/** FTS5 虚拟表 DDL（在支持 FTS5 的环境中启用，否则静默降级） */
export const FTS5_SCHEMA_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS ingredients_fts USING fts5(
  id UNINDEXED,
  name_text,
  brand_text,
  tags_text,
  notes_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS recipes_fts USING fts5(
  id UNINDEXED,
  name_text,
  tags_text,
  notes_text,
  tokenize = 'unicode61 remove_diacritics 2'
);
`;

const CJK_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const CJK_RUN_REGEX = /[\u3400-\u9FFF\uF900-\uFAFF]+/g;

/**
 * 为 CJK 连续汉字补充 unigram 与 bigram 空格切分，使 SQLite `unicode61`
 * 既能高效前缀匹配英文词，也能毫秒级命中任意中文子词（如「烟熏迷迭香糖浆」匹配「迷迭香」）。
 */
export function augmentCjkTokens(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) return '';
  if (!CJK_REGEX.test(trimmed)) return trimmed;

  const extras: string[] = [];
  const matches = trimmed.match(CJK_RUN_REGEX);
  if (matches) {
    for (const run of matches) {
      for (let i = 0; i < run.length; i += 1) {
        extras.push(run[i]!);
        if (i + 1 < run.length) {
          extras.push(run.slice(i, i + 2));
        }
      }
    }
  }
  return extras.length > 0 ? `${trimmed} ${extras.join(' ')}` : trimmed;
}

/** 将芳香分子标签 id 列表展开为「id + 中文名 + 英文名」全文索引文本 */
export function expandAromaTagsForIndex(
  tagIds: readonly string[],
  customTags?: ReadonlyMap<string, AromaTagDefinition>,
): string {
  if (tagIds.length === 0) return '';
  const parts: string[] = [];
  for (const id of tagIds) {
    parts.push(id);
    const def = customTags?.get(id) ?? BUILTIN_TAG_MAP.get(id);
    if (def) {
      parts.push(def.zh, def.en, def.family);
    }
  }
  return augmentCjkTokens(parts.join(' '));
}

export interface IngredientFtsRow {
  readonly id: string;
  readonly nameText: string;
  readonly brandText: string;
  readonly tagsText: string;
  readonly notesText: string;
}

export function buildIngredientFtsRow(
  ing: Ingredient,
  customTags?: ReadonlyMap<string, AromaTagDefinition>,
): IngredientFtsRow {
  return {
    id: ing.id,
    nameText: augmentCjkTokens([ing.name, ing.nameEn ?? ''].join(' ')),
    brandText: augmentCjkTokens([ing.vendor ?? '', ing.origin ?? '', ing.barcode ?? ''].join(' ')),
    tagsText: expandAromaTagsForIndex(ing.aromaTags, customTags),
    notesText: augmentCjkTokens(ing.notes ?? ''),
  };
}

export interface RecipeFtsRow {
  readonly id: string;
  readonly nameText: string;
  readonly tagsText: string;
  readonly notesText: string;
}

export function buildRecipeFtsRow(
  recipe: Recipe,
  ingredientNames?: ReadonlyMap<string, string>,
  customTags?: ReadonlyMap<string, AromaTagDefinition>,
): RecipeFtsRow {
  const ingNames: string[] = [];
  if (ingredientNames) {
    for (const line of recipe.lines) {
      const n = ingredientNames.get(line.ingredientId);
      if (n) ingNames.push(n);
    }
    for (const comp of recipe.prepComponents ?? []) {
      const n = ingredientNames.get(comp.ingredientId);
      if (n) ingNames.push(n);
    }
  }
  return {
    id: recipe.id,
    nameText: augmentCjkTokens([recipe.name, recipe.versionLabel ?? '', ...ingNames].join(' ')),
    tagsText: expandAromaTagsForIndex(recipe.aromaTags ?? [], customTags),
    notesText: augmentCjkTokens(recipe.notes ?? ''),
  };
}

/**
 * 将用户自由输入的关键词清洗为安全的 FTS5 MATCH 表达式（绝不触发 `fts5: syntax error`）。
 *
 * - 英文 / 数字词使用前缀匹配（`token*`）
 * - 中文连续串拆分为 bigram（长度为 1 时单字），全部 AND 关联
 * - 所有 FTS5 保留符号会被剥离并用双引号安全包裹
 */
export function buildFtsMatchQuery(rawQuery: string): string | null {
  const normalized = rawQuery.trim();
  if (normalized.length === 0) return null;

  const clauses: string[] = [];
  // 按空白与标点拆词，保留字母数字与 CJK 字符
  const rawTokens = normalized
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  for (const token of rawTokens) {
    if (CJK_REGEX.test(token)) {
      // 混合中英文词拆成非 CJK 段与 CJK 段
      const segments = token.match(/[\u3400-\u9FFF\uF900-\uFAFF]+|[^\u3400-\u9FFF\uF900-\uFAFF]+/g) ?? [];
      for (const seg of segments) {
        if (CJK_REGEX.test(seg)) {
          if (seg.length === 1) {
            clauses.push(`"${seg}"`);
          } else {
            for (let i = 0; i < seg.length - 1; i += 1) {
              clauses.push(`"${seg.slice(i, i + 2)}"`);
            }
          }
        } else if (seg.length > 0) {
          clauses.push(`"${seg}"*`);
        }
      }
    } else {
      clauses.push(`"${token}"*`);
    }
  }

  if (clauses.length === 0) return null;
  // 去重并限制最大子句数，避免超长输入拖慢 FTS5 查询计划
  const deduped = [...new Set(clauses)].slice(0, 16);
  return deduped.join(' AND ');
}

/**
 * SQLite 文件头 `PRAGMA user_version` 版本标记：
 *   - 0：未初始化或旧版本（无标记）
 *   - 1 / 2：旧版表结构（无 snapshots.summary_json 列）
 *   - 3：核心业务表（含 snapshots.summary_json）与二级索引已建好（无 FTS5）
 *   - 4：核心业务表（含 snapshots.summary_json）、二级索引与 FTS5 虚拟表均已建好
 */
const SQLITE_SCHEMA_VERSION_CORE = 3;
const SQLITE_SCHEMA_VERSION_WITH_FTS5 = 4;

interface DriverInitCacheEntry {
  standard?: Promise<{ fts5Available: boolean }>;
  noFts?: Promise<{ fts5Available: boolean }>;
}

/**
 * 按底层 driver 实例去重 schema 初始化，避免 SqliteDocumentRepositoryAdapter 与
 * SqliteKeyValueAdapter 共用同一连接时重复执行 PRAGMA 与 DDL。
 */
const driverInitCache = new WeakMap<object, DriverInitCacheEntry>();

async function ensureSnapshotsSummaryColumn(executor: SqliteExecutor): Promise<void> {
  try {
    await executor.exec('ALTER TABLE snapshots ADD COLUMN summary_json TEXT;');
  } catch {
    // 列已存在（全新建表或已迁移），安全忽略
  }
}

async function runInitializeSqliteSchema(
  executor: SqliteExecutor,
  options?: { disableFts5?: boolean },
): Promise<{ fts5Available: boolean }> {
  const disableFts5 = options?.disableFts5 === true;

  // WAL 模式与合理锁超时（synchronous / busy_timeout 为连接级配置，每次新连接执行一次）
  try {
    await executor.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  } catch {
    // 部分只读或受限引擎可能不支持 PRAGMA，降级继续建表
  }

  // 快路径：直接读 SQLite 文件头 user_version，已建表时跳过 24 条 CREATE IF NOT EXISTS DDL
  let currentUserVersion = 0;
  try {
    const row = await executor.getFirst<{ user_version?: number }>('PRAGMA user_version');
    if (row && typeof row.user_version === 'number' && Number.isInteger(row.user_version)) {
      currentUserVersion = row.user_version;
    }
  } catch {
    currentUserVersion = 0;
  }

  if (disableFts5) {
    if (currentUserVersion >= SQLITE_SCHEMA_VERSION_CORE) {
      return { fts5Available: false };
    }
    await executor.exec(CORE_SCHEMA_SQL);
    await ensureSnapshotsSummaryColumn(executor);
    try {
      await executor.exec(`PRAGMA user_version = ${SQLITE_SCHEMA_VERSION_CORE}`);
    } catch {
      // 忽略不支持写 user_version 的受限引擎
    }
    return { fts5Available: false };
  }

  if (currentUserVersion >= SQLITE_SCHEMA_VERSION_WITH_FTS5) {
    return { fts5Available: true };
  }

  if (currentUserVersion < SQLITE_SCHEMA_VERSION_CORE) {
    await executor.exec(CORE_SCHEMA_SQL);
    await ensureSnapshotsSummaryColumn(executor);
  }

  try {
    await executor.exec(FTS5_SCHEMA_SQL);
    try {
      await executor.exec(`PRAGMA user_version = ${SQLITE_SCHEMA_VERSION_WITH_FTS5}`);
    } catch {
      // 忽略
    }
    return { fts5Available: true };
  } catch {
    if (currentUserVersion < SQLITE_SCHEMA_VERSION_CORE) {
      try {
        await executor.exec(`PRAGMA user_version = ${SQLITE_SCHEMA_VERSION_CORE}`);
      } catch {
        // 忽略
      }
    }
    return { fts5Available: false };
  }
}

/** 初始化 SQLite PRAGMA、业务表、索引并探测启用 FTS5（按连接幂等去重） */
export async function initializeSqliteSchema(
  executor: SqliteExecutor,
  options?: { disableFts5?: boolean },
): Promise<{ fts5Available: boolean }> {
  const disableFts5 = options?.disableFts5 === true;
  let entry = driverInitCache.get(executor);
  if (!entry) {
    entry = {};
    driverInitCache.set(executor, entry);
  }

  if (disableFts5) {
    if (!entry.noFts) {
      entry.noFts = runInitializeSqliteSchema(executor, options).catch((err) => {
        if (entry) delete entry.noFts;
        throw err;
      });
    }
    return entry.noFts;
  }

  if (!entry.standard) {
    entry.standard = runInitializeSqliteSchema(executor, options).catch((err) => {
      if (entry) delete entry.standard;
      throw err;
    });
  }
  return entry.standard;
}
