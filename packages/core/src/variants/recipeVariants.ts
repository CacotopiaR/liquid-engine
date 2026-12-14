/**
 * 配方多版本谱系与家族聚合工具（纯 TypeScript，零 UI/原生依赖）。
 *
 * 职责：
 *   1. 为存量 v1 配方提供幂等、非破坏性的默认家族与主版本回填（供数据库迁移与导入兜底使用）。
 *   2. 按 `familyId` 聚合多版本家族，确定代表主版本（canonical）与稳定排序。
 *   3. 构造 Fork 派生子版本对象，保持家族谱系与深拷贝隔离。
 */

import type {
  ForkRecipeInput,
  Recipe,
  RecipeFamilyGroup,
  RecipeVariantType,
  ResolvedLocale,
} from '@liquid/types';

const VARIANT_TYPE_ORDER: Readonly<Record<RecipeVariantType, number>> = {
  classic: 0,
  house: 1,
  experiment: 2,
  batch: 3,
};

/** 获取配方的有效家族 ID（未设置时兜底为自身 id） */
export function resolveRecipeFamilyId(recipe: Pick<Recipe, 'id' | 'familyId'>): string {
  const raw = recipe.familyId?.trim();
  return raw && raw.length > 0 ? raw : recipe.id;
}

/** 根据配方分类与类型推导默认版本定位 */
export function inferDefaultVariantType(recipe: Pick<Recipe, 'categoryId' | 'isHomemadeComponent'>): RecipeVariantType {
  if (recipe.isHomemadeComponent === true) return 'house';
  if (recipe.categoryId === 'cat-classic') return 'classic';
  return 'house';
}

const DEFAULT_VERSION_LABEL_ZH_TO_EN: Readonly<Record<string, string>> = {
  经典版: 'Classic',
  实验版: 'Experiment',
  预调版: 'Batch',
  主版本: 'Main',
  招牌主版: 'Signature',
};

/** 根据版本类型推导默认版本标签 */
export function inferDefaultVersionLabel(
  recipe: Pick<Recipe, 'categoryId' | 'isHomemadeComponent' | 'variantType'>,
  variantType?: RecipeVariantType,
  locale: ResolvedLocale = 'zh',
): string {
  const vt = variantType ?? recipe.variantType ?? inferDefaultVariantType(recipe);
  if (locale === 'en') {
    switch (vt) {
      case 'classic':
        return 'Classic';
      case 'experiment':
        return 'Experiment';
      case 'batch':
        return 'Batch';
      case 'house':
      default:
        if (recipe.isHomemadeComponent === true) return 'Main';
        return recipe.categoryId === 'cat-signature' ? 'Signature' : 'Main';
    }
  }
  switch (vt) {
    case 'classic':
      return '经典版';
    case 'experiment':
      return '实验版';
    case 'batch':
      return '预调版';
    case 'house':
    default:
      if (recipe.isHomemadeComponent === true) return '主版本';
      return recipe.categoryId === 'cat-signature' ? '招牌主版' : '主版本';
  }
}

/** 读取展示用版本标签（兼容未迁移的旧数据） */
export function resolveVersionLabel(recipe: Recipe, locale: ResolvedLocale = 'zh'): string {
  const trimmed = recipe.versionLabel?.trim();
  if (trimmed && trimmed.length > 0) {
    if (locale === 'en' && trimmed in DEFAULT_VERSION_LABEL_ZH_TO_EN) {
      return DEFAULT_VERSION_LABEL_ZH_TO_EN[trimmed]!;
    }
    return trimmed;
  }
  return inferDefaultVersionLabel(recipe, undefined, locale);
}

/** 读取展示用版本类型（兼容未迁移的旧数据） */
export function resolveVariantType(recipe: Recipe): RecipeVariantType {
  return recipe.variantType ?? inferDefaultVariantType(recipe);
}

