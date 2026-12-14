/**
 * 安全区适配 —— 顶部状态栏 / 底部手势条 / 刘海屏。
 *
 * 原来的写法是 `SafeAreaView`（react-native 自带）。它在 Android 上
 * **不处理状态栏**，只在 iOS 生效 —— 所以安卓机顶部文字会被状态栏压住，
 * 也就是主人说的「顶部字嵌入状态栏」。
 *
 * 改用 react-native-safe-area-context 的 insets：两端都拿真实值。
 * 这里再兜一层下限，保证没有任何 inset 时（比如 web）也有呼吸空间。
 */

import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export interface Insets {
  top: number;
  bottom: number;
}

/** 顶部额外留白：即便拿到 0，也不要让标题贴着屏幕边 */
const TOP_MIN = 12;
const BOTTOM_MIN = 8;

const InsetsContext = createContext<Insets>({ top: TOP_MIN, bottom: BOTTOM_MIN });

export function useAppInsets(): Insets {
  return useContext(InsetsContext);
}

/** 把 safe-area-context 的原始 inset 套上最小留白后向下传 */
export function InsetsProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const top = Math.max(insets.top, TOP_MIN);
  const bottom = Math.max(insets.bottom, BOTTOM_MIN);
  const value = useMemo<Insets>(() => ({ top, bottom }), [top, bottom]);
  return <InsetsContext.Provider value={value}>{children}</InsetsContext.Provider>;
}