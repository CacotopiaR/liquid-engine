/**
 * 存储适配器 —— 离线优先的底层。
 *
 * 设计：所有仓储都建在一个极小的 `KeyValueStore` 抽象上。
 * 这样同一套业务代码可以跑在：
 *   - RN / Expo  → AsyncStorage 或 MMKV（实现 KeyValueStore）
 *   - Web        → localStorage
 *   - Node / 测试 → 内存
 * 换成 WatermelonDB 时，只需另写一个实现 `LiquidDatabase` 的类，
 * 上层 store 完全不用改。
 */

import type {
  AromaTagDefinition,
  BatchHistoryEntry,
  DocumentRepositoryAdapter,
  DocumentRepositoryCapabilities,
  DocumentRepositoryDriver,
  DocumentSearchQuery,
  Ingredient,
  KeyValueStorageAdapter,
  KeyValueStorageCapabilities,
  LibrarySnapshot,
  LibrarySnapshotRecord,
  LiquidDatabase,
  Recipe,
  RecipeCategory,
} from '@liquid/types';
import { UNCATEGORIZED_ID } from '@liquid/types';
import {
  getBrandIngredients,
  getBrandSeedIds,
  normalizeIngredientTaxonomy,
  normalizeRecipeVariants,
  SEED_INGREDIENTS,
  SEED_RECIPE_CATEGORIES,
  SEED_RECIPES,
} from '@liquid/core';
import {
  migrateDatabaseToLatest,
  readStoredSchemaVersion,
  SCHEMA_VERSION,
  type DatabaseMigrationReport,
} from './migrations';

/**
 * 仓储用的 store 抽象。
 *
 * 比 `KeyValueStore` 多一个 `operation()`：把「读 → 改 → 写」整段算作一次写入。
 * 没有它，导入就看不到「有人正读到一半还没写回」这个危险窗口。
 */
export interface RepoStore extends KeyValueStore {
  operation<T>(fn: () => Promise<T>): Promise<T>;
}

/**
 * 最小 KV 抽象（向后兼容别名，等价于 `@liquid/types` 的 `KeyValueStorageAdapter`）。
 */
export type KeyValueStore = KeyValueStorageAdapter;

/**
 * 解析 KV 适配器的能力声明；未显式提供 `capabilities` 时按 `setMany` 存在性保守推导。
 */
export function resolveKeyValueCapabilities(
  store: KeyValueStorageAdapter,
): KeyValueStorageCapabilities {
  if (store.capabilities) {
    return store.capabilities;
  }
  return {
    driver: 'custom',
    persistent: false,
    atomicBatch: typeof store.setMany === 'function',
  };
}

/**
 * 判断 KV 适配器是否具备原子批量提交能力。
 */
export function supportsAtomicBatch(store: KeyValueStorageAdapter): boolean {
  return (
    typeof store.setMany === 'function' &&
    resolveKeyValueCapabilities(store).atomicBatch
  );
}

/**
 * 存储不支持原子提交时抛这个。
 *
 * 单独一个类型是为了让上层能区分「存储能力不足」和「写入真的失败了」：
 * 前者应当在导入前就告诉用户，而不是写到一半才发现。
 */
export class AtomicCommitUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AtomicCommitUnsupportedError';
  }
}

/**
 * 给 KeyValueStore 套一层「写入中」计数。
 *
 * 为什么要有它：导入是个原子操作，它需要一个**安静的**数据状态。
 * 如果在别处有写入正卡在 await 里（用户刚点了保存），导入基于的快照
 * 就是过时的，两边写完谁覆盖谁不确定。
 *
 * 所以导入开始前要问一句「现在有几笔写入在飞」。这个计数只能在
 * 所有写入路径的**必经之处**统计才可靠 —— 那就是 store 本身。
 *
 * 放在这里而不是每个 store 动作里：动作有 12 个，加一遍容易漏；
 * 而所有动作最终都走 store 的 setItem / removeItem / setMany。
 */
class TrackedStore implements KeyValueStore {
  private inFlight = 0;

  /** 当前是否有读-改-写正在执行 */
  private activeOps = 0;

  constructor(private readonly inner: KeyValueStore) {}

  get capabilities(): KeyValueStorageCapabilities {
    return resolveKeyValueCapabilities(this.inner);
  }

  get pending(): number {
    return this.inFlight + this.activeOps;
  }

