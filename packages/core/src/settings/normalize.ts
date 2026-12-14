/**
 * 纯 TypeScript 设置规范化、默认值生成、主题解析与 HMI 指标计算。
 *
 * 纯度红线（01-mixology-engine.md）：零 React / RN / DOM / 原生依赖。
 */

import type {
  DisplayDensity,
  FontScalePreset,
  HmiSettings,
  HmiVisualMetrics,
  KeepScreenOnPolicy,
  LanguagePreference,
  ResolvedLocale,
  ResolvedThemeMode,
  SettingsPatch,
  SettingsState,
  ThemePreference,
} from '@liquid/types';

export const SETTINGS_SCHEMA_VERSION = 1 as const;

export const DEFAULT_HMI_SETTINGS: Readonly<HmiSettings> = Object.freeze({
  keepScreenOn: 'auto',
  hapticsEnabled: true,
  density: 'comfortable',
  fontScale: 'md',
});

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'dark' || value === 'light';
}

export function isResolvedThemeMode(value: unknown): value is ResolvedThemeMode {
  return value === 'dark' || value === 'light';
}

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'system' || value === 'zh' || value === 'en';
}

export function isResolvedLocale(value: unknown): value is ResolvedLocale {
  return value === 'zh' || value === 'en';
}

const CHINESE_PRIMARY_SUBTAGS = new Set(['zh', 'cmn', 'yue', 'wuu', 'hak', 'nan', 'cjy', 'hsn', 'gan']);

/**
 * 将 BCP-47 / POSIX 语言标签（如 "zh-CN"、"zh_Hans_CN"、"en-US"、"ja-JP"）规范解析为应用支持的语言。
 * 所有中文变体（zh / cmn / yue 等）解析为 'zh'，其他语言解析为 'en'。
 */
export function parseSystemLocaleTag(
  localeTag: string | null | undefined,
  fallback: ResolvedLocale = 'en',
): ResolvedLocale {
  if (typeof localeTag !== 'string') return fallback;
  const cleaned = localeTag.trim().replace(/_/g, '-').toLowerCase();
  if (cleaned.length === 0) return fallback;
  const primary = cleaned.split('-')[0] ?? '';
  if (CHINESE_PRIMARY_SUBTAGS.has(primary)) {
    return 'zh';
  }
  return 'en';
}

/**
 * 解析当前最终生效的应用语言。
 * 当 `preference === 'system'` 时根据运行环境语言自动识别。
 */
export function resolveAppLocale(
  preference: LanguagePreference,
  systemLocaleTag: string | null | undefined,
  fallback: ResolvedLocale = 'en',
): ResolvedLocale {
  if (preference === 'zh' || preference === 'en') {
    return preference;
  }
  return parseSystemLocaleTag(systemLocaleTag, fallback);
}

export function isKeepScreenOnPolicy(value: unknown): value is KeepScreenOnPolicy {
  return value === 'auto' || value === 'always' || value === 'off';
}

export function isDisplayDensity(value: unknown): value is DisplayDensity {
  return value === 'compact' || value === 'comfortable' || value === 'relaxed';
}

export function isFontScalePreset(value: unknown): value is FontScalePreset {
  return value === 'sm' || value === 'md' || value === 'lg' || value === 'xl';
}

/**
 * 生成默认设置状态（默认暗色工作台以贴合 03-bar-ui-tailwind.md OLED 暗光红线，
 * 若需跟随系统可一键切换为 'system'）。
 */
export function createDefaultSettingsState(nowIso?: string): SettingsState {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    themePreference: 'dark',
    languagePreference: 'system',
    hmi: { ...DEFAULT_HMI_SETTINGS },
    updatedAt: nowIso ?? new Date().toISOString(),
  };
}

/**
 * 将未知持久化载荷清洗为合法的 `SettingsState`（坏字段自动回退默认值，绝不抛异常）。
 * 若 `raw` 为空且提供了旧版 `legacyThemeMode`（`'dark' | 'light'`），自动平滑迁移。
 */
