/**
 * RecipeList —— 配方库（LiquidEngine 深色液态风）。
 *
 * 吧台用法：进店先扫一眼今天有哪些预制好的，选中即进编辑 / 备料。
 * 每个卡片直接显示 ABV 与平衡判定 —— 不点进去也能判断这杯适不适合现在推。
 *
 * —— 2026-11 改版 ——
 *   1. 搜索：按配方名 / 原料名 / 风味标签匹配
 *   2. 自定义分类：可新建、改名、删除、收放；配方可在分类间移动
 *   3. 自制原料 SOP 与成品酒共用同一张分类表，但分两栏展示
 *   4. 新建分两个入口：新建配方 / 新建自制原料
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { Ingredient, Recipe, RecipeCategory } from '@liquid/types';
import {
  BALANCE_VERDICT_LABELS_ZH,
  TECHNIQUE_LABELS_ZH,
  UNCATEGORIZED_ID,
} from '@liquid/types';
import { buildIndex, calculateRecipe } from '@liquid/core';
import { newId, useLiquidStore } from '@liquid/state';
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

export function RecipeList({
  onOpenEditor,
  onOpenBatch,
  onRegisterBack,
}: {
  onOpenEditor: () => void;
  onOpenBatch: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const glow = useGlow();
  const recipes = useLiquidStore((s) => s.recipes);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const categories = useLiquidStore((s) => s.recipeCategories);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);
  const saveRecipe = useLiquidStore((s) => s.saveRecipe);
  const createCategory = useLiquidStore((s) => s.createCategory);
  const updateCategory = useLiquidStore((s) => s.updateCategory);
  const deleteCategory = useLiquidStore((s) => s.deleteCategory);
  const assignRecipeCategory = useLiquidStore((s) => s.assignRecipeCategory);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'drink' | 'sop'>('all');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [managing, setManaging] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [movingId, setMovingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const creatingRef = useRef(false);

  // 库传输（分享 / 导入）—— 提到这一层，两个按钮和确认弹窗共享同一份状态
  const transfer = useLibraryTransfer();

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
      if (renamingId !== null) {
        setRenamingId(null);
        setRenameText('');
        return true;
      }
      if (movingId !== null) {
        setMovingId(null);
        return true;
      }
      if (managing) {
        setManaging(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, transfer, renamingId, movingId, managing]);

  const index = useMemo(() => buildIndex(ingredients), [ingredients]);

  const previews = useMemo(() => {
    const map = new Map<string, { abv: number; verdict: string; volume: number } | null>();
    for (const r of recipes) {
      if (r.lines.length === 0) {
        map.set(r.id, null);
        continue;
      }
      try {
        const { liquid, balance } = calculateRecipe(r, index, { strictIngredients: false });
        map.set(r.id, { abv: liquid.abv, verdict: balance.verdict, volume: liquid.finalVolumeMl });
      } catch {
        map.set(r.id, null);
      }
    }
    return map;
  }, [recipes, index]);

  const ingredientById = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients],
  );

  /** 搜索：配方名 / 原料名 / 风味标签 / 备注都能命中 */
  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === '') return recipes;
    return recipes.filter((r) => {
      if (r.name.toLowerCase().includes(q)) return true;
      if ((r.notes ?? '').toLowerCase().includes(q)) return true;
      if (r.lines.some((l) => (ingredientById.get(l.ingredientId)?.name ?? '').toLowerCase().includes(q))) {
        return true;
      }
      if ((r.aromaTags ?? []).some((t) => t.toLowerCase().includes(q))) return true;
      if ((r.prepComponents ?? []).some((c) => (ingredientById.get(c.ingredientId)?.name ?? '').toLowerCase().includes(q))) {
        return true;
      }
      return false;
    });
  }, [recipes, query, ingredientById]);

  const sortedCategories = useMemo(
    () => [...categories].sort((a, b) => a.order - b.order),
    [categories],
  );

  const bars = useMemo(() => matched.filter((r) => !r.isHomemadeComponent), [matched]);
  const sops = useMemo(() => matched.filter((r) => r.isHomemadeComponent), [matched]);

  const openRecipe = (recipe: Recipe): void => {
    selectRecipe(recipe.id);
    onOpenEditor();
  };

  const openBatch = (recipe: Recipe): void => {
    selectRecipe(recipe.id);
    onOpenBatch();
  };

  const saveAndOpen = (recipe: Recipe): void => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    void (async () => {
      try {
        await saveRecipe(recipe);
        selectRecipe(recipe.id);
        onOpenEditor();
      } finally {
        creatingRef.current = false;
      }
    })();
  };

  const createRecipe = (): void => {
    saveAndOpen({
      id: newId('recipe'),
      name: '未命名配方',
      technique: 'shaken',
      lines: [],
      servings: 1,
    });
  };

  const createSop = (): void => {
    saveAndOpen({
      id: newId('recipe'),
      name: '未命名自制原料',
      technique: 'built',
      customDilution: 0,
      isHomemadeComponent: true,
      lines: [],
      prepComponents: [],
      steps: [],
      servings: 1,
    });
  };

  const duplicateRecipe = (source: Recipe): void => {
    saveAndOpen({
      ...source,
      id: newId('recipe'),
      name: `${source.name} 副本`,
      lines: source.lines.map((l) => ({ ...l })),
      ...(source.prepComponents
        ? { prepComponents: source.prepComponents.map((p) => ({ ...p })) }
        : {}),
      ...(source.steps ? { steps: [...source.steps] } : {}),
      ...(source.aromaTags ? { aromaTags: [...source.aromaTags] } : {}),
    });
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
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 56, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="gap-1.5">
        <Eyebrow>Recipe Library</Eyebrow>
        <Text className="text-[28px] font-bold tracking-tight text-ink">配方库</Text>
        <Text className="text-[11px] text-muted">
          {recipes.length} 个配方 · {categories.length} 个分类 · 离线可用
        </Text>
      </View>

      {/* 新建：两个入口分开，避免把糖浆建成一杯酒 */}
      <View className="flex-row gap-2">
        <View className="flex-1" style={glow(c.accent, 16, 0.3)}>
          <PressableRow
            onPress={createRecipe}
            testID="create-recipe"
            accessibilityRole="button"
            className="h-[52px] items-center justify-center rounded-2xl bg-accent"
          >
            <Text className="text-[14px] font-bold text-on-accent">＋ 新建配方</Text>
          </PressableRow>
        </View>
        <PressableRow
          onPress={createSop}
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
        <View className="flex-row gap-2">
          {(
            [
              { key: 'all', label: `全部 (${matched.length})` },
              { key: 'drink', label: `出品酒 (${bars.length})` },
              { key: 'sop', label: `自制 SOP (${sops.length})` },
            ] as const
          ).map((item) => (
            <Pill
              key={item.key}
              label={item.label}
              active={typeFilter === item.key}
              onPress={() => setTypeFilter(item.key)}
              className="flex-1 px-2"
            />
          ))}
        </View>
      </View>

      {/*
        库传输：分享 / 导入。
        放在「新建」下面而不是塞进设置页 —— 主人要的是「足够简单无脑」，
        埋两层菜单才找得到就不算。
      */}
      <LibraryTransferButtons transfer={transfer} />

      {/* 分类管理 */}
      <GlassCard className="gap-3">
        {/*
          不能用 <Eyebrow>：它自带 tracking-[2.4px]（字距），中文两个字时
          末尾那 2.4px 会把文字整体推右，和右边「管理」按钮的中线对不上。
          这里要的是「两字标题 + 按钮」横向对齐，所以单独写一个不带字距的。
        */}
        <View className="flex-row items-center justify-between">
          <Text className="text-[12px] font-semibold text-accent/80">分类</Text>
          <PressableRow
            onPress={() => setManaging((v) => !v)}
            className="h-8 items-center justify-center rounded-lg border border-veil/10 bg-veil/[0.04] px-3"
          >
            <Text className="text-[10px] font-semibold text-muted">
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
                className="h-11 flex-1 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[14px] text-ink"
              />
              <PressableRow
                onPress={() => void addCategory()}
                accessibilityRole="button"
                className="h-11 items-center justify-center rounded-xl border border-accent/45 bg-accent/[0.10] px-4"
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
                        className="h-9 flex-1 rounded-lg border border-accent/50 bg-veil/[0.03] px-2 text-[12px] text-ink"
                      />
                      <PressableRow
                        onPress={() => void renameCategory(cat)}
                        className="h-9 items-center justify-center rounded-lg border border-accent/45 bg-accent/[0.10] px-3"
                      >
                        <Text className="text-[10px] font-bold text-accent">存</Text>
                      </PressableRow>
                      <PressableRow
                        onPress={() => setRenamingId(null)}
                        className="h-9 items-center justify-center rounded-lg border border-veil/10 px-3"
                      >
                        <Text className="text-[10px] text-muted">取消</Text>
                      </PressableRow>
                    </View>
                  ) : (
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-1 flex-row items-center gap-2">
                        <View
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: cat.color ?? '#00F2FE' }}
                        />
                        <Text className="text-[12px] font-semibold text-ink" numberOfLines={1}>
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
                        className="h-8 rounded-lg border border-veil/10 px-2.5"
                      >
                        <Text className="text-[10px] text-muted">改名</Text>
                      </PressableRow>
                      <PressableRow
                        onPress={() => void deleteCategory(cat.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`删除分类 ${cat.name}`}
                        className="h-8 rounded-lg border border-too-sour/35 px-2.5"
                      >
                        <Text className="text-[10px] text-too-sour/90">删除</Text>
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
              className="h-8 rounded-lg border border-veil/[0.08] bg-veil/[0.02] px-3"
            >
              <Text className="text-[10px] text-muted">全部展开</Text>
            </PressableRow>
            <PressableRow
              onPress={() => setCollapsed(new Set([...sortedCategories.map((c) => c.id), UNCATEGORIZED_ID]))}
              className="h-8 rounded-lg border border-veil/[0.08] bg-veil/[0.02] px-3"
            >
              <Text className="text-[10px] text-muted">全部收起</Text>
            </PressableRow>
          </View>
        )}
      </GlassCard>

      {/* 出品配方 */}
      {typeFilter !== 'sop' ? (
        <>
          <SectionTitle title="出品配方" count={bars.length} tone="accent" />
          {bars.length === 0 ? (
            <Text className="text-[11px] text-dim">
              {query.trim() !== '' ? '没有匹配的成品配方。' : '还没有配方，点上面的「新建配方」。'}
            </Text>
          ) : (
            <CategoryGroups
              recipes={bars}
              categories={sortedCategories}
              collapsed={collapsed}
              onToggle={toggleCategory}
              movingId={movingId}
              onStartMove={setMovingId}
              onAssign={(recipeId, categoryId) => {
                void assignRecipeCategory(recipeId, categoryId);
                setMovingId(null);
              }}
              renderRecipe={(recipe) => (
                <RecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  preview={previews.get(recipe.id) ?? null}
                  moving={movingId === recipe.id}
                  onOpen={() => openRecipe(recipe)}
                  onBatch={() => openBatch(recipe)}
                  onToggleMove={() => setMovingId(movingId === recipe.id ? null : recipe.id)}
                  onDuplicate={() => duplicateRecipe(recipe)}
                />
              )}
              filterByCategory={filteredByCategory}
            />
          )}
        </>
      ) : null}

      {typeFilter === 'all' ? <DashedLine /> : null}

      {/* 自制原料 SOP */}
      {typeFilter !== 'drink' ? (
        <>
          <SectionTitle title="自制原料 SOP" count={sops.length} tone="violet" />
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
              onToggle={toggleCategory}
              movingId={movingId}
              onStartMove={setMovingId}
              onAssign={(recipeId, categoryId) => {
                void assignRecipeCategory(recipeId, categoryId);
                setMovingId(null);
              }}
              renderRecipe={(recipe) => (
                <SopCard
                  key={recipe.id}
                  recipe={recipe}
                  ingredientById={ingredientById}
                  moving={movingId === recipe.id}
                  onOpen={() => openRecipe(recipe)}
                  onToggleMove={() => setMovingId(movingId === recipe.id ? null : recipe.id)}
                  onDuplicate={() => duplicateRecipe(recipe)}
                />
              )}
              filterByCategory={filteredByCategory}
            />
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

// ———————————————————— 分类分组 ————————————————————

function CategoryGroups({
  recipes,
  categories,
  collapsed,
  onToggle,
  movingId,
  onStartMove,
  onAssign,
  renderRecipe,
  filterByCategory,
}: {
  recipes: readonly Recipe[];
  categories: readonly RecipeCategory[];
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  movingId: string | null;
  onStartMove: (id: string | null) => void;
  onAssign: (recipeId: string, categoryId: string | null) => void;
  renderRecipe: (recipe: Recipe) => React.JSX.Element;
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
    <View className="gap-2">
      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.id);
        return (
          <View key={g.id} className="gap-2">
            <PressableRow
              onPress={() => onToggle(g.id)}
              accessibilityRole="button"
              accessibilityState={{ expanded: !isCollapsed }}
              className="min-h-[44px] flex-row items-center gap-2.5 rounded-xl border border-veil/[0.06] bg-veil/[0.02] px-3"
            >
              <Text className="w-4 text-center text-[11px] text-accent">
                {isCollapsed ? '▸' : '▾'}
              </Text>
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: g.color }} />
              <Text className="flex-1 text-[12px] font-bold text-soft">{g.name}</Text>
              <Mono className="text-[10px] text-dim">{g.items.length}</Mono>
            </PressableRow>

            {isCollapsed
              ? null
              : g.items.map((recipe) => (
                  <View key={recipe.id} className="gap-2">
                    {renderRecipe(recipe)}
                    {movingId === recipe.id ? (
                      <View className="gap-2 rounded-xl border border-accent/30 bg-accent/[0.05] p-3">
                        <Text className="text-[10px] text-muted">移动到分类：</Text>
                        <View className="flex-row flex-wrap gap-2">
                          <PressableRow
                            onPress={() => onAssign(recipe.id, null)}
                            className="h-8 items-center justify-center rounded-lg border border-veil/10 px-3"
                          >
                            <Text className="text-[10px] text-muted">未分类</Text>
                          </PressableRow>
                          {categories.map((c) => (
                            <PressableRow
                              key={c.id}
                              onPress={() => onAssign(recipe.id, c.id)}
                              className={cx(
                                'h-8 items-center justify-center rounded-lg border px-3',
                                recipe.categoryId === c.id
                                  ? 'border-accent/60 bg-accent/10'
                                  : 'border-veil/10',
                              )}
                            >
                              <Text
                                className={cx(
                                  'text-[10px]',
                                  recipe.categoryId === c.id ? 'text-accent' : 'text-muted',
                                )}
                              >
                                {c.name}
                              </Text>
                            </PressableRow>
                          ))}
                        </View>
                        <PressableRow
                          onPress={() => onStartMove(null)}
                          className="h-8 items-center justify-center rounded-lg border border-veil/10"
                        >
                          <Text className="text-[10px] text-dim">取消</Text>
                        </PressableRow>
                      </View>
                    ) : null}
                  </View>
                ))}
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

function RecipeCard({
  recipe,
  preview,
  moving,
  onOpen,
  onBatch,
  onToggleMove,
  onDuplicate,
}: {
  recipe: Recipe;
  preview: { abv: number; verdict: string; volume: number } | null;
  moving: boolean;
  onOpen: () => void;
  onBatch: () => void;
  onToggleMove: () => void;
  onDuplicate: () => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const verdictColors = useVerdictColors();
  const color = preview
    ? verdictColors[preview.verdict as keyof typeof verdictColors]
    : c.dim;
  const label = preview
    ? BALANCE_VERDICT_LABELS_ZH[preview.verdict as keyof typeof BALANCE_VERDICT_LABELS_ZH]
    : '空配方';

  return (
    <View className="overflow-hidden rounded-2xl border border-veil/10 bg-surface/90">
      <PressableRow onPress={onOpen} className="gap-2 px-4 pt-4 pb-3">
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 gap-0.5">
            <Text className="text-[17px] font-bold text-ink">{recipe.name}</Text>
            <Text className="text-[10px] text-dim">
              {TECHNIQUE_LABELS_ZH[recipe.technique]} · {recipe.lines.length} 行原料
              {preview ? ` · ${Math.round(preview.volume)} ml` : ''}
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

        {preview ? (
          <View className="mt-1 flex-row items-baseline gap-1">
            <Mono className="text-[22px] font-semibold tracking-tight text-accent">
              {preview.abv.toFixed(1)}
            </Mono>
            <Text className="text-[10px] text-dim">% ABV</Text>
          </View>
        ) : (
          <Text className="text-[10px] text-faint">还没有投料</Text>
        )}
      </PressableRow>

      <View className="flex-row gap-2 px-4 pb-3">
        <PressableRow
          onPress={onOpen}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`编辑 ${recipe.name}`}
          className="h-10 flex-1 flex-row items-center justify-center gap-1 rounded-xl border border-accent/45 bg-accent/[0.08]"
        >
          <Text className="text-[12px] text-accent">✎</Text>
          <Text className="text-[12px] font-bold text-accent">编辑</Text>
        </PressableRow>
        <PressableRow
          onPress={onBatch}
          accessibilityRole="button"
          accessibilityLabel={`为 ${recipe.name} 生成备料单`}
          className="h-10 flex-1 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.04]"
        >
          <Text className="text-[12px] font-bold text-soft">备料</Text>
        </PressableRow>
        <PressableRow
          onPress={onDuplicate}
          accessibilityRole="button"
          accessibilityLabel={`复制 ${recipe.name}`}
          className="h-10 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03] px-3"
        >
          <Text className="text-[11px] font-semibold text-muted">复制</Text>
        </PressableRow>
        <PressableRow
          onPress={onToggleMove}
          accessibilityRole="button"
          accessibilityLabel={`归类 ${recipe.name}`}
          className={cx(
            'h-10 items-center justify-center rounded-xl border px-3',
            moving ? 'border-accent/55 bg-accent/10' : 'border-veil/10 bg-veil/[0.03]',
          )}
        >
          <Text className={cx('text-[11px] font-semibold', moving ? 'text-accent' : 'text-dim')}>
            归类
          </Text>
        </PressableRow>
      </View>
    </View>
  );
}

function SopCard({
  recipe,
  ingredientById,
  moving,
  onOpen,
  onToggleMove,
  onDuplicate,
}: {
  recipe: Recipe;
  ingredientById: ReadonlyMap<string, Ingredient>;
  moving: boolean;
  onOpen: () => void;
  onToggleMove: () => void;
  onDuplicate: () => void;
}): React.JSX.Element {
  const comps = recipe.prepComponents ?? [];
  return (
    <View className="overflow-hidden rounded-2xl border border-spirit-forward/25 bg-surface/90">
      <PressableRow onPress={onOpen} className="gap-1.5 px-4 pt-4 pb-3">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-[16px] font-bold text-ink">{recipe.name}</Text>
          <View className="rounded-full border border-spirit-forward/45 bg-spirit-forward/[0.12] px-2 py-0.5">
            <Text className="text-[10px] font-bold text-spirit-forward">自制</Text>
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
          <Text className="mt-0.5 text-[10px] italic text-faint">还没有成分</Text>
        )}
      </PressableRow>
      <View className="flex-row gap-2 px-4 pb-3">
        <PressableRow
          onPress={onOpen}
          testID={`open-${recipe.id}`}
          accessibilityRole="button"
          accessibilityLabel={`编辑 ${recipe.name}`}
          className="h-10 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]"
        >
          <Text className="text-[12px] text-spirit-forward">✎</Text>
          <Text className="text-[12px] font-bold text-spirit-forward">编辑成分与工序</Text>
        </PressableRow>
        <PressableRow
          onPress={onDuplicate}
          accessibilityRole="button"
          accessibilityLabel={`复制 ${recipe.name}`}
          className="h-10 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03] px-3"
        >
          <Text className="text-[11px] font-semibold text-muted">复制</Text>
        </PressableRow>
        <PressableRow
          onPress={onToggleMove}
          accessibilityRole="button"
          accessibilityLabel={`归类 ${recipe.name}`}
          className={cx(
            'h-10 items-center justify-center rounded-xl border px-3',
            moving ? 'border-accent/55 bg-accent/10' : 'border-veil/10 bg-veil/[0.03]',
          )}
        >
          <Text className={cx('text-[11px] font-semibold', moving ? 'text-accent' : 'text-dim')}>
            归类
          </Text>
        </PressableRow>
      </View>
    </View>
  );
}