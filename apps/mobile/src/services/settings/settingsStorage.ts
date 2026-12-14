/**
 * 设置持久化与迁移服务（`ISettingsStorageService` 实现）。
 *
 * - 原生端通过统一 `getAppKeyValueStorage()` 读写 SQLite `kv_store`（`liquid.settings.v1`）
 * - Web 端额外提供 `loadSyncForWeb()` 同步读取 `window.localStorage`（兼容回退旧键 `liquid.themeMode.v1`），
 *   确保 React 首帧渲染前即可确定主题与字号，实现 0 帧 FOUC。
 */

import { Platform } from 'react-native';
import type { KeyValueStorageAdapter, SettingsState } from '@liquid/types';
import { createDefaultSettingsState, normalizeSettingsState } from '@liquid/core';
import { LEGACY_THEME_STORAGE_KEY, SETTINGS_STORAGE_KEY } from '@liquid/state';
import { getAppKeyValueStorage } from '../../storage/localStorage';

export interface ISettingsStorageService {
  /** 异步读取设置；若 liquid.settings.v1 不存在，自动从旧键 liquid.themeMode.v1 无损升级 */
  load(): Promise<SettingsState>;
  /** Web 端同步预读（用于首帧防 FOUC）；非 Web 或受限环境返回 null */
  loadSyncForWeb(): SettingsState | null;
  /** 持久化完整设置状态（Web 同步镜像 localStorage；按需兼容镜像旧主题键） */
  save(state: SettingsState): Promise<void>;
  /** 重置全部设置为默认值并落盘 */
  reset(): Promise<SettingsState>;
}

function getWebLocalStorage(): Storage | null {
  if (Platform.OS !== 'web') return null;
  try {
    const win = (globalThis as { window?: { localStorage?: Storage } }).window;
    if (win?.localStorage && typeof win.localStorage.getItem === 'function') {
      return win.localStorage;
    }
  } catch {
    // 隐私模式或受限 iframe 可能禁止访问 localStorage
  }
  return null;
}

function mirrorToWebLocalStorage(state: SettingsState): void {
  const webStore = getWebLocalStorage();
  if (!webStore) return;
  try {
    webStore.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state));
    if (state.themePreference === 'dark' || state.themePreference === 'light') {
      webStore.setItem(LEGACY_THEME_STORAGE_KEY, state.themePreference);
    } else {
      webStore.removeItem(LEGACY_THEME_STORAGE_KEY);
    }
  } catch {
    // 配额不足或受限环境静默忽略
  }
}

export class SettingsStorageService implements ISettingsStorageService {
  constructor(private readonly resolveKv: () => KeyValueStorageAdapter = getAppKeyValueStorage) {}

  loadSyncForWeb(): SettingsState | null {
    const webStore = getWebLocalStorage();
    if (!webStore) return null;
    try {
      const rawNew = webStore.getItem(SETTINGS_STORAGE_KEY);
      if (rawNew !== null) {
        const parsed: unknown = JSON.parse(rawNew);
        return normalizeSettingsState(parsed);
      }
      const rawLegacy = webStore.getItem(LEGACY_THEME_STORAGE_KEY);
      if (rawLegacy === 'dark' || rawLegacy === 'light') {
        return normalizeSettingsState(null, { legacyThemeMode: rawLegacy });
      }
    } catch {
      return null;
    }
    return null;
  }

  async load(): Promise<SettingsState> {
    const kv = this.resolveKv();
    let rawNew: string | null = null;
    let rawLegacy: string | null = null;

    try {
      rawNew = await kv.getItem(SETTINGS_STORAGE_KEY);
      if (rawNew === null) {
        rawLegacy = await kv.getItem(LEGACY_THEME_STORAGE_KEY);
      }
    } catch {
      return createDefaultSettingsState();
    }

    let parsedNew: unknown = null;
    if (rawNew !== null) {
      try {
        parsedNew = JSON.parse(rawNew);
      } catch {
        parsedNew = null;
      }
    }

    const normalized = normalizeSettingsState(parsedNew, { legacyThemeMode: rawLegacy });

    if (rawNew === null && (rawLegacy === 'dark' || rawLegacy === 'light')) {
      try {
        await kv.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // 下次启动重试
      }
    }

    mirrorToWebLocalStorage(normalized);
    return normalized;
  }

  async save(state: SettingsState): Promise<void> {
    const normalized = normalizeSettingsState(state);
    const kv = this.resolveKv();
    await kv.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    try {
      if (normalized.themePreference === 'dark' || normalized.themePreference === 'light') {
        await kv.setItem(LEGACY_THEME_STORAGE_KEY, normalized.themePreference);
      } else {
        await kv.removeItem(LEGACY_THEME_STORAGE_KEY);
      }
    } catch {
      // 兼容旧键写回失败非致命
    }
    mirrorToWebLocalStorage(normalized);
  }

  async reset(): Promise<SettingsState> {
    const defaults = createDefaultSettingsState();
    await this.save(defaults);
    return defaults;
  }
}

export const settingsStorageService = new SettingsStorageService();
