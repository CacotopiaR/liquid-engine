/**
 * T3-1 非理想溶液边界与误差带展示组件（OLED 暗光低眩光风格）。
 *
 * - 理想稀溶液区间且无警告时：渲染单行紧凑精度注脚，不打扰常规阅读。
 * - 进入乙醇-水高醇收缩区或非理想边界区（三元高醇高糖 / 极端浓度 / 非均相悬浮 / 密度异常）时：
 *   展示体系标签、等宽误差带（tabular-nums）与逐条工程校准建议。
 */

import React from 'react';
import { Text, View } from 'react-native';
import type { PhysicsAccuracyProfile } from '@liquid/types';
import { useTr } from '../i18n';
import { cx, Mono } from './liquid';

export function PhysicsAccuracyBanner({
  profile,
  compact = false,
  testID,
}: {
  profile: PhysicsAccuracyProfile;
  compact?: boolean;
  testID?: string;
}): React.JSX.Element {
  const tr = useTr();
  const hasCaution = profile.warnings.some((w) => w.severity === 'caution');
  const hasInfo = profile.warnings.length > 0;

  if (!profile.isNonIdeal && !hasInfo) {
    return (
      <View
        testID={testID}
        className="flex-row items-center justify-between gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] px-3 py-2"
      >
        <Text className="min-w-0 flex-1 text-[11px] text-dim" numberOfLines={1}>
          {profile.label}
        </Text>
        <Mono className="shrink-0 text-[10px] text-muted">
          ±{profile.errorBand.abvMarginPct}% ABV · ±{profile.errorBand.brixMarginPct}°Bx
        </Mono>
      </View>
    );
  }

  return (
    <View
      testID={testID}
      className={cx(
        'gap-2 rounded-xl border p-3',
        hasCaution
          ? 'border-too-sweet/45 bg-too-sweet/[0.08]'
          : 'border-accent/35 bg-accent/[0.06]',
      )}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text
          className={cx(
            'min-w-0 flex-1 text-[12px] font-bold',
            hasCaution ? 'text-too-sweet' : 'text-accent',
          )}
          numberOfLines={1}
        >
          {hasCaution ? '△ ' : '◈ '}
          {profile.label}
        </Text>
        <Mono
          className={cx(
            'shrink-0 text-[10px] font-semibold',
            hasCaution ? 'text-too-sweet' : 'text-accent',
          )}
        >
          ±{profile.errorBand.abvMarginPct}% ABV · ±{profile.errorBand.volumeMarginPct}% Vol
        </Mono>
      </View>

      {compact ? (
        <Text className="text-[11px] leading-4 text-soft">{profile.summary}</Text>
      ) : (
        <View className="gap-2">
          <View className="flex-row flex-wrap gap-x-3 gap-y-1">
            <Mono className="text-[10px] text-muted">
              ABV ±{profile.errorBand.abvMarginPct}%
            </Mono>
            <Mono className="text-[10px] text-muted">
              Brix ±{profile.errorBand.brixMarginPct}°Bx
            </Mono>
            <Mono className="text-[10px] text-muted">
              {tr('体积', 'Vol')} ±{profile.errorBand.volumeMarginPct}%
            </Mono>
            <Mono className="text-[10px] text-muted">
              {tr('质量', 'Mass')} ±{profile.errorBand.weightMarginPct}%
            </Mono>
          </View>

          {profile.warnings.map((w) => (
            <View
              key={w.kind}
              className="gap-0.5 rounded-lg border border-veil/10 bg-bg/50 px-2.5 py-2"
            >
              <Text
                className={cx(
                  'text-[11px] font-semibold',
                  w.severity === 'caution' ? 'text-too-sweet' : 'text-accent',
                )}
              >
                {w.title}
              </Text>
              <Text className="text-[11px] leading-4 text-soft">{w.message}</Text>
              <Text className="text-[10px] leading-4 text-muted">
                {tr('建议：', 'Tip: ')}
                {w.advice}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
