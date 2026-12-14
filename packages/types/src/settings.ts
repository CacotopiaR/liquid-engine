/**
 * 设置模块（Settings）数据契约 —— 单一接口真源（Single Source of Truth）。
 *
 * 向后兼容与隔离原则（02-flavor-sop-schema.md）：
 *   - 独立存储于 `liquid.settings.v1`（及版本检查缓存 `liquid.version-check-cache.v1`），
 *     严禁混入 `liquid-engine.transfer` 配方/原料库导入导出文件。
 *   - 首次迁移时兼容只读回退旧主题键 `liquid.themeMode.v1`，不破坏已有用户偏好。
 *   - 严禁在本契约中保存任何 API Key 或敏感凭据。
 */

/** 显示主题偏好（支持显式跟随系统） */
export type ThemePreference = 'system' | 'dark' | 'light';

/** 最终解析生效的视觉主题 */
export type ResolvedThemeMode = 'dark' | 'light';

/** 语言偏好（默认跟随用户环境语言） */
export type LanguagePreference = 'system' | 'zh' | 'en';

/** 最终解析生效的应用语言 */
export type ResolvedLocale = 'zh' | 'en';

/**
 * 屏幕常亮（WakeLock）策略：
 * - 'auto'：默认，遵循 04-android-native.md，仅在 SOP 执行页与 Pre-batch 称重页自动常亮
 * - 'always'：应用前台全工作台保持常亮（退后台自动释放）
 * - 'off'：全局关闭屏幕常亮以省电
 */
export type KeepScreenOnPolicy = 'auto' | 'always' | 'off';

/** 吧台信息显示密度 */
export type DisplayDensity = 'compact' | 'comfortable' | 'relaxed';

/** 吧台字号缩放档位（保障 1–1.5m 远距离可读，正文下限 >= 14pt） */
export type FontScalePreset = 'sm' | 'md' | 'lg' | 'xl';

/** 人机交互（HMI）设置 */
export interface HmiSettings {
  keepScreenOn: KeepScreenOnPolicy;
  hapticsEnabled: boolean;
  density: DisplayDensity;
  fontScale: FontScalePreset;
}

/** 持久化设置状态契约（存储键：liquid.settings.v1） */
export interface SettingsState {
  /** 设置结构版本（当前 = 1） */
  schemaVersion: 1;
  /** 显示模式偏好：跟随系统 / 暗色工作台 / 浅色日间 */
  themePreference: ThemePreference;
  /** 界面语言偏好：跟随系统环境 / 简体中文 / English */
  languagePreference: LanguagePreference;
  /** 人机交互（HMI）参数 */
  hmi: HmiSettings;
  /** 最近更新时间（ISO-8601） */
  updatedAt: string;
}

/** 设置增量更新载荷 */
export interface SettingsPatch {
  themePreference?: ThemePreference;
  languagePreference?: LanguagePreference;
  hmi?: Partial<HmiSettings>;
}

/** HMI 视觉缩放派生指标（纯计算结果，不持久化） */
export interface HmiVisualMetrics {
  density: DisplayDensity;
  fontScale: FontScalePreset;
  /** 字号倍率：sm=0.92, md=1.0, lg=1.12, xl=1.24 */
  fontMultiplier: number;
  /** 间距倍率：compact=0.85, comfortable=1.0, relaxed=1.18 */
  spacingMultiplier: number;
  /** 触控热区下限：严格恒 >= 48px（48dp） */
  minTouchTargetPx: 48 | 52 | 56;
}

/** 解析后的标准语义化版本（SemVer） */
export interface ParsedSemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[];
  readonly build: readonly string[];
  readonly raw: string;
}

/** 当前运行应用版本元数据 */
export interface AppVersionInfo {
  /** 语义化版本号，如 "0.4.1" */
  version: string;
  /** 构建号（Android versionCode），如 15；Web 端可为 null */
  buildCode: number | null;
  /** 运行平台 */
  platform: 'android' | 'ios' | 'web' | 'unknown';
  /** 读取来源 */
  source: 'native' | 'app_config';
}

/** 版本更新检测结果状态 */
export type VersionCheckStatus =
  | 'up_to_date'
  | 'update_available'
  | 'ahead_of_release'
  | 'offline'
  | 'rate_limited'
  | 'error';

/** 版本检测结构化回执 */
export interface VersionCheckResult {
  status: VersionCheckStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
  checkedAt: string;
  fromCache: boolean;
  message: string;
}

/** 本地版本检测节流与 ETag 缓存结构（存储键：liquid.version-check-cache.v1） */
export interface VersionCheckCache {
  etag: string | null;
  checkedAt: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
}

/** 法律与开源合规文档标识 */
export type LegalDocumentId = 'terms' | 'privacy' | 'license';

/** 结构化离线法律文档段落 */
export interface LegalDocumentSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

/** 离线内置法律 / 开源许可文档 */
export interface LegalDocument {
  readonly id: LegalDocumentId;
  readonly title: string;
  readonly subtitle: string;
  readonly effectiveDate: string;
  readonly version: string;
  readonly sections: readonly LegalDocumentSection[];
  readonly externalUrl?: string;
}

/** 核心第三方开源组件声明 */
export interface OpenSourceNotice {
  readonly name: string;
  readonly license: string;
  readonly repositoryUrl: string;
  readonly purpose: string;
}
