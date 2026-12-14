/**
 * I18nProvider —— 应用级多语言上下文（跟随用户环境语言 / 简体中文 / English）。
 *
 * 设计特点：
 *   1. 默认 `languagePreference = 'system'`：首次启动自动识别用户 OS / 浏览器语言；
 *   2. 监听 AppState 回到前台与 Web `languagechange` 事件，系统语言变化后实时刷新；
 *   3. 切换语言即时生效、异步落盘至 `liquid.settings.v1`（Web 同步镜像 localStorage 防闪烁）；
 *   4. 提供强类型 `useI18n()` / `useLocale()` / `useTr()`，确保所有界面文案零遗漏、零运行时缺键崩溃。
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
import { AppState, Platform } from 'react-native';
import type { LanguagePreference, ResolvedLocale } from '@liquid/types';
import { parseSystemLocaleTag, resolveAppLocale } from '@liquid/core';
import { useSettingsStore } from '@liquid/state';
import { settingsStorageService } from '../services/settings';
import { detectEnvironmentLocaleTag } from './detectLocale';

export interface I18nContextValue {
  /** 当前最终生效语言：'zh' | 'en' */
  locale: ResolvedLocale;
  /** 便捷判断：当前是否为英文界面 */
  isEn: boolean;
  /** 用户选择的语言偏好：'system' | 'zh' | 'en' */
  preference: LanguagePreference;
  /** 自动检测到的环境语言 */
  systemLocale: ResolvedLocale;
  /** 自动检测到的原始环境语言标签（如 "en-US" / "zh-CN"） */
  systemLocaleTag: string | null;
  /** 切换语言偏好并持久化 */
  setPreference: (next: LanguagePreference) => void;
  /** 双语文案直选（推荐：中英文并排可见，零漏翻与插值错位风险） */
  tr: (zh: string, en: string) => string;
  /** 泛型双语值选择 */
  pick: <T>(zh: T, en: T) => T;
}

const initialTag = detectEnvironmentLocaleTag();
const initialSystemLocale = parseSystemLocaleTag(initialTag, 'en');

const I18nContext = createContext<I18nContextValue>({
  locale: initialSystemLocale,
  isEn: initialSystemLocale === 'en',
  preference: 'system',
  systemLocale: initialSystemLocale,
  systemLocaleTag: initialTag,
  setPreference: () => undefined,
  tr: (zh, en) => (initialSystemLocale === 'en' ? en : zh),
  pick: (zh, en) => (initialSystemLocale === 'en' ? en : zh),
});

function syncWebDocumentLang(locale: ResolvedLocale): void {
  if (Platform.OS !== 'web') return;
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
}

export function I18nProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const preference = useSettingsStore((s) => s.settings.languagePreference);
  const setLanguagePreferenceAction = useSettingsStore((s) => s.setLanguagePreference);
  const [systemLocaleTag, setSystemLocaleTag] = useState<string | null>(() =>
    detectEnvironmentLocaleTag(),
  );

  // 回到前台或浏览器切换系统语言时自动刷新环境语言检测
  useEffect(() => {
    const refreshTag = (): void => {
      const next = detectEnvironmentLocaleTag();
      setSystemLocaleTag((prev) => (prev === next ? prev : next));
    };

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshTag();
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('languagechange', refreshTag);
      return () => {
        appSub.remove();
        window.removeEventListener('languagechange', refreshTag);
      };
    }

    return () => {
      appSub.remove();
    };
  }, []);

  const systemLocale = useMemo(
    () => parseSystemLocaleTag(systemLocaleTag, 'en'),
    [systemLocaleTag],
  );

  const locale = useMemo(
    () => resolveAppLocale(preference, systemLocaleTag, 'en'),
    [preference, systemLocaleTag],
  );

  useEffect(() => {
    syncWebDocumentLang(locale);
  }, [locale]);

  const setPreference = useCallback(
    (next: LanguagePreference) => {
      void setLanguagePreferenceAction(next).then((updated) => {
        if (Platform.OS === 'web') {
          void settingsStorageService.save(updated).catch(() => undefined);
        }
      });
    },
    [setLanguagePreferenceAction],
  );

  const tr = useCallback(
    (zh: string, en: string): string => (locale === 'en' ? en : zh),
    [locale],
  );

  const pick = useCallback(
    <T,>(zh: T, en: T): T => (locale === 'en' ? en : zh),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      isEn: locale === 'en',
      preference,
      systemLocale,
      systemLocaleTag,
      setPreference,
      tr,
      pick,
    }),
    [locale, preference, systemLocale, systemLocaleTag, setPreference, tr, pick],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useLocale(): ResolvedLocale {
  return useContext(I18nContext).locale;
}

export function useTr(): (zh: string, en: string) => string {
  return useContext(I18nContext).tr;
}
