/**
 * Zustand Store —— 应用状态中枢。
 *
 * 设计原则：
 *   1. 派生量（ABV / 平衡 / 备料单）**不存**，用 selector 现算。
 *      存派生量一定会出现「状态不同步」的 bug，而引擎算一次就几微秒。
 *   2. 所有写操作先改内存（立刻响应 UI），再落库（离线优先）。
 *      落库失败进 `pendingWrites`，联网后重放。
 *   3. 不做乐观并发控制 —— 单机吧台不存在多端同时改同一个配方。
 */

import { create } from 'zustand';
import type {
  AromaTagDefinition,
  BackupReminderMeta,
  BackupReminderStatus,
  BatchHistoryEntry,
  DocumentRepositoryAdapter,
  ForkRecipeInput,
  Ingredient,
  LibrarySnapshot,
  LibrarySnapshotRecord,
  LibrarySnapshotSummary,
  LiquidDatabase,
  Recipe,
  RecipeCategory,
  RecipeFamilyGroup,
  RecipeVariantType,
  SnapshotReason,
  SyncState,
  Technique,
} from '@liquid/types';
import {
  buildExportPayload,
  buildForkedRecipe,
  buildIndex,
  cloneRecipeDeep,
  createCustomTag,
  getCachedIngredientIndex,
  getMultiVersionFamilyIds,
  groupIngredientsByCategory,
  groupRecipesByFamily,
  inferDefaultVariantType,
  inferDefaultVersionLabel,
  mergeImport,
  mergeTagRegistry,
  parseTransfer,
  resolveRecipeFamilyId,
  SEED_INGREDIENTS,
} from '@liquid/core';
import type {
  GroupedIngredients,
  ImportOptions,
  ImportResult,
  ImportSummary,
  IngredientSearchIndex,
} from '@liquid/core';
import { getDocumentRepositoryAdapter, getKeyValueAdapter } from '../persistence/adapters';
import {
  createDefaultBackupReminderMeta,
  DEFAULT_MAX_ROLLING_SNAPSHOTS,
  evaluateBackupReminder,
  loadBackupReminderMeta,
  recordExternalBackupMeta,
  recordLibraryMutationMeta,
  sanitizeLibrarySnapshot,
  saveBackupReminderMeta,
  shouldTakeAutoSnapshot,
  snoozeBackupReminderMeta,
  toSnapshotSummary,
} from '../persistence/snapshots';

/** 默认上架的原料：内置种子。品牌库需要调酒师自己挑着上架。 */
const SEED_INGREDIENT_IDS: readonly string[] = SEED_INGREDIENTS.map((i) => i.id);

export interface CreateRecipeInput {
  name?: string;
  isHomemadeComponent?: boolean;
  categoryId?: string;
  technique?: Technique;
  versionLabel?: string;
  variantType?: RecipeVariantType;
}

export interface LiquidState {
  // —— 数据 ——
  ingredients: Ingredient[];
  recipes: Recipe[];
  /** 配方分类（成品酒与自制 SOP 共用一张表） */
  recipeCategories: RecipeCategory[];
  history: BatchHistoryEntry[];
  /** 用户自定义的风味标签（内置标签不在这里，见 aromaTags.ts） */
  aromaTags: AromaTagDefinition[];

  /**
   * 本店酒架：已上架的原料 id。
   *
   * 全局库可能有几百上千种原料，但吧台日常会用到的只是其中一小部分。
   * 只把上架的原料喂给配方编辑的选择器 —— 这是「找得到」和「能干活」的区别。
   */
  shelfIds: string[];

  // —— 运行状态 ——
  ready: boolean;
  syncState: SyncState;
  /** 落库失败、等待重放的写操作数 */
  pendingWrites: number;
  lastError: string | null;

  // —— 本地滚动快照与备份提醒（T3-2） ——
  snapshots: LibrarySnapshotSummary[];
  backupReminderMeta: BackupReminderMeta;
  backupReminder: BackupReminderStatus;

  // —— 选择 ——
  selectedRecipeId: string | null;
  /** 编辑器里正在编辑的配方（可能尚未保存） */
  draft: Recipe | null;

  // —— Actions ——
  bootstrap: (db?: LiquidDatabase) => Promise<void>;
  reload: () => Promise<void>;
  selectRecipe: (id: string | null) => void;
  setDraft: (recipe: Recipe | null) => void;
  createDraft: (name?: string) => void;
  updateDraftLine: (ingredientId: string, volumeMl: number) => void;
  addDraftLine: (ingredientId: string) => void;
  removeDraftLine: (ingredientId: string) => void;
  setDraftTechnique: (technique: Technique) => void;
  setDraftCustomDilution: (rate: number) => void;
  saveDraft: () => Promise<void>;
  saveRecipe: (recipe: Recipe) => Promise<void>;
  createRecipe: (input?: CreateRecipeInput) => Promise<Recipe>;
  duplicateRecipe: (id: string, options?: { name?: string }) => Promise<Recipe | null>;
  /** 基于现有配方派生同家族子版本，自动选中并写入草稿，便于立即编辑 */
  forkRecipe: (parentId: string, input: ForkRecipeInput) => Promise<Recipe | null>;
  /** 将指定版本设为所属酒款家族的主版本（canonical） */
  setCanonicalVariant: (recipeId: string) => Promise<void>;
  getRecipeById: (id: string) => Promise<Recipe | null>;
  deleteRecipe: (id: string) => Promise<void>;
  upsertIngredient: (ingredient: Ingredient) => Promise<void>;
  deleteIngredient: (id: string) => Promise<void>;
  saveAromaTag: (tag: AromaTagDefinition) => Promise<void>;
  addAromaTag: (
    input: { id: string; zh: string; en: string; family: AromaTagDefinition['family']; noteZh?: string },
  ) => Promise<void>;
  deleteAromaTag: (id: string) => Promise<void>;
  /** 上架 / 下架一瓶酒（切换） */
  toggleShelf: (ingredientId: string) => Promise<void>;
  /** 批量上架（按分类一键上架用） */
  activateMany: (ingredientIds: readonly string[]) => Promise<void>;
  /** 批量下架 */
  deactivateMany: (ingredientIds: readonly string[]) => Promise<void>;
  /** 清空酒架 */
  clearShelf: () => Promise<void>;
  /** 把酒架恢复成「内置种子原料」的默认状态 */
  resetShelfToSeed: () => Promise<void>;
  appendHistory: (entry: BatchHistoryEntry) => Promise<void>;
  clearError: () => void;

  // —— 配方分类 ——
  /** 新建分类；不传 order 时排在最后 */
  createCategory: (input: { name: string; kind: RecipeCategory['kind']; color?: string }) => Promise<RecipeCategory>;
  /** 改名 / 改色 / 改顺序 */
  updateCategory: (category: RecipeCategory) => Promise<void>;
  /**
   * 删除分类。**不会删配方** —— 分类没了，配方回到「未分类」，
   * 这比连配方一起删掉安全得多。
   */
  deleteCategory: (id: string) => Promise<void>;
  /** 把一条配方移进某个分类；传 null 表示移出分类（变成未分类） */
  assignRecipeCategory: (recipeId: string, categoryId: string | null) => Promise<void>;

