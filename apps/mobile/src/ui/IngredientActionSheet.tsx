/**
 * IngredientActionSheet —— 原料操作二级菜单（OLED 暗光底部抽屉 + 二次确认删除弹窗）。
 *
 * 与 RecipeActionSheet 视觉与交互心智完全对齐：
 *   1. 纯黑 / 深炭灰 OLED 暗色视觉，Modal 内显式注入 `vars(theme.vars)`。
 *   2. 湿手盲操热区：所有操作项高度 >= 52dp，删除确认双按钮间距 16dp。
 *   3. 统一收纳「编辑原料」「上架 / 下架」「另存为副本」「查看关联 SOP」「删除原料（二次确认 + 配方引用预警）」。
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, View } from 'react-native';
import { vars } from 'nativewind';
import type { Ingredient } from '@liquid/types';
import { formatIngredientCategoryPath } from '@liquid/core';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import { useAppInsets } from './safeArea';
import { cx, PressableRow } from './liquid';

type SheetMode = 'actions' | 'confirm-delete';

export interface IngredientActionSheetProps {
  ingredient: Ingredient | null;
  visible: boolean;
  onShelf: boolean;
  /** 该原料被多少个配方引用（删除前显式提醒） */
  usedInRecipeCount: number;
  onClose: () => void;
  onEdit: (ingredient: Ingredient) => void;
  onDuplicate: (ingredient: Ingredient) => Promise<void>;
  onToggleShelf: (ingredient: Ingredient) => Promise<void>;
  onOpenSop?: (ingredient: Ingredient) => void;
  onDelete: (ingredient: Ingredient) => Promise<void>;
}

