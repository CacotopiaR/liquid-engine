/**
 * IngredientDetailView —— 原料只读详细信息页（阶段四：对齐 RecipeDetail 交互心智）。
 *
 * 交互规范：
 *   1. 点击原料列表任意卡片直达本只读页面，严禁点击卡片直接跳入编辑态。
 *   2. 「编辑」「另存为副本」「删除」统一收纳至顶部右上角「⋯」二级菜单（IngredientActionSheet）。
 *   3. 完整展示：中英文名称、两级专业分类路径、品牌/产地/来源、理化参数只读仪表盘（tabular-nums）、
 *      风味分子标签、储存与保质期备注、关联 Prep SOP 入口、以及「关联配方反查列表（点击直达）」。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import type { AromaFamily, Ingredient, Recipe } from '@liquid/types';
import {
  AROMA_FAMILY_LABELS,
  INGREDIENT_SOURCE_LABELS,
  TECHNIQUE_LABELS_ZH,
} from '@liquid/types';
import {
  formatIngredientCategoryPath,
  resolveVersionLabel,
} from '@liquid/core';
import {
  selectIngredientIndex,
  selectIngredientRecipeBacklinks,
  selectRecipeIndex,
  selectShelfIdSet,
  selectTagRegistry,
  useLiquidStore,
  type IngredientRecipeUsage,
} from '@liquid/state';
import { BackBar } from '../ui/BackBar';
import { IngredientActionSheet } from '../ui/IngredientActionSheet';
import {
  cx,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  ScreenEmpty,
  TABULAR_NUMS_STYLE,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';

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
          borderColor: `${meta.color}48`,
          backgroundColor: `${meta.color}14`,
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

function fmtNum(value: number | undefined, digits = 1): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return Number.parseFloat(value.toFixed(digits)).toFixed(digits);
}

function fmtDensity(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(3);
}

export interface IngredientDetailViewProps {
  ingredientId: string;
  onBack: () => void;
  onEdit: (ingredient: Ingredient) => void;
  onDuplicated?: (newIngredientId: string) => void;
  onDeleted: () => void;
  /** 点击关联配方反查项，直达成品配方详情页 */
  onOpenLinkedRecipe?: (recipeId: string, ingredientId: string) => void;
  /** 点击关联 Prep SOP 入口，直达 SOP 编辑/详情页 */
  onOpenLinkedSop?: (recipeId: string, ingredientId: string) => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}

