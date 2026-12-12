/**
 * RecipeCompareScreen —— 同酒款家族双版本理化 Diff 对比页（OLED 暗光规范）。
 *
 * 严格遵循规范：
 *   1. 不在 UI 层写任何理化算式，全部通过 `@liquid/core` 的 `diffRecipes()` 与 `@liquid/state` 获取。
 *   2. 正负差值使用清晰语义色标注（正增：薄荷青/翠绿 balanced；负减：玫红 tooSour；修改：琥珀金 tooSweet）。
 *   3. 所有数字使用 `Mono`（tabular-nums），所有按钮热区 >= 48dp，间距 >= 8dp。
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type {
  PrepComponentDiff,
  Recipe,
  RecipeLineDiff,
} from '@liquid/types';
import {
  BALANCE_VERDICT_LABELS_ZH,
  MODERN_TECHNIQUE_LABELS_ZH,
  RECIPE_VARIANT_LABELS_ZH,
  TECHNIQUE_LABELS_ZH,
} from '@liquid/types';
import {
  diffRecipes,
  resolveRecipeFamilyId,
  resolveVariantType,
  resolveVersionLabel,
} from '@liquid/core';
import {
  selectIngredientIndex,
  selectRecipeFamilyIndex,
  selectRecipeIndex,
  selectTagRegistry,
  useLiquidStore,
} from '@liquid/state';
import { BackBar } from '../ui/BackBar';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  ScreenEmpty,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';

const EMPTY_VARIANTS: readonly Recipe[] = [];

function formatSigned(delta: number, digits = 1, unit = ''): string {
  if (!Number.isFinite(delta)) return '—';
  const rounded = Number(delta.toFixed(digits));
  if (Math.abs(rounded) < Math.pow(10, -(digits + 1))) {
    return `0${digits > 0 ? `.${'0'.repeat(digits)}` : ''}${unit}`;
  }
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(digits)}${unit}`;
}

export function RecipeCompareScreen({
  backLabel,
  onBack,
  initialBaseId,
  initialTargetId,
  onRegisterBack,
}: {
  backLabel: string;
  onBack: () => void;
  initialBaseId?: string | null;
  initialTargetId?: string | null;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const c = useThemeColors();
  const selectedRecipeId = useLiquidStore((s) => s.selectedRecipeId);
  const recipeIndex = useLiquidStore(selectRecipeIndex);
  const familyIndex = useLiquidStore(selectRecipeFamilyIndex);
  const ingredientIndex = useLiquidStore(selectIngredientIndex);
  const tagRegistry = useLiquidStore(selectTagRegistry);

  const anchorRecipe = useMemo(() => {
    const id = initialTargetId ?? initialBaseId ?? selectedRecipeId;
    return id ? (recipeIndex.get(id) ?? null) : null;
  }, [initialBaseId, initialTargetId, selectedRecipeId, recipeIndex]);

  const familyGroup = useMemo(() => {
    if (!anchorRecipe) return null;
    return familyIndex.get(resolveRecipeFamilyId(anchorRecipe)) ?? null;
  }, [anchorRecipe, familyIndex]);

  const variants: readonly Recipe[] = familyGroup?.variants ?? EMPTY_VARIANTS;

  const [baseId, setBaseId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(null);
    return () => onRegisterBack(null);
  }, [onRegisterBack]);

  useEffect(() => {
    if (variants.length === 0) {
      setBaseId(null);
      setTargetId(null);
      return;
    }

    const validIds = new Set(variants.map((v) => v.id));
    let nextTarget =
      initialTargetId && validIds.has(initialTargetId)
        ? initialTargetId
        : selectedRecipeId && validIds.has(selectedRecipeId)
          ? selectedRecipeId
          : variants[variants.length - 1]!.id;

    let nextBase =
      initialBaseId && validIds.has(initialBaseId) && initialBaseId !== nextTarget
        ? initialBaseId
        : (() => {
            const targetObj = variants.find((v) => v.id === nextTarget);
            if (targetObj?.parentRecipeId && validIds.has(targetObj.parentRecipeId)) {
              return targetObj.parentRecipeId;
            }
            const canonical = familyGroup?.canonical;
            if (canonical && canonical.id !== nextTarget) {
              return canonical.id;
            }
            return variants.find((v) => v.id !== nextTarget)?.id ?? nextTarget;
          })();

    if (nextBase === nextTarget && variants.length > 1) {
      nextTarget = variants.find((v) => v.id !== nextBase)?.id ?? nextBase;
    }

    setBaseId(nextBase);
    setTargetId(nextTarget);
  }, [variants, familyGroup?.canonical, initialBaseId, initialTargetId, selectedRecipeId]);

  const baseRecipe = baseId ? (recipeIndex.get(baseId) ?? null) : null;
  const targetRecipe = targetId ? (recipeIndex.get(targetId) ?? null) : null;

  const diff = useMemo(() => {
    if (!baseRecipe || !targetRecipe) return null;
    return diffRecipes(baseRecipe, targetRecipe, {
      ingredientIndex,
      recipesById: recipeIndex,
    });
  }, [baseRecipe, targetRecipe, ingredientIndex, recipeIndex]);

  const deltaColor = (delta: number): string => {
    if (!Number.isFinite(delta) || Math.abs(delta) < 1e-6) return c.dim;
    return delta > 0 ? c.balanced : c.tooSour;
  };

  if (!anchorRecipe || !familyGroup) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        <BackBar label={backLabel} onBack={onBack} />
        <ScreenEmpty title="未找到可对比的配方家族" hint="返回配方详情后重新选择。" icon="⇄" />
      </View>
    );
  }

  if (variants.length < 2 || !baseRecipe || !targetRecipe || !diff) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        <BackBar label={backLabel} title={anchorRecipe.name} onBack={onBack} />
        <ScreenEmpty
          title="当前酒款仅有 1 个版本"
          hint="在配方详情页点「Fork 派生新版本」后，即可在此直观对比配比与理化差值。"
          icon="⑂"
        />
      </View>
    );
  }

  const swapVersions = (): void => {
    setBaseId(targetRecipe.id);
    setTargetId(baseRecipe.id);
  };

  const metrics = diff.metrics;

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 14 }}
    >
      <BackBar
        label={backLabel}
        title="版本对比 Diff"
        onBack={onBack}
        right={
          <PressableRow
            onPress={swapVersions}
            testID="compare-swap-versions"
            accessibilityRole="button"
            accessibilityLabel="互换基准版本与对比版本"
            className="h-12 min-w-[72px] shrink-0 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-3"
          >
            <Text className="text-[12px] font-bold text-accent" numberOfLines={1}>
              ⇄ 互换
            </Text>
          </PressableRow>
        }
      />

      {/* 顶部版本选择器 */}
      <GlassCard className="gap-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 gap-0.5">
            <Eyebrow>Version Comparison · 同家族对比</Eyebrow>
            <Text className="text-[18px] font-bold text-ink" numberOfLines={1}>
              {familyGroup.canonical.name}
            </Text>
          </View>
          <View className="shrink-0 rounded-md border border-accent/40 bg-accent/10 px-2 py-1">
            <Mono className="text-[11px] font-semibold text-accent">
              {variants.length} 版
            </Mono>
          </View>
        </View>

        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-dim">基准版本（Base）</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingRight: 4 }}
          >
            {variants.map((v) => {
              const active = v.id === baseRecipe.id;
              return (
                <PressableRow
                  key={`base-${v.id}`}
                  onPress={() => setBaseId(v.id)}
                  testID={`compare-base-${v.id}`}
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
                    {resolveVersionLabel(v)}
                  </Text>
                  <Text className="shrink-0 text-[10px] text-dim">
                    {RECIPE_VARIANT_LABELS_ZH[resolveVariantType(v)].split(' ')[0]}
                  </Text>
                </PressableRow>
              );
            })}
          </ScrollView>
        </View>

        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-dim">对比版本（Target）</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingRight: 4 }}
          >
            {variants.map((v) => {
              const active = v.id === targetRecipe.id;
              return (
                <PressableRow
                  key={`target-${v.id}`}
                  onPress={() => setTargetId(v.id)}
                  testID={`compare-target-${v.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={cx(
                    'min-h-[48px] max-w-[240px] shrink-0 flex-row items-center gap-1.5 rounded-xl border px-3 py-2',
                    active
                      ? 'border-too-sweet/65 bg-too-sweet/12'
                      : 'border-line bg-surface-2',
                  )}
                >
                  <Text
                    numberOfLines={1}
                    className={cx(
                      'min-w-0 shrink text-[12px] font-bold',
                      active ? 'text-too-sweet' : 'text-soft',
                    )}
                  >
                    {resolveVersionLabel(v)}
                  </Text>
                  <Text className="shrink-0 text-[10px] text-dim">
                    {RECIPE_VARIANT_LABELS_ZH[resolveVariantType(v)].split(' ')[0]}
                  </Text>
                </PressableRow>
              );
            })}
          </ScrollView>
        </View>

        <View className="flex-row items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <Text className="min-w-0 flex-1 text-[11px] font-semibold text-accent" numberOfLines={1}>
            {diff.baseVersionLabel}
          </Text>
          <Text className="shrink-0 text-[11px] text-dim">→</Text>
          <Text className="min-w-0 flex-1 text-right text-[11px] font-semibold text-too-sweet" numberOfLines={1}>
            {diff.targetVersionLabel}
          </Text>
        </View>
      </GlassCard>

      {!diff.hasChanges ? (
        <GlassCard className="items-center gap-1.5 py-6">
          <Text className="text-[14px] font-bold text-ink">两版本配比与工艺完全一致</Text>
          <Text className="text-[11px] text-muted">
            修改目标版本的投料、技法或杯型后，这里将实时呈现变化量。
          </Text>
        </GlassCard>
      ) : null}

      {/* 理化指标差值 */}
      {metrics ? (
        <GlassCard className="gap-3.5">
          <Eyebrow>Physicochemical Delta · 理化差值</Eyebrow>
          <View className="flex-row flex-wrap gap-2.5">
            <DeltaMetricCard
              label="ΔABV"
              baseText={`${metrics.abv.base.toFixed(1)}%`}
              targetText={`${metrics.abv.target.toFixed(1)}%`}
              deltaText={formatSigned(metrics.abv.delta, 2, '%')}
              color={deltaColor(metrics.abv.delta)}
            />
            <DeltaMetricCard
              label="ΔBrix 糖度"
              baseText={`${metrics.brix.base.toFixed(1)}°Bx`}
              targetText={`${metrics.brix.target.toFixed(1)}°Bx`}
              deltaText={formatSigned(metrics.brix.delta, 2, '°Bx')}
              color={deltaColor(metrics.brix.delta)}
            />
            <DeltaMetricCard
              label="ΔTA 酸度"
              baseText={`${metrics.ta.base.toFixed(2)}%`}
              targetText={`${metrics.ta.target.toFixed(2)}%`}
              deltaText={formatSigned(metrics.ta.delta, 3, '%')}
              color={deltaColor(metrics.ta.delta)}
            />
            <DeltaMetricCard
              label="Δ糖酸比"
              baseText={
                metrics.sugarAcidRatio.base !== null
                  ? metrics.sugarAcidRatio.base.toFixed(2)
                  : '—'
              }
              targetText={
                metrics.sugarAcidRatio.target !== null
                  ? metrics.sugarAcidRatio.target.toFixed(2)
                  : '—'
              }
              deltaText={
                metrics.sugarAcidRatio.delta !== null
                  ? formatSigned(metrics.sugarAcidRatio.delta, 2)
                  : '—'
              }
              color={
                metrics.sugarAcidRatio.delta !== null
                  ? deltaColor(metrics.sugarAcidRatio.delta)
                  : c.dim
              }
            />
            <DeltaMetricCard
              label="Δ成品容积"
              baseText={`${metrics.finalVolumeMl.base.toFixed(1)} ml`}
              targetText={`${metrics.finalVolumeMl.target.toFixed(1)} ml`}
              deltaText={formatSigned(metrics.finalVolumeMl.delta, 1, ' ml')}
              color={deltaColor(metrics.finalVolumeMl.delta)}
            />
            {metrics.balanceScore ? (
              <DeltaMetricCard
                label="Δ平衡分"
                baseText={`${metrics.balanceScore.base.toFixed(0)}`}
                targetText={`${metrics.balanceScore.target.toFixed(0)}`}
                deltaText={formatSigned(metrics.balanceScore.delta, 1, ' 分')}
                color={deltaColor(metrics.balanceScore.delta)}
              />
            ) : null}
          </View>

          {metrics.verdictChanged && metrics.baseVerdict && metrics.targetVerdict ? (
            <View className="flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 py-2.5">
              <Text className="text-[11px] text-muted">平衡判定变化</Text>
              <Text className="text-[12px] font-semibold text-ink">
                {BALANCE_VERDICT_LABELS_ZH[metrics.baseVerdict].split(' ')[0]} →{' '}
                {BALANCE_VERDICT_LABELS_ZH[metrics.targetVerdict].split(' ')[0]}
              </Text>
            </View>
          ) : null}

          {metrics.curdlingRiskChanged ? (
            <View
              className="rounded-xl border px-3.5 py-2.5"
              style={{
                borderColor: metrics.targetCurdlingRisk ? `${c.tooSour}77` : `${c.balanced}66`,
                backgroundColor: metrics.targetCurdlingRisk ? `${c.tooSour}18` : `${c.balanced}18`,
              }}
            >
              <Text
                className="text-[12px] font-bold"
                style={{ color: metrics.targetCurdlingRisk ? c.tooSour : c.balanced }}
              >
                {metrics.targetCurdlingRisk
                  ? '⚠ 目标版本引入了感官絮凝风险（高酸 + 未澄清乳制品）'
                  : '✓ 目标版本已解除感官絮凝风险'}
              </Text>
            </View>
          ) : null}
        </GlassCard>
      ) : null}

      {/* 原料配比变更清单 */}
      {diff.lines.length > 0 ? (
        <GlassCard className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Eyebrow>Ingredient Ratio Diff · 原料配比变化</Eyebrow>
            <View className="flex-row items-center gap-1.5">
              {diff.lineSummary.added > 0 ? (
                <SummaryBadge text={`+${diff.lineSummary.added} 新增`} color={c.balanced} />
              ) : null}
              {diff.lineSummary.removed > 0 ? (
                <SummaryBadge text={`-${diff.lineSummary.removed} 删除`} color={c.tooSour} />
              ) : null}
              {diff.lineSummary.changed > 0 ? (
                <SummaryBadge text={`~${diff.lineSummary.changed} 调整`} color={c.tooSweet} />
              ) : null}
            </View>
          </View>
          <DashedLine />
          <View className="gap-2">
            {diff.lines.map((line) => (
              <LineDiffRow key={line.ingredientId} line={line} />
            ))}
          </View>
        </GlassCard>
      ) : null}

      {/* 技法、杯型与工艺变化 */}
      <GlassCard className="gap-3">
        <Eyebrow>Technique & Glassware · 技法与杯型</Eyebrow>
        <DashedLine />
        <CompareFieldRow
          label="调制技法"
          baseVal={TECHNIQUE_LABELS_ZH[diff.technique.baseTechnique]}
          targetVal={TECHNIQUE_LABELS_ZH[diff.technique.targetTechnique]}
          changed={diff.technique.techniqueChanged}
        />
        <CompareFieldRow
          label="融水稀释率"
          baseVal={`${(diff.technique.baseDilutionRate * 100).toFixed(1)}%`}
          targetVal={`${(diff.technique.targetDilutionRate * 100).toFixed(1)}%`}
          deltaVal={formatSigned(diff.technique.deltaDilutionRate * 100, 1, '%')}
          deltaColor={deltaColor(diff.technique.deltaDilutionRate)}
          changed={diff.technique.dilutionChanged}
        />
        {diff.technique.baseIceType || diff.technique.targetIceType ? (
          <CompareFieldRow
            label="冰型"
            baseVal={diff.technique.baseIceType ?? '未设定'}
            targetVal={diff.technique.targetIceType ?? '未设定'}
            changed={diff.technique.iceTypeChanged}
          />
        ) : null}
        {diff.technique.baseClarificationMethod || diff.technique.targetClarificationMethod ? (
          <CompareFieldRow
            label="现代澄清 / 工艺"
            baseVal={
              diff.technique.baseClarificationMethod
                ? MODERN_TECHNIQUE_LABELS_ZH[diff.technique.baseClarificationMethod]
                : '无'
            }
            targetVal={
              diff.technique.targetClarificationMethod
                ? MODERN_TECHNIQUE_LABELS_ZH[diff.technique.targetClarificationMethod]
                : '无'
            }
            changed={diff.technique.clarificationChanged}
          />
        ) : null}
        <CompareFieldRow
          label="杯型"
          baseVal={diff.glassware.baseGlassware ?? '默认推断'}
          targetVal={diff.glassware.targetGlassware ?? '默认推断'}
          changed={diff.glassware.glasswareChanged}
        />
        {diff.glassware.baseGlasswareMl !== undefined ||
        diff.glassware.targetGlasswareMl !== undefined ? (
          <CompareFieldRow
            label="杯容量"
            baseVal={
              diff.glassware.baseGlasswareMl !== undefined
                ? `${diff.glassware.baseGlasswareMl} ml`
                : '未设定'
            }
            targetVal={
              diff.glassware.targetGlasswareMl !== undefined
                ? `${diff.glassware.targetGlasswareMl} ml`
                : '未设定'
            }
            deltaVal={
              diff.glassware.deltaGlasswareMl !== null
                ? formatSigned(diff.glassware.deltaGlasswareMl, 0, ' ml')
                : undefined
            }
            deltaColor={
              diff.glassware.deltaGlasswareMl !== null
                ? deltaColor(diff.glassware.deltaGlasswareMl)
                : undefined
            }
            changed={diff.glassware.glasswareMlChanged}
          />
        ) : null}
      </GlassCard>

      {/* 关联 Prep SOP 差异 */}
      {diff.sop.changed ||
      diff.sop.baseSopId !== undefined ||
      diff.sop.targetSopId !== undefined ||
      diff.sop.prepComponents.length > 0 ? (
        <GlassCard className="gap-3">
          <Eyebrow>Prep SOP Diff · 关联工艺 SOP 差异</Eyebrow>
          <DashedLine />
          {diff.sop.baseSopId !== undefined || diff.sop.targetSopId !== undefined ? (
            <CompareFieldRow
              label="关联 SOP"
              baseVal={diff.sop.baseSopName ?? diff.sop.baseSopId ?? '无'}
              targetVal={diff.sop.targetSopName ?? diff.sop.targetSopId ?? '无'}
              changed={diff.sop.sopIdChanged}
            />
          ) : null}
          {diff.sop.baseStepCount > 0 || diff.sop.targetStepCount > 0 ? (
            <CompareFieldRow
              label="工序步骤"
              baseVal={`${diff.sop.baseStepCount} 步`}
              targetVal={`${diff.sop.targetStepCount} 步`}
              deltaVal={
                diff.sop.stepsChanged
                  ? diff.sop.targetStepCount === diff.sop.baseStepCount
                    ? '内容有变更'
                    : formatSigned(diff.sop.targetStepCount - diff.sop.baseStepCount, 0, ' 步')
                  : undefined
              }
              deltaColor={c.tooSweet}
              changed={diff.sop.stepsChanged}
            />
          ) : null}
          {diff.sop.baseYieldMl !== undefined || diff.sop.targetYieldMl !== undefined ? (
            <CompareFieldRow
              label="单锅产出"
              baseVal={diff.sop.baseYieldMl !== undefined ? `${diff.sop.baseYieldMl} ml` : '未设定'}
              targetVal={
                diff.sop.targetYieldMl !== undefined ? `${diff.sop.targetYieldMl} ml` : '未设定'
              }
              deltaVal={
                diff.sop.deltaYieldMl !== null
                  ? formatSigned(diff.sop.deltaYieldMl, 0, ' ml')
                  : undefined
              }
              deltaColor={
                diff.sop.deltaYieldMl !== null ? deltaColor(diff.sop.deltaYieldMl) : undefined
              }
              changed={(diff.sop.baseYieldMl ?? null) !== (diff.sop.targetYieldMl ?? null)}
            />
          ) : null}
          {diff.sop.prepComponents.length > 0 ? (
            <View className="gap-2 pt-1">
              {diff.sop.prepComponents.map((comp) => (
                <PrepDiffRow key={comp.ingredientId} comp={comp} />
              ))}
            </View>
          ) : null}
        </GlassCard>
      ) : null}

      {/* 风味标签变化 */}
      {diff.aromaTags.added.length > 0 || diff.aromaTags.removed.length > 0 ? (
        <GlassCard className="gap-2.5">
          <Eyebrow>Aroma Tags Diff · 风味标签变化</Eyebrow>
          <View className="flex-row flex-wrap gap-2">
            {diff.aromaTags.added.map((t) => (
              <SummaryBadge
                key={`add-${t}`}
                text={`+ ${tagRegistry.get(t)?.zh ?? t}`}
                color={c.balanced}
              />
            ))}
            {diff.aromaTags.removed.map((t) => (
              <SummaryBadge
                key={`rm-${t}`}
                text={`- ${tagRegistry.get(t)?.zh ?? t}`}
                color={c.tooSour}
              />
            ))}
          </View>
        </GlassCard>
      ) : null}
    </ScrollView>
  );
}

function DeltaMetricCard({
  label,
  baseText,
  targetText,
  deltaText,
  color,
}: {
  label: string;
  baseText: string;
  targetText: string;
  deltaText: string;
  color: string;
}): React.JSX.Element {
  return (
    <View
      className="min-w-[46%] flex-1 gap-1 rounded-xl border border-veil/10 bg-veil/[0.03] p-3"
    >
      <Text className="text-[10px] font-semibold uppercase tracking-[1px] text-dim">{label}</Text>
      <Mono className="text-[18px] font-bold" style={{ color }}>
        {deltaText}
      </Mono>
      <Mono className="text-[10px] text-muted">
        {baseText} → {targetText}
      </Mono>
    </View>
  );
}

function SummaryBadge({ text, color }: { text: string; color: string }): React.JSX.Element {
  return (
    <View
      className="rounded-full border px-2 py-0.5"
      style={{ borderColor: `${color}55`, backgroundColor: `${color}18` }}
    >
      <Text className="text-[10px] font-bold" style={{ color }}>
        {text}
      </Text>
    </View>
  );
}

function LineDiffRow({ line }: { line: RecipeLineDiff }): React.JSX.Element {
  const c = useThemeColors();
  const badge =
    line.kind === 'added'
      ? { label: '新增', color: c.balanced }
      : line.kind === 'removed'
        ? { label: '删除', color: c.tooSour }
        : line.kind === 'changed'
          ? { label: '调整', color: c.tooSweet }
          : { label: '不变', color: c.dim };

  const deltaColor =
    line.deltaVolumeMl > 0 ? c.balanced : line.deltaVolumeMl < 0 ? c.tooSour : c.dim;

  return (
    <View
      className="gap-1 rounded-xl border px-3 py-2.5"
      style={{
        borderColor: line.kind === 'unchanged' ? 'rgba(255,255,255,0.06)' : `${badge.color}44`,
        backgroundColor:
          line.kind === 'unchanged' ? 'rgba(255,255,255,0.015)' : `${badge.color}10`,
      }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <SummaryBadge text={badge.label} color={badge.color} />
          <Text className="flex-1 text-[14px] font-semibold text-ink" numberOfLines={1}>
            {line.name}
          </Text>
        </View>
        <View className="items-end">
          {line.kind === 'unchanged' ? (
            <Mono className="text-[13px] text-muted">{line.targetVolumeMl.toFixed(1)} ml</Mono>
          ) : (
            <Mono className="text-[14px] font-bold" style={{ color: deltaColor }}>
              {formatSigned(line.deltaVolumeMl, 1, ' ml')}
            </Mono>
          )}
        </View>
      </View>

      {line.kind !== 'unchanged' ? (
        <View className="flex-row items-center justify-between">
          <Mono className="text-[11px] text-muted">
            {line.baseVolumeMl.toFixed(1)} ml → {line.targetVolumeMl.toFixed(1)} ml
          </Mono>
          {line.deltaPercent !== null ? (
            <Mono className="text-[10px]" style={{ color: deltaColor }}>
              {formatSigned(line.deltaPercent, 1, '%')}
            </Mono>
          ) : null}
        </View>
      ) : null}

      {line.noteChanged ? (
        <Text className="text-[10px] text-muted">
          备注：{line.baseNote ?? '无'} → {line.targetNote ?? '无'}
        </Text>
      ) : null}
    </View>
  );
}

function PrepDiffRow({ comp }: { comp: PrepComponentDiff }): React.JSX.Element {
  const c = useThemeColors();
  const badge =
    comp.kind === 'added'
      ? { label: '新增', color: c.balanced }
      : comp.kind === 'removed'
        ? { label: '删除', color: c.tooSour }
        : comp.kind === 'changed'
          ? { label: '调整', color: c.tooSweet }
          : { label: '不变', color: c.dim };

  const deltaParts: string[] = [];
  if (comp.deltaMassG !== null && Math.abs(comp.deltaMassG) > 1e-6) {
    deltaParts.push(formatSigned(comp.deltaMassG, 1, ' g'));
  }
  if (comp.deltaVolumeMl !== null && Math.abs(comp.deltaVolumeMl) > 1e-6) {
    deltaParts.push(formatSigned(comp.deltaVolumeMl, 1, ' ml'));
  }

  return (
    <View
      className="flex-row items-center justify-between gap-2 rounded-xl border px-3 py-2"
      style={{
        borderColor: comp.kind === 'unchanged' ? 'rgba(255,255,255,0.06)' : `${badge.color}44`,
        backgroundColor:
          comp.kind === 'unchanged' ? 'rgba(255,255,255,0.015)' : `${badge.color}10`,
      }}
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <SummaryBadge text={badge.label} color={badge.color} />
        <Text className="flex-1 text-[13px] font-semibold text-ink" numberOfLines={1}>
          {comp.name}
        </Text>
      </View>
      <Mono
        className="text-[12px] font-bold"
        style={{ color: comp.kind === 'unchanged' ? c.dim : badge.color }}
      >
        {deltaParts.length > 0 ? deltaParts.join(' / ') : '无用量变化'}
      </Mono>
    </View>
  );
}

function CompareFieldRow({
  label,
  baseVal,
  targetVal,
  deltaVal,
  deltaColor,
  changed,
}: {
  label: string;
  baseVal: string;
  targetVal: string;
  deltaVal?: string;
  deltaColor?: string;
  changed: boolean;
}): React.JSX.Element {
  return (
    <View className="flex-row items-center justify-between gap-2 py-1">
      <Text className="text-[12px] text-muted">{label}</Text>
      <View className="flex-row items-center gap-2">
        <Text className={cx('text-[12px]', changed ? 'font-semibold text-ink' : 'text-dim')}>
          {changed ? `${baseVal} → ${targetVal}` : targetVal}
        </Text>
        {changed && deltaVal ? (
          <Mono className="text-[11px] font-bold" style={{ color: deltaColor }}>
            ({deltaVal})
          </Mono>
        ) : null}
      </View>
    </View>
  );
}
