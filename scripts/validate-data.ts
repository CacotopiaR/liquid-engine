/**
 * 公开种子数据格式、Schema 与外键完整性校验脚本（`pnpm validate:data`）。
 *
 * 校验内容：
 *   1. UTF-8 无 BOM + 合法 JSON + 标准化 2 空格缩进 + 末尾换行（确保 Git Diff 干净）
 *   2. 严格对齐 `data/schema/*.schema.json` 与 `@liquid/types` 契约
 *   3. 严禁出现已废除的成本/价格字段（cost/price 等）
 *   4. 所有 `aromaTags` 均属于内置 78 标签体系
 *   5. 全局 ID / slug 唯一性，以及配方/SOP/自制原料之间的外键引用完整性
 *   6. 若传入 `--format`，自动将所有 `data/seeds/**\/*.json` 格式化为标准 2 空格 UTF-8 无 BOM
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  INGREDIENT_CATEGORIES,
  isSubCategoryOf,
  MODERN_TECHNIQUE_TYPES,
  RECIPE_VARIANT_TYPES,
  TECHNIQUES,
  type IngredientCategory,
  type ModernTechniqueType,
  type RecipeVariantType,
  type Technique,
} from '../packages/types/src/index';
import { BUILTIN_AROMA_TAGS } from '../packages/core/src/data/aromaTags';
import { BRAND_ID_PREFIX, BRAND_INGREDIENTS } from '../packages/core/src/data/brands';
import {
  validateDeprecationGraph,
  type DeprecationRecord,
} from '../packages/core/src/data/seedContract';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SEEDS_DIR = join(ROOT, 'data', 'seeds');
const SCHEMA_DIR = join(ROOT, 'data', 'schema');
const BRANDS_DIR = join(SEEDS_DIR, 'brands');

const AUTO_FORMAT = process.argv.includes('--format');

const VALID_CATEGORIES = new Set<string>(INGREDIENT_CATEGORIES);
const VALID_TECHNIQUES = new Set<string>(TECHNIQUES);
const VALID_MODERN_TECHNIQUES = new Set<string>(MODERN_TECHNIQUE_TYPES);
const VALID_VARIANT_TYPES = new Set<string>(RECIPE_VARIANT_TYPES);
const VALID_AROMA_TAGS = new Set<string>(BUILTIN_AROMA_TAGS.map((t) => t.id));
const VALID_PROVENANCE_SOURCES = new Set([
  'builtin',
  'curated',
  'open_food_facts',
  'wikipedia',
  'user',
]);
const VALID_TAG_ORIGINS = new Set(['manual', 'lexicon', 'llm']);
const FORBIDDEN_KEYS = new Set([
  'cost',
  'costPerMl',
  'price',
  'pricePerMl',
  'estimated_cost_per_ml',
  'totalCost',
]);
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

const errors: string[] = [];
const warnings: string[] = [];

function fail(ctx: string, msg: string): void {
  errors.push(`${ctx}: ${msg}`);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function checkForbiddenKeys(ctx: string, obj: Record<string, unknown>): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      fail(ctx, `contains forbidden cost/price field "${key}"`);
    }
  }
}

function checkAllowedKeys(ctx: string, obj: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      fail(ctx, `unexpected property "${key}" (not allowed by schema)`);
    }
  }
}

function readAndCheckJsonFile(fullPath: string): unknown {
  const rel = relative(ROOT, fullPath).replace(/\\/g, '/');
  const buf = readFileSync(fullPath);

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    if (!AUTO_FORMAT) {
      fail(rel, 'file has UTF-8 BOM; must be UTF-8 without BOM');
    }
  }

  const rawText = buf.toString('utf8').replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    fail(rel, `invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }

  const canonical = JSON.stringify(parsed, null, 2) + '\n';
  const normalizedRaw = rawText.replace(/\r\n/g, '\n');

  if (normalizedRaw !== canonical) {
    if (AUTO_FORMAT) {
      writeFileSync(fullPath, canonical, 'utf8');
      console.log(`  formatted ${rel}`);
    } else {
      fail(rel, 'not canonically formatted (expected 2-space indent, UTF-8 no BOM, trailing LF). Run `pnpm validate:data -- --format`');
    }
  }

  return parsed;
}

function validateAromaTagArray(ctx: string, tags: unknown, required: boolean): void {
  if (tags === undefined) {
    if (required) fail(ctx, 'missing required "aromaTags" array');
    return;
  }
  if (!Array.isArray(tags)) {
    fail(ctx, '"aromaTags" must be an array');
    return;
  }
  const seen = new Set<string>();
  for (const tag of tags) {
    if (!isNonEmptyString(tag)) {
      fail(ctx, 'aromaTags contains non-string or empty item');
      continue;
    }
    if (!VALID_AROMA_TAGS.has(tag)) {
      fail(ctx, `unknown aromaTag "${tag}" (must be one of the 78 built-in tags)`);
    }
    if (seen.has(tag)) {
      fail(ctx, `duplicate aromaTag "${tag}"`);
    }
    seen.add(tag);
  }
}

const INGREDIENT_KEYS = new Set([
  'id',
  'name',
  'nameEn',
  'category',
  'subCategory',
  'abv',
  'brix',
  'ta',
  'density',
  'aromaTags',
  'isHomemade',
  'recipeId',
  'bitterness',
  'vendor',
  'packSizeMl',
  'shelfLifeDays',
  'storageCondition',
  'notes',
  'isCustom',
  'provenance',
  'barcode',
  'origin',
  'ph',
  'allergens',
  'isUnclarifiedDairy',
  'colorHex',
  'deprecated',
  'replacedBy',
  'dataSourceNote',
]);

function validateIngredientArray(
  fileRel: string,
  parsed: unknown,
  seenIds: Map<string, string>,
  ingredientRecipeRefs: Array<{ ctx: string; recipeId: string }>,
  deprecationRecords: DeprecationRecord[],
): number {
  if (!Array.isArray(parsed) || parsed.length === 0) {
    fail(fileRel, 'must be a non-empty JSON array');
    return 0;
  }

  for (let i = 0; i < parsed.length; i++) {
    const ctx = `${fileRel}[${i}]`;
    const row = parsed[i];
    if (!isRecord(row)) {
      fail(ctx, 'entry must be an object');
      continue;
    }
    checkForbiddenKeys(ctx, row);
    checkAllowedKeys(ctx, row, INGREDIENT_KEYS);

    if (!isNonEmptyString(row.id) || !KEBAB_RE.test(row.id)) {
      fail(ctx, `invalid kebab-case id "${String(row.id)}"`);
    } else {
      if (row.id.startsWith(BRAND_ID_PREFIX)) {
        fail(ctx, `seed ingredient id "${row.id}" must not use reserved prefix "${BRAND_ID_PREFIX}"`);
      }
      const prev = seenIds.get(row.id);
      if (prev) fail(ctx, `duplicate ingredient id "${row.id}" (already defined in ${prev})`);
      else seenIds.set(row.id, ctx);
    }

    if (!isNonEmptyString(row.name)) fail(ctx, 'missing non-empty "name"');
    if (row.nameEn !== undefined && !isNonEmptyString(row.nameEn)) {
      fail(ctx, '"nameEn" must be a non-empty string when provided');
    }

    if (!isNonEmptyString(row.category) || !VALID_CATEGORIES.has(row.category as IngredientCategory)) {
      fail(ctx, `invalid category "${String(row.category)}"`);
    } else if (row.subCategory !== undefined) {
      if (!isNonEmptyString(row.subCategory) || !isSubCategoryOf(row.subCategory, row.category as IngredientCategory)) {
        fail(ctx, `invalid subCategory "${String(row.subCategory)}" for category "${row.category}"`);
      }
    }
    if (row.storageCondition !== undefined && typeof row.storageCondition !== 'string') {
      fail(ctx, '"storageCondition" must be a string when provided');
    }

    if (!isFiniteNum(row.abv) || row.abv < 0 || row.abv > 100) fail(ctx, `abv out of range [0, 100]`);
    if (!isFiniteNum(row.brix) || row.brix < 0 || row.brix > 100) fail(ctx, `brix out of range [0, 100]`);
    if (!isFiniteNum(row.ta) || row.ta < 0 || row.ta > 100) fail(ctx, `ta out of range [0, 100]`);
    if (!isFiniteNum(row.density) || row.density <= 0 || row.density > 3) {
      fail(ctx, `density out of range (0, 3]`);
    }
    if (typeof row.isHomemade !== 'boolean') fail(ctx, '"isHomemade" must be boolean');

    validateAromaTagArray(ctx, row.aromaTags, true);

    if (row.ph !== undefined && (!isFiniteNum(row.ph) || row.ph <= 0 || row.ph >= 14)) {
      fail(ctx, 'ph out of range (0, 14)');
    }
    if (row.bitterness !== undefined && (!isFiniteNum(row.bitterness) || row.bitterness < 0 || row.bitterness > 100)) {
      fail(ctx, 'bitterness out of range [0, 100]');
    }
    if (row.packSizeMl !== undefined && (!isFiniteNum(row.packSizeMl) || row.packSizeMl <= 0)) {
      fail(ctx, 'packSizeMl must be > 0');
    }
    if (row.shelfLifeDays !== undefined && (!isFiniteNum(row.shelfLifeDays) || row.shelfLifeDays <= 0)) {
      fail(ctx, 'shelfLifeDays must be > 0');
    }
    if (row.isUnclarifiedDairy !== undefined && typeof row.isUnclarifiedDairy !== 'boolean') {
      fail(ctx, 'isUnclarifiedDairy must be boolean');
    }
    if (row.colorHex !== undefined && (!isNonEmptyString(row.colorHex) || !HEX_COLOR_RE.test(row.colorHex))) {
      fail(ctx, 'colorHex must be a #RRGGBB hex string');
    }
    if (row.deprecated !== undefined && typeof row.deprecated !== 'boolean') {
      fail(ctx, '"deprecated" must be boolean when provided');
    }
    if (row.replacedBy !== undefined && !isNonEmptyString(row.replacedBy)) {
      fail(ctx, '"replacedBy" must be a non-empty string when provided');
    }
    if (row.dataSourceNote !== undefined && !isNonEmptyString(row.dataSourceNote)) {
      fail(ctx, '"dataSourceNote" must be a non-empty string when provided');
    }
    if (isNonEmptyString(row.id) && (row.deprecated !== undefined || row.replacedBy !== undefined)) {
      deprecationRecords.push({
        id: row.id,
        ctx,
        ...(typeof row.deprecated === 'boolean' ? { deprecated: row.deprecated } : {}),
        ...(typeof row.replacedBy === 'string' ? { replacedBy: row.replacedBy } : {}),
      });
    }
    if (row.allergens !== undefined) {
      if (!Array.isArray(row.allergens) || row.allergens.some((a) => !isNonEmptyString(a))) {
        fail(ctx, 'allergens must be an array of non-empty strings');
      }
    }
    if (row.recipeId !== undefined) {
      if (!isNonEmptyString(row.recipeId)) {
        fail(ctx, 'recipeId must be a non-empty string');
      } else {
        ingredientRecipeRefs.push({ ctx, recipeId: row.recipeId });
      }
    }
    if (row.provenance !== undefined) {
      if (!isRecord(row.provenance) || !isNonEmptyString(row.provenance.source) || !VALID_PROVENANCE_SOURCES.has(row.provenance.source)) {
        fail(ctx, 'invalid provenance object');
      } else if (
        row.provenance.tagOrigin !== undefined &&
        (!isNonEmptyString(row.provenance.tagOrigin) || !VALID_TAG_ORIGINS.has(row.provenance.tagOrigin))
      ) {
        fail(ctx, 'invalid provenance.tagOrigin');
      }
    }
  }

  return parsed.length;
}

const BRAND_KEYS = new Set([
  'slug',
  'nameZh',
  'nameEn',
  'category',
  'subCategory',
  'abv',
  'brix',
  'ta',
  'origin',
  'tastingNotesZh',
  'tastingNotesEn',
  'aromaTags',
  'confidence',
  'sourceUrl',
  'notes',
  'deprecated',
  'replacedBy',
  'dataSourceNote',
]);

function validateBrandShards(
  seenSlugs: Map<string, string>,
  deprecationRecords: DeprecationRecord[],
): number {
  if (!existsSync(BRANDS_DIR)) {
    fail('data/seeds/brands', 'directory does not exist');
    return 0;
  }
  const files = readdirSync(BRANDS_DIR)
    .filter((f) => f.startsWith('brands-') && f.endsWith('.json'))
    .sort();

  if (files.length === 0) {
    fail('data/seeds/brands', 'no brands-*.json shards found');
    return 0;
  }

  let total = 0;
  for (const file of files) {
    const full = join(BRANDS_DIR, file);
    const rel = `data/seeds/brands/${file}`;
    const parsed = readAndCheckJsonFile(full);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      fail(rel, 'must be a non-empty JSON array');
      continue;
    }

    for (let i = 0; i < parsed.length; i++) {
      const ctx = `${rel}[${i}]`;
      const row = parsed[i];
      if (!isRecord(row)) {
        fail(ctx, 'entry must be an object');
        continue;
      }
      checkForbiddenKeys(ctx, row);
      checkAllowedKeys(ctx, row, BRAND_KEYS);

      if (!isNonEmptyString(row.slug) || !KEBAB_RE.test(row.slug)) {
        fail(ctx, `invalid kebab-case slug "${String(row.slug)}"`);
      } else {
        const prev = seenSlugs.get(row.slug);
        if (prev) fail(ctx, `duplicate brand slug "${row.slug}" (already in ${prev})`);
        else seenSlugs.set(row.slug, ctx);
      }

      if (!isNonEmptyString(row.nameZh)) fail(ctx, 'missing non-empty "nameZh"');
      if (!isNonEmptyString(row.nameEn)) fail(ctx, 'missing non-empty "nameEn"');
      if (!isNonEmptyString(row.category) || !VALID_CATEGORIES.has(row.category)) {
        fail(ctx, `invalid category "${String(row.category)}"`);
      } else if (row.subCategory !== undefined) {
        if (!isNonEmptyString(row.subCategory) || !isSubCategoryOf(row.subCategory, row.category as IngredientCategory)) {
          fail(ctx, `invalid subCategory "${String(row.subCategory)}" for category "${row.category}"`);
        }
      }
      if (!isFiniteNum(row.abv) || row.abv < 0 || row.abv > 100) fail(ctx, 'abv out of range [0, 100]');
      if (row.brix !== undefined && (!isFiniteNum(row.brix) || row.brix < 0 || row.brix > 100)) {
        fail(ctx, 'brix out of range [0, 100]');
      }
      if (row.ta !== undefined && (!isFiniteNum(row.ta) || row.ta < 0 || row.ta > 100)) {
        fail(ctx, 'ta out of range [0, 100]');
      }
      if (row.confidence !== undefined && (!isFiniteNum(row.confidence) || row.confidence < 0 || row.confidence > 1)) {
        fail(ctx, 'confidence out of range [0, 1]');
      }
      if (!isNonEmptyString(row.tastingNotesZh) && !isNonEmptyString(row.tastingNotesEn)) {
        fail(ctx, 'at least one of tastingNotesZh or tastingNotesEn is required');
      }
      if (row.deprecated !== undefined && typeof row.deprecated !== 'boolean') {
        fail(ctx, '"deprecated" must be boolean when provided');
      }
      if (row.replacedBy !== undefined && !isNonEmptyString(row.replacedBy)) {
        fail(ctx, '"replacedBy" must be a non-empty string when provided');
      }
      if (row.dataSourceNote !== undefined && !isNonEmptyString(row.dataSourceNote)) {
        fail(ctx, '"dataSourceNote" must be a non-empty string when provided');
      }
      if (isNonEmptyString(row.slug) && (row.deprecated !== undefined || row.replacedBy !== undefined)) {
        deprecationRecords.push({
          id: `${BRAND_ID_PREFIX}${row.slug}`,
          ctx,
          ...(typeof row.deprecated === 'boolean' ? { deprecated: row.deprecated } : {}),
          ...(typeof row.replacedBy === 'string' ? { replacedBy: row.replacedBy } : {}),
        });
      }

      validateAromaTagArray(ctx, row.aromaTags, false);
      total++;
    }
  }

  return total;
}

const CATEGORY_KEYS = new Set(['id', 'name', 'order', 'kind', 'color']);

function validateCategories(parsed: unknown, seenCategoryIds: Set<string>): number {
  const fileRel = 'data/seeds/categories.json';
  if (!Array.isArray(parsed) || parsed.length === 0) {
    fail(fileRel, 'must be a non-empty JSON array');
    return 0;
  }
  for (let i = 0; i < parsed.length; i++) {
    const ctx = `${fileRel}[${i}]`;
    const row = parsed[i];
    if (!isRecord(row)) {
      fail(ctx, 'entry must be an object');
      continue;
    }
    checkAllowedKeys(ctx, row, CATEGORY_KEYS);
    if (!isNonEmptyString(row.id) || !KEBAB_RE.test(row.id)) fail(ctx, `invalid id "${String(row.id)}"`);
    else if (seenCategoryIds.has(row.id)) fail(ctx, `duplicate category id "${row.id}"`);
    else seenCategoryIds.add(row.id);

    if (!isNonEmptyString(row.name)) fail(ctx, 'missing non-empty "name"');
    if (!isFiniteNum(row.order)) fail(ctx, '"order" must be a finite number');
    if (row.kind !== 'drink' && row.kind !== 'component') fail(ctx, '"kind" must be "drink" or "component"');
    if (row.color !== undefined && (!isNonEmptyString(row.color) || !HEX_COLOR_RE.test(row.color))) {
      fail(ctx, '"color" must be a #RRGGBB hex string');
    }
  }
  return parsed.length;
}

const RECIPE_KEYS = new Set([
  'id',
  'name',
  'familyId',
  'parentRecipeId',
  'versionLabel',
  'variantType',
  'isCanonical',
  'categoryId',
  'technique',
  'customDilution',
  'lines',
  'glassware',
  'glasswareMl',
  'iceType',
  'batchLossRate',
  'clarificationMethod',
  'sopId',
  'visualOverride',
  'servings',
  'aromaTags',
  'isHomemadeComponent',
  'notes',
]);

const SOP_KEYS = new Set([
  'id',
  'name',
  'familyId',
  'parentRecipeId',
  'versionLabel',
  'variantType',
  'isCanonical',
  'categoryId',
  'technique',
  'customDilution',
  'isHomemadeComponent',
  'lines',
  'prepComponents',
  'steps',
  'structuredSteps',
  'yieldMl',
  'shelfLifeDays',
  'storageCondition',
  'servings',
  'aromaTags',
  'notes',
]);

function validateRecipesOrSops(
  fileRel: string,
  parsed: unknown,
  isSop: boolean,
  seenRecipeIds: Map<string, string>,
  validCategoryIds: ReadonlySet<string>,
  validIngredientIds: ReadonlySet<string>,
  sopRefs: Array<{ ctx: string; sopId: string }>,
): number {
  if (!Array.isArray(parsed)) {
    fail(fileRel, 'must be a JSON array');
    return 0;
  }

  for (let i = 0; i < parsed.length; i++) {
    const ctx = `${fileRel}[${i}]`;
    const row = parsed[i];
    if (!isRecord(row)) {
      fail(ctx, 'entry must be an object');
      continue;
    }
    checkForbiddenKeys(ctx, row);
    checkAllowedKeys(ctx, row, isSop ? SOP_KEYS : RECIPE_KEYS);

    if (!isNonEmptyString(row.id) || !KEBAB_RE.test(row.id)) {
      fail(ctx, `invalid kebab-case id "${String(row.id)}"`);
    } else {
      const prev = seenRecipeIds.get(row.id);
      if (prev) fail(ctx, `duplicate recipe id "${row.id}" (already in ${prev})`);
      else seenRecipeIds.set(row.id, ctx);
    }

    if (!isNonEmptyString(row.name)) fail(ctx, 'missing non-empty "name"');
    if (row.familyId !== undefined && !isNonEmptyString(row.familyId)) {
      fail(ctx, '"familyId" must be a non-empty string when provided');
    }
    if (row.parentRecipeId !== undefined && row.parentRecipeId !== null && !isNonEmptyString(row.parentRecipeId)) {
      fail(ctx, '"parentRecipeId" must be a non-empty string or null when provided');
    }
    if (row.versionLabel !== undefined && !isNonEmptyString(row.versionLabel)) {
      fail(ctx, '"versionLabel" must be a non-empty string when provided');
    }
    if (
      row.variantType !== undefined &&
      (!isNonEmptyString(row.variantType) || !VALID_VARIANT_TYPES.has(row.variantType as RecipeVariantType))
    ) {
      fail(ctx, `invalid variantType "${String(row.variantType)}"`);
    }
    if (row.isCanonical !== undefined && typeof row.isCanonical !== 'boolean') {
      fail(ctx, '"isCanonical" must be boolean when provided');
    }
    if (!isNonEmptyString(row.technique) || !VALID_TECHNIQUES.has(row.technique as Technique)) {
      fail(ctx, `invalid technique "${String(row.technique)}"`);
    }
    if (row.customDilution !== undefined && (!isFiniteNum(row.customDilution) || row.customDilution < 0 || row.customDilution > 1)) {
      fail(ctx, 'customDilution out of range [0, 1]');
    }
    if (row.categoryId !== undefined) {
      if (!isNonEmptyString(row.categoryId) || !validCategoryIds.has(row.categoryId)) {
        fail(ctx, `unknown categoryId "${String(row.categoryId)}"`);
      }
    }
    if (row.servings !== undefined && (!isFiniteNum(row.servings) || row.servings <= 0)) {
      fail(ctx, 'servings must be > 0');
    }
    validateAromaTagArray(ctx, row.aromaTags, false);

    if (!Array.isArray(row.lines)) {
      fail(ctx, '"lines" must be an array');
    } else if (isSop) {
      if (row.lines.length !== 0) fail(ctx, 'SOP entries must keep "lines" empty (use prepComponents instead)');
    } else {
      if (row.lines.length === 0) fail(ctx, 'drink recipe must contain at least one ingredient line');
      for (let j = 0; j < row.lines.length; j++) {
        const line = row.lines[j];
        const lctx = `${ctx}.lines[${j}]`;
        if (!isRecord(line)) {
          fail(lctx, 'line must be an object');
          continue;
        }
        if (!isNonEmptyString(line.ingredientId) || !validIngredientIds.has(line.ingredientId)) {
          fail(lctx, `unknown ingredientId "${String(line.ingredientId)}"`);
        }
        if (!isFiniteNum(line.volumeMl) || line.volumeMl <= 0) {
          fail(lctx, 'volumeMl must be > 0');
        }
      }
    }

    if (isSop) {
      if (row.isHomemadeComponent !== true) fail(ctx, 'SOP entry must have isHomemadeComponent: true');
      if (!isFiniteNum(row.yieldMl) || row.yieldMl <= 0) fail(ctx, 'SOP entry requires yieldMl > 0');
      if (!Array.isArray(row.prepComponents) || row.prepComponents.length === 0) {
        fail(ctx, 'SOP entry requires non-empty prepComponents array');
      } else {
        for (let j = 0; j < row.prepComponents.length; j++) {
          const pc = row.prepComponents[j];
          const pctx = `${ctx}.prepComponents[${j}]`;
          if (!isRecord(pc)) {
            fail(pctx, 'prepComponent must be an object');
            continue;
          }
          if (!isNonEmptyString(pc.ingredientId) || !validIngredientIds.has(pc.ingredientId)) {
            fail(pctx, `unknown ingredientId "${String(pc.ingredientId)}"`);
          }
          if (pc.massG === undefined && pc.volumeMl === undefined) {
            fail(pctx, 'must specify massG and/or volumeMl');
          }
          if (pc.massG !== undefined && (!isFiniteNum(pc.massG) || pc.massG <= 0)) fail(pctx, 'massG must be > 0');
          if (pc.volumeMl !== undefined && (!isFiniteNum(pc.volumeMl) || pc.volumeMl <= 0)) {
            fail(pctx, 'volumeMl must be > 0');
          }
        }
      }
      if (row.structuredSteps !== undefined) {
        if (!Array.isArray(row.structuredSteps)) {
          fail(ctx, 'structuredSteps must be an array');
        } else {
          for (let j = 0; j < row.structuredSteps.length; j++) {
            const st = row.structuredSteps[j];
            const sctx = `${ctx}.structuredSteps[${j}]`;
            if (!isRecord(st)) {
              fail(sctx, 'step must be an object');
              continue;
            }
            if (!Number.isInteger(st.stepOrder) || (st.stepOrder as number) < 1) {
              fail(sctx, 'stepOrder must be an integer >= 1');
            }
            if (!isNonEmptyString(st.title)) fail(sctx, 'missing non-empty title');
            if (
              st.techniqueType !== undefined &&
              (!isNonEmptyString(st.techniqueType) ||
                !VALID_MODERN_TECHNIQUES.has(st.techniqueType as ModernTechniqueType))
            ) {
              fail(sctx, `invalid techniqueType "${String(st.techniqueType)}"`);
            }
          }
        }
      }
    } else {
      if (row.isHomemadeComponent === true) fail(ctx, 'drink recipe in recipes.json cannot set isHomemadeComponent: true');
      if (
        row.clarificationMethod !== undefined &&
        (!isNonEmptyString(row.clarificationMethod) ||
          !VALID_MODERN_TECHNIQUES.has(row.clarificationMethod as ModernTechniqueType))
      ) {
        fail(ctx, `invalid clarificationMethod "${String(row.clarificationMethod)}"`);
      }
      if (row.sopId !== undefined) {
        if (!isNonEmptyString(row.sopId)) fail(ctx, 'sopId must be non-empty string');
        else sopRefs.push({ ctx, sopId: row.sopId });
      }
    }
  }

  return parsed.length;
}

function main(): void {
  console.log('Validating Liquid Engine schemas and seed datasets...\n');

  // 1. Validate JSON Schema files themselves
  const schemaFiles = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith('.schema.json')).sort();
  if (schemaFiles.length === 0) fail('data/schema', 'no *.schema.json files found');
  for (const sf of schemaFiles) {
    readAndCheckJsonFile(join(SCHEMA_DIR, sf));
  }

  // 2. Validate ingredients (base + auxiliaries)
  const seenIngredientIds = new Map<string, string>();
  const ingredientRecipeRefs: Array<{ ctx: string; recipeId: string }> = [];
  const ingredientDeprecations: DeprecationRecord[] = [];

  const baseCount = validateIngredientArray(
    'data/seeds/base-ingredients.json',
    readAndCheckJsonFile(join(SEEDS_DIR, 'base-ingredients.json')),
    seenIngredientIds,
    ingredientRecipeRefs,
    ingredientDeprecations,
  );
  const auxCount = validateIngredientArray(
    'data/seeds/auxiliaries.json',
    readAndCheckJsonFile(join(SEEDS_DIR, 'auxiliaries.json')),
    seenIngredientIds,
    ingredientRecipeRefs,
    ingredientDeprecations,
  );

  // 3. Validate commercial brand shards
  const seenBrandSlugs = new Map<string, string>();
  const brandCount = validateBrandShards(seenBrandSlugs, ingredientDeprecations);

  const allIngredientIds = new Set<string>(seenIngredientIds.keys());
  for (const slug of seenBrandSlugs.keys()) {
    allIngredientIds.add(`${BRAND_ID_PREFIX}${slug}`);
  }

  for (const depErr of validateDeprecationGraph(ingredientDeprecations, allIngredientIds)) {
    errors.push(depErr);
  }

  // Validate built-in aroma tag deprecation graph
  const aromaTagDeprecations: DeprecationRecord[] = BUILTIN_AROMA_TAGS.filter(
    (t) => t.deprecated !== undefined || t.replacedBy !== undefined,
  ).map((t) => ({
    id: t.id,
    ctx: `packages/core/src/data/aromaTags.ts#${t.id}`,
    ...(t.deprecated !== undefined ? { deprecated: t.deprecated } : {}),
    ...(t.replacedBy !== undefined ? { replacedBy: t.replacedBy } : {}),
  }));
  for (const depErr of validateDeprecationGraph(aromaTagDeprecations, VALID_AROMA_TAGS)) {
    errors.push(depErr);
  }

  if (BRAND_INGREDIENTS.length !== seenBrandSlugs.size) {
    fail(
      'packages/core/src/data/brands.ts',
      `loaded ${BRAND_INGREDIENTS.length} brand entries, but data/seeds/brands/ has ${seenBrandSlugs.size} unique slugs`,
    );
  }

  // 4. Validate categories, recipes, and SOPs
  const seenCategoryIds = new Set<string>();
  const categoryCount = validateCategories(
    readAndCheckJsonFile(join(SEEDS_DIR, 'categories.json')),
    seenCategoryIds,
  );

  const seenRecipeIds = new Map<string, string>();
  const sopRefs: Array<{ ctx: string; sopId: string }> = [];

  const recipeCount = validateRecipesOrSops(
    'data/seeds/recipes.json',
    readAndCheckJsonFile(join(SEEDS_DIR, 'recipes.json')),
    false,
    seenRecipeIds,
    seenCategoryIds,
    allIngredientIds,
    sopRefs,
  );
  const sopCount = validateRecipesOrSops(
    'data/seeds/sops.json',
    readAndCheckJsonFile(join(SEEDS_DIR, 'sops.json')),
    true,
    seenRecipeIds,
    seenCategoryIds,
    allIngredientIds,
    sopRefs,
  );

  // 5. Cross-file referential integrity
  for (const ref of ingredientRecipeRefs) {
    if (!seenRecipeIds.has(ref.recipeId)) {
      fail(ref.ctx, `dangling recipeId "${ref.recipeId}" (not found in recipes.json or sops.json)`);
    }
  }
  for (const ref of sopRefs) {
    if (!seenRecipeIds.has(ref.sopId)) {
      fail(ref.ctx, `dangling sopId "${ref.sopId}" (not found in sops.json)`);
    }
  }

  // Coverage summary for aroma tags across brand library
  const usedTags = new Set<string>();
  for (const b of BRAND_INGREDIENTS) for (const t of b.aromaTags) usedTags.add(t);
  if (usedTags.size < BUILTIN_AROMA_TAGS.length) {
    warnings.push(`brand library covers ${usedTags.size}/${BUILTIN_AROMA_TAGS.length} aroma tags`);
  }

  console.log(`  Schemas:     ${schemaFiles.length} files`);
  console.log(`  Ingredients: ${baseCount} base + ${auxCount} auxiliaries + ${brandCount} brands = ${baseCount + auxCount + brandCount} total`);
  console.log(`  Categories:  ${categoryCount}`);
  console.log(`  Recipes:     ${recipeCount} drinks + ${sopCount} SOPs`);
  console.log(`  Aroma tags:  ${usedTags.size}/${BUILTIN_AROMA_TAGS.length} covered in brand library`);

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of warnings) console.log(`  - ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\n❌ Data validation FAILED (${errors.length} error${errors.length === 1 ? '' : 's'}):`);
    for (const e of errors.slice(0, 50)) console.error(`  - ${e}`);
    if (errors.length > 50) console.error(`  ... and ${errors.length - 50} more`);
    process.exit(1);
  }

  console.log('\n✅ Data validation PASSED.');
}

main();
