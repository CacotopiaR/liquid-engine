/**
 * 配方库 / 原料库的**导入导出** —— 纯逻辑，不碰文件系统、不碰 UI。
 *
 * 为什么要独立成一层：
 *   真正的难点不是读写文件，是**合并**。三个东西互相引用：
 *
 *     Ingredient.recipeId      → Recipe.id       （自制原料指向自己的 SOP）
 *     Recipe.lines[].ingredientId → Ingredient.id
 *     Recipe.prepComponents[].ingredientId → Ingredient.id
 *     Recipe.categoryId        → RecipeCategory.id
 *
 *   直接 `JSON.parse` 然后 push 进数组，会遇到两个静默故障：
 *   ① 两台机器的 id 撞了 → 覆盖掉对方辛苦调好的配方，不报错
 *   ② 引用挂了 → 配方里的原料变成「未知原料」，SOP 打不开，也不报错
 *   两者都只在用户点开某一条时才暴露，可能几周后才发现。
 *
 * 所以导入必然是三步：**识别 → 重分配 id → 重建引用**。
 * 这个文件只做这件事，能完整地在 node 里跑测试。
 */

import {
  isIngredientSubCategory,
  RECIPE_VARIANT_TYPES,
  type AromaTagDefinition,
  type Ingredient,
  type IngredientProvenance,
  type PrepComponent,
  type Recipe,
  type RecipeCategory,
  type RecipeLine,
  type RecipeVisualOverride,
  type SopCriticalParams,
  type SopStep,
  type VisualLiquidLayer,
} from '@liquid/types';
import {
  createMissingIngredientPlaceholder,
  resolveIngredientRef,
} from '../data/resolveIngredient';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';

// ———————————————————————————————— 格式 ————————————————————————————————

/**
 * 文件格式版本。
 *   - v1：基础配方/原料/分类/标签导出格式
 *   - v2：新增多版本配方谱系字段（familyId / parentRecipeId / versionLabel / variantType / isCanonical）
 *   - v3：新增原料两级专业分类（category + subCategory）与储存条件（storageCondition），
 *         导入器向下完整兼容 v1 / v2 / v3。
 */
export const TRANSFER_FORMAT = 'liquid-engine.transfer';
export const TRANSFER_VERSION = 3;

const VALID_VARIANT_TYPES = new Set<string>(RECIPE_VARIANT_TYPES);

export interface TransferPayload {
  format: typeof TRANSFER_FORMAT;
  version: number;
  /** 导出时间，仅用于展示「这包是什么时候的」 */
  exportedAt: string;
  /** 谁导的，可空；只用于在导入确认框里显示来源 */
  exportedBy?: string;
  ingredients: Ingredient[];
  recipes: Recipe[];
  recipeCategories: RecipeCategory[];
  /** 自定义风味标签（内置的不导，对方本来就有） */
  aromaTags?: AromaTagDefinition[];
}

export type ConflictPolicy =
  /** 同 id 且内容相同 → 跳过；不同 → 两条都留，导入的那条换新 id（默认） */
  | 'keep_both'
  /** 同 id 就用导入的覆盖本地 */
  | 'overwrite'
  /** 同 id 就跳过导入的那条，保留本地 */
  | 'skip';

export interface ImportOptions {
  policy?: ConflictPolicy;
  /**
   * 内容指纹。默认按「名称 + 关键参数」判断是不是同一个东西，
   * 传进来可以覆盖（测试用，或将来做更聪明的比对）。
   */
  fingerprint?: (item: { name: string } & Record<string, unknown>) => string;
  /**
   * 可选参考原料目录（例如内置公开种子库），用于解析 `deprecated` + `replacedBy` 自动重定向。
   * 仅作只读引用查找，不会将目录全部写入导入结果。
   */
  catalogIngredients?: readonly Ingredient[];
  /**
   * 配方引用的原料 ID 在本地库与导入包中都彻底缺失时的降级策略：
   * - `'drop'`（默认）：沿用既有行为，记录 `danglingRefs` 并丢弃无效投料行；
   * - `'placeholder'`：自动构造安全中性「未知占位原料」并保留投料行，杜绝计算产出 NaN。
   */
  missingIngredientFallback?: 'drop' | 'placeholder';
}

export interface DeprecatedRedirectRecord {
  from: string;
  to: string;
  recipeName: string;
}

export interface ImportSummary {
  ingredients: { added: number; updated: number; skipped: number; renamed: number };
  recipes: { added: number; updated: number; skipped: number; renamed: number };
  recipeCategories: { added: number; updated: number; skipped: number; renamed: number };
  aromaTags: { added: number; skipped: number };
  /** 被改了 id 的条目，用于给用户看「哪些没覆盖原条目」 */
  idRemaps: { kind: 'ingredient' | 'recipe' | 'category'; from: string; to: string; name: string }[];
  /** 引用了对方库里没有的东西 —— 这些是坏数据，要报出来而不是假装没事 */
  danglingRefs: string[];
  /** 导入时根据 `deprecated` + `replacedBy` 自动重定向的原料引用 */
  deprecatedRedirects: DeprecatedRedirectRecord[];
  /** 非致命迁移/降级提示（供 UI 向用户展示） */
  warnings: string[];
}

export interface ImportResult {
  ingredients: Ingredient[];
  recipes: Recipe[];
  recipeCategories: RecipeCategory[];
  aromaTags: AromaTagDefinition[];
  summary: ImportSummary;
}

// ———————————————————————————————— 校验 ————————————————————————————————

export class TransferFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransferFormatError';
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ———————————————————— 显式字段白名单（导出 & 导入防泄密边界）————————————————————
//
// 设计原则：
//   1. `AllowlistSpec<T>` 通过 `{ readonly [K in keyof Required<T>]: FieldKind }`
//      与 `@liquid/types` 绑定。若领域模型新增/删除字段，TypeScript 编译期会强制要求同步白名单。
//   2. 运行期仅按白名单逐键拷贝并对原始类型做守护：任何未列出的键（如 apiKey / token /
//      secret / password / authorization / 大小写变体 / 嵌套对象）一律丢弃，绝不透传到导出
//      JSON 或导入后的应用状态中。

type AllowlistFieldKind =
  | 'string'
  | 'nullableString'
  | 'number'
  | 'boolean'
  | 'stringArray'
  | 'custom';

type AllowlistSpec<T> = { readonly [K in keyof Required<T>]: AllowlistFieldKind };

const TRANSFER_ENVELOPE_ALLOWLIST_SPEC: AllowlistSpec<TransferPayload> = {
  format: 'string',
  version: 'number',
  exportedAt: 'string',
  exportedBy: 'string',
  ingredients: 'custom',
  recipes: 'custom',
  recipeCategories: 'custom',
  aromaTags: 'custom',
};

const PROVENANCE_ALLOWLIST_SPEC: AllowlistSpec<IngredientProvenance> = {
  source: 'string',
  sourceUrl: 'string',
  license: 'string',
  retrievedAt: 'string',
  confidence: 'number',
  tagOrigin: 'string',
};

const INGREDIENT_ALLOWLIST_SPEC: AllowlistSpec<Ingredient> = {
  id: 'string',
  name: 'string',
  nameEn: 'string',
  category: 'string',
  subCategory: 'string',
  abv: 'number',
  brix: 'number',
  ta: 'number',
  density: 'number',
  aromaTags: 'stringArray',
  isHomemade: 'boolean',
  recipeId: 'string',
  bitterness: 'number',
  vendor: 'string',
  packSizeMl: 'number',
  shelfLifeDays: 'number',
  storageCondition: 'string',
  notes: 'string',
  isCustom: 'boolean',
  provenance: 'custom',
  barcode: 'string',
  origin: 'string',
  ph: 'number',
  allergens: 'stringArray',
  isUnclarifiedDairy: 'boolean',
  colorHex: 'string',
  deprecated: 'boolean',
  replacedBy: 'string',
  dataSourceNote: 'string',
};

const RECIPE_LINE_ALLOWLIST_SPEC: AllowlistSpec<RecipeLine> = {
  ingredientId: 'string',
  volumeMl: 'number',
  note: 'string',
  optional: 'boolean',
};

const PREP_COMPONENT_ALLOWLIST_SPEC: AllowlistSpec<PrepComponent> = {
  ingredientId: 'string',
  massG: 'number',
  volumeMl: 'number',
  note: 'string',
};

const VISUAL_LIQUID_LAYER_ALLOWLIST_SPEC: AllowlistSpec<VisualLiquidLayer> = {
  colorHex: 'string',
  ratio: 'number',
  opacity: 'number',
};

const RECIPE_VISUAL_OVERRIDE_ALLOWLIST_SPEC: AllowlistSpec<RecipeVisualOverride> = {
  glasswareShape: 'string',
  liquidColorHex: 'string',
  topColorHex: 'string',
  opacity: 'number',
  fillRatio: 'number',
  layers: 'custom',
  iceVisual: 'string',
  foamLayer: 'boolean',
  garnish: 'string',
};