  /**
   * 「另存为新原料」：复制一份原料并起新 id，**原原料一个字段都不改**。
   *
   * `copySop` 为 true 且原原料挂着自制 SOP 时，会连带复制那条 Recipe
   * （新 id），并把新原料的 recipeId 指过去 —— 否则复制出来的糖浆没有做法。
   * 返回新原料的 id。
   */
  duplicateIngredient: (id: string, options?: { name?: string; copySop?: boolean }) => Promise<string | null>;

  // ———————————————————— 导入导出 ————————————————————

  /**
   * 打包成可发送的文件内容（JSON 字符串）。
   * 只含配方 / 原料 / 分类 / 自定义标签，不含历史与酒架。
   */
  /** 关联配方反查条目（用于原料详情页「使用此原料的配方」反查列表） */
  // (类型导出见底部 selector)
  exportLibrary: (options?: { exportedBy?: string }) => string;

  /**
   * 预演导入，**不落库** —— 返回合并结果与统计，供确认弹窗使用。
   * 文件格式不对时抛 `TransferFormatError`（message 是给用户看的人话）。
   */
  previewImport: (text: string, options?: ImportOptions) => ImportResult;

  /** 落库。应当传入 `previewImport` 的结果，不要重新解析一遍。 */
  applyImport: (merged: ImportResult) => Promise<ImportSummary>;

  // ———————————————————— 本地滚动快照与备份提醒（T3-2） ————————————————————
  /** 刷新本地快照摘要列表 */
  refreshSnapshots: () => Promise<LibrarySnapshotSummary[]>;
  /** 手动或按原因创建一份本地快照（自动白名单净化并滚动裁剪保留最新 7 份） */
  createSnapshot: (reason?: SnapshotReason, note?: string) => Promise<LibrarySnapshotSummary | null>;
  /** 原子回滚到指定本地快照（回滚前先自动留存 pre_restore 快照防误操作） */
  restoreSnapshot: (snapshotId: string) => Promise<boolean>;
  /** 删除指定本地快照 */
  deleteSnapshot: (snapshotId: string) => Promise<void>;
  /** 标记已完成一次外部备份（分享或导出至 Downloads），立即重置未备份计数 */
  recordExternalBackup: (now?: Date) => Promise<void>;
  /** 稍后提醒（默认延后 3 天） */
  snoozeBackupReminder: (days?: number, now?: Date) => Promise<void>;
  /** 重新评估当前备份提醒状态 */
  refreshBackupReminder: (now?: Date) => Promise<BackupReminderStatus>;
}

let dbRef: LiquidDatabase | null = null;

/** 注入数据库（测试与生产共用） */
export function attachDatabase(db: LiquidDatabase): void {
  dbRef = db;
}

function requireDb(): LiquidDatabase {
  if (!dbRef) {
    throw new Error('数据库尚未挂载，请先调用 attachDatabase() 或 bootstrap()');
  }
  return dbRef;
}

/** 生成 id —— 不引第三方依赖 */
export function newId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}

function asSnapshotRepo(db: LiquidDatabase): DocumentRepositoryAdapter | null {
  const candidate = db as Partial<DocumentRepositoryAdapter>;
  if (
    typeof candidate.listSnapshots === 'function' &&
    typeof candidate.saveSnapshot === 'function'
  ) {
    return candidate as DocumentRepositoryAdapter;
  }
  return null;
}

const EMPTY_REMINDER_META: BackupReminderMeta = createDefaultBackupReminderMeta();
const EMPTY_REMINDER_STATUS: BackupReminderStatus = evaluateBackupReminder(EMPTY_REMINDER_META);