  /**
   * 把一个「读 → 改 → 写」整体算作一次写入操作。
   *
   * ⚠️ 为什么必须包住**读**：仓储的 upsert 是 `all()` 读全表 → 改 → 写回。
   * 如果只在 setItem 处计数，那么 `all()` 的 await 期间计数还是 0，
   * 导入趁这个空档进来，看到的是一份「即将被覆盖」的快照，
   * 两边写完谁覆盖谁不确定 —— 这正是主管指出的反向竞争。
   *
   * 包住整段之后，从读的第一刻起导入就知道「有人在写，先别动」。
   */
  async operation<T>(fn: () => Promise<T>): Promise<T> {
    this.activeOps += 1;
    try {
      return await fn();
    } finally {
      this.activeOps -= 1;
    }
  }

  async getItem(key: string): Promise<string | null> {
    return this.inner.getItem(key);
  }

  async setItem(key: string, value: string): Promise<void> {
    this.inFlight += 1;
    try {
      await this.inner.setItem(key, value);
    } finally {
      this.inFlight -= 1;
    }
  }

  async removeItem(key: string): Promise<void> {
    this.inFlight += 1;
    try {
      await this.inner.removeItem(key);
    } finally {
      this.inFlight -= 1;
    }
  }

  async getMany(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    if (typeof this.inner.getMany === 'function') {
      return this.inner.getMany(keys);
    }
    const out = new Map<string, string | null>();
    for (const key of keys) {
      out.set(key, await this.inner.getItem(key));
    }
    return out;
  }

  async setMany(entries: readonly (readonly [string, string])[]): Promise<void> {
    if (!supportsAtomicBatch(this.inner) || typeof this.inner.setMany !== 'function') {
      // 不降级：上层 commitLibrary 会先检查能力，走到这里说明判断有漏洞
      throw new AtomicCommitUnsupportedError('底层存储没有批量写入能力。');
    }
    // 原子提交本身就是一个不可分割的操作，不再额外计 activeOps，
    // 否则 commitLibrary 内部的 setMany 会让 pending 永远大于 0。
    this.inFlight += 1;
    try {
      await this.inner.setMany(entries);
    } finally {
      this.inFlight -= 1;
    }
  }

  async removeMany(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    this.inFlight += 1;
    try {
      if (typeof this.inner.removeMany === 'function') {
        await this.inner.removeMany(keys);
      } else {
        for (const key of keys) {
          await this.inner.removeItem(key);
        }
      }
    } finally {
      this.inFlight -= 1;
    }
  }

  async getAllKeys(): Promise<string[]> {
    if (typeof this.inner.getAllKeys === 'function') {
      return this.inner.getAllKeys();
    }
    return [];
  }
}

/**
 * 内存实现 —— 测试、SSR、以及「无持久化降级」时用。
 *
 * 直接实现 `RepoStore`：内存写入是同步的，读-改-写整段不会被别的异步任务插进来，
 * 所以 `operation()` 只需原样执行（仍计数，供上层的竞争检查使用）。
 */
export class MemoryStore implements RepoStore {
  readonly capabilities: KeyValueStorageCapabilities = {
    driver: 'memory',
    persistent: false,
    atomicBatch: true,
  };

  private readonly map = new Map<string, string>();
  private activeOps = 0;

  /** 当前有几个读-改-写在执行 */
  get pending(): number {
    return this.activeOps;
  }

  async operation<T>(fn: () => Promise<T>): Promise<T> {
    this.activeOps += 1;
    try {
      return await fn();
    } finally {
      this.activeOps -= 1;
    }
  }

  async getItem(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }

  async getMany(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    const out = new Map<string, string | null>();
    for (const key of keys) {
      out.set(key, this.map.get(key) ?? null);
    }
    return out;
  }

  async removeMany(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this.map.delete(key);
    }
  }

  async getAllKeys(): Promise<string[]> {
    return [...this.map.keys()];
  }

  /**
   * 批量写入 —— 天然原子。
   *
   * Map 的写入是同步的，中间不会让出事件循环，所以要么全写完、要么一行都没执行。
   * 仍然先做一次全量「预检」再写：万一某个 value 不是字符串，
   * 应该在**动任何数据之前**就失败，而不是写到一半才发现。
   */
  async setMany(entries: readonly (readonly [string, string])[]): Promise<void> {
    for (const [key, value] of entries) {
      if (typeof key !== 'string' || typeof value !== 'string') {
        throw new Error('批量写入的键和值都必须是字符串');
      }
    }
    for (const [key, value] of entries) {
      this.map.set(key, value);
    }
  }

  /** 测试用：看存了多少键 */
  size(): number {
    return this.map.size;
  }

  /** 测试用：导出全部内容 */
  snapshot(): Record<string, string> {
    return Object.fromEntries(this.map.entries());
  }
}

