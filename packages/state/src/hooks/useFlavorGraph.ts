/**
 * 风味图谱 Hook —— 把模块 D 的推荐能力接到 UI。
 *
 * 与 useMetrics 同样的原则：推荐结果不存进 store，现算。
 */

import { useMemo } from 'react';
import type {
  AromaTagDefinition,
  BridgeSuggestion,
  IngredientIndex,
  PairAffinity,
  PairingSuggestion,
  SimilarIngredient,
} from '@liquid/types';
import {
  buildGraph,
  buildIndex,
  computeTagWeights,
  findBridges,
  findSimilarIngredients,
  mergeTagRegistry,
  pairAffinity,
  suggestNextIngredient,
  suggestPairings,
} from '@liquid/core';
import { useLiquidStore } from '../store/liquidStore';

/** 以某原料为中心的所有图谱关系 */
export interface IngredientFlavorProfile {
  index: IngredientIndex;
  registry: ReadonlyMap<string, AromaTagDefinition>;
  /** 分子层：共享香气标签的相近原料 */
  similar: SimilarIngredient[];
  /** 原型层：经典搭配的风味方向 */
  pairings: PairingSuggestion[];
}

/** 给定原料，算出它的完整风味档案 */
export function useIngredientFlavor(ingredientId: string | null): IngredientFlavorProfile | null {
  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);

  return useMemo(() => {
    if (!ingredientId || ingredients.length === 0) return null;
    const index = buildIndex(ingredients);
    if (!index.has(ingredientId)) return null;

    const registry = mergeTagRegistry(customTags);
    const weights = computeTagWeights(ingredients);

    return {
      index,
      registry,
      similar: findSimilarIngredients(ingredientId, index, { limit: 10, weights, registry }),
      pairings: suggestPairings(ingredientId, index, { limit: 12, weights, registry }),
    };
  }, [ingredientId, ingredients, customTags]);
}

/** 两种原料之间的相容性 */
export function usePairAffinity(aId: string | null, bId: string | null): PairAffinity | null {
  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);

  return useMemo(() => {
    if (!aId || !bId || aId === bId || ingredients.length === 0) return null;
    const index = buildIndex(ingredients);
    if (!index.has(aId) || !index.has(bId)) return null;
    const registry = mergeTagRegistry(customTags);
    return pairAffinity(aId, bId, index, {
      weights: computeTagWeights(ingredients),
      registry,
    });
  }, [aId, bId, ingredients, customTags]);
}

/** 桥接建议：想同时用 A 和 B 时，中间该加什么 */
export function useBridges(aId: string | null, bId: string | null): BridgeSuggestion[] {
  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);

  return useMemo(() => {
    if (!aId || !bId || aId === bId || ingredients.length === 0) return [];
    const index = buildIndex(ingredients);
    if (!index.has(aId) || !index.has(bId)) return [];
    const registry = mergeTagRegistry(customTags);
    return findBridges(aId, bId, index, {
      limit: 6,
      weights: computeTagWeights(ingredients),
      registry,
    });
  }, [aId, bId, ingredients, customTags]);
}

/** 当前配方「还差什么」—— 基于已选原料推荐下一个 */
export function useRecipeSuggestions(limit = 6): SimilarIngredient[] {
  const draft = useLiquidStore((s) => s.draft);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);

  const key = draft ? draft.lines.map((l) => l.ingredientId).join(',') : '';

  return useMemo(() => {
    if (!draft || ingredients.length === 0) return [];
    const ids = draft.lines.map((l) => l.ingredientId);
    if (ids.length === 0) return [];
    const index = buildIndex(ingredients);
    const registry = mergeTagRegistry(customTags);
    return suggestNextIngredient(ids, index, {
      limit,
      weights: computeTagWeights(ingredients),
      registry,
    });
    // key 已经蕴含了 draft.lines 的变化，避免每次滑条拖动都重算推荐
  }, [key, ingredients, customTags, limit, draft]);
}

/** 整个原料库的图谱（用于「风味图谱」页的全局浏览） */
export function useFlavorGraph(threshold = 0.12) {
  const ingredients = useLiquidStore((s) => s.ingredients);
  return useMemo(() => {
    if (ingredients.length === 0) return { nodes: [], edges: [] };
    return buildGraph(buildIndex(ingredients), {
      threshold,
      weights: computeTagWeights(ingredients),
    });
  }, [ingredients, threshold]);
}