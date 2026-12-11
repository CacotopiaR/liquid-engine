/**
 * LiquidEngine 深色液态 UI 基础件 —— NativeWind 版。
 *
 * 服务 RecipeEditor / BatchGenerator / IngredientLibrary 三屏，
 * 不动原来的 StyleSheet 组件（primitives / inputs / Slider），
 * 免得把还没改版的页面一起带偏。
 *
 * 设计语言：
 *   - 底 #0B0F17，玻璃面 #121824/80 + white/10 发丝边
 *   - 主色电光青 #00F2FE，用 shadow 做「辉光」而不是叠图片
 *   - 所有数字用等宽（Mono），吧台扫一眼就能对齐小数点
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
import { useTheme, useThemeColors } from '../theme/ThemeProvider';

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

const MONO_STYLE: TextStyle = {
  fontFamily: MONO_FONT,
  fontVariant: ['tabular-nums'],
};

/** 等宽数字。className 里继续写 font-mono 也有效（web 端由 Tailwind 兜底）。 */
export function Mono({
  className,
  style,
  ...rest
}: TextProps & { className?: string }): React.JSX.Element {
  return <Text {...rest} className={cx('font-mono', className)} style={[MONO_STYLE, style]} />;
}

/**
 * 辉光 —— Android 用 elevation，iOS 用 shadow。
 *
 * ⚠️ 亮色主题下辉光必须大幅减弱：暗底上的光晕是「发光」，
 * 白底上的同色光晕看起来像没擦干净的污渍。所以这里按模式自动降档，
 * 组件里继续传原来的强调色即可，不用每处判断主题。
 */
export function useGlow(): (color: string, radius?: number, opacity?: number) => ViewStyle {
  const mode = useTheme().mode;
  return useCallback(
    (color: string, radius = 12, opacity = 0.45): ViewStyle => {
      const env = Platform.OS === 'ios' ? radius : 0;
      if (mode === 'light') {
        // 亮色：压到 1/3，半径减半 —— 只留一点色感，不产生脏边
        return {
          shadowColor: color,
          shadowOpacity: opacity * 0.33,
          shadowRadius: env * 0.5,
          shadowOffset: { width: 0, height: 0 },
          elevation: 2,
        };
      }
      return {
        shadowColor: color,
        shadowOpacity: opacity,
        shadowRadius: radius,
        shadowOffset: { width: 0, height: 0 },
        elevation: 4,
      };
    },
    [mode],
  );
}

/** 不依赖主题的静态辉光（暗色基线），给极少数拿不到 hook 的地方用 */
export function glow(color: string, radius = 12, opacity = 0.45): ViewStyle {
  const env = Platform.OS === 'ios' ? radius : 0;
  return {
    shadowColor: color,
    shadowOpacity: opacity,
    shadowRadius: env || undefined,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  };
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

/** 玻璃卡：圆角 2xl、80% 透明面、白色 10% 边 */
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
  return (
    <View
      testID={testID}
      className={cx('rounded-2xl border border-veil/10 bg-surface/90 p-5', className)}
      style={style}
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
  children,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  className?: string;
  children?: ReactNode;
}): React.JSX.Element {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...rest}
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

/** 选项胶囊：选中态是青色描边 + 半透明填充，不铺满，避免整屏发亮 */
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
        active
          ? 'border-accent/70 bg-accent/10'
          : 'border-veil/10 bg-veil/[0.03]',
        className,
      )}
    >
      <Text
        className={cx(
          'text-[13px] font-semibold',
          active ? 'text-accent' : 'text-muted',
        )}
      >
        {label}
      </Text>
      {hint ? (
        <Text
          className={cx('mt-0.5 text-[10px]', active ? 'text-accent/70' : 'text-dim')}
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
  const a11yName = accessibilityLabel ?? label ?? '数值';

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
            accessibilityLabel={`${a11yName} 减少 ${step}`}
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
            accessibilityLabel={`${a11yName} 增加 ${step}`}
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
  const [focused, setFocused] = useState(false);

  return (
    <View
      className={cx(
        'h-12 flex-row items-center rounded-xl border bg-veil/[0.03] pl-3.5 pr-2',
        focused ? 'border-accent/70' : 'border-veil/10',
        className,
      )}
    >
      <Text className="mr-2 text-[14px] text-dim">⌕</Text>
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
        className="flex-1 text-[14px] text-ink"
      />
      {value.length > 0 ? (
        <PressableRow
          onPress={() => onChangeText('')}
          accessibilityRole="button"
          accessibilityLabel="清空搜索"
          className="h-8 w-8 items-center justify-center rounded-lg bg-veil/[0.06]"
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

/** 空状态：不给整页留白，给一个带辉光的图标位 */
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
      <View
        className="h-14 w-14 items-center justify-center rounded-2xl border border-accent/30 bg-accent/10"
        style={glow('#00F2FE', 16, 0.25)}
      >
        <Text className="text-[22px] text-accent">{icon}</Text>
      </View>
      <Text className="mt-5 text-[16px] font-semibold text-ink">{title}</Text>
      {hint ? (
        <Text className="mt-2 text-center text-[12px] leading-5 text-muted">{hint}</Text>
      ) : null}
    </View>
  );
}