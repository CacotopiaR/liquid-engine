import {
  applySettingsPatch,
  compareSemVer,
  createDefaultSettingsState,
  isNewerSemVer,
  normalizeSemVer,
  normalizeSettingsState,
  parseSemVer,
  resolveHmiVisualMetrics,
  resolveKeepScreenOnActive,
  resolveThemeMode,
} from '../src';

describe('settings SemVer 2.0.0 comparator', () => {
  it('解析标准版本、v 前缀、预发布与构建元数据', () => {
    expect(parseSemVer('v0.4.1')).toMatchObject({
      major: 0,
      minor: 4,
      patch: 1,
      prerelease: [],
      build: [],
    });
    expect(parseSemVer('1.2.3-beta.10+sha.abc')).toMatchObject({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['beta', 10],
      build: ['sha', 'abc'],
    });
    expect(normalizeSemVer(' V0.5.0-rc.2+build.15 ')).toBe('0.5.0-rc.2');
    expect(parseSemVer('invalid')).toBeNull();
    expect(parseSemVer('0.4')).toBeNull();
  });

  it('严格遵循 SemVer 2.0.0 优先级顺序', () => {
    expect(compareSemVer('0.4.1', '0.4.2')).toBe(-1);
    expect(compareSemVer('0.4.1', 'v0.4.1')).toBe(0);
    expect(compareSemVer('0.5.0', '0.4.9')).toBe(1);
    expect(compareSemVer('1.0.0-alpha.1', '1.0.0-alpha.2')).toBe(-1);
    expect(compareSemVer('1.0.0-alpha.2', '1.0.0-alpha.10')).toBe(-1);
    expect(compareSemVer('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareSemVer('1.0.0+build.1', '1.0.0+build.99')).toBe(0);
    expect(compareSemVer('0.4.1', 'not-a-version')).toBeNull();
    expect(isNewerSemVer('0.4.1', 'v0.5.0')).toBe(true);
    expect(isNewerSemVer('0.4.1', 'v0.4.1')).toBe(false);
    expect(isNewerSemVer('0.4.1', 'v0.4.1-beta.1')).toBe(false);
  });
});

describe('settings normalization & HMI derivations', () => {
  it('旧键 liquid.themeMode.v1 自动平滑升级为 SettingsState', () => {
    const migrated = normalizeSettingsState(null, {
      legacyThemeMode: 'light',
      nowIso: '2026-12-14T10:00:00.000Z',
    });
    expect(migrated).toEqual({
      schemaVersion: 1,
      themePreference: 'light',
      languagePreference: 'system',
      hmi: {
        keepScreenOn: 'auto',
        hapticsEnabled: true,
        density: 'comfortable',
        fontScale: 'md',
      },
      updatedAt: '2026-12-14T10:00:00.000Z',
    });
  });

  it('非法字段自动安全回退默认值，不抛异常', () => {
    const cleaned = normalizeSettingsState(
      {
        themePreference: 'neon',
        hmi: {
          keepScreenOn: 'invalid',
          hapticsEnabled: 'yes',
          density: 'huge',
          fontScale: 999,
        },
      },
      { nowIso: '2026-12-14T10:00:00.000Z' },
    );
    expect(cleaned).toEqual(createDefaultSettingsState('2026-12-14T10:00:00.000Z'));
  });

  it('增量补丁仅修改指定字段并保持不可变', () => {
    const base = createDefaultSettingsState('2026-12-14T10:00:00.000Z');
    const next = applySettingsPatch(
      base,
      {
        themePreference: 'system',
        hmi: { fontScale: 'lg', hapticsEnabled: false },
      },
      '2026-12-14T11:00:00.000Z',
    );
    expect(next.themePreference).toBe('system');
    expect(next.hmi.fontScale).toBe('lg');
    expect(next.hmi.hapticsEnabled).toBe(false);
    expect(next.hmi.keepScreenOn).toBe('auto');
    expect(base.themePreference).toBe('dark');
  });

  it('主题解析、屏幕常亮策略与热区下限严格符合吧台规范', () => {
    expect(resolveThemeMode('system', 'light')).toBe('light');
    expect(resolveThemeMode('system', 'dark')).toBe('dark');
    expect(resolveThemeMode('system', null)).toBe('dark');
    expect(resolveThemeMode('dark', 'light')).toBe('dark');
    expect(resolveThemeMode('light', 'dark')).toBe('light');

    expect(resolveKeepScreenOnActive('auto', false)).toBe(false);
    expect(resolveKeepScreenOnActive('auto', true)).toBe(true);
    expect(resolveKeepScreenOnActive('always', false)).toBe(true);
    expect(resolveKeepScreenOnActive('off', true)).toBe(false);

    expect(resolveHmiVisualMetrics({ density: 'compact', fontScale: 'sm' }).minTouchTargetPx).toBeGreaterThanOrEqual(48);
    expect(resolveHmiVisualMetrics({ density: 'relaxed', fontScale: 'xl' })).toMatchObject({
      fontMultiplier: 1.24,
      spacingMultiplier: 1.18,
      minTouchTargetPx: 56,
    });
  });
});