const SOP_CRITICAL_PARAMS_ALLOWLIST_SPEC: AllowlistSpec<SopCriticalParams> = {
  temperatureCelsius: 'number',
  durationSeconds: 'number',
  pressureBar: 'number',
  rpm: 'number',
};

const SOP_STEP_ALLOWLIST_SPEC: AllowlistSpec<SopStep> = {
  stepOrder: 'number',
  title: 'string',
  techniqueType: 'string',
  criticalParams: 'custom',
  filtrationSpec: 'string',
  notes: 'string',
};

const RECIPE_ALLOWLIST_SPEC: AllowlistSpec<Recipe> = {
  id: 'string',
  name: 'string',
  familyId: 'string',
  parentRecipeId: 'nullableString',
  versionLabel: 'string',
  variantType: 'string',
  isCanonical: 'boolean',
  technique: 'string',
  customDilution: 'number',
  lines: 'custom',
  glassware: 'string',
  glasswareMl: 'number',
  iceType: 'string',
  batchLossRate: 'number',
  clarificationMethod: 'string',
  sopId: 'string',
  visualOverride: 'custom',
  servings: 'number',
  aromaTags: 'stringArray',
  isHomemadeComponent: 'boolean',
  notes: 'string',
  categoryId: 'string',
  prepComponents: 'custom',
  steps: 'stringArray',
  structuredSteps: 'custom',
  yieldMl: 'number',
  shelfLifeDays: 'number',
  storageCondition: 'string',
};

const RECIPE_CATEGORY_ALLOWLIST_SPEC: AllowlistSpec<RecipeCategory> = {
  id: 'string',
  name: 'string',
  order: 'number',
  kind: 'string',
  color: 'string',
};

const AROMA_TAG_ALLOWLIST_SPEC: AllowlistSpec<AromaTagDefinition> = {
  id: 'string',
  en: 'string',
  zh: 'string',
  family: 'string',
  noteZh: 'string',
  noteEn: 'string',
  isCustom: 'boolean',
  deprecated: 'boolean',
  replacedBy: 'string',
  dataSourceNote: 'string',
};

export const TRANSFER_ENVELOPE_ALLOWED_KEYS = Object.freeze(
  Object.keys(TRANSFER_ENVELOPE_ALLOWLIST_SPEC) as (keyof TransferPayload)[],
);
export const INGREDIENT_ALLOWED_KEYS = Object.freeze(
  Object.keys(INGREDIENT_ALLOWLIST_SPEC) as (keyof Ingredient)[],
);
export const PROVENANCE_ALLOWED_KEYS = Object.freeze(
  Object.keys(PROVENANCE_ALLOWLIST_SPEC) as (keyof IngredientProvenance)[],
);
export const RECIPE_ALLOWED_KEYS = Object.freeze(
  Object.keys(RECIPE_ALLOWLIST_SPEC) as (keyof Recipe)[],
);
export const RECIPE_LINE_ALLOWED_KEYS = Object.freeze(
  Object.keys(RECIPE_LINE_ALLOWLIST_SPEC) as (keyof RecipeLine)[],
);
export const PREP_COMPONENT_ALLOWED_KEYS = Object.freeze(
  Object.keys(PREP_COMPONENT_ALLOWLIST_SPEC) as (keyof PrepComponent)[],
);
export const VISUAL_OVERRIDE_ALLOWED_KEYS = Object.freeze(
  Object.keys(RECIPE_VISUAL_OVERRIDE_ALLOWLIST_SPEC) as (keyof RecipeVisualOverride)[],
);
export const VISUAL_LIQUID_LAYER_ALLOWED_KEYS = Object.freeze(
  Object.keys(VISUAL_LIQUID_LAYER_ALLOWLIST_SPEC) as (keyof VisualLiquidLayer)[],
);
export const SOP_STEP_ALLOWED_KEYS = Object.freeze(
  Object.keys(SOP_STEP_ALLOWLIST_SPEC) as (keyof SopStep)[],
);
export const SOP_CRITICAL_PARAMS_ALLOWED_KEYS = Object.freeze(
  Object.keys(SOP_CRITICAL_PARAMS_ALLOWLIST_SPEC) as (keyof SopCriticalParams)[],
);
export const RECIPE_CATEGORY_ALLOWED_KEYS = Object.freeze(
  Object.keys(RECIPE_CATEGORY_ALLOWLIST_SPEC) as (keyof RecipeCategory)[],
);
export const AROMA_TAG_ALLOWED_KEYS = Object.freeze(
  Object.keys(AROMA_TAG_ALLOWLIST_SPEC) as (keyof AromaTagDefinition)[],
);

function pickAllowlistedPrimitives<T extends object>(
  raw: Record<string, unknown>,
  spec: AllowlistSpec<T>,
): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(spec) as (keyof Required<T> & string)[]) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const val = raw[key];
    if (val === undefined) continue;
    const kind = spec[key];
    if (kind === 'string') {
      if (typeof val === 'string') out[key] = val;
    } else if (kind === 'nullableString') {
      if (typeof val === 'string' || val === null) out[key] = val;
    } else if (kind === 'number') {
      if (typeof val === 'number' && Number.isFinite(val)) out[key] = val;
    } else if (kind === 'boolean') {
      if (typeof val === 'boolean') out[key] = val;
    } else if (kind === 'stringArray') {
      if (Array.isArray(val)) {
        out[key] = val.filter((item): item is string => typeof item === 'string');
      }
    }
  }
  return out as Partial<T>;
}

function sanitizeProvenance(raw: Record<string, unknown>): IngredientProvenance {
  return pickAllowlistedPrimitives(raw, PROVENANCE_ALLOWLIST_SPEC) as IngredientProvenance;
}

function sanitizeIngredient(raw: Ingredient | Record<string, unknown>): Ingredient {
  const o = raw as Record<string, unknown>;
  const out = pickAllowlistedPrimitives(o, INGREDIENT_ALLOWLIST_SPEC) as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(o, 'provenance')) {
    const prov = o.provenance;
    if (typeof prov === 'string') {
      out.provenance = prov;
    } else if (isPlainObject(prov)) {
      const cleaned = sanitizeProvenance(prov);
      if (Object.keys(cleaned).length > 0) {
        out.provenance = cleaned;
      }
    }
  }
  return out as unknown as Ingredient;
}

function sanitizeRecipeLine(raw: RecipeLine | Record<string, unknown>): RecipeLine {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    RECIPE_LINE_ALLOWLIST_SPEC,
  ) as RecipeLine;
}

function sanitizePrepComponent(raw: PrepComponent | Record<string, unknown>): PrepComponent {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    PREP_COMPONENT_ALLOWLIST_SPEC,
  ) as PrepComponent;
}

function sanitizeVisualLiquidLayer(
  raw: VisualLiquidLayer | Record<string, unknown>,
): VisualLiquidLayer {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    VISUAL_LIQUID_LAYER_ALLOWLIST_SPEC,
  ) as VisualLiquidLayer;
}

function sanitizeVisualOverride(
  raw: RecipeVisualOverride | Record<string, unknown>,
): RecipeVisualOverride {
  const o = raw as Record<string, unknown>;
  const out = pickAllowlistedPrimitives(
    o,
    RECIPE_VISUAL_OVERRIDE_ALLOWLIST_SPEC,
  ) as Record<string, unknown>;
  if (Array.isArray(o.layers)) {
    out.layers = o.layers.filter(isPlainObject).map((layer) => sanitizeVisualLiquidLayer(layer));
  }
  return out as RecipeVisualOverride;
}

function sanitizeSopCriticalParams(
  raw: SopCriticalParams | Record<string, unknown>,
): SopCriticalParams {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    SOP_CRITICAL_PARAMS_ALLOWLIST_SPEC,
  ) as SopCriticalParams;
}

function sanitizeSopStep(raw: SopStep | Record<string, unknown>): SopStep {
  const o = raw as Record<string, unknown>;
  const out = pickAllowlistedPrimitives(o, SOP_STEP_ALLOWLIST_SPEC) as Record<string, unknown>;
  if (isPlainObject(o.criticalParams)) {
    const cleaned = sanitizeSopCriticalParams(o.criticalParams);
    if (Object.keys(cleaned).length > 0) {
      out.criticalParams = cleaned;
    }
  }
  return out as unknown as SopStep;
}

function sanitizeRecipe(raw: Recipe | Record<string, unknown>): Recipe {
  const o = raw as Record<string, unknown>;
  const out = pickAllowlistedPrimitives(o, RECIPE_ALLOWLIST_SPEC) as Record<string, unknown>;
  if (Array.isArray(o.lines)) {
    out.lines = o.lines.filter(isPlainObject).map((line) => sanitizeRecipeLine(line));
  } else {
    out.lines = [];
  }
  if (Array.isArray(o.prepComponents)) {
    out.prepComponents = o.prepComponents
      .filter(isPlainObject)
      .map((comp) => sanitizePrepComponent(comp));
  }
  if (isPlainObject(o.visualOverride)) {
    const cleaned = sanitizeVisualOverride(o.visualOverride);
    if (Object.keys(cleaned).length > 0) {
      out.visualOverride = cleaned;
    }
  }
  if (Array.isArray(o.structuredSteps)) {
    out.structuredSteps = o.structuredSteps
      .filter(isPlainObject)
      .map((step) => sanitizeSopStep(step));
  }
  return out as unknown as Recipe;
}