export const useLiquidStore = create<LiquidState>((set, get) => {
  const buildCurrentSnapshot = (): LibrarySnapshot =>
    sanitizeLibrarySnapshot({
      ingredients: get().ingredients,
      recipes: get().recipes,
      recipeCategories: get().recipeCategories,
      aromaTags: get().aromaTags,
    });

  const fetchSnapshotSummaries = async (
    db: LiquidDatabase,
  ): Promise<LibrarySnapshotSummary[]> => {
    const repo = asSnapshotRepo(db);
    if (!repo) {
      return [];
    }
    if (typeof repo.listSnapshotSummaries === 'function') {
      return repo.listSnapshotSummaries(DEFAULT_MAX_ROLLING_SNAPSHOTS);
    }
    if (typeof repo.listSnapshots === 'function') {
      const latest = await repo.listSnapshots(DEFAULT_MAX_ROLLING_SNAPSHOTS);
      return latest.map(toSnapshotSummary);
    }
    return [];
  };

  const persistRollingSnapshot = async (
    db: LiquidDatabase,
    reason: SnapshotReason,
    note?: string,
    now: Date = new Date(),
  ): Promise<LibrarySnapshotSummary | null> => {
    const repo = asSnapshotRepo(db);
    if (!repo || !repo.saveSnapshot || (!repo.listSnapshotSummaries && !repo.listSnapshots)) {
      return null;
    }
    const record: LibrarySnapshotRecord = {
      id: newId('snap'),
      reason,
      createdAt: now.toISOString(),
      ...(note !== undefined ? { note } : {}),
      payload: buildCurrentSnapshot(),
    };
    await repo.saveSnapshot(record);
    if (typeof repo.pruneSnapshots === 'function') {
      await repo.pruneSnapshots(DEFAULT_MAX_ROLLING_SNAPSHOTS);
    }
    const summaries = await fetchSnapshotSummaries(db);
    set({ snapshots: summaries });
    return toSnapshotSummary(record);
  };

  const trackMutationAndAutoSnapshot = async (db: LiquidDatabase): Promise<void> => {
    try {
      const kv = getKeyValueAdapter();
      const now = new Date();
      let meta = await recordLibraryMutationMeta(kv, now);
      if (shouldTakeAutoSnapshot(meta, now) && asSnapshotRepo(db) !== null) {
        await persistRollingSnapshot(db, 'auto', '自动滚动快照', now);
        meta = await saveBackupReminderMeta(kv, {
          ...meta,
          lastAutoSnapshotAt: now.toISOString(),
        });
      }
      set({
        backupReminderMeta: meta,
        backupReminder: evaluateBackupReminder(meta, now),
      });
    } catch {
      // 元数据与自动快照异常绝不阻塞主业务落库
    }
  };

  return {
  ingredients: [],
  recipes: [],
  recipeCategories: [],
  history: [],
  aromaTags: [],
  shelfIds: [],
  ready: false,
  syncState: 'local_only',
  pendingWrites: 0,
  lastError: null,
  snapshots: [],
  backupReminderMeta: EMPTY_REMINDER_META,
  backupReminder: EMPTY_REMINDER_STATUS,
  selectedRecipeId: null,
  draft: null,

  async bootstrap(db) {
    const resolvedDb = db ?? getDocumentRepositoryAdapter();
    if (!resolvedDb) {
      const err = new Error(
        '数据库适配器尚未注册，请先调用 registerDocumentRepositoryAdapter() 或向 bootstrap(db) 传入实例。',
      );
      set({ ready: false, lastError: toMessage(err) });
      throw err;
    }
    attachDatabase(resolvedDb);
    try {
      await resolvedDb.seed();
      const now = new Date();
      const [
        ingredients,
        recipes,
        recipeCategories,
        history,
        aromaTags,
        shelfIds,
        snapshots,
        reminderMeta,
      ] = await Promise.all([
        resolvedDb.ingredients.all(),
        resolvedDb.recipes.all(),
        resolvedDb.recipeCategories.all(),
        resolvedDb.batches.recent(50),
        resolvedDb.aromaTags.all(),
        resolvedDb.shelf.all(),
        fetchSnapshotSummaries(resolvedDb).catch(() => get().snapshots),
        (async () => {
          try {
            return await loadBackupReminderMeta(getKeyValueAdapter());
          } catch {
            return get().backupReminderMeta;
          }
        })(),
      ]);
      syncRecipeLookupCache(recipes);
      set({
        ingredients,
        recipes,
        recipeCategories,
        history,
        aromaTags,
        shelfIds,
        snapshots,
        backupReminderMeta: reminderMeta,
        backupReminder: evaluateBackupReminder(reminderMeta, now),
        ready: true,
        syncState: 'local_only',
        lastError: null,
      });
    } catch (err) {
      set({ ready: false, lastError: toMessage(err) });
      throw err;
    }
  },

  async reload() {
    const db = requireDb();
    const [ingredients, recipes, recipeCategories, history, aromaTags, shelfIds] = await Promise.all([
      db.ingredients.all(),
      db.recipes.all(),
      db.recipeCategories.all(),
      db.batches.recent(50),
      db.aromaTags.all(),
      db.shelf.all(),
    ]);
    syncRecipeLookupCache(recipes);
    set({ ingredients, recipes, recipeCategories, history, aromaTags, shelfIds });
  },

  selectRecipe(id) {
    const recipe = id ? (get().recipes.find((r) => r.id === id) ?? null) : null;
    set({ selectedRecipeId: id, draft: recipe ? cloneRecipe(recipe) : null });
  },

  setDraft(recipe) {
    set({ draft: recipe ? cloneRecipe(recipe) : null });
  },

  createDraft(name) {
    const id = newId('recipe');
    const draft: Recipe = {
      id,
      name: name ?? '未命名配方',
      familyId: id,
      parentRecipeId: null,
      variantType: 'house',
      versionLabel: '主版本',
      isCanonical: true,
      technique: 'shaken',
      lines: [],
      servings: 1,
      aromaTags: [],
      notes: '',
    };
    set({ draft, selectedRecipeId: null });
  },

  setDraftTechnique(technique) {
    const draft = get().draft;
    if (!draft) return;
    // 切到 custom 时给一个合理的起点，避免滑条从 0 开始让用户以为坏了
    if (technique === 'custom' && draft.customDilution === undefined) {
      set({ draft: { ...draft, technique, customDilution: 0.2 } });
      return;
    }
    set({ draft: { ...draft, technique } });
  },

  setDraftCustomDilution(rate) {
    const draft = get().draft;
    if (!draft) return;
    set({ draft: { ...draft, customDilution: clampDilution(rate) } });
  },

  updateDraftLine(ingredientId, volumeMl) {
    const draft = get().draft;
    if (!draft) return;
    const lines = draft.lines.map((l) =>
      l.ingredientId === ingredientId ? { ...l, volumeMl: Math.max(0, volumeMl) } : l,
    );
    set({ draft: { ...draft, lines } });
  },

  addDraftLine(ingredientId) {
    const draft = get().draft;
    if (!draft) return;
    if (draft.lines.some((l) => l.ingredientId === ingredientId)) return;
    set({
      draft: {
        ...draft,
        lines: [...draft.lines, { ingredientId, volumeMl: 15 }],
      },
    });
  },

  removeDraftLine(ingredientId) {
    const draft = get().draft;
    if (!draft) return;
    set({
      draft: {
        ...draft,
        lines: draft.lines.filter((l) => l.ingredientId !== ingredientId),
      },
    });
  },

  async saveDraft() {
    const draft = get().draft;
    if (!draft) return;
    await get().saveRecipe(draft);
  },

  async saveRecipe(recipe) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const exists = get().recipes.some((r) => r.id === recipe.id);
      const next = exists
        ? get().recipes.map((r) => (r.id === recipe.id ? recipe : r))
        : [...get().recipes, recipe];

      recipeLookupCache.set(recipe.id, recipe);
      // 先改内存 → UI 立刻响应
      set({ recipes: next, selectedRecipeId: recipe.id, draft: cloneRecipe(recipe) });

      try {
        await db.recipes.upsert(recipe);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        // 落库失败：状态保留在内存，标记待重放
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async createRecipe(input) {
    const isHomemade = input?.isHomemadeComponent === true;
    const id = newId('recipe');
    const variantType =
      input?.variantType ??
      inferDefaultVariantType({
        categoryId: input?.categoryId,
        isHomemadeComponent: isHomemade,
      });
    const versionLabel =
      input?.versionLabel?.trim() ||
      inferDefaultVersionLabel(
        { categoryId: input?.categoryId, isHomemadeComponent: isHomemade, variantType },
        variantType,
      );
    const recipe: Recipe = isHomemade
      ? {
          id,
          name: input?.name?.trim() || '未命名自制原料',
          familyId: id,
          parentRecipeId: null,
          variantType,
          versionLabel,
          isCanonical: true,
          technique: input?.technique ?? 'built',
          customDilution: 0,
          isHomemadeComponent: true,
          lines: [],
          prepComponents: [],
          steps: [],
          servings: 1,
          ...(input?.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        }
      : {
          id,
          name: input?.name?.trim() || '未命名配方',
          familyId: id,
          parentRecipeId: null,
          variantType,
          versionLabel,
          isCanonical: true,
          technique: input?.technique ?? 'shaken',
          lines: [],
          servings: 1,
          aromaTags: [],
          ...(input?.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        };
    await get().saveRecipe(recipe);
    return recipe;
  },

  async duplicateRecipe(id, options) {
    const source = get().recipes.find((r) => r.id === id);
    if (!source) return null;
    const copyId = newId('recipe');
    const copy: Recipe = {
      ...cloneRecipeDeep(source),
      id: copyId,
      name: options?.name?.trim() || `${source.name} 副本`,
      familyId: copyId,
      parentRecipeId: null,
      isCanonical: true,
    };
    await get().saveRecipe(copy);
    return copy;
  },

  async forkRecipe(parentId, input) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const parent = get().recipes.find((r) => r.id === parentId);
      if (!parent) return null;

      const { forked, updatedParent } = buildForkedRecipe(parent, input, newId('recipe'));
      const next = [
        ...get().recipes.map((r) => (updatedParent && r.id === updatedParent.id ? updatedParent : r)),
        forked,
      ];

      if (updatedParent) recipeLookupCache.set(updatedParent.id, updatedParent);
      recipeLookupCache.set(forked.id, forked);
      set({
        recipes: next,
        selectedRecipeId: forked.id,
        draft: cloneRecipeDeep(forked),
      });

      try {
        if (updatedParent) {
          await db.recipes.upsert(updatedParent);
        }
        await db.recipes.upsert(forked);
      } catch (err) {
        set((s) => ({
          pendingWrites: s.pendingWrites + 1,
          syncState: 'offline_pending',
          lastError: toMessage(err),
        }));
      }

      return forked;
    });
  },

  async setCanonicalVariant(recipeId) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const target = get().recipes.find((r) => r.id === recipeId);
      if (!target) return;

      const familyId = resolveRecipeFamilyId(target);
      const changed: Recipe[] = [];
      const next = get().recipes.map((r) => {
        if (resolveRecipeFamilyId(r) !== familyId) return r;
        const shouldBeCanonical = r.id === recipeId;
        if (r.isCanonical === shouldBeCanonical && r.familyId === familyId) return r;
        const updated: Recipe = { ...r, familyId, isCanonical: shouldBeCanonical };
        changed.push(updated);
        recipeLookupCache.set(updated.id, updated);
        return updated;
      });

      if (changed.length === 0) return;

      set((s) => ({
        recipes: next,
        draft:
          s.draft && changed.some((c) => c.id === s.draft!.id)
            ? cloneRecipeDeep(changed.find((c) => c.id === s.draft!.id)!)
            : s.draft,
      }));

      try {
        for (const r of changed) {
          await db.recipes.upsert(r);
        }
      } catch (err) {
        set((s) => ({
          pendingWrites: s.pendingWrites + 1,
          syncState: 'offline_pending',
          lastError: toMessage(err),
        }));
      }
    });
  },

  async getRecipeById(id) {
    const inMemory = selectRecipeById(get(), id);
    if (inMemory) {
      recipeLookupCache.set(id, inMemory);
      return inMemory;
    }
    if (!dbRef || get().ready) {
      recipeLookupCache.delete(id);
      return null;
    }
    const persisted = await dbRef.recipes.findById(id);
    if (persisted) {
      recipeLookupCache.set(id, persisted);
    }
    return persisted;
  },

  async deleteRecipe(id) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();

      // 若被删除的是自制原料 SOP，同步摘除原料上的 recipeId 悬空引用
      const target = get().recipes.find((r) => r.id === id) ?? null;
      const unlinked = get()
        .ingredients.filter((ing) => ing.recipeId === id)
        .map((ing) => {
          const { recipeId: _drop, ...rest } = ing;
          return rest as Ingredient;
        });
      const unlinkedMap = new Map(unlinked.map((ing) => [ing.id, ing]));

      // 多版本谱系保护：重挂子版本的 parentRecipeId，并在删除主版本时为同家族自动提升新主版本
      const remaining = get().recipes.filter((r) => r.id !== id);
      const patchedRecipesMap = new Map<string, Recipe>();
      if (target) {
        const targetFamilyId = resolveRecipeFamilyId(target);
        const fallbackParentId = target.parentRecipeId ?? null;
        const siblings = remaining.filter((r) => resolveRecipeFamilyId(r) === targetFamilyId);
        const needPromoteCanonical =
          target.isCanonical === true &&
          siblings.length > 0 &&
          !siblings.some((r) => r.isCanonical === true);
        const promotedId = needPromoteCanonical
          ? (siblings.find((r) => !r.parentRecipeId || r.parentRecipeId === id)?.id ?? siblings[0]!.id)
          : null;

        for (const r of remaining) {
          const reparent = r.parentRecipeId === id;
          const promote = promotedId !== null && r.id === promotedId;
          if (!reparent && !promote) continue;
          const updated: Recipe = {
            ...r,
            ...(reparent ? { parentRecipeId: fallbackParentId } : {}),
            ...(promote ? { isCanonical: true } : {}),
          };
          patchedRecipesMap.set(updated.id, updated);
          recipeLookupCache.set(updated.id, updated);
        }
      }

      const nextRecipes =
        patchedRecipesMap.size > 0
          ? remaining.map((r) => patchedRecipesMap.get(r.id) ?? r)
          : remaining;

      recipeLookupCache.delete(id);
      set((s) => ({
        recipes: nextRecipes,
        selectedRecipeId: s.selectedRecipeId === id ? null : s.selectedRecipeId,
        draft: s.draft?.id === id ? null : s.draft,
        ingredients:
          unlinkedMap.size > 0
            ? s.ingredients.map((ing) => unlinkedMap.get(ing.id) ?? ing)
            : s.ingredients,
      }));
      try {
        await db.recipes.remove(id);
        for (const patched of patchedRecipesMap.values()) {
          await db.recipes.upsert(patched);
        }
        for (const ing of unlinked) {
          await db.ingredients.upsert(ing);
        }
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async upsertIngredient(ingredient) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const exists = get().ingredients.some((i) => i.id === ingredient.id);
      set({
        ingredients: exists
          ? get().ingredients.map((i) => (i.id === ingredient.id ? ingredient : i))
          : [...get().ingredients, ingredient],
      });
      try {
        await db.ingredients.upsert(ingredient);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async deleteIngredient(id) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      set((s) => ({ ingredients: s.ingredients.filter((i) => i.id !== id) }));
      try {
        await db.ingredients.remove(id);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async saveAromaTag(tag) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const stored: AromaTagDefinition = { ...tag, isCustom: true };
      const exists = get().aromaTags.some((t) => t.id === stored.id);
      set({
        aromaTags: exists
          ? get().aromaTags.map((t) => (t.id === stored.id ? stored : t))
          : [...get().aromaTags, stored],
      });
      try {
        await db.aromaTags.upsert(stored);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async addAromaTag(input) {
    return withWrite(async () => {
      assertNotImporting();
      await get().saveAromaTag(createCustomTag(input));
    });
  },

  async deleteAromaTag(id) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      set((s) => ({ aromaTags: s.aromaTags.filter((t) => t.id !== id) }));
      // 连带把原料上的这个标签摘掉，否则会留下指向不存在标签的悬空 id
      const affected = get().ingredients.filter((i) => i.aromaTags.includes(id));
      for (const ing of affected) {
        await get().upsertIngredient({
          ...ing,
          aromaTags: ing.aromaTags.filter((t) => t !== id),
        });
      }
      try {
        await db.aromaTags.remove(id);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async toggleShelf(ingredientId) {
    const on = get().shelfIds.includes(ingredientId);
    if (on) {
      await get().deactivateMany([ingredientId]);
    } else {
      await get().activateMany([ingredientId]);
    }
  },

  async activateMany(ingredientIds) {
    const db = requireDb();
    // 只收本店库里真实存在的 id，防止导入脏数据后酒架里留着幽灵条目
    const known = new Set(get().ingredients.map((i) => i.id));
    const merged = new Set(get().shelfIds);
    for (const id of ingredientIds) if (known.has(id)) merged.add(id);
    const next = [...merged];
    set({ shelfIds: next });
    try {
      await db.shelf.set(next);
    } catch (err) {
      set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
    }
  },

  async deactivateMany(ingredientIds) {
    const db = requireDb();
    const drop = new Set(ingredientIds);
    const next = get().shelfIds.filter((id) => !drop.has(id));
    set({ shelfIds: next });
    try {
      await db.shelf.set(next);
    } catch (err) {
      set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
    }
  },

  async clearShelf() {
    await get().deactivateMany(get().shelfIds);
  },

  async resetShelfToSeed() {
    const seedIds = new Set(SEED_INGREDIENT_IDS);
    await get().activateMany([...seedIds]);
    const keep = get().shelfIds.filter((id) => seedIds.has(id));
    const db = requireDb();
    set({ shelfIds: keep });
    try {
      await db.shelf.set(keep);
    } catch (err) {
      set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
    }
  },

  async appendHistory(entry) {
    const db = requireDb();
    set((s) => ({ history: [entry, ...s.history].slice(0, 50) }));
    try {
      await db.batches.append(entry);
    } catch (err) {
      set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
    }
  },

  clearError() {
    set({ lastError: null });
  },

  // ———————————————————— 配方分类 ————————————————————

  async createCategory(input) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const existing = get().recipeCategories;
      const maxOrder = existing.reduce((m, c) => Math.max(m, c.order), 0);

      const category: RecipeCategory = {
        id: newId('cat'),
        name: input.name.trim() || '未命名分类',
        kind: input.kind,
        order: maxOrder + 10,
        ...(input.color === undefined ? {} : { color: input.color }),
      };

      set({ recipeCategories: [...existing, category] });
      try {
        await db.recipeCategories.upsert(category);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
      return category;
    });
  },

  async updateCategory(category) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      set({ recipeCategories: get().recipeCategories.map((c) => (c.id === category.id ? category : c)) });
      try {
        await db.recipeCategories.upsert(category);
        await trackMutationAndAutoSnapshot(db);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async deleteCategory(id) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      // 先把引用这条分类的配方挪到「未分类」，再删分类。
      // 反过来做的话，中途失败会留下一批指向不存在分类的孤儿配方。
      const affected = get().recipes.filter((r) => r.categoryId === id);
      for (const r of affected) {
        const { categoryId: _drop, ...rest } = r;
        await get().saveRecipe(rest as Recipe);
      }

      set({ recipeCategories: get().recipeCategories.filter((c) => c.id !== id) });
      try {
        await db.recipeCategories.remove(id);
      } catch (err) {
        set((s) => ({ pendingWrites: s.pendingWrites + 1, syncState: 'offline_pending', lastError: toMessage(err) }));
      }
    });
  },

  async assignRecipeCategory(recipeId, categoryId) {
    return withWrite(async () => {
      assertNotImporting();
      const recipe = get().recipes.find((r) => r.id === recipeId);
      if (!recipe) return;

      // 用 null 表示「移出分类」，对应到数据上就是不带这个字段，
      // 而不是存一个空字符串 —— 空串会让「未分类」的判定多一种写法。
      const { categoryId: _drop, ...rest } = recipe;
      const next: Recipe = categoryId === null ? (rest as Recipe) : { ...(rest as Recipe), categoryId };
      await get().saveRecipe(next);
    });
  },

  // ———————————————————— 另存为新原料 ————————————————————

  async duplicateIngredient(id, options) {
    return withWrite(async () => {
      assertNotImporting();
      const source = get().ingredients.find((i) => i.id === id);
      if (!source) return null;

      const newIngredientId = newId('ing');
      const copy = { ...source, id: newIngredientId, name: options?.name?.trim() || `${source.name}（副本）` };

      // 连带的 SOP：不复制的话，复制出来的糖浆是个空壳 —— 有「自制」标记却没有做法
      if (options?.copySop !== false && source.recipeId !== undefined) {
        const sourceRecipe = get().recipes.find((r) => r.id === source.recipeId);
        if (sourceRecipe) {
          const newRecipeId = newId('recipe');
          const recipeCopy: Recipe = {
            ...cloneRecipe(sourceRecipe),
            id: newRecipeId,
            name: copy.name,
            prepComponents: sourceRecipe.prepComponents?.map((c) => ({ ...c })),
            steps: sourceRecipe.steps === undefined ? undefined : [...sourceRecipe.steps],
          };
          await get().saveRecipe(recipeCopy);
          copy.recipeId = newRecipeId;
        }
      }

      await get().upsertIngredient(copy);
      return newIngredientId;
    });
  },

  // ———————————————————— 配方库 / 原料库的导入导出 ————————————————————

  /**
   * 打包当前库，返回可直接写进文件的字符串。
   *
   * 用 `JSON.stringify(payload, null, 2)` 而不是紧凑格式：这个文件是给人
   * 用文本编辑器偷看、用 git 存档的，可读性比体积重要。600 条也就几百 KB。
   */
  exportLibrary(options) {
    const payload = buildExportPayload(
      {
        ingredients: get().ingredients,
        recipes: get().recipes,
        recipeCategories: get().recipeCategories,
        aromaTags: get().aromaTags,
      },
      options,
    );
    return JSON.stringify(payload, null, 2);
  },

  /**
   * 只**预演**导入，不落库。给确认弹窗拿统计数字用。
   *
   * 单独拆出来是因为导入是不可逆的（会写几百条）。先让用户看到
   * 「会新增 3 个配方、跳过 2 条重复的」，再让他决定，比导完才后悔好。
   * 格式不对会抛 `TransferFormatError`，UI 直接显示 message。
   *
   * ⚠️ 返回的 `ImportResult` 里存的是**预览那一刻的整份数组快照**。
   * 用户看着确认框的这几十秒里，可能去改了配方、上了架、删了原料。
   * 如果直接拿这份旧快照去 `set`，那些改动会被整份覆盖 —— 静默丢数据。
   *
   * 所以这里把当时的四个数组引用记进 WeakMap，
   * `applyImport` 时比对：任何一个引用变了，就说明数据动过，拒绝执行。
   * 用 WeakMap 而不是改返回值，是为了**不改变 UI 读数据的形状**（不用动 UI 代码）。
   */
  previewImport(text, options) {
    const payload = parseTransfer(text);
    const state = get();
    const merged = mergeImport(
      {
        ingredients: state.ingredients,
        recipes: state.recipes,
        recipeCategories: state.recipeCategories,
        aromaTags: state.aromaTags,
      },
      payload,
      options,
    );
    // 记住预览时的数据版本，供 applyImport 判过期
    previewTokens.set(merged, {
      ingredients: state.ingredients,
      recipes: state.recipes,
      recipeCategories: state.recipeCategories,
      aromaTags: state.aromaTags,
    });
    return merged;
  },

  /**
   * 真正落库。**接收 previewImport 的结果**，不再解析一次。
   *
   * 三条保证：
   *   1. **不陈旧** —— 预览后数据若被动过，拒绝执行（见 previewImport）
   *   2. **不重入** —— 并发/双击确认时只有一个能进（importLock）
   *   3. **不假成功** —— 先写盘，全部成功才更新内存。
   *      写盘失败时内存保持导入前的样子，界面不会假装成功、重启后却少一半。
   */
  async applyImport(merged) {
    const db = requireDb();

    // —— 并发门闩 ——
    // 双击「确认导入」会进来两次。不挡的话第二次拿同一份快照再写一遍，
    // 而第一次已经把数据改了，第二次要么白写、要么把中间的新编辑覆盖掉。
    if (importLock) {
      throw new ImportBusyError('正在导入，请稍候。');
    }

    // —— 反向竞争 ——
    // 已有写动作正卡在 await 里（用户刚点了保存，还没落库完成）。
    // 此时如果放任导入开工，它会读到一份「即将被那次写入覆盖」的快照，
    // 合并结果基于过时视图；等两边都写完，谁覆盖谁不确定。
    //
    // 查两处：store 层的动作跨度（activeWrites）+ 数据库层的落盘瞬态。
    // 只查后者会漏掉「已读完快照、还没写回去」这个窗口。
    if (activeWrites > 0 || db.pendingWriteCount > 0) {
      throw new ImportBusyError('刚刚的修改还在保存，请稍等一秒再导入。');
    }

    importLock = true;

    try {
      // —— 过期检查 ——
      // 没有 token 就拒绝：说明这份结果不是本机 previewImport 产出的，
      // 或者已经被用过了（成功后我们 delete 了 token）。
      // 曾经这里写成「token 为 undefined 就跳过检查」，结果是同一份预览
      // 可以被 apply 第二次、第三次 —— 每次都用同一份旧快照覆盖当前数据。
      //
      // store 里所有更新都是整体替换数组（不原地 push），
      // 所以引用相等 ⇔ 内容没变。O(1)，不用深比较。
      const token = previewTokens.get(merged);
      if (token === undefined) {
        throw new StalePreviewError('这份导入结果已失效，请重新选择文件导入一次。');
      }
      const now = get();
      const changed =
        token.ingredients !== now.ingredients ||
        token.recipes !== now.recipes ||
        token.recipeCategories !== now.recipeCategories ||
        token.aromaTags !== now.aromaTags;
      if (changed) {
        throw new StalePreviewError('数据在你确认期间有改动，请重新选择文件导入一次。');
      }

      const snapshot = {
        ingredients: merged.ingredients,
        recipes: merged.recipes,
        recipeCategories: merged.recipeCategories,
        aromaTags: merged.aromaTags,
      };

      // 导入前自动留存一份本地快照，确保导入不符合预期时可一键回滚（仅当存储具备原子提交能力）
      const repoCaps = (db as Partial<DocumentRepositoryAdapter>).capabilities;
      if (repoCaps?.atomicCommit !== false) {
        try {
          await persistRollingSnapshot(db, 'pre_import', '导入前自动保护');
        } catch {
          // 预快照失败不阻塞主导入原子提交
        }
      }

      // —— 先落盘 ——
      // 四张表一次提交。实现在 storage 层保证「全写或不写」；
      // 做不到原子性的适配器会抛 AtomicCommitUnsupportedError，不会降级成四次写入。
      await db.commitLibrary(snapshot);

      // —— 盘上成功了，才发布到内存 ——
      // 这一步之后界面才变。之前的状态一直是「导入前」，用户看到的与磁盘一致。
      syncRecipeLookupCache(merged.recipes);
      set({
        ingredients: merged.ingredients,
        recipes: merged.recipes,
        recipeCategories: merged.recipeCategories,
        aromaTags: merged.aromaTags,
      });

      // 导入成功后这份预览就作废了 —— 同一份结果不能再被 apply 一次
      previewTokens.delete(merged);

      // 导入带来新内容，登记一次未备份变更（不额外触发 auto 快照以免冲掉 pre_import）
      try {
        const kv = getKeyValueAdapter();
        const nowDate = new Date();
        const meta = await recordLibraryMutationMeta(kv, nowDate);
        set({
          backupReminderMeta: meta,
          backupReminder: evaluateBackupReminder(meta, nowDate),
        });
      } catch {
        // 忽略元信息写入异常
      }

      return merged.summary;
    } catch (err) {
      // 内存没有被改过，界面维持原样。这里只记录错误，不做任何「假装回滚」。
      set({ lastError: toMessage(err) });
      throw err;
    } finally {
      importLock = false;
    }
  },

  // ———————————————————— 本地滚动快照与备份提醒（T3-2） ————————————————————

  async refreshSnapshots() {
    if (!dbRef) {
      set({ snapshots: [] });
      return [];
    }
    const repo = asSnapshotRepo(dbRef);
    if (!repo || (!repo.listSnapshotSummaries && !repo.listSnapshots)) {
      set({ snapshots: [] });
      return [];
    }
    try {
      const summaries = await fetchSnapshotSummaries(dbRef);
      set({ snapshots: summaries });
      return summaries;
    } catch {
      return get().snapshots;
    }
  },

  async createSnapshot(reason = 'manual', note) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      return persistRollingSnapshot(db, reason, note);
    });
  },

  async restoreSnapshot(snapshotId) {
    const db = requireDb();
    if (importLock) {
      throw new ImportBusyError('正在导入或恢复快照，请稍候。');
    }
    if (activeWrites > 0 || db.pendingWriteCount > 0) {
      throw new ImportBusyError('刚刚的修改还在保存，请稍等一秒再恢复快照。');
    }
    const repo = asSnapshotRepo(db);
    if (!repo || !repo.listSnapshots) {
      return false;
    }

    importLock = true;
    try {
      const target =
        typeof repo.getSnapshotById === 'function'
          ? await repo.getSnapshotById(snapshotId)
          : ((await repo.listSnapshots(50)).find((item) => item.id === snapshotId) ?? null);
      if (!target) {
        return false;
      }

      // 回滚前自动留存一份 pre_restore 快照，避免误点恢复丢失最新编辑
      try {
        await persistRollingSnapshot(db, 'pre_restore', '回滚前自动保护');
      } catch {
        // 忽略预快照异常
      }

      const cleanPayload = sanitizeLibrarySnapshot(target.payload);
      await db.commitLibrary(cleanPayload);

      const nextIngredients = [...cleanPayload.ingredients];
      const nextRecipes = [...cleanPayload.recipes];
      const nextCategories = [...cleanPayload.recipeCategories];
      const nextTags = [...cleanPayload.aromaTags];

      syncRecipeLookupCache(nextRecipes);
      set((s) => ({
        ingredients: nextIngredients,
        recipes: nextRecipes,
        recipeCategories: nextCategories,
        aromaTags: nextTags,
        selectedRecipeId:
          s.selectedRecipeId && nextRecipes.some((r) => r.id === s.selectedRecipeId)
            ? s.selectedRecipeId
            : null,
        draft:
          s.draft && nextRecipes.some((r) => r.id === s.draft?.id)
            ? cloneRecipe(nextRecipes.find((r) => r.id === s.draft?.id)!)
            : null,
        lastError: null,
      }));
      return true;
    } catch (err) {
      set({ lastError: toMessage(err) });
      throw err;
    } finally {
      importLock = false;
    }
  },

  async deleteSnapshot(snapshotId) {
    return withWrite(async () => {
      assertNotImporting();
      const db = requireDb();
      const repo = asSnapshotRepo(db);
      if (!repo || typeof repo.deleteSnapshot !== 'function') return;
      await repo.deleteSnapshot(snapshotId);
      await get().refreshSnapshots();
    });
  },

  async recordExternalBackup(now = new Date()) {
    try {
      const kv = getKeyValueAdapter();
      const meta = await recordExternalBackupMeta(kv, now);
      set({
        backupReminderMeta: meta,
        backupReminder: evaluateBackupReminder(meta, now),
      });
    } catch {
      // 忽略元信息写入异常
    }
  },

  async snoozeBackupReminder(days, now = new Date()) {
    try {
      const kv = getKeyValueAdapter();
      const meta = await snoozeBackupReminderMeta(kv, days, now);
      set({
        backupReminderMeta: meta,
        backupReminder: evaluateBackupReminder(meta, now),
      });
    } catch {
      // 忽略元信息写入异常
    }
  },

  async refreshBackupReminder(now = new Date()) {
    try {
      const kv = getKeyValueAdapter();
      const meta = await loadBackupReminderMeta(kv);
      const status = evaluateBackupReminder(meta, now);
      set({
        backupReminderMeta: meta,
        backupReminder: status,
      });
      return status;
    } catch {
      return get().backupReminder;
    }
  },
  };
});

