/**
 * 吧台安卓原生能力与跨平台降级封装（04-android-native.md）：
 * - 屏幕常亮（Android FLAG_KEEP_SCREEN_ON / Web Screen Wake Lock API）策略与引用计数管理
 * - 震动触觉反馈（Android Vibration / Web navigator.vibrate）+ 设置开关全局门控
 * - 外部安全链接跳转（HTTPS 白名单 + Web window.open / Native Linking）
 * - 系统剪贴板写入（Web Clipboard API / execCommand 兜底 / Android ClipboardManager）
 * - 本地备份一键写入 Downloads/LiquidEngine/（JSON / CSV）
 *
 * 所有方法在 Web、模拟器或非原生环境下安全降级，绝不抛未捕获异常。
 */

import { useEffect } from 'react';
import { AppState, Linking, NativeModules, Platform, Vibration } from 'react-native';
import type { KeepScreenOnPolicy } from '@liquid/types';
import { resolveKeepScreenOnActive } from '@liquid/core';

interface LiquidBarNativeBridge {
  setKeepScreenOn?: (enabled: boolean) => void;
  saveToDownloads?: (filename: string, content: string, mimeType: string) => Promise<string>;
  copyToClipboard?: (text: string) => Promise<boolean>;
  versionName?: string;
  versionCode?: number;
}

interface WebWakeLockSentinelLike {
  released?: boolean;
  release?: () => Promise<void>;
}

interface WebNavigatorLike {
  clipboard?: { writeText?: (text: string) => Promise<void> };
  wakeLock?: { request?: (type: 'screen') => Promise<WebWakeLockSentinelLike> };
  vibrate?: (pattern: number | number[]) => boolean;
}

function getNativeBridge(): LiquidBarNativeBridge | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as Record<string, unknown>).LiquidBarNative;
  if (mod && typeof mod === 'object') {
    return mod as LiquidBarNativeBridge;
  }
  return null;
}

function getWebNavigator(): WebNavigatorLike | null {
  if (typeof navigator === 'undefined') return null;
  return navigator as unknown as WebNavigatorLike;
}

let activeKeepAwakeHolders = 0;
let currentKeepScreenOnPolicy: KeepScreenOnPolicy = 'auto';
let hapticsEnabledFlag = true;
let webWakeLockSentinel: WebWakeLockSentinelLike | null = null;
let webVisibilityListenerBound = false;

function isWebDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

function syncWebWakeLock(shouldKeepAwake: boolean): void {
  if (Platform.OS !== 'web') return;
  const nav = getWebNavigator();
  if (!nav?.wakeLock || typeof nav.wakeLock.request !== 'function') return;

  if (shouldKeepAwake && isWebDocumentVisible()) {
    if (webWakeLockSentinel && webWakeLockSentinel.released !== true) return;
    void nav.wakeLock
      .request('screen')
      .then((sentinel) => {
        webWakeLockSentinel = sentinel;
      })
      .catch(() => {
        // 浏览器策略或低电量模式拒绝 WakeLock 时静默降级
      });
    return;
  }

  if (webWakeLockSentinel) {
    const sentinel = webWakeLockSentinel;
    webWakeLockSentinel = null;
    if (typeof sentinel.release === 'function') {
      void sentinel.release().catch(() => undefined);
    }
  }
}

function ensureWebVisibilityListener(): void {
  if (Platform.OS !== 'web' || webVisibilityListenerBound) return;
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  webVisibilityListenerBound = true;
  document.addEventListener('visibilitychange', () => {
    syncKeepScreenOn(isWebDocumentVisible());
  });
}

function syncKeepScreenOn(isForeground = true): void {
  const shouldKeepAwake =
    isForeground &&
    resolveKeepScreenOnActive(currentKeepScreenOnPolicy, activeKeepAwakeHolders > 0);

  if (Platform.OS === 'web') {
    ensureWebVisibilityListener();
    syncWebWakeLock(shouldKeepAwake);
    return;
  }

  const bridge = getNativeBridge();
  if (!bridge?.setKeepScreenOn) return;
  try {
    bridge.setKeepScreenOn(shouldKeepAwake);
  } catch {
    // 忽略底层窗口状态切换瞬间的非致命异常
  }
}

/**
 * 同步更新全局屏幕常亮策略（由设置层与 ThemeProvider 调用）。
 */
export function setKeepScreenOnPolicy(policy: KeepScreenOnPolicy): void {
  currentKeepScreenOnPolicy = policy;
  const isForeground =
    Platform.OS === 'web' ? isWebDocumentVisible() : AppState.currentState === 'active';
  syncKeepScreenOn(isForeground);
}

/** 获取当前生效的屏幕常亮策略 */
export function getKeepScreenOnPolicy(): KeepScreenOnPolicy {
  return currentKeepScreenOnPolicy;
}

/** 直接按开关应用底层 WakeLock（供 HMI 控制服务或测试调用） */
export async function applyDirectKeepScreenOn(enabled: boolean): Promise<void> {
  if (Platform.OS === 'web') {
    ensureWebVisibilityListener();
    syncWebWakeLock(enabled);
    return;
  }
  const bridge = getNativeBridge();
  if (!bridge?.setKeepScreenOn) return;
  try {
    bridge.setKeepScreenOn(enabled);
  } catch {
    // 静默忽略非致命异常
  }
}