function sanitizeRecipeCategory(raw: RecipeCategory | Record<string, unknown>): RecipeCategory {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    RECIPE_CATEGORY_ALLOWLIST_SPEC,
  ) as RecipeCategory;
}

function sanitizeAromaTag(raw: AromaTagDefinition | Record<string, unknown>): AromaTagDefinition {
  return pickAllowlistedPrimitives(
    raw as Record<string, unknown>,
    AROMA_TAG_ALLOWLIST_SPEC,
  ) as AromaTagDefinition;
}

function sanitizeTransferEnvelope(raw: TransferPayload): TransferPayload {
  const o = raw as unknown as Record<string, unknown>;
  const out = pickAllowlistedPrimitives(
    o,
    TRANSFER_ENVELOPE_ALLOWLIST_SPEC,
  ) as Record<string, unknown>;
  out.format = TRANSFER_FORMAT;
  out.version = raw.version;
  out.exportedAt = typeof raw.exportedAt === 'string' ? raw.exportedAt : '';
  if (typeof raw.exportedBy === 'string') {
    out.exportedBy = raw.exportedBy;
  } else {
    delete out.exportedBy;
  }
  out.ingredients = raw.ingredients.map((i) => sanitizeIngredient(i));
  out.recipes = raw.recipes.map((r) => sanitizeRecipe(r));
  out.recipeCategories = raw.recipeCategories.map((c) => sanitizeRecipeCategory(c));
  if (raw.aromaTags !== undefined) {
    out.aromaTags = raw.aromaTags.map((t) => sanitizeAromaTag(t));
  }
  return out as unknown as TransferPayload;
}

// ———————————————— 严格校验（坏结构整批拒绝）————————————————

/** 有限数值：拒绝 NaN / Infinity / 字符串数字 */
function isFiniteNumber(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function requireString(o: Record<string, unknown>, key: string, where: string): string {
  const val = o[key];
  if (typeof val !== 'string' || val.trim() === '') {
    throw new TransferFormatError(`${where}缺少有效的「${key}」，文件可能已损坏。`);
  }
  return val;
}

function requireFinite(o: Record<string, unknown>, key: string, where: string): number {
  const val = o[key];
  if (!isFiniteNumber(val)) {
    throw new TransferFormatError(`${where}的「${key}」不是有效数字，文件可能已损坏。`);
  }
  return val;
}

/** 可选数值：存在时必须是有限数 */
function optionalFinite(o: Record<string, unknown>, key: string, where: string): void {
  const val = o[key];
  if (val === undefined || val === null) return;
  if (!isFiniteNumber(val)) {
    throw new TransferFormatError(`${where}的「${key}」不是有效数字，文件可能已损坏。`);
  }
}

function optionalString(o: Record<string, unknown>, key: string, where: string): void {
  const val = o[key];
  if (val === undefined || val === null) return;
  if (typeof val !== 'string') {
    throw new TransferFormatError(`${where}的「${key}」应当是文本，文件可能已损坏。`);
  }
}

/** 可选数组：存在时必须是数组，且元素类型正确 */
function optionalArray(o: Record<string, unknown>, key: string, where: string): unknown[] {
  const val = o[key];
  if (val === undefined || val === null) return [];
  if (!Array.isArray(val)) {
    throw new TransferFormatError(`${where}的「${key}」应当是列表，文件可能已损坏。`);
  }
  return val;
}

function optionalBool(o: Record<string, unknown>, key: string, where: string): void {
  const val = o[key];
  if (val === undefined || val === null) return;
  if (typeof val !== 'boolean') {
    throw new TransferFormatError(`${where}的「${key}」应当是开关值，文件可能已损坏。`);
  }
}

function optionalProvenance(o: Record<string, unknown>, key: string, where: string): void {
  const val = o[key];
  if (val === undefined || val === null) return;
  if (typeof val === 'string') return;
  if (!isPlainObject(val)) {
    throw new TransferFormatError(`${where}的「${key}」格式不正确，文件可能已损坏。`);
  }
  const subWhere = `${where}的来源信息`;
  optionalString(val, 'source', subWhere);
  optionalString(val, 'sourceUrl', subWhere);
  optionalString(val, 'license', subWhere);
  optionalString(val, 'retrievedAt', subWhere);
  optionalFinite(val, 'confidence', subWhere);
  optionalString(val, 'tagOrigin', subWhere);
}

/** 同一批里不允许重复 id —— 重复会让引用指向哪一个变得不确定 */
function assertUniqueIds(items: { id: string }[], kind: string): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      throw new TransferFormatError(`文件里有重复的${kind}编号「${item.id}」，无法确定该用哪一个。`);
    }
    seen.add(item.id);
  }
}

function validateIngredients(input: unknown): Ingredient[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new TransferFormatError('文件里的原料清单格式不对，应该是一个列表。');
  }

  const out: Ingredient[] = input.map((raw, idx) => {
    const where = `第 ${idx + 1} 条原料`;
    if (!isPlainObject(raw)) {
      throw new TransferFormatError(`${where}不是有效的数据，文件可能已损坏。`);
    }
    const o = raw as Record<string, unknown>;

    const id = requireString(o, 'id', where);
    const name = requireString(o, 'name', where);

    // 物理参数是计算引擎的输入，缺了就算不出酒精度。必须存在且有限。
    if (o.category !== undefined && typeof o.category !== 'string') {
      throw new TransferFormatError(`${where}的「category」应当是文本，文件可能已损坏。`);
    }
    const abv = requireFinite(o, 'abv', where);
    const brix = requireFinite(o, 'brix', where);
    const ta = requireFinite(o, 'ta', where);
    const density = requireFinite(o, 'density', where);

    optionalString(o, 'nameEn', where);
    optionalString(o, 'subCategory', where);
    if (typeof o.subCategory === 'string' && o.subCategory.trim() !== '' && !isIngredientSubCategory(o.subCategory)) {
      throw new TransferFormatError(
        `${where}的「subCategory」取值「${o.subCategory}」不合法，文件可能已损坏。`,
      );
    }
    optionalString(o, 'vendor', where);
    optionalString(o, 'storageCondition', where);
    optionalString(o, 'notes', where);
    optionalProvenance(o, 'provenance', where);
    optionalString(o, 'barcode', where);
    optionalString(o, 'origin', where);
    optionalString(o, 'recipeId', where);
    optionalFinite(o, 'bitterness', where);
    optionalFinite(o, 'packSizeMl', where);
    optionalFinite(o, 'shelfLifeDays', where);
    optionalFinite(o, 'ph', where);
    optionalBool(o, 'isHomemade', where);
    optionalBool(o, 'isCustom', where);
    optionalBool(o, 'isUnclarifiedDairy', where);
    optionalString(o, 'colorHex', where);
    optionalBool(o, 'deprecated', where);
    optionalString(o, 'replacedBy', where);
    optionalString(o, 'dataSourceNote', where);

    const tags = optionalArray(o, 'aromaTags', where);
    if (tags.some((t) => typeof t !== 'string')) {
      throw new TransferFormatError(`${where}的风味标签应当都是文本，文件可能已损坏。`);
    }

    const allergens = optionalArray(o, 'allergens', where);
    if (allergens.some((a) => typeof a !== 'string')) {
      throw new TransferFormatError(`${where}的过敏原标签应当都是文本，文件可能已损坏。`);
    }

    const rawIng: Ingredient = {
      ...sanitizeIngredient(o),
      id,
      name,
      abv,
      brix,
      ta,
      density,
      aromaTags: tags as string[],
      ...(allergens.length > 0 ? { allergens: allergens as string[] } : {}),
    };
    const resolved = resolveIngredientTaxonomy(rawIng);
    return {
      ...rawIng,
      category: resolved.category,
      subCategory: resolved.subCategory,
    };
  });

  assertUniqueIds(out, '原料');
  return out;
}

