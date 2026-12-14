import {
  LEGACY_THEME_STORAGE_KEY,
  MemoryKeyValueAdapter,
  SETTINGS_STORAGE_KEY,
  useSettingsStore,
} from '../src';

describe('useSettingsStore persistence & legacy migration', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      settings: {
        schemaVersion: 1,
        themePreference: 'dark',
        languagePreference: 'system',
        hmi: {
          keepScreenOn: 'auto',
          hapticsEnabled: true,
          density: 'comfortable',
          fontScale: 'md',
        },
        updatedAt: '2026-12-14T00:00:00.000Z',
      },
      hydrated: false,
      _revision: 0,
    });
  });

  it('从旧键 liquid.themeMode.v1 自动迁移到 liquid.settings.v1 且保留旧键', async () => {
    const kv = new MemoryKeyValueAdapter();
    await kv.setItem(LEGACY_THEME_STORAGE_KEY, 'light');

    const loaded = await useSettingsStore.getState().hydrate(kv);
    expect(useSettingsStore.getState().hydrated).toBe(true);
    expect(loaded.themePreference).toBe('light');
    expect(loaded.hmi.keepScreenOn).toBe('auto');

    // 新键已补写，旧键保留
    expect(await kv.getItem(LEGACY_THEME_STORAGE_KEY)).toBe('light');
    const persisted = await kv.getItem(SETTINGS_STORAGE_KEY);
    expect(persisted).not.toBeNull();
    expect(JSON.parse(persisted!).themePreference).toBe('light');
  });

  it('增量更新主题与 HMI 持久化往返一致，切回 system 时清除旧主题键', async () => {
    const kv = new MemoryKeyValueAdapter();

    await useSettingsStore.getState().setThemePreference('light', kv);
    expect(await kv.getItem(LEGACY_THEME_STORAGE_KEY)).toBe('light');

    await useSettingsStore.getState().updateHmi(
      { keepScreenOn: 'always', hapticsEnabled: false, density: 'relaxed', fontScale: 'xl' },
      kv,
    );
    await useSettingsStore.getState().setThemePreference('system', kv);
    expect(await kv.getItem(LEGACY_THEME_STORAGE_KEY)).toBeNull();

    // 模拟冷重启重新水合
    useSettingsStore.setState({ hydrated: false, _revision: 0 });
    const reloaded = await useSettingsStore.getState().hydrate(kv);
    expect(reloaded.themePreference).toBe('system');
    expect(reloaded.hmi).toEqual({
      keepScreenOn: 'always',
      hapticsEnabled: false,
      density: 'relaxed',
      fontScale: 'xl',
    });
  });

  it('损坏 JSON 不崩溃，安全回退默认设置', async () => {
    const kv = new MemoryKeyValueAdapter();
    await kv.setItem(SETTINGS_STORAGE_KEY, '{broken-json');

    const loaded = await useSettingsStore.getState().hydrate(kv);
    expect(useSettingsStore.getState().hydrated).toBe(true);
    expect(loaded.themePreference).toBe('dark');
    expect(loaded.hmi.hapticsEnabled).toBe(true);
  });

  it('重置设置恢复全部默认值并写盘', async () => {
    const kv = new MemoryKeyValueAdapter();
    await useSettingsStore.getState().updateSettings(
      {
        themePreference: 'light',
        hmi: { keepScreenOn: 'off', hapticsEnabled: false, density: 'compact', fontScale: 'xl' },
      },
      kv,
    );

    const reset = await useSettingsStore.getState().resetSettings(kv);
    expect(reset.themePreference).toBe('dark');
    expect(reset.languagePreference).toBe('system');
    expect(reset.hmi).toEqual({
      keepScreenOn: 'auto',
      hapticsEnabled: true,
      density: 'comfortable',
      fontScale: 'md',
    });
    expect(await kv.getItem(LEGACY_THEME_STORAGE_KEY)).toBe('dark');
  });

  it('语言偏好持久化往返一致，旧版无 languagePreference 的设置默认回退为 system', async () => {
    const kv = new MemoryKeyValueAdapter();
    await kv.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        themePreference: 'light',
        hmi: {
          keepScreenOn: 'auto',
          hapticsEnabled: true,
          density: 'comfortable',
          fontScale: 'md',
        },
        updatedAt: '2026-12-14T00:00:00.000Z',
      }),
    );

    const legacyLoaded = await useSettingsStore.getState().hydrate(kv);
    expect(legacyLoaded.languagePreference).toBe('system');

    await useSettingsStore.getState().setLanguagePreference('en', kv);
    useSettingsStore.setState({ hydrated: false, _revision: 0 });
    const reloaded = await useSettingsStore.getState().hydrate(kv);
    expect(reloaded.languagePreference).toBe('en');

    await useSettingsStore.getState().setLanguagePreference('zh', kv);
    expect(useSettingsStore.getState().settings.languagePreference).toBe('zh');
  });
});
