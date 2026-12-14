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
  LanguagePreference,
  LegalDocumentId,
  SettingsState,
  ThemePreference,
  VersionCheckResult,
} from '@liquid/types';
import { useSettingsStore } from '@liquid/state';
import { useI18n } from '../i18n';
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
  labelZh: string;
  labelEn: string;
  subZh: string;
  subEn: string;
}> = [
  {
    value: 'system',
    labelZh: '跟随系统',
    labelEn: 'Follow System',
    subZh: '自动同步设备外观',
    subEn: 'Match device appearance automatically',
  },
  {
    value: 'dark',
    labelZh: '暗色工作台',
    labelEn: 'Dark Workbench',
    subZh: 'OLED 低眩光（推荐）',
    subEn: 'Low-glare OLED bar mode (Recommended)',
  },
  {
    value: 'light',
    labelZh: '浅色日间',
    labelEn: 'Daylight Mode',
    subZh: '暖羊皮纸低眩光配色',
    subEn: 'Warm low-glare parchment daylight palette',
  },
];

const KEEP_AWAKE_OPTIONS: ReadonlyArray<{
  value: KeepScreenOnPolicy;
  labelZh: string;
  labelEn: string;
  subZh: string;
  subEn: string;
}> = [
  {
    value: 'auto',
    labelZh: '自动',
    labelEn: 'Auto',
    subZh: '仅 SOP / 备料页常亮',
    subEn: 'SOP & Batch only',
  },
  {
    value: 'always',
    labelZh: '始终常亮',
    labelEn: 'Always On',
    subZh: '前台工作台全程防息屏',
    subEn: 'Keep on in foreground',
  },
  {
    value: 'off',
    labelZh: '关闭',
    labelEn: 'Off',
    subZh: '遵循系统息屏省电',
    subEn: 'Use system timeout',
  },
];

const DENSITY_OPTIONS: ReadonlyArray<{
  value: DisplayDensity;
  labelZh: string;
  labelEn: string;
  subZh: string;
  subEn: string;
}> = [
  {
    value: 'compact',
    labelZh: '紧凑',
    labelEn: 'Compact',
    subZh: '高信息量',
    subEn: 'More info',
  },
  {
    value: 'comfortable',
    labelZh: '舒适',
    labelEn: 'Comfortable',
    subZh: '默认平衡',
    subEn: 'Balanced',
  },
  {
    value: 'relaxed',
    labelZh: '宽松',
    labelEn: 'Relaxed',
    subZh: '大间距防误触',
    subEn: 'Extra space',
  },
];