function validateRecipes(input: unknown): Recipe[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new TransferFormatError('文件里的配方清单格式不对，应该是一个列表。');
  }

  const out: Recipe[] = input.map((raw, idx) => {
    const where = `第 ${idx + 1} 个配方`;
    if (!isPlainObject(raw)) {
      throw new TransferFormatError(`${where}不是有效的数据，文件可能已损坏。`);
    }
    const o = raw as Record<string, unknown>;

    const id = requireString(o, 'id', where);
    const name = requireString(o, 'name', where);
    requireString(o, 'technique', where);

    // ⚠️ lines 必须是数组 —— 这是最容易穿透的一个：
    // 只查 id/name 时，`lines: {}` 能一路走到 merge 里的 .map 才炸。
    const lines = optionalArray(o, 'lines', where).map((l, li) => {
      const lw = `${where}的第 ${li + 1} 行投料`;
      if (!isPlainObject(l)) {
        throw new TransferFormatError(`${lw}不是有效的数据，文件可能已损坏。`);
      }
      const lo = l as Record<string, unknown>;
      const ingredientId = requireString(lo, 'ingredientId', lw);
      const volumeMl = requireFinite(lo, 'volumeMl', lw);
      optionalString(lo, 'note', lw);
      optionalBool(lo, 'optional', lw);
      return { ...sanitizeRecipeLine(lo), ingredientId, volumeMl };
    });

    const prepComponents =
      o.prepComponents === undefined || o.prepComponents === null
        ? undefined
        : optionalArray(o, 'prepComponents', where).map((c, ci) => {
            const cw = `${where}的第 ${ci + 1} 个成分`;
            if (!isPlainObject(c)) {
              throw new TransferFormatError(`${cw}不是有效的数据，文件可能已损坏。`);
            }
            const co = c as Record<string, unknown>;
            const ingredientId = requireString(co, 'ingredientId', cw);
            optionalFinite(co, 'massG', cw);
            optionalFinite(co, 'volumeMl', cw);
            optionalString(co, 'note', cw);
            return { ...sanitizePrepComponent(co), ingredientId };
          });

    const steps = optionalArray(o, 'steps', where);
    if (steps.some((s) => typeof s !== 'string')) {
      throw new TransferFormatError(`${where}的工序步骤应当都是文本，文件可能已损坏。`);
    }

    const tags = optionalArray(o, 'aromaTags', where);
    if (tags.some((t) => typeof t !== 'string')) {
      throw new TransferFormatError(`${where}的风味标签应当都是文本，文件可能已损坏。`);
    }

    optionalString(o, 'categoryId', where);
    optionalString(o, 'familyId', where);
    if (o.parentRecipeId !== undefined && o.parentRecipeId !== null) {
      if (typeof o.parentRecipeId !== 'string') {
        throw new TransferFormatError(`${where}的「parentRecipeId」应当是文本或空值，文件可能已损坏。`);
      }
    }
    optionalString(o, 'versionLabel', where);
    if (o.variantType !== undefined && o.variantType !== null) {
      if (typeof o.variantType !== 'string' || !VALID_VARIANT_TYPES.has(o.variantType)) {
        throw new TransferFormatError(
          `${where}的「variantType」取值「${String(o.variantType)}」不合法，文件可能已损坏。`,
        );
      }
    }
    optionalBool(o, 'isCanonical', where);
    optionalString(o, 'notes', where);
    optionalString(o, 'glassware', where);
    optionalString(o, 'iceType', where);
    optionalString(o, 'clarificationMethod', where);
    optionalString(o, 'sopId', where);
    optionalString(o, 'storageCondition', where);
    optionalFinite(o, 'customDilution', where);
    optionalFinite(o, 'glasswareMl', where);
    optionalFinite(o, 'batchLossRate', where);
    optionalFinite(o, 'servings', where);
    optionalFinite(o, 'yieldMl', where);
    optionalFinite(o, 'shelfLifeDays', where);
    optionalBool(o, 'isHomemadeComponent', where);
    if (o.visualOverride !== undefined && o.visualOverride !== null) {
      if (!isPlainObject(o.visualOverride)) {
        throw new TransferFormatError(`${where}的「visualOverride」格式不正确，文件可能已损坏。`);
      }
      const vo = o.visualOverride as Record<string, unknown>;
      const vw = `${where}的视觉配置`;
      optionalString(vo, 'glasswareShape', vw);
      optionalString(vo, 'liquidColorHex', vw);
      optionalString(vo, 'topColorHex', vw);
      optionalFinite(vo, 'opacity', vw);
      optionalFinite(vo, 'fillRatio', vw);
      optionalString(vo, 'iceVisual', vw);
      optionalBool(vo, 'foamLayer', vw);
      optionalString(vo, 'garnish', vw);
      if (vo.layers !== undefined && vo.layers !== null) {
        const layers = optionalArray(vo, 'layers', vw);
        for (let li = 0; li < layers.length; li += 1) {
          const item = layers[li];
          if (!isPlainObject(item)) {
            throw new TransferFormatError(`${vw}的第 ${li + 1} 层液面格式不正确，文件可能已损坏。`);
          }
          requireString(item, 'colorHex', `${vw}液层`);
          requireFinite(item, 'ratio', `${vw}液层`);
          optionalFinite(item, 'opacity', `${vw}液层`);
        }
      }
    }

    const structuredSteps =
      o.structuredSteps === undefined || o.structuredSteps === null
        ? undefined
        : optionalArray(o, 'structuredSteps', where).map((st, si) => {
            const sw = `${where}的第 ${si + 1} 个结构化步骤`;
            if (!isPlainObject(st)) {
              throw new TransferFormatError(`${sw}不是有效的数据，文件可能已损坏。`);
            }
            const so = st as Record<string, unknown>;
            const stepOrder = requireFinite(so, 'stepOrder', sw);
            const title = requireString(so, 'title', sw);
            optionalString(so, 'techniqueType', sw);
            optionalString(so, 'filtrationSpec', sw);
            optionalString(so, 'notes', sw);
            if (so.criticalParams !== undefined && so.criticalParams !== null) {
              if (!isPlainObject(so.criticalParams)) {
                throw new TransferFormatError(`${sw}的关键参数格式不正确，文件可能已损坏。`);
              }
              const cp = so.criticalParams as Record<string, unknown>;
              optionalFinite(cp, 'temperatureCelsius', `${sw}参数`);
              optionalFinite(cp, 'durationSeconds', `${sw}参数`);
              optionalFinite(cp, 'pressureBar', `${sw}参数`);
              optionalFinite(cp, 'rpm', `${sw}参数`);
            }
            return { ...sanitizeSopStep(so), stepOrder, title };
          });

    return {
      ...sanitizeRecipe(o),
      id,
      name,
      lines,
      ...(prepComponents === undefined ? {} : { prepComponents }),
      ...(steps.length > 0 ? { steps: steps as string[] } : {}),
      ...(structuredSteps === undefined ? {} : { structuredSteps }),
      ...(tags.length > 0 ? { aromaTags: tags as string[] } : {}),
    };
  });

  assertUniqueIds(out, '配方');
  return out;
}

function validateCategories(input: unknown): RecipeCategory[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new TransferFormatError('文件里的分类清单格式不对，应该是一个列表。');
  }

  const out: RecipeCategory[] = input.map((raw, idx) => {
    const where = `第 ${idx + 1} 个分类`;
    if (!isPlainObject(raw)) {
      throw new TransferFormatError(`${where}不是有效的数据，文件可能已损坏。`);
    }
    const o = raw as Record<string, unknown>;
    const id = requireString(o, 'id', where);
    const name = requireString(o, 'name', where);
    optionalFinite(o, 'order', where);
    optionalString(o, 'color', where);

    const kind = o.kind;
    if (kind !== undefined && kind !== 'drink' && kind !== 'component') {
      throw new TransferFormatError(`${where}的类型「${String(kind)}」不认识，文件可能已损坏。`);
    }

    return { ...sanitizeRecipeCategory(o), id, name };
  });

  assertUniqueIds(out, '分类');
  return out;
}

function validateAromaTags(input: unknown): AromaTagDefinition[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new TransferFormatError('文件里的风味标签清单格式不对，应该是一个列表。');
  }

  const out: AromaTagDefinition[] = input.map((raw, idx) => {
    const where = `第 ${idx + 1} 个风味标签`;
    if (!isPlainObject(raw)) {
      throw new TransferFormatError(`${where}不是有效的数据，文件可能已损坏。`);
    }
    const o = raw as Record<string, unknown>;
    const id = requireString(o, 'id', where);
    optionalString(o, 'en', where);
    optionalString(o, 'zh', where);
    optionalString(o, 'family', where);
    optionalString(o, 'noteZh', where);
    optionalString(o, 'noteEn', where);
    optionalBool(o, 'isCustom', where);
    optionalBool(o, 'deprecated', where);
    optionalString(o, 'replacedBy', where);
    optionalString(o, 'dataSourceNote', where);
    return { ...sanitizeAromaTag(o), id };
  });

  assertUniqueIds(out, '风味标签');
  return out;
}

/**
 * 把任意 JSON 收成 `TransferPayload`。
 *
 * 用户可能选中任何文件 —— 相册、微信下载的 .txt、别的 app 的备份。
 * 所以这里的每个失败都要给出**人话**，不能抛 `undefined is not an object`。
 */
