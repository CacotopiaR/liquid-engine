/**
 * RecipeList —— 配方库（LiquidEngine 高对比度暗色工作台风格）。
 *
 * 阶段三视觉与交互收敛：
 *   1. 克制暗色工作台色板：深炭黑底 + 微浮起卡片 + 1px 极细描边 + 暖金强调色，零霓虹光晕与杂乱渐变；
 *      所有关键理化与统计数值统一采用 `Mono`（`tabular-nums` 等宽数字）。
 *   2. 三层高信噪比配方卡片：
 *      - 左侧：序号与平衡状态指示条 + 阶段一 `CocktailGlassThumbnail` 矢量杯图
 *      - 第一行：中文主名 + 英文副名 + 多版本数量徽章
 *      - 第二行：基酒 · 技法 · 估算 ABV% · 关键理化平衡参数（单行利落易扫视）
 *      - 第三行：最多 3 个细粒度风味微胶囊（超出 `+N`）+ 关联 Prep SOP 状态徽章（点击/悬停展开依赖并直达）
 *   3. 360px 移动端窄屏防溢出加固：顶部统计栏、横向筛选栏、多版本切换条与长中英文卡片全链路补齐
 *      `min-w-0` / `shrink-0` / `numberOfLines={1}`，所有高频交互热区 >= 48dp。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type {
  BalanceVerdict,
  CocktailVisualSpec,
  ForkRecipeInput,
  Ingredient,
  IngredientIndex,
  Recipe,
  RecipeCategory,
  RecipeFamilyGroup,
} from '@liquid/types';
import {
  BALANCE_VERDICT_LABELS_ZH,
  RECIPE_VARIANT_LABELS_ZH,
  UNCATEGORIZED_ID,
} from '@liquid/types';
import {
  calculateRecipe,
  deriveCocktailVisualSpec,
  groupRecipesByFamily,
  resolveRecipeFamilyId,
  resolveVariantType,
  resolveVersionLabel,
} from '@liquid/core';
import {
  filterRecipes,
  selectIngredientIndex,
  selectMultiVersionFamilyIds,
  selectRecipeFamilyIndex,
  selectRecipeIndex,
  selectTagRegistry,
  useLiquidStore,
  type RecipeKindFilter,
} from '@liquid/state';
import { recipeAccess } from '../storage/localStorage';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  SearchInput,
  useVerdictColors,
} from '../ui/liquid';
import { useSpacing, useThemeColors, useTypography } from '../theme/ThemeProvider';
import { LibraryTransferButtons } from '../ui/LibraryTransfer';
import { useLibraryTransfer } from '../ui/useLibraryTransfer';
import { ForkRecipeModal } from '../ui/ForkRecipeModal';
import { RecipeActionSheet } from '../ui/RecipeActionSheet';
import { CocktailGlassThumbnail } from '../ui/CocktailGlassThumbnail';
import { useFamilyColor } from '../ui/FlavorWeb';
import {
  collectLinkedPrepSops,
  collectRecipeFlavorTags,
  extractBaseSpiritLabel,
  splitBilingualRecipeName,
  type LinkedPrepSop,
  type RecipeFlavorBadge,
} from '../utils/recipeDisplay';

type ListViewMode = 'family' | 'all';

const VERDICT_SHORT_ZH: Readonly<Record<BalanceVerdict, string>> = {
  balanced: '平衡',
  too_sour: '偏酸',
  too_sweet: '偏甜',
  spirit_forward: '烈',
  watery: '偏水',
};

const TECHNIQUE_SHORT_ZH: Readonly<Record<Recipe['technique'], string>> = {
  shaken: '摇酒',
  stirred: '搅拌',
  built: '直调',
  carbonated: '打气',
  blended: '电搅',
  custom: '自定',
};

export function RecipeList({
  onOpenDetail,
  onOpenEditor,
  onOpenBatch,
  onOpenCompare,
  onOpenFeedback,
  onRegisterBack,
}: {
  onOpenDetail: () => void;
  onOpenEditor: () => void;
  onOpenBatch: () => void;
  onOpenCompare?: (baseId?: string, targetId?: string) => void;
  onOpenFeedback?: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const sp = useSpacing();
  const type = useTypography();
  const recipes = useLiquidStore((s) => s.recipes);
  const ingredientById = useLiquidStore(selectIngredientIndex);
  const recipeIndex = useLiquidStore(selectRecipeIndex);
  const tagRegistry = useLiquidStore(selectTagRegistry);
  const familyIndex = useLiquidStore(selectRecipeFamilyIndex);
  const multiVersionFamilyIds = useLiquidStore(selectMultiVersionFamilyIds);
  const categories = useLiquidStore((s) => s.recipeCategories);
  const createCategory = useLiquidStore((s) => s.createCategory);
  const updateCategory = useLiquidStore((s) => s.updateCategory);
  const deleteCategory = useLiquidStore((s) => s.deleteCategory);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<RecipeKindFilter>('all');
  const [viewMode, setViewMode] = useState<ListViewMode>('family');
  const [expandedFamilies, setExpandedFamilies] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [managing, setManaging] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [sheetRecipeId, setSheetRecipeId] = useState<string | null>(null);
  const [forkParentId, setForkParentId] = useState<string | null>(null);
  const creatingRef = useRef(false);

  const transfer = useLibraryTransfer();

  const sheetRecipe = useMemo(
    () => (sheetRecipeId ? (recipes.find((r) => r.id === sheetRecipeId) ?? null) : null),
    [recipes, sheetRecipeId],
  );
  const forkParent = useMemo(
    () => (forkParentId ? (recipes.find((r) => r.id === forkParentId) ?? null) : null),
    [recipes, forkParentId],
  );
  const forkFamilyVariants = useMemo(() => {
    if (!forkParent) return [];
    return familyIndex.get(resolveRecipeFamilyId(forkParent))?.variants ?? [forkParent];
  }, [forkParent, familyIndex]);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (
        transfer.status === 'exporting' ||
        transfer.status === 'picking' ||
        transfer.status === 'importing'
      ) {
        return true;
      }
      if (transfer.pending !== null) {
        transfer.cancelImport();
        return true;
      }
      if (forkParent !== null) {
        setForkParentId(null);
        return true;
      }
      if (sheetRecipe !== null) {
        setSheetRecipeId(null);
        return true;
      }
      if (renamingId !== null) {
        setRenamingId(null);
        setRenameText('');
        return true;
      }
      if (managing) {
        setManaging(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, transfer, forkParent, sheetRecipe, renamingId, managing]);

  const previews = useMemo(() => {
    const map = new Map<string, RecipePreview>();
    for (const r of recipes) {
      if (r.isHomemadeComponent === true) {
        continue;
      }
      if (r.lines.length === 0) {
        map.set(r.id, { visualSpec: deriveCocktailVisualSpec(r, ingredientById) });
        continue;
      }
      try {
        const { liquid, balance } = calculateRecipe(r, ingredientById, { strictIngredients: false });
        const visualSpec = deriveCocktailVisualSpec(r, ingredientById, { liquid });
        map.set(r.id, {
          abv: liquid.abv,
          brix: liquid.brix,
          ta: liquid.ta,
          verdict: balance.verdict,
          volume: liquid.finalVolumeMl,
          visualSpec,
        });
      } catch {
        map.set(r.id, { visualSpec: deriveCocktailVisualSpec(r, ingredientById) });
      }
    }
    return map;
  }, [recipes, ingredientById]);

  // 全库顶部统计（不受当前搜索词影响，反映本地工作台总览）
  const totalStats = useMemo(() => {
    let drinkCount = 0;
    let sopCount = 0;
    for (const r of recipes) {
      if (r.isHomemadeComponent) sopCount += 1;
      else drinkCount += 1;
    }
    return {
      drinkCount,
      sopCount,
      multiFamilyCount: multiVersionFamilyIds.size,
      categoryCount: categories.length,
    };
  }, [recipes, multiVersionFamilyIds, categories.length]);

  const matched = useMemo(
    () => filterRecipes(recipes, ingredientById, { query }),
    [recipes, ingredientById, query],
  );

  const multiVersionMatched = useMemo(
    () => matched.filter((r) => multiVersionFamilyIds.has(resolveRecipeFamilyId(r))),
    [matched, multiVersionFamilyIds],
  );

  const multiVersionFamilyCount = useMemo(
    () => groupRecipesByFamily(multiVersionMatched).length,
    [multiVersionMatched],
  );

  const activePool = useMemo(() => {
    if (typeFilter === 'multi_version') return multiVersionMatched;
    return matched;
  }, [typeFilter, matched, multiVersionMatched]);

  const sortedCategories = useMemo(
    () => [...categories].sort((a, b) => a.order - b.order),
    [categories],
  );

  const barsAll = useMemo(() => matched.filter((r) => !r.isHomemadeComponent), [matched]);
  const sopsAll = useMemo(() => matched.filter((r) => r.isHomemadeComponent), [matched]);

  const bars = useMemo(() => activePool.filter((r) => !r.isHomemadeComponent), [activePool]);
  const sops = useMemo(() => activePool.filter((r) => r.isHomemadeComponent), [activePool]);

  const visiblePoolForCounts = useMemo(() => {
    if (typeFilter === 'drink') return bars;
    if (typeFilter === 'sop') return sops;
    return activePool;
  }, [typeFilter, bars, sops, activePool]);

  const visibleFamilyCount = useMemo(
    () => groupRecipesByFamily(visiblePoolForCounts).length,
    [visiblePoolForCounts],
  );

  const toggleFamilyExpanded = (familyId: string): void => {
    setExpandedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(familyId)) next.delete(familyId);
      else next.add(familyId);
      return next;
    });
  };

  const handleConfirmFork = async (input: ForkRecipeInput): Promise<void> => {
    if (!forkParent) return;
    const created = await recipeAccess.fork(forkParent.id, input);
    if (created) {
      setForkParentId(null);
      recipeAccess.select(created.id);
      onOpenEditor();
    }
  };

  const openFamilyCompare = (group: RecipeFamilyGroup): void => {
    if (!onOpenCompare || group.variants.length < 2) return;
    const base = group.canonical;
    const target = group.variants.find((v) => v.id !== base.id) ?? group.variants[1]!;
    recipeAccess.select(target.id);
    onOpenCompare(base.id, target.id);
  };

  const openDetail = (recipe: Recipe): void => {
    recipeAccess.select(recipe.id);
    onOpenDetail();
  };

  const openDetailById = (recipeId: string): void => {
    const target = recipeIndex.get(recipeId);
    if (!target) return;
    openDetail(target);
  };

  const openEditor = (recipe: Recipe): void => {
    recipeAccess.select(recipe.id);
    onOpenEditor();
  };

  const openBatch = (recipe: Recipe): void => {
    recipeAccess.select(recipe.id);
    onOpenBatch();
  };

  const createNew = (isHomemadeComponent: boolean): void => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    void (async () => {
      try {
        const created = await recipeAccess.create({ isHomemadeComponent });
        recipeAccess.select(created.id);
        onOpenEditor();
      } finally {
        creatingRef.current = false;
      }
    })();
  };

  const toggleCategory = (id: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addCategory = async (): Promise<void> => {
    const name = newCategoryName.trim();
    if (name === '') return;
    await createCategory({ name, kind: 'drink' });
    setNewCategoryName('');
  };

  const renameCategory = async (cat: RecipeCategory): Promise<void> => {
    const name = renameText.trim();
    if (name === '') {
      setRenamingId(null);
      return;
    }
    await updateCategory({ ...cat, name });
    setRenamingId(null);
    setRenameText('');
  };

  const filteredByCategory = (list: readonly Recipe[], categoryId: string): Recipe[] =>
    list.filter((r) => (r.categoryId ?? UNCATEGORIZED_ID) === categoryId);

  const filterChips = useMemo(
    () =>
      [
        { key: 'all' as const, label: '全部', count: matched.length },
        { key: 'drink' as const, label: '出品酒', count: barsAll.length },
        { key: 'sop' as const, label: '自制 SOP', count: sopsAll.length },
        { key: 'multi_version' as const, label: '多版本', count: multiVersionFamilyCount },
      ] as const,
    [matched.length, barsAll.length, sopsAll.length, multiVersionFamilyCount],
  );

  return (
    <>
      <ScrollView
        className="flex-1 bg-bg"
        contentContainerStyle={{
          paddingHorizontal: sp.lg,
          paddingTop: sp.lg,
          paddingBottom: 56,
          gap: sp.md + 2,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* 顶部标题区 + 工作台统计条（360px 窄屏零挤压） */}
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Eyebrow>Liquid Engine · Workbench</Eyebrow>
              <Text
                className="font-bold tracking-tight text-ink"
                style={{ fontSize: type.title + 2 }}
                numberOfLines={1}
              >
                配方库
              </Text>
            </View>
            {onOpenFeedback ? (
              <PressableRow
                onPress={onOpenFeedback}
                testID="open-feedback"
                accessibilityRole="button"
                accessibilityLabel="反馈 Bug 或提需求"
                className="min-h-[48px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface px-3"
              >
                <Text className="text-[12px] font-semibold text-soft" numberOfLines={1}>
                  反馈 / 建议
                </Text>
              </PressableRow>
            ) : null}
          </View>

          {/* 顶部统计栏：4 格等宽等宽数字遥测条 */}
          <View className="flex-row items-stretch overflow-hidden rounded-xl border border-line bg-surface">
            <WorkbenchStatCell label="出品配方" value={totalStats.drinkCount} accent />
            <View className="w-px bg-line" />
            <WorkbenchStatCell label="自制 SOP" value={totalStats.sopCount} />
            <View className="w-px bg-line" />
            <WorkbenchStatCell label="多版本族" value={totalStats.multiFamilyCount} />
            <View className="w-px bg-line" />
            <WorkbenchStatCell label="分类" value={totalStats.categoryCount} />
          </View>
        </View>

        {/* 新建双入口：克制暖金主按钮 + 暗面次按钮 */}
        <View className="flex-row gap-2">
          <PressableRow
            onPress={() => createNew(false)}
            testID="create-recipe"
            accessibilityRole="button"
            className="min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-xl bg-accent px-3"
          >
            <Text className="text-[14px] font-bold text-on-accent" numberOfLines={1}>
              ＋ 新建配方
            </Text>
          </PressableRow>
          <PressableRow
            onPress={() => createNew(true)}
            testID="create-sop"
            accessibilityRole="button"
            className="min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-3"
          >
            <Text className="text-[14px] font-semibold text-soft" numberOfLines={1}>
              ＋ 自制 SOP
            </Text>
          </PressableRow>
        </View>

        {/* 搜索 + 横向筛选栏 + 多版本切换条 */}
        <View className="gap-2.5">
          <SearchInput
            value={query}
            onChangeText={setQuery}
            placeholder="搜中英文酒名 / 基酒 / 风味标签"
            testID="recipe-search"
          />

          {/* 横向筛选栏：360px 窄屏平滑横滚，永不撑出屏幕 */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingRight: 4 }}
          >
            {filterChips.map((item) => {
              const active = typeFilter === item.key;
              return (
                <PressableRow
                  key={item.key}
                  onPress={() => setTypeFilter(item.key)}
                  testID={`filter-${item.key}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={cx(
                    'min-h-[48px] shrink-0 flex-row items-center gap-1.5 rounded-xl border px-3.5',
                    active ? 'border-accent/65 bg-accent/12' : 'border-line bg-surface',
                  )}
                >
                  <Text
                    numberOfLines={1}
                    className={cx(
                      'text-[13px] font-semibold',
                      active ? 'text-accent' : 'text-soft',
                    )}
                  >
                    {item.label}
                  </Text>
                  <View
                    className={cx(
                      'rounded-md px-1.5 py-0.5',
                      active ? 'bg-accent/20' : 'bg-surface-2',
                    )}
                  >
                    <Mono
                      className={cx(
                        'text-[11px] font-semibold',
                        active ? 'text-accent' : 'text-dim',
                      )}
                    >
                      {item.count}
                    </Mono>
                  </View>
                </PressableRow>
              );
            })}
          </ScrollView>

          {/* 多版本切换条：家族折叠 / 全部版本 */}
          <View className="flex-row items-center gap-1.5 rounded-xl border border-line bg-surface p-1">
            <PressableRow
              onPress={() => setViewMode('family')}
              testID="view-mode-family"
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === 'family' }}
              className={cx(
                'min-h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg border px-2',
                viewMode === 'family'
                  ? 'border-accent/55 bg-accent/12'
                  : 'border-transparent bg-transparent',
              )}
            >
              <Text
                numberOfLines={1}
                className={cx(
                  'min-w-0 shrink text-[12px] font-semibold',
                  viewMode === 'family' ? 'text-accent' : 'text-muted',
                )}
              >
                按家族折叠
              </Text>
              <Mono
                className={cx(
                  'shrink-0 text-[11px] font-semibold',
                  viewMode === 'family' ? 'text-accent' : 'text-dim',
                )}
              >
                {visibleFamilyCount}
              </Mono>
            </PressableRow>

            <PressableRow
              onPress={() => setViewMode('all')}
              testID="view-mode-all"
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === 'all' }}
              className={cx(
                'min-h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg border px-2',
                viewMode === 'all'
                  ? 'border-accent/55 bg-accent/12'
                  : 'border-transparent bg-transparent',
              )}
            >
              <Text
                numberOfLines={1}
                className={cx(
                  'min-w-0 shrink text-[12px] font-semibold',
                  viewMode === 'all' ? 'text-accent' : 'text-muted',
                )}
              >
                全部版本
              </Text>
              <Mono
                className={cx(
                  'shrink-0 text-[11px] font-semibold',
                  viewMode === 'all' ? 'text-accent' : 'text-dim',
                )}
              >
                {visiblePoolForCounts.length}
              </Mono>
            </PressableRow>
          </View>
        </View>

        <LibraryTransferButtons transfer={transfer} />

        {/* 分类管理 */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Text className="text-[12px] font-semibold text-accent" numberOfLines={1}>
                分类目录
              </Text>
              <Mono className="shrink-0 text-[11px] text-dim">{sortedCategories.length}</Mono>
            </View>
            <PressableRow
              onPress={() => setManaging((v) => !v)}
              className="min-h-[48px] min-w-[64px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 px-3.5"
            >
              <Text className="text-[12px] font-semibold text-soft" numberOfLines={1}>
                {managing ? '完成' : '管理'}
              </Text>
            </PressableRow>
          </View>

          {managing ? (
            <View className="gap-3">
              <View className="flex-row gap-2">
                <TextInput
                  value={newCategoryName}
                  onChangeText={setNewCategoryName}
                  placeholder="新分类名称"
                  placeholderTextColor={c.faint}
                  selectionColor={c.accent}
                  className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-[14px] text-ink"
                />
                <PressableRow
                  onPress={() => void addCategory()}
                  accessibilityRole="button"
                  className="h-12 min-w-[68px] shrink-0 items-center justify-center rounded-xl border border-accent/50 bg-accent/12 px-3.5"
                >
                  <Text className="text-[12px] font-bold text-accent">新建</Text>
                </PressableRow>
              </View>

              {sortedCategories.length === 0 ? (
                <Text className="text-[11px] text-dim">还没有分类。建一个「本季特调」试试。</Text>
              ) : (
                sortedCategories.map((cat) => (
                  <View
                    key={cat.id}
                    className="gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2"
                  >
                    {renamingId === cat.id ? (
                      <View className="flex-row gap-2">
                        <TextInput
                          value={renameText}
                          onChangeText={setRenameText}
                          autoFocus
                          placeholder={cat.name}
                          placeholderTextColor={c.faint}
                          selectionColor={c.accent}
                          onSubmitEditing={() => void renameCategory(cat)}
                          className="h-12 min-w-0 flex-1 rounded-lg border border-accent/55 bg-bg px-3 text-[13px] text-ink"
                        />
                        <PressableRow
                          onPress={() => void renameCategory(cat)}
                          className="h-12 min-w-[48px] shrink-0 items-center justify-center rounded-lg border border-accent/45 bg-accent/12 px-3"
                        >
                          <Text className="text-[12px] font-bold text-accent">存</Text>
                        </PressableRow>
                        <PressableRow
                          onPress={() => setRenamingId(null)}
                          className="h-12 min-w-[52px] shrink-0 items-center justify-center rounded-lg border border-line px-2.5"
                        >
                          <Text className="text-[12px] text-muted">取消</Text>
                        </PressableRow>
                      </View>
                    ) : (
                      <View className="flex-row items-center justify-between gap-2">
                        <View className="min-w-0 flex-1 flex-row items-center gap-2">
                          <View
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: cat.color ?? c.accent }}
                          />
                          <Text className="min-w-0 shrink text-[13px] font-semibold text-ink" numberOfLines={1}>
                            {cat.name}
                          </Text>
                          <Mono className="shrink-0 text-[10px] text-dim">
                            {recipes.filter((r) => r.categoryId === cat.id).length}
                          </Mono>
                        </View>
                        <PressableRow
                          onPress={() => {
                            setRenamingId(cat.id);
                            setRenameText(cat.name);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`重命名分类 ${cat.name}`}
                          className="h-12 min-w-[52px] shrink-0 items-center justify-center rounded-xl border border-line px-2.5"
                        >
                          <Text className="text-[12px] text-soft">改名</Text>
                        </PressableRow>
                        <PressableRow
                          onPress={() => void deleteCategory(cat.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`删除分类 ${cat.name}`}
                          className="h-12 min-w-[52px] shrink-0 items-center justify-center rounded-xl border border-too-sour/40 px-2.5"
                        >
                          <Text className="text-[12px] text-too-sour">删除</Text>
                        </PressableRow>
                      </View>
                    )}
                  </View>
                ))
              )}
              <Text className="text-[10px] leading-4 text-dim">
                删除分类不会删配方 —— 里面的配方会回到「未分类」。
              </Text>
            </View>
          ) : (
            <View className="flex-row gap-2">
              <PressableRow
                onPress={() => setCollapsed(new Set())}
                className="min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3"
              >
                <Text className="text-[12px] font-medium text-soft" numberOfLines={1}>
                  全部展开
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() =>
                  setCollapsed(new Set([...sortedCategories.map((cat) => cat.id), UNCATEGORIZED_ID]))
                }
                className="min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3"
              >
                <Text className="text-[12px] font-medium text-soft" numberOfLines={1}>
                  全部收起
                </Text>
              </PressableRow>
            </View>
          )}
        </GlassCard>

        {/* 出品配方 */}
        {typeFilter !== 'sop' && (typeFilter !== 'multi_version' || bars.length > 0 || sops.length === 0) ? (
          <>
            <SectionTitle
              title={typeFilter === 'multi_version' ? '多版本出品配方' : '出品配方'}
              count={viewMode === 'family' ? groupRecipesByFamily(bars).length : bars.length}
              tone="accent"
            />
            {bars.length === 0 ? (
              <Text className="text-[11px] text-dim">
                {typeFilter === 'multi_version'
                  ? '暂无多版本酒款 —— 进入任意配方详情点「Fork 派生新版本」即可建立版本谱系。'
                  : query.trim() !== ''
                    ? '没有匹配的成品配方。'
                    : '还没有配方，点上面的「新建配方」。'}
              </Text>
            ) : (
              <CategoryGroups
                recipes={bars}
                categories={sortedCategories}
                collapsed={collapsed}
                viewMode={viewMode}
                defaultColor={c.accent}
                onToggle={toggleCategory}
                renderRecipe={(recipe, indexNumber) => {
                  const fam = familyIndex.get(resolveRecipeFamilyId(recipe));
                  return (
                    <RecipeCard
                      key={recipe.id}
                      indexNumber={indexNumber}
                      recipe={recipe}
                      preview={previews.get(recipe.id) ?? null}
                      ingredientById={ingredientById}
                      recipeIndex={recipeIndex}
                      tagRegistry={tagRegistry}
                      variantCount={fam?.variantCount ?? 1}
                      showCanonicalBadge={viewMode === 'all' && (fam?.variantCount ?? 1) > 1 && recipe.isCanonical === true}
                      onOpenDetail={() => openDetail(recipe)}
                      onOpenSop={openDetailById}
                      onOpenActions={() => setSheetRecipeId(recipe.id)}
                    />
                  );
                }}
                renderFamily={(group, indexNumber) => {
                  const isExpanded = expandedFamilies.has(group.familyId);
                  return (
                    <View key={`fam-${group.familyId}`} className="gap-2">
                      <RecipeCard
                        indexNumber={indexNumber}
                        recipe={group.canonical}
                        preview={previews.get(group.canonical.id) ?? null}
                        ingredientById={ingredientById}
                        recipeIndex={recipeIndex}
                        tagRegistry={tagRegistry}
                        variantCount={group.variantCount}
                        familyExpanded={isExpanded}
                        onToggleFamily={
                          group.isMultiVersion
                            ? () => toggleFamilyExpanded(group.familyId)
                            : undefined
                        }
                        onOpenDetail={() => openDetail(group.canonical)}
                        onOpenSop={openDetailById}
                        onOpenActions={() => setSheetRecipeId(group.canonical.id)}
                      />
                      {group.isMultiVersion && isExpanded ? (
                        <FamilyVariantDrawer
                          group={group}
                          previews={previews}
                          onOpenDetail={openDetail}
                          onOpenActions={(r) => setSheetRecipeId(r.id)}
                          onCompare={onOpenCompare ? () => openFamilyCompare(group) : undefined}
                        />
                      ) : null}
                    </View>
                  );
                }}
                filterByCategory={filteredByCategory}
              />
            )}
          </>
        ) : null}

        {typeFilter === 'all' || (typeFilter === 'multi_version' && bars.length > 0 && sops.length > 0) ? (
          <DashedLine />
        ) : null}

        {/* 自制原料 SOP */}
        {typeFilter !== 'drink' && (typeFilter !== 'multi_version' || sops.length > 0) ? (
          <>
            <SectionTitle
              title={typeFilter === 'multi_version' ? '多版本自制 SOP' : '自制原料 SOP'}
              count={viewMode === 'family' ? groupRecipesByFamily(sops).length : sops.length}
              tone="violet"
            />
            <Text className="text-[11px] leading-4 text-dim">
              非成品出品酒，按一锅备料与工艺步骤管理，可被成品配方引用为前置 Prep SOP。
            </Text>
            {sops.length === 0 ? (
              <Text className="text-[11px] text-dim">
                {query.trim() !== '' ? '没有匹配的自制原料。' : '还没有自制原料，点上面的「自制 SOP」。'}
              </Text>
            ) : (
              <CategoryGroups
                recipes={sops}
                categories={sortedCategories}
                collapsed={collapsed}
                viewMode={viewMode}
                defaultColor={c.spiritForward}
                onToggle={toggleCategory}
                renderRecipe={(recipe, indexNumber) => {
                  const fam = familyIndex.get(resolveRecipeFamilyId(recipe));
                  return (
                    <SopCard
                      key={recipe.id}
                      indexNumber={indexNumber}
                      recipe={recipe}
                      ingredientById={ingredientById}
                      variantCount={fam?.variantCount ?? 1}
                      onOpenDetail={() => openDetail(recipe)}
                      onOpenActions={() => setSheetRecipeId(recipe.id)}
                    />
                  );
                }}
                renderFamily={(group, indexNumber) => {
                  const isExpanded = expandedFamilies.has(group.familyId);
                  return (
                    <View key={`fam-sop-${group.familyId}`} className="gap-2">
                      <SopCard
                        indexNumber={indexNumber}
                        recipe={group.canonical}
                        ingredientById={ingredientById}
                        variantCount={group.variantCount}
                        familyExpanded={isExpanded}
                        onToggleFamily={
                          group.isMultiVersion
                            ? () => toggleFamilyExpanded(group.familyId)
                            : undefined
                        }
                        onOpenDetail={() => openDetail(group.canonical)}
                        onOpenActions={() => setSheetRecipeId(group.canonical.id)}
                      />
                      {group.isMultiVersion && isExpanded ? (
                        <FamilyVariantDrawer
                          group={group}
                          previews={previews}
                          onOpenDetail={openDetail}
                          onOpenActions={(r) => setSheetRecipeId(r.id)}
                          onCompare={onOpenCompare ? () => openFamilyCompare(group) : undefined}
                        />
                      ) : null}
                    </View>
                  );
                }}
                filterByCategory={filteredByCategory}
              />
            )}
          </>
        ) : null}
      </ScrollView>

      <RecipeActionSheet
        recipe={sheetRecipe}
        visible={sheetRecipe !== null}
        categories={sortedCategories}
        onClose={() => setSheetRecipeId(null)}
        onEdit={openEditor}
        onBatch={openBatch}
        onFork={(target) => setForkParentId(target.id)}
        onDuplicate={async (target) => {
          await recipeAccess.duplicate(target.id);
        }}
        onAssignCategory={async (target, categoryId) => {
          await recipeAccess.assignCategory(target.id, categoryId);
        }}
        onDelete={async (target) => {
          await recipeAccess.remove(target.id);
          setSheetRecipeId(null);
        }}
      />

      <ForkRecipeModal
        parentRecipe={forkParent}
        familyVariants={forkFamilyVariants}
        visible={forkParent !== null}
        onClose={() => setForkParentId(null)}
        onConfirm={handleConfirmFork}
      />
    </>
  );
}

// ———————————————————— 顶部工作台遥测单元 ————————————————————

function WorkbenchStatCell({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number;
  accent?: boolean;
}): React.JSX.Element {
  return (
    <View className="min-w-0 flex-1 items-center justify-center px-1 py-2.5">
      <Mono
        numberOfLines={1}
        className={cx(
          'text-[15px] font-bold tracking-tight',
          accent ? 'text-accent' : 'text-ink',
        )}
      >
        {value}
      </Mono>
      <Text className="mt-0.5 text-[10px] text-dim" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

// ———————————————————— 分类分组 ————————————————————

function CategoryGroups({
  recipes,
  categories,
  collapsed,
  viewMode,
  defaultColor,
  onToggle,
  renderRecipe,
  renderFamily,
  filterByCategory,
}: {
  recipes: readonly Recipe[];
  categories: readonly RecipeCategory[];
  collapsed: ReadonlySet<string>;
  viewMode: ListViewMode;
  defaultColor: string;
  onToggle: (id: string) => void;
  renderRecipe: (recipe: Recipe, indexNumber: number) => React.JSX.Element;
  renderFamily: (group: RecipeFamilyGroup, indexNumber: number) => React.JSX.Element;
  filterByCategory: (list: readonly Recipe[], categoryId: string) => Recipe[];
}): React.JSX.Element {
  const groups: { id: string; name: string; color: string; items: Recipe[] }[] = [];

  for (const cat of categories) {
    const items = filterByCategory(recipes, cat.id);
    if (items.length > 0) {
      groups.push({ id: cat.id, name: cat.name, color: cat.color ?? defaultColor, items });
    }
  }
  const uncategorized = filterByCategory(recipes, UNCATEGORIZED_ID);
  if (uncategorized.length > 0) {
    groups.push({
      id: UNCATEGORIZED_ID,
      name: '未分类',
      color: '#71717E',
      items: uncategorized,
    });
  }

  let runningIndex = 0;

  return (
    <View className="gap-2.5">
      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.id);
        const families = viewMode === 'family' ? groupRecipesByFamily(g.items) : null;
        const displayCount = families ? families.length : g.items.length;
        return (
          <View key={g.id} className="gap-2">
            <PressableRow
              onPress={() => onToggle(g.id)}
              accessibilityRole="button"
              accessibilityState={{ expanded: !isCollapsed }}
              className="min-h-[48px] flex-row items-center gap-2 rounded-xl border border-line bg-surface px-3"
            >
              <Text className="w-4 shrink-0 text-center text-[11px] text-accent">
                {isCollapsed ? '▸' : '▾'}
              </Text>
              <View className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: g.color }} />
              <Text className="min-w-0 flex-1 text-[13px] font-bold text-soft" numberOfLines={1}>
                {g.name}
              </Text>
              <Mono className="shrink-0 text-[11px] text-dim">{displayCount}</Mono>
            </PressableRow>

            {isCollapsed
              ? null
              : families
                ? families.map((fam) => {
                    runningIndex += 1;
                    return renderFamily(fam, runningIndex);
                  })
                : g.items.map((recipe) => {
                    runningIndex += 1;
                    return renderRecipe(recipe, runningIndex);
                  })}
          </View>
        );
      })}
    </View>
  );
}

function SectionTitle({
  title,
  count,
  tone,
}: {
  title: string;
  count: number;
  tone: 'accent' | 'violet';
}): React.JSX.Element {
  return (
    <View className="mt-1 flex-row items-center justify-between gap-2">
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <View
          className={cx(
            'h-3.5 w-[3px] shrink-0 rounded-full',
            tone === 'accent' ? 'bg-accent' : 'bg-spirit-forward',
          )}
        />
        <Text
          numberOfLines={1}
          className={cx(
            'min-w-0 shrink text-[13px] font-bold',
            tone === 'accent' ? 'text-accent' : 'text-spirit-forward',
          )}
        >
          {title}
        </Text>
      </View>
      <Mono className="shrink-0 text-[11px] text-dim">{count}</Mono>
    </View>
  );
}

// ———————————————————— 三层高信噪比配方卡片 ————————————————————

type RecipePreview =
  | {
      abv: number;
      brix: number;
      ta: number;
      verdict: BalanceVerdict;
      volume: number;
      visualSpec: CocktailVisualSpec;
    }
  | { visualSpec: CocktailVisualSpec };

const RecipeCard = React.memo(function RecipeCard({
  indexNumber,
  recipe,
  preview,
  ingredientById,
  recipeIndex,
  tagRegistry,
  variantCount = 1,
  showCanonicalBadge = false,
  familyExpanded = false,
  onToggleFamily,
  onOpenDetail,
  onOpenSop,
  onOpenActions,
}: {
  indexNumber: number;
  recipe: Recipe;
  preview: RecipePreview | null;
  ingredientById: IngredientIndex;
  recipeIndex: ReadonlyMap<string, Recipe>;
  tagRegistry: ReturnType<typeof selectTagRegistry>;
  variantCount?: number;
  showCanonicalBadge?: boolean;
  familyExpanded?: boolean;
  onToggleFamily?: () => void;
  onOpenDetail: () => void;
  onOpenSop: (sopId: string) => void;
  onOpenActions: () => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const verdictColors = useVerdictColors();
  const familyColor = useFamilyColor();
  const [sopPreviewOpen, setSopPreviewOpen] = useState(false);

  const hasMetrics = preview !== null && 'abv' in preview;
  const verdictColor = hasMetrics ? verdictColors[preview.verdict] : c.dim;
  const verdictShort = hasMetrics ? VERDICT_SHORT_ZH[preview.verdict] : '待投料';
  const verdictFull = hasMetrics ? BALANCE_VERDICT_LABELS_ZH[preview.verdict] : '空配方';

  const { primary: titlePrimary, secondary: titleSecondary } = useMemo(
    () => splitBilingualRecipeName(recipe.name),
    [recipe.name],
  );

  const baseSpirit = useMemo(
    () => extractBaseSpiritLabel(recipe, ingredientById),
    [recipe, ingredientById],
  );

  const flavorTags = useMemo<RecipeFlavorBadge[]>(
    () => collectRecipeFlavorTags(recipe, ingredientById, tagRegistry),
    [recipe, ingredientById, tagRegistry],
  );

  const linkedSops = useMemo<LinkedPrepSop[]>(
    () => collectLinkedPrepSops(recipe, ingredientById, recipeIndex),
    [recipe, ingredientById, recipeIndex],
  );

  const visibleTags = flavorTags.slice(0, 3);
  const extraTagCount = Math.max(0, flavorTags.length - 3);
  const techniqueShort = TECHNIQUE_SHORT_ZH[recipe.technique];
  const indexLabel = String(indexNumber).padStart(2, '0');

  return (
    <View className="overflow-hidden rounded-2xl border border-line bg-surface">
      <View className="flex-row items-center">
        <PressableRow
          onPress={onOpenDetail}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`查看配方详情 ${recipe.name}，${verdictFull}`}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 py-3 pl-2.5 pr-1.5"
        >
          {/* 左侧：序号 + 平衡状态指示条 + 矢量杯图 */}
          <View className="shrink-0 flex-row items-center gap-1.5">
            <View className="w-[18px] shrink-0 items-center justify-center gap-1.5">
              <Mono className="text-[10px] font-semibold text-dim">{indexLabel}</Mono>
              <View
                className="h-6 w-[3px] rounded-full"
                style={{ backgroundColor: verdictColor }}
              />
            </View>
            <View className="h-[56px] w-[48px] shrink-0 items-center justify-center rounded-xl border border-line bg-bg">
              <CocktailGlassThumbnail
                spec={preview?.visualSpec}
                size={44}
                testID={`thumb-${recipe.id}`}
              />
            </View>
          </View>

          {/* 右侧：三层高信噪比内容区 */}
          <View className="min-w-0 flex-1 gap-1.5">
            {/* 第一行：中文酒名 + 英文副名 + 多版本数量徽章 */}
            <View className="min-w-0 flex-row items-center gap-1.5">
              <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  className={cx(
                    'min-w-0 text-[15px] font-bold text-ink',
                    titleSecondary ? 'max-w-[65%] shrink' : 'flex-1',
                  )}
                >
                  {titlePrimary}
                </Text>
                {titleSecondary ? (
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    className="min-w-0 flex-1 text-[11px] font-medium text-muted"
                  >
                    {titleSecondary}
                  </Text>
                ) : null}
              </View>

              {showCanonicalBadge ? (
                <View className="shrink-0 rounded-md border border-too-sweet/45 bg-too-sweet/12 px-1.5 py-0.5">
                  <Text className="text-[9px] font-bold text-too-sweet">主</Text>
                </View>
              ) : null}

              {variantCount > 1 ? (
                <View className="shrink-0 rounded-md border border-accent/45 bg-accent/12 px-1.5 py-0.5">
                  <Mono className="text-[10px] font-bold text-accent">{variantCount}版</Mono>
                </View>
              ) : null}
            </View>

            {/* 第二行（核心参数条）：基酒 · 技法 · 估算 ABV% · 关键理化平衡参数 */}
            {hasMetrics ? (
              <View className="min-w-0 flex-row items-center gap-1">
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  className="min-w-0 shrink text-[11px] text-soft"
                >
                  {baseSpirit} · {techniqueShort}
                </Text>
                <Text className="shrink-0 text-[11px] text-faint">·</Text>
                <Mono className="shrink-0 text-[11px] font-bold text-accent">
                  {preview.abv.toFixed(1)}%
                </Mono>
                <Text className="shrink-0 text-[11px] text-faint">·</Text>
                <Mono className="shrink-0 text-[11px] text-muted">
                  {preview.brix.toFixed(1)}°Bx
                </Mono>
                <Text className="shrink-0 text-[11px] text-faint">·</Text>
                <Text
                  numberOfLines={1}
                  className="shrink-0 text-[11px] font-semibold"
                  style={{ color: verdictColor }}
                >
                  {verdictShort}
                </Text>
              </View>
            ) : (
              <View className="min-w-0 flex-row items-center gap-1.5">
                <Text numberOfLines={1} className="min-w-0 shrink text-[11px] text-dim">
                  {techniqueShort} · 待投料
                </Text>
                <Text className="shrink-0 text-[10px] text-faint">· 点按录入</Text>
              </View>
            )}

            {/* 第三行（微胶囊标签区）：最多 3 个细粒度风味标签（+N）+ 关联 Prep SOP 状态徽章 */}
            <View className="min-w-0 flex-row flex-wrap items-center gap-1">
              {visibleTags.map((tag) => {
                const dotColor = tag.family ? familyColor(tag.family) : c.dim;
                return (
                  <View
                    key={tag.id}
                    className="max-w-[92px] flex-row items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 py-0.5"
                  >
                    <View
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: dotColor }}
                    />
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      className="min-w-0 shrink text-[10px] text-muted"
                    >
                      {tag.label}
                    </Text>
                  </View>
                );
              })}

              {extraTagCount > 0 ? (
                <View className="shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5">
                  <Mono className="text-[10px] font-medium text-dim">+{extraTagCount}</Mono>
                </View>
              ) : null}

              {linkedSops.length > 0 ? (
                <Pressable
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    setSopPreviewOpen((prev) => !prev);
                  }}
                  onHoverIn={() => setSopPreviewOpen(true)}
                  onHoverOut={() => setSopPreviewOpen(false)}
                  testID={`prep-sop-badge-${recipe.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`查看 ${linkedSops.length} 项关联自制备料 SOP`}
                  accessibilityState={{ expanded: sopPreviewOpen }}
                  className={cx(
                    'shrink-0 flex-row items-center gap-1 rounded-md border px-1.5 py-0.5',
                    sopPreviewOpen
                      ? 'border-accent/65 bg-accent/18'
                      : 'border-accent/35 bg-accent/10',
                  )}
                >
                  <Text className="text-[9px] font-bold text-accent">◈</Text>
                  <Mono className="text-[10px] font-semibold text-accent">
                    SOP·{linkedSops.length}
                  </Mono>
                  <Text className="text-[9px] text-accent/80">{sopPreviewOpen ? '▴' : '▾'}</Text>
                </Pressable>
              ) : null}

              {visibleTags.length === 0 && linkedSops.length === 0 ? (
                <Text className="text-[10px] text-faint" numberOfLines={1}>
                  {resolveVersionLabel(recipe)} · {RECIPE_VARIANT_LABELS_ZH[resolveVariantType(recipe)].split(' ')[0]}
                </Text>
              ) : null}
            </View>
          </View>
        </PressableRow>

        {/* 右侧 48dp+ 快捷操作抽屉入口 */}
        <View className="shrink-0 pr-2">
          <PressableRow
            onPress={onOpenActions}
            testID={`actions-${recipe.id}`}
            accessibilityRole="button"
            accessibilityLabel={`打开 ${recipe.name} 操作面板`}
            className="h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface-2"
          >
            <Text className="text-[16px] font-bold text-muted">⋯</Text>
          </PressableRow>
        </View>
      </View>

      {/* 关联 Prep SOP 依赖速览条（点击/悬停 SOP 徽章展开，可直达对应自制 SOP） */}
      {sopPreviewOpen && linkedSops.length > 0 ? (
        <View className="gap-1.5 border-t border-line bg-bg/70 px-3 py-2.5">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-[10px] font-semibold uppercase tracking-[1.2px] text-accent">
              前置备料依赖 · Prep SOP
            </Text>
            <Mono className="text-[10px] text-dim">{linkedSops.length} 项</Mono>
          </View>
          {linkedSops.map((item) => (
            <View
              key={item.key}
              className="flex-row items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5"
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                <View className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <Text className="min-w-0 flex-1 text-[11px] font-medium text-soft" numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
              {item.sopRecipeId ? (
                <PressableRow
                  onPress={() => onOpenSop(item.sopRecipeId!)}
                  accessibilityRole="button"
                  accessibilityLabel={`查看备料 SOP ${item.label}`}
                  className="shrink-0 rounded-md border border-accent/40 bg-accent/10 px-2 py-1"
                >
                  <Text className="text-[10px] font-semibold text-accent">查看 SOP →</Text>
                </PressableRow>
              ) : (
                <Text className="shrink-0 text-[10px] text-dim">自制原料</Text>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {/* 多版本家族折叠抽屉开关 */}
      {onToggleFamily && variantCount > 1 ? (
        <PressableRow
          onPress={onToggleFamily}
          testID={`toggle-family-${recipe.id}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: familyExpanded }}
          className="min-h-[48px] flex-row items-center justify-between gap-2 border-t border-line bg-accent/[0.06] px-3.5"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View className="shrink-0 rounded-md border border-accent/45 bg-accent/12 px-2 py-0.5">
              <Mono className="text-[10px] font-bold text-accent">{variantCount} 个版本</Mono>
            </View>
            <Text className="min-w-0 flex-1 text-[11px] text-muted" numberOfLines={1}>
              {familyExpanded ? '收起同家族版本' : '展开查看全部版本与对比'}
            </Text>
          </View>
          <Text className="shrink-0 text-[12px] font-bold text-accent">
            {familyExpanded ? '▴' : '▾'}
          </Text>
        </PressableRow>
      ) : null}
    </View>
  );
});

function FamilyVariantDrawer({
  group,
  previews,
  onOpenDetail,
  onOpenActions,
  onCompare,
}: {
  group: RecipeFamilyGroup;
  previews: ReadonlyMap<string, RecipePreview>;
  onOpenDetail: (recipe: Recipe) => void;
  onOpenActions: (recipe: Recipe) => void;
  onCompare?: () => void;
}): React.JSX.Element {
  return (
    <View className="ml-2.5 gap-2 border-l-2 border-accent/40 pl-2.5">
      {group.variants.map((variant) => {
        const prev = previews.get(variant.id);
        const hasMetrics = prev !== undefined && 'abv' in prev;
        return (
          <View
            key={variant.id}
            className="flex-row items-center overflow-hidden rounded-xl border border-line bg-surface"
          >
            <PressableRow
              onPress={() => onOpenDetail(variant)}
              testID={`family-variant-${variant.id}`}
              accessibilityRole="button"
              className="min-h-[48px] min-w-0 flex-1 flex-row items-center justify-between gap-2 px-3 py-2.5"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="min-w-0 flex-row items-center gap-1.5">
                  <Text className="min-w-0 shrink text-[13px] font-bold text-ink" numberOfLines={1}>
                    {resolveVersionLabel(variant)}
                  </Text>
                  <Text className="shrink-0 text-[10px] text-dim" numberOfLines={1}>
                    {RECIPE_VARIANT_LABELS_ZH[resolveVariantType(variant)].split(' ')[0]}
                  </Text>
                  {variant.isCanonical === true ? (
                    <Text className="shrink-0 text-[10px] font-bold text-accent">★ 主版</Text>
                  ) : null}
                </View>
                <Text className="text-[10px] text-muted" numberOfLines={1}>
                  {variant.name}
                  {variant.isHomemadeComponent
                    ? ` · ${(variant.prepComponents ?? []).length} 项成分`
                    : ` · ${TECHNIQUE_SHORT_ZH[variant.technique]}`}
                </Text>
              </View>
              {hasMetrics ? (
                <Mono className="shrink-0 text-[12px] font-bold text-accent">
                  {prev.abv.toFixed(1)}%
                </Mono>
              ) : null}
            </PressableRow>

            <View className="shrink-0 pr-2">
              <PressableRow
                onPress={() => onOpenActions(variant)}
                accessibilityRole="button"
                accessibilityLabel={`操作 ${resolveVersionLabel(variant)}`}
                className="h-12 w-12 items-center justify-center rounded-lg border border-line bg-surface-2"
              >
                <Text className="text-[14px] font-bold text-muted">⋯</Text>
              </PressableRow>
            </View>
          </View>
        );
      })}

      {onCompare ? (
        <PressableRow
          onPress={onCompare}
          testID={`family-compare-${group.familyId}`}
          accessibilityRole="button"
          className="min-h-[48px] flex-row items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-3"
        >
          <Text className="text-[12px] font-bold text-accent" numberOfLines={1}>
            ⇄ 对比同家族版本理化 Diff
          </Text>
        </PressableRow>
      ) : null}
    </View>
  );
}

function SopCard({
  indexNumber,
  recipe,
  ingredientById,
  variantCount = 1,
  familyExpanded = false,
  onToggleFamily,
  onOpenDetail,
  onOpenActions,
}: {
  indexNumber: number;
  recipe: Recipe;
  ingredientById: ReadonlyMap<string, Ingredient>;
  variantCount?: number;
  familyExpanded?: boolean;
  onToggleFamily?: () => void;
  onOpenDetail: () => void;
  onOpenActions: () => void;
}): React.JSX.Element {
  const comps = recipe.prepComponents ?? [];
  const stepCount =
    recipe.structuredSteps && recipe.structuredSteps.length > 0
      ? recipe.structuredSteps.length
      : (recipe.steps ?? []).length;
  const indexLabel = String(indexNumber).padStart(2, '0');

  return (
    <View className="overflow-hidden rounded-2xl border border-line bg-surface">
      <View className="flex-row items-center">
        <PressableRow
          onPress={onOpenDetail}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`查看自制 SOP 详情 ${recipe.name}`}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 py-3.5 pl-2.5 pr-1.5"
        >
          <View className="w-[18px] shrink-0 items-center justify-center gap-1.5">
            <Mono className="text-[10px] font-semibold text-dim">{indexLabel}</Mono>
            <View className="h-6 w-[3px] rounded-full bg-spirit-forward" />
          </View>

          <View className="min-w-0 flex-1 gap-1.5">
            <View className="min-w-0 flex-row items-center gap-1.5">
              <Text className="min-w-0 flex-1 text-[15px] font-bold text-ink" numberOfLines={1}>
                {recipe.name}
              </Text>
              <View className="shrink-0 rounded-md border border-spirit-forward/40 bg-spirit-forward/12 px-1.5 py-0.5">
                <Text className="text-[9px] font-bold text-spirit-forward">SOP</Text>
              </View>
              {variantCount > 1 ? (
                <View className="shrink-0 rounded-md border border-accent/45 bg-accent/12 px-1.5 py-0.5">
                  <Mono className="text-[10px] font-bold text-accent">{variantCount}版</Mono>
                </View>
              ) : null}
            </View>

            <View className="min-w-0 flex-row items-center gap-1">
              <Mono className="shrink-0 text-[11px] text-soft">{comps.length}</Mono>
              <Text className="shrink-0 text-[11px] text-dim">项成分 ·</Text>
              <Mono className="shrink-0 text-[11px] text-soft">{stepCount}</Mono>
              <Text className="shrink-0 text-[11px] text-dim">步</Text>
              {recipe.yieldMl ? (
                <>
                  <Text className="shrink-0 text-[11px] text-faint">·</Text>
                  <Mono className="shrink-0 text-[11px] font-semibold text-accent">
                    {recipe.yieldMl}ml
                  </Mono>
                </>
              ) : null}
              {recipe.shelfLifeDays ? (
                <>
                  <Text className="shrink-0 text-[11px] text-faint">·</Text>
                  <Mono className="min-w-0 shrink text-[11px] text-muted" numberOfLines={1}>
                    {recipe.shelfLifeDays}天
                  </Mono>
                </>
              ) : null}
            </View>

            {comps.length > 0 ? (
              <Text className="text-[10px] text-muted" numberOfLines={1}>
                {comps
                  .slice(0, 4)
                  .map((comp) => {
                    const amount =
                      comp.massG !== undefined ? `${comp.massG}g` : `${comp.volumeMl ?? 0}ml`;
                    const name = ingredientById.get(comp.ingredientId)?.name ?? '原料已删除';
                    return `${name} ${amount}`;
                  })
                  .join(' · ')}
              </Text>
            ) : (
              <Text className="text-[10px] text-faint" numberOfLines={1}>
                还没有成分 · 点按查看详情
              </Text>
            )}
          </View>
        </PressableRow>

        <View className="shrink-0 pr-2">
          <PressableRow
            onPress={onOpenActions}
            testID={`actions-${recipe.id}`}
            accessibilityRole="button"
            accessibilityLabel={`打开 ${recipe.name} 操作面板`}
            className="h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface-2"
          >
            <Text className="text-[16px] font-bold text-muted">⋯</Text>
          </PressableRow>
        </View>
      </View>

      {onToggleFamily && variantCount > 1 ? (
        <PressableRow
          onPress={onToggleFamily}
          accessibilityRole="button"
          accessibilityState={{ expanded: familyExpanded }}
          className="min-h-[48px] flex-row items-center justify-between gap-2 border-t border-line bg-spirit-forward/[0.08] px-3.5"
        >
          <Mono className="shrink-0 text-[10px] font-bold text-spirit-forward">
            {variantCount} 个版本
          </Mono>
          <Text className="shrink-0 text-[12px] font-bold text-spirit-forward">
            {familyExpanded ? '收起 ▴' : '展开 ▾'}
          </Text>
        </PressableRow>
      ) : null}
    </View>
  );
}
