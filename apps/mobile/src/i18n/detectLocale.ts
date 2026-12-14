/**
 * 运行环境语言检测（Android / iOS / Web / Node 安全兜底）。
 *
 * 规则：
 *   - 优先读取平台原生或浏览器语言列表（如 Android `I18nManager.localeIdentifier`、
 *     iOS `SettingsManager.settings.AppleLocale / AppleLanguages`、Web `navigator.languages`）；
 *   - 其次回退标准 ECMAScript `Intl.DateTimeFormat().resolvedOptions().locale`（Hermes 原生支持）；
 *   - 最终交由 `@liquid/core` 纯函数 `parseSystemLocaleTag` 映射为 `'zh' | 'en'`。
 */

import { NativeModules, Platform } from 'react-native';
import type { ResolvedLocale } from '@liquid/types';
import { parseSystemLocaleTag } from '@liquid/core';

interface I18nNativeModuleLike {
  localeIdentifier?: unknown;
}

interface SettingsManagerLike {
  settings?: {
    AppleLocale?: unknown;
    AppleLanguages?: unknown;
  };
}

function firstNonEmptyString(values: readonly unknown[]): string | null {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

/**
 * 读取当前运行环境原始语言标签（如 "zh-CN" / "zh_Hans_CN" / "en-US"）。
 * 任意平台不可用时安全返回 null，绝不抛异常。
 */
export function detectEnvironmentLocaleTag(): string | null {
  // 1. Web 浏览器首选语言
  if (Platform.OS === 'web' && typeof navigator !== 'undefined') {
    const nav = navigator as { languages?: readonly unknown[]; language?: unknown };
    const fromNav = firstNonEmptyString([
      ...(Array.isArray(nav.languages) ? nav.languages : []),
      nav.language,
    ]);
    if (fromNav) return fromNav;
  }

  // 2. Android / iOS React Native 原生模块语言标识
  try {
    const modules = NativeModules as
      | {
          I18nManager?: I18nNativeModuleLike;
          SettingsManager?: SettingsManagerLike;
        }
      | undefined;

    if (Platform.OS === 'android') {
      const androidTag = firstNonEmptyString([modules?.I18nManager?.localeIdentifier]);
      if (androidTag) return androidTag;
    }

    if (Platform.OS === 'ios') {
      const iosSettings = modules?.SettingsManager?.settings;
      const appleLangs = Array.isArray(iosSettings?.AppleLanguages)
        ? iosSettings.AppleLanguages
        : [];
      const iosTag = firstNonEmptyString([iosSettings?.AppleLocale, ...appleLangs]);
      if (iosTag) return iosTag;
    }
  } catch {
    // 忽略测试环境或受限运行时的 NativeModules 读取异常
  }

  // 3. 通用 Intl API（Hermes / V8 / JSC / Node 全支持）
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (typeof intlLocale === 'string' && intlLocale.trim().length > 0) {
      return intlLocale.trim();
    }
  } catch {
    // 忽略极端环境下 Intl 不可用
  }

  return null;
}

/**
 * 自动识别用户运行环境语言，映射为应用受支持语言（`'zh' | 'en'`）。
 */
export function detectEnvironmentLocale(fallback: ResolvedLocale = 'en'): ResolvedLocale {
  return parseSystemLocaleTag(detectEnvironmentLocaleTag(), fallback);
}