/** 语义化别名：面向 T2-1 持久化适配器契约的内存 KV 实现 */
export const MemoryKeyValueAdapter = MemoryStore;
export type MemoryKeyValueAdapter = MemoryStore;

export const LEGACY_STORAGE_KEYS = {
  ingredients: 'liquid.ingredients.v1',
  recipes: 'liquid.recipes.v1',
  recipeCategories: 'liquid.recipe-categories.v1',
  batches: 'liquid.batches.v1',
  aromaTags: 'liquid.aromatags.v1',
  shelf: 'liquid.shelf.v1',
  snapshots: 'liquid.snapshots.v1',
  seeded: 'liquid.seeded.v1',
  seededIngredientIds: 'liquid.seeded-ingredient-ids.v1',
  schemaVersion: 'liquid.schema.v1',
} as const;

const KEY = LEGACY_STORAGE_KEYS;

/** 当前数据结构版本，由 migrations.ts 统一定义与递增（v2 支持多版本配方谱系） */
export { SCHEMA_VERSION };

/** 读 JSON，坏数据不炸，返回兜底值 */
async function readJson<T>(store: KeyValueStore, key: string, fallback: T): Promise<T> {
  const raw = await store.getItem(key);
  if (raw === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed as T;
  } catch {
    // 损坏的数据不该让吧台开不了工 —— 直接丢弃
    await store.removeItem(key);
    return fallback;
  }
}

/** 读取已投递过的内置原料 id 列表；未记录或损坏时返回 null */
async function readSeededIngredientIds(store: KeyValueStore): Promise<string[] | null> {
  const raw = await store.getItem(KEY.seededIngredientIds);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      await store.removeItem(KEY.seededIngredientIds);
      return null;
    }
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    await store.removeItem(KEY.seededIngredientIds);
    return null;
  }
}

async function writeJson(store: KeyValueStore, key: string, value: unknown): Promise<void> {
  await store.setItem(key, JSON.stringify(value));
}

function toDocumentDriver(kvDriver: KeyValueStorageCapabilities['driver']): DocumentRepositoryDriver {
  if (kvDriver === 'memory') return 'memory';
  if (kvDriver === 'async-storage') return 'async-storage';
  return 'custom';
}

/**
 * 基于 KV 的数据库实现 —— 满足 `LiquidDatabase` 与 `DocumentRepositoryAdapter` 契约。
 */
export class KeyValueDatabase implements DocumentRepositoryAdapter, LiquidDatabase {
  readonly ingredients: IngredientRepo;
  readonly recipes: RecipeRepo;
  readonly recipeCategories: RecipeCategoryRepo;
  readonly batches: BatchHistoryRepo;
  readonly aromaTags: AromaTagRepo;
  readonly shelf: ShelfRepo;

  /**
   * 带写入计数的 store 包装。
   *
   * 所有仓储都拿这一份，于是「有多少写入还没落盘」自动可见，
   * 不需要在 12 个 store 动作里各加一行计数 —— 那样迟早会漏一个。
   */
  private readonly tracked: TrackedStore;

  /** 底层 store（seed / reseed / backfill 等内部读写要用） */
  private readonly store: KeyValueStore;

  constructor(store: KeyValueStore) {
    this.store = store;
    this.tracked = store instanceof TrackedStore ? store : new TrackedStore(store);
    const s = this.tracked;
    this.ingredients = new IngredientRepo(s);
    this.recipes = new RecipeRepo(s);
    this.recipeCategories = new RecipeCategoryRepo(s);
    this.batches = new BatchHistoryRepo(s);
    this.aromaTags = new AromaTagRepo(s);
    this.shelf = new ShelfRepo(s);
  }

  /**
   * 当前还有多少个写操作没落盘完成。
   *
   * 用途：导入前检查。`importLock` 只挡「导入开始后有人来写」，
   * 挡不住反方向 —— 用户点了保存、正卡在 await 里，这时点确认导入，
   * 导入会基于一个「即将被覆盖」的快照做合并，两边互相踩。
   */
  get pendingWriteCount(): number {
    return this.tracked.pending;
  }

  /** 当前文档仓储能力声明（KV 实现无原生 FTS5，全文检索走内存过滤回退） */
  get capabilities(): DocumentRepositoryCapabilities {
    const kvCaps = resolveKeyValueCapabilities(this.store);
    return {
      driver: toDocumentDriver(kvCaps.driver),
      persistent: kvCaps.persistent,
      atomicCommit: supportsAtomicBatch(this.store),
      fullTextSearch: false,
    };
  }