export function parseTransfer(json: string): TransferPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new TransferFormatError('这个文件不是有效的数据文件，可能选错了。');
  }

  if (!isPlainObject(raw)) {
    throw new TransferFormatError('文件内容格式不对，不是配方库导出的文件。');
  }

  if (raw.format !== TRANSFER_FORMAT) {
    throw new TransferFormatError(
      '这不是 LiquidEngine 导出的文件。请让对方在「配方库」页点「分享我的库」重新导出一份。',
    );
  }

  const version = typeof raw.version === 'number' ? raw.version : 0;
  if (version > TRANSFER_VERSION) {
    throw new TransferFormatError(
      `这份文件来自更新的版本（格式 v${version}，本机只认到 v${TRANSFER_VERSION}）。请先升级 App。`,
    );
  }
  if (version < 1) {
    throw new TransferFormatError('文件缺少版本号，无法确认格式，已拒绝导入。');
  }

  // —————— 严格校验 ——————
  //
  // 以前这里是 `.filter(只查 id/name)`，坏条目被**静默丢弃**。
  // 问题有三：
  //   ① 用户少导了东西却不会知道（丢数据不报错）
  //   ② 只查 id/name 挡不住畸形结构 —— `lines: {}` 能一路穿到 .map 才崩
  //   ③ 同批里重复 id 不同内容，会被静默改 id，引用含义不明
  //
  // 现在改成**整批拒绝**：任何一条不合规，就明确告诉用户文件有问题，
  // 而不是悄悄少导几条。宁可让用户重新导出，也不让他以为导全了。
  const ingredients = validateIngredients(raw.ingredients);
  const recipes = validateRecipes(raw.recipes);
  const recipeCategories = validateCategories(raw.recipeCategories);
  const aromaTags = validateAromaTags(raw.aromaTags);

  if (ingredients.length === 0 && recipes.length === 0) {
    throw new TransferFormatError('文件里没有配方也没有原料，可能是空导出。');
  }

  return sanitizeTransferEnvelope({
    format: TRANSFER_FORMAT,
    version,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    exportedBy: typeof raw.exportedBy === 'string' ? raw.exportedBy : undefined,
    ingredients,
    recipes,
    recipeCategories,
    aromaTags,
  });
}

// ———————————————————————————————— 指纹 ————————————————————————————————
//
// ⚠️ 指纹决定「两条记录算不算同一个东西」，直接关系到用户数据会不会丢。
//
// 之前这里只有 name/abv/brix/ta 几个字段，漏了 density、aromaTags、isHomemade 等。
// 后果：两条原料只有 density 从 1.2 变 1.4，被判为「相同」→ 跳过 → **真实差异被丢弃**。
// 配方同理，steps / customDilution / yieldMl 改了也判相同。
//
// 现在的原则：**列全部业务字段**，只排除两类：
//   ① id —— 内部编号，不承载业务含义
//   ② isCustom —— 导入标记，不是用户数据
// 其余字段一个不漏。字段顺序固定，不受对象属性顺序影响。

/**
 * 把值转成**稳定**的可比较字符串。
 *
 * ⚠️ 不能简单用 String()：`provenance` 这类字段是对象，
 * `String({a:1})` 得到 `[object Object]` —— 所有对象都被压成同一个串，
 * 于是「来源不同」的两条原料会被判为相同，真实差异被静默丢弃。
 *
 * 对象的键要**排序后**序列化，否则 `{a,b}` 和 `{b,a}` 会得到不同结果，
 * 而它们内容其实一样，会造成「同一份数据每次比较结果不同」。
 */
function v(x: unknown): string {
  if (x === undefined || x === null) return '\u0000';
  if (Array.isArray(x)) return `[${x.map(v).join('\u001f')}]`;
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    return `{${keys.map((k) => `${k}:${v(o[k])}`).join('\u001f')}}`;
  }
  return String(x);
}

/**
 * 原料的完整内容指纹。
 *
 * 包含：名称、英文名、分类、度数、糖度、酸度、密度、风味标签、是否自制、
 *      苦度、供应商、包装、保质期、备注、来源、条码、产地、SOP 引用。
 * 排除：id（内部编号）、isCustom（导入标记）。
 */
export function ingredientFingerprint(i: Ingredient): string {
  return [
    v(i.name),
    v(i.nameEn),
    v(i.category),
    v(i.subCategory),
    v(i.abv),
    v(i.brix),
    v(i.ta),
    v(i.density),
    v([...(i.aromaTags ?? [])].sort()), // 排序：标签顺序不影响内容
    v(i.isHomemade),
    v(i.recipeId),
    v(i.bitterness),
    v(i.vendor),
    v(i.packSizeMl),
    v(i.shelfLifeDays),
    v(i.storageCondition),
    v(i.notes),
    v(i.provenance),
    v(i.barcode),
    v(i.origin),
    v(i.ph),
    v(i.isUnclarifiedDairy),
    v(i.colorHex),
    [...(i.allergens ?? [])].sort().map(v).join(','),
  ].join('|');
}

/**
 * 配方的完整内容指纹。
 *
 * 包含：名称、技法、稀释率、投料明细、杯量、份数、风味标签、是否自制成分、
 *      备注、分类、成分表、工序、成品量、保质期。
 * 排除：id（内部编号）。
 */
export function recipeFingerprint(r: Recipe): string {
  const lines = (r.lines ?? [])
    .map((l) => `${v(l.ingredientId)}:${v(l.volumeMl)}:${v(l.note)}:${v(l.optional)}`)
    .join(',');
  const prep = (r.prepComponents ?? [])
    .map((c) => `${v(c.ingredientId)}:${v(c.massG)}:${v(c.volumeMl)}:${v(c.note)}`)
    .join(',');
  const steps = (r.steps ?? []).map(v).join('>');
  const sSteps = (r.structuredSteps ?? [])
    .map(
      (s) =>
        `${v(s.stepOrder)}:${v(s.title)}:${v(s.techniqueType)}:${v(s.filtrationSpec)}:${v(s.notes)}:${v(s.criticalParams)}`,
    )
    .join('>');
  const tags = [...(r.aromaTags ?? [])].sort().map(v).join(',');

  return [
    v(r.name),
    v(r.familyId),
    v(r.parentRecipeId),
    v(r.versionLabel),
    v(r.variantType),
    v(r.isCanonical),
    v(r.technique),
    v(r.customDilution),
    lines,
    v(r.glassware),
    v(r.glasswareMl),
    v(r.iceType),
    v(r.batchLossRate),
    v(r.clarificationMethod),
    v(r.sopId),
    v(r.servings),
    tags,
    v(r.isHomemadeComponent),
    v(r.notes),
    v(r.categoryId),
    prep,
    steps,
    sSteps,
    v(r.yieldMl),
    v(r.shelfLifeDays),
    v(r.storageCondition),
    v(r.visualOverride),
  ].join('|');
}

export function categoryFingerprint(c: RecipeCategory): string {
  return [v(c.name), v(c.kind), v(c.order), v(c.color)].join('|');
}

/**
 * 原料的**内容**指纹 —— 判断「这是不是同一个东西」，不含任何引用。
 *
 * 与 `ingredientFingerprint` 的区别只有一个：**排除 recipeId**。
 *
 * 为什么需要两个：
 *   - `ingredientFingerprint`（含 recipeId）：判断「同 id 的两条内容是否一致」，
 *     此时引用是被比较对象的一部分。
 *   - `ingredientContentKey`（不含 recipeId）：判断「这条内容是否已经导入过」，
 *     此时引用是会被重映射的，不能参与比较 —— 否则循环引用永远比不平。
 *
 * 另外剥掉「（导入 N）」名字后缀：那是上次导入留的标记，不是用户数据。
 */
function ingredientContentKey(i: Ingredient): string {
  const { recipeId: _drop, ...rest } = i;
  return ingredientFingerprint({ ...(rest as Ingredient), name: contentName(i.name) });
}

// ———————————————————————————————— 导入 ————————————————————————————————

function bumpSuffix(name: string, n: number): string {
  return n <= 1 ? name : `${name}（导入 ${n}）`;
}

/**
 * 去掉「（导入 N）」后缀，还原成原始名字。
 *
 * 用途：判断「这份内容是不是上次导入留下的」。
 *
 * 为什么必须有这一步：同一份文件连导两次时，第一遍把导入的条目改名成
 * 「金酒（导入 2）」，第二遍拿原文「金酒」去比，名字不等 → 认为内容不同
 * → 再造一条。实测结果就是 1 → 2 → 3 → 4，每导一次多一条，永不收敛。
 *
 * 比对时必须把后缀剥掉，才是在比「内容」而不是比「上次给它改的名字」。
 */
export function stripImportSuffix(name: string): string {
  return name.replace(/（导入 \d+）$/, '');
}

/** 用于「是否已存在同一份内容」的比对：忽略导入后缀 */
function contentName(name: string): string {
  return stripImportSuffix(name).trim();
}

/**
 * 配方内容指纹 —— **按原料名字归一化**，不看 id。
 *
 * 为什么不能直接用 `recipeFingerprint`：
 * 那个函数把 `lines[].ingredientId` 也算进去。而同一份文件连导三次时，
 * 每轮原料都会被重新分配新 id，于是配方的指纹每轮都不一样，
 * 「是否已导入过」的判定永远为假 → 每导一次多一条配方（实测 2→3→4）。
 *
 * 判断「这是不是同一杯酒」应该看**它用了哪些原料、各多少毫升**，
 * 而不是那些原料在数据库里的内部编号。
 */
