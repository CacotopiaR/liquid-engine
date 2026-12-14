/**
 * DecimalInputField —— 无干扰理化参数数值直填组件（阶段四专项重构）。
 *
 * 设计红线：
 *   1. 彻底移除「-」「+」加减步进按钮；Web / WebView 侧使用文本输入（TextInput）+
 *      `inputMode="decimal"` / `keyboardType="decimal-pad"`，杜绝原生 number spinner。
 *   2. 物理隔离布局：「上方独立字段名 + 宽幅输入区（min-w-0 flex-1）+ 独立右侧单位槽位（border-l shrink-0）」，
 *      严禁使用 `position: absolute` 悬浮单位覆盖输入框文字，确保 43.5 / 62.5 / 1.045 在 360px 窄屏下 100% 清晰可见。
 *   3. 光标防跳动：聚焦期间完全由内部 raw string 驱动，保留 `""`、`"."`、`"43."`、`"1.040"` 等合法编辑中间态；
 *      仅在失焦（onBlur）或提交时执行范围校验与精度整理，可选字段支持清空为 `undefined`。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View, type TextStyle } from 'react-native';
import type { ResolvedLocale } from '@liquid/types';
import { useThemeColors } from '../theme/ThemeProvider';
import { useI18n } from '../i18n';
import { cx, MONO_FONT } from './liquid';

const INPUT_MONO_STYLE: TextStyle = {
  fontFamily: MONO_FONT,
  fontVariant: ['tabular-nums'],
};

function formatDecimalValue(value: number | undefined, maxDecimals: number): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  return String(Number.parseFloat(value.toFixed(maxDecimals)));
}

/**
 * 清洗用户输入中的全角句号/逗号与非数字字符，仅保留一个小数点（及可选负号），
 * 绝不吞掉正在输入的末尾小数点（如 "43."）或前导零（如 "0.0"）。
 */
export function sanitizeDecimalInput(raw: string, allowNegative = false): string {
  // 全角小数点、中文句号、逗号统一归一化为 ASCII 小数点（方便中文输入法/小键盘）
  const normalized = raw.replace(/[。，,]/g, '.');
  let out = '';
  let seenDot = false;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch >= '0' && ch <= '9') {
      out += ch;
    } else if (ch === '.' && !seenDot) {
      seenDot = true;
      out += '.';
    } else if (ch === '-' && allowNegative && out.length === 0) {
      out += '-';
    }
  }
  return out;
}

export interface DecimalCommitResult {
  value: number | undefined;
  displayText: string;
  rangeHint: string | null;
}

/** 失焦校验与范围归一化（纯函数，便于单测） */
export function commitDecimalText(
  rawText: string,
  options: {
    currentValue: number | undefined;
    min?: number;
    max?: number;
    maxDecimals?: number;
    optional?: boolean;
    emptyFallback?: number;
    locale?: ResolvedLocale;
  },
): DecimalCommitResult {
  const {
    currentValue,
    min,
    max,
    maxDecimals = 4,
    optional = false,
    emptyFallback,
    locale = 'zh',
  } = options;
  const isEn = locale === 'en';
  const trimmed = rawText.trim();

  if (trimmed === '' || trimmed === '.' || trimmed === '-' || trimmed === '-.') {
    if (optional) {
      return { value: undefined, displayText: '', rangeHint: null };
    }
    const fallback = emptyFallback ?? currentValue ?? min ?? 0;
    return {
      value: fallback,
      displayText: formatDecimalValue(fallback, maxDecimals),
      rangeHint: null,
    };
  }

  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed)) {
    return {
      value: currentValue,
      displayText: formatDecimalValue(currentValue, maxDecimals),
      rangeHint: isEn ? 'Please enter a valid number' : '请输入有效数字',
    };
  }

  let next = parsed;
  let rangeHint: string | null = null;
  if (min !== undefined && next < min) {
    next = min;
    rangeHint = isEn ? `Clamped to min ${min}` : `已自动修正至下限 ${min}`;
  } else if (max !== undefined && next > max) {
    next = max;
    rangeHint = isEn ? `Clamped to max ${max}` : `已自动修正至上限 ${max}`;
  }

  next = Number.parseFloat(next.toFixed(maxDecimals));
  return {
    value: next,
    displayText: formatDecimalValue(next, maxDecimals),
    rangeHint,
  };
}

export interface DecimalInputFieldProps {
  /** 上方独立字段名 */
  label: string;
  /** 可选无障碍标签（默认回退 label） */
  accessibilityLabel?: string;
  /** 数值；optional=true 时可为 undefined */
  value: number | undefined;
  /** 变更回调 */
  onChange: (value: number | undefined) => void;
  /** 物理隔离在输入框右侧槽位中的单位（如 %、°Bx、g/ml、ml、天） */
  unit?: string;
  /** 占位示例值（如 43.5、1.045） */
  placeholder?: string;
  min?: number;
  max?: number;
  /** 允许保留的最大小数位数，默认 4 */
  maxDecimals?: number;
  /** 是否允许空值（清空后回调 undefined） */
  optional?: boolean;
  /** 非可选字段清空时的回退值 */
  emptyFallback?: number;
  /** 底部简短辅助说明 */
  hint?: string;
  /** 是否在字段标签旁标注「可选」 */
  showOptionalBadge?: boolean;
  testID?: string;
  className?: string;
}

