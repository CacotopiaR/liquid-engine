/**
 * FeedbackScreen —— 吧台暗光反馈与需求提交页。
 *
 * 设计红线（03-bar-ui-tailwind.md）：
 *   1. OLED 纯黑 / 深炭灰低眩光背景（`bg-bg` / `bg-surface`），严禁刺眼大面积白底。
 *   2. 全部可点击控件热区 ≥ 48px（48dp），按钮间距 ≥ 8px，适配湿手单手盲操。
 *   3. 离线优先：进入页面永不阻塞网络；断网时自动提示离线并提供「存为本地草稿」与「复制报告内容」。
 *   4. 隐私与零密钥红线：脱敏诊断仅含基础环境字段，绝不读取配方、原料、SOP 或 API Key。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { FeedbackCategory, FeedbackDraft, FeedbackPayload } from '@liquid/types';
import { getFeedbackEndpoint } from '../config/feedbackConfig';
import { copyTextToClipboard, triggerHaptic } from '../native/barNative';
import {
  collectSanitizedDiagnostics,
  createFeedbackTransport,
  FEEDBACK_CATEGORY_META,
  FEEDBACK_CATEGORY_ORDER,
  offlineDraftFeedbackStore,
  probeFeedbackConnectivity,
} from '../services/feedback';
import { useThemeColors } from '../theme/ThemeProvider';
import { useI18n } from '../i18n';
import { BackBar } from '../ui/BackBar';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  useGlow,
} from '../ui/liquid';

export function FeedbackScreen({
  backLabel,
  onBack,
  onRegisterBack,
}: {
  backLabel: string;
  onBack: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const { isEn, tr } = useI18n();
  const glow = useGlow();

  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);

  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [previewDiagnostics, setPreviewDiagnostics] = useState(false);

  const [checkingNetwork, setCheckingNetwork] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [statusBanner, setStatusBanner] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [fallbackMarkdown, setFallbackMarkdown] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<FeedbackDraft[]>([]);

  const mountedRef = useRef(true);
  const customEndpoint = useMemo(() => getFeedbackEndpoint(), []);
  const transport = useMemo(() => createFeedbackTransport(), []);
  const categoryMeta = FEEDBACK_CATEGORY_META[category];

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => false);
    return () => onRegisterBack(null);
  }, [onRegisterBack]);

  const refreshDrafts = useCallback(async (): Promise<void> => {
    const loaded = await offlineDraftFeedbackStore.listDrafts();
    if (mountedRef.current) {
      setDrafts(loaded);
    }
  }, []);

  const refreshConnectivity = useCallback(async (): Promise<boolean> => {
    if (mountedRef.current) {
      setCheckingNetwork(true);
    }
    const online = await probeFeedbackConnectivity(customEndpoint);
    if (mountedRef.current) {
      setIsOnline(online);
      setCheckingNetwork(false);
    }
    return online;
  }, [customEndpoint]);

  useEffect(() => {
    void refreshDrafts();
    void refreshConnectivity();

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshConnectivity();
      }
    });

    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function'
    ) {
      const handleNetChange = (): void => {
        void refreshConnectivity();
      };
      window.addEventListener('online', handleNetChange);
      window.addEventListener('offline', handleNetChange);
      return () => {
        appSub.remove();
        window.removeEventListener('online', handleNetChange);
        window.removeEventListener('offline', handleNetChange);
      };
    }

    return () => {
      appSub.remove();
    };
  }, [refreshConnectivity, refreshDrafts]);

  const diagnosticsPreview = useMemo(
    () => collectSanitizedDiagnostics(isOnline),
    [isOnline],
  );

  const buildCurrentPayload = useCallback(
    (onlineSnapshot: boolean): FeedbackPayload => ({
      category,
      title: title.trim(),
      description: description.trim(),
      includeDiagnostics,
      ...(includeDiagnostics
        ? { diagnostics: collectSanitizedDiagnostics(onlineSnapshot) }
        : {}),
    }),
    [category, title, description, includeDiagnostics],
  );

  const hasContent = title.trim().length > 0 || description.trim().length > 0;

  const copyMarkdownWithFallback = useCallback(
    async (markdown: string, successText: string): Promise<void> => {
      const copied = await copyTextToClipboard(markdown);
      if (copied) {
        triggerHaptic('step_done');
        setFallbackMarkdown(null);
        setStatusBanner({ tone: 'ok', text: successText });
        return;
      }

      try {
        await Share.share({
          message: markdown,
          title: tr('LiquidEngine 反馈报告', 'Liquid Engine Feedback Report'),
        });
        triggerHaptic('step_done');
        setFallbackMarkdown(null);
        setStatusBanner({
          tone: 'ok',
          text: tr(
            '已唤起系统分享面板，可将报告复制或发送保存。',
            'Share sheet opened — copy or send your feedback report.',
          ),
        });
      } catch {
        setFallbackMarkdown(markdown);
        setStatusBanner({
          tone: 'warn',
          text: tr(
            '当前环境不支持直接写入剪贴板，已在下方展开完整报告供长按全选复制。',
            'Direct clipboard copy is unavailable here. The full report is shown below to copy manually.',
          ),
        });
      }
    },
    [tr],
  );

  const handleSubmitOnline = useCallback(async (): Promise<void> => {
    if (submitting) return;
    if (!hasContent) {
      setStatusBanner({
        tone: 'warn',
        text: tr('请先填写反馈标题或详细描述。', 'Please enter a title or description first.'),
      });
      return;
    }

    setSubmitting(true);
    setStatusBanner(null);
    try {
      const liveOnline = await refreshConnectivity();
      if (!liveOnline) {
        setStatusBanner({
          tone: 'warn',
          text: tr(
            '当前处于离线状态，无法打开外部提交通道。建议点击「存为本地草稿」或「复制报告内容」。',
            'You are offline and cannot open external submission. Save as an offline draft or copy the report instead.',
          ),
        });
        return;
      }

      const payload = buildCurrentPayload(liveOnline);
      const result = await transport.submit(payload);
      if (!mountedRef.current) return;

      if (result.ok) {
        triggerHaptic('step_done');
        if (editingDraftId) {
          await offlineDraftFeedbackStore.removeDraft(editingDraftId);
          await refreshDrafts();
          setEditingDraftId(null);
        }
        setTitle('');
        setDescription('');
        setFallbackMarkdown(result.truncated ? result.markdown : null);
        setStatusBanner({
          tone: result.truncated ? 'warn' : 'ok',
          text: isEn
            ? result.truncated
              ? 'Opened submission page (long body truncated to fit URL; full Markdown shown below).'
              : 'Opened feedback submission channel.'
            : result.message,
        });
      } else {
        triggerHaptic('warning');
        setFallbackMarkdown(result.markdown);
        setStatusBanner({
          tone: 'error',
          text: isEn
            ? 'Could not open external submission channel. Copy the Markdown report below.'
            : result.message,
        });
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  }, [
    submitting,
    hasContent,
    refreshConnectivity,
    buildCurrentPayload,
    transport,
    editingDraftId,
    refreshDrafts,
    isEn,
    tr,
  ]);

  const handleSaveDraft = useCallback(async (): Promise<void> => {
    if (submitting) return;
    if (!hasContent) {
      setStatusBanner({
        tone: 'warn',
        text: tr('请先填写标题或描述后再保存草稿。', 'Please enter a title or description before saving a draft.'),
      });
      return;
    }

    const payload = buildCurrentPayload(isOnline);
    await offlineDraftFeedbackStore.saveDraft(payload, editingDraftId ?? undefined);
    await refreshDrafts();
    triggerHaptic('step_done');
    setEditingDraftId(null);
    setTitle('');
    setDescription('');
    setFallbackMarkdown(null);
    setStatusBanner({
      tone: 'ok',
      text: tr(
        '已存为本地草稿（存储在独立离线草稿箱，联网后可一键提交）。',
        'Saved to local offline drafts. Submit with one tap once back online.',
      ),
    });
  }, [submitting, hasContent, buildCurrentPayload, isOnline, editingDraftId, refreshDrafts, tr]);

  const handleCopyReport = useCallback(async (): Promise<void> => {
    if (!hasContent) {
      setStatusBanner({
        tone: 'warn',
        text: tr('请先填写标题或描述，再生成可复制的报告。', 'Enter a title or description before copying the report.'),
      });
      return;
    }
    const payload = buildCurrentPayload(isOnline);
    const markdown = transport.buildShareableMarkdown(payload);
    await copyMarkdownWithFallback(
      markdown,
      tr('已复制结构化 Markdown 反馈报告到剪贴板。', 'Copied structured Markdown feedback report to clipboard.'),
    );
  }, [hasContent, buildCurrentPayload, isOnline, transport, copyMarkdownWithFallback, tr]);

  const handleSubmitDraft = useCallback(
    async (draft: FeedbackDraft): Promise<void> => {
      if (submitting) return;
      setSubmitting(true);
      setStatusBanner(null);
      try {
        const liveOnline = await refreshConnectivity();
        if (!liveOnline) {
          setStatusBanner({
            tone: 'warn',
            text: tr(
              '当前仍处于离线状态，草稿已保留；联网后再点「联网提交」或直接复制报告。',
              'Still offline — draft kept safely. Submit once online or copy the report.',
            ),
          });
          return;
        }

        const result = await offlineDraftFeedbackStore.submitDraft(draft.id, transport);
        await refreshDrafts();
        if (result.ok) {
          triggerHaptic('step_done');
          setFallbackMarkdown(result.truncated ? result.markdown : null);
          setStatusBanner({
            tone: result.truncated ? 'warn' : 'ok',
            text: isEn ? 'Draft submitted via external channel.' : result.message,
          });
        } else {
          triggerHaptic('warning');
          setFallbackMarkdown(result.markdown);
          setStatusBanner({
            tone: 'error',
            text: isEn ? 'Submission failed. Copy the Markdown report below.' : result.message,
          });
        }
      } finally {
        if (mountedRef.current) {
          setSubmitting(false);
        }
      }
    },
    [submitting, refreshConnectivity, transport, refreshDrafts, isEn, tr],
  );

  const handleLoadDraft = useCallback(
    (draft: FeedbackDraft): void => {
      setCategory(draft.payload.category);
      setTitle(draft.payload.title);
      setDescription(draft.payload.description);
      setIncludeDiagnostics(draft.payload.includeDiagnostics);
      setEditingDraftId(draft.id);
      setStatusBanner({
        tone: 'ok',
        text: tr(
          '已将草稿载入编辑区，修改后可直接提交或更新草稿。',
          'Draft loaded into editor. Edit and submit or save updates.',
        ),
      });
    },
    [tr],
  );

  const handleDeleteDraft = useCallback(
    async (draftId: string): Promise<void> => {
      await offlineDraftFeedbackStore.removeDraft(draftId);
      if (editingDraftId === draftId) {
        setEditingDraftId(null);
      }
      await refreshDrafts();
    },
    [editingDraftId, refreshDrafts],
  );

  const primaryOnlineLabel = customEndpoint
    ? tr('提交至反馈服务', 'Submit to Feedback Service')
    : tr('前往 GitHub 提交', 'Submit on GitHub');

  return (
    <View className="flex-1 bg-bg">
      <ScrollView
        className="flex-1 bg-bg"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <BackBar
          label={backLabel}
          title={`v${diagnosticsPreview.appVersion} · ${diagnosticsPreview.schemaVersion}`}
          onBack={onBack}
        />

        <View className="gap-1.5">
          <Eyebrow>Feedback & Craft Proposals</Eyebrow>
          <Text className="text-[26px] font-bold tracking-tight text-ink">
            {tr('反馈 Bug / 提需求', 'Report Bug / Feature')}
          </Text>
          <Text className="text-[11px] leading-4 text-muted">
            {tr(
              '离线友好 · 零密钥 · 支持 GitHub Issue 预填或本地草稿暂存',
              'Offline-friendly · Zero keys · Prefilled GitHub Issues & local drafts',
            )}
          </Text>
        </View>

        {/* 网络连通状态条（非阻塞） */}
        <GlassCard className="gap-2.5 p-4">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1 flex-row items-center gap-2">
              {checkingNetwork ? (
                <ActivityIndicator size="small" color={c.accent} />
              ) : (
                <View
                  className={cx(
                    'h-2.5 w-2.5 rounded-full',
                    isOnline ? 'bg-balanced' : 'bg-too-sweet',
                  )}
                />
              )}
              <Text
                className={cx(
                  'flex-1 text-[12px] font-semibold',
                  checkingNetwork
                    ? 'text-muted'
                    : isOnline
                      ? 'text-balanced'
                      : 'text-too-sweet',
                )}
              >
                {checkingNetwork
                  ? tr('正在检测网络连通性…', 'Checking connectivity…')
                  : isOnline
                    ? customEndpoint
                      ? tr('在线 · 将提交至自建反馈接口', 'Online · Submits to custom endpoint')
                      : tr('在线 · 将打开 GitHub Issue 预填页面', 'Online · Opens prefilled GitHub Issue')
                    : tr('离线 / 断网状态 · 可存为本地草稿或复制报告', 'Offline · Save as local draft or copy report')}
              </Text>
            </View>

            <PressableRow
              onPress={() => void refreshConnectivity()}
              testID="feedback-recheck-network"
              accessibilityRole="button"
              accessibilityLabel={tr('重新检测网络状态', 'Recheck connectivity')}
              className="min-h-[48px] items-center justify-center rounded-xl border border-veil/15 bg-veil/[0.04] px-3.5"
            >
              <Text className="text-[12px] font-semibold text-soft">{tr('重测网络', 'Recheck')}</Text>
            </PressableRow>
          </View>
        </GlassCard>

        {/* 顶部分类切换：Bug 反馈 / 功能需求 / 数据纠错 */}
        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-muted">{tr('反馈类型', 'Category')}</Text>
          <View className="flex-row gap-2">
            {FEEDBACK_CATEGORY_ORDER.map((cat) => {
              const meta = FEEDBACK_CATEGORY_META[cat];
              const active = category === cat;
              return (
                <PressableRow
                  key={cat}
                  onPress={() => setCategory(cat)}
                  testID={`feedback-cat-${cat}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={cx(
                    'min-h-[48px] flex-1 items-center justify-center rounded-xl border px-2',
                    active
                      ? 'border-accent/70 bg-accent/[0.14]'
                      : 'border-veil/10 bg-surface',
                  )}
                >
                  <Text
                    className={cx(
                      'text-[12px] font-bold',
                      active ? 'text-accent' : 'text-muted',
                    )}
                    numberOfLines={1}
                  >
                    {isEn ? meta.labelEn : meta.labelZh}
                  </Text>
                </PressableRow>
              );
            })}
          </View>
        </View>

        {/* 表单输入卡片 */}
        <GlassCard className="gap-4">
          <View className="gap-1.5">
            <Text className="text-[12px] font-semibold text-soft">{tr('标题', 'Title')}</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder={isEn ? categoryMeta.titlePlaceholderEn : categoryMeta.titlePlaceholder}
              placeholderTextColor={c.faint}
              selectionColor={c.accent}
              testID="feedback-title-input"
              className="min-h-[48px] rounded-xl border border-veil/15 bg-veil/[0.03] px-3.5 py-2.5 text-[14px] text-ink"
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-[12px] font-semibold text-soft">{tr('详细描述', 'Description')}</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              multiline
              textAlignVertical="top"
              placeholder={
                isEn ? categoryMeta.descriptionPlaceholderEn : categoryMeta.descriptionPlaceholder
              }
              placeholderTextColor={c.faint}
              selectionColor={c.accent}
              testID="feedback-description-input"
              className="min-h-[148px] rounded-xl border border-veil/15 bg-veil/[0.03] px-3.5 py-3 text-[14px] leading-5 text-ink"
            />
          </View>

          <DashedLine />

          {/* 脱敏环境诊断信息开关与字段预览 */}
          <View className="gap-2.5">
            <PressableRow
              onPress={() => setIncludeDiagnostics((v) => !v)}
              testID="feedback-diagnostics-toggle"
              accessibilityRole="switch"
              accessibilityState={{ checked: includeDiagnostics }}
              accessibilityLabel={tr('附加脱敏环境诊断信息', 'Attach sanitized environment diagnostics')}
              className="min-h-[48px] flex-row items-center justify-between gap-3 rounded-xl border border-veil/10 bg-veil/[0.02] px-3.5 py-2"
            >
              <View className="flex-1 gap-0.5">
                <Text className="text-[13px] font-semibold text-ink">
                  {tr('附加脱敏环境诊断信息', 'Attach Sanitized Diagnostics')}
                </Text>
                <Text className="text-[11px] text-dim">
                  {tr(
                    '仅附带版本号与系统标识，绝不包含配方/SOP/密钥',
                    'App version & OS info only — never recipes, SOPs, or API keys',
                  )}
                </Text>
              </View>
              <View
                className={cx(
                  'min-w-[60px] items-center justify-center rounded-full border px-2.5 py-1',
                  includeDiagnostics
                    ? 'border-balanced/60 bg-balanced/[0.16]'
                    : 'border-veil/15 bg-veil/[0.04]',
                )}
              >
                <Text
                  className={cx(
                    'text-[11px] font-bold',
                    includeDiagnostics ? 'text-balanced' : 'text-dim',
                  )}
                >
                  {includeDiagnostics ? tr('已开启', 'On') : tr('已关闭', 'Off')}
                </Text>
              </View>
            </PressableRow>

            <PressableRow
              onPress={() => setPreviewDiagnostics((v) => !v)}
              testID="feedback-diagnostics-preview-toggle"
              accessibilityRole="button"
              className="min-h-[48px] flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.02] px-3.5"
            >
              <Text className="text-[12px] font-semibold text-soft">
                {previewDiagnostics
                  ? tr('▾ 收起脱敏诊断字段预览', '▾ Hide sanitized fields')
                  : tr('▸ 预览将附带的脱敏字段', '▸ Preview sanitized fields')}
              </Text>
              <Mono className="text-[11px] text-dim">{tr('6 项', '6 fields')}</Mono>
            </PressableRow>

            {previewDiagnostics ? (
              <View className="gap-1.5 rounded-xl border border-veil/10 bg-bg p-3">
                <DiagnosticRow label="appVersion" value={diagnosticsPreview.appVersion} />
                <DiagnosticRow label="schemaVersion" value={diagnosticsPreview.schemaVersion} />
                <DiagnosticRow label="platform" value={diagnosticsPreview.platform} />
                <DiagnosticRow label="userAgent" value={diagnosticsPreview.userAgent} />
                <DiagnosticRow
                  label="isOnline"
                  value={diagnosticsPreview.isOnline ? 'true (online)' : 'false (offline)'}
                />
                <DiagnosticRow label="timestamp" value={diagnosticsPreview.timestamp} />
              </View>
            ) : null}
          </View>
        </GlassCard>

        {/* 状态反馈提示 / 兜底可复制框 */}
        {statusBanner ? (
          <View
            className={cx(
              'rounded-xl border px-3.5 py-3',
              statusBanner.tone === 'ok'
                ? 'border-balanced/45 bg-balanced/[0.10]'
                : statusBanner.tone === 'warn'
                  ? 'border-too-sweet/45 bg-too-sweet/[0.10]'
                  : 'border-too-sour/45 bg-too-sour/[0.10]',
            )}
          >
            <Text
              className={cx(
                'text-[12px] leading-5',
                statusBanner.tone === 'ok'
                  ? 'text-balanced'
                  : statusBanner.tone === 'warn'
                    ? 'text-too-sweet'
                    : 'text-too-sour',
              )}
            >
              {statusBanner.text}
            </Text>
          </View>
        ) : null}

        {fallbackMarkdown ? (
          <GlassCard className="gap-2 p-3.5">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-[12px] font-semibold text-soft">
                {tr('完整结构化 Markdown 报告', 'Full Structured Markdown Report')}
              </Text>
              <PressableRow
                onPress={() =>
                  void copyMarkdownWithFallback(
                    fallbackMarkdown,
                    tr('已复制完整 Markdown 报告。', 'Copied full Markdown report.'),
                  )
                }
                className="min-h-[48px] items-center justify-center rounded-xl border border-accent/45 bg-accent/[0.10] px-3.5"
              >
                <Text className="text-[12px] font-bold text-accent">{tr('再次复制', 'Copy Again')}</Text>
              </PressableRow>
            </View>
            <TextInput
              value={fallbackMarkdown}
              editable={false}
              multiline
              selectTextOnFocus
              className="max-h-[180px] rounded-xl border border-veil/10 bg-bg p-3 font-mono text-[11px] leading-4 text-muted"
            />
          </GlassCard>
        ) : null}

        {/* 本地离线草稿箱 */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Eyebrow>{tr('本地离线草稿', 'Offline Drafts')}</Eyebrow>
            <Mono className="text-[11px] text-dim">
              {tr(`${drafts.length} 条`, `${drafts.length} item${drafts.length === 1 ? '' : 's'}`)}
            </Mono>
          </View>

          {drafts.length === 0 ? (
            <Text className="text-[11px] leading-4 text-dim">
              {tr(
                '暂无暂存草稿。断网时点击下方「存为本地草稿」，联网后可一键拉起提交。',
                'No saved drafts. Save offline drafts below when disconnected and submit once back online.',
              )}
            </Text>
          ) : (
            <View className="gap-2.5">
              {drafts.map((draft) => {
                const meta = FEEDBACK_CATEGORY_META[draft.payload.category];
                const draftMd = offlineDraftFeedbackStore.buildShareableMarkdown(draft.payload);
                return (
                  <View
                    key={draft.id}
                    className="gap-2.5 rounded-xl border border-veil/10 bg-veil/[0.02] p-3"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="rounded-full border border-accent/40 bg-accent/[0.10] px-2.5 py-0.5">
                        <Text className="text-[10px] font-bold text-accent">
                          {isEn ? meta.labelEn : meta.labelZh}
                        </Text>
                      </View>
                      <Mono className="text-[10px] text-dim">
                        {draft.updatedAt.slice(0, 16).replace('T', ' ')}
                      </Mono>
                    </View>

                    <Text className="text-[14px] font-bold text-ink" numberOfLines={1}>
                      {draft.payload.title || tr('（无标题草稿）', '(Untitled Draft)')}
                    </Text>
                    {draft.payload.description ? (
                      <Text className="text-[11px] leading-4 text-muted" numberOfLines={2}>
                        {draft.payload.description}
                      </Text>
                    ) : null}

                    <View className="flex-row flex-wrap gap-2">
                      <PressableRow
                        onPress={() => void handleSubmitDraft(draft)}
                        disabled={submitting}
                        accessibilityRole="button"
                        className="min-h-[48px] flex-1 items-center justify-center rounded-xl border border-accent/45 bg-accent/[0.12] px-3"
                      >
                        <Text className="text-[12px] font-bold text-accent">
                          {tr('联网提交', 'Submit Online')}
                        </Text>
                      </PressableRow>

                      <PressableRow
                        onPress={() =>
                          void copyMarkdownWithFallback(
                            draftMd,
                            tr('已复制该草稿的 Markdown 内容。', 'Copied draft Markdown report.'),
                          )
                        }
                        accessibilityRole="button"
                        className="min-h-[48px] flex-1 items-center justify-center rounded-xl border border-veil/15 bg-veil/[0.04] px-3"
                      >
                        <Text className="text-[12px] font-semibold text-soft">
                          {tr('复制报告', 'Copy Report')}
                        </Text>
                      </PressableRow>
                    </View>

                    <View className="flex-row gap-2">
                      <PressableRow
                        onPress={() => handleLoadDraft(draft)}
                        accessibilityRole="button"
                        className="min-h-[48px] flex-1 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.02] px-3"
                      >
                        <Text className="text-[12px] text-muted">{tr('载入编辑', 'Load Draft')}</Text>
                      </PressableRow>

                      <PressableRow
                        onPress={() => void handleDeleteDraft(draft.id)}
                        accessibilityRole="button"
                        className="min-h-[48px] flex-1 items-center justify-center rounded-xl border border-too-sour/35 bg-too-sour/[0.06] px-3"
                      >
                        <Text className="text-[12px] text-too-sour">{tr('删除草稿', 'Delete')}</Text>
                      </PressableRow>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </GlassCard>
      </ScrollView>

      {/* 底部拇指操作区（48dp+ 热区，在线/离线自适应切换） */}
      <View className="gap-2 border-t border-veil/10 bg-surface px-5 py-3">
        {!isOnline && !checkingNetwork ? (
          <View className="rounded-xl border border-too-sweet/40 bg-too-sweet/[0.10] px-3 py-2">
            <Text className="text-[11px] font-semibold leading-4 text-too-sweet">
              {tr(
                '当前处于离线模式：无法直接跳转 GitHub，建议存为本地草稿或复制报告内容。',
                'Offline mode: cannot open GitHub directly. Save as local draft or copy the report.',
              )}
            </Text>
          </View>
        ) : null}

        {isOnline ? (
          <>
            <View style={glow(c.accent, 14, 0.35)}>
              <PressableRow
                onPress={() => void handleSubmitOnline()}
                disabled={submitting}
                testID="feedback-submit-online"
                accessibilityRole="button"
                accessibilityLabel={primaryOnlineLabel}
                className={cx(
                  'h-[52px] items-center justify-center rounded-2xl bg-accent',
                  submitting && 'opacity-60',
                )}
              >
                <Text className="text-[15px] font-bold text-on-accent">
                  {submitting ? tr('正在处理…', 'Submitting…') : primaryOnlineLabel}
                </Text>
              </PressableRow>
            </View>

            <View className="flex-row gap-2">
              <PressableRow
                onPress={() => void handleSaveDraft()}
                disabled={submitting}
                testID="feedback-save-draft"
                accessibilityRole="button"
                className="h-12 flex-1 items-center justify-center rounded-xl border border-veil/15 bg-veil/[0.04]"
              >
                <Text className="text-[12px] font-semibold text-soft">
                  {tr('存为本地草稿', 'Save Draft')}
                </Text>
              </PressableRow>

              <PressableRow
                onPress={() => void handleCopyReport()}
                disabled={submitting}
                testID="feedback-copy-markdown"
                accessibilityRole="button"
                className="h-12 flex-1 items-center justify-center rounded-xl border border-veil/15 bg-veil/[0.04]"
              >
                <Text className="text-[12px] font-semibold text-soft">
                  {tr('复制报告内容', 'Copy Report')}
                </Text>
              </PressableRow>
            </View>
          </>
        ) : (
          <View className="flex-row gap-2">
            <View className="flex-1" style={glow(c.accent, 14, 0.3)}>
              <PressableRow
                onPress={() => void handleSaveDraft()}
                disabled={submitting}
                testID="feedback-save-draft-offline"
                accessibilityRole="button"
                className="h-[52px] items-center justify-center rounded-2xl bg-accent"
              >
                <Text className="text-[14px] font-bold text-on-accent">
                  {tr('存为本地草稿', 'Save Draft')}
                </Text>
              </PressableRow>
            </View>

            <PressableRow
              onPress={() => void handleCopyReport()}
              disabled={submitting}
              testID="feedback-copy-markdown-offline"
              accessibilityRole="button"
              className="h-[52px] flex-1 items-center justify-center rounded-2xl border border-accent/55 bg-accent/[0.10]"
            >
              <Text className="text-[14px] font-bold text-accent">
                {tr('复制报告内容', 'Copy Report')}
              </Text>
            </PressableRow>
          </View>
        )}
      </View>
    </View>
  );
}

function DiagnosticRow({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <View className="flex-row items-start justify-between gap-3">
      <Mono className="text-[11px] text-dim">{label}</Mono>
      <Mono className="flex-1 text-right text-[11px] text-soft" numberOfLines={2}>
        {value}
      </Mono>
    </View>
  );
}
