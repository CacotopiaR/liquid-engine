/**
 * T3-2：本地滚动快照与外部备份提醒引擎（`@liquid/state`）。
 *
 * 设计与安全不变量：
 *   1. **快照安全白名单**：写入 `snapshots` 表或 KV 快照键前，统一通过 `@liquid/core` 的
 *      `buildExportPayload` 白名单净化，确保快照内容 100% 不含 `apiKey` / `token` / 敏感凭据。
 *   2. **滚动裁剪**：默认仅保留最近 `DEFAULT_MAX_ROLLING_SNAPSHOTS`（7）份本地快照，
 *      防止长期使用导致本地 SQLite / KV 空间无限膨胀。
 *   3. **备份提醒**：在独立 KV 键 `liquid.backup-reminder.v1` 记录最近外部备份时间、
 *      未备份变更次数与稍后提醒（snooze）截止时间；绝不随 `liquid-engine.transfer` 导出。
 */

import type {
  BackupReminderMeta,
  BackupReminderStatus,
  KeyValueStorageAdapter,
  LibrarySnapshot,
  LibrarySnapshotRecord,
  LibrarySnapshotSummary,
  ResolvedLocale,
  SnapshotReason,
} from '@liquid/types';
import { buildExportPayload } from '@liquid/core';

/** 默认滚动保留的本地快照上限 */
export const DEFAULT_MAX_ROLLING_SNAPSHOTS = 7;

/** 两次自动滚动快照之间的最小间隔（12 小时） */
export const AUTO_SNAPSHOT_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

/** 触发自动滚动快照的累计变更次数门槛 */
export const AUTO_SNAPSHOT_MUTATION_STEP = 5;

/** 备份提醒元数据 KV 键名 */
export const BACKUP_REMINDER_KV_KEY = 'liquid.backup-reminder.v1';

/** 备份提醒默认阈值 */
export const BACKUP_REMINDER_DAYS_THRESHOLD = 7;
export const BACKUP_REMINDER_URGENT_DAYS_THRESHOLD = 21;
export const BACKUP_REMINDER_CHANGES_THRESHOLD = 10;
export const BACKUP_REMINDER_URGENT_CHANGES_THRESHOLD = 30;
export const BACKUP_REMINDER_FIRST_CHANGES_THRESHOLD = 3;
export const BACKUP_REMINDER_DEFAULT_SNOOZE_DAYS = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const SNAPSHOT_REASON_LABELS_ZH: Readonly<Record<SnapshotReason, string>> = {
  auto: '自动滚动快照',
  manual: '手动快照',
  pre_import: '导入前自动保护',
  pre_restore: '回滚前自动保护',
};

export const SNAPSHOT_REASON_LABELS_EN: Readonly<Record<SnapshotReason, string>> = {
  auto: 'Auto Rolling Snapshot',
  manual: 'Manual Snapshot',
  pre_import: 'Pre-Import Safety Backup',
  pre_restore: 'Pre-Restore Safety Backup',
};

export function formatSnapshotReasonLabel(
  reason: string,
  locale: ResolvedLocale = 'zh',
): string {
  const map = locale === 'en' ? SNAPSHOT_REASON_LABELS_EN : SNAPSHOT_REASON_LABELS_ZH;
  if (reason in map) {
    return map[reason as SnapshotReason];
  }
  return reason.trim() || (locale === 'en' ? 'Local Snapshot' : '本地快照');
}

/**
 * 通过 transfer 白名单净化整库快照，剥离所有未知或敏感字段（防密钥泄密）。
 */
export function sanitizeLibrarySnapshot(snapshot: LibrarySnapshot): LibrarySnapshot {
  const clean = buildExportPayload({
    ingredients: snapshot.ingredients,
    recipes: snapshot.recipes,
    recipeCategories: snapshot.recipeCategories,
    aromaTags: snapshot.aromaTags,
  });
  return {
    ingredients: clean.ingredients,
    recipes: clean.recipes,
    recipeCategories: clean.recipeCategories,
    aromaTags: clean.aromaTags ?? [],
  };
}

/**
 * 将完整快照记录折叠为轻量 UI 摘要（不携带整库大数组）。
 */
export function toSnapshotSummary(record: LibrarySnapshotRecord): LibrarySnapshotSummary {
  return {
    id: record.id,
    reason: record.reason,
    createdAt: record.createdAt,
    ...(record.note !== undefined ? { note: record.note } : {}),
    recipeCount: record.payload.recipes.length,
    ingredientCount: record.payload.ingredients.length,
    categoryCount: record.payload.recipeCategories.length,
    aromaTagCount: record.payload.aromaTags.length,
  };
}

export function createDefaultBackupReminderMeta(): BackupReminderMeta {
  return {
    lastExternalBackupAt: null,
    lastMutationAt: null,
    changesSinceBackup: 0,
    snoozedUntil: null,
    lastAutoSnapshotAt: null,
  };
}

function asIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const ts = Date.parse(trimmed);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

