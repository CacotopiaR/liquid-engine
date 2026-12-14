/**
 * LiquidEngine 高对比度暗色工作台 UI 基础件 —— NativeWind 版。
 *
 * 设计语言（克制工作台风格，严禁霓虹光晕与杂乱渐变）：
 *   - 深炭黑背景 #09090B，微浮起卡片 #121215，低对比 1px 极细描边 #24242A
 *   - 高对比主文字 #F4F4F6 + 弱化副文字 + 暖金/琥珀强调色 #E5A83B
 *   - 关键理化数值（ABV、Brix、TA、ml、g 等）统一使用 tabular-nums 等宽排版
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { BalanceVerdict } from '@liquid/types';
import { useSpacing, useTheme, useThemeColors } from '../theme/ThemeProvider';
import { useTr } from '../i18n';

/** 轻量 className 拼接，不引 clsx */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/**
 * RN 的 fontFamily 只认单个字体名，不解析 CSS 字体栈。
 * 所以 font-mono 类负责 web，这里按平台补一个真实可用的等宽字体。
 */
export const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const TABULAR_NUMS_STYLE: TextStyle = {
  fontVariant: ['tabular-nums'],
};

const MONO_STYLE: TextStyle = {
  fontFamily: MONO_FONT,
  fontVariant: ['tabular-nums'],
};

/** 等宽数字（tabular-nums）。className 里同步叠加 font-mono tabular-nums（web/native 双端一致）。 */
export function Mono({
  className,
  style,
  ...rest
}: TextProps & { className?: string }): React.JSX.Element {
  return (
    <Text
      {...rest}
      className={cx('font-mono tabular-nums', className)}
      style={[MONO_STYLE, style]}
    />
  );
}

/**
 * 暗色工作台严禁高饱和霓虹光晕。
 * 保留 `useGlow` / `glow` 签名以兼容已有调用方，统一返回极克制的无光晕占位样式
 * （亮色模式下仅保留极轻中性投影以区分卡片层级）。
 */
const NO_GLOW_STYLE: ViewStyle = {};

export function useGlow(): (color: string, radius?: number, opacity?: number) => ViewStyle {
  const mode = useTheme().mode;
  return useCallback(
    (_color: string, _radius = 12, _opacity = 0.45): ViewStyle => {
      if (mode === 'light') {
        return {
          shadowColor: '#2A251F',
          shadowOpacity: 0.05,
          shadowRadius: Platform.OS === 'ios' ? 4 : 0,
          shadowOffset: { width: 0, height: 1 },
          elevation: 1,
        };
      }
      return NO_GLOW_STYLE;
    },
    [mode],
  );
}

/** 兼容导出：严禁暗色霓虹光晕，统一返回空样式 */
export function glow(_color: string, _radius = 12, _opacity = 0.45): ViewStyle {
  return NO_GLOW_STYLE;
}

/** 平衡状态 → 状态色。颜色跟主题走，所以是 hook。 */
export function useVerdictColors(): Readonly<Record<BalanceVerdict, string>> {
  const c = useThemeColors();
  return useMemo(
    () => ({
      balanced: c.balanced,
      too_sour: c.tooSour,
      too_sweet: c.tooSweet,
      spirit_forward: c.spiritForward,
      watery: c.watery,
    }),
    [c],
  );
}

// ———————————————————— 容器 ————————————————————

/** 工作台卡片：微浮起底色 + 低对比 1px 极细描边（内边距随 HMI 显示密度联动） */
export function GlassCard({
  children,
  className,
  style,
  testID,
}: {
  children: ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): React.JSX.Element {
  const sp = useSpacing();
  return (
    <View
      testID={testID}
      className={cx('rounded-2xl border border-line bg-surface', className)}
      style={[{ padding: sp.lg }, style]}
    >
      {children}
    </View>
  );
}

/** 小标题：大写字距拉开，吧台远看也能分清区块 */
export function Eyebrow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <Text
      className={cx(
        'text-[10px] font-semibold uppercase tracking-[2.4px] text-accent/70',
        className,
      )}
    >
      {children}
    </Text>
  );
}