export function IngredientActionSheet({
  ingredient,
  visible,
  onShelf,
  usedInRecipeCount,
  onClose,
  onEdit,
  onDuplicate,
  onToggleShelf,
  onOpenSop,
  onDelete,
}: IngredientActionSheetProps): React.JSX.Element {
  const { theme } = useTheme();
  const c = useThemeColors();
  const insets = useAppInsets();
  const [mode, setMode] = useState<SheetMode>('actions');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setMode('actions');
      setBusy(false);
      setErrorText(null);
    }
  }, [visible, ingredient?.id]);

  if (!ingredient) {
    return <></>;
  }

  const categoryPath = formatIngredientCategoryPath(ingredient, ' › ');
  const hasLinkedSop = Boolean(ingredient.recipeId && onOpenSop);

  const handleRequestClose = (): void => {
    if (busy) return;
    if (mode !== 'actions') {
      setMode('actions');
      setErrorText(null);
      return;
    }
    onClose();
  };

  const runAsync = async (fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      await fn();
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleRequestClose}
    >
      <View style={vars(theme.vars)} className="flex-1 justify-end bg-black/75">
        <Pressable
          className="flex-1"
          onPress={handleRequestClose}
          accessibilityLabel="关闭原料操作菜单"
        />

        {mode === 'confirm-delete' ? (
          <View className="px-5 pb-6" style={{ paddingBottom: Math.max(insets.bottom + 12, 24) }}>
            <View className="gap-4 rounded-3xl border border-[#EF4444]/55 bg-surface p-5">
              <View className="flex-row items-center gap-2.5">
                <View
                  className="h-10 w-10 items-center justify-center rounded-xl border border-[#EF4444]/50"
                  style={{ backgroundColor: 'rgba(220, 38, 38, 0.16)' }}
                >
                  <Text className="text-[18px] font-bold" style={{ color: '#F87171' }}>
                    ⚠
                  </Text>
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-[18px] font-bold text-ink">确认删除原料？</Text>
                  <Text className="mt-0.5 text-[11px] text-muted" numberOfLines={1}>
                    {categoryPath} · 不可恢复
                  </Text>
                </View>
              </View>

              <Text className="text-[13px] leading-5 text-soft">
                确定要永久删除「{ingredient.name}」吗？删除后无法撤销。
                {usedInRecipeCount > 0
                  ? `当前有 ${usedInRecipeCount} 个配方或 SOP 引用了此原料，删除后对应投料行将显示为缺失原料。`
                  : ''}
              </Text>

              {errorText ? (
                <Text className="text-[12px] font-semibold" style={{ color: '#F87171' }}>
                  {errorText}
                </Text>
              ) : null}

              <View className="mt-1 flex-row gap-4">
                <PressableRow
                  onPress={() => {
                    if (busy) return;
                    setMode('actions');
                    setErrorText(null);
                  }}
                  disabled={busy}
                  testID="cancel-delete-ingredient"
                  accessibilityRole="button"
                  accessibilityLabel="取消删除"
                  className={cx(
                    'min-h-[52px] flex-1 items-center justify-center rounded-2xl border border-veil/15 bg-veil/[0.06]',
                    busy && 'opacity-45',
                  )}
                >
                  <Text className="text-[15px] font-semibold text-ink">取消</Text>
                </PressableRow>

                <PressableRow
                  onPress={() => void runAsync(() => onDelete(ingredient))}
                  disabled={busy}
                  testID="confirm-delete-ingredient"
                  accessibilityRole="button"
                  accessibilityLabel={`确认删除 ${ingredient.name}`}
                  className={cx(
                    'min-h-[52px] flex-1 flex-row items-center justify-center gap-2 rounded-2xl border border-[#F87171]/70 bg-[#DC2626]',
                    busy && 'opacity-60',
                  )}
                >
                  {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                  <Text className="text-[15px] font-bold" style={{ color: '#FFFFFF' }}>
                    {busy ? '删除中…' : '确认删除'}
                  </Text>
                </PressableRow>
              </View>
            </View>
          </View>
        ) : (
          <View
            className="gap-3 rounded-t-3xl border-t border-veil/15 bg-surface px-5 pt-3"
            style={{ paddingBottom: Math.max(insets.bottom + 8, 20) }}
          >
            <View className="h-1 w-10 self-center rounded-full bg-veil/20" />

            <View className="flex-row items-center justify-between gap-3 py-1">
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-[18px] font-bold text-ink" numberOfLines={1}>
                  {ingredient.name}
                </Text>
                <Text className="text-[11px] text-muted" numberOfLines={1}>
                  {categoryPath}
                  {ingredient.abv > 0 ? ` · ${ingredient.abv}% ABV` : ''}
                  {usedInRecipeCount > 0 ? ` · 被 ${usedInRecipeCount} 个配方引用` : ''}
                </Text>
              </View>
              {busy ? <ActivityIndicator size="small" color={c.accent} /> : null}
            </View>

            {errorText ? (
              <Text className="text-[12px] font-semibold" style={{ color: '#F87171' }}>
                {errorText}
              </Text>
            ) : null}

            <View className="gap-2.5">
              <PressableRow
                onPress={() => {
                  onClose();
                  onEdit(ingredient);
                }}
                disabled={busy}
                testID="ingredient-action-edit"
                accessibilityRole="button"
                className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-accent/45 bg-accent/[0.10] px-4"
              >
                <Text className="text-[15px] font-bold text-accent">✎ 编辑原料参数与分类</Text>
                <Text className="text-[12px] text-accent/80">→</Text>
              </PressableRow>

              <PressableRow
                onPress={() => void runAsync(() => onToggleShelf(ingredient))}
                disabled={busy}
                testID="ingredient-action-shelf"
                accessibilityRole="button"
                className={cx(
                  'min-h-[52px] flex-row items-center justify-between rounded-2xl border px-4',
                  onShelf
                    ? 'border-balanced/45 bg-balanced/[0.10]'
                    : 'border-veil/15 bg-veil/[0.04]',
                )}
              >
                <Text
                  className={cx(
                    'text-[14px] font-semibold',
                    onShelf ? 'text-balanced' : 'text-ink',
                  )}
                >
                  {onShelf ? '✓ 已在我的酒架（点此下架）' : '＋ 上架到我的酒架'}
                </Text>
                <Text className="text-[11px] text-muted">{onShelf ? '在架' : '未上架'}</Text>
              </PressableRow>

              {hasLinkedSop ? (
                <PressableRow
                  onPress={() => {
                    onClose();
                    onOpenSop?.(ingredient);
                  }}
                  disabled={busy}
                  testID="ingredient-action-sop"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-spirit-forward/45 bg-spirit-forward/[0.10] px-4"
                >
                  <Text className="text-[14px] font-bold text-spirit-forward">
                    ⚗ 打开关联 Prep SOP
                  </Text>
                  <Text className="text-[12px] text-spirit-forward/80">→</Text>
                </PressableRow>
              ) : null}

              <PressableRow
                onPress={() => void runAsync(() => onDuplicate(ingredient))}
                disabled={busy}
                testID="ingredient-action-duplicate"
                accessibilityRole="button"
                className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/10 bg-veil/[0.03] px-4"
              >
                <Text className="text-[14px] font-semibold text-soft">
                  ❐ 另存为副本（原原料不变）
                </Text>
              </PressableRow>

              <View className="my-0.5 h-px bg-veil/10" />

              <PressableRow
                onPress={() => {
                  setErrorText(null);
                  setMode('confirm-delete');
                }}
                disabled={busy}
                testID="ingredient-action-delete"
                accessibilityRole="button"
                accessibilityLabel={`删除原料 ${ingredient.name}`}
                className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-[#EF4444]/50 bg-[#DC2626]/[0.14] px-4"
              >
                <Text className="text-[15px] font-bold" style={{ color: '#F87171' }}>
                  ✕ 删除原料
                </Text>
                <Text className="text-[11px]" style={{ color: '#FCA5A5' }}>
                  需二次确认
                </Text>
              </PressableRow>

              <PressableRow
                onPress={onClose}
                disabled={busy}
                accessibilityRole="button"
                className="mt-0.5 min-h-[52px] items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.02]"
              >
                <Text className="text-[14px] font-semibold text-muted">取消</Text>
              </PressableRow>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}