export function normalizeBackupReminderMeta(raw: unknown): BackupReminderMeta {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return createDefaultBackupReminderMeta();
  }
  const obj = raw as Record<string, unknown>;
  const rawChanges =
    typeof obj.changesSinceBackup === 'number' && Number.isFinite(obj.changesSinceBackup)
      ? Math.max(0, Math.floor(obj.changesSinceBackup))
      : 0;
  return {
    lastExternalBackupAt: asIsoOrNull(obj.lastExternalBackupAt),
    lastMutationAt: asIsoOrNull(obj.lastMutationAt),
    changesSinceBackup: rawChanges,
    snoozedUntil: asIsoOrNull(obj.snoozedUntil),
    lastAutoSnapshotAt: asIsoOrNull(obj.lastAutoSnapshotAt),
  };
}

export interface EvaluateBackupReminderOptions {
  daysThreshold?: number;
  urgentDaysThreshold?: number;
  changesThreshold?: number;
  urgentChangesThreshold?: number;
  firstBackupChangesThreshold?: number;
  locale?: ResolvedLocale;
}

/**
 * 纯函数：根据当前时间与备份元数据评估是否需要向调酒师展示备份提醒。
 */
export function evaluateBackupReminder(
  meta: BackupReminderMeta,
  now: Date | string = new Date(),
  options: EvaluateBackupReminderOptions = {},
): BackupReminderStatus {
  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime();
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();

  const daysThreshold = options.daysThreshold ?? BACKUP_REMINDER_DAYS_THRESHOLD;
  const urgentDaysThreshold = options.urgentDaysThreshold ?? BACKUP_REMINDER_URGENT_DAYS_THRESHOLD;
  const changesThreshold = options.changesThreshold ?? BACKUP_REMINDER_CHANGES_THRESHOLD;
  const urgentChangesThreshold =
    options.urgentChangesThreshold ?? BACKUP_REMINDER_URGENT_CHANGES_THRESHOLD;
  const firstBackupChangesThreshold =
    options.firstBackupChangesThreshold ?? BACKUP_REMINDER_FIRST_CHANGES_THRESHOLD;

  const daysSinceBackup =
    meta.lastExternalBackupAt !== null
      ? Math.max(0, Math.floor((safeNowMs - Date.parse(meta.lastExternalBackupAt)) / MS_PER_DAY))
      : null;

  // 若用户在 snooze 静默期内，不打扰（除非未备份变更达到紧急门槛）
  if (meta.snoozedUntil !== null) {
    const snoozeMs = Date.parse(meta.snoozedUntil);
    if (Number.isFinite(snoozeMs) && safeNowMs < snoozeMs) {
      return {
        shouldRemind: false,
        level: 'none',
        reason: null,
        daysSinceBackup,
        changesSinceBackup: meta.changesSinceBackup,
      };
    }
  }

  // 没有任何未备份变更时无需提醒
  if (meta.changesSinceBackup <= 0) {
    return {
      shouldRemind: false,
      level: 'none',
      reason: null,
      daysSinceBackup,
      changesSinceBackup: 0,
    };
  }

  const isEn = options.locale === 'en';

  // 情况 1：从未做过外部备份
  if (daysSinceBackup === null) {
    if (meta.changesSinceBackup >= urgentChangesThreshold) {
      return {
        shouldRemind: true,
        level: 'urgent',
        reason: isEn
          ? `You have made ${meta.changesSinceBackup} local edits with no external backup yet. Export a backup to Downloads soon.`
          : `你已累计完成 ${meta.changesSinceBackup} 次本地编辑，尚未导出过外部备份，建议立即备份至 Downloads。`,
        daysSinceBackup: null,
        changesSinceBackup: meta.changesSinceBackup,
      };
    }
    if (meta.changesSinceBackup >= firstBackupChangesThreshold) {
      return {
        shouldRemind: true,
        level: 'gentle',
        reason: isEn
          ? `You have edited ${meta.changesSinceBackup} recipes/ingredients with no external backup yet. Export a JSON/CSV copy to safeguard against uninstall data loss.`
          : `你已编辑 ${meta.changesSinceBackup} 次配方/原料且尚未做过外部备份，建议导出一份 JSON/CSV 留档防卸载丢失。`,
        daysSinceBackup: null,
        changesSinceBackup: meta.changesSinceBackup,
      };
    }
    return {
      shouldRemind: false,
      level: 'none',
      reason: null,
      daysSinceBackup: null,
      changesSinceBackup: meta.changesSinceBackup,
    };
  }

  // 情况 2：曾经备份过，按天数与累计变更判断
  if (daysSinceBackup >= urgentDaysThreshold || meta.changesSinceBackup >= urgentChangesThreshold) {
    return {
      shouldRemind: true,
      level: 'urgent',
      reason:
        daysSinceBackup >= urgentDaysThreshold
          ? isEn
            ? `It has been ${daysSinceBackup} days since your last backup (${meta.changesSinceBackup} changes). Back up now.`
            : `距离上次外部备份已过 ${daysSinceBackup} 天，期间新增/修改 ${meta.changesSinceBackup} 次，建议立即备份。`
          : isEn
            ? `${meta.changesSinceBackup} changes since your last backup. Export a fresh backup soon.`
            : `自上次备份以来已累计 ${meta.changesSinceBackup} 次修改，建议尽快导出备份。`,
      daysSinceBackup,
      changesSinceBackup: meta.changesSinceBackup,
    };
  }

  if (daysSinceBackup >= daysThreshold || meta.changesSinceBackup >= changesThreshold) {
    return {
      shouldRemind: true,
      level: 'gentle',
      reason:
        daysSinceBackup >= daysThreshold
          ? isEn
            ? `${daysSinceBackup} days since last backup (${meta.changesSinceBackup} new changes). Consider exporting a backup.`
            : `距离上次外部备份已过 ${daysSinceBackup} 天（有 ${meta.changesSinceBackup} 次新修改），建议顺手备份一份。`
          : isEn
            ? `${meta.changesSinceBackup} edits since your last backup. Consider exporting a copy.`
            : `距离上次备份已累计 ${meta.changesSinceBackup} 次修改，建议导出备份留档。`,
      daysSinceBackup,
      changesSinceBackup: meta.changesSinceBackup,
    };
  }

  return {
    shouldRemind: false,
    level: 'none',
    reason: null,
    daysSinceBackup,
    changesSinceBackup: meta.changesSinceBackup,
  };
}