function recipeContentKey(
  r: Recipe,
  ingredientNameById: ReadonlyMap<string, string>,
): string {
  const lines = (r.lines ?? [])
    .map((l) => {
      const name = contentName(ingredientNameById.get(l.ingredientId) ?? l.ingredientId);
      return `${name}:${l.volumeMl}${l.optional === true ? '?' : ''}`;
    })
    .sort()
    .join(',');
  const prep = (r.prepComponents ?? [])
    .map((c) => {
      const name = contentName(ingredientNameById.get(c.ingredientId) ?? c.ingredientId);
      return `${name}:${c.massG ?? 0}:${c.volumeMl ?? 0}`;
    })
    .sort()
    .join(',');
  return [
    contentName(r.name),
    r.versionLabel ?? '',
    r.variantType ?? '',
    r.technique,
    lines,
    prep,
  ].join('|');
}

/**
 * 合并导入数据到现有数据。
 *
 * 关键保证：
 *   - **永不静默覆盖**。默认 `keep_both`：撞 id 就换新 id 两条都留。
 *   - **引用一定要重建**。原料的 recipeId、配方的 lines / prepComponents / categoryId
 *     全部按映射表重写，绝不留下指向旧 id 的引用。
 *   - **坏数据要报出来**。对方库里有、但没一起导过来的引用，进 `danglingRefs`。
 */
