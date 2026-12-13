/**
 * 原料外键安全解析器（纯 TypeScript，零 Node/DOM/原生依赖）。
 *
 * 职责：
 *   1. 支持公开种子 `deprecated: true` + `replacedBy` 自动透明重定向（支持多跳链与环路保护）；
 *   2. 当外键彻底缺失时，按需构造具备安全有限理化默认值的「未知占位原料」，
 *      杜绝向物理引擎传入 `undefined` 导致 `NaN` 或页面崩溃。
 */

import type {
  Ingredient,
  IngredientIndex,
  IngredientResolutionWarning,
  ResolvedIngredientOutcome,
} from '@liquid/types';

export interface ResolveIngredientOptions {
  /** 外键彻底缺失时是否降级为未知占位原料（默认 false，返回 null） */
  fallbackToPlaceholder?: boolean;
}

/**
 * 为缺失的外键构造安全的「未知占位原料」。
 * 默认中性水基（ABV 0% / Brix 0 / TA 0 / density 1.0），保证所有理化计算产出有限数值。
 */
export function createMissingIngredientPlaceholder(missingId: string): Ingredient {
  const safeId = missingId.trim() || 'unknown-ingredient';
  return {
    id: safeId,
    name: `未知原料（${safeId}）`,
    nameEn: `Unknown Ingredient (${safeId})`,
    category: 'garnish_dry',
    subCategory: 'garnish_other',
    abv: 0,
    brix: 0,
    ta: 0,
    density: 1.0,
    aromaTags: [],
    isHomemade: false,
    notes: `缺失原料占位：原 ID「${safeId}」在当前原料库中未找到，已按中性默认参数（ABV 0% / Brix 0 / TA 0 / 密度 1.0）降级兜底，请尽快替换或补录。`,
  };
}

/**
 * 在原料索引中解析指定 `requestedId`：
 *   - 若存在且带有 `deprecated: true` + `replacedBy`，自动沿替代链跳转至最终可用目标（内置防环保护）；
 *   - 若目标彻底缺失，根据 `fallbackToPlaceholder` 返回未知占位原料或 `null`。
 */
export function resolveIngredientRef(
  requestedId: string,
  index: IngredientIndex,
  options: ResolveIngredientOptions = {},
): ResolvedIngredientOutcome | null {
  const { fallbackToPlaceholder = false } = options;
  const initial = index.get(requestedId);

  if (!initial) {
    if (!fallbackToPlaceholder) return null;
    const placeholder = createMissingIngredientPlaceholder(requestedId);
    const warning: IngredientResolutionWarning = {
      kind: 'missing_placeholder',
      requestedId,
      resolvedId: placeholder.id,
      message: `原料 ID「${requestedId}」已从库中缺失，已自动降级为未知占位原料（ABV 0% / Brix 0 / TA 0 / 密度 1.0）以避免计算异常，请及时修复。`,
    };
    return {
      ingredient: placeholder,
      requestedId,
      resolvedId: placeholder.id,
      wasRedirected: false,
      isMissingPlaceholder: true,
      warning,
    };
  }

  // 非废弃或未配置 replacedBy：直接返回
  if (initial.deprecated !== true || !initial.replacedBy?.trim()) {
    return {
      ingredient: initial,
      requestedId,
      resolvedId: initial.id,
      wasRedirected: false,
      isMissingPlaceholder: false,
    };
  }

  // 沿 replacedBy 链迭代跳转，带防环检测
  const visited = new Set<string>([initial.id]);
  let current = initial;
  let cycleDetected = false;
  let brokenTarget: string | null = null;

  while (current.deprecated === true && current.replacedBy?.trim()) {
    const nextId = current.replacedBy.trim();
    if (visited.has(nextId)) {
      cycleDetected = true;
      break;
    }
    const nextIng = index.get(nextId);
    if (!nextIng) {
      brokenTarget = nextId;
      break;
    }
    visited.add(nextId);
    current = nextIng;
  }

  if (cycleDetected) {
    const warning: IngredientResolutionWarning = {
      kind: 'cycle_detected',
      requestedId,
      resolvedId: current.id,
      message: `原料「${requestedId}」的 replacedBy 替代链存在循环引用，已安全停留在「${current.name}（${current.id}）」。`,
    };
    return {
      ingredient: current,
      requestedId,
      resolvedId: current.id,
      wasRedirected: current.id !== requestedId,
      isMissingPlaceholder: false,
      warning,
    };
  }

  if (current.id !== requestedId) {
    const suffix = brokenTarget
      ? `（后续替代目标「${brokenTarget}」不存在，已停留在当前可用条目）`
      : '';
    const warning: IngredientResolutionWarning = {
      kind: 'deprecated_redirect',
      requestedId,
      resolvedId: current.id,
      message: `原料「${initial.name}（${requestedId}）」已废弃，已自动重定向至「${current.name}（${current.id}）」${suffix}。`,
    };
    return {
      ingredient: current,
      requestedId,
      resolvedId: current.id,
      wasRedirected: true,
      isMissingPlaceholder: false,
      warning,
    };
  }

  // 初始条目已废弃但 replacedBy 目标不存在：保留原条目安全计算并给提示
  if (brokenTarget) {
    const warning: IngredientResolutionWarning = {
      kind: 'deprecated_redirect',
      requestedId,
      resolvedId: initial.id,
      message: `原料「${initial.name}（${requestedId}）」已废弃，其替代目标「${brokenTarget}」不在当前库中，已暂沿用原参数。`,
    };
    return {
      ingredient: initial,
      requestedId,
      resolvedId: initial.id,
      wasRedirected: false,
      isMissingPlaceholder: false,
      warning,
    };
  }

  return {
    ingredient: initial,
    requestedId,
    resolvedId: initial.id,
    wasRedirected: false,
    isMissingPlaceholder: false,
  };
}