export function DecimalInputField({
  label,
  accessibilityLabel,
  value,
  onChange,
  unit,
  placeholder,
  min,
  max,
  maxDecimals = 4,
  optional = false,
  emptyFallback,
  hint,
  showOptionalBadge = false,
  testID,
  className,
}: DecimalInputFieldProps): React.JSX.Element {
  const c = useThemeColors();
  const { locale, tr } = useI18n();
  const allowNegative = min !== undefined && min < 0;
  const [text, setText] = useState<string>(() => formatDecimalValue(value, maxDecimals));
  const [focused, setFocused] = useState(false);
  const [rangeHint, setRangeHint] = useState<string | null>(null);
  const lastEmittedRef = useRef<number | undefined>(value);

  useEffect(() => {
    if (!focused) {
      setText(formatDecimalValue(value, maxDecimals));
      lastEmittedRef.current = value;
      return;
    }
    const prev = lastEmittedRef.current;
    const externallyChanged =
      (value === undefined) !== (prev === undefined) ||
      (value !== undefined && prev !== undefined && Math.abs(value - prev) > 1e-4);
    if (externallyChanged) {
      setText(formatDecimalValue(value, maxDecimals));
      lastEmittedRef.current = value;
    }
  }, [value, focused, maxDecimals]);

  const handleChangeText = useCallback(
    (nextRaw: string): void => {
      const cleaned = sanitizeDecimalInput(nextRaw, allowNegative);
      setText(cleaned);
      setRangeHint(null);

      if (cleaned === '') {
        if (optional) {
          lastEmittedRef.current = undefined;
          if (value !== undefined) onChange(undefined);
        }
        return;
      }

      // 正在输入中间态（如 "43." / "." / "-"）时不抢写 value，防止光标跳动
      if (cleaned === '.' || cleaned === '-' || cleaned === '-.' || cleaned.endsWith('.')) {
        return;
      }

      const parsed = Number.parseFloat(cleaned);
      if (!Number.isFinite(parsed)) return;
      if (min !== undefined && parsed < min) return;
      if (max !== undefined && parsed > max) return;

      const rounded = Number.parseFloat(parsed.toFixed(maxDecimals));
      lastEmittedRef.current = rounded;
      if (rounded !== value) {
        onChange(rounded);
      }
    },
    [allowNegative, optional, value, onChange, min, max, maxDecimals],
  );

  const handleCommit = useCallback((): void => {
    setFocused(false);
    const result = commitDecimalText(text, {
      currentValue: value,
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      maxDecimals,
      optional,
      ...(emptyFallback !== undefined ? { emptyFallback } : {}),
      locale,
    });
    setText(result.displayText);
    setRangeHint(result.rangeHint);
    lastEmittedRef.current = result.value;
    if (result.value !== value) {
      onChange(result.value);
    }
  }, [text, value, min, max, maxDecimals, optional, emptyFallback, locale, onChange]);

  const a11yName = accessibilityLabel ?? (unit ? `${label} (${unit})` : label);

  return (
    <View className={cx('min-w-0 flex-1 gap-1.5', className)}>
      {/* 上方独立字段名：不与输入区争抢水平宽度 */}
      <View className="flex-row items-center justify-between gap-1">
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 text-[11px] font-semibold tracking-[0.6px] text-soft"
        >
          {label}
        </Text>
        {showOptionalBadge ? (
          <Text className="shrink-0 text-[10px] text-dim">{tr('可选', 'Optional')}</Text>
        ) : null}
      </View>

      {/* 宽幅输入区 + 物理隔离的右侧单位槽位（零悬浮遮挡、无加减按钮） */}
      <View
        className={cx(
          'h-12 flex-row items-stretch overflow-hidden rounded-xl border bg-bg',
          rangeHint
            ? 'border-too-sweet/75'
            : focused
              ? 'border-accent'
              : 'border-line',
        )}
      >
        <TextInput
          value={text}
          onChangeText={handleChangeText}
          onFocus={() => setFocused(true)}
          onBlur={handleCommit}
          onSubmitEditing={handleCommit}
          inputMode="decimal"
          keyboardType="decimal-pad"
          autoCorrect={false}
          autoComplete="off"
          selectTextOnFocus={false}
          placeholder={placeholder ?? (optional ? '—' : '0')}
          placeholderTextColor={c.faint}
          selectionColor={c.accent}
          testID={testID}
          accessibilityLabel={a11yName}
          className="min-w-0 flex-1 px-3 text-[16px] font-semibold text-ink"
          style={INPUT_MONO_STYLE}
        />

        {unit ? (
          <View className="shrink-0 items-center justify-center border-l border-line bg-surface-2 px-2.5">
            <Text
              numberOfLines={1}
              className="text-[11px] font-semibold text-muted"
              style={INPUT_MONO_STYLE}
            >
              {unit}
            </Text>
          </View>
        ) : null}
      </View>

      {rangeHint ? (
        <Text className="text-[10px] leading-4 text-too-sweet">{rangeHint}</Text>
      ) : hint ? (
        <Text className="text-[10px] leading-4 text-dim">{hint}</Text>
      ) : null}
    </View>
  );
}