  /** 按关键词检索原料（KV 适配器内存过滤兜底实现） */
  async searchIngredients(options: DocumentSearchQuery): Promise<Ingredient[]> {
    const all = await this.ingredients.all();
    const q = options.query.trim().toLowerCase();
    const filtered =
      q === ''
        ? all
        : all.filter((ing) => {
            if (ing.name.toLowerCase().includes(q)) return true;
            if ((ing.nameEn ?? '').toLowerCase().includes(q)) return true;
            if ((ing.vendor ?? '').toLowerCase().includes(q)) return true;
            if ((ing.origin ?? '').toLowerCase().includes(q)) return true;
            if ((ing.barcode ?? '').toLowerCase().includes(q)) return true;
            if ((ing.notes ?? '').toLowerCase().includes(q)) return true;
            if (ing.aromaTags.some((tag) => tag.toLowerCase().includes(q))) return true;
            return false;
          });
    if (options.limit !== undefined && options.limit >= 0) {
      return filtered.slice(0, options.limit);
    }
    return filtered;
  }

  /** 按关键词与分类检索配方/自制 SOP（KV 适配器内存过滤兜底实现） */
  async searchRecipes(options: DocumentSearchQuery): Promise<Recipe[]> {
    const [allRecipes, allIngredients] = await Promise.all([
      this.recipes.all(),
      this.ingredients.all(),
    ]);
    const ingredientById = new Map(allIngredients.map((i) => [i.id, i]));
    const q = options.query.trim().toLowerCase();
    const categoryId = options.categoryId;

    const filtered = allRecipes.filter((r) => {
      if (categoryId !== undefined && categoryId !== null) {
        if ((r.categoryId ?? UNCATEGORIZED_ID) !== categoryId) return false;
      }
      if (q === '') return true;
      if (r.name.toLowerCase().includes(q)) return true;
      if ((r.versionLabel ?? '').toLowerCase().includes(q)) return true;
      if ((r.notes ?? '').toLowerCase().includes(q)) return true;
      if ((r.aromaTags ?? []).some((tag) => tag.toLowerCase().includes(q))) return true;
      if (
        r.lines.some((line) =>
          (ingredientById.get(line.ingredientId)?.name ?? '').toLowerCase().includes(q),
        )
      ) {
        return true;
      }
      if (
        (r.prepComponents ?? []).some((comp) =>
          (ingredientById.get(comp.ingredientId)?.name ?? '').toLowerCase().includes(q),
        )
      ) {
        return true;
      }
      return false;
    });

    if (options.limit !== undefined && options.limit >= 0) {
      return filtered.slice(0, options.limit);
    }
    return filtered;
  }

  /**
   * 四张表一次提交 —— 导入专用。
   *
   * 关键点：**不在这里循环调用四个 set()**。那还是四次独立写入，
   * 中途失败就留下半新半旧，而且不会报错。
   *
   * 真正能保证原子性的是底层 `KeyValueStore.setMany()`：
   *   - AsyncStorage 适配器 → 一次 `multiSet`，Android 侧包在 SQLite 事务里
   *   - 内存适配器 → 同步批量写入，天然原子
   *   - 做不到原子能力的适配器 → 抛错，**不降级**
   *
   * 如果 store 没实现 setMany（比如 Web 上的 localStorage 实现），
   * 这里直接拒绝，而不是偷偷退回四次写入。
   */
  async commitLibrary(snapshot: LibrarySnapshot): Promise<void> {
    if (!supportsAtomicBatch(this.store)) {
      throw new AtomicCommitUnsupportedError(
        '当前存储不支持一次性提交，为避免导入中途失败留下残缺数据，已拒绝执行。',
      );
    }

    const entries: [string, string][] = [
      [KEY.ingredients, JSON.stringify(snapshot.ingredients)],
      [KEY.recipes, JSON.stringify(snapshot.recipes)],
      [KEY.recipeCategories, JSON.stringify(snapshot.recipeCategories)],
      [KEY.aromaTags, JSON.stringify(snapshot.aromaTags)],
    ];

    // 用 tracked 提交，这样 pendingWriteCount 也会把这个提交算进去 ——
    // 导入自身进行中时，别的写入看到计数不为 0 就会等。
    await this.tracked.setMany(entries);
  }

  async listSnapshots(limit = 10): Promise<LibrarySnapshotRecord[]> {
    const all = await readJson<LibrarySnapshotRecord[]>(this.tracked, KEY.snapshots, []);
    const sorted = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const max = Math.max(0, Math.floor(limit));
    return sorted.slice(0, max);
  }

  async getSnapshotById(id: string): Promise<LibrarySnapshotRecord | null> {
    const all = await readJson<LibrarySnapshotRecord[]>(this.tracked, KEY.snapshots, []);
    return all.find((item) => item.id === id) ?? null;
  }

