/**
 * 「分享我的库 / 导入别人的库」+ 本地备份提醒 + 滚动快照与一键回滚弹窗（T3-2）。
 *
 * 设计原则：
 *   - 暗光低眩光，高频按钮严格满足 >= 48dp 触控热区与 >= 8px 间距。
 *   - 导入前自动由 store 留存 `pre_import` 本地快照，确认弹窗把新增/跳过写清楚。
 *   - 备份提醒横幅非侵入式展示，支持「立即备份」与「3 天后提醒」。
 *   - 本地滚动快照弹窗支持手动创建快照、查看最近 7 份快照与二次确认原子回滚。
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { vars } from 'nativewind';
import type { LibrarySnapshotSummary } from '@liquid/types';
import {
  DEFAULT_MAX_ROLLING_SNAPSHOTS,
  evaluateBackupReminder,
  formatSnapshotReasonLabel,
  useLiquidStore,
} from '@liquid/state';
import { triggerHaptic } from '../native/barNative';
import { previewLines, type useLibraryTransfer } from './useLibraryTransfer';
import { cx, Eyebrow, Mono, PressableRow } from './liquid';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import { useI18n } from '../i18n';

function formatSnapshotTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 传入 hook 的返回值，**不要在组件内部自己调 useLibraryTransfer()**。
 */
