/**
 * 顶部返回栏 —— 详情层用。
 *
 * 为什么不做成「悬浮返回键」：吧台是单手操作，悬浮键容易和内容重叠；
 * 放成一条固定高度的横条，拇指永远知道它在哪。
 */

import React from 'react';
import { Text, View } from 'react-native';
import { cx, PressableRow } from './liquid';

export function BackBar({
  label,
  title,
  onBack,
  right,
}: {
  /** 「返回配方库」这种明确去向，比单写「返回」更好懂 */
  label: string;
  title?: string;
  onBack: () => void;
  right?: React.ReactNode;
}): React.JSX.Element {
  return (
    <View className="flex-row items-center justify-between gap-2">
      <PressableRow
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={label}
        className="min-h-[44px] shrink-0 flex-row items-center gap-1.5 rounded-xl border border-line bg-surface pl-2.5 pr-3"
      >
        <Text className="text-[15px] leading-5 text-accent">‹</Text>
        <Text className={cx('text-[12px] font-semibold text-soft')} numberOfLines={1}>
          {label}
        </Text>
      </PressableRow>
      {title ? (
        <Text className="min-w-0 flex-1 text-right text-[11px] text-dim" numberOfLines={1}>
          {title}
        </Text>
      ) : null}
      {right ? <View className="shrink-0">{right}</View> : null}
    </View>
  );
}