/** 带按压反馈的可点容器。className 负责外观，按下时统一降透明度。 */
export function PressableRow({
  className,
  style,
  children,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  className?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}): React.JSX.Element {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...rest}
      style={style}
      onPressIn={(e) => {
        setPressed(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setPressed(false);
        onPressOut?.(e);
      }}
      className={cx(className, pressed && 'opacity-80')}
    >
      {children}
    </Pressable>
  );
}

/** 选项胶囊：选中态为暖金极细描边 + 克制低饱和填充 */
export function Pill({
  label,
  hint,
  active,
  onPress,
  testID,
  className,
}: {
  label: string;
  hint?: string;
  active: boolean;
  onPress: () => void;
  testID?: string;
  className?: string;
}): React.JSX.Element {
  return (
    <PressableRow
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      className={cx(
        'min-h-12 min-w-[48px] items-center justify-center rounded-xl border px-3.5 py-2',
        active ? 'border-accent/65 bg-accent/12' : 'border-line bg-surface-2',
        className,
      )}
    >
      <Text
        numberOfLines={1}
        className={cx(
          'text-[13px] font-semibold',
          active ? 'text-accent' : 'text-muted',
        )}
        style={TABULAR_NUMS_STYLE}
      >
        {label}
      </Text>
      {hint ? (
        <Text
          numberOfLines={1}
          className={cx('mt-0.5 text-[10px]', active ? 'text-accent/75' : 'text-dim')}
        >
          {hint}
        </Text>
      ) : null}
    </PressableRow>
  );
}

// ———————————————————— 数字输入 ————————————————————

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Number.parseFloat(value.toFixed(4)));
}

/**
 * 数字输入框（重构自 ui/inputs.tsx 的 NumberField）。
 *
 * 关键逻辑：
 *   1. 内部存字符串，输入「0.」「22.0」等中间态时绝不重格覆盖，避免小数点被吞；
 *   2. 键入合法数值且处于 [min, max] 范围内时实时回传，保证顶部 Liquid Balance 实时重算，
 *      且用户无需先点空白处收起键盘就能直接点「保存配方」；
 *   3. 聚焦期间若外部主动改变了 value（如点按预设胶囊或切换 ml/g），自动同步刷新文本。
 */
