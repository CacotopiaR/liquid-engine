/**
 * RecipeEditor —— 配方编辑器（LiquidEngine 深色液态风）。
 *
 * 交互不变，只换皮：
 *   1. 一行原料 = 一个滑条。不做「点进去再调」——多一次点击在高峰期就是灾难。
 *   2. 滑条读数默认 ml，但每行**同时显示原液 ml 与折算克重**。称重法出品比量筒准。
 *   3. 顶部 Liquid Balance Bar 常驻，ABV / Brix / TA 同屏 + 平衡状态徽标 + 指针。
 *   4. 每次调整都实时重算，不做 debounce —— 引擎是微秒级，debounce 反而让手感变钝。
 *   5. 自定义技法：融水率由用户直接输入，不再只能从三个值里挑。
 *
 * ⚠️ 所有 hook 必须在任何 return 之前；自制原料分支必须留在所有 hook 之后。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  BalanceVerdict,
  ComponentCategory,
  ModernTechniqueType,
  Technique,
} from '@liquid/types';
import {
  BALANCE_VERDICT_LABELS_EN,
  BALANCE_VERDICT_LABELS_ZH,
  RECIPE_VARIANT_TYPES,
  TECHNIQUES,
} from '@liquid/types';
import {
  MAX_DILUTION,
  MIN_DILUTION,
  resolveDilutionRate,
  resolveVariantType,
  resolveVersionLabel,
} from '@liquid/core';
import {
  selectTagRegistry,
  useLiquidStore,
  useLiveMetrics,
} from '@liquid/state';
import { recipeAccess } from '../storage/localStorage';
import { triggerHaptic } from '../native/barNative';
import { HomemadeSopEditor, isRecipeDirty } from './HomemadeSopEditor';
import { BackBar } from '../ui/BackBar';
import { useFamilyColor } from '../ui/FlavorWeb';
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
  useVerdictColors,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';
import {
  getCategoryLabel,
  getIngredientName,
  getLineNoteDisplay,
  getModernTechniqueLabel,
  getTechniqueDilutionLabel,
  getTechniqueLabel,
  getVariantTypeLabel,
  useI18n,
} from '../i18n';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';

/**
 * 每类原料的步进值与点按速选预设（纯点击，无滑动手势，彻底杜绝滚动与侧滑返回误触）。
 *
 *   - 苦精（bitters）：步进 0.5，常用 0.5 / 1 / 2 / 3 / 5
 *   - 糖浆 / 酸液 / 果汁：步进 1，常用 5 / 10 / 15 / 22.5 / 30
 *   - 基酒 / 利口酒 / 加香酒：步进 5，常用 15 / 30 / 45 / 60
 */
function dosingConfig(category: ComponentCategory): {
  step: number;
  presets: readonly number[];
  max: number;
} {
  switch (category) {
    case 'bitters':
      return { step: 0.5, presets: [0.5, 1, 2, 3, 5], max: 500 };
    case 'acid_solution':
    case 'clarified_juice':
    case 'syrup':
    case 'dairy':
      return { step: 1, presets: [5, 10, 15, 22.5, 30], max: 5000 };
    case 'spirit':
    case 'liqueur':
    case 'modifier':
    default:
      return { step: 5, presets: [15, 30, 45, 60], max: 5000 };
  }
}

