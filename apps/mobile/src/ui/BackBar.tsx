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
    <View className="flex-row items-center justify-between gap-3">
      <PressableRow
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={label}
        className="h-10 flex-row items-center gap-1.5 rounded-xl border border-veil/10 bg-veil/[0.04] pl-2.5 pr-3.5"
      >
        <Text className="text-[15px] leading-5 text-accent">‹</Text>
        <Text className={cx('text-[12px] font-semibold text-soft')}>{label}</Text>
      </PressableRow>
      {title ? (
        <Text className="flex-1 text-right text-[11px] text-dim" numberOfLines={1}>
          {title}
        </Text>
      ) : null}
      {right}
    </View>
  );
}