/**
 * 模块 A 种子数据 —— 吧台高频基础原料、分类、经典配方与现代工艺 SOP。
 *
 * 唯一真源（Single Source of Truth）：
 * - `data/seeds/base-ingredients.json`（基础原料）
 * - `data/seeds/auxiliaries.json`（高频辅料与添加剂，经 seedAuxiliaries.ts 导入）
 * - `data/seeds/categories.json`（种子配方分类）
 * - `data/seeds/recipes.json`（成品鸡尾酒配方）
 * - `data/seeds/sops.json`（自制原料与现代工艺 SOP）
 *
 * 注：所有数据通过 TypeScript `resolveJsonModule` 静态导入并由 Metro/tsc 编译期内联，
 * 确保离线零联网且不破坏 `@liquid/core` 纯 TypeScript 红线。
 */

import type { Ingredient, Recipe, RecipeCategory } from '@liquid/types';
import rawBaseIngredients from '../../../../data/seeds/base-ingredients.json';
import rawCategories from '../../../../data/seeds/categories.json';
import rawRecipes from '../../../../data/seeds/recipes.json';
import rawSops from '../../../../data/seeds/sops.json';
import { SEED_AUXILIARY_INGREDIENTS } from './seedAuxiliaries';

export const SEED_BASE_INGREDIENTS: readonly Ingredient[] =
  rawBaseIngredients as readonly Ingredient[];

export const SEED_INGREDIENTS: readonly Ingredient[] = [
  ...SEED_BASE_INGREDIENTS,
  ...SEED_AUXILIARY_INGREDIENTS,
];

/**
 * 种子配方分类。
 *
 * 只在「这个吧台还一条分类都没有」时写入 —— 见 `KeyValueDatabase.seed()`。
 */
export const SEED_RECIPE_CATEGORIES: readonly RecipeCategory[] =
  rawCategories as readonly RecipeCategory[];

/** 种子配方（含经典配方 + 自制 SOP） */
export const SEED_RECIPES: readonly Recipe[] = [
  ...(rawRecipes as readonly Recipe[]),
  ...(rawSops as readonly Recipe[]),
];
