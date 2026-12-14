/**
 * RecipeDetail —— 配方库详情页（OLED 暗光单手拇指优先布局）。
 *
 * 职责边界：
 *   1. 展示配方的完整理化指标（调用 `@liquid/core` 计算，不在 UI 写算式）、投料配比 / 自制 SOP 工序与风味标签。
 *   2. 底部固定单手拇指操作栏 + 顶部操作触发器，统一挂载 `RecipeActionSheet`，
 *      集中承接「编辑配方」「进入备料 / Pre-batch 面板」「另存为副本」「移动分类」与「删除配方（二次确认）」。
 *   3. 所有交互按钮严格满足 >= 48dp 触控热区与 >= 8dp 间距。
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { BalanceVerdict, ForkRecipeInput, Recipe, ResolvedLocale, SopStep } from '@liquid/types';
import { BALANCE_VERDICT_LABELS_EN, BALANCE_VERDICT_LABELS_ZH } from '@liquid/types';
import {
  calculateRecipe,
  deriveCocktailVisualSpec,
  resolveDilutionRate,
  resolveRecipeFamilyId,
  resolveVariantType,
  resolveVersionLabel,
} from '@liquid/core';
import {
  selectIngredientIndex,
  selectRecipeById,
  selectRecipeFamilyIndex,
  selectRecipeIndex,
  selectTagRegistry,
  useLiquidStore,
} from '@liquid/state';
import { recipeAccess } from '../storage/localStorage';
import { BackBar } from '../ui/BackBar';
import { useFamilyColor } from '../ui/FlavorWeb';
import { ForkRecipeModal } from '../ui/ForkRecipeModal';
import { RecipeActionSheet } from '../ui/RecipeActionSheet';
import { CocktailGlassThumbnail } from '../ui/CocktailGlassThumbnail';
import { PhysicsAccuracyBanner } from '../ui/PhysicsAccuracyBanner';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  ScreenEmpty,
  TABULAR_NUMS_STYLE,
  useVerdictColors,
} from '../ui/liquid';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';
import { useThemeColors } from '../theme/ThemeProvider';
import {
  getCategoryDisplayName,
  getCategoryLabel,
  getGlasswareLabel,
  getIngredientName,
  getLineNoteDisplay,
  getModernTechniqueLabel,
  getRecipeNotesDisplay,
  getSopStepDisplay,
  getTechniqueLabel,
  getVariantTypeLabel,
  useI18n,
} from '../i18n';

function fmt(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function formatDuration(totalSeconds: number, locale: ResolvedLocale): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (locale === 'en') {
    return mins > 0 ? (secs > 0 ? `${mins}m ${secs}s` : `${mins} min`) : `${secs}s`;
  }
  return mins > 0 ? (secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`) : `${secs}秒`;
}

export function RecipeDetail({
  backLabel,
  onBack,
  onOpenEditor,
  onOpenBatch,
  onOpenCompare,
  onDeleted,
  onRegisterBack,
}: {
  backLabel: string;
  onBack: () => void;
  onOpenEditor: () => void;
  onOpenBatch: () => void;
  onOpenCompare: (baseId?: string, targetId?: string) => void;
  onDeleted: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const { locale, isEn, tr } = useI18n();
  const verdictColors = useVerdictColors();
  const familyColor = useFamilyColor();

  const selectedRecipeId = useLiquidStore((s) => s.selectedRecipeId);
  const recipe = useLiquidStore((s) => selectRecipeById(s, s.selectedRecipeId));
  const recipeIndex = useLiquidStore(selectRecipeIndex);
  const familyIndex = useLiquidStore(selectRecipeFamilyIndex);
  const ingredientIndex = useLiquidStore(selectIngredientIndex);
  const categories = useLiquidStore((s) => s.recipeCategories);
  const registry = useLiquidStore(selectTagRegistry);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [forkOpen, setForkOpen] = useState(false);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (forkOpen) {
        setForkOpen(false);
        return true;
      }
      if (sheetOpen) {
        setSheetOpen(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, sheetOpen, forkOpen]);

  const metrics = useMemo(() => {
    if (!recipe || recipe.isHomemadeComponent === true || recipe.lines.length === 0) {
      return null;
    }
    try {
      return calculateRecipe(recipe, ingredientIndex, { strictIngredients: false, locale });
    } catch {
      return null;
    }
  }, [recipe, ingredientIndex, locale]);

  const dilution = useMemo(() => {
    if (!recipe || recipe.isHomemadeComponent === true) return 0;
    try {
      return resolveDilutionRate(recipe.technique, { customRate: recipe.customDilution });
    } catch {
      return 0;
    }
  }, [recipe]);

  const visualSpec = useMemo(() => {
    if (!recipe || recipe.isHomemadeComponent === true) return null;
    return deriveCocktailVisualSpec(
      recipe,
      ingredientIndex,
      metrics?.liquid ? { liquid: metrics.liquid } : undefined,
    );
  }, [recipe, ingredientIndex, metrics?.liquid]);

  const tags = useMemo(() => {
    if (!recipe) return [];
    const set = new Set<string>(recipe.aromaTags ?? []);
    for (const line of recipe.lines) {
      const ing = ingredientIndex.get(line.ingredientId);
      for (const t of ing?.aromaTags ?? []) set.add(t);
    }
    return [...set];
  }, [recipe, ingredientIndex]);

  const familyGroup = useMemo(() => {
    if (!recipe) return null;
    return familyIndex.get(resolveRecipeFamilyId(recipe)) ?? null;
  }, [recipe, familyIndex]);

  const familyVariants = familyGroup?.variants ?? (recipe ? [recipe] : []);
  const parentRecipe =
    recipe?.parentRecipeId ? (recipeIndex.get(recipe.parentRecipeId) ?? null) : null;

  if (!recipe || !selectedRecipeId) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        <BackBar label={backLabel} onBack={onBack} />
        <ScreenEmpty
          title={tr('配方不存在或已删除', 'Recipe Not Found')}
          hint={tr('返回配方库重新选择。', 'Return to the recipe library to select another.')}
          icon="◈"
        />
      </View>
    );
  }

  const isSop = recipe.isHomemadeComponent === true;
  const category = categories.find((cat) => cat.id === recipe.categoryId);
  const liquid = metrics?.liquid ?? null;
  const balance = metrics?.balance ?? null;
  const verdict: BalanceVerdict = balance?.verdict ?? 'balanced';
  const verdictColor = verdictColors[verdict];
  const sugarAcidRatio =
    balance && Number.isFinite(balance.sugarAcidRatio) && (liquid?.ta ?? 0) > 0.05
      ? balance.sugarAcidRatio
      : null;

  const sopSteps: readonly SopStep[] =
    recipe.structuredSteps && recipe.structuredSteps.length > 0
      ? recipe.structuredSteps
      : (recipe.steps ?? []).map((title, idx) => ({ stepOrder: idx + 1, title }));
  const sopComps = recipe.prepComponents ?? [];

  const handleEdit = (target: Recipe): void => {
    recipeAccess.select(target.id);
    onOpenEditor();
  };

  const handleBatch = (target: Recipe): void => {
    recipeAccess.select(target.id);
    onOpenBatch();
  };

  const handleDuplicate = async (target: Recipe): Promise<void> => {
    const copy = await recipeAccess.duplicate(target.id);
    if (copy) {
      recipeAccess.select(copy.id);
    }
  };

  const handleAssignCategory = async (target: Recipe, categoryId: string | null): Promise<void> => {
    await recipeAccess.assignCategory(target.id, categoryId);
  };

  const handleDelete = async (target: Recipe): Promise<void> => {
    await recipeAccess.remove(target.id);
    onDeleted();
  };

  const handleConfirmFork = async (input: ForkRecipeInput): Promise<void> => {
    const created = await recipeAccess.fork(recipe.id, input);
    if (created) {
      setForkOpen(false);
      recipeAccess.select(created.id);
      onOpenEditor();
    }
  };

  const handleOpenCompare = (): void => {
    const siblingBase =
      (parentRecipe && parentRecipe.id !== recipe.id ? parentRecipe.id : undefined) ??
      (familyGroup && familyGroup.canonical.id !== recipe.id
        ? familyGroup.canonical.id
        : undefined) ??
      familyVariants.find((v) => v.id !== recipe.id)?.id;
    onOpenCompare(siblingBase, recipe.id);
  };

  const versionLabel = resolveVersionLabel(recipe, locale);
  const variantType = resolveVariantType(recipe);
  const isMultiVersion = familyVariants.length > 1;
  const bilingualTitle = splitBilingualRecipeName(recipe.name, locale);
  const displayNotes = getRecipeNotesDisplay(recipe.notes, locale);

  return (
    <View className="flex-1 bg-bg">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: 32,
          gap: 14,
        }}
      >
        <BackBar
          label={backLabel}
          title={bilingualTitle.primary}
          onBack={onBack}
          right={
            <PressableRow
              onPress={() => setSheetOpen(true)}
              testID="detail-actions-button"
              accessibilityRole="button"
              accessibilityLabel={tr('打开配方操作面板', 'Open recipe actions')}
              className="h-12 min-w-[48px] shrink-0 flex-row items-center justify-center rounded-xl border border-line bg-surface px-3"
            >
              <Text className="text-[13px] font-bold text-soft" numberOfLines={1}>
                {tr('⋯ 操作', '⋯ Actions')}
              </Text>
            </PressableRow>
          }
        />

        {/* 标题与元信息（成品配方头部集成参数化矢量酒液缩略图） */}
        <View className="flex-row items-start gap-3">
          {!isSop && visualSpec ? (
            <View className="h-[88px] w-[78px] shrink-0 items-center justify-center rounded-2xl border border-line bg-surface">
              <CocktailGlassThumbnail
                spec={visualSpec}
                size={72}
                testID="detail-cocktail-thumbnail"
              />
            </View>
          ) : null}

          <View className="min-w-0 flex-1 gap-1">
            <Eyebrow>{isSop ? 'Homemade Component · SOP' : 'Liquid Engine · Recipe'}</Eyebrow>
            <Text className="text-[22px] font-bold tracking-tight text-ink" numberOfLines={2}>
              {bilingualTitle.primary}
            </Text>
            {bilingualTitle.secondary ? (
              <Text className="text-[13px] font-medium text-muted" numberOfLines={1}>
                {bilingualTitle.secondary}
              </Text>
            ) : null}
            <View className="mt-1 flex-row flex-wrap items-center gap-1.5">
              <View className="max-w-full rounded-md border border-accent/45 bg-accent/12 px-2 py-0.5">
                <Text className="text-[10px] font-bold text-accent" numberOfLines={1}>
                  {versionLabel} · {getVariantTypeLabel(variantType, locale, true)}
                </Text>
              </View>
              {recipe.isCanonical === true && isMultiVersion ? (
                <View className="shrink-0 rounded-md border border-too-sweet/45 bg-too-sweet/12 px-2 py-0.5">
                  <Text className="text-[10px] font-bold text-too-sweet">{tr('主版本', 'Canonical')}</Text>
                </View>
              ) : null}
              {category ? <DetailChip>{getCategoryDisplayName(category, locale)}</DetailChip> : null}
              {isSop ? (
                <>
                  <DetailChip>{tr('自制原料 SOP', 'Homemade SOP')}</DetailChip>
                  <DetailChip>{tr(`${sopComps.length} 项成分`, `${sopComps.length} items`)}</DetailChip>
                  <DetailChip>{tr(`${sopSteps.length} 步工序`, `${sopSteps.length} steps`)}</DetailChip>
                </>
              ) : (
                <>
                  <DetailChip>{getTechniqueLabel(recipe.technique, locale)}</DetailChip>
                  <DetailChip>
                    {tr(`融水 ${(dilution * 100).toFixed(1)}%`, `Dilution ${(dilution * 100).toFixed(1)}%`)}
                  </DetailChip>
                  <DetailChip>
                    {liquid
                      ? tr(`成品 ${Math.round(liquid.finalVolumeMl)} ml`, `Yield ${Math.round(liquid.finalVolumeMl)} ml`)
                      : tr('待投料', 'Empty')}
                  </DetailChip>
                  {visualSpec ? (
                    <DetailChip>
                      {recipe.glassware?.trim() || getGlasswareLabel(visualSpec.glasswareShape, locale)}
                    </DetailChip>
                  ) : null}
                  {recipe.clarificationMethod ? (
                    <DetailChip>{getModernTechniqueLabel(recipe.clarificationMethod, locale)}</DetailChip>
                  ) : null}
                </>
              )}
            </View>
          </View>
        </View>

        {/* 多版本谱系、一键 Fork 与双版本 Diff 入口 */}
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Eyebrow>{tr('Version Lineage · 版本谱系', 'Version Lineage')}</Eyebrow>
              <Text className="text-[12px] text-muted" numberOfLines={2}>
                {isMultiVersion
                  ? tr(
                      `同家族共 ${familyVariants.length} 个版本，点选可快速切换`,
                      `${familyVariants.length} variants in this family — tap to switch`,
                    )
                  : tr(
                      '单版本酒款，可一键 Fork 派生店版 / 实验 / 预调版本',
                      'Single variant — fork to create House, Experiment, or Batch riffs',
                    )}
              </Text>
            </View>
            {isMultiVersion && recipe.isCanonical !== true ? (
              <PressableRow
                onPress={() => void recipeAccess.setCanonical(recipe.id)}
                testID="detail-set-canonical"
                accessibilityRole="button"
                className="min-h-[48px] shrink-0 items-center justify-center rounded-xl border border-too-sweet/40 bg-too-sweet/10 px-3"
              >
                <Text className="text-[11px] font-semibold text-too-sweet" numberOfLines={1}>
                  {tr('设为主版本', 'Set Canonical')}
                </Text>
              </PressableRow>
            ) : null}
          </View>

          {parentRecipe ? (
            <PressableRow
              onPress={() => recipeAccess.select(parentRecipe.id)}
              accessibilityRole="button"
              className="min-h-[48px] flex-row items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3"
            >
              <Text className="min-w-0 flex-1 text-[11px] text-muted" numberOfLines={1}>
                {tr('派生自：', 'Forked from: ')}
                {splitBilingualRecipeName(parentRecipe.name, locale).primary} ·{' '}
                {resolveVersionLabel(parentRecipe, locale)}
              </Text>
              <Text className="shrink-0 text-[11px] font-semibold text-accent">
                {tr('查看父版 →', 'Parent →')}
              </Text>
            </PressableRow>
          ) : null}

          {isMultiVersion ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingRight: 4 }}
            >
              {familyVariants.map((v) => {
                const active = v.id === recipe.id;
                const vLabel = resolveVersionLabel(v, locale);
                const vTypeShort = getVariantTypeLabel(resolveVariantType(v), locale, true);
                return (
                  <PressableRow
                    key={v.id}
                    onPress={() => recipeAccess.select(v.id)}
                    testID={`lineage-switch-${v.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className={cx(
                      'min-h-[48px] max-w-[240px] shrink-0 flex-row items-center gap-1.5 rounded-xl border px-3 py-2',
                      active
                        ? 'border-accent/65 bg-accent/12'
                        : 'border-line bg-surface-2',
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cx('min-w-0 shrink text-[12px] font-bold', active ? 'text-accent' : 'text-soft')}
                    >
                      {vLabel}
                    </Text>
                    <Text className="shrink-0 text-[10px] text-dim">{vTypeShort}</Text>
                    {v.isCanonical === true ? (
                      <Text className="shrink-0 text-[10px] font-bold text-too-sweet">★</Text>
                    ) : null}
                  </PressableRow>
                );
              })}
            </ScrollView>
          ) : null}

          <View className="flex-row gap-2">
            <PressableRow
              onPress={() => setForkOpen(true)}
              testID="detail-fork-recipe"
              accessibilityRole="button"
              accessibilityLabel={tr('Fork 派生新版本', 'Fork new variant')}
              className="min-h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-xl border border-too-sweet/45 bg-too-sweet/10 px-2.5"
            >
              <Text className="text-[12px] font-bold text-too-sweet" numberOfLines={1}>
                {tr('⑂ Fork 派生', '⑂ Fork Variant')}
              </Text>
            </PressableRow>

            {isMultiVersion ? (
              <PressableRow
                onPress={handleOpenCompare}
                testID="detail-compare-recipe"
                accessibilityRole="button"
                accessibilityLabel={tr('同家族版本对比 Diff', 'Compare family variants')}
                className="min-h-[48px] min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-xl border border-accent/45 bg-accent/10 px-2.5"
              >
                <Text className="text-[12px] font-bold text-accent" numberOfLines={1}>
                  {tr('⇄ 版本对比 Diff', '⇄ Compare Diff')}
                </Text>
              </PressableRow>
            ) : null}
          </View>
        </GlassCard>

        {isSop ? (
          <>
            {/* 自制 SOP 工艺规格 */}
            <GlassCard className="gap-3">
              <Eyebrow>{tr('工艺规格', 'Prep Specifications')}</Eyebrow>
              <View className="flex-row gap-3">
                <View className="flex-1 rounded-xl border border-veil/10 bg-veil/[0.03] p-3">
                  <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                    {tr('产出量', 'Batch Yield')}
                  </Text>
                  <Mono className="mt-1 text-[20px] font-semibold text-accent">
                    {recipe.yieldMl ? `${recipe.yieldMl} ml` : tr('未设定', 'Unset')}
                  </Mono>
                </View>
                <View className="flex-1 rounded-xl border border-veil/10 bg-veil/[0.03] p-3">
                  <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                    {tr('保质期', 'Shelf Life')}
                  </Text>
                  <Mono className="mt-1 text-[20px] font-semibold text-ink">
                    {recipe.shelfLifeDays
                      ? tr(`${recipe.shelfLifeDays} 天`, `${recipe.shelfLifeDays} days`)
                      : tr('未设定', 'Unset')}
                  </Mono>
                </View>
              </View>
              {recipe.storageCondition ? (
                <View className="rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 py-2.5">
                  <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                    {tr('储存要求', 'Storage')}
                  </Text>
                  <Text className="mt-1 text-[13px] text-soft">{recipe.storageCondition}</Text>
                </View>
              ) : null}
            </GlassCard>

            {/* 自制 SOP 成分 */}
            <GlassCard className="gap-3">
              <Eyebrow>
                {tr(`成分 · ${sopComps.length} 项`, `Prep Components · ${sopComps.length}`)}
              </Eyebrow>
              <DashedLine />
              {sopComps.length === 0 ? (
                <Text className="text-[12px] text-dim">
                  {tr('暂无成分，点下方「编辑成分与工序」补充。', 'No components yet — tap Edit below to add.')}
                </Text>
              ) : (
                sopComps.map((comp, idx) => {
                  const ing = ingredientIndex.get(comp.ingredientId);
                  const amountText =
                    comp.massG !== undefined ? `${comp.massG} g` : `${comp.volumeMl ?? 0} ml`;
                  const compNote = getLineNoteDisplay(comp.note, locale);
                  return (
                    <View
                      key={`${comp.ingredientId}-${idx}`}
                      className="flex-row items-center justify-between gap-3 border-b border-veil/5 py-2 last:border-b-0"
                    >
                      <View className="flex-1 gap-0.5">
                        <Text className="text-[15px] font-semibold text-ink">
                          {ing
                            ? getIngredientName(ing, locale)
                            : tr(`缺失原料 (${comp.ingredientId})`, `Missing (${comp.ingredientId})`)}
                        </Text>
                        <Text className="text-[10px] text-dim">
                          {ing ? getCategoryLabel(ing.category, locale) : tr('原料已删除', 'Deleted')}
                          {compNote ? ` · ${compNote}` : ''}
                        </Text>
                      </View>
                      <Mono className="text-[16px] font-bold text-accent">{amountText}</Mono>
                    </View>
                  );
                })
              )}
            </GlassCard>

            {/* 自制 SOP 工序 */}
            <GlassCard className="gap-3">
              <Eyebrow>
                {tr(`制作工序 · ${sopSteps.length} 步`, `Procedure · ${sopSteps.length} Steps`)}
              </Eyebrow>
              <DashedLine />
              {sopSteps.length === 0 ? (
                <Text className="text-[12px] text-dim">{tr('暂无工序步骤。', 'No procedure steps.')}</Text>
              ) : (
                sopSteps.map((st, idx) => (
                  <View
                    key={`detail-step-${idx}`}
                    className="gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] p-3.5"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-[12px] font-bold text-accent">
                        {tr(`第 ${idx + 1} 步`, `Step ${idx + 1}`)}
                      </Text>
                      {st.techniqueType ? (
                        <Text className="text-[11px] font-semibold text-spirit-forward">
                          {getModernTechniqueLabel(st.techniqueType, locale)}
                        </Text>
                      ) : null}
                    </View>
                    <Text className="text-[14px] leading-5 text-ink">
                      {st.title ? getSopStepDisplay(st.title, locale) : tr('（未填写步骤说明）', '(No step description)')}
                    </Text>
                    {st.criticalParams ? (
                      <View className="flex-row flex-wrap gap-2">
                        {st.criticalParams.temperatureCelsius !== undefined ? (
                          <DetailChip>{st.criticalParams.temperatureCelsius} ℃</DetailChip>
                        ) : null}
                        {st.criticalParams.durationSeconds !== undefined ? (
                          <DetailChip>{formatDuration(st.criticalParams.durationSeconds, locale)}</DetailChip>
                        ) : null}
                        {st.criticalParams.pressureBar !== undefined ? (
                          <DetailChip>{st.criticalParams.pressureBar} bar</DetailChip>
                        ) : null}
                        {st.criticalParams.rpm !== undefined ? (
                          <DetailChip>{st.criticalParams.rpm} RPM</DetailChip>
                        ) : null}
                      </View>
                    ) : null}
                    {st.filtrationSpec ? (
                      <Text className="text-[11px] text-muted">
                        {tr('过滤标准：', 'Filtration: ')}
                        {st.filtrationSpec}
                      </Text>
                    ) : null}
                  </View>
                ))
              )}
            </GlassCard>
          </>
        ) : (
          <>
            {/* 成品配方理化指标 */}
            <GlassCard className="gap-4">
              <Eyebrow>{tr('Liquid Balance · 理化平衡', 'Liquid Balance')}</Eyebrow>
              <View className="flex-row items-stretch">
                <MetricBlock label="ABV" value={fmt(liquid?.abv ?? 0, 1)} unit="%" accent />
                <View className="mx-3 w-px bg-veil/10" />
                <MetricBlock label="Brix" value={fmt(liquid?.brix ?? 0, 1)} unit="%" />
                <View className="mx-3 w-px bg-veil/10" />
                <MetricBlock label="TA" value={fmt(liquid?.ta ?? 0, 2)} unit="%" />
              </View>

              {balance ? (
                <View
                  className="flex-row items-center justify-between rounded-xl border px-3 py-2.5"
                  style={{ borderColor: `${verdictColor}55`, backgroundColor: `${verdictColor}14` }}
                >
                  <View className="flex-row items-center gap-2">
                    <View
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: verdictColor }}
                    />
                    <Text className="text-[12px] font-bold" style={{ color: verdictColor }}>
                      {BALANCE_VERDICT_LABELS_EN[verdict]}
                    </Text>
                    {!isEn ? (
                      <Text className="text-[10px]" style={{ color: `${verdictColor}AA` }}>
                        {BALANCE_VERDICT_LABELS_ZH[verdict].split(' ')[0] ?? ''}
                      </Text>
                    ) : null}
                  </View>
                  <Mono className="text-[14px] font-semibold" style={{ color: verdictColor }}>
                    {balance.balanceScore.toFixed(0)}/100
                  </Mono>
                </View>
              ) : null}

              {sugarAcidRatio !== null ? (
                <View className="flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2">
                  <Text className="text-[11px] text-muted">
                    {tr('糖酸比 Brix / TA', 'Sugar / Acid Ratio (Brix / TA)')}
                  </Text>
                  <Mono className="text-[13px] font-semibold text-ink">
                    {fmt(sugarAcidRatio, 2)}
                  </Mono>
                </View>
              ) : null}

              {balance?.advice ? (
                <Text className="text-[12px] leading-5 text-muted">{balance.advice}</Text>
              ) : null}

              {liquid?.curdlingRisk ? (
                <View className="gap-1.5 rounded-xl border border-too-sour/60 bg-too-sour/[0.12] p-3">
                  <Text className="text-[12px] font-bold text-too-sour">
                    {tr('⚠ 感官絮凝风险警报', '⚠ Curdling Risk Alert')}
                  </Text>
                  <Text className="text-[11px] leading-5 text-ink">{liquid.curdlingReason}</Text>
                </View>
              ) : null}

              {liquid?.physicsAccuracy ? (
                <PhysicsAccuracyBanner
                  profile={liquid.physicsAccuracy}
                  testID="detail-physics-accuracy"
                />
              ) : null}
            </GlassCard>

            {/* 投料明细 */}
            <GlassCard className="gap-3">
              <Eyebrow>
                {tr(`原料配比 · ${recipe.lines.length} 行`, `Spec · ${recipe.lines.length} Ingredients`)}
              </Eyebrow>
              <DashedLine />
              {recipe.lines.length === 0 ? (
                <Text className="text-[12px] text-dim">
                  {tr('还没有投料，点下方「编辑配方」添加原料。', 'No ingredients yet — tap Edit Recipe below.')}
                </Text>
              ) : (
                recipe.lines.map((line, idx) => {
                  const ing = ingredientIndex.get(line.ingredientId);
                  const grams = ing ? line.volumeMl * ing.density : null;
                  const lineNote = getLineNoteDisplay(line.note, locale);
                  return (
                    <View
                      key={`${line.ingredientId}-${idx}`}
                      className="flex-row items-center justify-between gap-3 border-b border-veil/5 py-2 last:border-b-0"
                    >
                      <View className="flex-1 gap-0.5">
                        <Text className="text-[15px] font-semibold text-ink">
                          {ing
                            ? getIngredientName(ing, locale)
                            : tr(`缺失原料 (${line.ingredientId})`, `Missing (${line.ingredientId})`)}
                        </Text>
                        <Text className="text-[10px] text-dim">
                          {ing
                            ? `${getCategoryLabel(ing.category, locale)} · ${ing.abv}% ABV`
                            : tr('原料已删除', 'Deleted')}
                          {lineNote ? ` · ${lineNote}` : ''}
                        </Text>
                      </View>
                      <View className="items-end">
                        <Mono className="text-[15px] font-bold text-accent">
                          {line.volumeMl.toFixed(1)} ml
                        </Mono>
                        {grams !== null ? (
                          <Mono className="text-[11px] text-muted">{grams.toFixed(1)} g</Mono>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}

              {liquid ? (
                <>
                  <DashedLine />
                  <View className="gap-1.5">
                    <SummaryRow label={tr('原液总量', 'Raw Volume')} value={`${liquid.rawVolumeMl.toFixed(1)} ml`} />
                    <SummaryRow label={tr('融水加入', 'Dilution Water')} value={`${liquid.dilutionWaterMl.toFixed(1)} ml`} />
                    <SummaryRow label={tr('成品总量', 'Final Volume')} value={`${liquid.finalVolumeMl.toFixed(1)} ml`} />
                    <SummaryRow
                      label={tr('成品重量', 'Final Weight')}
                      value={`${liquid.finalWeightG.toFixed(1)} g`}
                      highlight
                    />
                  </View>
                </>
              ) : null}
            </GlassCard>
          </>
        )}

        {/* 风味标签 */}
        {tags.length > 0 ? (
          <GlassCard className="gap-3">
            <Eyebrow>{tr('风味标签', 'Aroma Tags')}</Eyebrow>
            <View className="flex-row flex-wrap gap-2">
              {tags.map((tag) => {
                const def = registry.get(tag);
                const color = def ? familyColor(def.family) : c.dim;
                return (
                  <View
                    key={tag}
                    className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
                    style={{ borderColor: `${color}55`, backgroundColor: `${color}14` }}
                  >
                    <Text className="text-[11px] font-semibold" style={{ color }}>
                      {isEn ? (def?.en ?? tag) : (def?.zh ?? tag)}
                    </Text>
                    {!isEn && def ? <Text className="text-[10px] text-dim">{def.en}</Text> : null}
                  </View>
                );
              })}
            </View>
          </GlassCard>
        ) : null}

        {displayNotes ? (
          <GlassCard className="gap-2">
            <Eyebrow>{tr('备注', 'Notes')}</Eyebrow>
            <Text className="text-[13px] leading-5 text-soft">{displayNotes}</Text>
          </GlassCard>
        ) : null}
      </ScrollView>

      {/* 单手拇指置底操作区（48dp+ 热区，>= 8dp 间距，360px 防溢出） */}
      <View className="flex-row gap-2 border-t border-line bg-surface px-4 py-3">
        {isSop ? (
          <>
            <PressableRow
              onPress={() => handleEdit(recipe)}
              testID="detail-open-editor"
              accessibilityRole="button"
              className="min-h-[52px] min-w-0 flex-1 items-center justify-center rounded-xl bg-accent px-3"
            >
              <Text className="text-[14px] font-bold text-on-accent" numberOfLines={1}>
                {tr('✎ 编辑成分与工序', '✎ Edit Prep & Steps')}
              </Text>
            </PressableRow>
            <PressableRow
              onPress={() => setSheetOpen(true)}
              testID="detail-more-actions"
              accessibilityRole="button"
              accessibilityLabel={tr('更多操作', 'More actions')}
              className="min-h-[52px] min-w-[96px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 px-3"
            >
              <Text className="text-[13px] font-semibold text-soft" numberOfLines={1}>
                {tr('⋯ 更多', '⋯ More')}
              </Text>
            </PressableRow>
          </>
        ) : (
          <>
            <PressableRow
              onPress={() => {
                if (recipe.lines.length === 0) return;
                handleBatch(recipe);
              }}
              disabled={recipe.lines.length === 0}
              testID="detail-open-batch"
              accessibilityRole="button"
              className={cx(
                'min-h-[52px] min-w-0 flex-1 items-center justify-center rounded-xl bg-accent px-2.5',
                recipe.lines.length === 0 && 'opacity-45',
              )}
            >
              <Text className="text-[13px] font-bold text-on-accent" numberOfLines={1}>
                {tr('⊞ 备料预调', '⊞ Pre-batch')}
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => handleEdit(recipe)}
              testID="detail-open-editor"
              accessibilityRole="button"
              className="min-h-[52px] min-w-0 flex-1 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-2.5"
            >
              <Text className="text-[13px] font-bold text-accent" numberOfLines={1}>
                {tr('✎ 编辑配方', '✎ Edit Recipe')}
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => setSheetOpen(true)}
              testID="detail-more-actions"
              accessibilityRole="button"
              accessibilityLabel={tr('更多操作', 'More actions')}
              className="min-h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2"
            >
              <Text className="text-[16px] font-bold text-soft">⋯</Text>
            </PressableRow>
          </>
        )}
      </View>

      <RecipeActionSheet
        recipe={recipe}
        visible={sheetOpen}
        categories={categories}
        onClose={() => setSheetOpen(false)}
        onEdit={handleEdit}
        onBatch={handleBatch}
        onFork={() => setForkOpen(true)}
        onDuplicate={handleDuplicate}
        onAssignCategory={handleAssignCategory}
        onDelete={handleDelete}
      />

      <ForkRecipeModal
        parentRecipe={recipe}
        familyVariants={familyVariants}
        visible={forkOpen}
        onClose={() => setForkOpen(false)}
        onConfirm={handleConfirmFork}
      />
    </View>
  );
}

function DetailChip({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <View className="max-w-full rounded-md border border-line bg-surface-2 px-2 py-0.5">
      <Text className="text-[10px] text-muted" numberOfLines={1} style={TABULAR_NUMS_STYLE}>
        {children}
      </Text>
    </View>
  );
}

function MetricBlock({
  label,
  value,
  unit,
  accent = false,
}: {
  label: string;
  value: string;
  unit: string;
  accent?: boolean;
}): React.JSX.Element {
  return (
    <View className="min-w-0 flex-1 gap-1">
      <View className="min-w-0 flex-row items-baseline gap-0.5">
        <Mono
          numberOfLines={1}
          adjustsFontSizeToFit
          className={cx(
            'min-w-0 shrink text-[22px] font-semibold tracking-tight',
            accent ? 'text-accent' : 'text-ink',
          )}
        >
          {value}
        </Mono>
        <Mono className="shrink-0 text-[11px] text-dim">{unit}</Mono>
      </View>
      <Text className="text-[10px] font-semibold uppercase tracking-[1.4px] text-dim" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function SummaryRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}): React.JSX.Element {
  return (
    <View className="flex-row items-center justify-between py-1">
      <Text className="text-[11px] text-muted">{label}</Text>
      <Mono className={cx('text-[12px]', highlight ? 'font-semibold text-accent' : 'text-ink')}>
        {value}
      </Mono>
    </View>
  );
}