export function normalizeSettingsState(
  raw: unknown,
  options?: { legacyThemeMode?: unknown; nowIso?: string },
): SettingsState {
  const base = createDefaultSettingsState(options?.nowIso);

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    if (isResolvedThemeMode(options?.legacyThemeMode)) {
      return {
        ...base,
        themePreference: options.legacyThemeMode,
      };
    }
    return base;
  }

  const obj = raw as Record<string, unknown>;
  const rawHmi =
    typeof obj.hmi === 'object' && obj.hmi !== null && !Array.isArray(obj.hmi)
      ? (obj.hmi as Record<string, unknown>)
      : {};

  const themePreference: ThemePreference = isThemePreference(obj.themePreference)
    ? obj.themePreference
    : isResolvedThemeMode(options?.legacyThemeMode)
      ? options.legacyThemeMode
      : base.themePreference;

  const languagePreference: LanguagePreference = isLanguagePreference(obj.languagePreference)
    ? obj.languagePreference
    : base.languagePreference;

  const hmi: HmiSettings = {
    keepScreenOn: isKeepScreenOnPolicy(rawHmi.keepScreenOn)
      ? rawHmi.keepScreenOn
      : DEFAULT_HMI_SETTINGS.keepScreenOn,
    hapticsEnabled:
      typeof rawHmi.hapticsEnabled === 'boolean'
        ? rawHmi.hapticsEnabled
        : DEFAULT_HMI_SETTINGS.hapticsEnabled,
    density: isDisplayDensity(rawHmi.density) ? rawHmi.density : DEFAULT_HMI_SETTINGS.density,
    fontScale: isFontScalePreset(rawHmi.fontScale)
      ? rawHmi.fontScale
      : DEFAULT_HMI_SETTINGS.fontScale,
  };

  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim().length > 0
      ? obj.updatedAt
      : base.updatedAt;

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    themePreference,
    languagePreference,
    hmi,
    updatedAt,
  };
}

/**
 * 合并增量补丁并生成不可变新状态。
 */
export function applySettingsPatch(
  current: SettingsState,
  patch: SettingsPatch,
  nowIso?: string,
): SettingsState {
  const nextTheme = isThemePreference(patch.themePreference)
    ? patch.themePreference
    : current.themePreference;

  const nextLanguage = isLanguagePreference(patch.languagePreference)
    ? patch.languagePreference
    : current.languagePreference;

  const nextHmi: HmiSettings = {
    keepScreenOn: isKeepScreenOnPolicy(patch.hmi?.keepScreenOn)
      ? patch.hmi.keepScreenOn
      : current.hmi.keepScreenOn,
    hapticsEnabled:
      typeof patch.hmi?.hapticsEnabled === 'boolean'
        ? patch.hmi.hapticsEnabled
        : current.hmi.hapticsEnabled,
    density: isDisplayDensity(patch.hmi?.density) ? patch.hmi.density : current.hmi.density,
    fontScale: isFontScalePreset(patch.hmi?.fontScale)
      ? patch.hmi.fontScale
      : current.hmi.fontScale,
  };

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    themePreference: nextTheme,
    languagePreference: nextLanguage,
    hmi: nextHmi,
    updatedAt: nowIso ?? new Date().toISOString(),
  };
}

/**
 * 解析当前最终生效的视觉主题。
 * 当 `preference === 'system'` 时跟随系统配色（未知/空值默认暗色，防吧台暗光刺眼）。
 */
export function resolveThemeMode(
  preference: ThemePreference,
  systemScheme: 'dark' | 'light' | null | undefined,
): ResolvedThemeMode {
  if (preference === 'dark' || preference === 'light') {
    return preference;
  }
  return systemScheme === 'light' ? 'light' : 'dark';
}

const FONT_MULTIPLIER_MAP: Readonly<Record<FontScalePreset, number>> = {
  sm: 0.92,
  md: 1.0,
  lg: 1.12,
  xl: 1.24,
};

const SPACING_MULTIPLIER_MAP: Readonly<Record<DisplayDensity, number>> = {
  compact: 0.85,
  comfortable: 1.0,
  relaxed: 1.18,
};

const MIN_TOUCH_TARGET_MAP: Readonly<Record<DisplayDensity, 48 | 52 | 56>> = {
  compact: 48,
  comfortable: 48,
  relaxed: 56,
};

/**
 * 计算 HMI 视觉缩放参数（严格保证 `minTouchTargetPx >= 48`）。
 */
export function resolveHmiVisualMetrics(
  hmi: Pick<HmiSettings, 'density' | 'fontScale'>,
): HmiVisualMetrics {
  return {
    density: hmi.density,
    fontScale: hmi.fontScale,
    fontMultiplier: FONT_MULTIPLIER_MAP[hmi.fontScale],
    spacingMultiplier: SPACING_MULTIPLIER_MAP[hmi.density],
    minTouchTargetPx: MIN_TOUCH_TARGET_MAP[hmi.density],
  };
}

/**
 * 判定当前是否应当激活屏幕常亮（WakeLock）。
 */
export function resolveKeepScreenOnActive(
  policy: KeepScreenOnPolicy,
  pageRequiresAwake: boolean,
): boolean {
  if (policy === 'always') return true;
  if (policy === 'off') return false;
  return pageRequiresAwake;
}
