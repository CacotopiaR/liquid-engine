/**
 * 吧台安卓原生能力封装（04-android-native.md）：
 * - 屏幕常亮（FLAG_KEEP_SCREEN_ON）引用计数管理 + App 退后台自动释放
 * - 震动触觉反馈（称重勾选 / SOP 倒计时完成 / 感官絮凝预警）
 * - 本地备份一键写入 Downloads/LiquidEngine/（JSON / CSV）
 *
 * 所有方法在 Web 或非原生环境下安全降级，不会抛异常。
 */

import { useEffect } from 'react';
import { AppState, NativeModules, Platform, Vibration } from 'react-native';

interface LiquidBarNativeBridge {
  setKeepScreenOn?: (enabled: boolean) => void;
  saveToDownloads?: (filename: string, content: string, mimeType: string) => Promise<string>;
  copyToClipboard?: (text: string) => Promise<boolean>;
}

function getNativeBridge(): LiquidBarNativeBridge | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as Record<string, unknown>).LiquidBarNative;
  if (mod && typeof mod === 'object') {
    return mod as LiquidBarNativeBridge;
  }
  return null;
}

let activeKeepAwakeHolders = 0;

function syncKeepScreenOn(isForeground = true): void {
  const bridge = getNativeBridge();
  if (!bridge?.setKeepScreenOn) return;
  try {
    bridge.setKeepScreenOn(isForeground && activeKeepAwakeHolders > 0);
  } catch {
    // 忽略底层窗口状态切换瞬间的非致命异常
  }
}

/**
 * 声明式屏幕常亮 Hook：
 * 当 active 为 true 时自动激活 Android FLAG_KEEP_SCREEN_ON；
 * 退出页面、active 变为 false 或应用进入后台时立即释放。
 */
export function useKeepScreenOn(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    activeKeepAwakeHolders += 1;
    syncKeepScreenOn(AppState.currentState === 'active');

    const sub = AppState.addEventListener('change', (nextState) => {
      syncKeepScreenOn(nextState === 'active');
    });

    return () => {
      sub.remove();
      activeKeepAwakeHolders = Math.max(0, activeKeepAwakeHolders - 1);
      syncKeepScreenOn(AppState.currentState === 'active');
    };
  }, [active]);
}

export type BarHapticKind = 'tap' | 'step_done' | 'timer_done' | 'warning';

/**
 * 吧台嘈杂环境触觉反馈（依赖已有 VIBRATE 权限）。
 */
export function triggerHaptic(kind: BarHapticKind): void {
  if (Platform.OS === 'web') return;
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
 * 将文本复制到系统剪贴板（Web 走 navigator.clipboard，Android 走原生 ClipboardManager）。
 * 无法直接写入剪贴板时返回 false，由上层决定是否回退到系统分享或手动复制提示。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 若浏览器权限限制导致失败，继续尝试原生桥接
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