  async saveSnapshot(record: LibrarySnapshotRecord): Promise<void> {
    await this.tracked.operation(async () => {
      const all = await readJson<LibrarySnapshotRecord[]>(this.tracked, KEY.snapshots, []);
      const filtered = all.filter((item) => item.id !== record.id);
      filtered.unshift(record);
      filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      await writeJson(this.tracked, KEY.snapshots, filtered);
    });
  }

  async deleteSnapshot(id: string): Promise<void> {
    await this.tracked.operation(async () => {
      const all = await readJson<LibrarySnapshotRecord[]>(this.tracked, KEY.snapshots, []);
      await writeJson(
        this.tracked,
        KEY.snapshots,
        all.filter((item) => item.id !== id),
      );
    });
  }

  async pruneSnapshots(maxCount: number): Promise<number> {
    const keep = Math.max(0, Math.floor(maxCount));
    return this.tracked.operation(async () => {
      const all = await readJson<LibrarySnapshotRecord[]>(this.tracked, KEY.snapshots, []);
      const sorted = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (sorted.length <= keep) return 0;
      const removed = sorted.length - keep;
      await writeJson(this.tracked, KEY.snapshots, sorted.slice(0, keep));
      return removed;
    });
  }

  /**
   * 幂等写入种子数据：只在首次运行时写。
   *
   * 写入两类原料：
   *   - SEED_INGREDIENTS：吧台自己的基础库存与自制原料（37 条）
   *   - BRAND_INGREDIENTS：品牌酒水库（脚本生成，约 80 条）
   *
   * 默认酒架只放 SEED_INGREDIENTS —— 品牌库是「可选货架」，
   * 上千种酒全塞进下拉列表反而没法用。要用的自己上架（可一键按分类上架）。
   */
  async seed(): Promise<void> {
    const seeded = await this.store.getItem(KEY.seeded);
    if (seeded === '1') {
      // 老库补齐与幂等安全迁移：
      //   1. 分类是 0.2.x 才加的，当时的安装已经 seeded=1，不打补丁老库永远看不到分类
      //   2. 品牌原料库随版本扩充，给已初始化老库增量补入新增内置原料（仅进全局库，不碰酒架、不覆盖修改、不复活已删条目）
      //   3. Schema v1 → v2 幂等非破坏性迁移：为存量配方回填默认家族、版本类型、版本标签与主版本标记
      await this.backfillRecipeCategories();
      await this.backfillSeedIngredients();
      await this.migrate();
      return;
    }

    const brandIngredients = getBrandIngredients();
    const allBuiltInIds: readonly string[] = [
      ...SEED_INGREDIENTS.map((i) => i.id),
      ...brandIngredients.map((i) => i.id),
    ];
    const { ingredients: normalizedBase } = normalizeIngredientTaxonomy(SEED_INGREDIENTS);
    const { ingredients: normalizedBrands } = normalizeIngredientTaxonomy(brandIngredients);
    const { recipes: normalizedSeeds } = normalizeRecipeVariants(SEED_RECIPES);
    await this.ingredients.upsertMany([...normalizedBase, ...normalizedBrands]);
    await this.recipes.upsertMany(normalizedSeeds);
    await this.recipeCategories.set(SEED_RECIPE_CATEGORIES);
    await this.shelf.set(SEED_INGREDIENTS.map((i) => i.id));
    await writeJson(
      this.tracked,
      KEY.seededIngredientIds,
      allBuiltInIds,
    );
    await writeJson(this.store, KEY.schemaVersion, SCHEMA_VERSION);
    await this.store.setItem(KEY.seeded, '1');
  }

  /**
   * 执行数据库版本迁移（幂等、非破坏性）。
   * 若底层存储支持 `setMany`（Android SQLite 事务），则原子写入迁移后的配方、原料与最新版本号。
   */
  async migrate(): Promise<DatabaseMigrationReport> {
    return this.tracked.operation(async () => {
      const fromVersion = await readStoredSchemaVersion(this.store);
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
      const targetStore: KeyValueStore = supportsAtomicBatch(this.store)
        ? this.tracked
        : this.store;
      const report = await migrateDatabaseToLatest(targetStore, recipes, ingredients);
      return {
        fromVersion: report.fromVersion,
        toVersion: report.toVersion,
        migratedCount: report.migratedCount,
        migratedIngredientCount: report.migratedIngredientCount,
        performedWrite: report.performedWrite,
      };
    });
  }

