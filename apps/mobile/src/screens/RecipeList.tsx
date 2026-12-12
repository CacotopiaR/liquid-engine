/**
 * RecipeList —— 配方库（LiquidEngine 深色液态风）。
 *
 * —— P1 收敛 ——
 *   1. 点击配方卡片进入「配方详情页」，「编辑配方」与「进入备料 / Pre-batch 面板」
 *      统一收拢到详情页底部操作栏与 `RecipeActionSheet`（底部抽屉）中。
 *   2. 列表页不再堆砌孤立的编辑 / 备料 / 复制 / 归类多按钮行，仅保留 48dp+ 快捷操作抽屉入口 `⋯`。
 *   3. 配方创建、复制、分类归属与删除统一通过 `recipeAccess` 数据访问层执行。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import type {
  CocktailVisualSpec,
  ForkRecipeInput,
  Ingredient,
  Recipe,
  RecipeCategory,
  RecipeFamilyGroup,
} from '@liquid/types';
import {
  BALANCE_VERDICT_LABELS_ZH,
  RECIPE_VARIANT_LABELS_ZH,
  TECHNIQUE_LABELS_ZH,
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
  Pill,
  PressableRow,
  SearchInput,
  useGlow,
  useVerdictColors,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';
import { LibraryTransferButtons } from '../ui/LibraryTransfer';
import { useLibraryTransfer } from '../ui/useLibraryTransfer';
import { ForkRecipeModal } from '../ui/ForkRecipeModal';
import { RecipeActionSheet } from '../ui/RecipeActionSheet';
import { CocktailGlassThumbnail } from '../ui/CocktailGlassThumbnail';

type ListViewMode = 'family' | 'all';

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
  const glow = useGlow();
  const recipes = useLiquidStore((s) => s.recipes);
  const ingredientById = useLiquidStore(selectIngredientIndex);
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
    const map = new Map<
      string,
      { abv: number; verdict: string; volume: number; visualSpec: CocktailVisualSpec } | { visualSpec: CocktailVisualSpec }
    >();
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
        map.set(r.id, { abv: liquid.abv, verdict: balance.verdict, volume: liquid.finalVolumeMl, visualSpec });
      } catch {
        map.set(r.id, { visualSpec: deriveCocktailVisualSpec(r, ingredientById) });
      }
    }
    return map;
  }, [recipes, ingredientById]);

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

  return (
    <>
      <ScrollView
        className="flex-1 bg-bg"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 56, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="flex-row items-start justify-between gap-3">
          <View className="flex-1 gap-1.5">
            <Eyebrow>Recipe Library</Eyebrow>
            <Text className="text-[28px] font-bold tracking-tight text-ink">配方库</Text>
            <Text className="text-[11px] text-muted">
              {recipes.length} 个配方 · {categories.length} 个分类 · 离线可用
            </Text>
          </View>
          {onOpenFeedback ? (
            <PressableRow
              onPress={onOpenFeedback}
              testID="open-feedback"
              accessibilityRole="button"
              accessibilityLabel="反馈 Bug 或提需求"
              className="min-h-[48px] shrink-0 items-center justify-center rounded-xl border border-veil/15 bg-surface px-3.5"
            >
              <Text className="text-[12px] font-semibold text-soft">反馈 Bug / 提需求</Text>
            </PressableRow>
          ) : null}
        </View>

        {/* 新建：两个入口分开，避免把糖浆建成一杯酒 */}
        <View className="flex-row gap-2">
          <View className="flex-1" style={glow(c.accent, 16, 0.3)}>
            <PressableRow
              onPress={() => createNew(false)}
              testID="create-recipe"
              accessibilityRole="button"
              className="h-[52px] items-center justify-center rounded-2xl bg-accent"
            >
              <Text className="text-[14px] font-bold text-on-accent">＋ 新建配方</Text>
            </PressableRow>
          </View>
          <PressableRow
            onPress={() => createNew(true)}
            testID="create-sop"
            accessibilityRole="button"
            className="h-[52px] flex-1 items-center justify-center rounded-2xl border border-spirit-forward/50 bg-spirit-forward/[0.10]"
          >
            <Text className="text-[14px] font-bold text-spirit-forward">＋ 新建自制原料</Text>
          </PressableRow>
        </View>

        {/* 搜索 + 类型快筛 */}
        <View className="gap-2.5">
          <SearchInput
            value={query}
            onChangeText={setQuery}
            placeholder="搜配方名 / 原料名 / 风味标签"
            testID="recipe-search"
          />
          <View className="flex-row flex-wrap gap-2">
            {(
              [
                { key: 'all', label: `全部 (${matched.length})` },
                { key: 'drink', label: `出品酒 (${barsAll.length})` },
                { key: 'sop', label: `自制 SOP (${sopsAll.length})` },
                { key: 'multi_version', label: `多版本 (${multiVersionFamilyCount} 族)` },
              ] as const
            ).map((item) => (
              <Pill
                key={item.key}
                label={item.label}
                active={typeFilter === item.key}
                onPress={() => setTypeFilter(item.key)}
                testID={`filter-${item.key}`}
                className="min-w-[46%] flex-1 px-2"
              />
            ))}
          </View>

          {/* 家族折叠 / 全部展开视图切换 */}
          <View className="flex-row items-center gap-2 rounded-2xl border border-veil/10 bg-surface/80 p-1.5">
            <PressableRow
              onPress={() => setViewMode('family')}
              testID="view-mode-family"
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === 'family' }}
              className={cx(
                'min-h-[48px] flex-1 items-center justify-center rounded-xl px-2.5',
                viewMode === 'family'
                  ? 'border border-accent/55 bg-accent/[0.12]'
                  : 'border border-transparent bg-transparent',
              )}
            >
              <Text
                className={cx(
                  'text-[12px] font-bold',
                  viewMode === 'family' ? 'text-accent' : 'text-muted',
                )}
              >
                按家族折叠 ({visibleFamilyCount})
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => setViewMode('all')}
              testID="view-mode-all"
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === 'all' }}
              className={cx(
                'min-h-[48px] flex-1 items-center justify-center rounded-xl px-2.5',
                viewMode === 'all'
                  ? 'border border-accent/55 bg-accent/[0.12]'
                  : 'border border-transparent bg-transparent',
              )}
            >
              <Text
                className={cx(
                  'text-[12px] font-bold',
                  viewMode === 'all' ? 'text-accent' : 'text-muted',
                )}
              >
                展开全部版本 ({visiblePoolForCounts.length})
              </Text>
            </PressableRow>
          </View>
        </View>

        <LibraryTransferButtons transfer={transfer} />

        {/* 分类管理 */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-[12px] font-semibold text-accent/80">分类</Text>
            <PressableRow
              onPress={() => setManaging((v) => !v)}
              className="min-h-[48px] min-w-[64px] items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04] px-3.5"
            >
              <Text className="text-[12px] font-semibold text-muted">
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
                  className="h-12 flex-1 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[14px] text-ink"
                />
                <PressableRow
                  onPress={() => void addCategory()}
                  accessibilityRole="button"
                  className="h-12 min-w-[72px] items-center justify-center rounded-xl border border-accent/45 bg-accent/[0.10] px-4"
                >
                  <Text className="text-[12px] font-bold text-accent">新建</Text>
                </PressableRow>
              </View>

              {sortedCategories.length === 0 ? (
                <Text className="text-[10px] text-dim">还没有分类。建一个「本季特调」试试。</Text>
              ) : (
                sortedCategories.map((cat) => (
                  <View
                    key={cat.id}
                    className="gap-2 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2"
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
                          className="h-12 flex-1 rounded-lg border border-accent/50 bg-veil/[0.03] px-3 text-[13px] text-ink"
                        />
                        <PressableRow
                          onPress={() => void renameCategory(cat)}
                          className="h-12 min-w-[52px] items-center justify-center rounded-lg border border-accent/45 bg-accent/[0.10] px-3"
                        >
                          <Text className="text-[12px] font-bold text-accent">存</Text>
                        </PressableRow>
                        <PressableRow
                          onPress={() => setRenamingId(null)}
                          className="h-12 min-w-[56px] items-center justify-center rounded-lg border border-veil/10 px-3"
                        >
                          <Text className="text-[12px] text-muted">取消</Text>
                        </PressableRow>
                      </View>
                    ) : (
                      <View className="flex-row items-center justify-between gap-2">
                        <View className="flex-1 flex-row items-center gap-2">
                          <View
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: cat.color ?? '#00F2FE' }}
                          />
                          <Text className="text-[13px] font-semibold text-ink" numberOfLines={1}>
                            {cat.name}
                          </Text>
                          <Mono className="text-[10px] text-dim">
                            {recipes.filter((r) => r.categoryId === cat.id).length} 条
                          </Mono>
                        </View>
                        <PressableRow
                          onPress={() => {
                            setRenamingId(cat.id);
                            setRenameText(cat.name);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`重命名分类 ${cat.name}`}
                          className="h-12 min-w-[56px] items-center justify-center rounded-xl border border-veil/10 px-3"
                        >
                          <Text className="text-[12px] text-muted">改名</Text>
                        </PressableRow>
                        <PressableRow
                          onPress={() => void deleteCategory(cat.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`删除分类 ${cat.name}`}
                          className="h-12 min-w-[56px] items-center justify-center rounded-xl border border-too-sour/35 px-3"
                        >
                          <Text className="text-[12px] text-too-sour/90">删除</Text>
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
            <View className="flex-row flex-wrap gap-2">
              <PressableRow
                onPress={() => setCollapsed(new Set())}
                className="min-h-[48px] items-center justify-center rounded-xl border border-veil/[0.08] bg-veil/[0.02] px-4"
              >
                <Text className="text-[12px] text-muted">全部展开</Text>
              </PressableRow>
              <PressableRow
                onPress={() =>
                  setCollapsed(new Set([...sortedCategories.map((c) => c.id), UNCATEGORIZED_ID]))
                }
                className="min-h-[48px] items-center justify-center rounded-xl border border-veil/[0.08] bg-veil/[0.02] px-4"
              >
                <Text className="text-[12px] text-muted">全部收起</Text>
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
                onToggle={toggleCategory}
                renderRecipe={(recipe) => {
                  const fam = familyIndex.get(resolveRecipeFamilyId(recipe));
                  return (
                    <RecipeCard
                      key={recipe.id}
                      recipe={recipe}
                      preview={previews.get(recipe.id) ?? null}
                      variantCount={fam?.variantCount ?? 1}
                      showCanonicalBadge={viewMode === 'all' && (fam?.variantCount ?? 1) > 1 && recipe.isCanonical === true}
                      onOpenDetail={() => openDetail(recipe)}
                      onOpenActions={() => setSheetRecipeId(recipe.id)}
                    />
                  );
                }}
                renderFamily={(group) => {
                  const isExpanded = expandedFamilies.has(group.familyId);
                  return (
                    <View key={`fam-${group.familyId}`} className="gap-2">
                      <RecipeCard
                        recipe={group.canonical}
                        preview={previews.get(group.canonical.id) ?? null}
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
            <Text className="text-[10px] leading-4 text-muted">
              这类不是成品酒，没有技法、融水和平衡判定。管的是「一锅料怎么配、几步做完」。
            </Text>
            {sops.length === 0 ? (
              <Text className="text-[11px] text-dim">
                {query.trim() !== '' ? '没有匹配的自制原料。' : '还没有自制原料，点上面的「新建自制原料」。'}
              </Text>
            ) : (
              <CategoryGroups
                recipes={sops}
                categories={sortedCategories}
                collapsed={collapsed}
                viewMode={viewMode}
                onToggle={toggleCategory}
                renderRecipe={(recipe) => {
                  const fam = familyIndex.get(resolveRecipeFamilyId(recipe));
                  return (
                    <SopCard
                      key={recipe.id}
                      recipe={recipe}
                      ingredientById={ingredientById}
                      variantCount={fam?.variantCount ?? 1}
                      onOpenDetail={() => openDetail(recipe)}
                      onOpenActions={() => setSheetRecipeId(recipe.id)}
                    />
                  );
                }}
                renderFamily={(group) => {
                  const isExpanded = expandedFamilies.has(group.familyId);
                  return (
                    <View key={`fam-sop-${group.familyId}`} className="gap-2">
                      <SopCard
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

// ———————————————————— 分类分组 ————————————————————

function CategoryGroups({
  recipes,
  categories,
  collapsed,
  viewMode,
  onToggle,
  renderRecipe,
  renderFamily,
  filterByCategory,
}: {
  recipes: readonly Recipe[];
  categories: readonly RecipeCategory[];
  collapsed: ReadonlySet<string>;
  viewMode: ListViewMode;
  onToggle: (id: string) => void;
  renderRecipe: (recipe: Recipe) => React.JSX.Element;
  renderFamily: (group: RecipeFamilyGroup) => React.JSX.Element;
  filterByCategory: (list: readonly Recipe[], categoryId: string) => Recipe[];
}): React.JSX.Element {
  const groups: { id: string; name: string; color: string; items: Recipe[] }[] = [];

  for (const cat of categories) {
    const items = filterByCategory(recipes, cat.id);
    if (items.length > 0) {
      groups.push({ id: cat.id, name: cat.name, color: cat.color ?? '#00F2FE', items });
    }
  }
  const uncategorized = filterByCategory(recipes, UNCATEGORIZED_ID);
  if (uncategorized.length > 0) {
    groups.push({
      id: UNCATEGORIZED_ID,
      name: '未分类',
      color: '#7A8CA6',
      items: uncategorized,
    });
  }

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
              className="min-h-[48px] flex-row items-center gap-2.5 rounded-xl border border-veil/[0.06] bg-veil/[0.02] px-3"
            >
              <Text className="w-4 text-center text-[11px] text-accent">
                {isCollapsed ? '▸' : '▾'}
              </Text>
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: g.color }} />
              <Text className="flex-1 text-[13px] font-bold text-soft">{g.name}</Text>
              <Mono className="text-[11px] text-dim">{displayCount}</Mono>
            </PressableRow>

            {isCollapsed
              ? null
              : families
                ? families.map((fam) => renderFamily(fam))
                : g.items.map((recipe) => renderRecipe(recipe))}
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
    <View className="mt-1 flex-row items-center gap-2">
      <Text
        className={cx(
          'text-[13px] font-bold',
          tone === 'accent' ? 'text-accent' : 'text-spirit-forward',
        )}
      >
        {title}
      </Text>
      <Mono className="text-[10px] text-dim">{count}</Mono>
    </View>
  );
}

// ———————————————————— 卡片 ————————————————————

type RecipePreview =
  | { abv: number; verdict: string; volume: number; visualSpec: CocktailVisualSpec }
  | { visualSpec: CocktailVisualSpec };

const RecipeCard = React.memo(function RecipeCard({
  recipe,
  preview,
  variantCount = 1,
  showCanonicalBadge = false,
  familyExpanded = false,
  onToggleFamily,
  onOpenDetail,
  onOpenActions,
}: {
  recipe: Recipe;
  preview: RecipePreview | null;
  variantCount?: number;
  showCanonicalBadge?: boolean;
  familyExpanded?: boolean;
  onToggleFamily?: () => void;
  onOpenDetail: () => void;
  onOpenActions: () => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const verdictColors = useVerdictColors();
  const hasMetrics = preview !== null && 'abv' in preview;
  const color = hasMetrics
    ? verdictColors[preview.verdict as keyof typeof verdictColors]
    : c.dim;
  const label = hasMetrics
    ? BALANCE_VERDICT_LABELS_ZH[preview.verdict as keyof typeof BALANCE_VERDICT_LABELS_ZH]
    : '空配方';
  const versionLabel = resolveVersionLabel(recipe);
  const variantShort = RECIPE_VARIANT_LABELS_ZH[resolveVariantType(recipe)].split(' ')[0];

  return (
    <View className="overflow-hidden rounded-2xl border border-veil/10 bg-surface/90">
      <View className="flex-row items-center">
        <PressableRow
          onPress={onOpenDetail}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`查看配方详情 ${recipe.name}`}
          className="flex-1 flex-row items-center gap-3 px-3.5 py-3.5"
        >
          <View className="h-[60px] w-[54px] shrink-0 items-center justify-center rounded-xl border border-veil/10 bg-bg/70">
            <CocktailGlassThumbnail
              spec={preview?.visualSpec}
              size={48}
              testID={`thumb-${recipe.id}`}
            />
          </View>

          <View className="min-w-0 flex-1 gap-1.5">
            <View className="flex-row items-start justify-between gap-2">
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-[16px] font-bold text-ink" numberOfLines={1}>
                  {recipe.name}
                </Text>
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <View className="rounded-md border border-veil/15 bg-veil/[0.04] px-1.5 py-0.5">
                    <Text className="text-[9px] font-semibold text-soft">
                      {versionLabel} · {variantShort}
                    </Text>
                  </View>
                  {showCanonicalBadge ? (
                    <View className="rounded-md border border-too-sweet/45 bg-too-sweet/[0.12] px-1.5 py-0.5">
                      <Text className="text-[9px] font-bold text-too-sweet">主版本</Text>
                    </View>
                  ) : null}
                  {variantCount > 1 && !onToggleFamily ? (
                    <View className="rounded-md border border-accent/45 bg-accent/[0.10] px-1.5 py-0.5">
                      <Mono className="text-[9px] font-bold text-accent">{variantCount} 版本</Mono>
                    </View>
                  ) : null}
                </View>
                <Text className="text-[10px] text-dim" numberOfLines={1}>
                  {TECHNIQUE_LABELS_ZH[recipe.technique]} · {recipe.lines.length} 行原料
                  {hasMetrics ? ` · ${Math.round(preview.volume)} ml` : ''}
                </Text>
              </View>
              <View
                className="shrink-0 rounded-full border px-2 py-0.5"
                style={{ borderColor: `${color}55`, backgroundColor: `${color}14` }}
              >
                <Text className="text-[10px] font-bold" style={{ color }}>
                  {label}
                </Text>
              </View>
            </View>

            {hasMetrics ? (
              <View className="flex-row items-baseline gap-1">
                <Mono className="text-[20px] font-semibold tracking-tight text-accent">
                  {preview.abv.toFixed(1)}
                </Mono>
                <Text className="text-[10px] text-dim">% ABV</Text>
              </View>
            ) : (
              <Text className="text-[10px] text-faint">还没有投料 · 点按查看详情</Text>
            )}
          </View>
        </PressableRow>

        <View className="pr-3">
          <PressableRow
            onPress={onOpenActions}
            testID={`actions-${recipe.id}`}
            accessibilityRole="button"
            accessibilityLabel={`打开 ${recipe.name} 操作面板`}
            className="h-12 w-12 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04]"
          >
            <Text className="text-[16px] font-bold text-muted">⋯</Text>
          </PressableRow>
        </View>
      </View>

      {onToggleFamily && variantCount > 1 ? (
        <PressableRow
          onPress={onToggleFamily}
          testID={`toggle-family-${recipe.id}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: familyExpanded }}
          className="min-h-[48px] flex-row items-center justify-between border-t border-veil/10 bg-accent/[0.05] px-4"
        >
          <View className="flex-row items-center gap-2">
            <View className="rounded-full border border-accent/55 bg-accent/[0.14] px-2.5 py-0.5">
              <Mono className="text-[10px] font-bold text-accent">{variantCount} 个版本</Mono>
            </View>
            <Text className="text-[11px] text-muted">
              {familyExpanded ? '收起同家族版本' : '展开查看全部版本与对比'}
            </Text>
          </View>
          <Text className="text-[12px] font-bold text-accent">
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
    <View className="ml-3 gap-2 border-l-2 border-accent/35 pl-3">
      {group.variants.map((variant) => {
        const prev = previews.get(variant.id);
        const hasMetrics = prev !== undefined && 'abv' in prev;
        return (
          <View
            key={variant.id}
            className="flex-row items-center overflow-hidden rounded-xl border border-veil/10 bg-surface/75"
          >
            <PressableRow
              onPress={() => onOpenDetail(variant)}
              testID={`family-variant-${variant.id}`}
              accessibilityRole="button"
              className="min-h-[48px] flex-1 flex-row items-center justify-between gap-2 px-3 py-2.5"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-1.5">
                  <Text className="text-[13px] font-bold text-ink" numberOfLines={1}>
                    {resolveVersionLabel(variant)}
                  </Text>
                  <Text className="text-[10px] text-dim">
                    {RECIPE_VARIANT_LABELS_ZH[resolveVariantType(variant)].split(' ')[0]}
                  </Text>
                  {variant.isCanonical === true ? (
                    <Text className="text-[10px] font-bold text-too-sweet">★ 主版</Text>
                  ) : null}
                </View>
                <Text className="text-[10px] text-muted" numberOfLines={1}>
                  {variant.name}
                  {variant.isHomemadeComponent
                    ? ` · ${(variant.prepComponents ?? []).length} 项成分`
                    : ` · ${TECHNIQUE_LABELS_ZH[variant.technique]}`}
                </Text>
              </View>
              {hasMetrics ? (
                <Mono className="text-[13px] font-semibold text-accent">
                  {prev.abv.toFixed(1)}%
                </Mono>
              ) : null}
            </PressableRow>

            <View className="pr-2">
              <PressableRow
                onPress={() => onOpenActions(variant)}
                accessibilityRole="button"
                accessibilityLabel={`操作 ${resolveVersionLabel(variant)}`}
                className="h-12 w-12 items-center justify-center rounded-lg border border-veil/10 bg-veil/[0.03]"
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
          className="min-h-[48px] flex-row items-center justify-center rounded-xl border border-accent/45 bg-accent/[0.08] px-3"
        >
          <Text className="text-[12px] font-bold text-accent">⇄ 对比同家族版本理化 Diff</Text>
        </PressableRow>
      ) : null}
    </View>
  );
}

function SopCard({
  recipe,
  ingredientById,
  variantCount = 1,
  familyExpanded = false,
  onToggleFamily,
  onOpenDetail,
  onOpenActions,
}: {
  recipe: Recipe;
  ingredientById: ReadonlyMap<string, Ingredient>;
  variantCount?: number;
  familyExpanded?: boolean;
  onToggleFamily?: () => void;
  onOpenDetail: () => void;
  onOpenActions: () => void;
}): React.JSX.Element {
  const comps = recipe.prepComponents ?? [];
  return (
    <View className="overflow-hidden rounded-2xl border border-spirit-forward/25 bg-surface/90">
      <View className="flex-row items-center">
        <PressableRow
          onPress={onOpenDetail}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`查看自制 SOP 详情 ${recipe.name}`}
          className="flex-1 gap-1.5 px-4 py-4"
        >
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text className="text-[16px] font-bold text-ink">{recipe.name}</Text>
            <View className="rounded-full border border-spirit-forward/45 bg-spirit-forward/[0.12] px-2 py-0.5">
              <Text className="text-[10px] font-bold text-spirit-forward">自制</Text>
            </View>
            <View className="rounded-md border border-veil/15 bg-veil/[0.04] px-1.5 py-0.5">
              <Text className="text-[9px] font-semibold text-soft">
                {resolveVersionLabel(recipe)}
              </Text>
            </View>
          </View>
          <Text className="text-[10px] text-dim">
            {comps.length} 项成分 · {(recipe.steps ?? []).length} 步工序
            {recipe.yieldMl ? ` · 产出 ${recipe.yieldMl} ml` : ''}
            {recipe.shelfLifeDays ? ` · 保质 ${recipe.shelfLifeDays} 天` : ''}
          </Text>
          {comps.length > 0 ? (
            <Text className="mt-0.5 text-[10px] text-muted" numberOfLines={2}>
              {comps
                .slice(0, 5)
                .map((c) => {
                  const amount = c.massG !== undefined ? `${c.massG} g` : `${c.volumeMl ?? 0} ml`;
                  const name = ingredientById.get(c.ingredientId)?.name ?? '原料已删除';
                  return `${name} ${amount}`;
                })
                .join(' · ')}
            </Text>
          ) : (
            <Text className="mt-0.5 text-[10px] italic text-faint">还没有成分 · 点按查看详情</Text>
          )}
        </PressableRow>

        <View className="pr-3">
          <PressableRow
            onPress={onOpenActions}
            testID={`actions-${recipe.id}`}
            accessibilityRole="button"
            accessibilityLabel={`打开 ${recipe.name} 操作面板`}
            className="h-12 w-12 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04]"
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
          className="min-h-[48px] flex-row items-center justify-between border-t border-veil/10 bg-spirit-forward/[0.08] px-4"
        >
          <Mono className="text-[10px] font-bold text-spirit-forward">{variantCount} 个版本</Mono>
          <Text className="text-[12px] font-bold text-spirit-forward">
            {familyExpanded ? '收起 ▴' : '展开 ▾'}
          </Text>
        </PressableRow>
      ) : null}
    </View>
  );
}
