/**
 * 脱敏运行环境诊断采集与离线连通性探针。
 *
 * 安全红线：
 *   - 本模块禁止导入 `@liquid/state`、`aiConfig` 或 `localStorage`，
 *     从静态依赖层保证绝不会读取用户的私有配方、原料库、SOP 工艺或 API Key。
 */

import { Platform } from 'react-native';
import { TRANSFER_VERSION } from '@liquid/core';
import type { FeedbackDiagnostics } from '@liquid/types';
import appConfig from '../../../app.json';

const APP_VERSION: string =
  typeof appConfig?.expo?.version === 'string' && appConfig.expo.version.trim().length > 0
    ? appConfig.expo.version.trim()
    : '0.2.10';

const SCHEMA_VERSION = `transfer-v${TRANSFER_VERSION}`;

function resolveSanitizedUserAgent(): string {
  if (Platform.OS === 'web') {
    const nav = (globalThis as { navigator?: { userAgent?: string } }).navigator;
    if (nav?.userAgent && typeof nav.userAgent === 'string') {
      return nav.userAgent.slice(0, 120);
    }
    return 'web';
  }
  return `${Platform.OS} ${String(Platform.Version)}`;
}

/**
 * 采集严格脱敏后的运行环境诊断信息。
 */
export function collectSanitizedDiagnostics(isOnline: boolean): FeedbackDiagnostics {
  return {
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    platform: Platform.OS,
    userAgent: resolveSanitizedUserAgent(),
    isOnline,
    timestamp: new Date().toISOString(),
  };
}

/**
 * 轻量异步网络连通性探测（永不阻塞页面打开）。
 *
 * - Web 端优先遵循 `navigator.onLine`，避免跨站 HEAD 探针受浏览器 CORS 误判。
 * - 原生端执行短超时 `HEAD` 请求，以区分飞行模式/断网与可访问外网状态。
 */
export async function probeFeedbackConnectivity(
  targetUrl?: string | null,
  timeoutMs = 3000,
): Promise<boolean> {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  if (nav && typeof nav.onLine === 'boolean' && !nav.onLine) {
    return false;
  }

  if (Platform.OS === 'web') {
    if (nav && typeof nav.onLine === 'boolean') {
      return nav.onLine;
    }
    return true;
  }

  const probeUrl =
    targetUrl && /^https?:\/\/.+/i.test(targetUrl)
      ? targetUrl
      : 'https://github.com/CacotopiaR/liquid-engine';

  if (typeof fetch !== 'function') {
    return false;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(probeUrl, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
