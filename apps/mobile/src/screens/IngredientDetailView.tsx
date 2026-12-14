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
import type { Ingredient, Recipe } from '@liquid/types';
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
import { withAlpha } from '../theme/palette';
import { useFamilyColor } from '../ui/FlavorWeb';
import {
  getIngredientName,
  getIngredientSourceLabel,
  getIngredientSubName,
  getLineNoteDisplay,
  getSeedSopName,
  getTechniqueLabel,
  useI18n,
} from '../i18n';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';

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
  const { locale, isEn, tr } = useI18n();
  const familyColor = useFamilyColor();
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
        name: isEn ? `${getIngredientName(target, locale)} Copy` : `${target.name} 副本`,
        copySop: true,
      });
      if (copyId) {
        onDuplicated?.(copyId);
      }
    },
    [duplicateIngredient, isEn, locale, onDuplicated],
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
        <BackBar label={tr('返回原料库', 'Back to Library')} onBack={onBack} />
        <ScreenEmpty
          title={tr('原料不存在或已删除', 'Ingredient not found')}
          hint={tr('返回原料库列表重新选择。', 'Return to the library list to pick another.')}
          icon="❖"
        />
      </View>
    );
  }

  const primaryName = getIngredientName(ingredient, locale);
  const subName = getIngredientSubName(ingredient, locale);
  const categoryPathPrimary = formatIngredientCategoryPath(ingredient, ' › ', locale);
  const categoryPathEn = formatIngredientCategoryPath(ingredient, ' / ', 'en');
  const sourceKey = ingredient.provenance?.source;
  const sourceLabel = sourceKey ? getIngredientSourceLabel(sourceKey, locale) : undefined;
  const confidence = ingredient.provenance?.confidence;
  const lowConfidence = confidence !== undefined && confidence < 0.75;
  const sopStepCount =
    (linkedSop?.structuredSteps?.length ?? 0) > 0
      ? (linkedSop?.structuredSteps?.length ?? 0)
      : (linkedSop?.steps?.length ?? 0);
  const linkedSopDisplayName = linkedSop ? getSeedSopName(linkedSop.name, locale) : '';

  return (
    <View className="flex-1 bg-bg">
      {/* 顶部操作条：返回列表 + 在架快切 + 右上角二级操作菜单（⋯） */}
      <View className="flex-row items-center justify-between gap-2 border-b border-line bg-bg px-4 py-2.5">
        <PressableRow
          onPress={onBack}
          testID="ingredient-detail-back"
          accessibilityRole="button"
          accessibilityLabel={tr('返回原料库', 'Back to Library')}
          className="h-12 flex-row items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5"
        >
          <Text className="text-[16px] leading-5 text-accent">‹</Text>
          <Text className="text-[13px] font-semibold text-soft" numberOfLines={1}>
            {tr('原料库', 'Library')}
          </Text>
        </PressableRow>

        <View className="flex-row items-center gap-2">
          <PressableRow
            onPress={() => void handleToggleShelf(ingredient)}
            testID="ingredient-detail-shelf"
            accessibilityRole="button"
            accessibilityState={{ selected: onShelf }}
            accessibilityLabel={
              onShelf
                ? tr('从酒架下架', 'Remove from Shelf')
                : tr('上架到酒架', 'Add to Shelf')
            }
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
              {onShelf ? tr('✓ 在架', '✓ On Shelf') : tr('＋ 上架', '+ Shelf')}
            </Text>
          </PressableRow>

          <PressableRow
            onPress={() => setSheetOpen(true)}
            testID="ingredient-detail-menu"
            accessibilityRole="button"
            accessibilityLabel={tr('更多操作（编辑、复制、删除）', 'More actions (edit, duplicate, delete)')}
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
                {categoryPathPrimary}
              </Text>
            </View>
            {ingredient.isCustom ? (
              <MetaBadge label={tr('自建', 'Custom')} color={c.accent} />
            ) : null}
            {ingredient.isHomemade ? (
              <MetaBadge label={tr('自制备料', 'Homemade')} color={c.spiritForward} />
            ) : null}
            {ingredient.isUnclarifiedDairy ? (
              <MetaBadge
                label={tr('未澄清乳蛋白 · 留意酸絮凝', 'Unclarified Dairy · Acid Curdling Risk')}
                color={c.tooSour}
              />
            ) : null}
            {lowConfidence ? (
              <MetaBadge label={tr('估算数值待核', 'Estimated · Verify')} color={c.tooSweet} />
            ) : null}
          </View>

          <View className="gap-1">
            <Text className="text-[24px] font-bold leading-8 tracking-tight text-ink">
              {primaryName}
            </Text>
            {subName ? (
              <Text className="text-[13px] font-medium text-muted">{subName}</Text>
            ) : null}
            {!isEn ? (
              <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                {categoryPathEn}
              </Text>
            ) : null}
          </View>

          {(ingredient.vendor || ingredient.origin || sourceLabel) ? (
            <View className="flex-row flex-wrap gap-x-5 gap-y-2 border-t border-line pt-3">
              {ingredient.vendor ? (
                <InfoPair label={tr('品牌 / 供应商', 'Brand / Vendor')} value={ingredient.vendor} />
              ) : null}
              {ingredient.origin ? (
                <InfoPair label={tr('产地 / 产区', 'Origin')} value={ingredient.origin} />
              ) : null}
              {sourceLabel ? (
                <InfoPair
                  label={tr('数据来源', 'Data Source')}
                  value={
                    confidence !== undefined
                      ? isEn
                        ? `${sourceLabel} (Confidence ${Math.round(confidence * 100)}%)`
                        : `${sourceLabel}（可信度 ${Math.round(confidence * 100)}%）`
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
            <Eyebrow>{tr('理化参数仪表盘 · Physicochemical', 'Physicochemical Profile')}</Eyebrow>
            <Mono className="text-[10px] text-dim">{tr('只读', 'Read-only')}</Mono>
          </View>

          <View className="flex-row flex-wrap gap-2.5">
            <DashboardMetric
              label={tr('酒精度 ABV', 'ABV')}
              value={fmtNum(ingredient.abv, 1)}
              unit="%"
              accent={ingredient.abv > 0}
              compact={isCompact}
            />
            <DashboardMetric
              label={tr('糖度 Brix', 'Brix')}
              value={fmtNum(ingredient.brix, 1)}
              unit="°Bx"
              compact={isCompact}
            />
            <DashboardMetric
              label={tr('可滴定酸 TA', 'Titratable Acid (TA)')}
              value={fmtNum(ingredient.ta, 2)}
              unit="%"
              compact={isCompact}
            />
            <DashboardMetric
              label={tr('酸碱度 pH', 'pH')}
              value={ingredient.ph !== undefined ? fmtNum(ingredient.ph, 2) : '—'}
              unit={ingredient.ph !== undefined ? 'pH' : undefined}
              highlightColor={
                ingredient.ph !== undefined && ingredient.ph < 3.8 ? c.tooSour : undefined
              }
              compact={isCompact}
            />
            <DashboardMetric
              label={tr('比重 / 密度', 'Density')}
              value={fmtDensity(ingredient.density)}
              unit="g/ml"
              compact={isCompact}
            />
            <DashboardMetric
              label={tr('苦度指数', 'Bitterness')}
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
            <Eyebrow>{tr('风味标签 · Aroma Profile', 'Aroma Profile')}</Eyebrow>
            <Mono className="text-[10px] text-dim">
              {isEn ? `${ingredient.aromaTags.length} tags` : `${ingredient.aromaTags.length} 项`}
            </Mono>
          </View>

          {ingredient.aromaTags.length > 0 ? (
            <View className="flex-row flex-wrap gap-2">
              {ingredient.aromaTags.map((tagId) => {
                const def = tagRegistry.get(tagId);
                const color = def ? familyColor(def.family) : null;
                return (
                  <View
                    key={tagId}
                    className="rounded-full border px-3 py-1"
                    style={
                      color
                        ? {
                            borderColor: `${color}48`,
                            backgroundColor: `${color}14`,
                          }
                        : {
                            borderColor: c.line,
                            backgroundColor: withAlpha(c.veil, 0.04),
                          }
                    }
                  >
                    <Text
                      className="text-[11px] font-semibold"
                      style={{ color: color ?? c.soft }}
                    >
                      {def ? (isEn ? def.en : `${def.zh} · ${def.en}`) : tagId}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text className="text-[12px] text-dim">
              {tr(
                '尚未标注风味分子标签，可在右上角「⋯ → 编辑原料」中补充。',
                'No aroma tags assigned yet. Tap "⋯ → Edit Ingredient" to add tags.',
              )}
            </Text>
          )}
        </GlassCard>

        {/* 4. 关联 Prep SOP 入口（自制备料） */}
        {(ingredient.isHomemade || linkedSop) ? (
          <GlassCard className="gap-3 border-spirit-forward/35">
            <View className="flex-row items-center justify-between">
              <Eyebrow>{tr('自制备料 · Prep SOP', 'Homemade Prep SOP')}</Eyebrow>
              <MetaBadge
                label={linkedSop ? tr('已联动 SOP', 'SOP Linked') : tr('未建 SOP', 'No SOP')}
                color={c.spiritForward}
              />
            </View>

            {linkedSop ? (
              <PressableRow
                onPress={() => handleOpenSop(ingredient)}
                testID="ingredient-detail-open-sop"
                accessibilityRole="button"
                accessibilityLabel={
                  isEn
                    ? `Open linked SOP ${linkedSopDisplayName}`
                    : `打开关联 SOP ${linkedSopDisplayName}`
                }
                className="min-h-[56px] flex-row items-center justify-between gap-3 rounded-xl border border-spirit-forward/40 bg-spirit-forward/[0.10] px-4 py-3"
              >
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-[15px] font-bold text-ink" numberOfLines={1}>
                    {linkedSopDisplayName}
                  </Text>
                  <Mono className="text-[11px] text-soft">
                    {linkedSop.yieldMl
                      ? isEn
                        ? `Yield ${linkedSop.yieldMl} ml · `
                        : `单锅 ${linkedSop.yieldMl} ml · `
                      : ''}
                    {isEn
                      ? `${linkedSop.prepComponents?.length ?? 0} items · ${sopStepCount} steps`
                      : `${linkedSop.prepComponents?.length ?? 0} 项投料 · ${sopStepCount} 步工序`}
                    {linkedSop.shelfLifeDays
                      ? isEn
                        ? ` · ${linkedSop.shelfLifeDays} d shelf life`
                        : ` · 赏味 ${linkedSop.shelfLifeDays} 天`
                      : ''}
                  </Mono>
                </View>
                <Text className="shrink-0 text-[13px] font-bold text-spirit-forward">
                  {tr('打开 SOP ›', 'Open SOP ›')}
                </Text>
              </PressableRow>
            ) : (
              <View className="gap-2.5">
                <Text className="text-[12px] leading-5 text-muted">
                  {tr(
                    '该原料已标记为自制备料，但尚未绑定制作 SOP。进入编辑页可一键生成标准投料与工序卡。',
                    'Marked as homemade prep, but no SOP is linked yet. Edit to create a prep BOM and step card.',
                  )}
                </Text>
                <PressableRow
                  onPress={() => onEdit(ingredient)}
                  accessibilityRole="button"
                  className="h-12 items-center justify-center rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]"
                >
                  <Text className="text-[13px] font-bold text-spirit-forward">
                    {tr('前往编辑并绑定 SOP ›', 'Edit & Link SOP ›')}
                  </Text>
                </PressableRow>
              </View>
            )}
          </GlassCard>
        ) : null}

        {/* 5. 储存、保质期与备注 */}
        <GlassCard className="gap-3">
          <Eyebrow>{tr('储存、保质期与备注 · Storage & Notes', 'Storage & Notes')}</Eyebrow>

          <View className="flex-row flex-wrap gap-x-5 gap-y-2.5">
            <InfoPair
              label={tr('开瓶 / 制作保质期', 'Shelf Life')}
              value={
                ingredient.shelfLifeDays !== undefined && ingredient.shelfLifeDays > 0
                  ? isEn
                    ? `${ingredient.shelfLifeDays} days`
                    : `${ingredient.shelfLifeDays} 天`
                  : tr('未标注', 'Not set')
              }
              mono
            />
            <InfoPair
              label={tr('储存条件', 'Storage')}
              value={
                ingredient.storageCondition?.trim() ||
                linkedSop?.storageCondition?.trim() ||
                tr('未标注', 'Not set')
              }
            />
            {ingredient.packSizeMl !== undefined && ingredient.packSizeMl > 0 ? (
              <InfoPair label={tr('采购包装规格', 'Pack Size')} value={`${ingredient.packSizeMl} ml`} mono />
            ) : null}
            {ingredient.barcode ? (
              <InfoPair label={tr('商品条码', 'Barcode')} value={ingredient.barcode} mono />
            ) : null}
          </View>

          {ingredient.allergens && ingredient.allergens.length > 0 ? (
            <View className="gap-1.5 border-t border-line pt-2.5">
              <Text className="text-[10px] font-semibold uppercase tracking-[1.2px] text-dim">
                {tr('过敏原提示', 'Allergens')}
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
              {tr('品鉴与吧台备注', 'Tasting & Bar Notes')}
            </Text>
            <Text className="text-[13px] leading-5 text-soft">
              {ingredient.notes?.trim() || tr('暂无备注', 'No notes')}
            </Text>
          </View>
        </GlassCard>

        {/* 6. 关联配方反查列表（点击直达对应配方） */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between">
            <Eyebrow>{tr('关联配方反查 · Used In Recipes', 'Used In Recipes')}</Eyebrow>
            <Mono className="text-[11px] font-semibold text-accent">
              {isEn ? `${backlinks.length}` : `${backlinks.length} 个`}
            </Mono>
          </View>

          {backlinks.length === 0 ? (
            <Text className="text-[12px] leading-5 text-dim">
              {tr(
                '当前配方库中暂无成品配方或 SOP 引用此原料。',
                'No cocktail recipes or SOPs currently reference this ingredient.',
              )}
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
                const versionLabel = resolveVersionLabel(usage.recipe, locale);
                const usageName = isSop
                  ? getSeedSopName(usage.recipe.name, locale)
                  : splitBilingualRecipeName(usage.recipe.name, locale).primary;
                const usageNote = getLineNoteDisplay(usage.note, locale);
                return (
                  <PressableRow
                    key={`${usage.recipe.id}-${usage.role}`}
                    onPress={() => handleOpenUsageRecipe(usage)}
                    testID={`ingredient-backlink-${usage.recipe.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isEn ? `Open linked recipe ${usageName}` : `打开关联配方 ${usageName}`
                    }
                    className="min-h-[54px] flex-row items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5"
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row items-center gap-1.5">
                        <Text
                          className="min-w-0 shrink text-[14px] font-bold text-ink"
                          numberOfLines={1}
                        >
                          {usageName}
                        </Text>
                        <View className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-0.5">
                          <Text className="text-[9px] font-semibold text-muted">
                            {isSop ? 'Prep SOP' : versionLabel}
                          </Text>
                        </View>
                      </View>
                      <Text className="text-[11px] text-dim" numberOfLines={1}>
                        {isSop
                          ? tr('自制备料投料成分', 'Homemade prep component')
                          : isEn
                            ? `${getTechniqueLabel(usage.recipe.technique, locale)} · Recipe`
                            : `${getTechniqueLabel(usage.recipe.technique, locale)} · 成品配方`}
                        {usageNote ? ` · ${usageNote}` : ''}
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