export function LibraryTransferButtons({
  transfer,
  className,
}: {
  transfer: ReturnType<typeof useLibraryTransfer>;
  className?: string;
}): React.JSX.Element {
  const t = transfer;
  const c = useThemeColors();
  const { theme } = useTheme();
  const { locale, tr } = useI18n();
  const accentColor = c.accent;
  const busy = t.status === 'exporting' || t.status === 'picking' || t.status === 'importing';

  const snapshots = useLiquidStore((s) => s.snapshots);
  const backupReminderMeta = useLiquidStore((s) => s.backupReminderMeta);
  const backupReminder = evaluateBackupReminder(backupReminderMeta, new Date(), { locale });
  const createSnapshot = useLiquidStore((s) => s.createSnapshot);
  const restoreSnapshot = useLiquidStore((s) => s.restoreSnapshot);
  const deleteSnapshot = useLiquidStore((s) => s.deleteSnapshot);
  const snoozeBackupReminder = useLiquidStore((s) => s.snoozeBackupReminder);

  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null);

  const handleCreateManualSnapshot = async (): Promise<void> => {
    if (snapshotBusy || busy) return;
    setSnapshotBusy(true);
    setSnapshotNotice(null);
    try {
      const created = await createSnapshot('manual', tr('手动备份点', 'Manual Checkpoint'));
      if (created) {
        triggerHaptic('step_done');
        setSnapshotNotice(
          tr(
            `已创建本地快照（${created.recipeCount} 配方 · ${created.ingredientCount} 原料）`,
            `Local snapshot created (${created.recipeCount} recipes · ${created.ingredientCount} ingredients)`,
          ),
        );
      } else {
        setSnapshotNotice(
          tr('当前存储驱动不支持本地快照。', 'Local snapshots are not supported by this storage driver.'),
        );
      }
    } catch (err) {
      setSnapshotNotice(
        err instanceof Error ? err.message : tr('创建快照失败，请重试。', 'Failed to create snapshot.'),
      );
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleConfirmRestore = (snap: LibrarySnapshotSummary): void => {
    if (snapshotBusy || busy) return;
    Alert.alert(
      tr('恢复至此本地快照？', 'Restore this local snapshot?'),
      tr(
        `将回滚到 ${formatSnapshotTime(snap.createdAt)} 的「${formatSnapshotReasonLabel(snap.reason, locale)}」（${snap.recipeCount} 配方 · ${snap.ingredientCount} 原料）。恢复前系统会自动保留当前状态的保护快照。`,
        `Roll back to "${formatSnapshotReasonLabel(snap.reason, locale)}" from ${formatSnapshotTime(snap.createdAt)} (${snap.recipeCount} recipes · ${snap.ingredientCount} ingredients). Your current state will be saved automatically first.`,
      ),
      [
        { text: tr('取消', 'Cancel'), style: 'cancel' },
        {
          text: tr('确认恢复', 'Restore'),
          style: 'destructive',
          onPress: () => {
            setSnapshotBusy(true);
            setSnapshotNotice(null);
            void restoreSnapshot(snap.id)
              .then((ok) => {
                if (ok) {
                  triggerHaptic('step_done');
                  setSnapshotNotice(
                    tr(
                      '已原子恢复至所选快照，恢复前状态已自动留档。',
                      'Snapshot restored atomically. Your previous state was saved automatically.',
                    ),
                  );
                } else {
                  setSnapshotNotice(
                    tr('未找到该快照或已被清理。', 'Snapshot not found or already pruned.'),
                  );
                }
              })
              .catch((err: unknown) => {
                setSnapshotNotice(
                  err instanceof Error ? err.message : tr('恢复快照失败，请重试。', 'Restore failed. Please retry.'),
                );
              })
              .finally(() => {
                setSnapshotBusy(false);
              });
          },
        },
      ],
    );
  };

  const handleDeleteSnapshot = (snap: LibrarySnapshotSummary): void => {
    if (snapshotBusy || busy) return;
    setSnapshotBusy(true);
    setSnapshotNotice(null);
    void deleteSnapshot(snap.id)
      .then(() => {
        setSnapshotNotice(tr('已删除该条本地快照。', 'Local snapshot deleted.'));
      })
      .catch((err: unknown) => {
        setSnapshotNotice(
          err instanceof Error ? err.message : tr('删除快照失败。', 'Failed to delete snapshot.'),
        );
      })
      .finally(() => {
        setSnapshotBusy(false);
      });
  };

  const urgentReminder = backupReminder.level === 'urgent';

  return (
    <View className={className}>
      {/* T3-2 外部备份提醒横幅（低眩光暗光卡片） */}
      {backupReminder.shouldRemind && backupReminder.reason ? (
        <View
          testID="backup-reminder-banner"
          className={cx(
            'mb-2.5 gap-2.5 rounded-2xl border p-3.5',
            urgentReminder
              ? 'border-too-sour/50 bg-too-sour/[0.10]'
              : 'border-too-sweet/45 bg-too-sweet/[0.08]',
          )}
        >
          <View className="gap-1">
            <View className="flex-row items-center justify-between gap-2">
              <Text
                className={cx(
                  'text-[12px] font-bold',
                  urgentReminder ? 'text-too-sour' : 'text-too-sweet',
                )}
              >
                {urgentReminder
                  ? tr('⚠ 长期未外部备份提醒', '⚠ Backup Overdue')
                  : tr('◈ 建议导出一份外部备份', '◈ Export a Backup')}
              </Text>
              <Mono className="text-[10px] text-muted">
                {tr(
                  `${backupReminder.changesSinceBackup} 次未备份改动`,
                  `${backupReminder.changesSinceBackup} unsaved change${backupReminder.changesSinceBackup === 1 ? '' : 's'}`,
                )}
              </Mono>
            </View>
            <Text className="text-[11px] leading-4 text-soft">{backupReminder.reason}</Text>
          </View>

          <View className="flex-row gap-2">
            <PressableRow
              onPress={() => void t.backupToDownloads()}
              disabled={busy}
              testID="backup-reminder-now"
              accessibilityRole="button"
              className={cx(
                'h-12 min-w-0 flex-1 items-center justify-center rounded-xl px-3',
                urgentReminder ? 'bg-too-sour' : 'bg-accent',
                busy && 'opacity-50',
              )}
            >
              <Text className="text-[12px] font-bold text-on-accent" numberOfLines={1}>
                {tr('↓ 立即备份', '↓ Back Up Now')}
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => void snoozeBackupReminder(3)}
              disabled={busy}
              testID="backup-reminder-snooze"
              accessibilityRole="button"
              className="h-12 shrink-0 items-center justify-center rounded-xl border border-veil/15 bg-surface px-3.5"
            >
              <Text className="text-[12px] font-semibold text-muted" numberOfLines={1}>
                {tr('3 天后提醒', 'Snooze 3d')}
              </Text>
            </PressableRow>
          </View>
        </View>
      ) : null}

      <View className="flex-row gap-2">
        <PressableRow
          onPress={() => void t.shareLibrary()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={tr('分享我的配方库', 'Share my library')}
          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-2.5"
        >
          <Text className="text-[12px] font-bold text-accent" numberOfLines={1}>
            {tr('↗ 分享我的库', '↗ Share Library')}
          </Text>
        </PressableRow>

        <PressableRow
          onPress={() => void t.pickAndPreview()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={tr('导入别人的配方库', 'Import library')}
          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-2.5"
        >
          <Text className="text-[12px] font-bold text-soft" numberOfLines={1}>
            {tr('↙ 导入别人的库', '↙ Import Library')}
          </Text>
        </PressableRow>
      </View>

      <View className="mt-2 flex-row gap-2">
        <PressableRow
          onPress={() => void t.backupToDownloads()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={tr('备份 JSON 和 CSV 到本地下载目录', 'Back up JSON & CSV to Downloads')}
          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-balanced/35 bg-balanced/[0.08] px-3"
        >
          <Text className="text-[12px] font-semibold text-balanced" numberOfLines={1}>
            {tr('↓ 备份 Downloads (JSON/CSV)', '↓ Backup (JSON/CSV)')}
          </Text>
        </PressableRow>

        <PressableRow
          onPress={() => {
            setSnapshotNotice(null);
            setSnapshotsOpen(true);
          }}
          disabled={busy}
          testID="open-snapshots-modal"
          accessibilityRole="button"
          accessibilityLabel={tr('管理本地滚动快照与回滚', 'Manage local snapshots and rollback')}
          className="h-12 shrink-0 items-center justify-center rounded-xl border border-veil/15 bg-surface px-3"
        >
          <Text className="text-[12px] font-semibold text-soft" numberOfLines={1}>
            {tr(`↺ 快照 (${snapshots.length})`, `↺ Snapshots (${snapshots.length})`)}
          </Text>
        </PressableRow>
      </View>

      {/* 进行中 */}
      {busy ? (
        <View className="mt-2 flex-row items-center gap-2 px-1">
          <ActivityIndicator size="small" color={accentColor} />
          <Text className="text-[11px] text-muted">
            {t.status === 'exporting'
              ? tr('正在打包…', 'Packaging…')
              : t.status === 'importing'
                ? tr('正在写入…', 'Writing…')
                : tr('请选择文件…', 'Choose a file…')}
          </Text>
        </View>
      ) : null}

      {/* 结果 / 错误 —— 点一下消失 */}
      {!busy && t.message !== null ? (
        <Pressable onPress={t.dismiss} accessibilityRole="button">
          <View
            className={
              t.status === 'error'
                ? 'mt-2 rounded-xl border border-too-sour/40 bg-too-sour/[0.08] px-3 py-2'
                : 'mt-2 rounded-xl border border-balanced/40 bg-balanced/[0.08] px-3 py-2'
            }
          >
            <Text
              className={
                t.status === 'error'
                  ? 'text-[11px] leading-4 text-too-sour'
                  : 'text-[11px] leading-4 text-balanced'
              }
            >
              {t.message}
            </Text>
          </View>
        </Pressable>
      ) : null}

      {/* 本地滚动快照管理与一键原子回滚弹窗 */}
      <Modal
        visible={snapshotsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!snapshotBusy) setSnapshotsOpen(false);
        }}
      >
        <View className="flex-1 justify-end bg-black/75">
          <View style={vars(theme.vars)} className="max-h-[85%] w-full">
            <View className="max-h-full w-full gap-3.5 rounded-t-3xl border-t border-veil/15 bg-bg px-5 pt-4 pb-6">
              <View className="flex-row items-center justify-between gap-3">
                <View className="min-w-0 flex-1 gap-0.5">
                  <Eyebrow>{tr('Rolling Snapshots · 本地滚动快照', 'Rolling Snapshots')}</Eyebrow>
                  <Text className="text-[18px] font-bold text-ink">
                    {tr('时光机与一键回滚', 'Time Machine & Rollback')}
                  </Text>
                </View>
                <PressableRow
                  onPress={() => {
                    if (!snapshotBusy) setSnapshotsOpen(false);
                  }}
                  disabled={snapshotBusy}
                  accessibilityRole="button"
                  className="h-12 min-w-[48px] items-center justify-center rounded-xl border border-veil/10 bg-surface px-3.5"
                >
                  <Text className="text-[12px] font-semibold text-muted">{tr('关闭', 'Close')}</Text>
                </PressableRow>
              </View>

              <Text className="text-[11px] leading-4 text-muted">
                {tr(
                  `系统在导入前、回滚前及日常累计编辑后自动滚存本地快照（最多保留最近 ${DEFAULT_MAX_ROLLING_SNAPSHOTS} 份，绝不含 API Key）。卸载应用会清空本地快照，重要配方仍请定期备份至 Downloads。`,
                  `Snapshots are saved automatically before imports, restores, and routine edits (up to ${DEFAULT_MAX_ROLLING_SNAPSHOTS} rolling copies, never including API keys). Uninstalling clears local snapshots — export external backups regularly.`,
                )}
              </Text>

              <PressableRow
                onPress={() => void handleCreateManualSnapshot()}
                disabled={snapshotBusy || busy}
                testID="create-manual-snapshot"
                accessibilityRole="button"
                className={cx(
                  'h-12 items-center justify-center rounded-xl bg-accent',
                  (snapshotBusy || busy) && 'opacity-50',
                )}
              >
                <Text className="text-[13px] font-bold text-on-accent">
                  {snapshotBusy
                    ? tr('处理中…', 'Working…')
                    : tr('＋ 立即拍一份手动快照', '＋ Create Manual Snapshot')}
                </Text>
              </PressableRow>

              {snapshotNotice ? (
                <View className="rounded-xl border border-balanced/35 bg-balanced/[0.08] px-3 py-2">
                  <Text className="text-[11px] leading-4 text-balanced">{snapshotNotice}</Text>
                </View>
              ) : null}

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
              >
                {snapshots.length === 0 ? (
                  <View className="items-center rounded-2xl border border-veil/10 bg-surface px-4 py-8">
                    <Text className="text-[13px] font-semibold text-muted">
                      {tr('暂无本地快照', 'No Local Snapshots Yet')}
                    </Text>
                    <Text className="mt-1 text-center text-[11px] text-dim">
                      {tr(
                        '点上方按钮手动留档，或在导入/连续编辑后系统将自动生成。',
                        'Tap above to create a checkpoint, or let the app create them automatically.',
                      )}
                    </Text>
                  </View>
                ) : (
                  snapshots.map((snap) => (
                    <View
                      key={snap.id}
                      className="gap-2.5 rounded-2xl border border-veil/10 bg-surface p-3.5"
                    >
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className="min-w-0 flex-1 text-[13px] font-bold text-ink" numberOfLines={1}>
                          {formatSnapshotReasonLabel(snap.reason, locale)}
                        </Text>
                        <Mono className="shrink-0 text-[10px] text-dim">
                          {formatSnapshotTime(snap.createdAt)}
                        </Mono>
                      </View>
                      <Mono className="text-[11px] text-muted">
                        {tr(
                          `${snap.recipeCount} 配方 · ${snap.ingredientCount} 原料 · ${snap.categoryCount} 分类`,
                          `${snap.recipeCount} recipes · ${snap.ingredientCount} ingredients · ${snap.categoryCount} categories`,
                        )}
                      </Mono>
                      <View className="flex-row gap-2">
                        <PressableRow
                          onPress={() => handleConfirmRestore(snap)}
                          disabled={snapshotBusy || busy}
                          accessibilityRole="button"
                          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-3"
                        >
                          <Text className="text-[12px] font-bold text-accent">
                            {tr('↺ 恢复至此版本', '↺ Restore Snapshot')}
                          </Text>
                        </PressableRow>
                        <PressableRow
                          onPress={() => handleDeleteSnapshot(snap)}
                          disabled={snapshotBusy || busy}
                          accessibilityRole="button"
                          className="h-12 min-w-[52px] items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03] px-3"
                        >
                          <Text className="text-[12px] text-muted">{tr('删除', 'Delete')}</Text>
                        </PressableRow>
                      </View>
                    </View>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </View>
      </Modal>

      {/* 导入确认 */}
      <Modal
        visible={t.pending !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) t.cancelImport();
        }}
      >
        <View className="flex-1 items-center justify-center bg-black/70 px-6">
          <View style={vars(theme.vars)} className="w-full items-center justify-center">
            <View className="w-full max-w-[420px] gap-4 rounded-2xl border border-veil/10 bg-surface p-5">
              <Text className="text-[17px] font-bold text-ink">
                {tr('导入这份库？', 'Import this library?')}
              </Text>

              <Text className="text-[11px] leading-4 text-muted">
                {tr(
                  '文件里有这些内容。导入只会新增，不会改动你现有的配方和原料；导入前系统会自动留存一份本地保护快照。',
                  'Preview of items in this file. Import only adds new entries without altering existing recipes or ingredients, and takes a local safety snapshot first.',
                )}
              </Text>

              <View className="gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
                {t.pending === null
                  ? null
                  : previewLines(t.pending, locale).map((row) => (
                      <View key={row.label} className="flex-row justify-between">
                        <Text className="text-[11px] text-dim">{row.label}</Text>
                        <Text className="text-[11px] font-semibold text-ink">{row.value}</Text>
                      </View>
                    ))}
              </View>

              {t.pending !== null && t.pending.summary.danglingRefs.length > 0 ? (
                <ScrollView className="max-h-24 rounded-xl border border-too-sweet/30 bg-too-sweet/[0.06] p-3">
                  <Text className="text-[10px] leading-4 text-too-sweet">
                    {tr(
                      '这些引用对方没有一起发来，导入后会显示为缺失：',
                      'These referenced items were not included and will appear as missing:',
                    )}
                  </Text>
                  {t.pending.summary.danglingRefs.slice(0, 8).map((d) => (
                    <Text key={d} className="mt-1 text-[10px] leading-4 text-too-sweet/80">
                      · {d}
                    </Text>
                  ))}
                  {t.pending.summary.danglingRefs.length > 8 ? (
                    <Text className="mt-1 text-[10px] text-too-sweet/60">
                      {tr(
                        `还有 ${t.pending.summary.danglingRefs.length - 8} 条…`,
                        `and ${t.pending.summary.danglingRefs.length - 8} more…`,
                      )}
                    </Text>
                  ) : null}
                </ScrollView>
              ) : null}

              <View className="flex-row gap-2">
                <PressableRow
                  onPress={t.cancelImport}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  className={cx(
                    'h-12 flex-1 items-center justify-center rounded-xl border border-veil/10',
                    busy && 'opacity-40',
                  )}
                >
                  <Text className="text-[12px] font-semibold text-muted">{tr('取消', 'Cancel')}</Text>
                </PressableRow>
                <PressableRow
                  onPress={() => void t.confirmImport()}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  className={cx(
                    'h-12 flex-1 items-center justify-center rounded-xl bg-accent',
                    busy && 'opacity-60',
                  )}
                >
                  <Text className="text-[12px] font-bold text-on-accent">
                    {busy ? tr('写入中…', 'Importing…') : tr('确认导入', 'Confirm Import')}
                  </Text>
                </PressableRow>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
