/**
 * 人机交互（HMI）运行时控制服务（`IHmiControllerService` 实现）。
 *
 * 统一桥接：
 *   - 屏幕常亮策略（Android FLAG_KEEP_SCREEN_ON / Web WakeLock）
 *   - 触觉反馈全局开关门控与试震
 *   - 信息密度与字号缩放派生指标（严格保障最小触控热区 >= 48px）
 */

import type {
  HmiSettings,
  HmiVisualMetrics,
  KeepScreenOnPolicy,
} from '@liquid/types';
import { resolveHmiVisualMetrics, resolveKeepScreenOnActive } from '@liquid/core';
import {
  applyDirectKeepScreenOn,
  setHapticsEnabled as setNativeHapticsEnabled,
  setKeepScreenOnPolicy,
  triggerHaptic,
  type BarHapticKind,
} from '../../native/barNative';

export interface IHmiControllerService {
  /** 判定给定策略与页面需求下是否应保持屏幕常亮 */
  shouldKeepScreenOn(policy: KeepScreenOnPolicy, pageRequiresAwake: boolean): boolean;
  /** 同步触发或释放底层 WakeLock（Android FLAG_KEEP_SCREEN_ON / Web WakeLock API） */
  applyKeepScreenOn(enabled: boolean): Promise<void>;
  /** 同步全局屏幕常亮策略 */
  syncKeepScreenOnPolicy(policy: KeepScreenOnPolicy): void;
  /** 同步设置触觉反馈总开关 */
  setHapticsEnabled(enabled: boolean): void;
  /** 触发一次设置页预览震动（受 hapticsEnabled 开关门控） */
  triggerPreviewHaptic(kind?: BarHapticKind): void;
  /** 计算当前 HMI 视觉缩放指标 */
  resolveVisualMetrics(hmi: Pick<HmiSettings, 'density' | 'fontScale'>): HmiVisualMetrics;
}

export class HmiControllerService implements IHmiControllerService {
  shouldKeepScreenOn(policy: KeepScreenOnPolicy, pageRequiresAwake: boolean): boolean {
    return resolveKeepScreenOnActive(policy, pageRequiresAwake);
  }

  async applyKeepScreenOn(enabled: boolean): Promise<void> {
    await applyDirectKeepScreenOn(enabled);
  }

  syncKeepScreenOnPolicy(policy: KeepScreenOnPolicy): void {
    setKeepScreenOnPolicy(policy);
  }

  setHapticsEnabled(enabled: boolean): void {
    setNativeHapticsEnabled(enabled);
  }

  triggerPreviewHaptic(kind: BarHapticKind = 'step_done'): void {
    triggerHaptic(kind);
  }

  resolveVisualMetrics(hmi: Pick<HmiSettings, 'density' | 'fontScale'>): HmiVisualMetrics {
    return resolveHmiVisualMetrics(hmi);
  }
}

export const hmiControllerService = new HmiControllerService();