function fmt(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

export function RecipeEditor({
  backLabel,
  onBack,
  onOpenBatch,
  onRegisterBack,
  onCreated,
}: {
  /** 详情栈返回提示文案 */
  backLabel?: string;
  onBack?: () => void;
  /** 从编辑页一键直达备料单 */
  onOpenBatch?: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
  /** 新建完成后额外回调 */
  onCreated?: () => void;
} = {}): React.JSX.Element {
  const c = useThemeColors();
  const { locale, isEn, tr } = useI18n();
  const glow = useGlow();
  const familyColor = useFamilyColor();
  const draft = useLiquidStore((s) => s.draft);
  const recipes = useLiquidStore((s) => s.recipes);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const shelfIds = useLiquidStore((s) => s.shelfIds);
  const activateMany = useLiquidStore((s) => s.activateMany);
  const updateDraftLine = useLiquidStore((s) => s.updateDraftLine);
  const removeDraftLine = useLiquidStore((s) => s.removeDraftLine);
  const addDraftLine = useLiquidStore((s) => s.addDraftLine);
  const saveDraft = useLiquidStore((s) => s.saveDraft);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);
  const setDraft = useLiquidStore((s) => s.setDraft);
  const setDraftTechnique = useLiquidStore((s) => s.setDraftTechnique);
  const setDraftCustomDilution = useLiquidStore((s) => s.setDraftCustomDilution);
  const registry = useLiquidStore(selectTagRegistry);

  const { liquid, balance, error } = useLiveMetrics(locale);

  const [unit, setUnit] = useState<'ml' | 'g'>('ml');
  const [showAdd, setShowAdd] = useState(false);
  const [addSource, setAddSource] = useState<'shelf' | 'global'>('shelf');
  const [addQuery, setAddQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const prevCurdlingRef = useRef(false);

  useEffect(() => {
    const hasRisk = liquid?.curdlingRisk === true;
    if (hasRisk && !prevCurdlingRef.current) {
      triggerHaptic('warning');
    }
    prevCurdlingRef.current = hasRisk;
  }, [liquid?.curdlingRisk]);

  const index = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);

  const savedRecipe = useMemo(
    () => (draft ? recipes.find((r) => r.id === draft.id) : undefined),
    [recipes, draft],
  );
  const isDirty = useMemo(() => isRecipeDirty(draft, savedRecipe), [draft, savedRecipe]);

  const revertDraft = useCallback((): void => {
    if (!draft) return;
    if (savedRecipe) {
      selectRecipe(draft.id);
    } else {
      setDraft(null);
    }
  }, [draft, savedRecipe, selectRecipe, setDraft]);

  const handleSave = useCallback(async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      await saveDraft();
    } finally {
      setSaving(false);
    }
  }, [saving, saveDraft]);

  const confirmOrLeave = useCallback(
    (leaveAction?: () => void): boolean => {
      if (saving) return true;
      if (!isDirty) {
        leaveAction?.();
        return false;
      }
      Alert.alert(
        tr('未保存的修改', 'Unsaved changes'),
        tr(
          '当前配方有尚未保存的修改，离开前是否保存？',
          'This recipe has unsaved changes. Save before leaving?',
        ),
        [
          { text: tr('继续编辑', 'Keep editing'), style: 'cancel' },
          {
            text: tr('放弃修改', 'Discard'),
            style: 'destructive',
            onPress: () => {
              revertDraft();
              leaveAction?.();
            },
          },
          {
            text: tr('保存并返回', 'Save & leave'),
            onPress: () => {
              void (async () => {
                setSaving(true);
                try {
                  await saveDraft();
                } finally {
                  setSaving(false);
                }
                leaveAction?.();
              })();
            },
          },
        ],
      );
      return true;
    },
    [saving, isDirty, revertDraft, saveDraft, tr],
  );

  useEffect(() => {
    if (!onRegisterBack || draft?.isHomemadeComponent === true) return;
    onRegisterBack(() => {
      if (saving) return true;
      if (showAdd) {
        setShowAdd(false);
        setAddQuery('');
        return true;
      }
      if (isDirty) {
        return confirmOrLeave(onBack);
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, draft?.isHomemadeComponent, saving, showAdd, isDirty, confirmOrLeave, onBack]);

  const draftTags = useMemo(() => {
    if (!draft) return [];
    const tags = new Set<string>(draft.aromaTags ?? []);
    for (const line of draft.lines) {
      const ing = index.get(line.ingredientId);
      for (const t of ing?.aromaTags ?? []) tags.add(t);
    }
    return [...tags];
  }, [draft, index]);

  // 配方只用「我的酒架」上的原料。
  // 全局库有上百上千条，全塞进下拉列表吧台就没法用了 ——
  // 想加某款酒，先去原料库把它上架。
  //
  // ⚠️ 这里到 `if (!draft) return` 之间的 useMemo 一个都不能挪到 return 之后。
  // 一旦挪下去，draft 从 null 变成有值时 hook 数量会变，React 抛
  // "Rendered more hooks than during the previous render"，整棵组件树被卸载 ——
  // 表现就是底部导航和所有按钮全都没反应。
  const shelfSet = useMemo(() => new Set(shelfIds), [shelfIds]);
  const shelfIngredients = useMemo(
    () => ingredients.filter((i) => shelfSet.has(i.id)),
    [ingredients, shelfSet],
  );

  // 返回上级：只有从列表点进来时（backLabel 有值）才显示。
  // 直接点底部「编辑」Tab 进来时不该有返回键 —— 没有上级可回。
  const draftDisplayName = draft ? splitBilingualRecipeName(draft.name, locale).primary : undefined;
  const backBar =
    backLabel !== undefined && onBack !== undefined ? (
      <BackBar label={backLabel} title={draftDisplayName} onBack={() => void confirmOrLeave(onBack)} />
    ) : null;

  if (!draft) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        {backBar}
        <ScreenEmpty
          title={tr('没有选中配方', 'No recipe selected')}
          hint={tr('从配方列表里选一个。', 'Select a recipe from the list.')}
          icon="◐"
        />
      </View>
    );
  }

  const dilution = (() => {
    try {
      return resolveDilutionRate(draft.technique, { customRate: draft.customDilution });
    } catch {
      return 0;
    }
  })();

  const sourcePool = addSource === 'shelf' ? shelfIngredients : ingredients;
  const availableToAdd = sourcePool
    .filter((i) => !draft.lines.some((l) => l.ingredientId === i.id))
    .filter((i) => {
      const q = addQuery.trim().toLowerCase();
      if (q.length === 0) return true;
      return i.name.toLowerCase().includes(q) || (i.nameEn ?? '').toLowerCase().includes(q);
    })
    .slice(0, addSource === 'global' ? 35 : 80);

  // 自制原料（糖浆等）走专门的一套编辑器：没有技法、没有融水、没有平衡判定，
  // 成分按克 / 毫升，工序一步一条。这里的 return 在所有 hook 之后，顺序安全。
  if (draft.isHomemadeComponent === true) {
    return (
      <HomemadeSopEditor
        backLabel={backLabel}
        onBack={onBack}
        onRegisterBack={onRegisterBack}
      />
    );
  }

  const verdict: BalanceVerdict = balance?.verdict ?? 'balanced';
  const sugarAcidRatio =
    balance && Number.isFinite(balance.sugarAcidRatio) && (liquid?.ta ?? 0) > 0.05
      ? balance.sugarAcidRatio
      : null;
  const totalLines = draft.lines.length;

  /**
   * 新建配方 / 新建自制原料。
   *
   * 直接在编辑器里建，而不是跳回列表：吧台正在看某一杯，想开个新的，
   * 让他先去列表再点回来是多余的两跳。
   *
   * 新配方先落库再选中 —— 否则「草稿未保存」+「以为已经建好了」两件事撞一起，
   * 关掉 App 就全没了。
   */
  const createRecipe = (): void => {
    void (async () => {
      const created = await recipeAccess.create({
        isHomemadeComponent: false,
        ...(draft.categoryId !== undefined ? { categoryId: draft.categoryId } : {}),
      });
      recipeAccess.select(created.id);
      onCreated?.();
    })();
  };

  const createComponent = (): void => {
    void (async () => {
      const created = await recipeAccess.create({
        isHomemadeComponent: true,
        ...(draft.categoryId !== undefined ? { categoryId: draft.categoryId } : {}),
      });
      recipeAccess.select(created.id);
      onCreated?.();
    })();
  };

  const duplicateAsNew = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      const copy = await recipeAccess.duplicate(draft.id);
      if (copy) {
        recipeAccess.select(copy.id);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 56,
        gap: 16,
      }}
      keyboardShouldPersistTaps="handled"
    >
      {backBar}

      {/* 新建入口：分「配方」和「自制原料」两类。
          放在最顶部而不是藏进菜单 —— 吧台正在调的这杯快结束时，
          下一杯通常就要开了，这时候最需要「再来一个」。 */}
      <View className="flex-row gap-2">
        <PressableRow
          onPress={createRecipe}
          testID="editor-new-recipe"
          accessibilityRole="button"
          className="h-12 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-accent/45 bg-accent/[0.08]"
        >
          <Text className="text-[13px] font-bold text-accent">
            {tr('＋ 新建配方', '+ New Recipe')}
          </Text>
        </PressableRow>
        <PressableRow
          onPress={createComponent}
          testID="editor-new-component"
          accessibilityRole="button"
          className="h-12 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-spirit-forward/45 bg-spirit-forward/[0.10]"
        >
          <Text className="text-[13px] font-bold text-spirit-forward">
            {tr('＋ 新建自制原料', '+ New Prep SOP')}
          </Text>
        </PressableRow>
      </View>

      {/* 标题 */}
      <View className="gap-1.5">
        <Eyebrow>Liquid Engine · Recipe Lab</Eyebrow>
        <Text className="text-[28px] font-bold tracking-tight text-ink">
          {draftDisplayName ?? draft.name}
        </Text>
        <View className="mt-1 flex-row flex-wrap items-center gap-2">
          <MetaChip>
            {resolveVersionLabel(draft, locale)} · {getVariantTypeLabel(resolveVariantType(draft), locale, true)}
          </MetaChip>
          <MetaChip>{getTechniqueLabel(draft.technique, locale)}</MetaChip>
          <MetaChip>
            {isEn
              ? `Dilution ${(dilution * 100).toFixed(1)}%`
              : `融水 ${(dilution * 100).toFixed(1)}%`}
          </MetaChip>
          <MetaChip>
            {liquid
              ? isEn
                ? `Final ${Math.round(liquid.finalVolumeMl)} ml`
                : `成品 ${Math.round(liquid.finalVolumeMl)} ml`
              : tr('待计算', 'Pending')}
          </MetaChip>
          {liquid?.volumeContractionFactor !== undefined && liquid.volumeContractionFactor < 0.999 ? (
            <MetaChip>
              {isEn
                ? `Contraction ×${liquid.volumeContractionFactor.toFixed(4)}`
                : `收缩修正 ×${liquid.volumeContractionFactor.toFixed(4)}`}
            </MetaChip>
          ) : null}
          {draft.clarificationMethod ? (
            <MetaChip>{getModernTechniqueLabel(draft.clarificationMethod, locale)}</MetaChip>
          ) : null}
        </View>
      </View>

      {/* 版本与命名 */}
      <GlassCard className="gap-3">
        <Eyebrow>{tr('Recipe Identity · 酒款与版本信息', 'Recipe Identity & Version')}</Eyebrow>
        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-dim">{tr('酒款名称', 'Recipe name')}</Text>
          <TextInput
            value={draft.name}
            onChangeText={(text) => setDraft({ ...draft, name: text })}
            placeholder={tr('配方名称', 'Recipe name')}
            placeholderTextColor={c.faint}
            selectionColor={c.accent}
            testID="editor-recipe-name"
            className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 text-[14px] text-ink"
          />
        </View>
        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-dim">
            {tr('版本标签（versionLabel）', 'Version label')}
          </Text>
          <TextInput
            value={draft.versionLabel ?? ''}
            onChangeText={(text) => setDraft({ ...draft, versionLabel: text })}
            placeholder={resolveVersionLabel(draft, locale)}
            placeholderTextColor={c.faint}
            selectionColor={c.accent}
            testID="editor-version-label"
            className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 text-[14px] text-ink"
          />
        </View>
        <View className="gap-2">
          <Text className="text-[11px] font-semibold text-dim">
            {tr('版本定位（variantType）', 'Variant type')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {RECIPE_VARIANT_TYPES.map((vt) => (
              <Pill
                key={vt}
                label={getVariantTypeLabel(vt, locale)}
                active={resolveVariantType(draft) === vt}
                onPress={() => setDraft({ ...draft, variantType: vt })}
                testID={`editor-variant-type-${vt}`}
              />
            ))}
          </View>
        </View>
      </GlassCard>

      {/* ★ Liquid Balance Bar */}
      <GlassCard className="gap-4 overflow-hidden">
        <View
          pointerEvents="none"
          className="absolute -right-14 -top-20 h-44 w-44 rounded-full bg-accent/10"
        />
        <View pointerEvents="none" className="absolute left-5 right-5 top-0 h-px bg-accent/30" />

        <View className="flex-row items-center justify-between">
          <Eyebrow>Liquid Balance</Eyebrow>
          <View className="flex-row items-center gap-1.5">
            <View
              className="h-1.5 w-1.5 rounded-full bg-accent"
              style={glow(c.accent, 6, 0.9)}
            />
            <Text className="text-[10px] uppercase tracking-[1.4px] text-dim">Live</Text>
          </View>
        </View>

        <View className="flex-row items-stretch">
          <MetricReadout label="ABV" value={fmt(liquid?.abv ?? 0, 1)} unit="%" accent />
          <View className="mx-3 w-px bg-veil/10" />
          <MetricReadout label="Brix" value={fmt(liquid?.brix ?? 0, 1)} unit="%" />
          <View className="mx-3 w-px bg-veil/10" />
          <MetricReadout label="TA" value={fmt(liquid?.ta ?? 0, 2)} unit="%" />
        </View>

        <VerdictBadge verdict={verdict} score={balance?.balanceScore ?? null} />

        <View className="gap-2">
          <BalanceGauge verdict={verdict} score={balance?.balanceScore ?? 50} />
          <View className="flex-row justify-between">
            <Text className="text-[10px] uppercase tracking-[1px] text-dim">
              {tr('偏酸 Too Sour', 'Too Sour')}
            </Text>
            <Text className="text-[10px] uppercase tracking-[1px] text-balanced/80">
              {tr('平衡', 'Balanced')}
            </Text>
            <Text className="text-[10px] uppercase tracking-[1px] text-dim">
              {tr('偏甜 Too Sweet', 'Too Sweet')}
            </Text>
          </View>
        </View>

        <View className="flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2">
          <Text className="text-[10px] text-muted">{tr('糖酸比 Brix / TA', 'Sugar/Acid Ratio (Brix/TA)')}</Text>
          <Mono className="text-[12px] font-semibold text-ink">
            {sugarAcidRatio === null ? '—' : fmt(sugarAcidRatio, 2)}
          </Mono>
        </View>

        {balance?.advice ? (
          <Text className="text-[11px] leading-5 text-muted">{balance.advice}</Text>
        ) : null}

        {liquid?.curdlingRisk ? (
          <View
            testID="curdling-risk-alert"
            className="gap-3 rounded-xl border border-too-sour/60 bg-too-sour/[0.12] p-3.5"
          >
            <Text className="text-[12px] font-bold text-too-sour">
              {tr('⚠ 感官絮凝风险警报', '⚠ Curdling Risk Alert')}
            </Text>
            <Text className="text-[11px] leading-5 text-ink">
              {liquid.curdlingReason}
            </Text>
            <PressableRow
              onPress={() => {
                triggerHaptic('step_done');
                setDraft({ ...draft, clarificationMethod: 'clarification_milk' });
              }}
              accessibilityRole="button"
              className="h-12 items-center justify-center rounded-xl border border-accent/50 bg-accent/15 px-3"
            >
              <Text className="text-[12px] font-bold text-accent">
                {tr('标注为「奶洗澄清 Milk Wash」工艺', 'Tag as Milk Wash Clarification')}
              </Text>
            </PressableRow>
          </View>
        ) : null}

        {error ? <Text className="text-[11px] leading-5 text-too-sour">{error}</Text> : null}
      </GlassCard>

      {/* 配方名 */}
      <GlassCard className="gap-3">
        <GlassInput
          label={tr('配方名称', 'Recipe Name')}
          value={draft.name}
          onChangeText={(name) => setDraft({ ...draft, name })}
          placeholder={tr('例如：Peninsula', 'e.g. Peninsula')}
        />
        <Text className="text-[10px] leading-4 text-dim">
          {tr(
            '改动会实时重算，不用点「计算」。保存前不会写库。',
            'Changes recalculate live. Nothing is written until you save.',
          )}
        </Text>
      </GlassCard>

      {/* 技法切换 */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>{tr('出品技法', 'Technique')}</Eyebrow>
          <Text className="text-[11px] leading-5 text-muted">
            {tr(
              '技法直接决定融水稀释率，改这里 ABV 与平衡会跟着变。',
              'Technique sets dilution rate, updating ABV and balance live.',
            )}
          </Text>
          <Text className="text-[10px] text-dim">
            {isEn
              ? `Current: ${getTechniqueDilutionLabel(draft.technique, locale)}`
              : `当前：${getTechniqueDilutionLabel(draft.technique, locale)}`}
          </Text>
        </View>

        <View className="flex-row flex-wrap gap-2">
          {TECHNIQUES.map((tech: Technique) => (
            <Pill
              key={tech}
              label={getTechniqueLabel(tech, locale)}
              active={draft.technique === tech}
              onPress={() => setDraftTechnique(tech)}
              testID={`chip-${tech}`}
            />
          ))}
        </View>

        <View className="gap-2 pt-1">
          <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
            {tr('现代澄清 / 工艺标注（可选）', 'Clarification / Modern Process (Optional)')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {(
              [
                { value: undefined, label: tr('无澄清', 'None') },
                { value: 'clarification_milk', label: getModernTechniqueLabel('clarification_milk', locale) },
                { value: 'clarification_agar', label: getModernTechniqueLabel('clarification_agar', locale) },
                { value: 'centrifuge', label: getModernTechniqueLabel('centrifuge', locale) },
              ] as readonly { value: ModernTechniqueType | undefined; label: string }[]
            ).map((opt) => (
              <Pill
                key={opt.value ?? 'none'}
                label={opt.label}
                active={draft.clarificationMethod === opt.value}
                onPress={() => {
                  const next = { ...draft };
                  if (opt.value === undefined) {
                    delete next.clarificationMethod;
                  } else {
                    next.clarificationMethod = opt.value;
                  }
                  setDraft(next);
                }}
              />
            ))}
          </View>
        </View>

        {/* ★ 自定义技法：拆出融水率的数字输入框 */}
        {draft.technique === 'custom' ? (
          <View className="gap-4 rounded-xl border border-accent/25 bg-accent/[0.04] p-4">
            <View className="gap-1">
              <Text className="text-[13px] font-semibold text-accent">
                {tr('自定义融水率', 'Custom Dilution Rate')}
              </Text>
              <Text className="text-[10px] leading-4 text-muted">
                {isEn
                  ? `Fraction of meltwater added during chilling/mixing. D = 0 means no dilution; D = 0.28 matches a standard shake. Valid range ${MIN_DILUTION}–${MAX_DILUTION}.`
                  : `指的是「摇 / 搅之后冰化成水加进来的比例」。D = 0 表示不加水；D = 0.28 约等于标准摇酒。有效范围 ${MIN_DILUTION}–${MAX_DILUTION}，超出会被夹住。`}
              </Text>
            </View>

            <NumericField
              label={tr('融水率 D（%）', 'Dilution D (%)')}
              value={Number.parseFloat((dilution * 100).toFixed(2))}
              onChange={(percent) => setDraftCustomDilution(percent / 100)}
              min={MIN_DILUTION * 100}
              max={MAX_DILUTION * 100}
              step={1}
              unit="%"
              hint={tr('例如填 28，等于 D = 0.28', 'e.g. 28 equals D = 0.28')}
              testID="custom-dilution-percent"
            />

            <NumericField
              label={tr('或按小数填', 'Or enter as decimal')}
              value={Number.parseFloat(dilution.toFixed(4))}
              onChange={(rate) => setDraftCustomDilution(rate)}
              min={MIN_DILUTION}
              max={MAX_DILUTION}
              step={0.01}
              hint={tr('例如 0.28', 'e.g. 0.28')}
              testID="custom-dilution-decimal"
            />

            {/* 常用值速选，省得每次手打 */}
            <View className="gap-2">
              <Text className="text-[10px] uppercase tracking-[1.6px] text-dim">
                {tr('常用值', 'Presets')}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {CUSTOM_PRESETS.map((p) => (
                  <Pill
                    key={p.value}
                    label={isEn ? p.labelEn : p.labelZh}
                    active={Math.abs(dilution - p.value) < 0.005}
                    onPress={() => setDraftCustomDilution(p.value)}
                  />
                ))}
              </View>
            </View>

            <View className="gap-1 rounded-xl border border-veil/10 bg-bg p-3">
              <Text className="text-[10px] uppercase tracking-[1.4px] text-dim">
                {tr('当前生效', 'Active Rate')}
              </Text>
              <Mono className="text-[22px] font-semibold text-balanced">D = {dilution.toFixed(4)}</Mono>
              <Text className="text-[10px] leading-4 text-muted">
                {isEn
                  ? `Raw ${liquid ? liquid.rawVolumeMl.toFixed(1) : '—'} ml → Water ${liquid ? liquid.dilutionWaterMl.toFixed(1) : '—'} ml → Final ${liquid ? liquid.finalVolumeMl.toFixed(1) : '—'} ml`
                  : `单杯原液 ${liquid ? liquid.rawVolumeMl.toFixed(1) : '—'} ml → 融水 ${liquid ? liquid.dilutionWaterMl.toFixed(1) : '—'} ml → 成品 ${liquid ? liquid.finalVolumeMl.toFixed(1) : '—'} ml`}
              </Text>
            </View>
          </View>
        ) : null}
      </GlassCard>

      {/* 原料投料（数字输入 + 步进 + 速选胶囊） */}
      <GlassCard className="gap-4">
        <View className="flex-row items-center justify-between">
          <Eyebrow>{isEn ? `Build · ${totalLines} lines` : `投料 · ${totalLines} 行`}</Eyebrow>
          <UnitToggle unit={unit} onChange={setUnit} />
        </View>

        <Text className="text-[10px] leading-4 text-dim">
          {isEn
            ? `Tap a preset or type ${unit}. Each row displays both raw ml and weight in grams.`
            : `点按常用量或直接键入 ${unit}；每行同时显示原液 ml 与折算克重。`}
        </Text>

        <DashedLine />

        {totalLines === 0 ? (
          <Text className="text-[11px] text-dim">
            {tr('还没有原料，从下方添加。', 'No ingredients yet. Add one below.')}
          </Text>
        ) : (
          draft.lines.map((line) => {
            const ing = index.get(line.ingredientId);
            if (!ing) {
              return (
                <View
                  key={line.ingredientId}
                  className="flex-row items-center justify-between gap-3 border-b border-veil/5 pb-4"
                >
                  <Text className="flex-1 text-[11px] text-too-sour/90">
                    {isEn
                      ? `Missing ingredient: ${line.ingredientId} (may have been deleted)`
                      : `原料缺失：${line.ingredientId}（可能已被删除）`}
                  </Text>
                  <PressableRow
                    onPress={() => removeDraftLine(line.ingredientId)}
                    className="rounded-lg px-2 py-1"
                  >
                    <Text className="text-[10px] text-too-sour/80">{tr('移除', 'Remove')}</Text>
                  </PressableRow>
                </View>
              );
            }
            const ingName = getIngredientName(ing, locale);
            const config = dosingConfig(ing.category);
            const grams = line.volumeMl * ing.density;
            const displayValue = Number.parseFloat(
              (unit === 'ml' ? line.volumeMl : grams).toFixed(2),
            );
            const setLineInCurrentUnit = (val: number): void => {
              const nextMl = unit === 'ml' ? val : ing.density > 0 ? val / ing.density : 0;
              updateDraftLine(
                line.ingredientId,
                Number.parseFloat(Math.max(0, nextMl).toFixed(4)),
              );
            };
            const lineNote = getLineNoteDisplay(line.note, locale);
            return (
              <View
                key={line.ingredientId}
                className="gap-2.5 border-b border-veil/5 pb-4 last:border-b-0 last:pb-0"
              >
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1 gap-1">
                    <Text className="text-[16px] font-semibold text-ink">{ingName}</Text>
                    <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                      {getCategoryLabel(ing.category, locale)} · {ing.abv}% ABV · ρ {ing.density}
                    </Text>
                  </View>
                  <Mono className="text-[16px] font-semibold text-accent">
                    {unit === 'ml' ? `${line.volumeMl.toFixed(1)} ml` : `${grams.toFixed(1)} g`}
                  </Mono>
                </View>

                <NumericField
                  accessibilityLabel={isEn ? `${ingName} amount` : `${ingName} 用量`}
                  value={displayValue}
                  min={0}
                  max={config.max}
                  step={config.step}
                  unit={unit}
                  onChange={setLineInCurrentUnit}
                  testID={`dosing-${line.ingredientId}`}
                />

                <View className="flex-row flex-wrap gap-1.5">
                  {config.presets.map((preset) => {
                    const active = Math.abs(displayValue - preset) < 0.05;
                    return (
                      <PressableRow
                        key={preset}
                        onPress={() => setLineInCurrentUnit(preset)}
                        testID={`preset-${line.ingredientId}-${preset}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={
                          isEn ? `Set ${ingName} to ${preset} ${unit}` : `${ingName} 设为 ${preset} ${unit}`
                        }
                        className={cx(
                          'min-h-[36px] min-w-[52px] flex-1 items-center justify-center rounded-xl border px-2.5 py-1.5',
                          active
                            ? 'border-accent/70 bg-accent/15'
                            : 'border-veil/10 bg-veil/[0.03]',
                        )}
                      >
                        <Mono
                          className={cx(
                            'text-[12px] font-semibold',
                            active ? 'text-accent' : 'text-muted',
                          )}
                        >
                          {preset}
                          <Text
                            className={cx('text-[10px]', active ? 'text-accent/80' : 'text-dim')}
                          >
                            {` ${unit}`}
                          </Text>
                        </Mono>
                      </PressableRow>
                    );
                  })}
                </View>

                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <Mono className="text-[11px] text-muted">
                      {isEn ? `Raw ${line.volumeMl.toFixed(1)} ml` : `原液 ${line.volumeMl.toFixed(1)} ml`}
                    </Mono>
                    <Text className="text-[10px] text-faint">→</Text>
                    <Mono className="text-[11px] font-semibold text-ink">
                      {isEn ? `Weight ${grams.toFixed(1)} g` : `折重 ${grams.toFixed(1)} g`}
                    </Mono>
                  </View>
                  <PressableRow
                    onPress={() => removeDraftLine(line.ingredientId)}
                    testID={`remove-${line.ingredientId}`}
                    accessibilityLabel={isEn ? `Remove ${ingName}` : `移除 ${ingName}`}
                    className="rounded-lg px-2 py-1"
                  >
                    <Text className="text-[10px] text-too-sour/80">{tr('移除', 'Remove')}</Text>
                  </PressableRow>
                </View>
                {lineNote ? <Text className="text-[10px] text-dim">{lineNote}</Text> : null}
              </View>
            );
          })
        )}

        <DashedLine />
        <PressableRow
          onPress={() => setShowAdd((v) => !v)}
          testID="toggle-add"
          className="h-11 items-center justify-center rounded-xl border border-dashed border-veil/15 bg-veil/[0.02]"
        >
          <Text className="text-[12px] font-semibold text-muted">
            {showAdd
              ? tr('收起原料列表', 'Hide ingredient picker')
              : tr('＋ 添加原料', '+ Add Ingredient')}
          </Text>
        </PressableRow>

        {showAdd ? (
          <View className="gap-3">
            <View className="flex-row gap-2">
              <Pill
                label={isEn ? `My Shelf (${shelfIngredients.length})` : `我的酒架 (${shelfIngredients.length})`}
                active={addSource === 'shelf'}
                onPress={() => setAddSource('shelf')}
                className="flex-1 px-2"
              />
              <Pill
                label={isEn ? `Full Library (${ingredients.length})` : `全部原料库 (${ingredients.length})`}
                active={addSource === 'global'}
                onPress={() => setAddSource('global')}
                className="flex-1 px-2"
              />
            </View>
            <SearchInput
              value={addQuery}
              onChangeText={setAddQuery}
              placeholder={tr('搜名称或英文名', 'Search by name')}
            />
            {availableToAdd.length === 0 ? (
              <Text className="text-[10px] leading-4 text-dim">
                {addSource === 'shelf' && shelfIngredients.length === 0
                  ? tr(
                      '我的酒架还是空的 —— 点上方「全部原料库」可直接搜并自动上架。',
                      'Your shelf is empty — switch to Full Library above to search and auto-stock.',
                    )
                  : tr('没有更多匹配的未添加原料。', 'No matching unadded ingredients.')}
              </Text>
            ) : (
              availableToAdd.map((ing) => {
                const onShelf = shelfSet.has(ing.id);
                return (
                  <View
                    key={ing.id}
                    className="flex-row items-center justify-between gap-3 border-b border-veil/5 py-2"
                  >
                    <View className="flex-1 gap-0.5">
                      <Text className="text-[13px] font-semibold text-ink">
                        {getIngredientName(ing, locale)}
                      </Text>
                      <Text className="text-[10px] text-dim">
                        {getCategoryLabel(ing.category, locale)} · {ing.abv}% ABV
                        {!onShelf ? tr(' · 未在酒架', ' · Off shelf') : ''}
                      </Text>
                    </View>
                    <PressableRow
                      onPress={() => {
                        if (!onShelf) void activateMany([ing.id]);
                        addDraftLine(ing.id);
                      }}
                      testID={`add-${ing.id}`}
                      className="rounded-lg border border-accent/40 px-3 py-1.5"
                    >
                      <Text className="text-[11px] font-semibold text-accent">
                        {onShelf ? tr('添加', 'Add') : tr('添加并上架', 'Add & Stock')}
                      </Text>
                    </PressableRow>
                  </View>
                );
              })
            )}
          </View>
        ) : null}
      </GlassCard>

      {/* 详情：原液 → 折重，两栏对照 */}
      {liquid ? (
        <GlassCard className="gap-4">
          <Eyebrow>{tr('换算明细', 'Breakdown')}</Eyebrow>
          <View className="flex-row items-center gap-2">
            <RawScaled caption={tr('原液 RAW', 'RAW')} value={`${liquid.rawVolumeMl.toFixed(1)} ml`} />
            <Text className="text-[13px] text-faint">→</Text>
            <RawScaled
              caption={tr('成品 SCALED', 'SCALED')}
              value={`${liquid.finalWeightG.toFixed(1)} g`}
              sub={`${liquid.finalVolumeMl.toFixed(1)} ml`}
              accent
            />
          </View>

          <DashedLine />
          <DetailRow label={tr('原液总量', 'Raw Volume')} value={`${liquid.rawVolumeMl.toFixed(1)} ml`} />
          <DetailRow label={tr('融水加入', 'Dilution Water')} value={`${liquid.dilutionWaterMl.toFixed(1)} ml`} />
          <DetailRow label={tr('成品总量', 'Final Volume')} value={`${liquid.finalVolumeMl.toFixed(1)} ml`} />
          <DetailRow label={tr('成品重量', 'Final Weight')} value={`${liquid.finalWeightG.toFixed(1)} g`} highlight />
          <DetailRow label={tr('纯酒精', 'Pure Alcohol')} value={`${liquid.totalAlcoholMl.toFixed(1)} ml`} />
          <DetailRow
            label={tr('标准杯', 'Standard Drinks')}
            value={isEn ? liquid.standardDrinks.toFixed(2) : `${liquid.standardDrinks.toFixed(2)} 杯`}
          />
          <DetailRow label={tr('热量', 'Calories')} value={`${liquid.calories.toFixed(0)} kcal`} />
        </GlassCard>
      ) : null}

      {/* 风味标签（双语） */}
      {draftTags.length > 0 ? (
        <GlassCard className="gap-3">
          <Eyebrow>{tr('风味图谱', 'Flavor Profile')}</Eyebrow>
          <Text className="text-[11px] leading-5 text-muted">
            {tr(
              '取自本配方所有原料的香气分子标签。去「图谱」页看能怎么搭。',
              'Aggregated aroma tags from all ingredients. Explore pairings in the Graph tab.',
            )}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {draftTags.map((tag) => {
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

      {/* 操作 */}
      <View className="gap-3">
        <View style={glow(c.accent, 18, 0.35)}>
          <PressableRow
            onPress={() => void handleSave()}
            disabled={saving}
            testID="save-recipe"
            accessibilityRole="button"
            className={cx(
              'h-[52px] items-center justify-center rounded-2xl bg-accent',
              saving && 'opacity-60',
            )}
          >
            <Text className="text-[15px] font-bold text-on-accent">
              {saving ? tr('保存中…', 'Saving…') : tr('保存配方', 'Save Recipe')}
            </Text>
          </PressableRow>
        </View>

        <View className="flex-row gap-2">
          {onOpenBatch ? (
            <PressableRow
              onPress={onOpenBatch}
              disabled={saving || draft.lines.length === 0}
              accessibilityRole="button"
              className={cx(
                'h-12 flex-1 items-center justify-center rounded-2xl border border-accent/40 bg-accent/[0.08]',
                (saving || draft.lines.length === 0) && 'opacity-45',
              )}
            >
              <Text className="text-[13px] font-bold text-accent">
                {tr('生成备料单 →', 'Pre-batch →')}
              </Text>
            </PressableRow>
          ) : null}
          <PressableRow
            onPress={() => void duplicateAsNew()}
            disabled={saving}
            accessibilityRole="button"
            className={cx(
              'h-12 flex-1 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]',
              saving && 'opacity-60',
            )}
          >
            <Text className="text-[12px] font-semibold text-soft">
              {tr('另存为副本', 'Duplicate')}
            </Text>
          </PressableRow>
        </View>

        <PressableRow
          onPress={revertDraft}
          disabled={saving}
          accessibilityRole="button"
          className={cx(
            'h-11 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.02]',
            saving && 'opacity-60',
          )}
        >
          <Text className="text-[12px] font-semibold text-muted">
            {tr('放弃修改', 'Discard Changes')}
          </Text>
        </PressableRow>
      </View>
    </ScrollView>
  );
}

// ———————————————————— 本屏局部组件 ————————————————————

function MetaChip({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <View className="rounded-full border border-veil/10 bg-veil/[0.03] px-2.5 py-1">
      <Text className="text-[10px] text-muted">{children}</Text>
    </View>
  );
}

function MetricReadout({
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
    <View className="flex-1 gap-1">
      <View className="flex-row items-baseline gap-0.5">
        <Mono
          className={cx(
            'text-[26px] font-semibold tracking-tight',
            accent ? 'text-accent' : 'text-ink',
          )}
        >
          {value}
        </Mono>
        <Mono className="text-[11px] text-dim">{unit}</Mono>
      </View>
      <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
        {label}
      </Text>
    </View>
  );
}

function VerdictBadge({
  verdict,
  score,
}: {
  verdict: BalanceVerdict;
  score: number | null;
}): React.JSX.Element {
  const { isEn } = useI18n();
  const glow = useGlow();
  const verdictColors = useVerdictColors();
  const color = verdictColors[verdict];
  const zh = BALANCE_VERDICT_LABELS_ZH[verdict].split(' ')[0] ?? '';
  const en = BALANCE_VERDICT_LABELS_EN[verdict];
  return (
    <View
      className="flex-row items-center justify-between rounded-xl border px-3 py-2.5"
      style={[
        { borderColor: `${color}55`, backgroundColor: `${color}14` }, glow(color, 14, 0.25),
      ]}
    >
      <View className="flex-row items-center gap-2">
        <View
          className="h-2 w-2 rounded-full"
          style={[{ backgroundColor: color }, glow(color, 8, 0.9)]}
        />
        <Text className="text-[12px] font-bold" style={{ color }}>
          {en}
        </Text>
        {!isEn ? (
          <Text className="text-[10px]" style={{ color: `${color}AA` }}>
            {zh}
          </Text>
        ) : null}
      </View>
      <View className="flex-row items-baseline gap-0.5">
        <Mono className="text-[15px] font-semibold" style={{ color }}>
          {score === null ? '—' : score.toFixed(0)}
        </Mono>
        <Text className="text-[10px] text-dim">/100</Text>
      </View>
    </View>
  );
}

function BalanceGauge({
  verdict,
  score,
}: {
  verdict: BalanceVerdict;
  score: number;
}): React.JSX.Element {
  const glow = useGlow();
  const verdictColors = useVerdictColors();
  const color = verdictColors[verdict];
  const offset = (100 - score) / 100;
  const direction = verdict === 'too_sour' || verdict === 'watery' ? -1 : 1;
  const pointerPct = Math.min(98, Math.max(2, 50 + direction * offset * 48));

  return (
    <View className="h-8 justify-center">
      <View className="h-2.5 overflow-hidden rounded-full border border-veil/10 bg-veil/5">
        <View
          className="absolute inset-y-0 bg-balanced/20"
          style={{ left: '24%', right: '24%' }}
        />
        <View className="absolute inset-y-0 left-1/2 w-px bg-balanced/60" />
        {[10, 30, 70, 90].map((tick) => (
          <View
            key={tick}
            className="absolute inset-y-0 w-px bg-veil/10"
            style={{ left: `${tick}%` }}
          />
        ))}
      </View>
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: `${pointerPct}%`, marginLeft: -1.5, top: 0, bottom: 0 }}
      >
        <View
          className="h-full w-[3px] rounded-full"
          style={[{ backgroundColor: color }, glow(color, 10, 0.65)]}
        />
      </View>
    </View>
  );
}

function UnitToggle({
  unit,
  onChange,
}: {
  unit: 'ml' | 'g';
  onChange: (unit: 'ml' | 'g') => void;
}): React.JSX.Element {
  return (
    <View className="flex-row rounded-xl border border-veil/10 bg-veil/[0.03] p-0.5">
      {(['ml', 'g'] as const).map((u) => (
        <PressableRow
          key={u}
          onPress={() => onChange(u)}
          accessibilityRole="button"
          accessibilityState={{ selected: unit === u }}
          className={cx(
            'h-8 w-11 items-center justify-center rounded-[10px]',
            unit === u && 'bg-accent',
          )}
        >
          <Text
            className={cx(
              'text-[11px] font-bold',
              unit === u ? 'text-on-accent' : 'text-muted',
            )}
          >
            {u}
          </Text>
        </PressableRow>
      ))}
    </View>
  );
}

function RawScaled({
  caption,
  value,
  sub,
  accent = false,
}: {
  caption: string;
  value: string;
  sub?: string;
  accent?: boolean;
}): React.JSX.Element {
  return (
    <View
      className={cx(
        'flex-1 gap-1 rounded-xl border p-3',
        accent
          ? 'border-accent/35 bg-accent/[0.06]'
          : 'border-veil/10 bg-veil/[0.03]',
      )}
    >
      <Text className="text-[10px] uppercase tracking-[1.4px] text-dim">{caption}</Text>
      <Mono
        className={cx(
          'text-[20px] font-semibold tracking-tight',
          accent ? 'text-accent' : 'text-ink',
        )}
      >
        {value}
      </Mono>
      {sub ? <Mono className="text-[10px] text-muted">{sub}</Mono> : null}
    </View>
  );
}

function DetailRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}): React.JSX.Element {
  return (
    <View className="flex-row items-center justify-between border-b border-veil/5 py-1.5 last:border-b-0">
      <Text className="text-[11px] text-muted">{label}</Text>
      <Mono
        className={cx(
          'text-[12px]',
          highlight ? 'font-semibold text-accent' : 'text-ink',
        )}
      >
        {value}
      </Mono>
    </View>
  );
}

function GlassInput({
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
          'h-12 rounded-xl border bg-veil/[0.03] px-4 text-[16px] text-ink',
          focused ? 'border-accent' : 'border-veil/10',
        )}
      />
    </View>
  );
}

/** 自定义融水率的常用值 —— 前三个对应标准技法，后面是实践中常见的档位 */
const CUSTOM_PRESETS: readonly { labelZh: string; labelEn: string; value: number }[] = [
  { labelZh: '不加水 0', labelEn: 'No water 0', value: 0 },
  { labelZh: '0.10', labelEn: '0.10', value: 0.1 },
  { labelZh: '0.15 直调', labelEn: '0.15 Build', value: 0.15 },
  { labelZh: '0.22 搅拌', labelEn: '0.22 Stir', value: 0.22 },
  { labelZh: '0.28 摇酒', labelEn: '0.28 Shake', value: 0.28 },
  { labelZh: '0.35 电动', labelEn: '0.35 Blend', value: 0.35 },
];