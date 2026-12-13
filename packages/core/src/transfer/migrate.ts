/**
 * `liquid-engine.transfer` 跨版本显式迁移管道（纯 TypeScript，零 Node/DOM/原生依赖）。
 *
 * 设计要点：
 *   1. 按版本号顺序执行纯函数迁移器链（`v1 -> v2 -> v3 -> ...`），支持通过 `options.migrators`
 *      无缝扩展至未来 `v4+`；
 *   2. 同时兼容 `version` 与 `schemaVersion` 别名字段；
 *   3. 保留非敏感未知字段容错并输出结构化 `warnings: string[]`，但最终所有实体仍强制经过
 *      T0-1a 的白名单清洗边界，确保任何敏感键（apiKey / token / secret / password 等）绝不透传。
 */

import {
  isLegacyComponentCategory,
  type TransferMigrationStatus,
  type TransferMigrationStepResult,
  type TransferMigrator,
} from '@liquid/types';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';
import {
  parseTransfer,
  TRANSFER_ENVELOPE_ALLOWED_KEYS,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  TransferFormatError,
  type TransferPayload,
} from './transfer';

export interface MigrateTransferOptions {
  /** 可选覆盖目标版本（默认 `TRANSFER_VERSION`） */
  targetVersion?: number;
  /** 可选自定义迁移器链（默认 `TRANSFER_MIGRATORS`，供测试或未来版本扩展） */
  migrators?: readonly TransferMigrator[];
}

export interface TransferMigrationResult {
  payload: TransferPayload;
  sourceVersion: number;
  targetVersion: number;
  status: TransferMigrationStatus;
  warnings: string[];
}