  /**
   * 给老库补分类，**幂等**。
   *
   * 三条规则：
   *   1. 分类表是空的才写种子分类 —— 用户删光自己建的分类后，不该被塞回来
   *   2. 配方没有 categoryId 的才补 —— 用户手动归过类的不能覆盖
   *   3. 补的时候按 `isHomemadeComponent` 分流：SOP 进糖浆类，成品酒进经典类
   *
   * 这段会被每次启动调用，所以必须能重复跑且结果不变。
   */
  private async backfillRecipeCategories(): Promise<void> {
    const existing = await this.recipeCategories.all();
    if (existing.length === 0) {
      await this.recipeCategories.set(SEED_RECIPE_CATEGORIES);
    }

    const recipes = await this.recipes.all();
    const orphaned = recipes.filter((r) => r.categoryId === undefined);
    if (orphaned.length === 0) return;

    const patched = orphaned.map((r) => ({
      ...r,
      categoryId: r.isHomemadeComponent === true ? 'cat-syrup' : 'cat-classic',
    }));

    // 只回写被补齐的那几条，不整表覆盖 —— 免得把并发写入的其他配方冲掉
    for (const r of patched) {
      await this.recipes.upsert(r);
    }
  }

  /**
   * 给已初始化的老库增量补入新增内置原料，**幂等且非破坏性**。
   *
   * 四条硬性安全边界：
   *   1. **只进全局库，不碰「我的酒架」（shelf）**：避免新增品牌原料污染用户已整理的吧台酒架。
   *   2. **绝不覆盖本地已有条目**：老库里已存在的 id（无论用户是否改过参数）原样保留。
   *   3. **尊重用户删除（不复活）**：用 `KEY.seededIngredientIds` 记录已投递过的内置原料 id。
   *      一旦某个 id 已经投递过，后续即使不在 `ingredients` 表里，也说明是被用户主动删掉的，绝不再塞回去。
   *   4. **无新增时零写入**：常规启动若没有新内置 id，直接短路返回，不读全表也不写盘。
   */
  private async backfillSeedIngredients(): Promise<void> {
    const allBuiltInIds: readonly string[] = [
      ...SEED_INGREDIENTS.map((i) => i.id),
      ...getBrandSeedIds(),
    ];

    const previouslySeeded = await readSeededIngredientIds(this.store);
    if (previouslySeeded !== null) {
      const prevSet = new Set(previouslySeeded);
      const unseenIds = allBuiltInIds.filter((id) => !prevSet.has(id));
      if (unseenIds.length === 0) return;

      const unseenIdSet = new Set(unseenIds);
      const allBuiltIn: readonly Ingredient[] = [...SEED_INGREDIENTS, ...getBrandIngredients()];
      const unseen = allBuiltIn.filter((i) => unseenIdSet.has(i.id));
      await this.ingredients.insertMissing(unseen);
      const mergedIds = [...new Set([...previouslySeeded, ...allBuiltInIds])];
      await writeJson(this.tracked, KEY.seededIngredientIds, mergedIds);
      return;
    }

    // 0.2.6 及更早的老库：已有 seeded='1'，但当时尚未记录 seededIngredientIds。
    // 首轮升级把缺失的内置原料补入全局库（不覆盖已有 id、不动酒架），并建立已投递清单。
    const allBuiltIn: readonly Ingredient[] = [...SEED_INGREDIENTS, ...getBrandIngredients()];
    await this.ingredients.insertMissing(allBuiltIn);
    await writeJson(this.tracked, KEY.seededIngredientIds, allBuiltInIds);
  }

  /** 强制重置为种子数据（研发实验室里改坏了可以还原） */
  async reseed(): Promise<void> {
    await this.store.removeItem(KEY.seeded);
    await this.store.removeItem(KEY.seededIngredientIds);
    await this.store.removeItem(KEY.ingredients);
    await this.store.removeItem(KEY.recipes);
    await this.store.removeItem(KEY.recipeCategories);
    await this.seed();
  }

  /** 清空全部用户数据（含自定义原料与标签），回到纯种子状态 */
  async factoryReset(): Promise<void> {
    await this.store.removeItem(KEY.seeded);
    await this.store.removeItem(KEY.seededIngredientIds);
    await this.store.removeItem(KEY.ingredients);
    await this.store.removeItem(KEY.recipes);
    await this.store.removeItem(KEY.recipeCategories);
    await this.store.removeItem(KEY.batches);
    await this.store.removeItem(KEY.aromaTags);
    await this.store.removeItem(KEY.shelf);
    await this.store.removeItem(KEY.snapshots);
    await this.seed();
  }

  async close(): Promise<void> {
    // KV 无需释放；WatermelonDB 实现里会关连接
  }
}

class IngredientRepo {
  constructor(private readonly store: RepoStore) {}