// ———————————————————— 导入相关的模块级状态 ————————————————————

/**
 * 预览结果 → 预览时的四个数组引用。
 *
 * 用 WeakMap 而不是在返回值上加字段：`ImportResult` 的形状不能变，
 * 否则 UI 那边（`pending.lines`、`pending.summary`）都要跟着改。
 * WeakMap 让这份元信息不污染数据本身，且 result 被丢弃后自动回收。
 */
const previewTokens = new WeakMap<
  ImportResult,
  {
    ingredients: readonly Ingredient[];
    recipes: readonly Recipe[];
    recipeCategories: readonly RecipeCategory[];
    aromaTags: readonly AromaTagDefinition[];
  }
>();

/** 导入进行中标记 —— 防双击/并发 */
let importLock = false;

/**
 * 导入进行中时，拒绝任何会改四张表的动作。
 *
 * ⚠️ 必须在**任何乐观 set 之前**调用。
 *
 * 这些动作的模式都是「先改内存让 UI 立刻响应，再异步落库」。
 * 如果等改了内存才拒绝，用户的编辑已经被吞掉了 —— 界面闪一下回到旧值，
 * 而且他不知道为什么。所以守门要放在最前面，进都别让它进。
 *
 * 为什么不选「排队等导入结束」：导入本身是几秒级的原子操作，
 * 期间用户点保存，等它完成再执行会让操作感觉「卡住」。
 * 直接拒绝并提示「正在导入，稍候」，用户重试一次即可，行为可预期。
 */
