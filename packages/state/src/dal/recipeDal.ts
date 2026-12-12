/**
 * 统一配方数据访问层（Unified Recipe Data Access Layer）
 *
 * 职责边界：
 *   1. 收拢配方的增、删、改、查（CRUD）、复制、分类归属与本地缓存索引清理。
 *   2. 隔离底层存储细节（AsyncStorage / SQLite / IndexedDB / 内存适配器），
 *      UI 组件仅通过本模块或 Zustand store 读写配方数据。
 *   3. 删除配方时同步清理内存列表、选中态、草稿态、关联原料悬空引用及缓存索引，
 *      防止幽灵数据残留。
 */

import type { ForkRecipeInput, Ingredient, Recipe } from '@liquid/types';
import { UNCATEGORIZED_ID } from '@liquid/types';
import { getMultiVersionFamilyIds, resolveRecipeFamilyId } from '@liquid/core';
import {
  clearRecipeLookupCache,
  selectIngredientIndex,
  selectRecipeById,
  useLiquidStore,
  type CreateRecipeInput,
} from '../store/liquidStore';

export type RecipeKindFilter = 'all' | 'drink' | 'sop' | 'multi_version';

export interface RecipeQueryOptions {
  /** 关键词检索（匹配配方名、备注、原料名、风味标签） */
  query?: string;
  /** 按类型过滤：全部 / 出品酒 / 自制 SOP */
  kind?: RecipeKindFilter;
  /** 按分类 id 过滤（传入 UNCATEGORIZED_ID 匹配未分类） */
  categoryId?: string | null;
}

export interface RecipeDataAccess {
  /** 查询当前配方列表（支持关键词、类型、分类筛选） */
  list(options?: RecipeQueryOptions): Recipe[];
  /** 按 id 获取单个配方（命中索引或持久化仓储） */
  getById(id: string): Promise<Recipe | null>;
  /** 新建配方或自制 SOP 并落库 */
  create(input?: CreateRecipeInput): Promise<Recipe>;
  /** 保存或更新配方并落库 */
  save(recipe: Recipe): Promise<Recipe>;
  /** 复制现有配方生成独立新副本并落库 */
  duplicate(id: string, options?: { name?: string }): Promise<Recipe | null>;
  /** 基于现有配方 Fork 派生同家族子版本并落库（自动选中为草稿） */
  fork(parentId: string, input: ForkRecipeInput): Promise<Recipe | null>;
  /** 将指定版本设为所属家族的主版本 */
  setCanonical(recipeId: string): Promise<void>;
  /** 删除配方并同步清理状态、悬空引用及本地缓存索引 */
  remove(id: string): Promise<boolean>;
  /** 将配方移入指定分类（传 null 表示移至未分类） */
  assignCategory(recipeId: string, categoryId: string | null): Promise<void>;
  /** 选中配方到编辑器草稿 */
  select(id: string | null): void;
  /** 清理本地配方缓存索引（不传 id 时清空全部） */
  clearCache(id?: string): void;
}

/**
 * 纯函数过滤配方列表 —— 供列表检索与 DAL 查询复用。
 */
export function filterRecipes(
  recipes: readonly Recipe[],
  ingredientById: ReadonlyMap<string, Ingredient>,
  options: RecipeQueryOptions = {},
): Recipe[] {
  const kind = options.kind ?? 'all';
  const q = (options.query ?? '').trim().toLowerCase();
  const categoryId = options.categoryId;
  const multiVersionFamilies =
    kind === 'multi_version' ? getMultiVersionFamilyIds(recipes) : null;

  return recipes.filter((r) => {
    if (kind === 'drink' && r.isHomemadeComponent === true) return false;
    if (kind === 'sop' && r.isHomemadeComponent !== true) return false;
    if (
      kind === 'multi_version' &&
      multiVersionFamilies !== null &&
      !multiVersionFamilies.has(resolveRecipeFamilyId(r))
    ) {
      return false;
    }

    if (categoryId !== undefined && categoryId !== null) {
      if ((r.categoryId ?? UNCATEGORIZED_ID) !== categoryId) return false;
    }

    if (q === '') return true;
    if (r.name.toLowerCase().includes(q)) return true;
    if ((r.versionLabel ?? '').toLowerCase().includes(q)) return true;
    if ((r.notes ?? '').toLowerCase().includes(q)) return true;
    if ((r.aromaTags ?? []).some((t) => t.toLowerCase().includes(q))) return true;
    if (r.lines.some((l) => (ingredientById.get(l.ingredientId)?.name ?? '').toLowerCase().includes(q))) {
      return true;
    }
    if (
      (r.prepComponents ?? []).some((c) =>
        (ingredientById.get(c.ingredientId)?.name ?? '').toLowerCase().includes(q),
      )
    ) {
      return true;
    }
    return false;
  });
}

/**
 * 创建统一配方数据访问实例。
 */
export function createRecipeDataAccess(): RecipeDataAccess {
  return {
    list(options) {
      const state = useLiquidStore.getState();
      const ingredientById = selectIngredientIndex(state);
      return filterRecipes(state.recipes, ingredientById, options);
    },

    async getById(id) {
      return useLiquidStore.getState().getRecipeById(id);
    },

    async create(input) {
      return useLiquidStore.getState().createRecipe(input);
    },

    async save(recipe) {
      await useLiquidStore.getState().saveRecipe(recipe);
      return selectRecipeById(useLiquidStore.getState(), recipe.id) ?? recipe;
    },

    async duplicate(id, options) {
      return useLiquidStore.getState().duplicateRecipe(id, options);
    },

    async fork(parentId, input) {
      return useLiquidStore.getState().forkRecipe(parentId, input);
    },

    async setCanonical(recipeId) {
      await useLiquidStore.getState().setCanonicalVariant(recipeId);
    },

    async remove(id) {
      const existed = selectRecipeById(useLiquidStore.getState(), id) !== null;
      await useLiquidStore.getState().deleteRecipe(id);
      clearRecipeLookupCache(id);
      return existed;
    },

    async assignCategory(recipeId, categoryId) {
      await useLiquidStore.getState().assignRecipeCategory(recipeId, categoryId);
    },

    select(id) {
      useLiquidStore.getState().selectRecipe(id);
    },

    clearCache(id) {
      clearRecipeLookupCache(id);
    },
  };
}

/** 全局统一配方数据访问层单例 */
export const recipeDal: RecipeDataAccess = createRecipeDataAccess();
