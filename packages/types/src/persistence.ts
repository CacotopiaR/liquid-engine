/**
 * 持久化层共享类型（WatermelonDB / SQLite / 内存适配器共用）
 *
 * 注：成本字段已移除。
 */

import type { Ingredient } from './ingredient';
import type { Recipe, RecipeCategory } from './recipe';
import type { PrepSheet } from './batch';
import type { AromaTagDefinition } from './ingredient';

/** 一条 pre-batch 历史记录 */
export interface BatchHistoryEntry {
  id: string;
  recipeId: string;
  recipeName: string;
  /** 生成时快照的目标杯数 */
  servings: number;
  targetVolumeMl: number;
  waterHandling: 'premixed' | 'concentrate';
  yieldLossRate: number;
  totalBatchWeightG: number;
  /** 完整备料单快照 —— 历史记录必须可复现，所以整份存下来 */
  sheet: PrepSheet;
  createdAt: string;
}

/** 仓储接口：本地库和 Supabase 都实现它 */
export interface IngredientRepository {
  all(): Promise<Ingredient[]>;
  findById(id: string): Promise<Ingredient | null>;
  upsert(ingredient: Ingredient): Promise<void>;
  remove(id: string): Promise<void>;
  /** 整表覆盖 —— 批量导入时用，避免几百次 upsert 的中间状态 */
  set(items: readonly Ingredient[]): Promise<void>;
}

export interface RecipeRepository {
  all(): Promise<Recipe[]>;
  findById(id: string): Promise<Recipe | null>;
  upsert(recipe: Recipe): Promise<void>;
  remove(id: string): Promise<void>;
  /** 整表覆盖 —— 批量导入时用 */
  set(items: readonly Recipe[]): Promise<void>;
}

/** 配方分类仓储 —— 与配方分开存，改名不影响已引用的配方 */
export interface RecipeCategoryRepository {
  all(): Promise<RecipeCategory[]>;
  upsert(category: RecipeCategory): Promise<void>;
  remove(id: string): Promise<void>;
  /** 整表覆盖，用于批量改顺序 */
  set(items: readonly RecipeCategory[]): Promise<void>;
}

export interface BatchHistoryRepository {
  /** 按时间倒序 */
  recent(limit: number): Promise<BatchHistoryEntry[]>;
  append(entry: BatchHistoryEntry): Promise<void>;
  remove(id: string): Promise<void>;
}

/** 自定义风味标签仓储 */
export interface AromaTagRepository {
  all(): Promise<AromaTagDefinition[]>;
  upsert(tag: AromaTagDefinition): Promise<void>;
  remove(id: string): Promise<void>;
  /** 整表覆盖 —— 导入时用，避免几百次 upsert 的中间状态 */
  set(items: readonly AromaTagDefinition[]): Promise<void>;
}

/**
 * 本店酒架仓储
 *
 * 全局库可能有上千种原料，但吧台每天真正会用到的就那么几十种。
 * 「上架」就是把某个原料放进本店酒架 —— 只有上架的原料才会出现在
 * 配方编辑的下拉列表里。这里只存 id，不复制原料本体，
 * 免得同一个原料在两个地方各存一份、改了一处另一处不同步。
 */
export interface ShelfRepository {
  all(): Promise<string[]>;
  /** 整表覆盖，用于批量上架 / 清空 */
  set(ids: readonly string[]): Promise<void>;
  add(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** 数据库门面 */
export interface LiquidDatabase {
  ingredients: IngredientRepository;
  recipes: RecipeRepository;
  /** 配方分类（成品酒与自制 SOP 共用） */
  recipeCategories: RecipeCategoryRepository;
  batches: BatchHistoryRepository;
  aromaTags: AromaTagRepository;
  /** 本店酒架（只存原料 id） */
  shelf: ShelfRepository;
  /** 写入种子数据（幂等） */
  seed(): Promise<void>;
  /**
   * 还有多少笔写入没落盘完成。
   *
   * 导入前必须为 0：否则导入基于的快照可能正被一次未完成的写入覆盖，
   * 两边写完谁赢不确定。
   */
  pendingWriteCount: number;
  /**
   * 一次性提交整份配方库（四张表）。
   *
   * 为什么需要它：导入会同时改 ingredients / recipes / recipeCategories / aromaTags。
   * 分别调四个 `set()` 是四次独立写入 —— 中途失败或被杀进程，磁盘上就留下
   * 「原料是新的、配方还是旧的」这种不一致状态，而且不会报错。
   *
   * 约定：**要么四张表全写成功，要么一张都不写。**
   * 实现方如果做不到真正的原子性，必须抛 `AtomicCommitUnsupportedError`，
   * **不允许退化成四次普通写入再假装成功。**
   */
  commitLibrary(snapshot: LibrarySnapshot): Promise<void>;
  /** 关闭连接 */
  close(): Promise<void>;
}

/** 一次性提交的四张表 */
export interface LibrarySnapshot {
  ingredients: readonly Ingredient[];
  recipes: readonly Recipe[];
  recipeCategories: readonly RecipeCategory[];
  aromaTags: readonly AromaTagDefinition[];
}

/** 同步状态，用于离线优先 UI 提示 */
export type SyncState = 'local_only' | 'syncing' | 'synced' | 'offline_pending' | 'conflict';
