/**
 * ThemeProvider —— 在暗色 / 亮色之间切换，并把变量注入 NativeWind。
 *
 * 两条注入路径，缺一不可：
 *   1. NativeWind 的 `vars()` → 让 className 里的 `bg-surface` 生效
 *   2. `useThemeColors()` 提供的 hex → 让使用 StyleSheet / inline style 的组件
 *      （screens 与 ui/* 各组件）也能跟着换色。RN 的 StyleSheet 不认识 CSS 变量。
 *
 * 选择持久化：通过统一 `localStorage` KV 门面读写，重启后保持上次选的模式。
 * 首次启动跟随系统（`useColorScheme`），之后以用户选择为准。
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Appearance, useColorScheme, View } from 'react-native';
import { vars } from 'nativewind';
import { useLiquidStore } from '@liquid/state';
import { loadThemePreference, saveThemePreference } from '../storage/localStorage';
import { THEMES, type Theme, type ThemeColors, type ThemeMode } from './palette';
import { makePalette, type Palette } from './tokens';

interface ThemeContextValue {
  mode: ThemeMode;
  theme: Theme;
  colors: ThemeColors;
  /** 手动切换；写库失败不影响当次生效 */
  setMode: (next: ThemeMode) => void;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  theme: THEMES.dark,
  colors: THEMES.dark.hex,
  setMode: () => undefined,
  toggle: () => undefined,
});

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** 只要颜色值时用这个，少解构一层 */
export function useThemeColors(): ThemeColors {
  return useContext(ThemeContext).colors;
}

/**
 * 主题色板的「组件友好版」：键名是旧 tokens 那套（text / textMuted / border …）。
 *
 * 为什么要这个而不是让组件直接用 ThemeColors：
 *   ThemeColors 的键名是语义化的（ink / line / surface2），
 *   而 200 多处老代码写的是 `palette.textMuted`。
 *   与其改两百处调用点，不如在边界上做一次映射，组件侧零改动。
 *
 * 返回值稳定：主题不变则引用不变，可以直接放进 useMemo 依赖。
 */
export function usePalette(): Palette {
  const colors = useContext(ThemeContext).colors;
  return useMemo(() => makePalette(colors), [colors]);
}

export function ThemeProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const systemScheme = useColorScheme();
  const storeReady = useLiquidStore((s) => s.ready);
  const [stored, setStored] = useState<ThemeMode | null>(null);

  // 等本地存储适配器（SQLite KV / 降级 KV）挂载就绪后再读取主题偏好，
  // 避免冷启动阶段在 SQLite 挂载前抢跑读旧 AsyncStorage 造成冗余桥接 I/O 或读到旧主题。
  useEffect(() => {
    if (!storeReady) return;
    let alive = true;
    void loadThemePreference()
      .then((raw) => {
        if (!alive) return;
        if (raw === 'dark' || raw === 'light') {
          setStored((prev) => (prev === null ? raw : prev));
          /*
           * 只在「启动」和「手动切换」两处调用 setColorScheme。
           *
           * 为什么不放在每次 mode 变化的 effect 里：
           * 那会在跟随系统时把系统的值又写回系统，形成一次无意义的回环。
           *
           * 这一句解决的是：用户上次选了亮色 → 杀掉 App → 重开。
           * 此时 App 内是亮的，但原生层（状态栏、键盘、Alert）还是暗的，
           * 一直要等他手动点一次切换才对得上。这里补上。
           */
          Appearance.setColorScheme(raw);
        }
      })
      .catch(() => {
        /* 存储不可用时静默跟随系统 */
      });
    return () => {
      alive = false;
    };
  }, [storeReady]);

  const mode: ThemeMode = stored ?? (systemScheme === 'light' ? 'light' : 'dark');
  const theme = THEMES[mode];

  const setMode = useCallback((next: ThemeMode) => {
    setStored(next);
    // 让系统层面跟着变（状态栏、原生键盘），否则白底配深色键盘很割裂
    Appearance.setColorScheme(next);
    void saveThemePreference(next).catch(() => undefined);
  }, []);

  const toggle = useCallback(() => {
    setMode(mode === 'dark' ? 'light' : 'dark');
  }, [mode, setMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, theme, colors: theme.hex, setMode, toggle }),
    [mode, theme, setMode, toggle],
  );

  // ★ 关键一行：把当前主题的变量交给 NativeWind。
  //   少了它，className 里的 bg-surface 会拿到 undefined，整屏变透明。
  const themeStyle = useMemo(() => vars(theme.vars), [theme]);

  /**
   * 变量注入层**必须始终挂载**。
   *
   * 如果写成 `{mode === 'dark' ? <Dark/> : <Light/>}`，切换主题时整棵子树会重挂载，
   * 所有输入框内容、滚动位置全部丢失。这里只有 style 变，子树保持不动。
   */
  return (
    <ThemeContext.Provider value={value}>
      <View style={themeStyle} className="flex-1">
        {children}
      </View>
    </ThemeContext.Provider>
  );
}