/**
 * 应用版本号单一读取真源。
 *
 * 读取策略（零 Android 原生改动，同时兼容未来原生扩展）：
 *   1. 若未来原生模块 `LiquidBarNative` 暴露了 `versionName` / `versionCode` 常量，优先采用；
 *   2. 默认回退读取 `apps/mobile/app.json` 中的 `expo.version` 与 `expo.android.versionCode`
 *      （由 `scripts/build-apk.ps1` 在打包时执行 `app.json === build.gradle === aapt` 三重校验保障一致）。
 */

import { NativeModules, Platform } from 'react-native';
import type { AppVersionInfo } from '@liquid/types';
import appConfig from '../../../app.json';

interface NativeVersionConstants {
  versionName?: unknown;
  versionCode?: unknown;
}

function readNativeVersionConstants(): { version: string; buildCode: number | null } | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as Record<string, unknown>).LiquidBarNative as
    | NativeVersionConstants
    | undefined;
  if (!mod || typeof mod !== 'object') return null;
  if (typeof mod.versionName !== 'string' || mod.versionName.trim().length === 0) {
    return null;
  }
  const buildCode =
    typeof mod.versionCode === 'number' && Number.isInteger(mod.versionCode)
      ? mod.versionCode
      : null;
  return {
    version: mod.versionName.trim(),
    buildCode,
  };
}

function resolvePlatform(): AppVersionInfo['platform'] {
  if (Platform.OS === 'android' || Platform.OS === 'ios' || Platform.OS === 'web') {
    return Platform.OS;
  }
  return 'unknown';
}

/**
 * 动态/统一读取当前应用版本信息。
 */
export function getAppVersionInfo(): AppVersionInfo {
  const platform = resolvePlatform();
  const nativeInfo = readNativeVersionConstants();
  if (nativeInfo) {
    return {
      version: nativeInfo.version,
      buildCode: nativeInfo.buildCode,
      platform,
      source: 'native',
    };
  }

  const rawVersion = appConfig?.expo?.version;
  const version =
    typeof rawVersion === 'string' && rawVersion.trim().length > 0 ? rawVersion.trim() : '0.4.2';

  const rawBuildCode = appConfig?.expo?.android?.versionCode;
  const buildCode =
    typeof rawBuildCode === 'number' && Number.isInteger(rawBuildCode) ? rawBuildCode : null;

  return {
    version,
    buildCode,
    platform,
    source: 'app_config',
  };
}
