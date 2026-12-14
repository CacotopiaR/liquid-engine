/**
 * 设计令牌 —— 吧台环境专用。
 *
 * 为什么不用 NativeWind 的 utility class 直接写死颜色：
 * 吧台是**暗光 + 酒精 + 手湿**的环境，配色和字号不是审美问题，是可用性问题。
 *
 * 字号说明：吧台 iPad 通常 1–1.5 m 外看，正文 < 16pt 基本读不清。
 *
 * —— 2026-11 双主题改版 ——
 * 以前这里导出的是一个常量 `palette`（写死暗色）。加到两套主题后，
 * 常量就没有意义了：同一份 StyleSheet 在亮色下会变糊。
 * 现在改成 `makePalette(colors)`：由 `useThemeColors()` 喂进当前主题的 hex，
 * 组件在 useMemo 里建样式。色值真源只有 `theme/palette.ts` 一处。
 */

import type { ThemeColors } from './palette';
import { DARK_THEME } from './palette';

/**
 * 兼容层：仍导出 `palette`，但它是**暗色快照**。
 *
 * 存在的唯一理由：还有几个纯静态文件（ErrorBoundary 的兜底样式）
 * 需要在没有 Provider 的情况下拿到颜色。新代码一律走 `makePalette()`。
 *
 * @deprecated 用 `makePalette(useThemeColors())` 代替
 */
export const palette = DARK_THEME.hex;

/** 由主题色板生成一套 StyleSheet 用的颜色别名（保持旧键名，减少改动面） */
export function makePalette(c: ThemeColors) {
  return {
    // 底层
    bg: c.bg,
    surface: c.surface,
    surfaceRaised: c.surface2,
    border: c.line,

    // 文字
    text: c.ink,
    textMuted: c.muted,
    textDim: c.dim,

    // 语义色
    balanced: c.balanced,
    tooSour: c.tooSour,
    tooSweet: c.tooSweet,
    spiritForward: c.spiritForward,
    watery: c.watery,

    // 品牌
    accent: c.accent,
    accentDim: c.accentDeep,
    /** 主色底上的字 */
    onAccent: c.onAccent,
  } as const;
}

export type Palette = ReturnType<typeof makePalette>;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export type SpacingScale = {
  readonly xs: number;
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
  readonly xxl: number;
};

/** 按 HMI 信息密度倍率缩放间距（保持最小 4px / 按钮间 >= 8px 红线） */
export function scaleSpacing(multiplier: number): SpacingScale {
  const safe = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return {
    xs: Math.max(4, Math.round(spacing.xs * safe)),
    sm: Math.max(8, Math.round(spacing.sm * safe)),
    md: Math.max(10, Math.round(spacing.md * safe)),
    lg: Math.max(12, Math.round(spacing.lg * safe)),
    xl: Math.max(18, Math.round(spacing.xl * safe)),
    xxl: Math.max(24, Math.round(spacing.xxl * safe)),
  };
}

export const radius = {
  sm: 6,
  md: 10,
  lg: 16,
  pill: 999,
} as const;

export const typography = {
  /** 大数字：ABV / Brix / TA 的主读数 */
  metric: 34,
  /** 二级读数 */
  metricSm: 22,
  title: 22,
  subtitle: 17,
  body: 16,
  /** 吧台最小可读字号，不再往下 */
  caption: 14,
} as const;

export type TypographyScale = {
  readonly metric: number;
  readonly metricSm: number;
  readonly title: number;
  readonly subtitle: number;
  readonly body: number;
  readonly caption: number;
};

/** 按 HMI 字号缩放倍率生成动态字号表（保证正文 >= 14pt、说明 >= 13pt 吧台可读下限） */
export function scaleTypography(multiplier: number): TypographyScale {
  const safe = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return {
    metric: Math.max(28, Math.round(typography.metric * safe)),
    metricSm: Math.max(19, Math.round(typography.metricSm * safe)),
    title: Math.max(19, Math.round(typography.title * safe)),
    subtitle: Math.max(15, Math.round(typography.subtitle * safe)),
    body: Math.max(14, Math.round(typography.body * safe)),
    caption: Math.max(13, Math.round(typography.caption * safe)),
  };
}

/** 平衡状态 → 颜色（跟着主题走，所以是函数） */
export function makeVerdictColor(p: Palette) {
  return {
    balanced: p.balanced,
    too_sour: p.tooSour,
    too_sweet: p.tooSweet,
    spirit_forward: p.spiritForward,
    watery: p.watery,
  } as const;
}

/** @deprecated 用 `makeVerdictColor(makePalette(useThemeColors()))` */
export const verdictColor = makeVerdictColor(makePalette(DARK_THEME.hex));

/** 主色底上的深色字（暗色主题）/ 白字（亮色主题） */
export const onAccent = DARK_THEME.hex.onAccent;

/** 强调色浅填充（暖金 / 琥珀）。随主题走时改用 `withAlpha(p.accent, 0.10)` */
export const accentWash = 'rgba(229, 168, 59, 0.10)';
export const accentWashStrong = 'rgba(229, 168, 59, 0.16)';
/** 警示条底色 */
export const warnWash = 'rgba(224, 134, 59, 0.12)';

/** 把 hex 加上透明度，生成 rgba() —— 用于 NativeWind 到不了的地方（渐变、阴影） */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}