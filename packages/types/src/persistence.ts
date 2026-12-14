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

// ─────────────── 滚动快照与备份提醒契约（Phase 3 / T3-2） ───────────────

/** 本地滚动快照触发原因 */
export type SnapshotReason = 'auto' | 'manual' | 'pre_import' | 'pre_restore';

/** 单条本地滚动快照记录（严禁包含任何 API Key 或敏感凭据） */
export interface LibrarySnapshotRecord {
  id: string;
  reason: SnapshotReason | string;
  createdAt: string;
  /** 可选简短说明（如「导入前自动保护」「手动备份点」） */
  note?: string;
  payload: LibrarySnapshot;
}

/** 面向 UI 列表展示的轻量快照摘要（不含整库大数组） */
export interface LibrarySnapshotSummary {
  id: string;
  reason: SnapshotReason | string;
  createdAt: string;
  note?: string;
  recipeCount: number;
  ingredientCount: number;
  categoryCount: number;
  aromaTagCount: number;
}

/** 外部备份提醒元数据（持久化于 KV，不随 transfer 导出） */
export interface BackupReminderMeta {
  /** 最近一次用户主动完成外部备份（分享或导出至 Downloads）的 ISO 时间 */
  lastExternalBackupAt: string | null;
  /** 最近一次本地业务库变更的 ISO 时间 */
  lastMutationAt: string | null;
  /** 自上次外部备份以来累计的变更次数 */
  changesSinceBackup: number;
  /** 用户点「稍后提醒」后的静默截止 ISO 时间 */
  snoozedUntil: string | null;
  /** 最近一次自动滚动快照时间 */
  lastAutoSnapshotAt: string | null;
}

/** 备份提醒评估结果 */
export interface BackupReminderStatus {
  shouldRemind: boolean;
  level: 'none' | 'gentle' | 'urgent';
  reason: string | null;
  daysSinceBackup: number | null;
  changesSinceBackup: number;
}

/** 同步状态，用于离线优先 UI 提示 */
export type SyncState = 'local_only' | 'syncing' | 'synced' | 'offline_pending' | 'conflict';

// ─────────────── 持久化适配器契约（Phase 2 / T2-1） ───────────────

/** 轻量键值存储驱动类型标识 */
export type KeyValueStorageDriver =
  | 'memory'
  | 'async-storage'
  | 'sqlite-kv'
  | 'mmkv'
  | 'web-local-storage'
  | 'custom';

/** 轻量键值存储能力声明 */
export interface KeyValueStorageCapabilities {
  readonly driver: KeyValueStorageDriver;
  /** 是否具备跨应用重启的本地持久化能力 */
  readonly persistent: boolean;
  /** `setMany` 是否具备真正的单事务/同步原子批量提交语义 */
  readonly atomicBatch: boolean;
}

/**
 * 轻量键值存储适配器契约。
 *
 * 面向偏好设置（主题）、筛选态、AI 非敏感配置、离线反馈草稿与内部元信息键。
 *
 * 安全红线：LLM API Key 等高敏凭证**严禁**写入本适配器，必须继续独占原生安全存储（Keystore / Keychain）
 * 或 Web 进程内存兜底。
 */
export interface KeyValueStorageAdapter {
  readonly capabilities?: KeyValueStorageCapabilities;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  /** 批量读取（可选，供迁移与初始化减少往返） */
  getMany?(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>>;
  /**
   * 原子批量写入（可选）。
   * 仅当底层驱动可保证「全写成功或全失败」时才允许实现此方法；
   * 禁止用循环 `setItem` 伪造原子能力。
   */
  setMany?(entries: readonly (readonly [string, string])[]): Promise<void>;
  /** 批量删除（可选） */
  removeMany?(keys: readonly string[]): Promise<void>;
  /** 枚举已有键名（可选，供版本迁移扫描） */
  getAllKeys?(): Promise<string[]>;
}

/** 结构化文档仓储驱动类型标识 */
export type DocumentRepositoryDriver = 'memory' | 'async-storage' | 'sqlite' | 'custom';

/** 结构化文档仓储能力声明 */
export interface DocumentRepositoryCapabilities {
  readonly driver: DocumentRepositoryDriver;
  /** 是否具备跨重启的本地持久化能力 */
  readonly persistent: boolean;
  /** `commitLibrary` 是否具备真正的原子事务提交能力 */
  readonly atomicCommit: boolean;
  /** 是否具备原生全文索引检索能力（如 SQLite FTS5） */
  readonly fullTextSearch: boolean;
}

/** 结构化集合检索查询参数（供 SQLite FTS5 与内存回退检索统一复用） */
export interface DocumentSearchQuery {
  /** 关键词（匹配中英文名称、品牌、芳香分子标签、备注等） */
  readonly query: string;
  /** 可选返回条数上限 */
  readonly limit?: number;
  /** 可选分类过滤（配方检索时生效） */
  readonly categoryId?: string | null;
}

/**
 * 结构化文档仓储适配器契约。
 *
 * 面向配方、原料、配方分类、芳香分子标签、本店酒架、Pre-batch 历史与自制 SOP 等业务集合，
 * 显式声明持久化、原子提交与全文检索能力，向上屏蔽底层 AsyncStorage / SQLite / 内存驱动差异。
 */
export interface DocumentRepositoryAdapter extends LiquidDatabase {
  readonly capabilities: DocumentRepositoryCapabilities;
  /** 按关键词检索原料（SQLite FTS5 或内存回退） */
  searchIngredients?(options: DocumentSearchQuery): Promise<Ingredient[]>;
  /** 按关键词检索配方与自制 SOP（SQLite FTS5 或内存回退） */
  searchRecipes?(options: DocumentSearchQuery): Promise<Recipe[]>;
  /** 读取本地滚动快照列表（按 createdAt 倒序） */
  listSnapshots?(limit?: number): Promise<LibrarySnapshotRecord[]>;
  /**
   * 轻量读取本地滚动快照摘要（仅返回计数与元信息，不传输/反序列化整库大载荷）。
   * 供启动与列表页快速渲染使用；未实现时上层自动回退至 `listSnapshots`。
   */
  listSnapshotSummaries?(limit?: number): Promise<LibrarySnapshotSummary[]>;
  /** 按 id 读取单条本地滚动快照 */
  getSnapshotById?(id: string): Promise<LibrarySnapshotRecord | null>;
  /** 写入一条本地滚动快照 */
  saveSnapshot?(record: LibrarySnapshotRecord): Promise<void>;
  /** 删除指定 id 的快照 */
  deleteSnapshot?(id: string): Promise<void>;
  /** 裁剪本地快照，仅保留最新的 maxCount 条（返回被清理条数） */
  pruneSnapshots?(maxCount: number): Promise<number>;
}

/** 运行时注入到 `@liquid/state` 的持久化适配器组合 */
export interface StorageAdapterBundle {
  readonly kv: KeyValueStorageAdapter;
  readonly documents: DocumentRepositoryAdapter;
}
