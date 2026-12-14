/**
 * RecipeActionSheet —— 配方操作面板（底部抽屉 + OLED 防误触删除确认弹窗）。
 *
 * 设计规范（03-bar-ui-tailwind.md）：
 *   1. 纯黑 / 深炭灰 OLED 暗色视觉：禁止大面积刺眼白底弹窗，Modal 内显式注入 vars(theme.vars)。
 *   2. 湿手盲操热区：所有操作项高度 >= 48dp（统一 52dp），按钮间距 >= 8dp（删除确认双按钮间距 16dp）。
 *   3. 操作收敛：把「编辑配方」「进入备料 / Pre-batch 面板」「另存为副本」「移动分类」「删除配方」
 *      统一收拢至同一抽屉内，消除列表卡片与底部导航上的冗余入口。
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { vars } from 'nativewind';
import type { Recipe, RecipeCategory } from '@liquid/types';
import { harmonizeDotColor } from '../theme/palette';
import { withAlpha } from '../theme/tokens';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import { getCategoryDisplayName, getTechniqueLabel, useI18n } from '../i18n';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';
import { useAppInsets } from './safeArea';
import { cx, PressableRow } from './liquid';

type SheetMode = 'actions' | 'category' | 'confirm-delete';

export interface RecipeActionSheetProps {
  recipe: Recipe | null;
  visible: boolean;
  categories: readonly RecipeCategory[];
  onClose: () => void;
  onEdit: (recipe: Recipe) => void;
  onBatch?: (recipe: Recipe) => void;
  onFork?: (recipe: Recipe) => void;
  onDuplicate: (recipe: Recipe) => Promise<void>;
  onAssignCategory: (recipe: Recipe, categoryId: string | null) => Promise<void>;
  onDelete: (recipe: Recipe) => Promise<void>;
}

export function RecipeActionSheet({
  recipe,
  visible,
  categories,
  onClose,
  onEdit,
  onBatch,
  onFork,
  onDuplicate,
  onAssignCategory,
  onDelete,
}: RecipeActionSheetProps): React.JSX.Element {
  const { theme, mode: themeMode } = useTheme();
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
  }, [visible, recipe?.id]);

  if (!recipe) {
    return <></>;
  }

  const recipeTitle = splitBilingualRecipeName(recipe.name, locale).primary;
  const isSop = recipe.isHomemadeComponent === true;
  const canBatch = !isSop && recipe.lines.length > 0 && onBatch !== undefined;
  const assignedCat = categories.find((cat) => cat.id === recipe.categoryId);

  const handleRequestClose = (): void => {
    if (busy) return;
    if (mode !== 'actions') {
      setMode('actions');
      setErrorText(null);
      return;
    }
    onClose();
  };

  const runAsync = async (fn: () => Promise<void>, closeOnSuccess = true): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      await fn();
      if (closeOnSuccess) {
        onClose();
      }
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
          accessibilityLabel={tr('关闭操作面板', 'Close action sheet')}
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
                <View className="flex-1">
                  <Text className="text-[18px] font-bold text-ink">
                    {tr('确认删除配方？', 'Delete recipe?')}
                  </Text>
                  <Text className="mt-0.5 text-[11px] text-muted">
                    {isSop ? tr('自制原料 SOP', 'Homemade SOP') : tr('出品配方', 'Cocktail Recipe')} ·{' '}
                    {tr('不可恢复', 'Cannot be undone')}
                  </Text>
                </View>
              </View>

              <Text className="text-[13px] leading-5 text-soft">
                {tr(
                  `确定要永久删除「${recipeTitle}」吗？删除后将同步刷新配方库列表并清理本地缓存索引${isSop ? '及关联原料引用' : ''}，无法撤销。`,
                  `Permanently delete "${recipeTitle}"? This will update your recipe library${isSop ? ' and clear linked ingredient references' : ''} and cannot be undone.`,
                )}
              </Text>

              {errorText ? (
                <Text className="text-[12px] font-semibold text-too-sour">{errorText}</Text>
              ) : null}

              {/* 湿手防误触：双按钮均 >= 52dp，间距 16dp */}
              <View className="mt-1 flex-row gap-4">
                <PressableRow
                  onPress={() => {
                    if (busy) return;
                    setMode('actions');
                    setErrorText(null);
                  }}
                  disabled={busy}
                  testID="cancel-delete-recipe"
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
                  onPress={() => void runAsync(() => onDelete(recipe))}
                  disabled={busy}
                  testID="confirm-delete-recipe"
                  accessibilityRole="button"
                  accessibilityLabel={tr(`确认删除 ${recipeTitle}`, `Confirm delete ${recipeTitle}`)}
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
              <View className="flex-1 gap-0.5">
                <Text className="text-[18px] font-bold text-ink" numberOfLines={1}>
                  {recipeTitle}
                </Text>
                <Text className="text-[11px] text-muted">
                  {isSop
                    ? tr('自制原料 SOP', 'Homemade SOP')
                    : tr(
                        `${getTechniqueLabel(recipe.technique, locale)} · ${recipe.lines.length} 行原料`,
                        `${getTechniqueLabel(recipe.technique, locale)} · ${recipe.lines.length} ingredients`,
                      )}
                </Text>
              </View>
              {busy ? <ActivityIndicator size="small" color={c.accent} /> : null}
            </View>

            {errorText ? (
              <Text className="text-[12px] font-semibold text-too-sour">{errorText}</Text>
            ) : null}

            {mode === 'category' ? (
              <View className="gap-2.5">
                <Text className="text-[11px] font-semibold uppercase tracking-[1.4px] text-dim">
                  {tr('选择目标分类', 'Choose Target Category')}
                </Text>
                <ScrollView className="max-h-72" contentContainerStyle={{ gap: 8 }}>
                  <PressableRow
                    onPress={() => void runAsync(() => onAssignCategory(recipe, null))}
                    disabled={busy}
                    accessibilityRole="button"
                    className={cx(
                      'min-h-[48px] flex-row items-center justify-between rounded-2xl border px-4',
                      recipe.categoryId === undefined
                        ? 'border-accent/60 bg-accent/[0.12]'
                        : 'border-veil/10 bg-veil/[0.03]',
                    )}
                  >
                    <Text
                      className={cx(
                        'text-[14px] font-semibold',
                        recipe.categoryId === undefined ? 'text-accent' : 'text-ink',
                      )}
                    >
                      {tr('未分类', 'Uncategorized')}
                    </Text>
                    {recipe.categoryId === undefined ? (
                      <Text className="text-[12px] font-bold text-accent">{tr('当前', 'Current')}</Text>
                    ) : null}
                  </PressableRow>

                  {categories.map((cat) => {
                    const active = recipe.categoryId === cat.id;
                    return (
                      <PressableRow
                        key={cat.id}
                        onPress={() => void runAsync(() => onAssignCategory(recipe, cat.id))}
                        disabled={busy}
                        accessibilityRole="button"
                        className={cx(
                          'min-h-[48px] flex-row items-center justify-between rounded-2xl border px-4',
                          active
                            ? 'border-accent/60 bg-accent/[0.12]'
                            : 'border-veil/10 bg-veil/[0.03]',
                        )}
                      >
                        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                          <View
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: harmonizeDotColor(cat.color, themeMode, c.accent) }}
                          />
                          <Text
                            numberOfLines={1}
                            className={cx(
                              'min-w-0 flex-1 text-[14px] font-semibold',
                              active ? 'text-accent' : 'text-ink',
                            )}
                          >
                            {getCategoryDisplayName(cat, locale)}
                          </Text>
                        </View>
                        {active ? (
                          <Text className="shrink-0 text-[12px] font-bold text-accent">
                            {tr('当前', 'Current')}
                          </Text>
                        ) : null}
                      </PressableRow>
                    );
                  })}
                </ScrollView>

                <PressableRow
                  onPress={() => setMode('actions')}
                  disabled={busy}
                  accessibilityRole="button"
                  className="mt-1 min-h-[52px] items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]"
                >
                  <Text className="text-[14px] font-semibold text-muted">
                    {tr('返回操作菜单', 'Back to Actions')}
                  </Text>
                </PressableRow>
              </View>
            ) : (
              <View className="gap-2.5">
                <PressableRow
                  onPress={() => {
                    onClose();
                    onEdit(recipe);
                  }}
                  disabled={busy}
                  testID="action-sheet-edit"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-accent/45 bg-accent/[0.10] px-4"
                >
                  <Text className="text-[15px] font-bold text-accent">
                    {isSop ? tr('✎ 编辑成分与工序', '✎ Edit Prep & Steps') : tr('✎ 编辑配方', '✎ Edit Recipe')}
                  </Text>
                  <Text className="text-[12px] text-accent/80">→</Text>
                </PressableRow>

                {!isSop && onBatch ? (
                  <PressableRow
                    onPress={() => {
                      if (!canBatch) return;
                      onClose();
                      onBatch(recipe);
                    }}
                    disabled={busy || !canBatch}
                    testID="action-sheet-batch"
                    accessibilityRole="button"
                    className={cx(
                      'min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/15 bg-veil/[0.04] px-4',
                      !canBatch && 'opacity-45',
                    )}
                  >
                    <Text className="text-[15px] font-bold text-ink">
                      {tr('⊞ 进入备料 / Pre-batch 面板', '⊞ Open Pre-batch Calculator')}
                    </Text>
                    <Text className="text-[11px] text-muted">
                      {recipe.lines.length === 0 ? tr('需先加原料', 'Add ingredients first') : '→'}
                    </Text>
                  </PressableRow>
                ) : null}

                {onFork ? (
                  <PressableRow
                    onPress={() => {
                      onClose();
                      onFork(recipe);
                    }}
                    disabled={busy}
                    testID="action-sheet-fork"
                    accessibilityRole="button"
                    className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-too-sweet/45 bg-too-sweet/[0.10] px-4"
                  >
                    <Text className="text-[14px] font-bold text-too-sweet">
                      {tr('⑂ Fork 派生新版本', '⑂ Fork New Variant')}
                    </Text>
                    <Text className="text-[11px] text-too-sweet/80">
                      {tr('同家族子版本 →', 'Family variant →')}
                    </Text>
                  </PressableRow>
                ) : null}

                <PressableRow
                  onPress={() => void runAsync(() => onDuplicate(recipe))}
                  disabled={busy}
                  testID="action-sheet-duplicate"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/10 bg-veil/[0.03] px-4"
                >
                  <Text className="text-[14px] font-semibold text-soft">
                    {tr('❐ 另存为副本', '❐ Duplicate Recipe')}
                  </Text>
                </PressableRow>

                <PressableRow
                  onPress={() => setMode('category')}
                  disabled={busy}
                  testID="action-sheet-category"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/10 bg-veil/[0.03] px-4"
                >
                  <Text className="min-w-0 flex-1 text-[14px] font-semibold text-soft" numberOfLines={1}>
                    {tr('◈ 移动到分类', '◈ Move to Category')}
                  </Text>
                  <Text className="max-w-[45%] shrink-0 text-[11px] text-dim" numberOfLines={1}>
                    {assignedCat ? getCategoryDisplayName(assignedCat, locale) : tr('未分类', 'Uncategorized')}
                  </Text>
                </PressableRow>

                <View className="my-0.5 h-px bg-veil/10" />

                <PressableRow
                  onPress={() => {
                    setErrorText(null);
                    setMode('confirm-delete');
                  }}
                  disabled={busy}
                  testID="action-sheet-delete"
                  accessibilityRole="button"
                  accessibilityLabel={tr(`删除配方 ${recipeTitle}`, `Delete recipe ${recipeTitle}`)}
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-too-sour/45 bg-too-sour/[0.10] px-4"
                >
                  <Text className="text-[15px] font-bold text-too-sour">
                    {tr('✕ 删除配方', '✕ Delete Recipe')}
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
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}
