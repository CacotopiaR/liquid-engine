/**
 * 原料库 —— 模块 A 界面（阶段四全链路重构）。
 *
 * 阶段四核心演进：
 *   1. 点击心智对齐配方库：点击列表任意原料卡片，直达只读「原料详细信息页（IngredientDetailView）」，
 *      严禁点击卡片直接跳入编辑态；「编辑」「复制」「删除」统一收纳至卡片与详情页右上角的「⋯」二级菜单。
 *   2. 两级专业分类联动筛选：顶部「9 大一级大类横向滑动栏（带数量）+ 动态展开的二级子类胶囊栏（隐藏空子类）」
 *      + 防抖模糊搜索，分类切换零卡顿。
 *   3. 记忆化渲染与列表状态缓存：从详情页/配方页返回时，完整保持筛选条件、折叠状态与列表滚动位置。
 *   4. 编辑原料页理化参数专项重构：彻底移除所有「−」「+」步进按钮与原生 spinner，全面采用
 *      `DecimalInputField`（上方独立字段名 + 宽幅输入区 + 物理隔离右侧单位槽位），360px 窄屏零遮挡。
 */

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import type {
  AromaFamily,
  AromaTagDefinition,
  Ingredient,
  IngredientCategory,
  IngredientSubCategory,
  Recipe,
} from '@liquid/types';
import {
  AROMA_FAMILY_LABELS,
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  CATEGORY_SHORT_LABELS_ZH,
  INGREDIENT_CATEGORIES,
  isIngredientCategory,
  isSubCategoryOf,
  SUBCATEGORIES_BY_CATEGORY,
  SUBCATEGORY_LABELS_ZH,
} from '@liquid/types';
import {
  buildIngredientListRowsFromGroups,
  computeCategoryCounts,
  computeSubCategoryCounts,
  filterGroupedIngredients,
  formatIngredientCategoryPath,
  formatIngredientsCsv,
  getCachedIngredientIndex,
  getDefaultSubCategory,
  resolveIngredientTaxonomy,
  searchIngredients,
  type IngredientListRow,
} from '@liquid/core';
import {
  newId,
  selectGroupedIngredients,
  selectIngredientIndex,
  selectIngredientRecipeBacklinks,
  selectShelfIdSet,
  selectTagRegistry,
  useLiquidStore,
} from '@liquid/state';
import { TagPicker } from '../ui/TagPicker';
import { BackBar } from '../ui/BackBar';
import { BottleScanModal } from '../ui/BottleScanModal';
import { DecimalInputField } from '../ui/DecimalInputField';
import { IngredientActionSheet } from '../ui/IngredientActionSheet';
import { IngredientDetailView } from './IngredientDetailView';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  Pill,
  PressableRow,
  ScreenEmpty,
  SearchInput,
  TABULAR_NUMS_STYLE,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';

type Mode = 'browse' | 'detail' | 'edit';
type EditOrigin = 'browse' | 'detail';
type ShelfFilter = 'all' | 'shelf';

const SHELF_FILTERS: readonly { value: ShelfFilter; label: string }[] = [
  { value: 'all', label: '全局库' },
  { value: 'shelf', label: '我的酒架' },
];

const INITIAL_BATCH = 24;
const LOAD_BATCH = 30;
const SEARCH_DEBOUNCE_MS = 150;

const FLEX_VISIBLE_STYLE: ViewStyle = { flex: 1 };
const FLEX_HIDDEN_STYLE: ViewStyle = { display: 'none' };

const LIST_CONTENT_STYLE = {
  paddingHorizontal: 16,
  paddingTop: 16,
  paddingBottom: 56,
} as const;

const HORIZONTAL_CHIPS_STYLE = { gap: 6, paddingRight: 8 } as const;

const rowKeyExtractor = (r: IngredientListRow): string => r.key;

const LIST_EMPTY = (
  <ScreenEmpty title="没有匹配的原料" hint="换个关键词，或切换一级分类 / 全局库看看" icon="⌕" />
);

const DEFAULT_TAG_CONTAINER_STYLE = {
  borderColor: 'rgba(255,255,255,0.08)',
  backgroundColor: 'rgba(255,255,255,0.03)',
} as const;
const DEFAULT_TAG_TEXT_STYLE = { color: '#7A8CA6' } as const;

const AROMA_FAMILY_STYLES: Readonly<
  Record<
    AromaFamily,
    {
      readonly container: { borderColor: string; backgroundColor: string };
      readonly text: { color: string };
    }
  >
> = Object.fromEntries(
  (Object.entries(AROMA_FAMILY_LABELS) as [AromaFamily, { color: string }][]).map(
    ([family, meta]) => [
      family,
      {
        container: {
          borderColor: `${meta.color}44`,
          backgroundColor: `${meta.color}12`,
        },
        text: { color: meta.color },
      },
    ],
  ),
) as Readonly<
  Record<
    AromaFamily,
    {
      readonly container: { borderColor: string; backgroundColor: string };
      readonly text: { color: string };
    }
  >
>;

/**
 * 模块级浏览态缓存：从原料详情页、关联配方详情页或 SOP 编辑页返回列表时，
 * 完整恢复一级/二级分类筛选、搜索词、酒架筛选、已加载条数与滚动偏移量。
 */
interface IngredientBrowseCache {
  query: string;
  shelfFilter: ShelfFilter;
  categoryFilter: IngredientCategory | 'all';
  subCategoryFilter: IngredientSubCategory | 'all';
  collapsed: ReadonlySet<IngredientCategory>;
  loaded: number;
  scrollOffset: number;
}

const browseCache: IngredientBrowseCache = {
  query: '',
  shelfFilter: 'all',
  categoryFilter: 'all',
  subCategoryFilter: 'all',
  collapsed: new Set<IngredientCategory>(),
  loaded: INITIAL_BATCH,
  scrollOffset: 0,
};

