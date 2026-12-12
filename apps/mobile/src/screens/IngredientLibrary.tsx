/**
 * 原料库 —— 模块 A 的可见界面（LiquidEngine 深色液态风）。
 *
 * 三件事：
 *   1. 浏览 / 搜索全部原料，按类别分组
 *   2. 新建与编辑原料（含中英双语名、物理化学参数、风味标签）
 *   3. 「原料库接口」面板 —— 导入导出与仓储 API 说明
 *
 * 视觉与 RecipeEditor / BatchGenerator 同一套语言：
 *   底 #0B0F17、玻璃卡 #121824/80 + white/10 发丝边、主色电光青 #00F2FE。
 *
 * 本次重点（主人提的）：
 *   - 编辑 / 保存 / 取消 这几个动作键要「一眼看见、一指点中」：
 *     编辑改成整行可点的青色描边按钮（不再是小字 ghost），
 *     保存键用实心青 + 辉光并常驻在表单顶部与底部，
 *     取消退成弱化的描边，避免和保存抢注意力。
 */

import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  AromaFamily,
  AromaTagDefinition,
  ComponentCategory,
  Ingredient,
  Recipe,
} from '@liquid/types';
import {
  AROMA_FAMILY_LABELS,
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  COMPONENT_CATEGORIES,
} from '@liquid/types';
import {
  buildIngredientListRowsFromGroups,
  filterGroupedIngredients,
  getCachedIngredientIndex,
  searchIngredients,
  type IngredientListRow,
} from '@liquid/core';
import {
  newId,
  selectGroupedIngredients,
  selectIngredientIndex,
  selectShelfIdSet,
  selectTagRegistry,
  useLiquidStore,
} from '@liquid/state';
import { TagPicker } from '../ui/TagPicker';
import { BackBar } from '../ui/BackBar';
import { BottleScanModal } from '../ui/BottleScanModal';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  NumericField,
  Pill,
  PressableRow,
  ScreenEmpty,
  SearchInput,
  useGlow,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';

type Mode = 'browse' | 'edit';
type ShelfFilter = 'all' | 'shelf';

const SHELF_FILTERS: readonly { value: ShelfFilter; label: string }[] = [
  { value: 'all', label: '全局库' },
  { value: 'shelf', label: '我的酒架' },
];

/**
 * 首屏与后续分页批量大小。
 *
 * 首屏只切 20 条（配合 FlatList initialNumToRender=6 仅先挂一屏半卡片），
 * 把冷/热进入原料库的首帧耗时压进 100ms 内；滚到底再按 30 条增量追加。
 */
const INITIAL_BATCH = 20;
const LOAD_BATCH = 30;

const LIST_CONTENT_STYLE = {
  paddingHorizontal: 20,
  paddingTop: 20,
  paddingBottom: 56,
} as const;

const HORIZONTAL_CHIPS_STYLE = { gap: 6 } as const;

const rowKeyExtractor = (r: IngredientListRow): string => r.key;

const LIST_EMPTY = (
  <ScreenEmpty title="没有匹配的原料" hint="换个关键词，或切到全局库看看" icon="⌕" />
);

const DEFAULT_TAG_CONTAINER_STYLE = {
  borderColor: 'rgba(255,255,255,0.08)',
  backgroundColor: 'rgba(255,255,255,0.03)',
} as const;
const DEFAULT_TAG_TEXT_STYLE = { color: '#7A8CA6' } as const;

/** 预构建 10 个风味家族的徽章样式对象，避免渲染每张卡片的每个标签时重复 new style 对象 */
const AROMA_FAMILY_STYLES: Readonly<
  Record<AromaFamily, { readonly container: { borderColor: string; backgroundColor: string }; readonly text: { color: string } }>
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
  Record<AromaFamily, { readonly container: { borderColor: string; backgroundColor: string }; readonly text: { color: string } }>
>;

/**
 * FlatList 的行。
 *
 * 分类标题也被摊成一行，这样整页只有一个 FlatList 在虚拟化 ——
 * 用 ScrollView 包住分组再 map，上千条会一次性挂载全部子节点，必卡。
 *
 * 分组 / 折叠 / 加载预算的算法在 `@liquid/core` 的 `buildIngredientListRows`，
 * 那里有测试兜着；组件只负责把结果画出来。
 */