  async all(): Promise<Ingredient[]> {
    return readJson<Ingredient[]>(this.store, KEY.ingredients, []);
  }

  async findById(id: string): Promise<Ingredient | null> {
    const list = await this.all();
    return list.find((i) => i.id === id) ?? null;
  }

  async upsert(ingredient: Ingredient): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      const idx = list.findIndex((i) => i.id === ingredient.id);
      if (idx >= 0) list[idx] = ingredient;
      else list.push(ingredient);
      await writeJson(this.store, KEY.ingredients, list);
    });
  }

  async upsertMany(items: readonly Ingredient[]): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      const map = new Map(list.map((i) => [i.id, i]));
      for (const item of items) map.set(item.id, item);
      await writeJson(this.store, KEY.ingredients, [...map.values()]);
    });
  }

  /**
   * 仅插入库里尚不存在的原料 —— 老库增量补种专用。
   *
   * 与 `upsertMany` 的核心区别：**绝不覆盖已有条目**。
   * 用户可能实测并修改过内置原料的 ABV / Brix / 备注 / 风味标签，
   * 增量补种只能补「新面孔」，老面孔一个字段都不许动。
   */
  async insertMissing(items: readonly Ingredient[]): Promise<number> {
    if (items.length === 0) return 0;
    return this.store.operation(async () => {
      const list = await this.all();
      const existingIds = new Set(list.map((i) => i.id));
      const toAdd = items.filter((item) => !existingIds.has(item.id));
      if (toAdd.length === 0) return 0;
      await writeJson(this.store, KEY.ingredients, [...list, ...toAdd]);
      return toAdd.length;
    });
  }

  /**
   * 整表覆盖。
   *
   * 和 upsertMany 的区别：这个**不做合并**，传进来什么就是什么。
   * 导入时用它是为了「要么全成、要么不成」—— 逐条 upsert 中途失败会留下
   * 一半新一半旧的中间状态，用户看到的库是残缺的。
   */
  async set(items: readonly Ingredient[]): Promise<void> {
    return this.store.operation(async () => {
      await writeJson(this.store, KEY.ingredients, [...items]);
    });
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      await writeJson(
        this.store,
        KEY.ingredients,
        list.filter((i) => i.id !== id),
      );
    });
  }
}

class RecipeRepo {
  constructor(private readonly store: RepoStore) {}

  async all(): Promise<Recipe[]> {
    return readJson<Recipe[]>(this.store, KEY.recipes, []);
  }

  async findById(id: string): Promise<Recipe | null> {
    const list = await this.all();
    return list.find((r) => r.id === id) ?? null;
  }

  async upsert(recipe: Recipe): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      const idx = list.findIndex((r) => r.id === recipe.id);
      if (idx >= 0) list[idx] = recipe;
      else list.push(recipe);
      await writeJson(this.store, KEY.recipes, list);
    });
  }

  async upsertMany(items: readonly Recipe[]): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      const map = new Map(list.map((r) => [r.id, r]));
      for (const item of items) map.set(item.id, item);
      await writeJson(this.store, KEY.recipes, [...map.values()]);
    });
  }

  /** 整表覆盖 —— 导入时用，保证不会留下半新半旧的中间状态 */
  async set(items: readonly Recipe[]): Promise<void> {
    return this.store.operation(async () => {
      await writeJson(this.store, KEY.recipes, [...items]);
    });
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      await writeJson(
        this.store,
        KEY.recipes,
        list.filter((r) => r.id !== id),
      );
    });
  }
}

/**
 * 配方分类仓储。
 *
 * 读的时候按 `order` 排好再返回 —— 排序是展示语义，放在仓储里做，
 * 调用方（store / UI）就不用每人重写一遍比较函数，也不会有人忘了排。
 */
class RecipeCategoryRepo {
  constructor(private readonly store: RepoStore) {}

  async all(): Promise<RecipeCategory[]> {
    const list = await readJson<RecipeCategory[]>(this.store, KEY.recipeCategories, []);
    // 复制一份再排，别让 sort 改动缓存里的数组顺序
    return [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  async upsert(category: RecipeCategory): Promise<void> {
    return this.store.operation(async () => {
      const list = await readJson<RecipeCategory[]>(this.store, KEY.recipeCategories, []);
      const idx = list.findIndex((c) => c.id === category.id);
      if (idx >= 0) list[idx] = category;
      else list.push(category);
      await writeJson(this.store, KEY.recipeCategories, list);
    });
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await readJson<RecipeCategory[]>(this.store, KEY.recipeCategories, []);
      await writeJson(
        this.store,
        KEY.recipeCategories,
        list.filter((c) => c.id !== id),
      );
    });
  }