export function mergeImport(
  current: {
    ingredients: readonly Ingredient[];
    recipes: readonly Recipe[];
    recipeCategories: readonly RecipeCategory[];
    aromaTags: readonly AromaTagDefinition[];
  },
  incoming: TransferPayload,
  options: ImportOptions = {},
): ImportResult {
  const policy = options.policy ?? 'keep_both';
  const now = Date.now();

  const summary: ImportSummary = {
    ingredients: { added: 0, updated: 0, skipped: 0, renamed: 0 },
    recipes: { added: 0, updated: 0, skipped: 0, renamed: 0 },
    recipeCategories: { added: 0, updated: 0, skipped: 0, renamed: 0 },
    aromaTags: { added: 0, skipped: 0 },
    idRemaps: [],
    danglingRefs: [],
    deprecatedRedirects: [],
    warnings: [],
  };

  // 已占用的 id —— 新建的 id 必须避开全部
  const usedIngredientIds = new Set(current.ingredients.map((i) => i.id));
  const usedRecipeIds = new Set(current.recipes.map((r) => r.id));
  const usedCategoryIds = new Set(current.recipeCategories.map((c) => c.id));

  let seq = 0;
  const freshId = (prefix: string, taken: Set<string>): string => {
    let id: string;
    do {
      seq += 1;
      id = `${prefix}-imp${now.toString(36)}-${seq.toString(36)}`;
    } while (taken.has(id));
    taken.add(id);
    return id;
  };

  // 入口防线：即使调用方绕过 parseTransfer 直接传内存对象给 mergeImport，
  // 也要先按白名单剥离所有未知/敏感键，避免污染应用状态。
  const incomingCategories = (incoming.recipeCategories ?? []).map((c) =>
    sanitizeRecipeCategory(c),
  );
  const incomingIngredients = (incoming.ingredients ?? []).map((i) => sanitizeIngredient(i));
  const incomingRecipes = (incoming.recipes ?? []).map((r) => sanitizeRecipe(r));
  const incomingAromaTags = (incoming.aromaTags ?? []).map((t) => sanitizeAromaTag(t));

  // —— 1. 分类（配方要引用它，必须最先定 id）——
  const categoryIdMap = new Map<string, string>();
  const nextCategories: RecipeCategory[] = [...current.recipeCategories];

  for (const inc of incomingCategories) {
    const existing = nextCategories.find((c) => c.id === inc.id);
    if (!existing) {
      nextCategories.push({ ...inc });
      categoryIdMap.set(inc.id, inc.id);
      usedCategoryIds.add(inc.id);
      summary.recipeCategories.added += 1;
      continue;
    }
    const same = categoryFingerprint(existing) === categoryFingerprint(inc);
    if (same) {
      categoryIdMap.set(inc.id, existing.id);
      summary.recipeCategories.skipped += 1;
      continue;
    }
    if (policy === 'overwrite') {
      const idx = nextCategories.findIndex((c) => c.id === inc.id);
      nextCategories[idx] = { ...inc };
      categoryIdMap.set(inc.id, inc.id);
      summary.recipeCategories.updated += 1;
      continue;
    }
    if (policy === 'skip') {
      categoryIdMap.set(inc.id, existing.id);
      summary.recipeCategories.skipped += 1;
      continue;
    }
    // keep_both：先看这份内容是不是**上次导入留下的**。
    // 同一份文件连导两次时，第一遍已经造了「（导入 2）」，第二遍不该再造一个。
    // 判据用内容指纹（不含 id、不含名字后缀），命中就复用已有的那条。
    const sameContentCat = nextCategories.find(
      (c) =>
        contentName(c.name) === contentName(inc.name) &&
        c.kind === inc.kind,
    );
    if (sameContentCat) {
      categoryIdMap.set(inc.id, sameContentCat.id);
      summary.recipeCategories.skipped += 1;
      continue;
    }
    const newId = freshId('cat', usedCategoryIds);
    nextCategories.push({ ...inc, id: newId, name: bumpSuffix(inc.name, 2) });
    categoryIdMap.set(inc.id, newId);
    summary.recipeCategories.renamed += 1;
    summary.idRemaps.push({ kind: 'category', from: inc.id, to: newId, name: inc.name });
  }

  // —— 2. 原料 ——
  const ingredientIdMap = new Map<string, string>();
  const nextIngredients: Ingredient[] = [...current.ingredients];

  for (const inc of incomingIngredients) {
    const existing = nextIngredients.find((i) => i.id === inc.id);
    if (!existing) {
      nextIngredients.push({ ...inc, isCustom: inc.isCustom ?? true });
      ingredientIdMap.set(inc.id, inc.id);
      usedIngredientIds.add(inc.id);
      summary.ingredients.added += 1;
      continue;
    }
    const same = ingredientFingerprint(existing) === ingredientFingerprint(inc);
    if (same) {
      ingredientIdMap.set(inc.id, existing.id);
      summary.ingredients.skipped += 1;
      continue;
    }
    if (policy === 'overwrite') {
      const idx = nextIngredients.findIndex((i) => i.id === inc.id);
      nextIngredients[idx] = { ...inc };
      ingredientIdMap.set(inc.id, inc.id);
      summary.ingredients.updated += 1;
      continue;
    }
    if (policy === 'skip') {
      ingredientIdMap.set(inc.id, existing.id);
      summary.ingredients.skipped += 1;
      continue;
    }
    // keep_both：同分类，先看是不是上次导入留下的同一份内容。
    //
    // ⚠️ 比较时**必须排除 recipeId**。原料和 SOP 是循环引用：
    //     ing-syrup.recipeId → sop-recipe
    //     sop-recipe.prepComponents[].ingredientId → ing-syrup
    // 第一次导入时，recipeId 被重映射成新 SOP 的 id；第二次导入时 incoming
    // 里还是原始 id，两者不相等 → 判不出「这是同一份内容」→ 再造一条。
    //
    // recipeId 是**引用**，不是内容。引用由后面的映射表统一回填，
    // 判断「是不是同一个东西」时不该看它。
    //
    // 名字后缀「（导入 N）」同理要剥掉 —— 那是上次导入留下的标记。
    const incFp = ingredientContentKey(inc);
    const sameContentIng = nextIngredients.find(
      (i) => i.id !== inc.id && ingredientContentKey(i) === incFp,
    );
    if (sameContentIng) {
      ingredientIdMap.set(inc.id, sameContentIng.id);
      summary.ingredients.skipped += 1;
      continue;
    }
    const newId = freshId('ing', usedIngredientIds);
    nextIngredients.push({ ...inc, id: newId, name: bumpSuffix(inc.name, 2), isCustom: true });
    ingredientIdMap.set(inc.id, newId);
    summary.ingredients.renamed += 1;
    summary.idRemaps.push({ kind: 'ingredient', from: inc.id, to: newId, name: inc.name });
  }

  // —— 3. 配方 ——
  // 注意：配方里的引用要用**映射后的新 id**，不能直接用 inc 里的原值。
  const recipeIdMap = new Map<string, string>();
  const nextRecipes: Recipe[] = [...current.recipes];

  // 构建用于废弃 ID 重定向与存在性检查的综合原料索引（合并后库优先，目录兜底）
  const resolutionLookup = new Map<string, Ingredient>();
  for (const catIng of options.catalogIngredients ?? []) {
    resolutionLookup.set(catIng.id, catIng);
  }
  for (const localOrMerged of nextIngredients) {
    resolutionLookup.set(localOrMerged.id, localOrMerged);
  }
  const missingFallbackMode = options.missingIngredientFallback ?? 'drop';
  const recordedRedirects = new Set<string>();
  const recordedPlaceholders = new Set<string>();

  const resolveOrFallbackIngredientId = (
    rawId: string,
    recipeName: string,
    refLabel: '投料' | '成分',
    whenMissing: 'drop' | 'keep',
    recordDiagnostics: boolean,
  ): string | null => {
    const mapped = ingredientIdMap.get(rawId) ?? rawId;
    if (!mapped) return null;

    const resolved = resolveIngredientRef(mapped, resolutionLookup);
    if (resolved) {
      if (resolved.wasRedirected && recordDiagnostics) {
        const key = `${recipeName}|${mapped}|${resolved.resolvedId}`;
        if (!recordedRedirects.has(key)) {
          recordedRedirects.add(key);
          summary.deprecatedRedirects.push({
            from: mapped,
            to: resolved.resolvedId,
            recipeName,
          });
          if (resolved.warning) {
            summary.warnings.push(`配方「${recipeName}」：${resolved.warning.message}`);
          }
        }
      } else if (resolved.warning && recordDiagnostics) {
        summary.warnings.push(`配方「${recipeName}」：${resolved.warning.message}`);
      }
      // 若重定向目标来自只读参考目录且尚未进入 nextIngredients，不污染私有列表（由全局库提供）；
      // 若已在 nextIngredients 中则直接指向合并后的 ID。
      return resolved.resolvedId;
    }

    if (recordDiagnostics) {
      summary.danglingRefs.push(`配方「${recipeName}」的${refLabel}引用了不存在的原料 ${rawId}`);
    }

    if (missingFallbackMode === 'placeholder') {
      if (recordDiagnostics && !nextIngredients.some((i) => i.id === mapped)) {
        const placeholder = createMissingIngredientPlaceholder(mapped);
        nextIngredients.push({ ...placeholder, isCustom: true });
        resolutionLookup.set(placeholder.id, placeholder);
        usedIngredientIds.add(placeholder.id);
        summary.ingredients.added += 1;
      }
      if (recordDiagnostics && !recordedPlaceholders.has(mapped)) {
        recordedPlaceholders.add(mapped);
        summary.warnings.push(
          `配方「${recipeName}」引用的原料「${rawId}」已缺失，已自动生成安全未知占位原料以避免计算异常，请及时替换修复。`,
        );
      }
      return mapped;
    }

    if (whenMissing === 'drop') return null;
    return mapped;
  };

  const remapRecipe = (
    r: Recipe,
    id: string,
    name: string,
    whenMissing: 'drop' | 'keep',
    recordDiagnostics = true,
  ): Recipe => {
    const lines = (r.lines ?? [])
      .map((l) => {
        const resolvedId = resolveOrFallbackIngredientId(
          l.ingredientId,
          name,
          '投料',
          whenMissing,
          recordDiagnostics,
        );
        if (!resolvedId) return null;
        return { ...l, ingredientId: resolvedId };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const prepComponents = r.prepComponents?.map((c) => {
      const resolvedId =
        resolveOrFallbackIngredientId(
          c.ingredientId,
          name,
          '成分',
          'keep',
          recordDiagnostics,
        ) ?? c.ingredientId;
      return { ...c, ingredientId: resolvedId };
    });

    const categoryId =
      r.categoryId === undefined
        ? undefined
        : (categoryIdMap.get(r.categoryId) ?? r.categoryId);
    if (recordDiagnostics && categoryId !== undefined && !nextCategories.some((c) => c.id === categoryId)) {
      summary.danglingRefs.push(`配方「${name}」引用了不存在的分类 ${r.categoryId}`);
    }

    const parentRecipeId =
      typeof r.parentRecipeId === 'string' && r.parentRecipeId.length > 0
        ? (recipeIdMap.get(r.parentRecipeId) ?? r.parentRecipeId)
        : r.parentRecipeId;

    const sopId =
      typeof r.sopId === 'string' && r.sopId.length > 0
        ? (recipeIdMap.get(r.sopId) ?? r.sopId)
        : r.sopId;

    return {
      ...r,
      id,
      name,
      lines,
      ...(prepComponents === undefined ? {} : { prepComponents }),
      ...(categoryId === undefined ? {} : { categoryId }),
      ...(parentRecipeId === undefined ? {} : { parentRecipeId }),
      ...(sopId === undefined ? {} : { sopId }),
    };
  };

  for (const inc of incomingRecipes) {
    const existing = nextRecipes.find((r) => r.id === inc.id);

    // ⚠️ 指纹必须基于**重映射之后**的候选，不能直接拿 `inc` 比。
    //
    // 曾经这里用 `recipeFingerprint(inc)`，而 `inc.lines[].ingredientId` 还是
    // 对方的原始 id。当对方那条原料同 id 但内容不同、已经被另存成新 id 时，
    // 两个指纹字面相同 → 判定「重复」→ 跳过导入。
    // 结果：新原料进了库，但没有任何配方引用它，成了孤儿。
    //
    // 所以先按映射生成候选，再比较。`whenMissing: 'keep'` 保留所有行，
    // 这样比较的才是「导入后真正会长成什么样」。
    const candidate = remapRecipe(inc, inc.id, inc.name, 'keep', false);
    const incomingFingerprint = recipeFingerprint(candidate);

    if (!existing) {
      const recipe = remapRecipe(inc, inc.id, inc.name, 'drop');
      nextRecipes.push(recipe);
      recipeIdMap.set(inc.id, inc.id);
      usedRecipeIds.add(inc.id);
      summary.recipes.added += 1;
      continue;
    }

    if (recipeFingerprint(existing) === incomingFingerprint) {
      recipeIdMap.set(inc.id, existing.id);
      summary.recipes.skipped += 1;
      continue;
    }
    if (policy === 'overwrite') {
      const idx = nextRecipes.findIndex((r) => r.id === inc.id);
      nextRecipes[idx] = remapRecipe(inc, inc.id, inc.name, 'keep');
      recipeIdMap.set(inc.id, inc.id);
      summary.recipes.updated += 1;
      continue;
    }
    if (policy === 'skip') {
      recipeIdMap.set(inc.id, existing.id);
      summary.recipes.skipped += 1;
      continue;
    }
    // keep_both：先看这杯酒是不是**上次导入留下的**。
    //
    // 这里刻意**不用** `recipeFingerprint(candidate)` 直接比：
    // 那个指纹含 `lines[].ingredientId`，而每轮导入原料都会拿到新 id，
    // 于是同一杯酒的指纹每轮都不同 → 判不出重复 → 每次多一条（2→3→4）。
    //
    // 改用按**原料名字**归一化的结构比较：判断「是不是同一杯酒」应该看
    // 它用了哪些原料、各多少毫升，而不是那些原料在库里的内部编号。
    const nameById = new Map(nextIngredients.map((i) => [i.id, i.name]));
    const incomingKey = recipeContentKey(candidate, nameById);
    const sameContentRecipe = nextRecipes.find(
      (r) => r.id !== inc.id && recipeContentKey(r, nameById) === incomingKey,
    );
    if (sameContentRecipe) {
      recipeIdMap.set(inc.id, sameContentRecipe.id);
      summary.recipes.skipped += 1;
      continue;
    }
    const newId = freshId('recipe', usedRecipeIds);
    const newName = bumpSuffix(inc.name, 2);
    nextRecipes.push(remapRecipe(inc, newId, newName, 'drop'));
    recipeIdMap.set(inc.id, newId);
    summary.recipes.renamed += 1;
    summary.idRemaps.push({ kind: 'recipe', from: inc.id, to: newId, name: inc.name });
  }

  // —— 3.5 配方谱系引用回填（parentRecipeId / familyId / sopId）——
  // 仅回填本轮新增/覆盖/另存的配方，绝不碰本地既有配方。
  const touchedRecipeIds = new Set<string>();
  const renamedRecipeFamilies = new Map<string, string>();
  const localFamilyIds = new Set(
    current.recipes.map((r) => r.familyId?.trim()).filter((x): x is string => Boolean(x)),
  );

  for (const [from, to] of recipeIdMap) {
    const existedBefore = current.recipes.some((r) => r.id === from);
    if (!existedBefore || from !== to) touchedRecipeIds.add(to);
    if (existedBefore && policy === 'overwrite' && summary.recipes.updated > 0) {
      touchedRecipeIds.add(to);
    }
  }

  for (const inc of incomingRecipes) {
    const mappedId = recipeIdMap.get(inc.id);
    if (!mappedId || mappedId === inc.id) continue;
    const rawFam = inc.familyId?.trim();
    if (!rawFam) continue;
    if (renamedRecipeFamilies.has(rawFam)) continue;
    // 若导入家族的 familyId 恰好等于被重命名的配方 id，或与本地已有家族冲突，则分配新家族 id 保持导入家族内聚
    if (rawFam === inc.id) {
      renamedRecipeFamilies.set(rawFam, mappedId);
    } else if (localFamilyIds.has(rawFam)) {
      renamedRecipeFamilies.set(rawFam, freshId('fam', usedRecipeIds));
    }
  }

  const finalRecipes = nextRecipes.map((rec) => {
    if (!touchedRecipeIds.has(rec.id)) return rec;

    let changed = false;
    let nextParent = rec.parentRecipeId;
    if (typeof rec.parentRecipeId === 'string' && rec.parentRecipeId.length > 0) {
      const mappedParent = recipeIdMap.get(rec.parentRecipeId) ?? rec.parentRecipeId;
      if (mappedParent !== rec.parentRecipeId) {
        nextParent = mappedParent;
        changed = true;
      }
    }

    let nextFamily = rec.familyId;
    if (typeof rec.familyId === 'string' && rec.familyId.length > 0) {
      const mappedFamily =
        renamedRecipeFamilies.get(rec.familyId) ??
        (recipeIdMap.get(rec.familyId) !== undefined && recipeIdMap.get(rec.familyId) !== rec.familyId
          ? recipeIdMap.get(rec.familyId)!
          : rec.familyId);
      if (mappedFamily !== rec.familyId) {
        nextFamily = mappedFamily;
        changed = true;
      }
    }

    let nextSop = rec.sopId;
    if (typeof rec.sopId === 'string' && rec.sopId.length > 0) {
      const mappedSop = recipeIdMap.get(rec.sopId) ?? rec.sopId;
      if (mappedSop !== rec.sopId) {
        nextSop = mappedSop;
        changed = true;
      }
    }

    if (!changed) return rec;
    return {
      ...rec,
      ...(nextFamily !== undefined ? { familyId: nextFamily } : {}),
      ...(nextParent !== undefined ? { parentRecipeId: nextParent } : {}),
      ...(nextSop !== undefined ? { sopId: nextSop } : {}),
    };
  });

  // —— 4. 原料的 recipeId 回填 ——
  // 必须放在配方都进来之后：自制原料指向的 SOP 可能就在这一包里。
  //
  // ⚠️ **只回填本轮新增/覆盖的原料，绝不碰本地既有的原料。**
  //
  // 曾经这里对 `nextIngredients` 全数组做映射，结果是：本地有一条自制原料
  // 指向本地 SOP「recipe-sop」，而导入包里恰好有个同 id 的 SOP 撞车被另存为
  // 「recipe-imp…」，于是本地那条原料的 recipeId 被改到了**别人的** SOP 上。
  // 用户的糖浆配方无故变成了对方的做法 —— 而且没有任何提示。
  //
  // 判据：看这条原料的 id 是否在本轮 `ingredientIdMap` 的**值**里出现，
  // 且它的 id 不是映射前的原值（即确实是本轮新造或本轮覆盖的）。
  const touchedIngredientIds = new Set<string>();
  for (const [from, to] of ingredientIdMap) {
    // 新增（from===to 且原本不存在）或另存（from!==to）都算本轮碰过的
    const existedBefore = current.ingredients.some((i) => i.id === from);
    if (!existedBefore || from !== to) touchedIngredientIds.add(to);
    // overwrite 策略下 from===to 且原本存在，也算本轮覆盖过
    if (existedBefore && policy === 'overwrite' && summary.ingredients.updated > 0) {
      touchedIngredientIds.add(to);
    }
  }

  const finalIngredients = nextIngredients.map((ing) => {
    if (ing.recipeId === undefined) return ing;
    // 本地既有原料：原样返回，一个字段都不动
    if (!touchedIngredientIds.has(ing.id)) return ing;

    const mapped = recipeIdMap.get(ing.recipeId) ?? ing.recipeId;
    if (!finalRecipes.some((r) => r.id === mapped)) {
      summary.danglingRefs.push(`自制原料「${ing.name}」的 SOP 引用失效（${ing.recipeId}）`);
    }
    return mapped === ing.recipeId ? ing : { ...ing, recipeId: mapped };
  });

  // —— 5. 风味标签 ——
  const nextTags: AromaTagDefinition[] = [...current.aromaTags];
  for (const tag of incomingAromaTags) {
    if (nextTags.some((t) => t.id === tag.id)) {
      summary.aromaTags.skipped += 1;
      continue;
    }
    nextTags.push({ ...tag, isCustom: true });
    summary.aromaTags.added += 1;
  }

  // —— 6. 去重 danglingRefs（同一条坏引用可能被扫到多次）——
  summary.danglingRefs = [...new Set(summary.danglingRefs)];

  return {
    ingredients: finalIngredients,
    recipes: finalRecipes,
    recipeCategories: nextCategories,
    aromaTags: nextTags,
    summary,
  };
}

// ———————————————————————————————— 导出 ————————————————————————————————

/**
 * 打包成可以发给别人的文件内容。
 *
 * 只导这三样 + 自定义标签。**不导**历史记录、酒架、种子标记 —— 那些是本机状态，
 * 带过去只会让对方的数据变脏。
 */
export function buildExportPayload(
  data: {
    ingredients: readonly Ingredient[];
    recipes: readonly Recipe[];
    recipeCategories: readonly RecipeCategory[];
    aromaTags: readonly AromaTagDefinition[];
  },
  options: { exportedBy?: string; now?: Date } = {},
): TransferPayload {
  const now = options.now instanceof Date ? options.now : new Date();
  const exportedBy = typeof options.exportedBy === 'string' ? options.exportedBy : undefined;
  return sanitizeTransferEnvelope({
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: now.toISOString(),
    ...(exportedBy === undefined ? {} : { exportedBy }),
    ingredients: data.ingredients.map((i) => sanitizeIngredient(i)),
    recipes: data.recipes.map((r) => sanitizeRecipe(r)),
    recipeCategories: data.recipeCategories.map((c) => sanitizeRecipeCategory(c)),
    // 内置标签不导：对方本来就有，导过去只会重复
    aromaTags: data.aromaTags
      .filter((t) => t.isCustom === true)
      .map((t) => sanitizeAromaTag(t)),
  });
}

/** 给用户看的文件名：`液剂引擎-配方库-20261103-2355.json` / `liquid-engine-library-...json` */
export function exportFileName(now: Date = new Date(), locale: 'zh' | 'en' = 'zh'): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}`;
  return locale === 'en' ? `liquid-engine-library-${stamp}.json` : `液剂引擎-配方库-${stamp}.json`;
}

/** 导入后给用户的一句话总结 */
export function summarizeImport(s: ImportSummary, locale: 'zh' | 'en' = 'zh'): string {
  const ings = s.ingredients;
  const recs = s.recipes;

  // 注意：`renamed` 的条目**也真的进库了**，只是换了新 id。
  // 所以它必须计入「导入了多少」，否则会输出「没有可导入的内容」——
  // 而实际上明明导进了一条，用户会以为失败。
  const addedRecipes = recs.added + recs.renamed;
  const addedIngredients = ings.added + ings.renamed;
  const addedCategories = s.recipeCategories.added + s.recipeCategories.renamed;

  const renamed = recs.renamed + ings.renamed;
  const skipped = recs.skipped + ings.skipped;
  const updated = recs.updated + ings.updated;

  if (locale === 'en') {
    const bits: string[] = [];
    if (addedRecipes) bits.push(`${addedRecipes} ${addedRecipes === 1 ? 'recipe' : 'recipes'}`);
    if (addedIngredients) {
      bits.push(`${addedIngredients} ${addedIngredients === 1 ? 'ingredient' : 'ingredients'}`);
    }
    if (addedCategories) {
      bits.push(`${addedCategories} ${addedCategories === 1 ? 'category' : 'categories'}`);
    }

    if (bits.length === 0) {
      if (updated > 0) return `Updated ${updated} existing ${updated === 1 ? 'item' : 'items'}.`;
      if (skipped > 0) return 'Nothing new — all recipes and ingredients already exist in your library.';
      return 'Nothing to import.';
    }

    let msg = `Imported ${bits.join(', ')}.`;
    if (updated > 0) msg += ` Updated ${updated}.`;
    if (skipped > 0) msg += ` Skipped ${skipped} duplicate(s).`;
    if (renamed > 0) msg += ` Saved ${renamed} conflicting item(s) as new copies (originals untouched).`;
    if (s.danglingRefs.length > 0) {
      msg += ` ${s.danglingRefs.length} referenced ingredient(s) were not included and marked as missing.`;
    }
    return msg;
  }

  const bits: string[] = [];
  if (addedRecipes) bits.push(`${addedRecipes} 个配方`);
  if (addedIngredients) bits.push(`${addedIngredients} 种原料`);
  if (addedCategories) bits.push(`${addedCategories} 个分类`);

  if (bits.length === 0) {
    if (updated > 0) return `已更新 ${updated} 条已有内容。`;
    if (skipped > 0) return '没有新内容 —— 这些配方和原料你都已经有了。';
    return '没有可导入的内容。';
  }

  let msg = `已导入 ${bits.join('、')}。`;
  if (updated > 0) msg += `更新了 ${updated} 条。`;
  if (skipped > 0) msg += `跳过 ${skipped} 条重复的。`;
  if (renamed > 0) msg += `有 ${renamed} 条和本机重名/冲突，已另存为新条目（原件没动）。`;
  if (s.danglingRefs.length > 0) {
    msg += `另有 ${s.danglingRefs.length} 处引用的原料对方没一起发来，已标注为缺失。`;
  }
  return msg;
}