export function IngredientLibrary({
  onOpenRecipe,
  initialEditId,
  onConsumeInitialEditId,
  onRegisterBack,
  backLabel,
  onBack,
}: {
  /** 从原料跳到它的制作 SOP。由 App 切换底部导航实现，传回当前原料 id 以便返回时恢复编辑态 */
  onOpenRecipe?: (ingredientId?: string) => void;
  /** 从 SOP 编辑页返回时，要恢复到编辑态的原料 id */
  initialEditId?: string | null;
  onConsumeInitialEditId?: () => void;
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
  const shelfSet = useLiquidStore(selectShelfIdSet);
  const tagRegistry = useLiquidStore(selectTagRegistry);
  const toggleShelf = useLiquidStore((s) => s.toggleShelf);
  const activateMany = useLiquidStore((s) => s.activateMany);
  const clearShelf = useLiquidStore((s) => s.clearShelf);

  const [editing, setEditing] = useState<Ingredient | null>(() => {
    if (!initialEditId) return null;
    const found = ingredientById.get(initialEditId);
    return found ? { ...found, aromaTags: [...found.aromaTags] } : null;
  });
  const [mode, setMode] = useState<Mode>(() =>
    initialEditId && ingredientById.has(initialEditId) ? 'edit' : 'browse',
  );
  const [scanOpen, setScanOpen] = useState(false);
  const [shelfAfterSave, setShelfAfterSave] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [shelfFilter, setShelfFilter] = useState<ShelfFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<ComponentCategory | 'all'>('all');
  /** 收起的分类 —— 折叠状态只在本次会话里有效，不落盘 */
  const [collapsed, setCollapsed] = useState<ReadonlySet<ComponentCategory>>(() => new Set());
  /** 分页虚拟渲染：已经放出多少条。切搜索/筛条件时回到首批 */
  const [loaded, setLoaded] = useState(INITIAL_BATCH);

  useEffect(() => {
    if (!initialEditId) return;
    const found = ingredientById.get(initialEditId);
    if (found) {
      setEditing({ ...found, aromaTags: [...found.aromaTags] });
      setShelfAfterSave(false);
      setMode('edit');
    }
    onConsumeInitialEditId?.();
  }, [initialEditId, ingredientById, onConsumeInitialEditId]);

  useEffect(() => {
    if (!onRegisterBack || mode === 'edit') return;
    onRegisterBack(() => {
      if (scanOpen) {
        setScanOpen(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, mode, scanOpen]);

  /**
   * 直接基于 WeakMap 缓存的已排序分桶做筛选：
   *   - 默认首屏（无搜索/无筛选）：O(1) 直接复用 `groupedIngredients`，零扫描、零排序、零建索引
   *   - 仅按分类筛选：O(1) 取单桶，零排序
   *   - 输入搜索词时：按需读取 WeakMap 缓存的 Fuse 索引（切页重进零重建）
   */
  const { matchedGrouped, matchedCount } = useMemo(() => {
    if (mode === 'edit') {
      return { matchedGrouped: groupedIngredients, matchedCount: ingredients.length };
    }
    const q = deferredQuery.trim();
    if (q === '' && shelfFilter === 'all' && categoryFilter === 'all') {
      return { matchedGrouped: groupedIngredients, matchedCount: ingredients.length };
    }

    let hitIds: Set<string> | null = null;
    if (q !== '') {
      const searchIndex = getCachedIngredientIndex(ingredients, customTags);
      hitIds = new Set(searchIngredients(searchIndex, q, { limit: ingredients.length }));
    }

    const needShelf = shelfFilter === 'shelf';
    const predicate =
      hitIds !== null || needShelf
        ? (ing: Ingredient): boolean => {
            if (hitIds !== null && !hitIds.has(ing.id)) return false;
            if (needShelf && !shelfSet.has(ing.id)) return false;
            return true;
          }
        : undefined;

    const { grouped, total } = filterGroupedIngredients(groupedIngredients, {
      category: categoryFilter,
      ...(predicate ? { predicate } : {}),
    });
    return { matchedGrouped: grouped, matchedCount: total };
  }, [
    mode,
    groupedIngredients,
    ingredients,
    customTags,
    deferredQuery,
    shelfFilter,
    shelfSet,
    categoryFilter,
  ]);

  /** 折叠 / 分页切片：直接从已分组映射切片，复杂度仅与 `loaded` 成正比 */
  const { rows, expandedTotal, hiddenCount } = useMemo(() => {
    if (mode === 'edit') {
      return { rows: [] as IngredientListRow[], expandedTotal: 0, hiddenCount: 0 };
    }
    return buildIngredientListRowsFromGroups(matchedGrouped, { collapsed, loaded });
  }, [mode, matchedGrouped, collapsed, loaded]);

  const toggleCategory = useCallback((cat: ComponentCategory): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  const collapseAll = useCallback((): void => {
    setCollapsed(new Set(COMPONENT_CATEGORIES));
  }, []);

  const expandAll = useCallback((): void => {
    setCollapsed(new Set());
  }, []);

  const loadMore = useCallback((): void => {
    setLoaded((n) => n + LOAD_BATCH);
  }, []);

  /** 换搜索词或切库时回到首批 —— 否则上一次滚出来的几百条会整批重新挂载 */
  const changeQuery = useCallback((text: string): void => {
    setQuery(text);
    setLoaded(INITIAL_BATCH);
  }, []);

  const changeShelfFilter = useCallback((next: ShelfFilter): void => {
    setShelfFilter(next);
    setLoaded(INITIAL_BATCH);
  }, []);

  const changeCategoryFilter = useCallback((next: ComponentCategory | 'all'): void => {
    setCategoryFilter(next);
    setLoaded(INITIAL_BATCH);
  }, []);

  const startNew = useCallback((): void => {
    setShelfAfterSave(false);
    setEditing(blankIngredient());
    setMode('edit');
  }, []);

  const openScan = useCallback((): void => {
    setScanOpen(true);
  }, []);

  const closeScan = useCallback((): void => {
    setScanOpen(false);
  }, []);

  const openScanDraftInForm = useCallback((draftFromScan: Ingredient, autoShelf: boolean): void => {
    setScanOpen(false);
    setShelfAfterSave(autoShelf);
    setEditing({ ...draftFromScan, aromaTags: [...draftFromScan.aromaTags] });
    setMode('edit');
  }, []);

  const openEditor = useCallback((ing: Ingredient): void => {
    setShelfAfterSave(false);
    setEditing({ ...ing, aromaTags: [...ing.aromaTags] });
    setMode('edit');
  }, []);

  const onToggleShelf = useCallback(
    (id: string): void => {
      void toggleShelf(id);
    },
    [toggleShelf],
  );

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
          onEdit={openEditor}
          onToggleShelf={onToggleShelf}
        />
      );
    },
    [openEditor, onToggleShelf, shelfSet, tagRegistry, toggleCategory],
  );

  const listHeader = useMemo(
    () => (
      <View className="gap-3 pb-2">
        {backLabel !== undefined && onBack !== undefined ? (
          <BackBar label={backLabel} onBack={onBack} />
        ) : null}

        <View className="gap-1.5">
          <Eyebrow>Ingredient Library</Eyebrow>
          <Text className="text-[28px] font-bold tracking-tight text-ink">原料库</Text>
          <Text className="text-[11px] text-muted">
            全局 {ingredients.length} 种 · 酒架 {shelfIds.length} 种 · 点条目编辑
          </Text>
        </View>

        <SearchInput
          value={query}
          onChangeText={changeQuery}
          placeholder="搜名称 / 英文名 / 品牌 / 风味标签，如「橙皮」"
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

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={HORIZONTAL_CHIPS_STYLE}
        >
          <PressableRow
            onPress={() => changeCategoryFilter('all')}
            className={cx(
              'min-h-[40px] shrink-0 items-center justify-center rounded-xl border px-3',
              categoryFilter === 'all'
                ? 'border-accent/65 bg-accent/12'
                : 'border-line bg-surface',
            )}
          >
            <Text
              numberOfLines={1}
              className={cx(
                'text-[11px] font-semibold',
                categoryFilter === 'all' ? 'text-accent' : 'text-muted',
              )}
            >
              全部分类
            </Text>
          </PressableRow>
          {COMPONENT_CATEGORIES.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <PressableRow
                key={cat}
                onPress={() => changeCategoryFilter(active ? 'all' : cat)}
                className={cx(
                  'min-h-[40px] shrink-0 items-center justify-center rounded-xl border px-3',
                  active
                    ? 'border-accent/65 bg-accent/12'
                    : 'border-line bg-surface',
                )}
              >
                <Text
                  numberOfLines={1}
                  className={cx(
                    'text-[11px] font-semibold',
                    active ? 'text-accent' : 'text-muted',
                  )}
                >
                  {CATEGORY_LABELS_ZH[cat]}
                </Text>
              </PressableRow>
            );
          })}
        </ScrollView>

        {/* 主动作：新建原料 + 拍照识酒入库 */}
        <View className="flex-row gap-2">
          <PressableRow
            onPress={startNew}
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
                : `上架 (${matchedCount})`}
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

        <Text className="text-[10px] text-dim">
          {collapsed.size > 0 ? `已收起 ${collapsed.size} 个分类 · ` : ''}
          已显示 {Math.min(loaded, expandedTotal)} / {matchedCount} 条
          {deferredQuery.trim() !== '' ? `（搜索「${deferredQuery.trim()}」）` : ''}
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

  if (mode === 'edit' && editing) {
    return (
      <IngredientForm
        ingredient={editing}
        shelfAfterSave={shelfAfterSave}
        {...(onOpenRecipe ? { onOpenRecipe } : {})}
        {...(onRegisterBack ? { onRegisterBack } : {})}
        onDone={() => {
          setMode('browse');
          setEditing(null);
          setShelfAfterSave(false);
        }}
      />
    );
  }

  return (
    <View className="flex-1 bg-bg">
      <FlatList
        className="flex-1 bg-bg"
        contentContainerStyle={LIST_CONTENT_STYLE}
        data={rows}
        extraData={shelfSet}
        keyExtractor={rowKeyExtractor}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        // 分页虚拟渲染参数：首帧只挂 6 行（单卡高度 ~190px，足以覆盖首屏 + 立即缓冲），
        // 避免进页瞬间一次性挂载几十张复杂卡片拖慢 Android 首帧。
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        updateCellsBatchingPeriod={32}
        windowSize={5}
        removeClippedSubviews
        // 无限滚动分页：滚到接近底部自动追加下一批；到底了摘掉回调免得空转
        onEndReached={hiddenCount > 0 ? loadMore : undefined}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={LIST_EMPTY}
        ListFooterComponent={listFooter}
      />

      {/* 懒挂载扫码弹窗：未点击「拍照识酒」前不挂 Modal 与其 store 订阅 */}
      {scanOpen ? (
        <BottleScanModal
          visible
          onClose={closeScan}
          onOpenInForm={openScanDraftInForm}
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
  cat: ComponentCategory;
  total: number;
  shown: number;
  collapsed: boolean;
  onToggle: (cat: ComponentCategory) => void;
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
      className="mt-3 mb-1 min-h-[44px] flex-row items-center gap-2 rounded-xl border border-line bg-surface px-3"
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
  onEdit,
  onToggleShelf,
}: {
  ingredient: Ingredient;
  onShelf: boolean;
  registry: ReadonlyMap<string, AromaTagDefinition>;
  onEdit: (ingredient: Ingredient) => void;
  onToggleShelf: (id: string) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const source = ingredient.provenance?.source;
  const lowConfidence = (ingredient.provenance?.confidence ?? 1) < 0.75;

  const handleEdit = useCallback(() => {
    onEdit(ingredient);
  }, [onEdit, ingredient]);

  const handleToggleShelf = useCallback(() => {
    onToggleShelf(ingredient.id);
  }, [onToggleShelf, ingredient.id]);

  return (
    <View
      className={cx(
        'mb-3 overflow-hidden rounded-2xl border bg-surface',
        onShelf ? 'border-accent/40' : 'border-line',
      )}
    >
      <PressableRow
        onPress={handleEdit}
        accessibilityRole="button"
        accessibilityLabel={`编辑 ${ingredient.name}`}
        className="gap-2 px-4 pt-3.5 pb-3"
      >
        <View className="min-w-0 flex-row flex-wrap items-center gap-1.5">
          <Text className="min-w-0 shrink text-[15px] font-bold text-ink" numberOfLines={1}>
            {ingredient.name}
          </Text>
          {ingredient.isCustom ? <RowTag label="自建" color={c.accent} /> : null}
          {ingredient.isHomemade ? <RowTag label="自制" color={c.spiritForward} /> : null}
          {source && source !== 'user' && source !== 'builtin' ? (
            <RowTag label={source === 'curated' ? '人工整理' : source} color={c.dim} />
          ) : null}
          {lowConfidence ? <RowTag label="数值待核" color={c.tooSweet} /> : null}
        </View>

        {ingredient.nameEn ? (
          <Text className="text-[11px] text-dim" numberOfLines={1}>
            {ingredient.nameEn}
          </Text>
        ) : null}

        <View className="mt-1 flex-row flex-wrap gap-x-4 gap-y-1.5">
          <Param label="ABV" value={`${ingredient.abv}%`} />
          <Param label="Brix" value={`${ingredient.brix}`} />
          <Param label="TA" value={`${ingredient.ta}%`} />
          <Param label="密度" value={`${ingredient.density}`} />
          {ingredient.bitterness !== undefined ? (
            <Param label="苦度" value={`${ingredient.bitterness}`} />
          ) : null}
          {ingredient.origin ? <Param label="产地" value={ingredient.origin} /> : null}
        </View>

        {ingredient.aromaTags.length > 0 ? (
          <View className="mt-1 flex-row flex-wrap gap-1.5">
            {ingredient.aromaTags.slice(0, 6).map((id) => {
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
                    {def ? `${def.zh} ${def.en}` : id}
                  </Text>
                </View>
              );
            })}
            {ingredient.aromaTags.length > 6 ? (
              <Text className="self-center text-[10px] text-dim">
                +{ingredient.aromaTags.length - 6}
              </Text>
            ) : null}
          </View>
        ) : (
          <Text className="mt-1 text-[10px] text-faint">未标注风味标签</Text>
        )}
      </PressableRow>

      {/* 两个动作分开放：编辑（进表单）与上架（进酒架）语义不同，
          合并成一个点击区，吧台忙起来一定点错。 */}
      <View className="flex-row gap-2 px-4 pb-3">
        <PressableRow
          onPress={handleEdit}
          accessibilityRole="button"
          accessibilityLabel={`编辑 ${ingredient.name}`}
          className="h-10 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-accent/45 bg-accent/[0.08]"
        >
          <Text className="text-[12px] text-accent">✎</Text>
          <Text className="text-[12px] font-bold text-accent">编辑</Text>
        </PressableRow>

        <PressableRow
          onPress={handleToggleShelf}
          accessibilityRole="button"
          accessibilityState={{ selected: onShelf }}
          accessibilityLabel={onShelf ? `下架 ${ingredient.name}` : `上架 ${ingredient.name}`}
          className={cx(
            'h-10 flex-1 items-center justify-center rounded-xl border',
            onShelf
              ? 'border-balanced/45 bg-balanced/[0.10]'
              : 'border-veil/10 bg-veil/[0.04]',
          )}
        >
          <Text
            className={cx(
              'text-[12px] font-bold',
              onShelf ? 'text-balanced' : 'text-muted',
            )}
          >
            {onShelf ? '✓ 在架' : '＋ 上架'}
          </Text>
        </PressableRow>
      </View>
    </View>
  );
});

function RowTag({ label, color }: { label: string; color: string }): React.JSX.Element {
  return (
    <View
      className="rounded-full border px-2 py-0.5"
      style={{ borderColor: `${color}55`, backgroundColor: `${color}12` }}
    >
      <Text className="text-[10px] font-bold" style={{ color }}>
        {label}
      </Text>
    </View>
  );
}

function Param({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <View className="gap-px">
      <Text className="text-[10px] font-bold uppercase tracking-[1px] text-dim">
        {label}
      </Text>
      <Mono className="text-[12px] font-semibold text-soft">{value}</Mono>
    </View>
  );
}

// ———————————————————— 编辑表单 ————————————————————

function isIngredientDirty(draft: Ingredient, base: Ingredient): boolean {
  if (draft.name.trim() !== base.name.trim()) return true;
  if ((draft.nameEn ?? '').trim() !== (base.nameEn ?? '').trim()) return true;
  if (draft.category !== base.category) return true;
  if (draft.abv !== base.abv) return true;
  if (draft.brix !== base.brix) return true;
  if (draft.ta !== base.ta) return true;
  if (draft.density !== base.density) return true;
  if ((draft.bitterness ?? 0) !== (base.bitterness ?? 0)) return true;
  if ((draft.packSizeMl ?? 0) !== (base.packSizeMl ?? 0)) return true;
  if ((draft.shelfLifeDays ?? 0) !== (base.shelfLifeDays ?? 0)) return true;
  if ((draft.vendor ?? '').trim() !== (base.vendor ?? '').trim()) return true;
  if ((draft.notes ?? '').trim() !== (base.notes ?? '').trim()) return true;
  if (Boolean(draft.isHomemade) !== Boolean(base.isHomemade)) return true;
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
  onDone,
  onOpenRecipe,
  onRegisterBack,
}: {
  ingredient: Ingredient;
  /** 从拍照识酒带入表单时为 true，保存时自动上架到酒架 */
  shelfAfterSave?: boolean;
  onDone: () => void;
  onOpenRecipe?: (ingredientId?: string) => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const glow = useGlow();
  const [draft, setDraft] = useState<Ingredient>({ ...ingredient, aromaTags: [...ingredient.aromaTags] });
  const [baseline, setBaseline] = useState<Ingredient>({
    ...ingredient,
    aromaTags: [...ingredient.aromaTags],
  });
  const [tagCreating, setTagCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const registry = useLiquidStore(selectTagRegistry);
  const customTags = useLiquidStore((s) => s.aromaTags);
  const upsertIngredient = useLiquidStore((s) => s.upsertIngredient);
  const activateMany = useLiquidStore((s) => s.activateMany);
  const deleteIngredient = useLiquidStore((s) => s.deleteIngredient);
  const duplicateIngredient = useLiquidStore((s) => s.duplicateIngredient);
  const addAromaTag = useLiquidStore((s) => s.addAromaTag);
  const deleteAromaTag = useLiquidStore((s) => s.deleteAromaTag);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const recipes = useLiquidStore((s) => s.recipes);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);
  const saveRecipe = useLiquidStore((s) => s.saveRecipe);

  const linkedRecipe = draft.recipeId ? recipes.find((r) => r.id === draft.recipeId) : undefined;
  const isExisting = ingredients.some((i) => i.id === draft.id);
  const isDirty = useMemo(() => isIngredientDirty(draft, baseline), [draft, baseline]);

  /**
   * 给这条原料建一份制作 SOP，并把关联写回原料本身。
   *
   * 这里会顺手把原料一起存了 —— 否则一跳到编辑器，刚建好的 recipeId 就随未保存的
   * 草稿一起丢了，回来又得重建一份 SOP。
   */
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
      const updated: Ingredient = { ...draft, name, recipeId: recipe.id };
      await upsertIngredient(updated);
      setDraft(updated);
      setBaseline({ ...updated, aromaTags: [...updated.aromaTags] });
      selectRecipe(recipe.id);
      onOpenRecipe?.(updated.id);
    } finally {
      setSaving(false);
    }
  };

  /**
   * 跳去编辑已关联的 SOP 前，先把当前原料上的未保存改动一并落库，
   * 避免切走卸载组件时把用户刚改的参数静默丢掉。
   */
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
        const updated: Ingredient = { ...draft, name };
        await upsertIngredient(updated);
        setDraft(updated);
        setBaseline({ ...updated, aromaTags: [...updated.aromaTags] });
      }
      selectRecipe(recipeId);
      onOpenRecipe?.(draft.id);
    } finally {
      setSaving(false);
    }
  };

  const patch = (fields: Partial<Ingredient>): void => {
    setDraft((d) => ({ ...d, ...fields }) as Ingredient);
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
      await upsertIngredient({ ...draft, name: draft.name.trim() });
      if (shelfAfterSave) {
        await activateMany([draft.id]);
      }
      onDone();
    } finally {
      setSaving(false);
    }
  }, [saving, draft, upsertIngredient, shelfAfterSave, activateMany, onDone]);

  const remove = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      await deleteIngredient(draft.id);
      onDone();
    } finally {
      setSaving(false);
    }
  };

  /**
   * 另存为新原料 —— 用当前草稿做原型，换一个新 id 和名字存成独立条目。
   *
   * 为什么需要它：同一种原料换个供应商、或者「柚子苦精 A 版 / B 版」，
   * 参数大多相同只想改几个数。没有这个功能就得从零再填一遍十几项。
   *
   * 关键：**原原料一个字段都不能动**。所以这里走 duplicateIngredient
   * （数据层保证深拷贝成分与工序），而不是把当前 draft 直接 upsert 回去 ——
   * 那样会把用户对原条目的临时修改也一并写进原件。
   *
   * 复制完成后停在表单里继续编辑副本，名字预填「原名 副本」并全选，直接打字即替换。
   */
  const duplicate = async (): Promise<void> => {
    if (saving) return;
    if (!isExisting) {
      setError('这条原料还没保存，直接改名字再「保存」就是新条目');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const copyName = `${draft.name.trim()} 副本`;
      const newIngredientId = await duplicateIngredient(draft.id, {
        name: copyName,
        copySop: true,
      });
      if (newIngredientId === null) {
        setError('原原料已不存在，无法另存');
        return;
      }
      const created = useLiquidStore.getState().ingredients.find((i) => i.id === newIngredientId);
      if (created) {
        setDraft({ ...created, aromaTags: [...created.aromaTags] });
        setBaseline({ ...created, aromaTags: [...created.aromaTags] });
        setSavedNote(`已另存为「${copyName}」，原原料未改动`);
      }
    } finally {
      setSaving(false);
    }
  };

  const requestClose = useCallback((): void => {
    if (saving) return;
    if (!isDirty) {
      onDone();
      return;
    }
    Alert.alert('未保存的修改', '当前原料有尚未保存的修改，离开前是否保存？', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃修改', style: 'destructive', onPress: onDone },
      { text: '保存并返回', onPress: () => void save() },
    ]);
  }, [saving, isDirty, onDone, save]);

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
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 56, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      {/* 顶部动作条：取消 / 保存常驻在拇指够得着的位置 */}
      <View className="flex-row items-center justify-between gap-3">
        <PressableRow
          onPress={requestClose}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="取消并返回"
          className={cx(
            'h-11 flex-row items-center gap-1.5 rounded-xl border border-veil/10 bg-veil/[0.03] px-4',
            saving && 'opacity-50',
          )}
        >
          <Text className="text-[13px] text-muted">‹</Text>
          <Text className="text-[12px] font-semibold text-muted">返回</Text>
        </PressableRow>

        <View style={glow(c.accent, 16, 0.4)}>
          <PressableRow
            onPress={() => void save()}
            disabled={saving}
            testID="save-ingredient-top"
            accessibilityRole="button"
            className={cx(
              'h-11 min-w-[132px] flex-row items-center justify-center gap-2 rounded-xl bg-accent px-5',
              saving && 'opacity-60',
            )}
          >
            <Text className="text-[13px] font-bold text-on-accent">
              {saving ? '保存中…' : '保存原料'}
            </Text>
          </PressableRow>
        </View>
      </View>

      <View className="gap-1">
        <Eyebrow>{isExisting ? 'Edit Ingredient' : 'New Ingredient'}</Eyebrow>
        <Text className="text-[24px] font-bold tracking-tight text-ink">
          {isExisting ? '编辑原料' : '新建原料'}
        </Text>
        <Mono className="text-[10px] text-faint">{draft.id}</Mono>
      </View>

      <GlassCard className="gap-4">
        <Eyebrow>基本信息</Eyebrow>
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
        <Text className="text-[10px] text-dim">英文名用于双语显示与图谱对接</Text>

        <View className="gap-2">
          <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
            类别 *
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {COMPONENT_CATEGORIES.map((c) => (
              <Pill
                key={c}
                label={CATEGORY_LABELS_ZH[c]}
                active={draft.category === c}
                onPress={() => patch({ category: c })}
              />
            ))}
          </View>
        </View>
      </GlassCard>

      <GlassCard className="gap-4">
        <Eyebrow>物理化学参数</Eyebrow>
        <Text className="text-[10px] leading-4 text-muted">
          这些数值直接进入 ABV / Brix / TA 计算，必须按实际测量或标签填写。
        </Text>

        <View className="flex-row gap-3">
          <NumericField
            label="酒精度 ABV"
            value={draft.abv}
            onChange={(v) => patch({ abv: v })}
            min={0}
            max={100}
            step={0.5}
            unit="%"
          />
          <NumericField
            label="糖度 Brix"
            value={draft.brix}
            onChange={(v) => patch({ brix: v })}
            min={0}
            max={100}
            step={0.5}
            unit="%"
          />
        </View>
        <View className="flex-row gap-3">
          <NumericField
            label="总酸 TA"
            value={draft.ta}
            onChange={(v) => patch({ ta: v })}
            min={0}
            max={100}
            step={0.1}
            unit="%"
          />
          <NumericField
            label="密度"
            value={draft.density}
            onChange={(v) => patch({ density: v })}
            min={0.5}
            max={2}
            step={0.001}
            unit="g/ml"
            hint="水 = 1.000"
          />
        </View>
        <NumericField
          label="苦度（可选）"
          value={draft.bitterness ?? 0}
          onChange={(v) => patch({ bitterness: v })}
          min={0}
          max={100}
          step={5}
          hint="0–100。糖和酸描述不了金巴利这类原料，填了能修正平衡判定的误判。留 0 表示不计。"
        />
      </GlassCard>

      <GlassCard className="gap-4">
        <Eyebrow>风味标签</Eyebrow>
        <Text className="text-[10px] leading-4 text-muted">
          标签是风味图谱连线的依据。选得越准，推荐越靠谱。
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

      <GlassCard className="gap-4">
        <Eyebrow>管理信息（可选）</Eyebrow>
        <GlassField
          label="供应商 / 品牌"
          value={draft.vendor ?? ''}
          onChangeText={(t) => patch({ vendor: t })}
        />
        <View className="flex-row gap-3">
          <NumericField
            label="包装规格"
            value={draft.packSizeMl ?? 0}
            onChange={(v) => patch({ packSizeMl: v })}
            min={0}
            max={20000}
            step={50}
            unit="ml"
          />
          <NumericField
            label="保质期"
            value={draft.shelfLifeDays ?? 0}
            onChange={(v) => patch({ shelfLifeDays: v })}
            min={0}
            max={3650}
            step={30}
            unit="天"
          />
        </View>
        <GlassField
          label="备注"
          value={draft.notes ?? ''}
          onChangeText={(t) => patch({ notes: t })}
          placeholder="例如：开瓶后冷藏，2 周内用完"
        />
      </GlassCard>

      <GlassCard className="gap-4">
        <Eyebrow>自制 / 外购</Eyebrow>
        <Text className="text-[10px] leading-4 text-muted">
          糖浆、苦精原液、自浸酒这类「自己做的」原料，配方单独存成一份 SOP。
          SOP 管的是成分（按克 / 毫升）和工序，跟成品酒那套（技法、融水、平衡）分开。
        </Text>

        <View className="flex-row gap-2">
          <Pill
            label="外购成品"
            active={!draft.isHomemade}
            onPress={() => patch({ isHomemade: false })}
            className="flex-1"
          />
          <Pill
            label="自己做的"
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
                  已关联 SOP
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
                  'h-11 items-center justify-center rounded-xl border border-spirit-forward/50 bg-spirit-forward/15',
                  saving && 'opacity-50',
                )}
              >
                <Text className="text-[12px] font-bold text-spirit-forward">编辑 SOP ›</Text>
              </PressableRow>
            </View>
          ) : (
            <PressableRow
              onPress={() => void createSop()}
              disabled={saving}
              accessibilityRole="button"
              className={cx(
                'h-11 items-center justify-center rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]',
                saving && 'opacity-50',
              )}
            >
              <Text className="text-[12px] font-bold text-spirit-forward">＋ 新建制作 SOP</Text>
            </PressableRow>
          )
        ) : null}
      </GlassCard>

      {error ? (
        <View className="rounded-xl border border-too-sour/40 bg-too-sour/10 px-3 py-2.5">
          <Text className="text-[11px] leading-5 text-too-sour">{error}</Text>
        </View>
      ) : null}

      {savedNote ? (
        <View className="rounded-xl border border-balanced/40 bg-balanced/[0.08] px-3 py-2.5">
          <Text className="text-[11px] leading-5 text-balanced">{savedNote}</Text>
        </View>
      ) : null}

      {/* 底部动作区：保存是唯一实心青，取消弱化成描边，删除单独隔开 */}
      <View className="gap-3">
        <View style={glow(c.accent, 18, 0.35)}>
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
              {saving ? '保存中…' : '保存'}
            </Text>
          </PressableRow>
        </View>

        <PressableRow
          onPress={requestClose}
          disabled={saving}
          accessibilityRole="button"
          className={cx(
            'h-12 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]',
            saving && 'opacity-50',
          )}
        >
          <Text className="text-[13px] font-semibold text-muted">取消</Text>
        </PressableRow>

        {isExisting ? (
          <PressableRow
            onPress={() => void duplicate()}
            disabled={saving}
            testID="duplicate-ingredient"
            accessibilityRole="button"
            accessibilityLabel={`把 ${draft.name} 另存为新原料`}
            className={cx(
              'h-12 items-center justify-center rounded-2xl border border-accent/40 bg-accent/[0.07]',
              saving && 'opacity-50',
            )}
          >
            <Text className="text-[12px] font-bold text-accent">
              另存为新原料（原名不变）
            </Text>
          </PressableRow>
        ) : null}

        {isExisting ? (
          <PressableRow
            onPress={() => void remove()}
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

function blankIngredient(): Ingredient {
  return {
    id: newId('ing'),
    name: '',
    nameEn: '',
    category: 'modifier',
    abv: 0,
    brix: 0,
    ta: 0,
    density: 1.0,
    aromaTags: [],
    isHomemade: false,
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
    <View className="gap-2">
      <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        selectionColor={c.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cx(
          'h-12 rounded-xl border bg-veil/[0.03] px-4 text-[15px] text-ink',
          focused ? 'border-accent' : 'border-veil/10',
        )}
      />
    </View>
  );
}

// ———————————————————— 原料库接口面板 ————————————————————

/**
 * 「原料库接口」—— 把仓储 API 摆到台面上。
 *
 * 为什么要在 UI 里放这个：
 * 吧台换供应商、或者从旧 Excel 迁数据时，需要一条明确的进出门。
 * 把它做进界面，比让人去翻代码可靠。
 */
const LibraryInterfacePanel = React.memo(function LibraryInterfacePanel({
  ingredients,
}: {
  ingredients: readonly Ingredient[];
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  // 懒序列化：首屏挂载绝不执行全量 JSON.stringify（数百 KB 格式化字符串），
  // 只有用户点「查看完整 JSON」或「导出」时才按需生成。
  const json = useMemo(() => {
    if (!expanded && !copied) return null;
    return JSON.stringify(ingredients, null, 2);
  }, [expanded, copied, ingredients]);

  const sizeKb = json !== null ? (json.length / 1024).toFixed(1) : null;

  const copyHint = useCallback((): void => {
    // RN 没有剪贴板权限就不硬要；这里只做提示，导出靠 console
    const payload = json ?? JSON.stringify(ingredients, null, 2);
    setCopied(true);
    // eslint-disable-next-line no-console
    console.log(payload);
  }, [json, ingredients]);

  return (
    <GlassCard className="gap-4">
      <View className="flex-row items-center justify-between gap-3">
        <Eyebrow>原料库接口</Eyebrow>
        <View className="rounded-full border border-balanced/45 bg-balanced/[0.1] px-2.5 py-1">
          <Mono className="text-[10px] text-balanced">
            {sizeKb !== null ? `${ingredients.length} 条 · ${sizeKb} KB` : `${ingredients.length} 条`}
          </Mono>
        </View>
      </View>
      <Text className="text-[10px] leading-4 text-muted">
        原料库对上层暴露这一组方法，本地 KV 与将来的 Supabase 实现同一套契约。
      </Text>

      <View className="gap-3">
        <ApiRow
          name="ingredients.all()"
          desc="取出全部原料，图谱与计算引擎的数据源"
          returns="Promise<Ingredient[]>"
        />
        <ApiRow
          name="ingredients.findById(id)"
          desc="按 id 取单条，配方行解析时用"
          returns="Promise<Ingredient | null>"
        />
        <ApiRow
          name="ingredients.upsert(ingredient)"
          desc="有则覆盖、无则新增。界面上的保存走这里"
          returns="Promise<void>"
        />
        <ApiRow
          name="ingredients.remove(id)"
          desc="删除原料。注意：已引用它的配方行会失效"
          returns="Promise<void>"
        />
        <ApiRow
          name="aromaTags.all() / upsert() / remove()"
          desc="自定义风味标签的同构接口，与原料库并列"
          returns="Promise<AromaTagDefinition[]>"
        />
      </View>

      <DashedLine />

      <View className="flex-row gap-2">
        <PressableRow
          onPress={() => setExpanded((v) => !v)}
          className="h-10 flex-1 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03]"
        >
          <Text className="text-[11px] font-semibold text-soft">
            {expanded ? '收起 JSON' : '查看完整 JSON'}
          </Text>
        </PressableRow>
        <PressableRow
          onPress={copyHint}
          className="h-10 flex-1 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03]"
        >
          <Text className="text-[11px] font-semibold text-muted">
            {copied ? '已输出到控制台' : '导出（打印 JSON）'}
          </Text>
        </PressableRow>
      </View>

      {expanded && json !== null ? (
        <ScrollView
          className="max-h-[260px] rounded-xl border border-veil/10 bg-bg p-3"
          nestedScrollEnabled
        >
          <Text className="font-mono text-[10px] leading-4 text-muted">{json}</Text>
        </ScrollView>
      ) : null}

      <Text className="text-[10px] leading-4 text-dim">
        导入：把符合 Ingredient 结构的 JSON 数组通过维护脚本调用 upsertMany 写入。
        字段口径见 README「数据契约」一节。
      </Text>
    </GlassCard>
  );
});

function ApiRow({ name, desc, returns }: { name: string; desc: string; returns: string }): React.JSX.Element {
  return (
    <View className="gap-0.5 border-l-2 border-balanced/30 pl-2.5">
      <Text className="font-mono text-[10px] font-bold text-balanced">{name}</Text>
      <Text className="text-[10px] leading-4 text-soft">{desc}</Text>
      <Text className="font-mono text-[10px] text-dim">{returns}</Text>
    </View>
  );
}