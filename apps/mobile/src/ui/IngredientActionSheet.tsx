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
import { resolveIngredientTaxonomy } from '@liquid/core';
import { withAlpha } from '../theme/tokens';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import { getCategoryLabel, getIngredientName, getSubCategoryLabel, useI18n } from '../i18n';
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
  const { locale, tr } = useI18n();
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

  const tax = resolveIngredientTaxonomy(ingredient);
  const categoryPath = `${getCategoryLabel(tax.category, locale)} › ${getSubCategoryLabel(tax.subCategory, locale)}`;
  const ingDisplayName = getIngredientName(ingredient, locale);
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
      setErrorText(err instanceof Error ? err.message : tr('操作失败，请重试', 'Action failed. Please try again.'));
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
          accessibilityLabel={tr('关闭原料操作菜单', 'Close ingredient actions')}
        />

        {mode === 'confirm-delete' ? (
          <View className="px-5 pb-6" style={{ paddingBottom: Math.max(insets.bottom + 12, 24) }}>
            <View className="gap-4 rounded-3xl border border-too-sour/55 bg-surface p-5">
              <View className="flex-row items-center gap-2.5">
                <View
                  className="h-10 w-10 items-center justify-center rounded-xl border border-too-sour/50"
                  style={{ backgroundColor: withAlpha(c.tooSour, 0.14) }}
                >
                  <Text className="text-[18px] font-bold text-too-sour">⚠</Text>
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-[18px] font-bold text-ink">
                    {tr('确认删除原料？', 'Delete ingredient?')}
                  </Text>
                  <Text className="mt-0.5 text-[11px] text-muted" numberOfLines={1}>
                    {categoryPath} · {tr('不可恢复', 'Cannot be undone')}
                  </Text>
                </View>
              </View>

              <Text className="text-[13px] leading-5 text-soft">
                {tr(
                  `确定要永久删除「${ingDisplayName}」吗？删除后无法撤销。${usedInRecipeCount > 0 ? `当前有 ${usedInRecipeCount} 个配方或 SOP 引用了此原料，删除后对应投料行将显示为缺失原料。` : ''}`,
                  `Permanently delete "${ingDisplayName}"? This cannot be undone.${usedInRecipeCount > 0 ? ` It is currently referenced by ${usedInRecipeCount} recipe(s)/SOP(s), which will show a missing-ingredient warning.` : ''}`,
                )}
              </Text>

              {errorText ? (
                <Text className="text-[12px] font-semibold text-too-sour">{errorText}</Text>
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
                  accessibilityLabel={tr('取消删除', 'Cancel delete')}
                  className={cx(
                    'min-h-[52px] flex-1 items-center justify-center rounded-2xl border border-veil/15 bg-veil/[0.06]',
                    busy && 'opacity-45',
                  )}
                >
                  <Text className="text-[15px] font-semibold text-ink">{tr('取消', 'Cancel')}</Text>
                </PressableRow>

                <PressableRow
                  onPress={() => void runAsync(() => onDelete(ingredient))}
                  disabled={busy}
                  testID="confirm-delete-ingredient"
                  accessibilityRole="button"
                  accessibilityLabel={tr(`确认删除 ${ingDisplayName}`, `Confirm delete ${ingDisplayName}`)}
                  className={cx(
                    'min-h-[52px] flex-1 flex-row items-center justify-center gap-2 rounded-2xl border border-too-sour/70 bg-too-sour',
                    busy && 'opacity-60',
                  )}
                >
                  {busy ? <ActivityIndicator size="small" color={c.onAccent} /> : null}
                  <Text className="text-[15px] font-bold text-on-accent">
                    {busy ? tr('删除中…', 'Deleting…') : tr('确认删除', 'Delete')}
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
                  {ingDisplayName}
                </Text>
                <Text className="text-[11px] text-muted" numberOfLines={1}>
                  {categoryPath}
                  {ingredient.abv > 0 ? ` · ${ingredient.abv}% ABV` : ''}
                  {usedInRecipeCount > 0
                    ? tr(` · 被 ${usedInRecipeCount} 个配方引用`, ` · Used in ${usedInRecipeCount} recipe(s)`)
                    : ''}
                </Text>
              </View>
              {busy ? <ActivityIndicator size="small" color={c.accent} /> : null}
            </View>

            {errorText ? (
              <Text className="text-[12px] font-semibold text-too-sour">{errorText}</Text>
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
                <Text className="text-[15px] font-bold text-accent">
                  {tr('✎ 编辑原料参数与分类', '✎ Edit Specs & Category')}
                </Text>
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
                  {onShelf
                    ? tr('✓ 已在我的酒架（点此下架）', '✓ On My Shelf (tap to remove)')
                    : tr('＋ 上架到我的酒架', '＋ Add to My Shelf')}
                </Text>
                <Text className="text-[11px] text-muted">
                  {onShelf ? tr('在架', 'On Shelf') : tr('未上架', 'Off Shelf')}
                </Text>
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
                    {tr('⚗ 打开关联 Prep SOP', '⚗ Open Linked Prep SOP')}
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
                  {tr('❐ 另存为副本（原原料不变）', '❐ Duplicate Ingredient')}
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
                accessibilityLabel={tr(`删除原料 ${ingDisplayName}`, `Delete ingredient ${ingDisplayName}`)}
                className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-too-sour/45 bg-too-sour/[0.10] px-4"
              >
                <Text className="text-[15px] font-bold text-too-sour">
                  {tr('✕ 删除原料', '✕ Delete Ingredient')}
                </Text>
                <Text className="text-[11px] text-too-sour/80">
                  {tr('需二次确认', 'Confirm required')}
                </Text>
              </PressableRow>

              <PressableRow
                onPress={onClose}
                disabled={busy}
                accessibilityRole="button"
                className="mt-0.5 min-h-[52px] items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.02]"
              >
                <Text className="text-[14px] font-semibold text-muted">{tr('取消', 'Cancel')}</Text>
              </PressableRow>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}