/**
 * 判断当前是否应当自动滚存一份 `auto` 本地快照。
 */
export function shouldTakeAutoSnapshot(
  meta: BackupReminderMeta,
  now: Date | string = new Date(),
  options: {
    minIntervalMs?: number;
    mutationStep?: number;
  } = {},
): boolean {
  const mutationStep = options.mutationStep ?? AUTO_SNAPSHOT_MUTATION_STEP;
  if (meta.changesSinceBackup <= 0) return false;

  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime();
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const minIntervalMs = options.minIntervalMs ?? AUTO_SNAPSHOT_MIN_INTERVAL_MS;

  if (meta.lastAutoSnapshotAt === null) {
    return meta.changesSinceBackup >= mutationStep;
  }

  const lastMs = Date.parse(meta.lastAutoSnapshotAt);
  if (!Number.isFinite(lastMs)) {
    return meta.changesSinceBackup >= mutationStep;
  }

  const elapsed = safeNowMs - lastMs;
  if (elapsed >= minIntervalMs) {
    return true;
  }
  return meta.changesSinceBackup % mutationStep === 0 && elapsed >= 60_000;
}

export async function loadBackupReminderMeta(
  kv: KeyValueStorageAdapter,
): Promise<BackupReminderMeta> {
  try {
    const raw = await kv.getItem(BACKUP_REMINDER_KV_KEY);
    if (!raw) return createDefaultBackupReminderMeta();
    return normalizeBackupReminderMeta(JSON.parse(raw));
  } catch {
    return createDefaultBackupReminderMeta();
  }
}

export async function saveBackupReminderMeta(
  kv: KeyValueStorageAdapter,
  meta: BackupReminderMeta,
): Promise<BackupReminderMeta> {
  const normalized = normalizeBackupReminderMeta(meta);
  await kv.setItem(BACKUP_REMINDER_KV_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function recordLibraryMutationMeta(
  kv: KeyValueStorageAdapter,
  now: Date = new Date(),
): Promise<BackupReminderMeta> {
  const current = await loadBackupReminderMeta(kv);
  const next: BackupReminderMeta = {
    ...current,
    lastMutationAt: now.toISOString(),
    changesSinceBackup: current.changesSinceBackup + 1,
  };
  return saveBackupReminderMeta(kv, next);
}

export async function recordExternalBackupMeta(
  kv: KeyValueStorageAdapter,
  now: Date = new Date(),
): Promise<BackupReminderMeta> {
  const current = await loadBackupReminderMeta(kv);
  const next: BackupReminderMeta = {
    ...current,
    lastExternalBackupAt: now.toISOString(),
    changesSinceBackup: 0,
    snoozedUntil: null,
  };
  return saveBackupReminderMeta(kv, next);
}

export async function snoozeBackupReminderMeta(
  kv: KeyValueStorageAdapter,
  days: number = BACKUP_REMINDER_DEFAULT_SNOOZE_DAYS,
  now: Date = new Date(),
): Promise<BackupReminderMeta> {
  const current = await loadBackupReminderMeta(kv);
  const safeDays = Number.isFinite(days) && days > 0 ? days : BACKUP_REMINDER_DEFAULT_SNOOZE_DAYS;
  const snoozedUntil = new Date(now.getTime() + safeDays * MS_PER_DAY).toISOString();
  const next: BackupReminderMeta = {
    ...current,
    snoozedUntil,
  };
  return saveBackupReminderMeta(kv, next);
}