export function NumericField({
  label,
  accessibilityLabel,
  value,
  onChange,
  min,
  max,
  step,
  unit,
  hint,
  testID,
}: {
  label?: string;
  accessibilityLabel?: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  hint?: string;
  testID?: string;
}): React.JSX.Element {
  const c = useThemeColors();
  const tr = useTr();
  const [text, setText] = useState(formatNumber(value));
  const [focused, setFocused] = useState(false);
  const lastEmittedRef = useRef<number>(value);

  useEffect(() => {
    if (!focused) {
      setText(formatNumber(value));
      lastEmittedRef.current = value;
      return;
    }
    if (Math.abs(value - lastEmittedRef.current) > 1e-4) {
      setText(formatNumber(value));
      lastEmittedRef.current = value;
    }
  }, [value, focused]);

  const handleChangeText = (nextText: string): void => {
    setText(nextText);
    const cleaned = nextText.replace(/,/g, '').trim();
    if (cleaned === '' || cleaned === '-' || cleaned === '.') return;
    const parsed = Number.parseFloat(cleaned);
    if (!Number.isFinite(parsed)) return;
    if (min !== undefined && parsed < min) return;
    if (max !== undefined && parsed > max) return;
    const next = Number.parseFloat(parsed.toFixed(4));
    lastEmittedRef.current = next;
    if (next !== value) onChange(next);
  };

  const commit = (): void => {
    setFocused(false);
    const parsed = Number.parseFloat(text.replace(/,/g, '').trim());
    if (!Number.isFinite(parsed)) {
      setText(formatNumber(value));
      lastEmittedRef.current = value;
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    next = Number.parseFloat(next.toFixed(4));
    setText(formatNumber(next));
    lastEmittedRef.current = next;
    if (next !== value) onChange(next);
  };

  const nudge = (delta: number): void => {
    let next = value + delta;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    next = Number.parseFloat(next.toFixed(4));
    setText(formatNumber(next));
    lastEmittedRef.current = next;
    onChange(next);
  };

  const canNudge = step !== undefined;
  const a11yName = accessibilityLabel ?? label ?? tr('数值', 'Value');

  return (
    <View className="flex-1 gap-2">
      {label ? (
        <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
          {label}
        </Text>
      ) : null}
      <View className="flex-row items-center gap-2">
        {canNudge ? (
          <PressableRow
            onPress={() => nudge(-(step ?? 1))}
            accessibilityRole="button"
            accessibilityLabel={tr(`${a11yName} 减少 ${step}`, `Decrease ${a11yName} by ${step}`)}
            className="h-12 w-12 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04]"
          >
            <Text className="text-[20px] font-semibold text-muted">−</Text>
          </PressableRow>
        ) : null}

        <View className="flex-1 justify-center">
          <TextInput
            value={text}
            onChangeText={handleChangeText}
            onFocus={() => setFocused(true)}
            onBlur={commit}
            onSubmitEditing={commit}
            keyboardType="numeric"
            inputMode="decimal"
            testID={testID}
            accessibilityLabel={a11yName}
            placeholderTextColor={c.faint}
            selectionColor={c.accent}
            className={cx(
              'h-12 rounded-xl border bg-veil/[0.03] pl-3 text-[16px] text-ink',
              unit ? 'pr-9' : 'pr-3',
              focused ? 'border-accent' : 'border-veil/10',
            )}
            style={MONO_STYLE}
          />
          {unit ? (
            <Text className="absolute right-3 text-[11px] font-semibold text-dim">
              {unit}
            </Text>
          ) : null}
        </View>

        {canNudge ? (
          <PressableRow
            onPress={() => nudge(step ?? 1)}
            accessibilityRole="button"
            accessibilityLabel={tr(`${a11yName} 增加 ${step}`, `Increase ${a11yName} by ${step}`)}
            className="h-12 w-12 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04]"
          >
            <Text className="text-[20px] font-semibold text-muted">+</Text>
          </PressableRow>
        ) : null}
      </View>
      {hint ? <Text className="text-[10px] leading-4 text-dim">{hint}</Text> : null}
    </View>
  );
}

// ———————————————————— 搜索输入 ————————————————————

/**
 * 带一键清空、聚焦高亮、亮/暗双主题自适应的搜索框。
 * 取代各页面散落的裸 TextInput（消除写死的暗色占位符与光标颜色）。
 */
export function SearchInput({
  value,
  onChangeText,
  placeholder,
  testID,
  className,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  testID?: string;
  className?: string;
}): React.JSX.Element {
  const c = useThemeColors();
  const tr = useTr();
  const [focused, setFocused] = useState(false);

  return (
    <View
      className={cx(
        'h-12 flex-row items-center rounded-xl border bg-surface pl-3.5 pr-2',
        focused ? 'border-accent/70' : 'border-line',
        className,
      )}
    >
      <Text className="mr-2 shrink-0 text-[14px] text-dim">⌕</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        selectionColor={c.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        testID={testID}
        returnKeyType="search"
        className="min-w-0 flex-1 text-[14px] text-ink"
      />
      {value.length > 0 ? (
        <PressableRow
          onPress={() => onChangeText('')}
          accessibilityRole="button"
          accessibilityLabel={tr('清空搜索', 'Clear search')}
          className="h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2"
        >
          <Text className="text-[12px] font-bold text-muted">✕</Text>
        </PressableRow>
      ) : null}
    </View>
  );
}

// ———————————————————— 杂项 ————————————————————

/** 票据虚线 */
export function DashedLine({ className }: { className?: string }): React.JSX.Element {
  return <View className={cx('border-t border-dashed border-veil/15', className)} />;
}

/** 空状态：克制暗色工作台占位卡 */
export function ScreenEmpty({
  title,
  hint,
  icon = '◇',
}: {
  title: string;
  hint?: string;
  icon?: string;
}): React.JSX.Element {
  return (
    <View className="flex-1 items-center justify-center bg-bg px-8">
      <View className="h-14 w-14 items-center justify-center rounded-2xl border border-accent/35 bg-surface">
        <Text className="text-[22px] text-accent">{icon}</Text>
      </View>
      <Text className="mt-5 text-center text-[16px] font-semibold text-ink">{title}</Text>
      {hint ? (
        <Text className="mt-2 text-center text-[12px] leading-5 text-muted">{hint}</Text>
      ) : null}
    </View>
  );
}