const FONT_SCALE_OPTIONS: ReadonlyArray<{
  value: FontScalePreset;
  labelZh: string;
  labelEn: string;
  ratio: string;
}> = [
  { value: 'sm', labelZh: '小', labelEn: 'S', ratio: '92%' },
  { value: 'md', labelZh: '标准', labelEn: 'M', ratio: '100%' },
  { value: 'lg', labelZh: '大', labelEn: 'L', ratio: '112%' },
  { value: 'xl', labelZh: '特大', labelEn: 'XL', ratio: '124%' },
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
  const {
    locale,
    preference: langPreference,
    systemLocale,
    systemLocaleTag,
    setPreference: setLanguagePreference,
    tr,
  } = useI18n();
  const hmiMetrics = useHmiMetrics();
  const type = useTypography();
  const sp = useSpacing();

  const settings = useSettingsStore((s) => s.settings);
  const updateHmi = useSettingsStore((s) => s.updateHmi);
  const resetSettings = useSettingsStore((s) => s.resetSettings);

  const versionInfo = useMemo(() => getAppVersionInfo(), []);
  const legalDocs = useMemo(() => legalDocumentService.listDocuments(locale), [locale]);

  const languageOptions = useMemo<
    ReadonlyArray<{ value: LanguagePreference; label: string; sub: string }>
  >(() => {
    const detectedName =
      systemLocale === 'zh'
        ? tr('简体中文', 'Simplified Chinese')
        : tr('English（英文）', 'English');
    const tagSuffix = systemLocaleTag ? ` (${systemLocaleTag})` : '';
    return [
      {
        value: 'system',
        label: tr('跟随系统环境', 'Follow System'),
        sub: tr(
          `默认自动识别当前环境：${detectedName}${tagSuffix}`,
          `Auto-detected from device: ${detectedName}${tagSuffix}`,
        ),
      },
      {
        value: 'zh',
        label: '简体中文',
        sub: tr('中文专业调酒界面与术语', 'Simplified Chinese interface'),
      },
      {
        value: 'en',
        label: 'English',
        sub: tr('完整英文界面与国际吧台术语', 'Full English bar workbench interface'),
      },
    ];
  }, [systemLocale, systemLocaleTag, tr]);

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
    void versionCheckService.getCachedCheckResult(locale).then((cached) => {
      if (mountedRef.current && cached) {
        setVersionResult(cached);
      }
    });
    void feedbackService.listDrafts().then((drafts) => {
      if (mountedRef.current) {
        setDraftCount(drafts.length);
      }
    });
  }, [locale]);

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

  const handleSelectLanguage = useCallback(
    (next: LanguagePreference) => {
      setLanguagePreference(next);
      triggerHaptic('tap');
    },
    [setLanguagePreference],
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
    const result = await versionCheckService.checkForUpdate({ forceRefresh: true, locale });
    if (!mountedRef.current) return;
    setVersionResult(result);
    setCheckingVersion(false);
    if (result.status === 'update_available') {
      triggerHaptic('step_done');
    } else if (result.status === 'offline' || result.status === 'error') {
      triggerHaptic('warning');
    }
  }, [checkingVersion, locale]);

  const handleOpenRelease = useCallback(async () => {
    triggerHaptic('tap');
    const ok = await versionCheckService.openReleasePage(versionResult?.releaseUrl);
    if (!ok && mountedRef.current) {
      setNotice(
        tr(
          '未能拉起外部浏览器，请手动访问 github.com/CacotopiaR/liquid-engine/releases',
          'Could not open browser. Visit github.com/CacotopiaR/liquid-engine/releases manually.',
        ),
      );
    }
  }, [tr, versionResult?.releaseUrl]);

  const handleResetDefaults = useCallback(async () => {
    const defaults = await resetSettings();
    mirrorWebIfNeeded(defaults);
    setConfirmingReset(false);
    setNotice(
      tr(
        '已恢复默认设置（暗色工作台 · 跟随系统语言 · 自动屏幕常亮 · 标准字号）。',
        'Defaults restored (Dark Workbench · Follow System Language · Auto WakeLock · Standard Font).',
      ),
    );
    triggerHaptic('step_done');
  }, [mirrorWebIfNeeded, resetSettings, tr]);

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
        label={backLabel || tr('返回', 'Back')}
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
          {tr('工作台设置', 'Workbench Settings')}
        </Text>
        <Text className="text-muted" style={{ fontSize: type.caption, lineHeight: type.caption + 6 }}>
          {tr(
            '离线偏好与吧台交互参数均即时保存在本机，永不随配方备份外泄。',
            'Offline preferences and bar HMI controls are saved locally and never included in library exports.',
          )}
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
                {tr('显示模式', 'Display Mode')}
              </Text>
            </View>
            <Text className="text-muted" style={{ fontSize: type.caption - 1 }}>
              {tr('当前生效：', 'Active: ')}
              {mode === 'dark'
                ? tr('暗色工作台', 'Dark Workbench')
                : tr('浅色日间', 'Daylight Mode')}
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
                      {tr(opt.labelZh, opt.labelEn)}
                    </Text>
                    <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                      {tr(opt.subZh, opt.subEn)}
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

      {/* 1.5. 界面语言 */}
      <GlassCard testID="settings-section-language">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Eyebrow>Language</Eyebrow>
              <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
                {tr('界面语言', 'Language')}
              </Text>
            </View>
            <Text className="text-muted" style={{ fontSize: type.caption - 1 }}>
              {tr('当前生效：', 'Active: ')}
              {locale === 'zh' ? '简体中文' : 'English'}
            </Text>
          </View>

          <View className="gap-2">
            {languageOptions.map((opt) => {
              const active = langPreference === opt.value;
              return (
                <PressableRow
                  key={opt.value}
                  onPress={() => handleSelectLanguage(opt.value)}
                  testID={`settings-language-${opt.value}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  style={{
                    minHeight: hmiMetrics.minTouchTargetPx,
                    paddingHorizontal: sp.md,
                    paddingVertical: sp.sm + 2,
                  }}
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
              {tr('人机交互与吧台适配', 'Bar HMI & Ergonomics')}
            </Text>
          </View>

          {/* 屏幕常亮策略 */}
          <View className="gap-2">
            <View className="gap-0.5">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                {tr('屏幕常亮（WakeLock）', 'Keep Screen On (WakeLock)')}
              </Text>
              <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                {tr(
                  '防止吧台备料称重中途息屏；切至后台自动释放省电',
                  'Prevents dimming during prep & weighing; automatically releases in background',
                )}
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
                      {tr(opt.labelZh, opt.labelEn)}
                    </Text>
                    <Text
                      className="mt-0.5 text-center text-dim"
                      style={{ fontSize: Math.max(10, type.caption - 3) }}
                      numberOfLines={1}
                    >
                      {tr(opt.subZh, opt.subEn)}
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
                {tr('触觉震动反馈（Haptics）', 'Haptic Feedback')}
              </Text>
              <Text className="text-dim" style={{ fontSize: type.caption - 1 }}>
                {tr(
                  'SOP 倒计时结束、称重勾选与絮凝警报短促震动',
                  'Short pulse on SOP timers, weighing ticks, and curdling alerts',
                )}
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
                accessibilityLabel={tr('试震一次', 'Test haptic pulse')}
                style={{ minHeight: hmiMetrics.minTouchTargetPx, minWidth: 56 }}
                className={cx(
                  'items-center justify-center rounded-xl border px-3',
                  settings.hmi.hapticsEnabled
                    ? 'border-line bg-surface-2'
                    : 'border-line/50 bg-surface-2/40 opacity-50',
                )}
              >
                <Text className="font-semibold text-soft" style={{ fontSize: type.caption - 1 }}>
                  {tr('试震', 'Test')}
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
                  {settings.hmi.hapticsEnabled ? tr('已开启', 'On') : tr('已关闭', 'Off')}
                </Text>
              </PressableRow>
            </View>
          </View>

          <DashedLine />

          {/* 显示密度 */}
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-semibold text-soft" style={{ fontSize: type.body - 1 }}>
                {tr('信息显示密度', 'Display Density')}
              </Text>
              <Mono className="text-dim" style={{ fontSize: type.caption - 1 }}>
                {tr('热区', 'Target')} ≥ {hmiMetrics.minTouchTargetPx}dp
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
                      {tr(opt.labelZh, opt.labelEn)}
                    </Text>
                    <Text
                      className="mt-0.5 text-dim"
                      style={{ fontSize: Math.max(10, type.caption - 3) }}
                    >
                      {tr(opt.subZh, opt.subEn)}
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
                {tr('吧台字号缩放', 'Bar Font Scale')}
              </Text>
              <Mono className="text-accent" style={{ fontSize: type.caption - 1 }}>
                {tr(`正文 ${type.body}pt · 读数 ${type.metricSm}pt`, `Body ${type.body}pt · Metric ${type.metricSm}pt`)}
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
                      {tr(opt.labelZh, opt.labelEn)}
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
                {tr('Negroni 预调称重示例', 'Negroni Batch Weigh Preview')}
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
                {tr('程序版本检测', 'Version & Updates')}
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
              {tr('平台：', 'Platform: ')}
              {versionInfo.platform.toUpperCase()}
              {versionInfo.buildCode ? ` · Build ${versionInfo.buildCode}` : ''}
            </Text>
            {versionResult ? (
              <Mono className="text-dim" style={{ fontSize: type.caption - 1 }}>
                {tr('检测于 ', 'Checked ')}
                {formatCheckedAt(versionResult.checkedAt)}
                {versionResult.fromCache ? tr('（缓存）', ' (cached)') : ''}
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
                {checkingVersion
                  ? tr('正在比对 GitHub Releases…', 'Checking GitHub Releases…')
                  : tr('检测新版本', 'Check for Updates')}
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
              {tr('Bug 反馈与意见建议', 'Feedback & Issue Reporting')}
            </Text>
            <Text className="text-muted" style={{ fontSize: type.caption, lineHeight: type.caption + 5 }}>
              {tr(
                '支持 Bug / 功能需求 / 数据纠错分类提交、6 项严格脱敏诊断信息、GitHub Issues 一键跳转及离线草稿与剪贴板兜底。',
                'Report bugs, feature requests, or data fixes with strict 6-field sanitized diagnostics, GitHub Issues deep-link, offline drafts, and clipboard fallback.',
              )}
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
                {tr('前往反馈与建议中心', 'Open Feedback Center')}
              </Text>
              {draftCount > 0 ? (
                <View className="rounded-full bg-accent/20 px-2 py-0.5">
                  <Mono className="font-semibold text-accent" style={{ fontSize: type.caption - 2 }}>
                    {tr(`${draftCount} 条离线草稿`, `${draftCount} offline draft${draftCount > 1 ? 's' : ''}`)}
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
              {tr('使用协议、隐私与开源许可', 'Terms, Privacy & Open-Source Licenses')}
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
              {tr('恢复默认设置', 'Reset to Defaults')}
            </Text>
          </PressableRow>
        ) : (
          <View className="gap-3">
            <Text className="font-semibold text-ink" style={{ fontSize: type.body - 1 }}>
              {tr(
                '确认将主题、语言与全部 HMI 设置恢复默认值？',
                'Reset display mode, language, and all HMI settings to defaults?',
              )}
            </Text>
            <Text className="text-muted" style={{ fontSize: type.caption }}>
              {tr(
                '此操作仅重置外观、语言与交互偏好，绝不影响配方库、原料库、SOP 或本地快照。',
                'This only resets appearance, language, and HMI preferences. Recipes, ingredients, SOPs, and snapshots remain untouched.',
              )}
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
                  {tr('取消', 'Cancel')}
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() => void handleResetDefaults()}
                testID="settings-reset-confirm"
                accessibilityRole="button"
                style={{ minHeight: hmiMetrics.minTouchTargetPx }}
                className="min-w-0 flex-1 items-center justify-center rounded-xl bg-too-sour px-3"
              >
                <Text className="font-bold text-on-accent" style={{ fontSize: type.body - 1 }}>
                  {tr('确认重置', 'Reset')}
                </Text>
              </PressableRow>
            </View>
          </View>
        )}
      </GlassCard>
    </ScrollView>
  );
}
