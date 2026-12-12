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
import { TECHNIQUE_LABELS_ZH } from '@liquid/types';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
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
  }, [visible, recipe?.id]);

  if (!recipe) {
    return <></>;
  }

  const isSop = recipe.isHomemadeComponent === true;
  const canBatch = !isSop && recipe.lines.length > 0 && onBatch !== undefined;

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
          accessibilityLabel="关闭操作面板"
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
                <View className="flex-1">
                  <Text className="text-[18px] font-bold text-ink">确认删除配方？</Text>
                  <Text className="mt-0.5 text-[11px] text-muted">
                    {isSop ? '自制原料 SOP' : '出品配方'} · 不可恢复
                  </Text>
                </View>
              </View>

              <Text className="text-[13px] leading-5 text-soft">
                确定要永久删除「{recipe.name}」吗？删除后将同步刷新配方库列表并清理本地缓存索引
                {isSop ? '及关联原料引用' : ''}，无法撤销。
              </Text>

              {errorText ? (
                <Text className="text-[12px] font-semibold" style={{ color: '#F87171' }}>
                  {errorText}
                </Text>
              ) : null}

              {/* 湿手防误触：双按钮均 >= 52dp，间距 16dp，确认删除使用高对比红底白字 */}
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
                  accessibilityLabel="取消删除"
                  className={cx(
                    'min-h-[52px] flex-1 items-center justify-center rounded-2xl border border-veil/15 bg-veil/[0.06]',
                    busy && 'opacity-45',
                  )}
                >
                  <Text className="text-[15px] font-semibold text-ink">取消</Text>
                </PressableRow>

                <PressableRow
                  onPress={() => void runAsync(() => onDelete(recipe))}
                  disabled={busy}
                  testID="confirm-delete-recipe"
                  accessibilityRole="button"
                  accessibilityLabel={`确认删除 ${recipe.name}`}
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
              <View className="flex-1 gap-0.5">
                <Text className="text-[18px] font-bold text-ink" numberOfLines={1}>
                  {recipe.name}
                </Text>
                <Text className="text-[11px] text-muted">
                  {isSop
                    ? '自制原料 SOP'
                    : `${TECHNIQUE_LABELS_ZH[recipe.technique]} · ${recipe.lines.length} 行原料`}
                </Text>
              </View>
              {busy ? <ActivityIndicator size="small" color={c.accent} /> : null}
            </View>

            {errorText ? (
              <Text className="text-[12px] font-semibold" style={{ color: '#F87171' }}>
                {errorText}
              </Text>
            ) : null}

            {mode === 'category' ? (
              <View className="gap-2.5">
                <Text className="text-[11px] font-semibold uppercase tracking-[1.4px] text-dim">
                  选择目标分类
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
                      未分类
                    </Text>
                    {recipe.categoryId === undefined ? (
                      <Text className="text-[12px] font-bold text-accent">当前</Text>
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
                            style={{ backgroundColor: cat.color ?? c.accent }}
                          />
                          <Text
                            numberOfLines={1}
                            className={cx(
                              'min-w-0 flex-1 text-[14px] font-semibold',
                              active ? 'text-accent' : 'text-ink',
                            )}
                          >
                            {cat.name}
                          </Text>
                        </View>
                        {active ? (
                          <Text className="shrink-0 text-[12px] font-bold text-accent">当前</Text>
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
                  <Text className="text-[14px] font-semibold text-muted">返回操作菜单</Text>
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
                    {isSop ? '✎ 编辑成分与工序' : '✎ 编辑配方'}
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
                      ⊞ 进入备料 / Pre-batch 面板
                    </Text>
                    <Text className="text-[11px] text-muted">
                      {recipe.lines.length === 0 ? '需先加原料' : '→'}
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
                    <Text className="text-[14px] font-bold text-too-sweet">⑂ Fork 派生新版本</Text>
                    <Text className="text-[11px] text-too-sweet/80">同家族子版本 →</Text>
                  </PressableRow>
                ) : null}

                <PressableRow
                  onPress={() => void runAsync(() => onDuplicate(recipe))}
                  disabled={busy}
                  testID="action-sheet-duplicate"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/10 bg-veil/[0.03] px-4"
                >
                  <Text className="text-[14px] font-semibold text-soft">❐ 另存为副本</Text>
                </PressableRow>

                <PressableRow
                  onPress={() => setMode('category')}
                  disabled={busy}
                  testID="action-sheet-category"
                  accessibilityRole="button"
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-veil/10 bg-veil/[0.03] px-4"
                >
                  <Text className="min-w-0 flex-1 text-[14px] font-semibold text-soft" numberOfLines={1}>
                    ◈ 移动到分类
                  </Text>
                  <Text className="max-w-[45%] shrink-0 text-[11px] text-dim" numberOfLines={1}>
                    {categories.find((cat) => cat.id === recipe.categoryId)?.name ?? '未分类'}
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
                  accessibilityLabel={`删除配方 ${recipe.name}`}
                  className="min-h-[52px] flex-row items-center justify-between rounded-2xl border border-[#EF4444]/50 bg-[#DC2626]/[0.14] px-4"
                >
                  <Text className="text-[15px] font-bold" style={{ color: '#F87171' }}>
                    ✕ 删除配方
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
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}