function assertNotImporting(): void {
  if (importLock) {
    throw new ImportBusyError('正在导入配方库，请等它完成再操作。');
  }
}

/**
 * 当前有几个用户的写操作还没走完（从点击到落库结束）。
 *
 * 和数据库层的 `pendingWriteCount` 是两个不同的东西：
 *   - 数据库层：真正在写磁盘的那一瞬
 *   - 这里：从用户点击开始的整个跨度
 *
 * 为什么两个都要：仓储的写是「读全表 → 改 → 写回」，中间有 await；
 * 而测试或将来新增的路径可能绕过仓储直接写。只盯磁盘那一瞬会漏掉
 * 「已经读完快照、还没写回去」的窗口 —— 导入正好这时提交，
 * 那次旧写入回来就把导入结果盖掉了。
 */
let activeWrites = 0;

/**
 * 包住一个写动作：进门前检查导入、开门时登记、出门时注销。
 *
 * ⚠️ 拒绝必须发生在**任何乐观 set 之前**。
 * 这些动作都是「先改内存让 UI 立刻响应，再异步落库」，
 * 如果改了内存才拒绝，用户的编辑已经被吞了 —— 界面闪回旧值且没有解释。
 */
async function withWrite<T>(fn: () => Promise<T>): Promise<T> {
  assertNotImporting();
  activeWrites += 1;
  try {
    return await fn();
  } finally {
    activeWrites -= 1;
  }
}