/** 轻量防抖 Hook：输入即时响应，检索与列表重算按 150ms 防抖避免快速键入掉帧 */
function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (typeof value === 'string' && value.trim() === '') {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function IngredientLibrary({
  onOpenRecipe,
  onOpenRecipeDetail,
  initialReturnId,
  initialReturnMode = 'detail',
  onConsumeInitialReturn,
  onRegisterBack,
  backLabel,
  onBack,
}: {
  /** 从原料详情/编辑页跳到其制作 SOP 编辑页 */
  onOpenRecipe?: (ingredientId?: string, returnMode?: 'detail' | 'edit') => void;
  /** 从原料详情页反查列表跳到对应成品配方详情页 */
  onOpenRecipeDetail?: (ingredientId?: string) => void;
  /** 从配方详情 / SOP 编辑页返回时，要恢复的原料 id */
  initialReturnId?: string | null;
  /** 返回时恢复的模式（'detail' 或 'edit'） */
  initialReturnMode?: 'detail' | 'edit';
  onConsumeInitialReturn?: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
  /** 有值说明是从别处点进来的，顶部显示返回 */
  backLabel?: string;
  onBack?: () => void;
} = {}): React.JSX.Element {
  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);
  const shelfIds = useLiquidStore((s) => s.shelfIds);
  const groupedIngredients = useLiquidStore(selectGroupedIngredients);
  const ingredientById = useLiquidStore(selectIngredientIndex);
  const backlinksMap = useLiquidStore(selectIngredientRecipeBacklinks);
  const shelfSet = useLiquidStore(selectShelfIdSet);
  const tagRegistry = useLiquidStore(selectTagRegistry);

  const toggleShelf = useLiquidStore((s) => s.toggleShelf);
  const activateMany = useLiquidStore((s) => s.activateMany);
  const clearShelf = useLiquidStore((s) => s.clearShelf);
  const duplicateIngredient = useLiquidStore((s) => s.duplicateIngredient);
  const deleteIngredient = useLiquidStore((s) => s.deleteIngredient);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);

  const flatListRef = useRef<FlatList<IngredientListRow> | null>(null);
  const restoredScrollRef = useRef(false);

  const [selectedId, setSelectedId] = useState<string | null>(() =>
    initialReturnId && ingredientById.has(initialReturnId) ? initialReturnId : null,
  );
  const [editing, setEditing] = useState<Ingredient | null>(() => {
    if (!initialReturnId || initialReturnMode !== 'edit') return null;
    const found = ingredientById.get(initialReturnId);
    return found ? cloneIngredientDraft(found) : null;
  });
  const [editOrigin, setEditOrigin] = useState<EditOrigin>('browse');
  const [mode, setMode] = useState<Mode>(() => {
    if (initialReturnId && ingredientById.has(initialReturnId)) {
      return initialReturnMode === 'edit' ? 'edit' : 'detail';
    }
    return 'browse';
  });

  const [scanOpen, setScanOpen] = useState(false);
  const [sheetIngredientId, setSheetIngredientId] = useState<string | null>(null);
  const [shelfAfterSave, setShelfAfterSave] = useState(false);

  // 从模块缓存初始化筛选与滚动位置
  const [query, setQuery] = useState<string>(browseCache.query);
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const deferredQuery = useDeferredValue(debouncedQuery);

  const [shelfFilter, setShelfFilter] = useState<ShelfFilter>(browseCache.shelfFilter);
  const [categoryFilter, setCategoryFilter] = useState<IngredientCategory | 'all'>(
    browseCache.categoryFilter,
  );
  const [subCategoryFilter, setSubCategoryFilter] = useState<IngredientSubCategory | 'all'>(
    browseCache.subCategoryFilter,
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<IngredientCategory>>(
    () => new Set(browseCache.collapsed),
  );
  const [loaded, setLoaded] = useState<number>(browseCache.loaded);

  // 同步写回模块缓存
  useEffect(() => {
    browseCache.query = query;
    browseCache.shelfFilter = shelfFilter;
    browseCache.categoryFilter = categoryFilter;
    browseCache.subCategoryFilter = subCategoryFilter;
    browseCache.collapsed = collapsed;
    browseCache.loaded = loaded;
  }, [query, shelfFilter, categoryFilter, subCategoryFilter, collapsed, loaded]);

  // 消费来自外部详情栈（配方详情 / SOP 编辑）的返回恢复参数
  useEffect(() => {
    if (!initialReturnId) return;
    const found = ingredientById.get(initialReturnId);
    if (found) {
      if (initialReturnMode === 'edit') {
        setEditing(cloneIngredientDraft(found));
        setSelectedId(found.id);
        setEditOrigin('detail');
        setShelfAfterSave(false);
        setMode('edit');
      } else {
        setSelectedId(found.id);
        setMode('detail');
      }
    }
    onConsumeInitialReturn?.();
  }, [initialReturnId, initialReturnMode, ingredientById, onConsumeInitialReturn]);

  // 组件重新挂载回 browse 态时恢复上次列表滚动位置
  useEffect(() => {
    if (mode !== 'browse' || restoredScrollRef.current) return;
    restoredScrollRef.current = true;
    const offset = browseCache.scrollOffset;
    if (offset > 0) {
      const id = setTimeout(() => {
        flatListRef.current?.scrollToOffset({ offset, animated: false });
      }, 0);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [mode]);

  // 硬件返回键拦截（browse 模式管理弹窗与操作面板；detail/edit 各自独立注册）
  useEffect(() => {
    if (!onRegisterBack || mode !== 'browse') return;
    onRegisterBack(() => {
      if (sheetIngredientId !== null) {
        setSheetIngredientId(null);
        return true;
      }
      if (scanOpen) {
        setScanOpen(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, mode, scanOpen, sheetIngredientId]);

  /**
   * 仅应用「酒架 + 搜索」的基础池（不含分类筛选），
   * 供一级大类数量统计与二级子类胶囊数量统计复用，确保切换分类时计数实时准确且 O(N) 单趟完成。
   */
  const basePoolIngredients = useMemo<readonly Ingredient[]>(() => {
    const q = deferredQuery.trim();
    const needShelf = shelfFilter === 'shelf';
    if (q === '' && !needShelf) return ingredients;

    let hitIds: Set<string> | null = null;
    if (q !== '') {
      const searchIndex = getCachedIngredientIndex(ingredients, customTags);
      hitIds = new Set(searchIngredients(searchIndex, q, { limit: ingredients.length }));
    }

    return ingredients.filter((ing) => {
      if (hitIds !== null && !hitIds.has(ing.id)) return false;
      if (needShelf && !shelfSet.has(ing.id)) return false;
      return true;
    });
  }, [ingredients, customTags, deferredQuery, shelfFilter, shelfSet]);

  /** 一级大类数量统计 */
  const categoryCounts = useMemo(
    () => computeCategoryCounts(basePoolIngredients),
    [basePoolIngredients],
  );

  /** 当前选中一级大类下的非空二级子类胶囊统计（自动隐藏 count === 0 的空子类） */
  const activeSubCategoryCounts = useMemo(() => {
    if (categoryFilter === 'all') return [];
    return computeSubCategoryCounts(basePoolIngredients, categoryFilter, { includeEmpty: false });
  }, [basePoolIngredients, categoryFilter]);

  /**
   * 若搜索词或酒架切换导致当前选中的二级子类变为 0 条，自动回落到该大类的「全部子类」，避免空白困惑。
   */
  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      subCategoryFilter !== 'all' &&
      !activeSubCategoryCounts.some((entry) => entry.subCategory === subCategoryFilter)
    ) {
      setSubCategoryFilter('all');
    }
  }, [categoryFilter, subCategoryFilter, activeSubCategoryCounts]);

  /** 基于 WeakMap 缓存的已排序分桶做两级分类 + 搜索 + 酒架联动筛选 */
  const { matchedGrouped, matchedCount } = useMemo(() => {
    const q = deferredQuery.trim();
    if (
      q === '' &&
      shelfFilter === 'all' &&
      categoryFilter === 'all' &&
      subCategoryFilter === 'all'
    ) {
      return { matchedGrouped: groupedIngredients, matchedCount: ingredients.length };
    }

    const basePoolSet =
      q !== '' || shelfFilter === 'shelf'
        ? new Set(basePoolIngredients.map((i) => i.id))
        : null;

    const { grouped, total } = filterGroupedIngredients(groupedIngredients, {
      category: categoryFilter,
      ...(categoryFilter !== 'all' ? { subCategory: subCategoryFilter } : {}),
      ...(basePoolSet ? { predicate: (ing) => basePoolSet.has(ing.id) } : {}),
    });
    return { matchedGrouped: grouped, matchedCount: total };
  }, [
    groupedIngredients,
    ingredients.length,
    basePoolIngredients,
    deferredQuery,
    shelfFilter,
    categoryFilter,
    subCategoryFilter,
  ]);

  /** 折叠 / 分页切片：直接从已分组映射切片，复杂度仅与 loaded 成正比 */
  const { rows, expandedTotal, hiddenCount } = useMemo(
    () => buildIngredientListRowsFromGroups(matchedGrouped, { collapsed, loaded }),
    [matchedGrouped, collapsed, loaded],
  );

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>): void => {
    browseCache.scrollOffset = Math.max(0, e.nativeEvent.contentOffset.y);
  }, []);

  const toggleCategory = useCallback((cat: IngredientCategory): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  const collapseAll = useCallback((): void => {
    setCollapsed(new Set(INGREDIENT_CATEGORIES));
  }, []);

  const expandAll = useCallback((): void => {
    setCollapsed(new Set());
  }, []);

  const loadMore = useCallback((): void => {
    setLoaded((n) => n + LOAD_BATCH);
  }, []);

  const changeQuery = useCallback((text: string): void => {
    setQuery(text);
    setLoaded(INITIAL_BATCH);
  }, []);

  const changeShelfFilter = useCallback((next: ShelfFilter): void => {
    setShelfFilter(next);
    setLoaded(INITIAL_BATCH);
  }, []);

  const changeCategoryFilter = useCallback((next: IngredientCategory | 'all'): void => {
    setCategoryFilter(next);
    setSubCategoryFilter('all');
    setLoaded(INITIAL_BATCH);
    browseCache.scrollOffset = 0;
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const changeSubCategoryFilter = useCallback((next: IngredientSubCategory | 'all'): void => {
    setSubCategoryFilter(next);
    setLoaded(INITIAL_BATCH);
    browseCache.scrollOffset = 0;
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  /** 点击卡片 → 只读详情页（严格禁止直跳编辑态） */
  const openDetail = useCallback((ing: Ingredient): void => {
    setSelectedId(ing.id);
    setMode('detail');
  }, []);

  const openEditorFrom = useCallback((ing: Ingredient, origin: EditOrigin): void => {
    setShelfAfterSave(false);
    setEditOrigin(origin);
    setSelectedId(ing.id);
    setEditing(cloneIngredientDraft(ing));
    setMode('edit');
  }, []);

  const startNew = useCallback((): void => {
    const defaultCat: IngredientCategory =
      categoryFilter !== 'all' ? categoryFilter : 'spirit';
    const defaultSub: IngredientSubCategory =
      subCategoryFilter !== 'all' && isSubCategoryOf(subCategoryFilter, defaultCat)
        ? subCategoryFilter
        : getDefaultSubCategory(defaultCat);
    setShelfAfterSave(false);
    setEditOrigin('browse');
    setEditing(blankIngredient(defaultCat, defaultSub));
    setMode('edit');
  }, [categoryFilter, subCategoryFilter]);

  const openScan = useCallback((): void => {
    setScanOpen(true);
  }, []);

  const closeScan = useCallback((): void => {
    setScanOpen(false);
  }, []);

  const openScanDraftInForm = useCallback((draftFromScan: Ingredient, autoShelf: boolean): void => {
    setScanOpen(false);
    setShelfAfterSave(autoShelf);
    setEditOrigin('browse');
    setEditing(cloneIngredientDraft(draftFromScan));
    setMode('edit');
  }, []);

  const onToggleShelf = useCallback(
    (id: string): void => {
      void toggleShelf(id);
    },
    [toggleShelf],
  );

  const openRowMenu = useCallback((ing: Ingredient): void => {
    setSheetIngredientId(ing.id);
  }, []);

  const handleClearShelf = useCallback((): void => {
    void clearShelf();
  }, [clearShelf]);

  const putAllMatchedOnShelf = useCallback((): void => {
    const ids: string[] = [];
    for (const list of matchedGrouped.values()) {
      for (const ing of list) ids.push(ing.id);
    }
    void activateMany(ids);
  }, [activateMany, matchedGrouped]);

  const sheetIngredient = useMemo(
    () => (sheetIngredientId ? (ingredientById.get(sheetIngredientId) ?? null) : null),
    [sheetIngredientId, ingredientById],
  );

  const handleSheetDuplicate = useCallback(
    async (target: Ingredient): Promise<void> => {
      const copyId = await duplicateIngredient(target.id, {
        name: `${target.name} 副本`,
        copySop: true,
      });
      if (copyId) {
        setSelectedId(copyId);
        setMode('detail');
      }
    },
    [duplicateIngredient],
  );

  const handleSheetDelete = useCallback(
    async (target: Ingredient): Promise<void> => {
      await deleteIngredient(target.id);
      if (selectedId === target.id) {
        setSelectedId(null);
        setMode('browse');
      }
    },
    [deleteIngredient, selectedId],
  );

  const handleSheetToggleShelf = useCallback(
    async (target: Ingredient): Promise<void> => {
      await toggleShelf(target.id);
    },
    [toggleShelf],
  );

  const handleSheetOpenSop = useCallback(
    (target: Ingredient): void => {
      if (!target.recipeId) return;
      selectRecipe(target.recipeId);
      onOpenRecipe?.(target.id, 'detail');
    },
    [selectRecipe, onOpenRecipe],
  );

  const renderItem = useCallback(
    ({ item }: { item: IngredientListRow }): React.JSX.Element => {
      if (item.kind === 'header') {
        return (
          <CategoryHeaderRow
            cat={item.cat}
            total={item.total}
            shown={item.shown}
            collapsed={item.collapsed}
            onToggle={toggleCategory}
          />
        );
      }
      return (
        <IngredientRow
          ingredient={item.ingredient}
          onShelf={shelfSet.has(item.ingredient.id)}
          registry={tagRegistry}
          onPressCard={openDetail}
          onOpenMenu={openRowMenu}
          onToggleShelf={onToggleShelf}
        />
      );
    },
    [openDetail, openRowMenu, onToggleShelf, shelfSet, tagRegistry, toggleCategory],
  );

  const listHeader = useMemo(
    () => (
      <View className="gap-3 pb-2">
        {backLabel !== undefined && onBack !== undefined ? (
          <BackBar label={backLabel} onBack={onBack} />
        ) : null}

        <View className="flex-row items-end justify-between gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <Eyebrow>Ingredient Library</Eyebrow>
            <Text className="text-[26px] font-bold tracking-tight text-ink">原料库</Text>
            <Text className="text-[11px] text-muted">
              全局 {ingredients.length} 种 · 酒架 {shelfIds.length} 种 · 点击查看只读详情
            </Text>
          </View>
        </View>

        <SearchInput
          value={query}
          onChangeText={changeQuery}
          placeholder="搜名称 / 英文名 / 分类 / 品牌 / 风味标签"
          testID="ingredient-search"
        />

        <View className="flex-row gap-2">
          {SHELF_FILTERS.map((f) => (
            <Pill
              key={f.value}
              label={
                f.value === 'all'
                  ? `全局库 (${ingredients.length})`
                  : `我的酒架 (${shelfIds.length})`
              }
              active={shelfFilter === f.value}
              onPress={() => changeShelfFilter(f.value)}
              className="min-w-0 flex-1"
            />
          ))}
        </View>

        {/* 一级大类横向滑动栏（带数量统计） */}
        <View className="gap-2">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={HORIZONTAL_CHIPS_STYLE}
          >
            <PressableRow
              onPress={() => changeCategoryFilter('all')}
              testID="cat-filter-all"
              accessibilityRole="button"
              accessibilityState={{ selected: categoryFilter === 'all' }}
              className={cx(
                'min-h-[42px] shrink-0 flex-row items-center gap-1.5 rounded-xl border px-3',
                categoryFilter === 'all'
                  ? 'border-accent/65 bg-accent/15'
                  : 'border-line bg-surface',
              )}
            >
              <Text
                numberOfLines={1}
                className={cx(
                  'text-[12px] font-semibold',
                  categoryFilter === 'all' ? 'text-accent' : 'text-soft',
                )}
              >
                全部分类
              </Text>
              <Mono
                className={cx(
                  'text-[10px] font-bold',
                  categoryFilter === 'all' ? 'text-accent' : 'text-dim',
                )}
              >
                {basePoolIngredients.length}
              </Mono>
            </PressableRow>

            {INGREDIENT_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat;
              const count = categoryCounts[cat];
              return (
                <PressableRow
                  key={cat}
                  onPress={() => changeCategoryFilter(active ? 'all' : cat)}
                  testID={`cat-filter-${cat}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={cx(
                    'min-h-[42px] shrink-0 flex-row items-center gap-1.5 rounded-xl border px-3',
                    active
                      ? 'border-accent/65 bg-accent/15'
                      : count === 0
                        ? 'border-line bg-surface opacity-45'
                        : 'border-line bg-surface',
                  )}
                >
                  <Text
                    numberOfLines={1}
                    className={cx(
                      'text-[12px] font-semibold',
                      active ? 'text-accent' : 'text-soft',
                    )}
                  >
                    {CATEGORY_SHORT_LABELS_ZH[cat]}
                  </Text>
                  <Mono
                    className={cx(
                      'text-[10px] font-bold',
                      active ? 'text-accent' : 'text-dim',
                    )}
                  >
                    {count}
                  </Mono>
                </PressableRow>
              );
            })}
          </ScrollView>

          {/* 动态展开的二级子类胶囊栏（带数量统计，自动隐藏空子类） */}
          {categoryFilter !== 'all' && activeSubCategoryCounts.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={HORIZONTAL_CHIPS_STYLE}
            >
              <PressableRow
                onPress={() => changeSubCategoryFilter('all')}
                testID="subcat-filter-all"
                accessibilityRole="button"
                accessibilityState={{ selected: subCategoryFilter === 'all' }}
                className={cx(
                  'min-h-[36px] shrink-0 flex-row items-center gap-1.5 rounded-full border px-3',
                  subCategoryFilter === 'all'
                    ? 'border-accent/60 bg-accent/12'
                    : 'border-line bg-surface-2',
                )}
              >
                <Text
                  numberOfLines={1}
                  className={cx(
                    'text-[11px] font-semibold',
                    subCategoryFilter === 'all' ? 'text-accent' : 'text-muted',
                  )}
                >
                  全部{CATEGORY_SHORT_LABELS_ZH[categoryFilter]}
                </Text>
                <Mono
                  className={cx(
                    'text-[10px]',
                    subCategoryFilter === 'all' ? 'text-accent' : 'text-dim',
                  )}
                >
                  {categoryCounts[categoryFilter]}
                </Mono>
              </PressableRow>

              {activeSubCategoryCounts.map((entry) => {
                const active = subCategoryFilter === entry.subCategory;
                return (
                  <PressableRow
                    key={entry.subCategory}
                    onPress={() =>
                      changeSubCategoryFilter(active ? 'all' : entry.subCategory)
                    }
                    testID={`subcat-filter-${entry.subCategory}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className={cx(
                      'min-h-[36px] shrink-0 flex-row items-center gap-1.5 rounded-full border px-3',
                      active
                        ? 'border-accent/60 bg-accent/12'
                        : 'border-line bg-surface-2',
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cx(
                        'text-[11px] font-semibold',
                        active ? 'text-accent' : 'text-muted',
                      )}
                    >
                      {entry.labelZh}
                    </Text>
                    <Mono
                      className={cx(
                        'text-[10px]',
                        active ? 'text-accent' : 'text-dim',
                      )}
                    >
                      {entry.count}
                    </Mono>
                  </PressableRow>
                );
              })}
            </ScrollView>
          ) : null}
        </View>

        {/* 主动作：新建原料 + 拍照识酒入库 */}
        <View className="flex-row gap-2">
          <PressableRow
            onPress={startNew}
            testID="new-ingredient-btn"
            accessibilityRole="button"
            className="h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-accent px-3"
          >
            <Text className="text-[17px] font-bold leading-5 text-on-accent">＋</Text>
            <Text className="text-[14px] font-bold text-on-accent" numberOfLines={1}>
              新建原料
            </Text>
          </PressableRow>

          <PressableRow
            onPress={openScan}
            testID="open-bottle-scan"
            accessibilityRole="button"
            className="h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-accent/50 bg-accent/10 px-3"
          >
            <Text className="text-[14px]">📷</Text>
            <Text className="text-[14px] font-bold text-accent" numberOfLines={1}>
              拍照识酒
            </Text>
          </PressableRow>
        </View>

        <View className="flex-row gap-1.5">
          <PressableRow
            onPress={putAllMatchedOnShelf}
            className="h-9 min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-2"
          >
            <Text className="text-[10px] font-semibold text-soft" numberOfLines={1}>
              {deferredQuery.trim() === '' && categoryFilter === 'all'
                ? '全部上架'
                : `上架当前 (${matchedCount})`}
            </Text>
          </PressableRow>
          <PressableRow
            onPress={handleClearShelf}
            className="h-9 min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-2"
          >
            <Text className="text-[10px] font-semibold text-muted" numberOfLines={1}>
              清空酒架
            </Text>
          </PressableRow>
          <PressableRow
            onPress={expandAll}
            className="h-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface px-2.5"
          >
            <Text className="text-[10px] font-semibold text-muted" numberOfLines={1}>
              展开
            </Text>
          </PressableRow>
          <PressableRow
            onPress={collapseAll}
            className="h-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface px-2.5"
          >
            <Text className="text-[10px] font-semibold text-muted" numberOfLines={1}>
              收起
            </Text>
          </PressableRow>
        </View>

        <Text className="text-[10px] text-dim" style={TABULAR_NUMS_STYLE}>
          {collapsed.size > 0 ? `已收起 ${collapsed.size} 个分类 · ` : ''}
          已显示 {Math.min(loaded, expandedTotal)} / {matchedCount} 条
          {categoryFilter !== 'all' ? ` · ${CATEGORY_SHORT_LABELS_ZH[categoryFilter]}` : ''}
          {subCategoryFilter !== 'all' ? ` › ${SUBCATEGORY_LABELS_ZH[subCategoryFilter]}` : ''}
          {deferredQuery.trim() !== '' ? `（搜「${deferredQuery.trim()}」）` : ''}
          {shelfFilter === 'shelf' ? ' · 只看酒架' : ''}
        </Text>
      </View>
    ),
    [
      backLabel,
      onBack,
      ingredients.length,
      shelfIds.length,
      query,
      changeQuery,
      shelfFilter,
      changeShelfFilter,
      categoryFilter,
      changeCategoryFilter,
      basePoolIngredients.length,
      categoryCounts,
      activeSubCategoryCounts,
      subCategoryFilter,
      changeSubCategoryFilter,
      startNew,
      openScan,
      putAllMatchedOnShelf,
      deferredQuery,
      matchedCount,
      handleClearShelf,
      expandAll,
      collapseAll,
      collapsed.size,
      loaded,
      expandedTotal,
    ],
  );

  const listFooter = useMemo(
    () => (
      <View className="gap-3">
        {hiddenCount > 0 ? (
          <PressableRow
            onPress={loadMore}
            className="mt-2 h-12 items-center justify-center rounded-xl border border-accent/30 bg-accent/[0.06]"
          >
            <Text className="text-[12px] font-semibold text-accent">
              {`再加载 ${Math.min(LOAD_BATCH, hiddenCount)} 条（还剩 ${hiddenCount} 条）`}
            </Text>
          </PressableRow>
        ) : expandedTotal > 0 ? (
          <Text className="mt-2 text-center text-[10px] text-dim">
            已显示全部 {expandedTotal} 条
          </Text>
        ) : null}
        <DashedLine />
        <LibraryInterfacePanel ingredients={ingredients} />
      </View>
    ),
    [hiddenCount, loadMore, expandedTotal, ingredients],
  );

  return (
    <View className="flex-1 bg-bg">
      {/* 浏览列表常驻挂载（进入详情/编辑时隐藏而非卸载），实现返回列表零卡顿且 100% 保持筛选与滚动位置 */}
      <View style={mode === 'browse' ? FLEX_VISIBLE_STYLE : FLEX_HIDDEN_STYLE}>
        <FlatList
          ref={flatListRef}
          className="flex-1 bg-bg"
          contentContainerStyle={LIST_CONTENT_STYLE}
          data={rows}
          extraData={shelfSet}
          keyExtractor={rowKeyExtractor}
          renderItem={renderItem}
          onScroll={handleScroll}
          scrollEventThrottle={64}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={32}
          windowSize={5}
          removeClippedSubviews
          onEndReached={hiddenCount > 0 ? loadMore : undefined}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={LIST_EMPTY}
          ListFooterComponent={listFooter}
        />

        {scanOpen ? (
          <BottleScanModal
            visible
            onClose={closeScan}
            onOpenInForm={openScanDraftInForm}
          />
        ) : null}

        <IngredientActionSheet
          ingredient={sheetIngredient}
          visible={sheetIngredient !== null}
          onShelf={sheetIngredient ? shelfSet.has(sheetIngredient.id) : false}
          usedInRecipeCount={
            sheetIngredient ? (backlinksMap.get(sheetIngredient.id)?.length ?? 0) : 0
          }
          onClose={() => setSheetIngredientId(null)}
          onEdit={(target) => openEditorFrom(target, 'browse')}
          onDuplicate={handleSheetDuplicate}
          onToggleShelf={handleSheetToggleShelf}
          {...(sheetIngredient?.recipeId ? { onOpenSop: handleSheetOpenSop } : {})}
          onDelete={handleSheetDelete}
        />
      </View>

      {/* 只读原料详情页 */}
      {mode === 'detail' && selectedId ? (
        <IngredientDetailView
          ingredientId={selectedId}
          onBack={() => setMode('browse')}
          onEdit={(target) => openEditorFrom(target, 'detail')}
          onDuplicated={(newIdValue) => setSelectedId(newIdValue)}
          onDeleted={() => {
            setSelectedId(null);
            setMode('browse');
          }}
          {...(onOpenRecipeDetail
            ? {
                onOpenLinkedRecipe: (_recipeId, ingId) => {
                  onOpenRecipeDetail(ingId);
                },
              }
            : {})}
          {...(onOpenRecipe
            ? {
                onOpenLinkedSop: (_recipeId, ingId) => {
                  onOpenRecipe(ingId, 'detail');
                },
              }
            : {})}
          {...(onRegisterBack ? { onRegisterBack } : {})}
        />
      ) : null}

      {/* 原料新建 / 编辑表单（无加减号直填理化参数） */}
      {mode === 'edit' && editing ? (
        <IngredientForm
          ingredient={editing}
          shelfAfterSave={shelfAfterSave}
          {...(onOpenRecipe
            ? { onOpenRecipe: (ingId) => onOpenRecipe(ingId, 'edit') }
            : {})}
          {...(onRegisterBack ? { onRegisterBack } : {})}
          onSaved={(savedId) => {
            setEditing(null);
            setShelfAfterSave(false);
            if (editOrigin === 'detail') {
              setSelectedId(savedId);
              setMode('detail');
            } else {
              setSelectedId(savedId);
              setMode('detail');
            }
          }}
          onCancel={() => {
            setEditing(null);
            setShelfAfterSave(false);
            if (editOrigin === 'detail' && selectedId && ingredientById.has(selectedId)) {
              setMode('detail');
            } else {
              setMode('browse');
            }
          }}
          onDeleted={() => {
            setEditing(null);
            setSelectedId(null);
            setShelfAfterSave(false);
            setMode('browse');
          }}
        />
      ) : null}
    </View>
  );
}

// ———————————————————— 列表行（Memo 化，避免翻页/上下架触发全列表重绘） ————————————————————

const CategoryHeaderRow = React.memo(function CategoryHeaderRow({
  cat,
  total,
  shown,
  collapsed,
  onToggle,
}: {
  cat: IngredientCategory;
  total: number;
  shown: number;
  collapsed: boolean;
  onToggle: (cat: IngredientCategory) => void;
}): React.JSX.Element {
  const handlePress = useCallback(() => {
    onToggle(cat);
  }, [onToggle, cat]);

  return (
    <PressableRow
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityState={{ expanded: !collapsed }}
      accessibilityLabel={`${collapsed ? '展开' : '收起'}${CATEGORY_LABELS_ZH[cat]}，共 ${total} 种`}
      className="mt-3 mb-1.5 min-h-[44px] flex-row items-center gap-2 rounded-xl border border-line bg-surface px-3"
    >
      <Text className="w-4 shrink-0 text-center text-[11px] text-accent">
        {collapsed ? '▸' : '▾'}
      </Text>
      <Text className="min-w-0 flex-1 text-[12px] font-bold text-soft" numberOfLines={1}>
        {CATEGORY_LABELS_ZH[cat]}
        <Text className="text-[10px] font-normal text-dim">
          {`  · ${CATEGORY_LABELS_EN[cat]}`}
        </Text>
      </Text>
      <Mono className="shrink-0 text-[10px] text-dim">
        {collapsed ? `${total} 种` : `${shown} / ${total}`}
      </Mono>
    </PressableRow>
  );
});

const IngredientRow = React.memo(function IngredientRow({
  ingredient,
  onShelf,
  registry,
  onPressCard,
  onOpenMenu,
  onToggleShelf,
}: {
  ingredient: Ingredient;
  onShelf: boolean;
  registry: ReadonlyMap<string, AromaTagDefinition>;
  onPressCard: (ingredient: Ingredient) => void;
  onOpenMenu: (ingredient: Ingredient) => void;
  onToggleShelf: (id: string) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const lowConfidence = (ingredient.provenance?.confidence ?? 1) < 0.75;
  const subLabel = ingredient.subCategory ? SUBCATEGORY_LABELS_ZH[ingredient.subCategory] : null;

  const handlePressCard = useCallback(() => {
    onPressCard(ingredient);
  }, [onPressCard, ingredient]);

  const handleOpenMenu = useCallback(() => {
    onOpenMenu(ingredient);
  }, [onOpenMenu, ingredient]);

  const handleToggleShelf = useCallback(() => {
    onToggleShelf(ingredient.id);
  }, [onToggleShelf, ingredient.id]);

  return (
    <View
      className={cx(
        'mb-2.5 overflow-hidden rounded-2xl border bg-surface',
        onShelf ? 'border-accent/40' : 'border-line',
      )}
    >
      {/* 卡片主体：点击直达只读详情页（对齐配方库心智） */}
      <PressableRow
        onPress={handlePressCard}
        testID={`ingredient-card-${ingredient.id}`}
        accessibilityRole="button"
        accessibilityLabel={`查看原料详情 ${ingredient.name}`}
        className="gap-2 px-4 pt-3.5 pb-2.5"
      >
        <View className="flex-row items-start justify-between gap-2">
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="min-w-0 flex-row flex-wrap items-center gap-1.5">
              <Text className="min-w-0 shrink text-[15px] font-bold text-ink" numberOfLines={1}>
                {ingredient.name}
              </Text>
              {subLabel ? <RowTag label={subLabel} color={c.accent} /> : null}
              {ingredient.isCustom ? <RowTag label="自建" color={c.balanced} /> : null}
              {ingredient.isHomemade ? <RowTag label="SOP" color={c.spiritForward} /> : null}
              {lowConfidence ? <RowTag label="待核" color={c.tooSweet} /> : null}
            </View>
            {ingredient.nameEn ? (
              <Text className="text-[11px] text-dim" numberOfLines={1}>
                {ingredient.nameEn}
              </Text>
            ) : null}
          </View>
          <Text className="shrink-0 pt-0.5 text-[14px] text-dim">›</Text>
        </View>

        <View className="flex-row flex-wrap gap-x-4 gap-y-1">
          <Param label="ABV" value={`${ingredient.abv}%`} />
          <Param label="Brix" value={`${ingredient.brix}°`} />
          <Param label="TA" value={`${ingredient.ta}%`} />
          <Param label="ρ" value={ingredient.density.toFixed(3)} />
          {ingredient.ph !== undefined ? (
            <Param label="pH" value={ingredient.ph.toFixed(1)} />
          ) : null}
        </View>

        {ingredient.aromaTags.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5">
            {ingredient.aromaTags.slice(0, 4).map((id) => {
              const def = registry.get(id);
              const badgeStyle = def ? AROMA_FAMILY_STYLES[def.family] : undefined;
              return (
                <View
                  key={id}
                  className="rounded-full border px-2 py-0.5"
                  style={badgeStyle ? badgeStyle.container : DEFAULT_TAG_CONTAINER_STYLE}
                >
                  <Text
                    className="text-[10px]"
                    style={badgeStyle ? badgeStyle.text : DEFAULT_TAG_TEXT_STYLE}
                  >
                    {def ? def.zh : id}
                  </Text>
                </View>
              );
            })}
            {ingredient.aromaTags.length > 4 ? (
              <Text className="self-center text-[10px] text-dim">
                +{ingredient.aromaTags.length - 4}
              </Text>
            ) : null}
          </View>
        ) : null}
      </PressableRow>

      {/* 底部轻操作栏：在架快切 + 二级操作菜单触发器（⋯ 收纳编辑/复制/删除） */}
      <View className="flex-row items-center gap-2 border-t border-line/70 px-3 py-2">
        <PressableRow
          onPress={handleToggleShelf}
          accessibilityRole="button"
          accessibilityState={{ selected: onShelf }}
          accessibilityLabel={onShelf ? `下架 ${ingredient.name}` : `上架 ${ingredient.name}`}
          className={cx(
            'min-h-[42px] flex-1 items-center justify-center rounded-xl border',
            onShelf
              ? 'border-balanced/45 bg-balanced/[0.10]'
              : 'border-line bg-surface-2',
          )}
        >
          <Text
            className={cx(
              'text-[12px] font-bold',
              onShelf ? 'text-balanced' : 'text-muted',
            )}
          >
            {onShelf ? '✓ 已在酒架' : '＋ 加入酒架'}
          </Text>
        </PressableRow>

        <PressableRow
          onPress={handleOpenMenu}
          testID={`ingredient-menu-${ingredient.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${ingredient.name} 更多操作`}
          className="h-[42px] w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2"
        >
          <Text className="text-[16px] font-bold text-soft">⋯</Text>
        </PressableRow>
      </View>
    </View>
  );
});

function RowTag({ label, color }: { label: string; color: string }): React.JSX.Element {
  return (
    <View
      className="rounded-full border px-2 py-0.5"
      style={{ borderColor: `${color}50`, backgroundColor: `${color}12` }}
    >
      <Text className="text-[10px] font-bold" style={{ color }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Param({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <View className="flex-row items-baseline gap-1">
      <Text className="text-[10px] font-semibold text-dim">{label}</Text>
      <Mono className="text-[12px] font-semibold text-soft">{value}</Mono>
    </View>
  );
}

// ———————————————————— 编辑表单（两级分类 + 无加减号直填理化参数） ————————————————————

function cloneIngredientDraft(source: Ingredient): Ingredient {
  const tax = resolveIngredientTaxonomy(source);
  return {
    ...source,
    category: tax.category,
    subCategory: tax.subCategory,
    aromaTags: [...source.aromaTags],
    ...(source.allergens ? { allergens: [...source.allergens] } : {}),
  };
}

function isIngredientDirty(draft: Ingredient, base: Ingredient): boolean {
  if (draft.name.trim() !== base.name.trim()) return true;
  if ((draft.nameEn ?? '').trim() !== (base.nameEn ?? '').trim()) return true;
  if (draft.category !== base.category) return true;
  if (draft.subCategory !== base.subCategory) return true;
  if (draft.abv !== base.abv) return true;
  if (draft.brix !== base.brix) return true;
  if (draft.ta !== base.ta) return true;
  if ((draft.ph ?? null) !== (base.ph ?? null)) return true;
  if (draft.density !== base.density) return true;
  if ((draft.bitterness ?? null) !== (base.bitterness ?? null)) return true;
  if ((draft.packSizeMl ?? null) !== (base.packSizeMl ?? null)) return true;
  if ((draft.shelfLifeDays ?? null) !== (base.shelfLifeDays ?? null)) return true;
  if ((draft.storageCondition ?? '').trim() !== (base.storageCondition ?? '').trim()) return true;
  if ((draft.vendor ?? '').trim() !== (base.vendor ?? '').trim()) return true;
  if ((draft.origin ?? '').trim() !== (base.origin ?? '').trim()) return true;
  if ((draft.notes ?? '').trim() !== (base.notes ?? '').trim()) return true;
  if (Boolean(draft.isHomemade) !== Boolean(base.isHomemade)) return true;
  if (Boolean(draft.isUnclarifiedDairy) !== Boolean(base.isUnclarifiedDairy)) return true;
  if ((draft.recipeId ?? null) !== (base.recipeId ?? null)) return true;
  if (draft.aromaTags.length !== base.aromaTags.length) return true;
  for (let i = 0; i < draft.aromaTags.length; i += 1) {
    if (draft.aromaTags[i] !== base.aromaTags[i]) return true;
  }
  return false;
}

function IngredientForm({
  ingredient,
  shelfAfterSave = false,
  onSaved,
  onCancel,
  onDeleted,
  onOpenRecipe,
  onRegisterBack,
}: {
  ingredient: Ingredient;
  shelfAfterSave?: boolean;
  onSaved: (savedId: string) => void;
  onCancel: () => void;
  onDeleted: () => void;
  onOpenRecipe?: (ingredientId?: string) => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isNarrow = width < 390;

  const [draft, setDraft] = useState<Ingredient>(() => cloneIngredientDraft(ingredient));
  const [baseline, setBaseline] = useState<Ingredient>(() => cloneIngredientDraft(ingredient));
  const [tagCreating, setTagCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const registry = useLiquidStore(selectTagRegistry);
  const customTags = useLiquidStore((s) => s.aromaTags);
  const upsertIngredient = useLiquidStore((s) => s.upsertIngredient);
  const activateMany = useLiquidStore((s) => s.activateMany);
  const deleteIngredient = useLiquidStore((s) => s.deleteIngredient);
  const addAromaTag = useLiquidStore((s) => s.addAromaTag);
  const deleteAromaTag = useLiquidStore((s) => s.deleteAromaTag);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const recipes = useLiquidStore((s) => s.recipes);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);
  const saveRecipe = useLiquidStore((s) => s.saveRecipe);

  const canonicalCategory: IngredientCategory = isIngredientCategory(draft.category)
    ? draft.category
    : resolveIngredientTaxonomy(draft).category;
  const subCategories = SUBCATEGORIES_BY_CATEGORY[canonicalCategory];
  const linkedRecipe = draft.recipeId ? recipes.find((r) => r.id === draft.recipeId) : undefined;
  const isExisting = ingredients.some((i) => i.id === draft.id);
  const isDirty = useMemo(() => isIngredientDirty(draft, baseline), [draft, baseline]);

  const patch = useCallback((fields: Partial<Ingredient>): void => {
    setDraft((d) => ({ ...d, ...fields }) as Ingredient);
  }, []);

  const handleSelectPrimaryCategory = useCallback((nextCat: IngredientCategory): void => {
    setDraft((prev) => {
      const nextSub = isSubCategoryOf(prev.subCategory, nextCat)
        ? prev.subCategory
        : getDefaultSubCategory(nextCat);
      return {
        ...prev,
        category: nextCat,
        subCategory: nextSub,
        ...(nextCat === 'homemade_prep' ? { isHomemade: true } : {}),
      };
    });
  }, []);

  const buildSanitizedToSave = useCallback((): Ingredient => {
    const trimmedName = draft.name.trim();
    const trimmedNameEn = draft.nameEn?.trim();
    const trimmedVendor = draft.vendor?.trim();
    const trimmedOrigin = draft.origin?.trim();
    const trimmedStorage = draft.storageCondition?.trim();
    const trimmedNotes = draft.notes?.trim();

    const {
      nameEn: _ne,
      vendor: _v,
      origin: _o,
      storageCondition: _sc,
      notes: _n,
      ph: _ph,
      bitterness: _b,
      packSizeMl: _p,
      shelfLifeDays: _sl,
      ...rest
    } = draft;

    const tax = resolveIngredientTaxonomy({
      ...draft,
      name: trimmedName,
      category: canonicalCategory,
      subCategory: draft.subCategory,
    });

    return {
      ...rest,
      name: trimmedName,
      category: tax.category,
      subCategory: tax.subCategory,
      ...(trimmedNameEn ? { nameEn: trimmedNameEn } : {}),
      ...(trimmedVendor ? { vendor: trimmedVendor } : {}),
      ...(trimmedOrigin ? { origin: trimmedOrigin } : {}),
      ...(trimmedStorage ? { storageCondition: trimmedStorage } : {}),
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      ...(draft.ph !== undefined && Number.isFinite(draft.ph) ? { ph: draft.ph } : {}),
      ...(draft.bitterness !== undefined && draft.bitterness > 0
        ? { bitterness: draft.bitterness }
        : {}),
      ...(draft.packSizeMl !== undefined && draft.packSizeMl > 0
        ? { packSizeMl: draft.packSizeMl }
        : {}),
      ...(draft.shelfLifeDays !== undefined && draft.shelfLifeDays > 0
        ? { shelfLifeDays: draft.shelfLifeDays }
        : {}),
    };
  }, [draft, canonicalCategory]);

  const createSop = async (): Promise<void> => {
    if (saving) return;
    const name = draft.name.trim();
    if (name.length === 0) {
      setError('先填写原料名称，再新建 SOP');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const recipe: Recipe = {
        id: newId('recipe'),
        name: `SOP：${name}`,
        technique: 'built',
        customDilution: 0,
        isHomemadeComponent: true,
        lines: [],
        prepComponents: [],
        steps: [],
        servings: 1,
      };
      await saveRecipe(recipe);
      const updated: Ingredient = {
        ...buildSanitizedToSave(),
        isHomemade: true,
        recipeId: recipe.id,
      };
      await upsertIngredient(updated);
      setDraft(updated);
      setBaseline(cloneIngredientDraft(updated));
      selectRecipe(recipe.id);
      onOpenRecipe?.(updated.id);
    } finally {
      setSaving(false);
    }
  };

  const openExistingSop = async (recipeId: string): Promise<void> => {
    if (saving) return;
    const name = draft.name.trim();
    if (name.length === 0) {
      setError('先填写原料名称，再编辑 SOP');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (isDirty || !isExisting) {
        const updated = buildSanitizedToSave();
        await upsertIngredient(updated);
        setDraft(updated);
        setBaseline(cloneIngredientDraft(updated));
      }
      selectRecipe(recipeId);
      onOpenRecipe?.(draft.id);
    } finally {
      setSaving(false);
    }
  };

  const save = useCallback(async (): Promise<void> => {
    if (saving) return;
    if (draft.name.trim().length === 0) {
      setError('请填写原料名称');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const cleaned = buildSanitizedToSave();
      await upsertIngredient(cleaned);
      if (shelfAfterSave) {
        await activateMany([cleaned.id]);
      }
      onSaved(cleaned.id);
    } finally {
      setSaving(false);
    }
  }, [saving, draft.name, buildSanitizedToSave, upsertIngredient, shelfAfterSave, activateMany, onSaved]);

  const confirmRemove = useCallback((): void => {
    if (saving) return;
    Alert.alert('确认删除原料？', `确定要永久删除「${draft.name || '未命名原料'}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setSaving(true);
            try {
              await deleteIngredient(draft.id);
              onDeleted();
            } finally {
              setSaving(false);
            }
          })();
        },
      },
    ]);
  }, [saving, draft.name, draft.id, deleteIngredient, onDeleted]);

  const requestClose = useCallback((): void => {
    if (saving) return;
    if (!isDirty) {
      onCancel();
      return;
    }
    Alert.alert('未保存的修改', '当前原料有尚未保存的修改，离开前是否保存？', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃修改', style: 'destructive', onPress: onCancel },
      { text: '保存并返回', onPress: () => void save() },
    ]);
  }, [saving, isDirty, onCancel, save]);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (saving) return true;
      if (tagCreating) {
        setTagCreating(false);
        return true;
      }
      requestClose();
      return true;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, saving, tagCreating, requestClose]);

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 56, gap: 14 }}
      keyboardShouldPersistTaps="handled"
    >
      {/* 顶部动作条 */}
      <View className="flex-row items-center justify-between gap-3">
        <PressableRow
          onPress={requestClose}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="取消并返回"
          className={cx(
            'h-12 flex-row items-center gap-1.5 rounded-xl border border-line bg-surface px-4',
            saving && 'opacity-50',
          )}
        >
          <Text className="text-[15px] text-muted">‹</Text>
          <Text className="text-[13px] font-semibold text-muted">取消</Text>
        </PressableRow>

        <PressableRow
          onPress={() => void save()}
          disabled={saving}
          testID="save-ingredient-top"
          accessibilityRole="button"
          className={cx(
            'h-12 min-w-[128px] flex-row items-center justify-center rounded-xl bg-accent px-5',
            saving && 'opacity-60',
          )}
        >
          <Text className="text-[14px] font-bold text-on-accent">
            {saving ? '保存中…' : '保存原料'}
          </Text>
        </PressableRow>
      </View>

      <View className="gap-1">
        <Eyebrow>{isExisting ? 'Edit Ingredient' : 'New Ingredient'}</Eyebrow>
        <Text className="text-[24px] font-bold tracking-tight text-ink">
          {isExisting ? '编辑原料' : '新建原料'}
        </Text>
        <Text className="text-[11px] text-accent">
          {formatIngredientCategoryPath(draft, ' › ')}
        </Text>
      </View>

      {/* 1. 基本信息与两级专业分类 */}
      <GlassCard className="gap-4">
        <Eyebrow>基本信息与两级分类</Eyebrow>
        <GlassField
          label="中文名 *"
          value={draft.name}
          onChangeText={(t) => patch({ name: t })}
          placeholder="例如：自制柚子苦精"
        />
        <GlassField
          label="英文名"
          value={draft.nameEn ?? ''}
          onChangeText={(t) => patch({ nameEn: t })}
          placeholder="例如：House Yuzu Bitters"
        />

        {/* 一级大类选择 */}
        <View className="gap-2">
          <Text className="text-[11px] font-semibold tracking-[0.6px] text-soft">
            一级专业大类 *
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {INGREDIENT_CATEGORIES.map((cat) => (
              <Pill
                key={cat}
                label={CATEGORY_SHORT_LABELS_ZH[cat]}
                active={canonicalCategory === cat}
                onPress={() => handleSelectPrimaryCategory(cat)}
              />
            ))}
          </View>
        </View>

        {/* 二级专业子类选择（动态跟随一级大类） */}
        <View className="gap-2 border-t border-line pt-3">
          <Text className="text-[11px] font-semibold tracking-[0.6px] text-soft">
            二级专业子类 *（{CATEGORY_LABELS_ZH[canonicalCategory]}）
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {subCategories.map((sub) => (
              <Pill
                key={sub}
                label={SUBCATEGORY_LABELS_ZH[sub]}
                active={draft.subCategory === sub}
                onPress={() => patch({ subCategory: sub })}
              />
            ))}
          </View>
        </View>
      </GlassCard>

      {/* 2. 物理化学参数（彻底无加减号，直填 + 物理隔离单位槽位，360px 零遮挡） */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>物理化学参数 · 直填模式</Eyebrow>
          <Text className="text-[11px] leading-4 text-muted">
            直接键入实测或瓶标数值，失焦自动校验区间；无步进按钮与单位遮挡。
          </Text>
        </View>

        {/* 行 1：ABV + Brix（双列，360px 下输入宽幅充裕） */}
        <View className="flex-row gap-3">
          <DecimalInputField
            label="酒精度 ABV"
            value={draft.abv}
            onChange={(v) => patch({ abv: v ?? 0 })}
            min={0}
            max={100}
            maxDecimals={2}
            unit="%"
            placeholder="40.0"
            emptyFallback={0}
            testID="input-abv"
          />
          <DecimalInputField
            label="糖度 Brix"
            value={draft.brix}
            onChange={(v) => patch({ brix: v ?? 0 })}
            min={0}
            max={100}
            maxDecimals={2}
            unit="°Bx"
            placeholder="0.0"
            emptyFallback={0}
            testID="input-brix"
          />
        </View>

        {/* 行 2：TA + pH（双列） */}
        <View className="flex-row gap-3">
          <DecimalInputField
            label="可滴定酸 TA"
            value={draft.ta}
            onChange={(v) => patch({ ta: v ?? 0 })}
            min={0}
            max={100}
            maxDecimals={3}
            unit="%"
            placeholder="0.0"
            emptyFallback={0}
            testID="input-ta"
          />
          <DecimalInputField
            label="酸碱度 pH"
            value={draft.ph}
            onChange={(v) => patch({ ph: v })}
            min={0.1}
            max={13.9}
            maxDecimals={2}
            unit="pH"
            placeholder="3.2"
            optional
            showOptionalBadge
            testID="input-ph"
          />
        </View>

        {/* 行 3：密度/比重（g/ml 单位较宽，360px 窄屏独立占满单行保证 1.045 绝对清晰） + 苦度 */}
        <View className={isNarrow ? 'gap-4' : 'flex-row gap-3'}>
          <DecimalInputField
            label="比重 / 密度"
            value={draft.density}
            onChange={(v) => patch({ density: v ?? 1 })}
            min={0.5}
            max={2.5}
            maxDecimals={4}
            unit="g/ml"
            placeholder="1.000"
            emptyFallback={1}
            hint="水 = 1.000 · 40% 烈酒 ≈ 0.941 · 2:1 糖浆 ≈ 1.330"
            testID="input-density"
          />
          <DecimalInputField
            label="苦度指数"
            value={draft.bitterness}
            onChange={(v) => patch({ bitterness: v })}
            min={0}
            max={100}
            maxDecimals={0}
            unit="分"
            placeholder="0"
            optional
            showOptionalBadge
            hint="0–100，金巴利 / 苦精等填写可修正平衡判定"
            testID="input-bitterness"
          />
        </View>

        {/* 未澄清乳制品絮凝安全标记 */}
        <PressableRow
          onPress={() => patch({ isUnclarifiedDairy: !draft.isUnclarifiedDairy })}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: Boolean(draft.isUnclarifiedDairy) }}
          className="min-h-[48px] flex-row items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5"
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-[12px] font-semibold text-soft">
              未澄清乳制品 / 高蛋白植物奶
            </Text>
            <Text className="text-[10px] text-dim">
              开启后，与高酸果汁同杯混调（未奶洗）时自动触发絮凝预警
            </Text>
          </View>
          <Text
            className={cx(
              'shrink-0 text-[12px] font-bold',
              draft.isUnclarifiedDairy ? 'text-too-sour' : 'text-dim',
            )}
          >
            {draft.isUnclarifiedDairy ? '已开启' : '未开启'}
          </Text>
        </PressableRow>
      </GlassCard>

      {/* 3. 风味标签 */}
      <GlassCard className="gap-4">
        <Eyebrow>风味标签</Eyebrow>
        <Text className="text-[11px] leading-4 text-muted">
          标签是风味图谱连线与搭配推荐的依据。
        </Text>
        <TagPicker
          selected={draft.aromaTags}
          onChange={(next) => patch({ aromaTags: next })}
          registry={registry}
          customTags={customTags}
          creating={tagCreating}
          onCreatingChange={setTagCreating}
          onAddCustomTag={(tag: AromaTagDefinition) => {
            void addAromaTag({
              id: tag.id,
              zh: tag.zh,
              en: tag.en,
              family: tag.family,
              ...(tag.noteZh !== undefined ? { noteZh: tag.noteZh } : {}),
            });
          }}
          onDeleteCustomTag={(id) => {
            void deleteAromaTag(id);
            patch({ aromaTags: draft.aromaTags.filter((t) => t !== id) });
          }}
        />
      </GlassCard>

      {/* 4. 品牌、产地与储存保质期（同样采用无加减号直填组件） */}
      <GlassCard className="gap-4">
        <Eyebrow>品牌、储存与保质期（可选）</Eyebrow>
        <GlassField
          label="品牌 / 供应商"
          value={draft.vendor ?? ''}
          onChangeText={(t) => patch({ vendor: t })}
          placeholder="例如：Monin / Campari Group"
        />
        <GlassField
          label="产地 / 产区"
          value={draft.origin ?? ''}
          onChangeText={(t) => patch({ origin: t })}
          placeholder="例如：France, Angers / Scotland, Islay"
        />
        <View className="flex-row gap-3">
          <DecimalInputField
            label="包装规格"
            value={draft.packSizeMl}
            onChange={(v) => patch({ packSizeMl: v })}
            min={1}
            max={50000}
            maxDecimals={0}
            unit="ml"
            placeholder="700"
            optional
            showOptionalBadge
            testID="input-pack-size"
          />
          <DecimalInputField
            label="保质期"
            value={draft.shelfLifeDays}
            onChange={(v) => patch({ shelfLifeDays: v })}
            min={1}
            max={3650}
            maxDecimals={0}
            unit="天"
            placeholder="14"
            optional
            showOptionalBadge
            testID="input-shelf-life"
          />
        </View>
        <GlassField
          label="储存条件"
          value={draft.storageCondition ?? ''}
          onChangeText={(t) => patch({ storageCondition: t })}
          placeholder="例如：2–4℃ 密封冷藏 / 常温避光"
        />
        <GlassField
          label="备注"
          value={draft.notes ?? ''}
          onChangeText={(t) => patch({ notes: t })}
          placeholder="例如：开瓶后冷藏，2 周内用完"
        />
      </GlassCard>

      {/* 5. 自制备料与 Prep SOP 联动 */}
      <GlassCard className="gap-4">
        <Eyebrow>自制备料 · Prep SOP 联动</Eyebrow>
        <Text className="text-[11px] leading-4 text-muted">
          糖浆、苦精原液、自浸酒与澄清液等自制原料，可绑定一份独立 Prep SOP 管投料与工序。
        </Text>

        <View className="flex-row gap-2">
          <Pill
            label="外购成品"
            active={!draft.isHomemade}
            onPress={() => patch({ isHomemade: false })}
            className="flex-1"
          />
          <Pill
            label="自制备料"
            active={draft.isHomemade}
            onPress={() => patch({ isHomemade: true })}
            className="flex-1"
          />
        </View>

        {draft.isHomemade ? (
          linkedRecipe ? (
            <View className="gap-3 rounded-xl border border-spirit-forward/35 bg-spirit-forward/[0.07] p-3">
              <View className="gap-0.5">
                <Text className="text-[10px] uppercase tracking-[1.4px] text-dim">
                  已关联 Prep SOP
                </Text>
                <Text className="text-[13px] font-semibold text-ink">
                  {linkedRecipe.name}
                </Text>
              </View>
              <PressableRow
                onPress={() => void openExistingSop(linkedRecipe.id)}
                disabled={saving}
                accessibilityRole="button"
                className={cx(
                  'h-12 items-center justify-center rounded-xl border border-spirit-forward/50 bg-spirit-forward/15',
                  saving && 'opacity-50',
                )}
              >
                <Text className="text-[13px] font-bold text-spirit-forward">编辑 SOP ›</Text>
              </PressableRow>
            </View>
          ) : (
            <PressableRow
              onPress={() => void createSop()}
              disabled={saving}
              accessibilityRole="button"
              className={cx(
                'h-12 items-center justify-center rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]',
                saving && 'opacity-50',
              )}
            >
              <Text className="text-[13px] font-bold text-spirit-forward">＋ 新建制作 SOP</Text>
            </PressableRow>
          )
        ) : null}
      </GlassCard>

      {error ? (
        <View className="rounded-xl border border-too-sour/40 bg-too-sour/10 px-3 py-2.5">
          <Text className="text-[12px] leading-5 text-too-sour">{error}</Text>
        </View>
      ) : null}

      {/* 底部动作区 */}
      <View className="gap-3">
        <PressableRow
          onPress={() => void save()}
          disabled={saving}
          testID="save-ingredient"
          accessibilityRole="button"
          className={cx(
            'h-[52px] items-center justify-center rounded-2xl bg-accent',
            saving && 'opacity-60',
          )}
        >
          <Text className="text-[15px] font-bold text-on-accent">
            {saving ? '保存中…' : '保存原料'}
          </Text>
        </PressableRow>

        <PressableRow
          onPress={requestClose}
          disabled={saving}
          accessibilityRole="button"
          className={cx(
            'h-12 items-center justify-center rounded-2xl border border-line bg-surface',
            saving && 'opacity-50',
          )}
        >
          <Text className="text-[13px] font-semibold text-muted">取消</Text>
        </PressableRow>

        {isExisting ? (
          <PressableRow
            onPress={confirmRemove}
            disabled={saving}
            accessibilityRole="button"
            className={cx(
              'h-12 items-center justify-center rounded-2xl border border-too-sour/35 bg-too-sour/[0.07]',
              saving && 'opacity-50',
            )}
          >
            <Text className="text-[12px] font-semibold text-too-sour/90">删除这条原料</Text>
          </PressableRow>
        ) : null}
      </View>
    </ScrollView>
  );
}

function blankIngredient(
  category: IngredientCategory = 'spirit',
  subCategory?: IngredientSubCategory,
): Ingredient {
  const resolvedSub =
    subCategory && isSubCategoryOf(subCategory, category)
      ? subCategory
      : getDefaultSubCategory(category);
  return {
    id: newId('ing'),
    name: '',
    nameEn: '',
    category,
    subCategory: resolvedSub,
    abv: 0,
    brix: 0,
    ta: 0,
    density: 1.0,
    aromaTags: [],
    isHomemade: category === 'homemade_prep',
    isCustom: true,
  };
}

function GlassField({
  label,
  value,
  onChangeText,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
}): React.JSX.Element {
  const c = useThemeColors();
  const [focused, setFocused] = useState(false);
  return (
    <View className="gap-1.5">
      <Text className="text-[11px] font-semibold tracking-[0.6px] text-soft">{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        selectionColor={c.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cx(
          'h-12 rounded-xl border bg-bg px-3.5 text-[15px] text-ink',
          focused ? 'border-accent' : 'border-line',
        )}
      />
    </View>
  );
}

// ———————————————————— 原料库接口与导出面板 ————————————————————

const LibraryInterfacePanel = React.memo(function LibraryInterfacePanel({
  ingredients,
}: {
  ingredients: readonly Ingredient[];
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [exportedKind, setExportedKind] = useState<'json' | 'csv' | null>(null);

  const json = useMemo(() => {
    if (!expanded) return null;
    return JSON.stringify(ingredients, null, 2);
  }, [expanded, ingredients]);

  const sizeKb = json !== null ? (json.length / 1024).toFixed(1) : null;

  const printJson = useCallback((): void => {
    const payload = json ?? JSON.stringify(ingredients, null, 2);
    setExportedKind('json');
    // eslint-disable-next-line no-console
    console.log(payload);
  }, [json, ingredients]);

  const printCsv = useCallback((): void => {
    const csv = formatIngredientsCsv(ingredients);
    setExportedKind('csv');
    // eslint-disable-next-line no-console
    console.log(csv);
  }, [ingredients]);

  return (
    <GlassCard className="gap-3.5">
      <View className="flex-row items-center justify-between gap-3">
        <Eyebrow>原料库数据契约 v3</Eyebrow>
        <View className="rounded-full border border-balanced/45 bg-balanced/[0.1] px-2.5 py-1">
          <Mono className="text-[10px] text-balanced">
            {sizeKb !== null ? `${ingredients.length} 条 · ${sizeKb} KB` : `${ingredients.length} 条`}
          </Mono>
        </View>
      </View>
      <Text className="text-[11px] leading-4 text-muted">
        已升级至两级专业分类（category + subCategory），JSON / CSV 导出与旧版 v1/v2 备份完全兼容。
      </Text>

      <View className="flex-row gap-2">
        <PressableRow
          onPress={() => setExpanded((v) => !v)}
          className="h-11 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2"
        >
          <Text className="text-[11px] font-semibold text-soft">
            {expanded ? '收起 JSON' : '查看 JSON'}
          </Text>
        </PressableRow>
        <PressableRow
          onPress={printJson}
          className="h-11 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2"
        >
          <Text className="text-[11px] font-semibold text-muted">
            {exportedKind === 'json' ? '已打印 JSON' : '导出 JSON'}
          </Text>
        </PressableRow>
        <PressableRow
          onPress={printCsv}
          className="h-11 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2"
        >
          <Text className="text-[11px] font-semibold text-muted">
            {exportedKind === 'csv' ? '已打印 CSV' : '导出 CSV'}
          </Text>
        </PressableRow>
      </View>

      {expanded && json !== null ? (
        <ScrollView
          className="max-h-[260px] rounded-xl border border-line bg-bg p-3"
          nestedScrollEnabled
        >
          <Text className="font-mono text-[10px] leading-4 text-muted">{json}</Text>
        </ScrollView>
      ) : null}
    </GlassCard>
  );
});