/** 深拷贝配方（含嵌套 lines / prepComponents / steps / structuredSteps / aromaTags / visualOverride） */
export function cloneRecipeDeep(recipe: Recipe): Recipe {
  return {
    ...recipe,
    lines: recipe.lines.map((l) => ({ ...l })),
    ...(recipe.prepComponents
      ? { prepComponents: recipe.prepComponents.map((p) => ({ ...p })) }
      : {}),
    ...(recipe.steps ? { steps: [...recipe.steps] } : {}),
    ...(recipe.structuredSteps
      ? {
          structuredSteps: recipe.structuredSteps.map((s) => ({
            ...s,
            ...(s.criticalParams ? { criticalParams: { ...s.criticalParams } } : {}),
          })),
        }
      : {}),
    ...(recipe.aromaTags ? { aromaTags: [...recipe.aromaTags] } : {}),
    ...(recipe.visualOverride
      ? {
          visualOverride: {
            ...recipe.visualOverride,
            ...(recipe.visualOverride.layers
              ? { layers: recipe.visualOverride.layers.map((l) => ({ ...l })) }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * 幂等、非破坏性地将配方集合规范化至 Schema v2 多版本字段。
 *
 * 保证：
 *   1. 已设置的 `familyId` / `parentRecipeId` / `versionLabel` / `variantType` / `isCanonical` 原样保留。
 *   2. 缺失 `familyId` 的配方：若 `parentRecipeId` 指向库内祖先，则沿谱系继承祖先 `familyId`；否则回填自身 `id`。
 *   3. 每个家族至少保证有 1 个 `isCanonical === true` 的主版本（优先根配方），其余缺省条目回填 `isCanonical: false`。
 *   4. 重复执行返回 `changedCount === 0` 且所有引用保持不变。
 */
export function normalizeRecipeVariants(recipes: readonly Recipe[]): {
  recipes: Recipe[];
  changedCount: number;
} {
  if (recipes.length === 0) {
    return { recipes: [], changedCount: 0 };
  }

  const byId = new Map<string, Recipe>(recipes.map((r) => [r.id, r]));

  // 第一轮：沿 parentRecipeId 解析每个配方的目标 familyId（带环检测）
  const resolvedFamilyIds = new Map<string, string>();
  const resolveLineageFamilyId = (recipe: Recipe): string => {
    const cached = resolvedFamilyIds.get(recipe.id);
    if (cached !== undefined) return cached;

    const visited = new Set<string>();
    let cur: Recipe | undefined = recipe;
    let foundFamilyId: string | null = null;
    let rootId = recipe.id;

    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      rootId = cur.id;
      const own = cur.familyId?.trim();
      if (own && own.length > 0) {
        foundFamilyId = own;
        break;
      }
      const parentId = cur.parentRecipeId;
      if (!parentId) break;
      cur = byId.get(parentId);
    }

    const finalId = foundFamilyId ?? rootId;
    resolvedFamilyIds.set(recipe.id, finalId);
    return finalId;
  };

  for (const r of recipes) {
    resolveLineageFamilyId(r);
  }

  // 第二轮：按家族检查是否已有显式主版本，缺省时选出根版本作为主版本
  const familyBuckets = new Map<string, Recipe[]>();
  for (const r of recipes) {
    const fid = resolvedFamilyIds.get(r.id) ?? r.id;
    const bucket = familyBuckets.get(fid);
    if (bucket) bucket.push(r);
    else familyBuckets.set(fid, [r]);
  }

  const autoCanonicalIdByFamily = new Map<string, string>();
  for (const [fid, members] of familyBuckets) {
    const existingCanonical = members.find((m) => m.isCanonical === true);
    if (existingCanonical) {
      autoCanonicalIdByFamily.set(fid, existingCanonical.id);
      continue;
    }
    const rootCandidate = members.find((m) => !m.parentRecipeId) ?? members[0]!;
    autoCanonicalIdByFamily.set(fid, rootCandidate.id);
  }

  // 第三轮：按需回填缺失字段，未变更条目原样复用对象引用
  let changedCount = 0;
  const out: Recipe[] = recipes.map((r) => {
    const targetFamilyId = resolvedFamilyIds.get(r.id) ?? r.id;
    const targetParentId = r.parentRecipeId === undefined ? null : r.parentRecipeId;
    const targetVariantType = r.variantType ?? inferDefaultVariantType(r);
    const trimmedLabel = r.versionLabel?.trim();
    const targetVersionLabel =
      trimmedLabel && trimmedLabel.length > 0
        ? trimmedLabel
        : inferDefaultVersionLabel(r, targetVariantType);

    const familyCanonicalId = autoCanonicalIdByFamily.get(targetFamilyId);
    const targetIsCanonical =
      r.isCanonical === true
        ? true
        : r.isCanonical === false
          ? familyCanonicalId === r.id
          : familyCanonicalId === r.id;

    const unchanged =
      r.familyId === targetFamilyId &&
      r.parentRecipeId === targetParentId &&
      r.variantType === targetVariantType &&
      r.versionLabel === targetVersionLabel &&
      r.isCanonical === targetIsCanonical;

    if (unchanged) return r;

    changedCount += 1;
    return {
      ...r,
      familyId: targetFamilyId,
      parentRecipeId: targetParentId,
      variantType: targetVariantType,
      versionLabel: targetVersionLabel,
      isCanonical: targetIsCanonical,
    };
  });

  return { recipes: out, changedCount };
}

/** 家族内版本排序比较器：主版本优先 -> 根版本优先 -> variantType 顺序 -> 版本标签 -> id */
function compareFamilyVariants(a: Recipe, b: Recipe): number {
  const aCan = a.isCanonical === true ? 0 : 1;
  const bCan = b.isCanonical === true ? 0 : 1;
  if (aCan !== bCan) return aCan - bCan;

  const aRoot = !a.parentRecipeId ? 0 : 1;
  const bRoot = !b.parentRecipeId ? 0 : 1;
  if (aRoot !== bRoot) return aRoot - bRoot;

  const aType = VARIANT_TYPE_ORDER[resolveVariantType(a)];
  const bType = VARIANT_TYPE_ORDER[resolveVariantType(b)];
  if (aType !== bType) return aType - bType;

  const labelCmp = resolveVersionLabel(a).localeCompare(resolveVersionLabel(b), 'zh-CN');
  if (labelCmp !== 0) return labelCmp;

  return a.id.localeCompare(b.id);
}

/**
 * 按酒款家族聚合配方列表，保留家族首次出现顺序，并选定每个家族的代表主版本。
 */
export function groupRecipesByFamily(recipes: readonly Recipe[]): RecipeFamilyGroup[] {
  const order: string[] = [];
  const buckets = new Map<string, Recipe[]>();

  for (const r of recipes) {
    const fid = resolveRecipeFamilyId(r);
    const list = buckets.get(fid);
    if (list) {
      list.push(r);
    } else {
      order.push(fid);
      buckets.set(fid, [r]);
    }
  }

  return order.map((familyId) => {
    const variants = [...(buckets.get(familyId) ?? [])].sort(compareFamilyVariants);
    const canonical = variants[0]!;
    return {
      familyId,
      canonical,
      variants,
      variantCount: variants.length,
      isMultiVersion: variants.length > 1,
    };
  });
}

/** 找出拥有 >= 2 个版本的家族 ID 集合 */
export function getMultiVersionFamilyIds(recipes: readonly Recipe[]): Set<string> {
  const counts = new Map<string, number>();
  for (const r of recipes) {
    const fid = resolveRecipeFamilyId(r);
    counts.set(fid, (counts.get(fid) ?? 0) + 1);
  }
  const multi = new Set<string>();
  for (const [fid, count] of counts) {
    if (count > 1) multi.add(fid);
  }
  return multi;
}

/**
 * 根据父版本构造 Fork 派生子版本。
 *
 * 若父版本尚未写入 `familyId` / `versionLabel` / `variantType` / `isCanonical`，
 * 同时返回 `updatedParent` 供调用方顺手落盘，确保父子版本属于同一家族。
 */
export function buildForkedRecipe(
  parent: Recipe,
  input: ForkRecipeInput,
  newRecipeId: string,
): { forked: Recipe; updatedParent: Recipe | null } {
  const familyId = resolveRecipeFamilyId(parent);
  const parentVariantType = resolveVariantType(parent);
  const parentVersionLabel = resolveVersionLabel(parent);
  const parentIsCanonical = parent.isCanonical ?? true;
  const parentParentId = parent.parentRecipeId === undefined ? null : parent.parentRecipeId;

  const parentNeedsUpdate =
    parent.familyId !== familyId ||
    parent.variantType !== parentVariantType ||
    parent.versionLabel !== parentVersionLabel ||
    parent.isCanonical !== parentIsCanonical ||
    parent.parentRecipeId !== parentParentId;

  const updatedParent: Recipe | null = parentNeedsUpdate
    ? {
        ...parent,
        familyId,
        parentRecipeId: parentParentId,
        variantType: parentVariantType,
        versionLabel: parentVersionLabel,
        isCanonical: parentIsCanonical,
      }
    : null;

  const cleanLabel =
    input.versionLabel.trim() || inferDefaultVersionLabel(parent, input.variantType);
  const cleanName = input.name?.trim() || parent.name;

  const forked: Recipe = {
    ...cloneRecipeDeep(parent),
    id: newRecipeId,
    name: cleanName,
    familyId,
    parentRecipeId: parent.id,
    versionLabel: cleanLabel,
    variantType: input.variantType,
    isCanonical: false,
  };

  return { forked, updatedParent };
}

/** 为 Fork 弹窗生成不重名的默认版本标签建议 */
export function suggestNextVersionLabel(
  familyVariants: readonly Recipe[],
  variantType: RecipeVariantType,
  locale: ResolvedLocale = 'zh',
): string {
  const used = new Set(familyVariants.map((r) => resolveVersionLabel(r, locale).toLowerCase()));
  const baseMap: Record<RecipeVariantType, string> =
    locale === 'en'
      ? {
          classic: 'Classic Riff',
          house: 'House',
          experiment: 'Experiment',
          batch: 'Batch',
        }
      : {
          classic: '经典改版',
          house: 'House',
          experiment: '实验',
          batch: '预调版',
        };
  const prefix = baseMap[variantType];
  const initial = variantType === 'house' ? `${prefix} v2` : `${prefix} v1`;
  if (!used.has(initial.toLowerCase())) return initial;

  for (let n = 2; n <= 99; n += 1) {
    const candidate = `${prefix} v${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${prefix} #${familyVariants.length + 1}`;
}