/** 预览已过期（数据在确认期间变了） */
export class StalePreviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StalePreviewError';
  }
}

/** 已有导入在进行 */
export class ImportBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportBusyError';
  }
}

function cloneRecipe(recipe: Recipe): Recipe {
  return cloneRecipeDeep(recipe);
}

/** 本地配方索引缓存，增删改与导入时同步维护/清理，防止幽灵数据 */
const recipeLookupCache = new Map<string, Recipe>();

function syncRecipeLookupCache(recipes: readonly Recipe[]): void {
  recipeLookupCache.clear();
  for (const r of recipes) {
    recipeLookupCache.set(r.id, r);
  }
}

export function clearRecipeLookupCache(id?: string): void {
  if (id !== undefined) {
    recipeLookupCache.delete(id);
  } else {
    recipeLookupCache.clear();
  }
}

/** 稀释率夹取：与引擎的 MIN/MAX_DILUTION 保持一致 */
const MIN_CUSTOM_DILUTION = 0;
const MAX_CUSTOM_DILUTION = 0.6;

function clampDilution(rate: number): number {
  if (!Number.isFinite(rate)) return MIN_CUSTOM_DILUTION;
  return Math.min(MAX_CUSTOM_DILUTION, Math.max(MIN_CUSTOM_DILUTION, rate));
}

function toMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

// ———————————————————— Selectors（派生量，不入 state） ————————————————————
//
// ⚠️ 这里的每个 selector 都必须是「纯查询」：输入的引用不变，输出的引用就必须不变。
//
// 这不是性能优化，是**正确性要求**。zustand v5 把 selector 原样当作 React 的
// getSnapshot 交给 useSyncExternalStore：
//
//   useSyncExternalStore(subscribe, () => selector(api.getState()), ...)
//
// React 在一次渲染里至少调用 getSnapshot 两次（渲染时一次、渲染后比对一次），
// 用 Object.is 比较两次的返回值。只要 selector 每次调用都新建对象
// （new Map / new Set / filter 出来的数组），这两次就永远不相等
// → React 认定「快照变了」→ 强制重渲染 → 再比对 → 再不等 …… **无限循环**。
// JS 线程被打满，表现是整屏卡死、底部导航和所有按钮全部失灵。
//
// 注意：这个循环**不需要状态发生变化**，selector 自己每次返回新对象就够了。
//
// React 的报错原文（开发模式下能看到）：
//   "The result of getSnapshot should be cached to avoid an infinite loop"
//
// 所以：凡是要新建 Map / Set / 数组的 selector，一律按输入数组的引用做缓存。
// 用 WeakMap —— 输入数组被替换后旧条目自动回收，不会泄漏。
// 前提是 store 里这些数组**永远是替换而不是原地 push**（已逐条确认）。

/** 按引用缓存：同一个 key 引用只建一次，之后返回同一个值 */
function memoByRef<K extends object, V>(cache: WeakMap<K, V>, key: K, make: () => V): V {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const made = make();
  cache.set(key, made);
  return made;
}

const ingredientIndexCache = new WeakMap<readonly Ingredient[], ReturnType<typeof buildIndex>>();

/** 原料索引，供计算引擎使用 */
export function selectIngredientIndex(state: LiquidState) {
  return memoByRef(ingredientIndexCache, state.ingredients, () => buildIndex(state.ingredients));
}

const groupedIngredientsCache = new WeakMap<readonly Ingredient[], GroupedIngredients>();

/**
 * 按分类分桶且已完成中文名排序的原料库内存索引。
 *
 * 切 Tab 卸载再重进原料库、折叠/展开分类、分页加载更多时，
 * 只要 `state.ingredients` 引用未变，直接 O(1) 命中缓存，零重复分桶与排序。
 */
export function selectGroupedIngredients(state: LiquidState): GroupedIngredients {
  return memoByRef(groupedIngredientsCache, state.ingredients, () =>
    groupIngredientsByCategory(state.ingredients),
  );
}

/**
 * 原料检索内存索引（Fuse + 预处理 haystack），按 `(ingredients, aromaTags)` 引用缓存。
 *
 * 注意：首屏无搜索词时不必主动订阅此 selector，可在真正输入检索词时按需调用
 * `getCachedIngredientIndex`（与本 selector 共享同一份底层 WeakMap 缓存）。
 */
export function selectIngredientSearchIndex(state: LiquidState): IngredientSearchIndex {
  return getCachedIngredientIndex(state.ingredients, state.aromaTags);
}

const recipeIndexCache = new WeakMap<readonly Recipe[], ReadonlyMap<string, Recipe>>();

/** 按 id 索引配方（WeakMap 按数组引用缓存，避免重复线性扫描） */
export function selectRecipeIndex(state: LiquidState): ReadonlyMap<string, Recipe> {
  return memoByRef(
    recipeIndexCache,
    state.recipes,
    () => new Map(state.recipes.map((r) => [r.id, r])),
  );
}

