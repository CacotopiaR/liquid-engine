/**
 * 计算 Hook —— 把引擎算出来的派生量接到 UI。
 *
 * 为什么用 `useMemo` 而不是存进 store：
 * 引擎一次计算是微秒级，而「存派生量」会带来状态不同步。
 * 这里只在 draft / ingredients 变化时重算。
 */

import { useMemo } from 'react';
import type { BalanceScore, LiquidResult, PrepSheet, Recipe, ResolvedLocale } from '@liquid/types';
import { applyDilution, assessBalance, buildIndex, calculateRecipe, generatePrepSheet } from '@liquid/core';
import type { BatchTarget, WaterHandling } from '@liquid/types';
import { useLiquidStore } from '../store/liquidStore';

export interface LiveMetrics {
  liquid: LiquidResult | null;
  balance: BalanceScore | null;
  error: string | null;
}

/** 实时指标：编辑器滑条一动就重算 */
export function useLiveMetrics(locale: ResolvedLocale = 'zh'): LiveMetrics {
  const draft = useLiquidStore((s) => s.draft);
  const ingredients = useLiquidStore((s) => s.ingredients);

  return useMemo(() => {
    if (!draft || ingredients.length === 0) {
      return { liquid: null, balance: null, error: null };
    }
    try {
      const index = buildIndex(ingredients);
      const { liquid, balance } = calculateRecipe(draft, index, {
        strictIngredients: false,
        locale,
      });
      return { liquid, balance, error: null };
    } catch (err) {
      return { liquid: null, balance: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [draft, ingredients, locale]);
}

export interface PrepSheetParams {
  target: BatchTarget;
  yieldLossRate: number;
  waterHandling: WaterHandling;
  /** 覆盖稀释率（自定义技法时由用户输入） */
  overrideDilution?: number;
  /** 备料单输出语言，默认 'zh' */
  locale?: ResolvedLocale;
}

/** 备料单：只在参数变化时重算 */
export function usePrepSheet(params: PrepSheetParams): { sheet: PrepSheet | null; error: string | null } {
  const draft = useLiquidStore((s) => s.draft);
  const ingredients = useLiquidStore((s) => s.ingredients);

  const { target, yieldLossRate, waterHandling, overrideDilution, locale = 'zh' } = params;

  return useMemo(() => {
    if (!draft || ingredients.length === 0) return { sheet: null, error: null };
    try {
      const index = buildIndex(ingredients);
      const sheet = generatePrepSheet(draft, index, {
        target,
        yieldLossRate,
        waterHandling,
        locale,
        ...(overrideDilution !== undefined ? { overrideDilution } : {}),
      });
      return { sheet, error: null };
    } catch (err) {
      return { sheet: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [draft, ingredients, target, yieldLossRate, waterHandling, overrideDilution, locale]);
}

/** 单杯快速预览（不含 batch 参数） */
export function useSingleServingPreview(
  recipe: Recipe | null,
  locale: ResolvedLocale = 'zh',
): LiquidResult | null {
  const ingredients = useLiquidStore((s) => s.ingredients);
  return useMemo(() => {
    if (!recipe || ingredients.length === 0) return null;
    try {
      return calculateRecipe(recipe, buildIndex(ingredients), {
        strictIngredients: false,
        locale,
      }).liquid;
    } catch {
      return null;
    }
  }, [recipe, ingredients, locale]);
}

/** 纯函数版：给不希望用 hook 的场景（如导出、测试） */
export function computePreview(
  recipe: Recipe,
  ingredients: readonly import('@liquid/types').Ingredient[],
  locale: ResolvedLocale = 'zh',
) {
  const index = buildIndex(ingredients);
  const { liquid, balance } = calculateRecipe(recipe, index, {
    strictIngredients: false,
    locale,
  });
  const dilution = applyDilution(liquid.rawVolumeMl, liquid.dilutionRate);
  return {
    liquid,
    balance,
    balanceScore: assessBalance(
      {
        abv: liquid.abv,
        brix: liquid.brix,
        ta: liquid.ta,
        finalVolumeMl: liquid.finalVolumeMl,
      },
      { locale },
    ),
    dilution,
  };
}