  async set(items: readonly RecipeCategory[]): Promise<void> {
    return this.store.operation(async () => {
      await writeJson(this.store, KEY.recipeCategories, [...items]);
    });
  }
}

class BatchHistoryRepo {
  /** 历史记录上限，防止本地存储无限膨胀 */
  static readonly MAX_ENTRIES = 200;

  constructor(private readonly store: RepoStore) {}

  async recent(limit: number): Promise<BatchHistoryEntry[]> {
    const list = await readJson<BatchHistoryEntry[]>(this.store, KEY.batches, []);
    return [...list]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(0, limit));
  }

  async append(entry: BatchHistoryEntry): Promise<void> {
    const list = await readJson<BatchHistoryEntry[]>(this.store, KEY.batches, []);
    list.push(entry);
    // 只保留最近 N 条
    const trimmed =
      list.length > BatchHistoryRepo.MAX_ENTRIES
        ? [...list]
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .slice(list.length - BatchHistoryRepo.MAX_ENTRIES)
        : list;
    await writeJson(this.store, KEY.batches, trimmed);
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await readJson<BatchHistoryEntry[]>(this.store, KEY.batches, []);
      await writeJson(
        this.store,
        KEY.batches,
        list.filter((e) => e.id !== id),
      );
    });
  }
}

/**
 * 自定义风味标签仓储。
 *
 * 只存**用户自己加的**标签；内置的 80 个分子标签在代码里（aromaTags.ts），
 * 不落盘 —— 落盘会因为版本升级而出现新旧混杂。
 * 读取时由调用方用 `mergeTagRegistry()` 把两边合起来。
 */
class AromaTagRepo {
  constructor(private readonly store: RepoStore) {}

  async all(): Promise<AromaTagDefinition[]> {
    return readJson<AromaTagDefinition[]>(this.store, KEY.aromaTags, []);
  }

  async findById(id: string): Promise<AromaTagDefinition | null> {
    const list = await this.all();
    return list.find((t) => t.id === id) ?? null;
  }

  async upsert(tag: AromaTagDefinition): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      const idx = list.findIndex((t) => t.id === tag.id);
      // 内置标签不允许被用户覆盖，这里强制打上 isCustom
      const stored: AromaTagDefinition = { ...tag, isCustom: true };
      if (idx >= 0) list[idx] = stored;
      else list.push(stored);
      await writeJson(this.store, KEY.aromaTags, list);
    });
  }

  /**
   * 整表覆盖 —— 导入时用。
   *
   * 补这个方法是因为 `applyImport` 原来对标签**逐条 upsert**：
   * 50 个标签就是 50 次「读全表 + 写全表」，慢且中途失败会留下半新半旧的标签表。
   * 现在和另外三张表一样，一次写完。
   */
  async set(items: readonly AromaTagDefinition[]): Promise<void> {
    return this.store.operation(async () => {
      await writeJson(this.store, KEY.aromaTags, [...items]);
    });
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      await writeJson(
        this.store,
        KEY.aromaTags,
        list.filter((t) => t.id !== id),
      );
    });
  }
}

/**
 * 本店酒架仓储。
 *
 * 只存原料 id 的数组。用数组而不是 Set，因为要落盘成 JSON；
 * 读的时候调用方自己转 Set 做 O(1) 查找。
 *
 * 关键点：**不在这里做存在性校验**。
 * 原料被删掉之后，酒架上残留的 id 是无害的 —— 展示时过滤掉即可。
 * 反过来，如果这里强制校验，删原料就得同时改两处，容易漏。
 */
export class ShelfRepo {
  constructor(private readonly store: RepoStore) {}

  async all(): Promise<string[]> {
    const list = await readJson<string[]>(this.store, KEY.shelf, []);
    return list.filter((id): id is string => typeof id === 'string');
  }

  async set(ids: readonly string[]): Promise<void> {
    return this.store.operation(async () => {
      // 去重，保序 —— 上架顺序对吧台来说是有意义的（常用的排前面）
      const seen = new Set<string>();
      const out: string[] = [];
      for (const id of ids) {
        if (typeof id !== 'string' || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
      }
      await writeJson(this.store, KEY.shelf, out);
    });
  }

  async add(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      if (list.includes(id)) return;
      list.push(id);
      await writeJson(this.store, KEY.shelf, list);
    });
  }

  async remove(id: string): Promise<void> {
    return this.store.operation(async () => {
      const list = await this.all();
      await writeJson(
        this.store,
        KEY.shelf,
        list.filter((x) => x !== id),
      );
    });
  }
}
