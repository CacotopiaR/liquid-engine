/**
 * Zustand 设置状态中枢（`@liquid/state`）。
 *
 * 设计原则：
 *   1. 内存先行（即时响应 UI 切换），异步落盘至统一 `KeyValueStorageAdapter`（SQLite `kv_store` / Web 兼容层）。
 *   2. 向后兼容旧键 `liquid.themeMode.v1`：首次读取新键 `liquid.settings.v1` 为空时自动无损升级，
 *      不删除存量旧键；写回新键时按需镜像维护旧键以防降级异常。
 *   3. 支持 Web 端同步预水合（`prehydrateSync`）与原生端启动前并行水合（`hydrate`），彻底消除启动主题闪烁（FOUC）。
 *   4. 物理隔离于配方库传输导出（`liquid-engine.transfer`）与密钥库（`secretStorage`）。
 */

import { create } from 'zustand';
import type {
  HmiSettings,
  KeyValueStorageAdapter,
  LanguagePreference,
  SettingsPatch,
  SettingsState,
  ThemePreference,
} from '@liquid/types';
import {
  applySettingsPatch,
  createDefaultSettingsState,
  normalizeSettingsState,
} from '@liquid/core';
import { getKeyValueAdapter } from '../persistence/adapters';

export const SETTINGS_STORAGE_KEY = 'liquid.settings.v1';
export const LEGACY_THEME_STORAGE_KEY = 'liquid.themeMode.v1';
export const VERSION_CHECK_CACHE_KEY = 'liquid.version-check-cache.v1';

export interface SettingsStoreState {
  settings: SettingsState;
  /** 是否已完成本地持久化水合（用于 AppShell 门控防 FOUC） */
  hydrated: boolean;
  /** 内部写版本号，避免异步水合回写覆盖用户刚触发的修改 */
  _revision: number;

  /** Web 端渲染前同步预水合（0 帧防 FOUC） */
  prehydrateSync: (initial: SettingsState) => void;
  /** 从当前注册的 KV 适配器异步水合（兼容旧键 liquid.themeMode.v1 自动迁移） */
  hydrate: (kv?: KeyValueStorageAdapter) => Promise<SettingsState>;
  /** 增量更新设置并落盘 */
  updateSettings: (patch: SettingsPatch, kv?: KeyValueStorageAdapter) => Promise<SettingsState>;
  /** 快捷更新主题偏好 */
  setThemePreference: (
    themePreference: ThemePreference,
    kv?: KeyValueStorageAdapter,
  ) => Promise<SettingsState>;
  /** 快捷更新语言偏好 */
  setLanguagePreference: (
    languagePreference: LanguagePreference,
    kv?: KeyValueStorageAdapter,
  ) => Promise<SettingsState>;
  /** 快捷更新 HMI 参数 */
  updateHmi: (
    hmi: Partial<HmiSettings>,
    kv?: KeyValueStorageAdapter,
  ) => Promise<SettingsState>;
  /** 恢复默认设置并落盘 */
  resetSettings: (kv?: KeyValueStorageAdapter) => Promise<SettingsState>;
}

function resolveKv(override?: KeyValueStorageAdapter): KeyValueStorageAdapter | null {
  if (override) return override;
  try {
    return getKeyValueAdapter();
  } catch {
    return null;
  }
}

async function persistSettingsToKv(
  kv: KeyValueStorageAdapter | null,
  state: SettingsState,
): Promise<void> {
  if (!kv) return;
  try {
    await kv.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 落盘失败不回滚内存生效状态，保持离线可用
  }

  // 兼容旧键镜像：显式 dark/light 写回，切回 system 时清除旧键避免回退冲突
  try {
    if (state.themePreference === 'dark' || state.themePreference === 'light') {
      await kv.setItem(LEGACY_THEME_STORAGE_KEY, state.themePreference);
    } else {
      await kv.removeItem(LEGACY_THEME_STORAGE_KEY);
    }
  } catch {
    // 兼容键写回失败非致命
  }
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: createDefaultSettingsState(),
  hydrated: false,
  _revision: 0,

  prehydrateSync(initial) {
    const normalized = normalizeSettingsState(initial);
    set((s) => ({
      settings: normalized,
      hydrated: true,
      _revision: s._revision + 1,
    }));
  },

  async hydrate(kvOverride) {
    const startRevision = get()._revision;
    const kv = resolveKv(kvOverride);
    if (!kv) {
      set({ hydrated: true });
      return get().settings;
    }

    let rawNew: string | null = null;
    let rawLegacy: string | null = null;
    try {
      rawNew = await kv.getItem(SETTINGS_STORAGE_KEY);
      if (rawNew === null) {
        rawLegacy = await kv.getItem(LEGACY_THEME_STORAGE_KEY);
      }
    } catch {
      set({ hydrated: true });
      return get().settings;
    }

    let parsedNew: unknown = null;
    if (rawNew !== null) {
      try {
        parsedNew = JSON.parse(rawNew);
      } catch {
        parsedNew = null;
      }
    }

    const normalized = normalizeSettingsState(parsedNew, {
      legacyThemeMode: rawLegacy,
    });

    // 若水合期间用户已手动修改设置，则保留用户新值，仅标记 hydrated
    if (get()._revision !== startRevision) {
      set({ hydrated: true });
      return get().settings;
    }

    set({ settings: normalized, hydrated: true });

    // 若是从旧键 liquid.themeMode.v1 迁移而来，则补写新键（不删除旧键）
    if (rawNew === null && (rawLegacy === 'dark' || rawLegacy === 'light')) {
      try {
        await kv.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // 补写失败可于下次启动重试
      }
    }

    return normalized;
  },

  async updateSettings(patch, kvOverride) {
    const next = applySettingsPatch(get().settings, patch);
    set((s) => ({
      settings: next,
      hydrated: true,
      _revision: s._revision + 1,
    }));
    await persistSettingsToKv(resolveKv(kvOverride), next);
    return next;
  },

  async setThemePreference(themePreference, kvOverride) {
    return get().updateSettings({ themePreference }, kvOverride);
  },

  async setLanguagePreference(languagePreference, kvOverride) {
    return get().updateSettings({ languagePreference }, kvOverride);
  },

  async updateHmi(hmi, kvOverride) {
    return get().updateSettings({ hmi }, kvOverride);
  },

  async resetSettings(kvOverride) {
    const next = createDefaultSettingsState();
    set((s) => ({
      settings: next,
      hydrated: true,
      _revision: s._revision + 1,
    }));
    await persistSettingsToKv(resolveKv(kvOverride), next);
    return next;
  },
}));