const SENSITIVE_KEY_RE = /(api[_-]?key|token|secret|password|passwd|authorization|credential)/i;
const ENVELOPE_KNOWN_KEYS = new Set<string>([
  ...(TRANSFER_ENVELOPE_ALLOWED_KEYS as readonly string[]),
  'schemaVersion',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * v1 -> v2：为旧版配方回填多版本谱系默认字段（familyId / parentRecipeId / isCanonical）。
 */
export const migrateV1ToV2: TransferMigrator = {
  fromVersion: 1,
  toVersion: 2,
  migrate(raw: Record<string, unknown>): TransferMigrationStepResult {
    const warnings: string[] = [];
    const next: Record<string, unknown> = { ...raw, version: 2 };

    if (Array.isArray(raw.recipes)) {
      let backfilled = 0;
      next.recipes = raw.recipes.map((item) => {
        if (!isPlainObject(item)) return item;
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        let touched = false;
        const upgraded: Record<string, unknown> = { ...item };

        if (upgraded.familyId === undefined && id.length > 0) {
          upgraded.familyId = id;
          touched = true;
        }
        if (upgraded.parentRecipeId === undefined) {
          upgraded.parentRecipeId = null;
          touched = true;
        }
        if (upgraded.isCanonical === undefined) {
          upgraded.isCanonical = true;
          touched = true;
        }
        if (touched) backfilled += 1;
        return upgraded;
      });
      if (backfilled > 0) {
        warnings.push(`v1 -> v2：已为 ${backfilled} 条旧版配方自动补全谱系默认字段（familyId / isCanonical）。`);
      }
    }

    return { raw: next, warnings };
  },
};

/**
 * v2 -> v3：将旧版 6 项扁平原料分类升级为两级专业分类（category + subCategory）。
 */
export const migrateV2ToV3: TransferMigrator = {
  fromVersion: 2,
  toVersion: 3,
  migrate(raw: Record<string, unknown>): TransferMigrationStepResult {
    const warnings: string[] = [];
    const next: Record<string, unknown> = { ...raw, version: 3 };

    if (Array.isArray(raw.ingredients)) {
      let upgradedCount = 0;
      next.ingredients = raw.ingredients.map((item) => {
        if (!isPlainObject(item)) return item;
        const rawCat = typeof item.category === 'string' ? item.category : undefined;
        const needsTaxonomyUpgrade =
          (rawCat !== undefined && isLegacyComponentCategory(rawCat)) ||
          item.subCategory === undefined;
        if (!needsTaxonomyUpgrade) return item;

        const taxonomy = resolveIngredientTaxonomy({
          id: typeof item.id === 'string' ? item.id : undefined,
          name: typeof item.name === 'string' ? item.name : undefined,
          nameEn: typeof item.nameEn === 'string' ? item.nameEn : undefined,
          category: rawCat,
          subCategory: typeof item.subCategory === 'string' ? item.subCategory : undefined,
          abv: typeof item.abv === 'number' ? item.abv : undefined,
          brix: typeof item.brix === 'number' ? item.brix : undefined,
          ta: typeof item.ta === 'number' ? item.ta : undefined,
          isHomemade: typeof item.isHomemade === 'boolean' ? item.isHomemade : undefined,
          isUnclarifiedDairy:
            typeof item.isUnclarifiedDairy === 'boolean' ? item.isUnclarifiedDairy : undefined,
          notes: typeof item.notes === 'string' ? item.notes : undefined,
        });

        upgradedCount += 1;
        return {
          ...item,
          category: taxonomy.category,
          subCategory: taxonomy.subCategory,
        };
      });

      if (upgradedCount > 0) {
        warnings.push(
          `v2 -> v3：已将 ${upgradedCount} 条原料自动升级为两级专业分类（category + subCategory）。`,
        );
      }
    }

    return { raw: next, warnings };
  },
};

/** 内置按顺序执行的迁移器链 */
export const TRANSFER_MIGRATORS: readonly TransferMigrator[] = Object.freeze([
  migrateV1ToV2,
  migrateV2ToV3,
]);

/**
 * 显式迁移任意原始 `liquid-engine.transfer` 备份包（支持 JSON 字符串或已解析对象）至目标版本。
 *
 * - 支持 `version` 与 `schemaVersion` 字段；
 * - 对未知非敏感字段宽容并输出 `warnings`，敏感凭据键仍强制剥离；
 * - 最终经过 `parseTransfer` 的严格字段校验与 T0-1a 白名单清洗，输出安全可用的 `TransferPayload`。
 */
export function migrateTransferBundle(
  raw: unknown,
  options: MigrateTransferOptions = {},
): TransferMigrationResult {
  const targetVersion = options.targetVersion ?? TRANSFER_VERSION;
  const migrators = options.migrators ?? TRANSFER_MIGRATORS;

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new TransferFormatError('这个文件不是有效的数据文件，可能选错了。');
    }
  }

  if (!isPlainObject(parsed)) {
    throw new TransferFormatError('文件内容格式不对，不是配方库导出的文件。');
  }

  if (parsed.format !== TRANSFER_FORMAT) {
    throw new TransferFormatError(
      '这不是 LiquidEngine 导出的文件。请让对方在「配方库」页点「分享我的库」重新导出一份。',
    );
  }

  const rawVersion =
    typeof parsed.version === 'number'
      ? parsed.version
      : typeof parsed.schemaVersion === 'number'
        ? parsed.schemaVersion
        : 0;

  if (!Number.isInteger(rawVersion) || rawVersion < 1) {
    throw new TransferFormatError('文件缺少有效版本号，无法确认格式，已拒绝导入。');
  }

  if (rawVersion > targetVersion) {
    throw new TransferFormatError(
      `这份文件来自更新的版本（格式 v${rawVersion}，本机只认到 v${targetVersion}）。请先升级 App。`,
    );
  }

  const warnings: string[] = [];

  // 记录顶层未知非敏感字段（敏感键只静默剥离，不在 warning 中回显键名以外的任何值）
  const unknownTopKeys = Object.keys(parsed).filter((k) => !ENVELOPE_KNOWN_KEYS.has(k));
  const nonSensitiveUnknown = unknownTopKeys.filter((k) => !SENSITIVE_KEY_RE.test(k));
  const sensitiveUnknown = unknownTopKeys.filter((k) => SENSITIVE_KEY_RE.test(k));
  if (nonSensitiveUnknown.length > 0) {
    warnings.push(
      `导入包包含当前版本未识别的扩展字段（${nonSensitiveUnknown.join('、')}），已安全忽略。`,
    );
  }
  if (sensitiveUnknown.length > 0) {
    warnings.push('检测到导入包中混入敏感凭据字段，已由安全白名单自动剥离。');
  }

  let currentVersion = rawVersion;
  let working: Record<string, unknown> = { ...parsed, version: rawVersion };

  // 按顺序执行纯函数迁移器链
  const maxSteps = migrators.length + 2;
  let steps = 0;
  while (currentVersion < targetVersion) {
    steps += 1;
    if (steps > maxSteps) {
      throw new TransferFormatError(
        `迁移管道出现循环，无法从 v${rawVersion} 迁移至 v${targetVersion}。`,
      );
    }
    const migrator = migrators.find(
      (m) => m.fromVersion === currentVersion && m.toVersion > currentVersion && m.toVersion <= targetVersion,
    );
    if (!migrator) {
      throw new TransferFormatError(
        `缺少从格式 v${currentVersion} 升级至 v${targetVersion} 的迁移器，无法导入。`,
      );
    }
    const stepResult = migrator.migrate(working);
    working = { ...stepResult.raw, version: migrator.toVersion };
    warnings.push(...stepResult.warnings);
    currentVersion = migrator.toVersion;
  }

  // 若自定义目标版本高于内置 TRANSFER_VERSION（例如单元测试模拟 v4 扩展），
  // 暂以 TRANSFER_VERSION 走基础实体校验，再回标 targetVersion
  const validationInput =
    currentVersion > TRANSFER_VERSION ? { ...working, version: TRANSFER_VERSION } : working;
  const validated = parseTransfer(JSON.stringify(validationInput));
  const finalPayload: TransferPayload =
    currentVersion > TRANSFER_VERSION ? { ...validated, version: currentVersion } : validated;

  return {
    payload: finalPayload,
    sourceVersion: rawVersion,
    targetVersion: currentVersion,
    status: rawVersion === currentVersion ? 'current' : 'migrated',
    warnings,
  };
}