const recipeFamiliesCache = new WeakMap<readonly Recipe[], RecipeFamilyGroup[]>();

/** 按酒款家族聚合后的配方家族列表（WeakMap 按 recipes 引用缓存，避免 Zustand v5 无限重渲染） */
export function selectRecipeFamilies(state: LiquidState): RecipeFamilyGroup[] {
  return memoByRef(recipeFamiliesCache, state.recipes, () => groupRecipesByFamily(state.recipes));
}

const recipeFamilyIndexCache = new WeakMap<
  readonly Recipe[],
  ReadonlyMap<string, RecipeFamilyGroup>
>();

/** 按 familyId 索引酒款家族（O(1) 查找同家族全部版本） */
export function selectRecipeFamilyIndex(state: LiquidState): ReadonlyMap<string, RecipeFamilyGroup> {
  return memoByRef(recipeFamilyIndexCache, state.recipes, () => {
    const groups = selectRecipeFamilies(state);
    return new Map(groups.map((g) => [g.familyId, g]));
  });
}

const multiVersionFamilyIdsCache = new WeakMap<readonly Recipe[], ReadonlySet<string>>();

/** 拥有 >= 2 个版本的家族 ID 集合（WeakMap 缓存） */
export function selectMultiVersionFamilyIds(state: LiquidState): ReadonlySet<string> {
  return memoByRef(multiVersionFamilyIdsCache, state.recipes, () =>
    getMultiVersionFamilyIds(state.recipes),
  );
}

/** 按 id 查当前配方（优先命中索引） */
export function selectRecipeById(state: LiquidState, id: string | null): Recipe | null {
  if (!id) return null;
  return selectRecipeIndex(state).get(id) ?? null;
}

/** 当前选中的配方 */
export function selectActiveRecipe(state: LiquidState): Recipe | null {
  return state.draft ?? selectRecipeById(state, state.selectedRecipeId);
}

/** 原料被某个配方引用的明细（用于原料只读详情页的「关联配方反查列表」） */
export interface IngredientRecipeUsage {
  recipe: Recipe;
  /** 成品配方中投料体积（ml） */
  volumeMl?: number;
  /** 自制 SOP 中投料质量（g） */
  massG?: number;
  /** 引用位置：成品投料行 / 自制 SOP 成分 / 关联制作 SOP 本体 */
  role: 'drink_line' | 'prep_component';
  note?: string;
}

const ingredientBacklinksCache = new WeakMap<
  readonly Recipe[],
  ReadonlyMap<string, readonly IngredientRecipeUsage[]>
>();

/**
 * 原料 → 关联配方反查索引（WeakMap 按 recipes 引用缓存，O(1) 查询，避免 Zustand v5 无限重渲染）。
 *
 * 覆盖两类引用：
 *   1. 成品配方 `recipe.lines[].ingredientId`
 *   2. 自制 SOP `recipe.prepComponents[].ingredientId`
 */
export function selectIngredientRecipeBacklinks(
  state: LiquidState,
): ReadonlyMap<string, readonly IngredientRecipeUsage[]> {
  return memoByRef(ingredientBacklinksCache, state.recipes, () => {
    const map = new Map<string, IngredientRecipeUsage[]>();
    const addUsage = (ingredientId: string, usage: IngredientRecipeUsage): void => {
      let list = map.get(ingredientId);
      if (!list) {
        list = [];
        map.set(ingredientId, list);
      }
      // 同一配方内若重复引用同一原料则累加用量或保留首条，避免详情页重复卡片
      const existing = list.find((u) => u.recipe.id === usage.recipe.id && u.role === usage.role);
      if (existing) {
        if (usage.volumeMl !== undefined) {
          existing.volumeMl = (existing.volumeMl ?? 0) + usage.volumeMl;
        }
        if (usage.massG !== undefined) {
          existing.massG = (existing.massG ?? 0) + usage.massG;
        }
        return;
      }
      list.push(usage);
    };

    for (const recipe of state.recipes) {
      for (const line of recipe.lines) {
        addUsage(line.ingredientId, {
          recipe,
          volumeMl: line.volumeMl,
          role: 'drink_line',
          ...(line.note !== undefined ? { note: line.note } : {}),
        });
      }
      for (const comp of recipe.prepComponents ?? []) {
        addUsage(comp.ingredientId, {
          recipe,
          ...(comp.volumeMl !== undefined ? { volumeMl: comp.volumeMl } : {}),
          ...(comp.massG !== undefined ? { massG: comp.massG } : {}),
          role: 'prep_component',
          ...(comp.note !== undefined ? { note: comp.note } : {}),
        });
      }
    }

    return map;
  });
}

/** 按 id 查原料 */
export function selectIngredient(state: LiquidState, id: string): Ingredient | undefined {
  return selectIngredientIndex(state).get(id);
}

const tagRegistryCache = new WeakMap<
  readonly AromaTagDefinition[],
  ReadonlyMap<string, AromaTagDefinition>
>();

/**
 * 内置 + 自定义的完整标签注册表。
 *
 * 按 state.aromaTags 的引用缓存：标签没改时返回**同一个 Map 实例**。
 * 之前这里是无条件 mergeTagRegistry()（每次 new Map），会让每个订阅它的
 * 组件无限重渲染 —— 原因见本节开头那段说明。
 */
export function selectTagRegistry(state: LiquidState): ReadonlyMap<string, AromaTagDefinition> {
  return memoByRef(tagRegistryCache, state.aromaTags, () => mergeTagRegistry(state.aromaTags));
}

/** 用户自定义标签（只含用户加的） */
export function selectCustomTags(state: LiquidState): AromaTagDefinition[] {
  return state.aromaTags;
}

// ─────────────── 酒架（全局库 vs 本店酒架） ───────────────

const shelfIdSetCache = new WeakMap<readonly string[], ReadonlySet<string>>();

/** 已上架原料的 id 集合，供 O(1) 判断某瓶酒在不在架上 */
export function selectShelfIdSet(state: LiquidState): ReadonlySet<string> {
  return memoByRef(shelfIdSetCache, state.shelfIds, () => new Set(state.shelfIds));
}

const shelfIngredientsCache = new WeakMap<
  readonly Ingredient[],
  WeakMap<readonly string[], Ingredient[]>
>();

/**
 * 本店酒架上的原料 —— **配方编辑时只用这一份**。
 * 全局库上千条，全塞进选择器吧台就没法用了。
 *
 * 同时依赖 ingredients 和 shelfIds 两个数组，所以套两层 WeakMap。
 */
export function selectShelfIngredients(state: LiquidState): Ingredient[] {
  const { ingredients, shelfIds } = state;
  const inner = memoByRef(shelfIngredientsCache, ingredients, () => new WeakMap<readonly string[], Ingredient[]>());
  return memoByRef(inner, shelfIds, () => {
    const onShelf = new Set(shelfIds);
    return ingredients.filter((i) => onShelf.has(i.id));
  });
}

/** 全局库：所有原料（浏览、检索、上架用） */
export function selectAllIngredients(state: LiquidState): Ingredient[] {
  return state.ingredients;
}

/** 某条原料是否已上架 */
export function selectIsOnShelf(state: LiquidState, ingredientId: string): boolean {
  return state.shelfIds.includes(ingredientId);
}
