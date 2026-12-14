/**
 * ThemeProvider —— 三态显示模式（跟随系统 / 暗色工作台 / 浅色日间）+ HMI 视觉缩放注入。
 *
 * 两条颜色注入路径，缺一不可：
 *   1. NativeWind 的 `vars()` → 让 className 里的 `bg-surface` / `text-ink` 生效
 *   2. `useThemeColors()` / `usePalette()` → 让使用 StyleSheet / inline style 的组件同步换色
 *
 * 防启动闪烁（FOUC）闭环：
 *   1. Web 端在模块/首帧初始化前同步预读 `window.localStorage`（`loadSyncForWeb`），
 *      并同步写入 `document.documentElement` CSS 变量与 `color-scheme`；
 *   2. 原生端在 `bootstrapLocalLibrary()` 中与数据库并行完成 `useSettingsStore.hydrate()`，
 *      `AppShell` 等待 `ready && settingsHydrated` 后才呈现主内容，确保首帧零闪烁。
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { Appearance, Platform, useColorScheme, View } from 'react-native';
import { vars } from 'nativewind';
import type { HmiVisualMetrics, ThemePreference } from '@liquid/types';
import { resolveThemeMode } from '@liquid/core';
import { useSettingsStore } from '@liquid/state';
import { hmiControllerService, settingsStorageService } from '../services/settings';
import { THEMES, type Theme, type ThemeColors, type ThemeMode } from './palette';
import {
  makePalette,
  scaleSpacing,
  scaleTypography,
  type Palette,
  type SpacingScale,
  type TypographyScale,
} from './tokens';

// Web 端首帧渲染前同步预读，实现 0 帧 FOUC
if (Platform.OS === 'web' && !useSettingsStore.getState().hydrated) {
  const preloaded = settingsStorageService.loadSyncForWeb();
  if (preloaded) {
    useSettingsStore.getState().prehydrateSync(preloaded);
  }
}

function syncWebRootTheme(theme: Theme): void {
  if (Platform.OS !== 'web') return;
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  for (const [varName, value] of Object.entries(theme.vars)) {
    root.style.setProperty(varName, value);
  }
  root.style.colorScheme = theme.mode;
}

function syncNativeColorScheme(preference: ThemePreference): void {
  if (Platform.OS === 'web') return;
  if (typeof Appearance.setColorScheme !== 'function') return;
  try {
    if (preference === 'dark' || preference === 'light') {
      Appearance.setColorScheme(preference);
    } else {
      // RN 0.76 支持传入 null 恢复跟随系统外观
      Appearance.setColorScheme(null);
    }
  } catch {
    // 忽略部分受限运行时不支持动态切换系统外观的异常
  }
}

interface ThemeContextValue {
  /** 当前最终生效的视觉模式（'dark' | 'light'） */
  mode: ThemeMode;
  /** 用户选择的主题偏好（'system' | 'dark' | 'light'） */
  preference: ThemePreference;
  /** 设置水合是否完成 */
  hydrated: boolean;
  theme: Theme;
  colors: ThemeColors;
  /** HMI 显示密度与字号缩放派生指标 */
  hmi: HmiVisualMetrics;
  /** 兼容旧调用：切换为显式 dark/light */
  setMode: (next: ThemeMode) => void;
  /** 设置三态主题偏好（跟随系统 / 暗色 / 浅色） */
  setPreference: (next: ThemePreference) => void;
  /** 快捷在暗色与浅色之间一键切换 */
  toggle: () => void;
}

const DEFAULT_HMI_METRICS: HmiVisualMetrics = hmiControllerService.resolveVisualMetrics({
  density: 'comfortable',
  fontScale: 'md',
});

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  preference: 'dark',
  hydrated: false,
  theme: THEMES.dark,
  colors: THEMES.dark.hex,
  hmi: DEFAULT_HMI_METRICS,
  setMode: () => undefined,
  setPreference: () => undefined,
  toggle: () => undefined,
});

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** 只要颜色值时用这个，少解构一层 */
export function useThemeColors(): ThemeColors {
  return useContext(ThemeContext).colors;
}

/** 主题色板的「组件友好版」（兼容旧 tokens 键名） */
export function usePalette(): Palette {
  const colors = useContext(ThemeContext).colors;
  return useMemo(() => makePalette(colors), [colors]);
}

/** 读取当前 HMI 显示密度与字号缩放派生指标 */
export function useHmiMetrics(): HmiVisualMetrics {
  return useContext(ThemeContext).hmi;
}

/** 读取随 HMI 字号缩放档位联动的动态字号表 */
export function useTypography(): TypographyScale {
  const fontMultiplier = useContext(ThemeContext).hmi.fontMultiplier;
  return useMemo(() => scaleTypography(fontMultiplier), [fontMultiplier]);
}

/** 读取随 HMI 显示密度联动的动态间距表 */
export function useSpacing(): SpacingScale {
  const spacingMultiplier = useContext(ThemeContext).hmi.spacingMultiplier;
  return useMemo(() => scaleSpacing(spacingMultiplier), [spacingMultiplier]);
}

export function ThemeProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const systemScheme = useColorScheme();
  const settings = useSettingsStore((s) => s.settings);
  const hydrated = useSettingsStore((s) => s.hydrated);
  const setThemePreferenceAction = useSettingsStore((s) => s.setThemePreference);

  const preference = settings.themePreference;
  const mode: ThemeMode = resolveThemeMode(preference, systemScheme);
  const theme = THEMES[mode];

  const hmi = useMemo(
    () => hmiControllerService.resolveVisualMetrics(settings.hmi),
    [settings.hmi],
  );

  // Web 端同步 CSS 变量至 :root，原生端同步系统键盘/状态栏外观
  useEffect(() => {
    syncWebRootTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!hydrated) return;
    syncNativeColorScheme(preference);
  }, [hydrated, preference]);

  // 同步 HMI 运行时能力（触觉反馈总开关 + 屏幕常亮策略）
  useEffect(() => {
    hmiControllerService.setHapticsEnabled(settings.hmi.hapticsEnabled);
    hmiControllerService.syncKeepScreenOnPolicy(settings.hmi.keepScreenOn);
  }, [settings.hmi.hapticsEnabled, settings.hmi.keepScreenOn]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      syncNativeColorScheme(next);
      void setThemePreferenceAction(next).then((updated) => {
        // Web 镜像同步至 localStorage，保证刷新即 0 帧 FOUC
        if (Platform.OS === 'web') {
          void settingsStorageService.save(updated).catch(() => undefined);
        }
      });
    },
    [setThemePreferenceAction],
  );

  const setMode = useCallback(
    (next: ThemeMode) => {
      setPreference(next);
    },
    [setPreference],
  );

  const toggle = useCallback(() => {
    setPreference(mode === 'dark' ? 'light' : 'dark');
  }, [mode, setPreference]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      preference,
      hydrated,
      theme,
      colors: theme.hex,
      hmi,
      setMode,
      setPreference,
      toggle,
    }),
    [mode, preference, hydrated, theme, hmi, setMode, setPreference, toggle],
  );

  // ★ 关键一行：把当前主题的变量交给 NativeWind，且外层容器常驻不重挂载
  const themeStyle = useMemo(() => vars(theme.vars), [theme]);

  return (
    <ThemeContext.Provider value={value}>
      <View style={themeStyle} className="flex-1">
        {children}
      </View>
    </ThemeContext.Provider>
  );
}