/**
 * 声明式屏幕常亮 Hook：
 * - 当策略为 `'auto'` 且 `active` 为 true 时激活常亮（SOP 执行 / 批量称重页）；
 * - 当策略为 `'always'` 时全工作台前台常亮；
 * - 当策略为 `'off'` 时全局禁用；
 * - 应用退后台或页面卸载时自动释放。
 */
export function useKeepScreenOn(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    activeKeepAwakeHolders += 1;
    syncKeepScreenOn(
      Platform.OS === 'web' ? isWebDocumentVisible() : AppState.currentState === 'active',
    );

    const sub = AppState.addEventListener('change', (nextState) => {
      syncKeepScreenOn(nextState === 'active');
    });

    return () => {
      sub.remove();
      activeKeepAwakeHolders = Math.max(0, activeKeepAwakeHolders - 1);
      syncKeepScreenOn(
        Platform.OS === 'web' ? isWebDocumentVisible() : AppState.currentState === 'active',
      );
    };
  }, [active]);
}

export type BarHapticKind = 'tap' | 'step_done' | 'timer_done' | 'warning';

/**
 * 同步更新触觉反馈总开关（关闭后全部既有业务页面自动静音）。
 */
export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabledFlag = enabled;
}

/** 读取当前触觉反馈总开关状态 */
export function isHapticsEnabled(): boolean {
  return hapticsEnabledFlag;
}

/**
 * 吧台嘈杂环境触觉反馈（依赖已有 VIBRATE 权限；Web 端降级尝试 navigator.vibrate）。
 */
export function triggerHaptic(kind: BarHapticKind): void {
  if (!hapticsEnabledFlag) return;

  if (Platform.OS === 'web') {
    const nav = getWebNavigator();
    if (!nav?.vibrate) return;
    try {
      switch (kind) {
        case 'tap':
          nav.vibrate(20);
          break;
        case 'step_done':
          nav.vibrate([35, 45, 60]);
          break;
        case 'timer_done':
          nav.vibrate([120, 70, 120, 70, 200]);
          break;
        case 'warning':
          nav.vibrate([80, 50, 140]);
          break;
      }
    } catch {
      // 浏览器未授权或不支持震动，静默忽略
    }
    return;
  }

  try {
    switch (kind) {
      case 'tap':
        Vibration.vibrate(25);
        break;
      case 'step_done':
        Vibration.vibrate([0, 40, 50, 70]);
        break;
      case 'timer_done':
        Vibration.vibrate([0, 140, 80, 140, 80, 240]);
        break;
      case 'warning':
        Vibration.vibrate([0, 90, 60, 160]);
        break;
    }
  } catch {
    // 部分模拟器无震动马达，静默忽略
  }
}

export interface DownloadsExportResult {
  savedPath: string | null;
  fallbackNeeded: boolean;
  error?: string;
}

/**
 * 将 JSON / CSV 备份文件直接保存到 Android 本地 Downloads/LiquidEngine/ 目录。
 * 非 Android 原生环境返回 fallbackNeeded: true，便于调用方回退到系统分享或剪贴板。
 */
export async function saveBackupToDownloads(
  filename: string,
  content: string,
  mimeType: string,
): Promise<DownloadsExportResult> {
  const bridge = getNativeBridge();
  if (!bridge?.saveToDownloads) {
    return { savedPath: null, fallbackNeeded: true };
  }
  try {
    const savedPath = await bridge.saveToDownloads(filename, content, mimeType);
    return { savedPath, fallbackNeeded: false };
  } catch (err) {
    return {
      savedPath: null,
      fallbackNeeded: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 将文本复制到系统剪贴板（Web 优先 Clipboard API + execCommand 兜底，Android 走原生 ClipboardManager）。
 * 无法直接写入剪贴板时返回 false，由上层决定是否回退到系统分享或手动复制提示。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const nav = getWebNavigator();
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      // 若浏览器权限限制导致失败，继续尝试后续降级路径
    }
  }

  // Web 非 HTTPS 环境下轻量 execCommand 兜底
  if (
    Platform.OS === 'web' &&
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function' &&
    typeof document.execCommand === 'function' &&
    document.body
  ) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (ok) return true;
    } catch {
      // 降级失败，继续检查原生桥接
    }
  }

  const bridge = getNativeBridge();
  if (bridge?.copyToClipboard) {
    try {
      const ok = await bridge.copyToClipboard(text);
      return ok === true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * 安全打开外部 HTTPS 链接（供 GitHub Releases、GitHub Issues、开源仓库共用）。
 * 仅允许 `https://` 协议，阻断 `javascript:` / `file:` 等非安全 Scheme。
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!/^https:\/\/.+/i.test(trimmed)) {
    return false;
  }

  if (
    typeof globalThis !== 'undefined' &&
    'window' in globalThis &&
    typeof (globalThis as { window?: { open?: (u: string, t: string, f: string) => unknown } })
      .window?.open === 'function'
  ) {
    try {
      const win = (
        globalThis as { window: { open: (u: string, t: string, f: string) => unknown } }
      ).window;
      const opened = win.open(trimmed, '_blank', 'noopener,noreferrer');
      if (opened) return true;
    } catch {
      // 回退到 RN Linking
    }
  }

  try {
    const canOpen = await Linking.canOpenURL(trimmed);
    if (!canOpen) return false;
    await Linking.openURL(trimmed);
    return true;
  } catch {
    return false;
  }
}