export function IngredientDetailView({
  ingredientId,
  onBack,
  onEdit,
  onDuplicated,
  onDeleted,
  onOpenLinkedRecipe,
  onOpenLinkedSop,
  onRegisterBack,
}: IngredientDetailViewProps): React.JSX.Element {
  const c = useThemeColors();
  const { width } = useWindowDimensions();
  const isCompact = width < 390;

  const ingredientById = useLiquidStore(selectIngredientIndex);
  const recipeById = useLiquidStore(selectRecipeIndex);
  const backlinksMap = useLiquidStore(selectIngredientRecipeBacklinks);
  const shelfSet = useLiquidStore(selectShelfIdSet);
  const tagRegistry = useLiquidStore(selectTagRegistry);

  const toggleShelf = useLiquidStore((s) => s.toggleShelf);
  const duplicateIngredient = useLiquidStore((s) => s.duplicateIngredient);
  const deleteIngredient = useLiquidStore((s) => s.deleteIngredient);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);

  const [sheetOpen, setSheetOpen] = useState(false);

  const ingredient = ingredientById.get(ingredientId) ?? null;
  const onShelf = ingredient ? shelfSet.has(ingredient.id) : false;
  const linkedSop: Recipe | null =
    ingredient?.recipeId ? (recipeById.get(ingredient.recipeId) ?? null) : null;
  const backlinks: readonly IngredientRecipeUsage[] = useMemo(
    () => (ingredient ? (backlinksMap.get(ingredient.id) ?? []) : []),
    [backlinksMap, ingredient],
  );

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (sheetOpen) {
        setSheetOpen(false);
        return true;
      }
      onBack();
      return true;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, sheetOpen, onBack]);

  const handleToggleShelf = useCallback(
    async (target: Ingredient): Promise<void> => {
      await toggleShelf(target.id);
    },
    [toggleShelf],
  );

  const handleDuplicate = useCallback(
    async (target: Ingredient): Promise<void> => {
      const copyId = await duplicateIngredient(target.id, {
        name: `${target.name} 副本`,
        copySop: true,
      });
      if (copyId) {
        onDuplicated?.(copyId);
      }
    },
    [duplicateIngredient, onDuplicated],
  );

  const handleDelete = useCallback(
    async (target: Ingredient): Promise<void> => {
      await deleteIngredient(target.id);
      onDeleted();
    },
    [deleteIngredient, onDeleted],
  );

  const handleOpenSop = useCallback(
    (target: Ingredient): void => {
      if (!target.recipeId) return;
      selectRecipe(target.recipeId);
      onOpenLinkedSop?.(target.recipeId, target.id);
    },
    [selectRecipe, onOpenLinkedSop],
  );

  const handleOpenUsageRecipe = useCallback(
    (usage: IngredientRecipeUsage): void => {
      if (!ingredient) return;
      selectRecipe(usage.recipe.id);
      if (usage.recipe.isHomemadeComponent === true && onOpenLinkedSop) {
        onOpenLinkedSop(usage.recipe.id, ingredient.id);
        return;
      }
      onOpenLinkedRecipe?.(usage.recipe.id, ingredient.id);
    },
    [ingredient, selectRecipe, onOpenLinkedRecipe, onOpenLinkedSop],
  );

  if (!ingredient) {
    return (
      <View className="flex-1 gap-4 bg-bg px-4 pt-4">
        <BackBar label="返回原料库" onBack={onBack} />
        <ScreenEmpty title="原料不存在或已删除" hint="返回原料库列表重新选择。" icon="❖" />
      </View>
    );
  }

  const categoryPathZh = formatIngredientCategoryPath(ingredient, ' › ', 'zh');
  const categoryPathEn = formatIngredientCategoryPath(ingredient, ' / ', 'en');
  const sourceKey = ingredient.provenance?.source;
  const sourceLabel = sourceKey ? INGREDIENT_SOURCE_LABELS[sourceKey]?.zh : undefined;
  const confidence = ingredient.provenance?.confidence;
  const lowConfidence = confidence !== undefined && confidence < 0.75;
  const sopStepCount =
    (linkedSop?.structuredSteps?.length ?? 0) > 0
      ? (linkedSop?.structuredSteps?.length ?? 0)
      : (linkedSop?.steps?.length ?? 0);

  return (
    <View className="flex-1 bg-bg">
      {/* 顶部操作条：返回列表 + 在架快切 + 右上角二级操作菜单（⋯） */}
      <View className="flex-row items-center justify-between gap-2 border-b border-line bg-bg px-4 py-2.5">
        <PressableRow
          onPress={onBack}
          testID="ingredient-detail-back"
          accessibilityRole="button"
          accessibilityLabel="返回原料库"
          className="h-12 flex-row items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5"
        >
          <Text className="text-[16px] leading-5 text-accent">‹</Text>
          <Text className="text-[13px] font-semibold text-soft" numberOfLines={1}>
            原料库
          </Text>
        </PressableRow>

        <View className="flex-row items-center gap-2">
          <PressableRow
            onPress={() => void handleToggleShelf(ingredient)}
            testID="ingredient-detail-shelf"
            accessibilityRole="button"
            accessibilityState={{ selected: onShelf }}
            accessibilityLabel={onShelf ? '从酒架下架' : '上架到酒架'}
            className={cx(
              'h-12 flex-row items-center justify-center rounded-xl border px-3.5',
              onShelf
                ? 'border-balanced/50 bg-balanced/[0.12]'
                : 'border-line bg-surface',
            )}
          >
            <Text
              className={cx(
                'text-[12px] font-bold',
                onShelf ? 'text-balanced' : 'text-muted',
              )}
              numberOfLines={1}
            >
              {onShelf ? '✓ 在架' : '＋ 上架'}
            </Text>
          </PressableRow>

          <PressableRow
            onPress={() => setSheetOpen(true)}
            testID="ingredient-detail-menu"
            accessibilityRole="button"
            accessibilityLabel="更多操作（编辑、复制、删除）"
            className="h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface"
          >
            <Text className="text-[18px] font-bold text-ink">⋯</Text>
          </PressableRow>
        </View>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40, gap: 14 }}
      >
        {/* 1. 头部身份卡片：中英文名、两级分类路径、品牌与来源 */}
        <GlassCard className="gap-3">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <View className="rounded-lg border border-accent/40 bg-accent/[0.10] px-2.5 py-1">
              <Text className="text-[11px] font-bold text-accent" numberOfLines={1}>
                {categoryPathZh}
              </Text>
            </View>
            {ingredient.isCustom ? <MetaBadge label="自建" color={c.accent} /> : null}
            {ingredient.isHomemade ? <MetaBadge label="自制备料" color={c.spiritForward} /> : null}
            {ingredient.isUnclarifiedDairy ? (
              <MetaBadge label="未澄清乳蛋白 · 留意酸絮凝" color={c.tooSour} />
            ) : null}
            {lowConfidence ? <MetaBadge label="估算数值待核" color={c.tooSweet} /> : null}
          </View>

          <View className="gap-1">
            <Text className="text-[24px] font-bold leading-8 tracking-tight text-ink">
              {ingredient.name}
            </Text>
            {ingredient.nameEn ? (
              <Text className="text-[13px] font-medium text-muted">{ingredient.nameEn}</Text>
            ) : null}
            <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
              {categoryPathEn}
            </Text>
          </View>

          {(ingredient.vendor || ingredient.origin || sourceLabel) ? (
            <View className="flex-row flex-wrap gap-x-5 gap-y-2 border-t border-line pt-3">
              {ingredient.vendor ? (
                <InfoPair label="品牌 / 供应商" value={ingredient.vendor} />
              ) : null}
              {ingredient.origin ? (
                <InfoPair label="产地 / 产区" value={ingredient.origin} />
              ) : null}
              {sourceLabel ? (
                <InfoPair
                  label="数据来源"
                  value={
                    confidence !== undefined
                      ? `${sourceLabel}（可信度 ${Math.round(confidence * 100)}%）`
                      : sourceLabel
                  }
                />
              ) : null}
            </View>
          ) : null}
        </GlassCard>

        {/* 2. 理化参数只读仪表盘（tabular-nums，360px 窄屏 2 列自适应） */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between">
            <Eyebrow>理化参数仪表盘 · Physicochemical</Eyebrow>
            <Mono className="text-[10px] text-dim">只读</Mono>
          </View>

          <View className="flex-row flex-wrap gap-2.5">
            <DashboardMetric
              label="酒精度 ABV"
              value={fmtNum(ingredient.abv, 1)}
              unit="%"
              accent={ingredient.abv > 0}
              compact={isCompact}
            />
            <DashboardMetric
              label="糖度 Brix"
              value={fmtNum(ingredient.brix, 1)}
              unit="°Bx"
              compact={isCompact}
            />
            <DashboardMetric
              label="可滴定酸 TA"
              value={fmtNum(ingredient.ta, 2)}
              unit="%"
              compact={isCompact}
            />
            <DashboardMetric
              label="酸碱度 pH"
              value={ingredient.ph !== undefined ? fmtNum(ingredient.ph, 2) : '—'}
              unit={ingredient.ph !== undefined ? 'pH' : undefined}
              highlightColor={
                ingredient.ph !== undefined && ingredient.ph < 3.8 ? c.tooSour : undefined
              }
              compact={isCompact}
            />
            <DashboardMetric
              label="比重 / 密度"
              value={fmtDensity(ingredient.density)}
              unit="g/ml"
              compact={isCompact}
            />
            <DashboardMetric
              label="苦度指数"
              value={
                ingredient.bitterness !== undefined && ingredient.bitterness > 0
                  ? String(Math.round(ingredient.bitterness))
                  : '—'
              }
              unit={
                ingredient.bitterness !== undefined && ingredient.bitterness > 0
                  ? '/ 100'
                  : undefined
              }
              compact={isCompact}
            />
          </View>
        </GlassCard>

        {/* 3. 风味分子标签 */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between">
            <Eyebrow>风味标签 · Aroma Profile</Eyebrow>
            <Mono className="text-[10px] text-dim">{ingredient.aromaTags.length} 项</Mono>
          </View>

          {ingredient.aromaTags.length > 0 ? (
            <View className="flex-row flex-wrap gap-2">
              {ingredient.aromaTags.map((tagId) => {
                const def = tagRegistry.get(tagId);
                const badgeStyle = def ? AROMA_FAMILY_STYLES[def.family] : undefined;
                return (
                  <View
                    key={tagId}
                    className="rounded-full border px-3 py-1"
                    style={
                      badgeStyle
                        ? badgeStyle.container
                        : {
                            borderColor: 'rgba(255,255,255,0.12)',
                            backgroundColor: 'rgba(255,255,255,0.04)',
                          }
                    }
                  >
                    <Text
                      className="text-[11px] font-semibold"
                      style={badgeStyle ? badgeStyle.text : { color: c.soft }}
                    >
                      {def ? `${def.zh} · ${def.en}` : tagId}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text className="text-[12px] text-dim">
              尚未标注风味分子标签，可在右上角「⋯ → 编辑原料」中补充。
            </Text>
          )}
        </GlassCard>

        {/* 4. 关联 Prep SOP 入口（自制备料） */}
        {(ingredient.isHomemade || linkedSop) ? (
          <GlassCard className="gap-3 border-spirit-forward/35">
            <View className="flex-row items-center justify-between">
              <Eyebrow>自制备料 · Prep SOP</Eyebrow>
              <MetaBadge label={linkedSop ? '已联动 SOP' : '未建 SOP'} color={c.spiritForward} />
            </View>

            {linkedSop ? (
              <PressableRow
                onPress={() => handleOpenSop(ingredient)}
                testID="ingredient-detail-open-sop"
                accessibilityRole="button"
                accessibilityLabel={`打开关联 SOP ${linkedSop.name}`}
                className="min-h-[56px] flex-row items-center justify-between gap-3 rounded-xl border border-spirit-forward/40 bg-spirit-forward/[0.10] px-4 py-3"
              >
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-[15px] font-bold text-ink" numberOfLines={1}>
                    {linkedSop.name}
                  </Text>
                  <Mono className="text-[11px] text-soft">
                    {linkedSop.yieldMl ? `单锅 ${linkedSop.yieldMl} ml · ` : ''}
                    {`${linkedSop.prepComponents?.length ?? 0} 项投料 · ${sopStepCount} 步工序`}
                    {linkedSop.shelfLifeDays ? ` · 赏味 ${linkedSop.shelfLifeDays} 天` : ''}
                  </Mono>
                </View>
                <Text className="shrink-0 text-[13px] font-bold text-spirit-forward">
                  打开 SOP ›
                </Text>
              </PressableRow>
            ) : (
              <View className="gap-2.5">
                <Text className="text-[12px] leading-5 text-muted">
                  该原料已标记为自制备料，但尚未绑定制作 SOP。进入编辑页可一键生成标准投料与工序卡。
                </Text>
                <PressableRow
                  onPress={() => onEdit(ingredient)}
                  accessibilityRole="button"
                  className="h-12 items-center justify-center rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]"
                >
                  <Text className="text-[13px] font-bold text-spirit-forward">
                    前往编辑并绑定 SOP ›
                  </Text>
                </PressableRow>
              </View>
            )}
          </GlassCard>
        ) : null}

        {/* 5. 储存、保质期与备注 */}
        <GlassCard className="gap-3">
          <Eyebrow>储存、保质期与备注 · Storage & Notes</Eyebrow>

          <View className="flex-row flex-wrap gap-x-5 gap-y-2.5">
            <InfoPair
              label="开瓶 / 制作保质期"
              value={
                ingredient.shelfLifeDays !== undefined && ingredient.shelfLifeDays > 0
                  ? `${ingredient.shelfLifeDays} 天`
                  : '未标注'
              }
              mono
            />
            <InfoPair
              label="储存条件"
              value={
                ingredient.storageCondition?.trim() ||
                linkedSop?.storageCondition?.trim() ||
                '未标注'
              }
            />
            {ingredient.packSizeMl !== undefined && ingredient.packSizeMl > 0 ? (
              <InfoPair label="采购包装规格" value={`${ingredient.packSizeMl} ml`} mono />
            ) : null}
            {ingredient.barcode ? (
              <InfoPair label="商品条码" value={ingredient.barcode} mono />
            ) : null}
          </View>

          {ingredient.allergens && ingredient.allergens.length > 0 ? (
            <View className="gap-1.5 border-t border-line pt-2.5">
              <Text className="text-[10px] font-semibold uppercase tracking-[1.2px] text-dim">
                过敏原提示
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {ingredient.allergens.map((a) => (
                  <MetaBadge key={a} label={a} color={c.tooSour} />
                ))}
              </View>
            </View>
          ) : null}

          <View className="gap-1 border-t border-line pt-2.5">
            <Text className="text-[10px] font-semibold uppercase tracking-[1.2px] text-dim">
              品鉴与吧台备注
            </Text>
            <Text className="text-[13px] leading-5 text-soft">
              {ingredient.notes?.trim() || '暂无备注'}
            </Text>
          </View>
        </GlassCard>

        {/* 6. 关联配方反查列表（点击直达对应配方） */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between">
            <Eyebrow>关联配方反查 · Used In Recipes</Eyebrow>
            <Mono className="text-[11px] font-semibold text-accent">{backlinks.length} 个</Mono>
          </View>

          {backlinks.length === 0 ? (
            <Text className="text-[12px] leading-5 text-dim">
              当前配方库中暂无成品配方或 SOP 引用此原料。
            </Text>
          ) : (
            <View className="gap-2">
              {backlinks.map((usage) => {
                const isSop = usage.recipe.isHomemadeComponent === true;
                const amountText =
                  usage.massG !== undefined && usage.volumeMl !== undefined
                    ? `${usage.massG} g / ${usage.volumeMl} ml`
                    : usage.massG !== undefined
                      ? `${usage.massG} g`
                      : usage.volumeMl !== undefined
                        ? `${usage.volumeMl} ml`
                        : '—';
                const versionLabel = resolveVersionLabel(usage.recipe);
                return (
                  <PressableRow
                    key={`${usage.recipe.id}-${usage.role}`}
                    onPress={() => handleOpenUsageRecipe(usage)}
                    testID={`ingredient-backlink-${usage.recipe.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`打开关联配方 ${usage.recipe.name}`}
                    className="min-h-[54px] flex-row items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5"
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row items-center gap-1.5">
                        <Text
                          className="min-w-0 shrink text-[14px] font-bold text-ink"
                          numberOfLines={1}
                        >
                          {usage.recipe.name}
                        </Text>
                        <View className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-0.5">
                          <Text className="text-[9px] font-semibold text-muted">
                            {isSop ? 'Prep SOP' : versionLabel}
                          </Text>
                        </View>
                      </View>
                      <Text className="text-[11px] text-dim" numberOfLines={1}>
                        {isSop
                          ? '自制备料投料成分'
                          : `${TECHNIQUE_LABELS_ZH[usage.recipe.technique]} · 成品配方`}
                        {usage.note ? ` · ${usage.note}` : ''}
                      </Text>
                    </View>

                    <View className="shrink-0 flex-row items-center gap-2">
                      <Mono className="text-[13px] font-bold text-accent">{amountText}</Mono>
                      <Text className="text-[14px] text-dim">›</Text>
                    </View>
                  </PressableRow>
                );
              })}
            </View>
          )}
        </GlassCard>

        <Mono className="text-center text-[10px] text-faint">ID · {ingredient.id}</Mono>
      </ScrollView>

      <IngredientActionSheet
        ingredient={ingredient}
        visible={sheetOpen}
        onShelf={onShelf}
        usedInRecipeCount={backlinks.length}
        onClose={() => setSheetOpen(false)}
        onEdit={onEdit}
        onDuplicate={handleDuplicate}
        onToggleShelf={handleToggleShelf}
        {...(linkedSop ? { onOpenSop: handleOpenSop } : {})}
        onDelete={handleDelete}
      />
    </View>
  );
}

function DashboardMetric({
  label,
  value,
  unit,
  accent = false,
  highlightColor,
  compact,
}: {
  label: string;
  value: string;
  unit?: string;
  accent?: boolean;
  highlightColor?: string;
  compact: boolean;
}): React.JSX.Element {
  return (
    <View
      style={{ width: compact ? '47.5%' : '31%' }}
      className="gap-1 rounded-xl border border-line bg-surface-2 px-3 py-2.5"
    >
      <Text className="text-[10px] font-semibold tracking-[0.6px] text-dim" numberOfLines={1}>
        {label}
      </Text>
      <View className="flex-row items-baseline gap-1">
        <Mono
          className={cx(
            'text-[20px] font-bold',
            accent ? 'text-accent' : value === '—' ? 'text-dim' : 'text-ink',
          )}
          style={highlightColor ? { color: highlightColor } : undefined}
        >
          {value}
        </Mono>
        {unit ? (
          <Text className="text-[11px] font-semibold text-muted" style={TABULAR_NUMS_STYLE}>
            {unit}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function InfoPair({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}): React.JSX.Element {
  return (
    <View className="min-w-[120px] gap-0.5">
      <Text className="text-[10px] font-semibold tracking-[0.6px] text-dim">{label}</Text>
      {mono ? (
        <Mono className="text-[13px] font-semibold text-soft">{value}</Mono>
      ) : (
        <Text className="text-[13px] font-medium text-soft">{value}</Text>
      )}
    </View>
  );
}

function MetaBadge({ label, color }: { label: string; color: string }): React.JSX.Element {
  return (
    <View
      className="rounded-full border px-2 py-0.5"
      style={{ borderColor: `${color}55`, backgroundColor: `${color}14` }}
    >
      <Text className="text-[10px] font-bold" style={{ color }}>
        {label}
      </Text>
    </View>
  );
}
