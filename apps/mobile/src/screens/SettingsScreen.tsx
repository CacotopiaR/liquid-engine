/**
 * SettingsScreen —— Liquid Engine 吧台工作台设置页。
 *
 * 设计红线（03-bar-ui-tailwind.md / 04-android-native.md）：
 *   1. OLED 暗光低眩光配色（bg-bg / bg-surface / border-line），严禁暗色下弹刺眼白框。
 *   2. 全部交互热区严格 >= 48px（48dp，随 HMI 密度可升至 56px），控件间距 >= 8px。
 *   3. 离线优先：页面挂载零网络阻塞；版本检测仅在用户手动触发时请求 GitHub Releases API。
 *   4. 反馈入口复用已有脱敏反馈体系（6 字段白名单 + GitHub Issues + 离线草稿/复制兜底）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native';
import type {
  DisplayDensity,
  FontScalePreset,
  HmiSettings,
  KeepScreenOnPolicy,
  LegalDocumentId,
  SettingsState,
  ThemePreference,
  VersionCheckResult,
} from '@liquid/types';
import { useSettingsStore } from '@liquid/state';
import { triggerHaptic } from '../native/barNative';
import {
  feedbackService,
  getAppVersionInfo,
  hmiControllerService,
  legalDocumentService,
  settingsStorageService,
  versionCheckService,
} from '../services/settings';
import {
  useHmiMetrics,
  useSpacing,
  useTheme,
  useThemeColors,
  useTypography,
} from '../theme/ThemeProvider';
import { BackBar } from '../ui/BackBar';
import { cx, DashedLine, Eyebrow, GlassCard, Mono, PressableRow } from '../ui/liquid';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  sub: string;
}> = [
  { value: 'system', label: '跟随系统', sub: '自动同步设备外观' },
  { value: 'dark', label: '暗色工作台', sub: 'OLED 低眩光（推荐）' },
  { value: 'light', label: '浅色日间', sub: '暖石纸面高对比' },
];

const KEEP_AWAKE_OPTIONS: ReadonlyArray<{
  value: KeepScreenOnPolicy;
  label: string;
  sub: string;
}> = [
  { value: 'auto', label: '自动', sub: '仅 SOP / 备料页常亮' },
  { value: 'always', label: '始终常亮', sub: '前台工作台全程防息屏' },
  { value: 'off', label: '关闭', sub: '遵循系统息屏省电' },
];

const DENSITY_OPTIONS: ReadonlyArray<{
  value: DisplayDensity;
  label: string;
  sub: string;
}> = [
  { value: 'compact', label: '紧凑', sub: '高信息量' },
  { value: 'comfortable', label: '舒适', sub: '默认平衡' },
  { value: 'relaxed', label: '宽松', sub: '大间距防误触' },
];

const FONT_SCALE_OPTIONS: ReadonlyArray<{
  value: FontScalePreset;
  label: string;
  ratio: string;
}> = [
  { value: 'sm', label: '小', ratio: '92%' },
  { value: 'md', label: '标准', ratio: '100%' },
  { value: 'lg', label: '大', ratio: '112%' },
  { value: 'xl', label: '特大', ratio: '124%' },
];

function formatCheckedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function SettingsScreen({
  backLabel,
  onBack,
  onOpenFeedback,
  onOpenLegal,
  onRegisterBack,
}: {
  backLabel: string;
  onBack: () => void;
  onOpenFeedback: () => void;
  onOpenLegal: (docId: LegalDocumentId) => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const { mode, preference, setPreference } = useTheme();
  const hmiMetrics = useHmiMetrics();
  const type = useTypography();
  const sp = useSpacing();

  const settings = useSettingsStore((s) => s.settings);
  const updateHmi = useSettingsStore((s) => s.updateHmi);
  const resetSettings = useSettingsStore((s) => s.resetSettings);

  const versionInfo = useMemo(() => getAppVersionInfo(), []);
  const legalDocs = useMemo(() => legalDocumentService.listDocuments(), []);

  const [checkingVersion, setCheckingVersion] = useState(false);
  const [versionResult, setVersionResult] = useState<VersionCheckResult | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (confirmingReset) {
        setConfirmingReset(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, confirmingReset]);

  // 离线读取缓存的版本检测记录与离线反馈草稿数（不发起网络请求）
  useEffect(() => {
    void versionCheckService.getCachedCheckResult().then((cached) => {
      if (mountedRef.current && cached) {
        setVersionResult(cached);
      }
    });
    void feedbackService.listDrafts().then((drafts) => {
      if (mountedRef.current) {
        setDraftCount(drafts.length);
      }
    });
  }, []);

  const mirrorWebIfNeeded = useCallback((updated: SettingsState) => {
    if (Platform.OS === 'web') {
      void settingsStorageService.save(updated).catch(() => undefined);
    }
  }, []);

  const handleSelectTheme = useCallback(
    (next: ThemePreference) => {
      setPreference(next);
      triggerHaptic('tap');
    },
    [setPreference],
  );

  const handleUpdateHmi = useCallback(
    (patch: Partial<HmiSettings>) => {
      void updateHmi(patch).then((updated) => {
        mirrorWebIfNeeded(updated);
      });
      if (patch.hapticsEnabled === true) {
        hmiControllerService.setHapticsEnabled(true);
        hmiControllerService.triggerPreviewHaptic('tap');
      } else if (patch.hapticsEnabled === undefined) {
        triggerHaptic('tap');
      }
    },
    [mirrorWebIfNeeded, updateHmi],
  );

  const handleCheckVersion = useCallback(async () => {
    if (checkingVersion) return;
    setCheckingVersion(true);
    setNotice(null);
    triggerHaptic('tap');
    const result = await versionCheckService.checkForUpdate({ forceRefresh: true });
    if (!mountedRef.current) return;
    setVersionResult(result);
    setCheckingVersion(false);
    if (result.status === 'update_available') {
      triggerHaptic('step_done');
    } else if (result.status === 'offline' || result.status === 'error') {
      triggerHaptic('warning');
    }
  }, [checkingVersion]);

  const handleOpenRelease = useCallback(async () => {
    triggerHaptic('tap');
    const ok = await versionCheckService.openReleasePage(versionResult?.releaseUrl);
    if (!ok && mountedRef.current) {
      setNotice('未能拉起外部浏览器，请手动访问 github.com/CacotopiaR/liquid-engine/releases');
    }
  }, [versionResult?.releaseUrl]);

  const handleResetDefaults = useCallback(async () => {
    const defaults = await resetSettings();
    mirrorWebIfNeeded(defaults);
    setConfirmingReset(false);
    setNotice('已恢复默认设置（暗色工作台 · 自动屏幕常亮 · 标准字号）。');
    triggerHaptic('step_done');
  }, [mirrorWebIfNeeded, resetSettings]);

  const versionBadgeTone = useMemo(() => {
    if (!versionResult) return c.muted;
    switch (versionResult.status) {
      case 'update_available':
        return c.accent;
      case 'up_to_date':
      case 'ahead_of_release':
        return c.balanced;
      case 'offline':
      case 'rate_limited':
        return c.tooSweet;
      case 'error':
        return c.tooSour;
    }
  }, [c, versionResult]);

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{
        paddingHorizontal: sp.lg,
        paddingTop: sp.lg,
        paddingBottom: 56,
        gap: sp.md + 2,
      }}
    >
      <BackBar
        label={backLabel || '返回'}
        title={`v${versionInfo.version}${versionInfo.buildCode ? ` · Build ${versionInfo.buildCode}` : ''}`}
        onBack={onBack}
      />

      {/* 页面标题 */}
      <View className="gap-1">
        <Eyebrow>Liquid Engine · Settings</Eyebrow>
        <Text
          className="font-bold tracking-tight text-ink"
          style={{ fontSize: type.title + 2 }}
        >
          工作台设置
        </Text>
        <Text className="text-muted" style={{ fontSize: type.caption, lineHeight: type.caption + 6 }}>
          离线偏好与吧台交互参数均即时保存在本机，永不随配方备份外泄。
        </Text>
      </View>

      {notice ? (
        <View
          className="rounded-xl border border-accent/40 bg-accent/10"
          style={{ paddingHorizontal: sp.md, paddingVertical: sp.sm + 2 }}
        >
          <Text className="text-ink" style={{ fontSize: type.caption, lineHeight: type.caption + 6 }}>
            {notice}
          </Text>
        </View>
      ) : null}

      {/* 1. 显示模式 */}
      <GlassCard testID="settings-section-theme">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Eyebrow>Display Mode</Eyebrow>
              <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
                显示模式
              </Text>
            </View>
            <Text className="text-muted" style={{ fontSize: type.caption - 1 }}>
              当前生效：{mode === 'dark' ? '暗色工作台' : '浅色日间'}
            </Text>
          </View>

          <View className="gap-2">
            {THEME_OPTIONS.map((opt) => {
              const active = preference === opt.value;
              return (
                <PressableRow
                  key={opt.value}
                  onPress={() => handleSelectTheme(opt.value)}
                  testID={`settings-theme-${opt.value}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  style={{ minHeight: hmiMetrics.minTouchTargetPx, paddingHorizontal: sp.md, paddingVertical: sp.sm + 2 }}
                  className={cx(
                    'flex-row items-center justify-between gap-2 rounded-xl border',
                    active ? 'border-accent bg-accent/15' : 'border-line bg-surface-2',
                  )}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text
                      className={cx('font-semibold', active ? 'text-accent' : 'text-ink')}
                      style={{ fontSize: type.body - 1 }}
                    >
                      {opt.label}
                    </Text>
                    <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                      {opt.sub}
                    </Text>
                  </View>
                  <View
                    className={cx(
                      'h-5 w-5 items-center justify-center rounded-full border',
                      active ? 'border-accent bg-accent' : 'border-line bg-transparent',
                    )}
                  >
                    {active ? (
                      <Text className="text-[11px] font-bold text-on-accent">✓</Text>
                    ) : null}
                  </View>
                </PressableRow>
              );
            })}
          </View>
        </View>
      </GlassCard>

      {/* 2. 人机交互（HMI） */}
      <GlassCard testID="settings-section-hmi">
        <View className="gap-4">
          <View className="gap-0.5">
            <Eyebrow>Bar HMI Controls</Eyebrow>
            <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
              人机交互与吧台适配
            </Text>
          </View>

          {/* 屏幕常亮策略 */}
          <View className="gap-2">
            <View className="gap-0.5">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                屏幕常亮（WakeLock）
              </Text>
              <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                防止吧台备料称重中途息屏；切至后台自动释放省电
              </Text>
            </View>
            <View className="flex-row gap-2">
              {KEEP_AWAKE_OPTIONS.map((opt) => {
                const active = settings.hmi.keepScreenOn === opt.value;
                return (
                  <PressableRow
                    key={opt.value}
                    onPress={() => handleUpdateHmi({ keepScreenOn: opt.value })}
                    testID={`settings-wakelock-${opt.value}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                    className={cx(
                      'min-w-0 flex-1 items-center justify-center rounded-xl border px-2 py-2',
                      active ? 'border-accent bg-accent/15' : 'border-line bg-surface-2',
                    )}
                  >
                    <Text
                      className={cx('font-semibold', active ? 'text-accent' : 'text-ink')}
                      style={{ fontSize: type.caption }}
                      numberOfLines={1}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      className="mt-0.5 text-center text-dim"
                      style={{ fontSize: Math.max(10, type.caption - 3) }}
                      numberOfLines={1}
                    >
                      {opt.sub}
                    </Text>
                  </PressableRow>
                );
              })}
            </View>
          </View>

          <DashedLine />

          {/* 触觉反馈 */}
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                触觉震动反馈（Haptics）
              </Text>
              <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                SOP 倒计时结束、称重勾选与絮凝警报短促震动
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <PressableRow
                onPress={() => {
                  if (!settings.hmi.hapticsEnabled) return;
                  hmiControllerService.triggerPreviewHaptic('step_done');
                }}
                disabled={!settings.hmi.hapticsEnabled}
                testID="settings-haptics-test"
                accessibilityRole="button"
                accessibilityLabel="试震一次"
                style={{ minHeight: hmiMetrics.minTouchTargetPx, minWidth: 56 }}
                className={cx(
                  'items-center justify-center rounded-xl border px-3',
                  settings.hmi.hapticsEnabled
                    ? 'border-line bg-surface-2'
                    : 'border-line/50 bg-surface-2/40 opacity-50',
                )}
              >
                <Text className="font-semibold text-soft" style={{ fontSize: type.caption - 1 }}>
                  试震
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() =>
                  handleUpdateHmi({ hapticsEnabled: !settings.hmi.hapticsEnabled })
                }
                testID="settings-haptics-toggle"
                accessibilityRole="switch"
                accessibilityState={{ checked: settings.hmi.hapticsEnabled }}
                style={{ minHeight: hmiMetrics.minTouchTargetPx, minWidth: 72 }}
                className={cx(
                  'items-center justify-center rounded-xl border px-3',
                  settings.hmi.hapticsEnabled
                    ? 'border-accent bg-accent'
                    : 'border-line bg-surface-2',
                )}
              >
                <Text
                  className={cx(
                    'font-bold',
                    settings.hmi.hapticsEnabled ? 'text-on-accent' : 'text-dim',
                  )}
                  style={{ fontSize: type.caption }}
                >
                  {settings.hmi.hapticsEnabled ? '已开启' : '已关闭'}
                </Text>
              </PressableRow>
            </View>
          </View>

          <DashedLine />

          {/* 显示密度 */}
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                信息显示密度
              </Text>
              <Mono className="text-dim" style={{ fontSize: type.caption - 1 }}>
                热区 ≥ {hmiMetrics.minTouchTargetPx}dp
              </Mono>
            </View>
            <View className="flex-row gap-2">
              {DENSITY_OPTIONS.map((opt) => {
                const active = settings.hmi.density === opt.value;
                return (
                  <PressableRow
                    key={opt.value}
                    onPress={() => handleUpdateHmi({ density: opt.value })}
                    testID={`settings-density-${opt.value}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                    className={cx(
                      'min-w-0 flex-1 items-center justify-center rounded-xl border px-2 py-2',
                      active ? 'border-accent bg-accent/15' : 'border-line bg-surface-2',
                    )}
                  >
                    <Text
                      className={cx('font-semibold', active ? 'text-accent' : 'text-ink')}
                      style={{ fontSize: type.caption }}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      className="mt-0.5 text-dim"
                      style={{ fontSize: Math.max(10, type.caption - 3) }}
                    >
                      {opt.sub}
                    </Text>
                  </PressableRow>
                );
              })}
            </View>
          </View>

          <DashedLine />

          {/* 字号缩放 */}
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                吧台字号缩放
              </Text>
              <Mono className="text-accent" style={{ fontSize: type.caption - 1 }}>
                正文 {type.body}pt · 读数 {type.metricSm}pt
              </Mono>
            </View>
            <View className="flex-row gap-2">
              {FONT_SCALE_OPTIONS.map((opt) => {
                const active = settings.hmi.fontScale === opt.value;
                return (
                  <PressableRow
                    key={opt.value}
                    onPress={() => handleUpdateHmi({ fontScale: opt.value })}
                    testID={`settings-font-${opt.value}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                    className={cx(
                      'min-w-0 flex-1 items-center justify-center rounded-xl border px-1.5 py-2',
                      active ? 'border-accent bg-accent/15' : 'border-line bg-surface-2',
                    )}
                  >
                    <Text
                      className={cx('font-semibold', active ? 'text-accent' : 'text-ink')}
                      style={{ fontSize: type.caption }}
                    >
                      {opt.label}
                    </Text>
                    <Mono
                      className="mt-0.5 text-dim"
                      style={{ fontSize: Math.max(10, type.caption - 3) }}
                    >
                      {opt.ratio}
                    </Mono>
                  </PressableRow>
                );
              })}
            </View>

            {/* 1-1.5m 实时字号与等宽数值校对条 */}
            <View
              className="flex-row items-center justify-between rounded-xl border border-line bg-surface-2"
              style={{ paddingHorizontal: sp.md, paddingVertical: sp.sm + 2 }}
            >
              <Text className="text-soft" style={{ fontSize: type.body }}>
                Negroni 预调称重示例
              </Text>
              <Mono className="font-bold text-accent" style={{ fontSize: type.metricSm }}>
                26.8% · 120g
              </Mono>
            </View>
          </View>
        </View>
      </GlassCard>

      {/* 3. 程序版本检测 */}
      <GlassCard testID="settings-section-version">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Eyebrow>Version & Releases</Eyebrow>
              <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
                程序版本检测
              </Text>
            </View>
            <View className="rounded-lg border border-line bg-surface-2 px-2.5 py-1">
              <Mono className="font-semibold text-accent" style={{ fontSize: type.caption }}>
                v{versionInfo.version}
              </Mono>
            </View>
          </View>

          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text className="text-muted" style={{ fontSize: type.caption }}>
              平台：{versionInfo.platform.toUpperCase()}
              {versionInfo.buildCode ? ` · Build ${versionInfo.buildCode}` : ''}
            </Text>
            {versionResult ? (
              <Mono className="text-dim" style={{ fontSize: type.caption - 1 }}>
                检测于 {formatCheckedAt(versionResult.checkedAt)}
                {versionResult.fromCache ? '（缓存）' : ''}
              </Mono>
            ) : null}
          </View>

          {versionResult ? (
            <View
              className="gap-1.5 rounded-xl border bg-surface-2"
              style={{
                borderColor: versionBadgeTone,
                paddingHorizontal: sp.md,
                paddingVertical: sp.sm + 2,
              }}
            >
              <Text
                className="font-semibold"
                style={{ color: versionBadgeTone, fontSize: type.caption }}
              >
                {versionResult.message}
              </Text>
              {versionResult.releaseNotes ? (
                <Text
                  className="text-muted"
                  style={{ fontSize: type.caption - 1, lineHeight: type.caption + 5 }}
                  numberOfLines={4}
                >
                  {versionResult.releaseNotes}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View className="flex-row gap-2">
            <PressableRow
              onPress={() => void handleCheckVersion()}
              disabled={checkingVersion}
              testID="settings-check-version"
              accessibilityRole="button"
              style={{ minHeight: hmiMetrics.minTouchTargetPx }}
              className="min-w-0 flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-accent px-3"
            >
              {checkingVersion ? (
                <ActivityIndicator size="small" color={c.onAccent} />
              ) : null}
              <Text
                className="font-bold text-on-accent"
                style={{ fontSize: type.body - 1 }}
                numberOfLines={1}
              >
                {checkingVersion ? '正在比对 GitHub Releases…' : '检测新版本'}
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => void handleOpenRelease()}
              testID="settings-open-releases"
              accessibilityRole="button"
              style={{ minHeight: hmiMetrics.minTouchTargetPx }}
              className="shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 px-3.5"
            >
              <Text className="font-semibold text-soft" style={{ fontSize: type.caption }}>
                Releases ↗
              </Text>
            </PressableRow>
          </View>
        </View>
      </GlassCard>

      {/* 4. Bug 反馈与意见建议 */}
      <GlassCard testID="settings-section-feedback">
        <View className="gap-3">
          <View className="gap-0.5">
            <Eyebrow>Feedback & Diagnostics</Eyebrow>
            <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
              Bug 反馈与意见建议
            </Text>
            <Text className="text-muted" style={{ fontSize: type.caption, lineHeight: type.caption + 5 }}>
              支持 Bug / 功能需求 / 数据纠错分类提交、6 项严格脱敏诊断信息、GitHub Issues 一键跳转及离线草稿与剪贴板兜底。
            </Text>
          </View>

          <PressableRow
            onPress={() => {
              triggerHaptic('tap');
              onOpenFeedback();
            }}
            testID="settings-open-feedback"
            accessibilityRole="button"
            style={{ minHeight: hmiMetrics.minTouchTargetPx, paddingHorizontal: sp.md }}
            className="flex-row items-center justify-between gap-2 rounded-xl border border-line bg-surface-2"
          >
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Text className="font-semibold text-ink" style={{ fontSize: type.body - 1 }}>
                前往反馈与建议中心
              </Text>
              {draftCount > 0 ? (
                <View className="rounded-full bg-accent/20 px-2 py-0.5">
                  <Mono className="font-semibold text-accent" style={{ fontSize: type.caption - 2 }}>
                    {draftCount} 条离线草稿
                  </Mono>
                </View>
              ) : null}
            </View>
            <Text className="text-accent" style={{ fontSize: type.body }}>
              ›
            </Text>
          </PressableRow>
        </View>
      </GlassCard>

      {/* 5. 使用协议、隐私政策与开源许可 */}
      <GlassCard testID="settings-section-legal">
        <View className="gap-3">
          <View className="gap-0.5">
            <Eyebrow>Legal & Open Source</Eyebrow>
            <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
              使用协议、隐私与开源许可
            </Text>
          </View>

          <View className="gap-2">
            {legalDocs.map((doc) => (
              <PressableRow
                key={doc.id}
                onPress={() => {
                  triggerHaptic('tap');
                  onOpenLegal(doc.id);
                }}
                testID={`settings-legal-${doc.id}`}
                accessibilityRole="button"
                style={{
                  minHeight: hmiMetrics.minTouchTargetPx,
                  paddingHorizontal: sp.md,
                  paddingVertical: sp.sm + 2,
                }}
                className="flex-row items-center justify-between gap-2 rounded-xl border border-line bg-surface-2"
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="font-semibold text-ink" style={{ fontSize: type.body - 1 }}>
                    {doc.title}
                  </Text>
                  <Text
                    className="text-dim"
                    style={{ fontSize: type.caption - 1 }}
                    numberOfLines={1}
                  >
                    {doc.subtitle}
                  </Text>
                </View>
                <Text className="text-accent" style={{ fontSize: type.body }}>
                  ›
                </Text>
              </PressableRow>
            ))}
          </View>
        </View>
      </GlassCard>

      {/* 6. 恢复默认设置（内联确认，暗色模式零白框弹窗） */}
      <GlassCard testID="settings-section-reset">
        {!confirmingReset ? (
          <PressableRow
            onPress={() => {
              triggerHaptic('warning');
              setConfirmingReset(true);
            }}
            testID="settings-reset-trigger"
            accessibilityRole="button"
            style={{ minHeight: hmiMetrics.minTouchTargetPx }}
            className="items-center justify-center rounded-xl border border-too-sour/40 bg-too-sour/10 px-4"
          >
            <Text className="font-semibold text-too-sour" style={{ fontSize: type.body - 1 }}>
              恢复默认设置
            </Text>
          </PressableRow>
        ) : (
          <View className="gap-3">
            <Text className="font-semibold text-ink" style={{ fontSize: type.body - 1 }}>
              确认将主题与全部 HMI 设置恢复默认值？
            </Text>
            <Text className="text-muted" style={{ fontSize: type.caption }}>
              此操作仅重置外观与交互偏好，绝不影响配方库、原料库、SOP 或本地快照。
            </Text>
            <View className="flex-row gap-2">
              <PressableRow
                onPress={() => setConfirmingReset(false)}
                testID="settings-reset-cancel"
                accessibilityRole="button"
                style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                className="min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3"
              >
                <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                  取消
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() => void handleResetDefaults()}
                testID="settings-reset-confirm"
                accessibilityRole="button"
                style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                className="min-w-0 flex-1 items-center justify-center rounded-xl bg-too-sour px-3"
              >
                <Text className="font-bold text-white" style={{ fontSize: type.body - 1 }}>
                  确认重置
                </Text>
              </PressableRow>
            </View>
          </View>
        )}
      </GlassCard>
    </ScrollView>
  );
}
