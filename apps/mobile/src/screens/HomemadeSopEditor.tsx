/**
 * HomemadeSopEditor —— 自制原料（糖浆等）的配方编辑器。
 *
 * 为什么单独做一个编辑器，而不是复用成品酒那套：
 *   1. 糖浆没有「技法 / 融水率 / 单杯投料」这些概念。硬套过去，一杯糖浆会被算出
 *      ABV 和平衡判定 —— 那正是要修的「不合理」。
 *   2. 糖是**固体**，按克称；水按毫升量。成品酒的每一行都是 ml，没法表达这个。
 *   3. 糖浆的产出是「一锅」，工序有温度和时间。一段 notes 文字描述不了，
 *      也改不了其中任何一项原料。
 *
 * 所以这里用 `prepComponents`（成分，克 / 毫升）和 `steps`（工序，一步一条），
 * 与成品酒的 `lines` 完全分开存。成品酒的 `calculateRecipe` 一行都不用改。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import type {
  ComponentCategory,
  ModernTechniqueType,
  PrepComponent,
  Recipe,
  SopStep,
} from '@liquid/types';
import { MODERN_TECHNIQUE_TYPES } from '@liquid/types';
import { useLiquidStore } from '@liquid/state';
import { triggerHaptic, useKeepScreenOn } from '../native/barNative';
import { BackBar } from '../ui/BackBar';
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
import {
  getCategoryLabel,
  getIngredientName,
  getModernTechniqueLabel,
  getSeedSopName,
  getSopStepDisplay,
  useI18n,
} from '../i18n';

const EMPTY_COMPONENTS: readonly PrepComponent[] = [];
const TIMER_PRESETS_SEC = [60, 180, 300, 900, 1800] as const;

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/** 统一读取结构化步骤（兼容只有旧版纯文本 steps 的老 SOP） */
function resolveSopSteps(recipe: Recipe | null): SopStep[] {
  if (!recipe) return [];
  if (recipe.structuredSteps && recipe.structuredSteps.length > 0) {
    return recipe.structuredSteps;
  }
  return (recipe.steps ?? []).map((title, idx) => ({
    stepOrder: idx + 1,
    title,
  }));
}

/** 比对编辑器草稿与已落库配方是否有未保存差异 */
export function isRecipeDirty(draft: Recipe | null, saved: Recipe | undefined): boolean {
  if (!draft) return false;
  if (!saved) return true;
  if (draft.name !== saved.name) return true;
  if ((draft.familyId ?? null) !== (saved.familyId ?? null)) return true;
  if ((draft.parentRecipeId ?? null) !== (saved.parentRecipeId ?? null)) return true;
  if ((draft.versionLabel ?? '') !== (saved.versionLabel ?? '')) return true;
  if ((draft.variantType ?? null) !== (saved.variantType ?? null)) return true;
  if (Boolean(draft.isCanonical) !== Boolean(saved.isCanonical)) return true;
  if (draft.technique !== saved.technique) return true;
  if ((draft.customDilution ?? 0) !== (saved.customDilution ?? 0)) return true;
  if ((draft.notes ?? '') !== (saved.notes ?? '')) return true;
  if ((draft.yieldMl ?? 0) !== (saved.yieldMl ?? 0)) return true;
  if ((draft.shelfLifeDays ?? 0) !== (saved.shelfLifeDays ?? 0)) return true;
  if ((draft.storageCondition ?? '') !== (saved.storageCondition ?? '')) return true;
  if ((draft.clarificationMethod ?? null) !== (saved.clarificationMethod ?? null)) return true;
  if ((draft.categoryId ?? null) !== (saved.categoryId ?? null)) return true;
  if (Boolean(draft.isHomemadeComponent) !== Boolean(saved.isHomemadeComponent)) return true;

  if (draft.lines.length !== saved.lines.length) return true;
  for (let i = 0; i < draft.lines.length; i += 1) {
    const a = draft.lines[i]!;
    const b = saved.lines[i]!;
    if (a.ingredientId !== b.ingredientId || a.volumeMl !== b.volumeMl || (a.note ?? '') !== (b.note ?? '')) {
      return true;
    }
  }

  const draftComps = draft.prepComponents ?? EMPTY_COMPONENTS;
  const savedComps = saved.prepComponents ?? EMPTY_COMPONENTS;
  if (draftComps.length !== savedComps.length) return true;
  for (let i = 0; i < draftComps.length; i += 1) {
    const a = draftComps[i]!;
    const b = savedComps[i]!;
    if (
      a.ingredientId !== b.ingredientId ||
      a.massG !== b.massG ||
      a.volumeMl !== b.volumeMl ||
      (a.note ?? '') !== (b.note ?? '')
    ) {
      return true;
    }
  }

  const draftSteps = draft.steps ?? [];
  const savedSteps = saved.steps ?? [];
  if (draftSteps.length !== savedSteps.length) return true;
  for (let i = 0; i < draftSteps.length; i += 1) {
    if (draftSteps[i] !== savedSteps[i]) return true;
  }

  if (JSON.stringify(draft.structuredSteps ?? []) !== JSON.stringify(saved.structuredSteps ?? [])) {
    return true;
  }

  if (JSON.stringify(draft.visualOverride ?? null) !== JSON.stringify(saved.visualOverride ?? null)) {
    return true;
  }

  const draftTags = draft.aromaTags ?? [];
  const savedTags = saved.aromaTags ?? [];
  if (draftTags.length !== savedTags.length) return true;
  for (let i = 0; i < draftTags.length; i += 1) {
    if (draftTags[i] !== savedTags[i]) return true;
  }

  return false;
}

export function HomemadeSopEditor({
  backLabel,
  onBack,
  onRegisterBack,
}: {
  backLabel?: string;
  onBack?: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
} = {}): React.JSX.Element {
  const c = useThemeColors();
  const { locale, isEn, tr } = useI18n();
  const glow = useGlow();
  const draft = useLiquidStore((s) => s.draft);
  const recipes = useLiquidStore((s) => s.recipes);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const setDraft = useLiquidStore((s) => s.setDraft);
  const selectRecipe = useLiquidStore((s) => s.selectRecipe);
  const saveDraft = useLiquidStore((s) => s.saveDraft);

  const [adding, setAdding] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [expandedStepIdx, setExpandedStepIdx] = useState<number | null>(null);

  // —— 吧台 SOP 分步执行模式状态 ——
  const [executing, setExecuting] = useState(false);
  const [execStepIdx, setExecStepIdx] = useState(0);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerDoneBanner, setTimerDoneBanner] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // SOP 执行模式自动启用 Android 屏幕常亮，退出或完成立即释放（04-android-native.md）
  useKeepScreenOn(executing);

  const resolvedSteps = useMemo(() => resolveSopSteps(draft), [draft]);

  useEffect(() => {
    if (!timerRunning) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    timerRef.current = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          setTimerDoneBanner(true);
          triggerHaptic('timer_done');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [timerRunning]);

  const stopExecution = useCallback((): void => {
    setTimerRunning(false);
    setTimerDoneBanner(false);
    setExecuting(false);
  }, []);

  const enterExecution = useCallback((): void => {
    const firstDur = resolvedSteps[0]?.criticalParams?.durationSeconds ?? 0;
    setExecStepIdx(0);
    setTimerSeconds(firstDur);
    setTimerRunning(false);
    setTimerDoneBanner(false);
    setExecuting(true);
    triggerHaptic('tap');
  }, [resolvedSteps]);

  const goExecStep = useCallback(
    (nextIdx: number): void => {
      const clamped = Math.max(0, Math.min(resolvedSteps.length - 1, nextIdx));
      setExecStepIdx(clamped);
      setTimerRunning(false);
      setTimerDoneBanner(false);
      setTimerSeconds(resolvedSteps[clamped]?.criticalParams?.durationSeconds ?? 0);
      triggerHaptic('tap');
    },
    [resolvedSteps],
  );

  const confirmExitExecution = useCallback(
    (afterExit?: () => void): boolean => {
      Alert.alert(
        timerRunning
          ? tr('倒计时进行中', 'Timer Running')
          : tr('退出 SOP 执行模式？', 'Exit SOP Execution?'),
        timerRunning
          ? tr(
              '当前步骤计时器仍在运行，退出将停止计时并释放屏幕常亮，确定退出吗？',
              'A step timer is still running. Leaving will stop the timer and release keep-awake. Exit anyway?',
            )
          : tr(
              '退出将结束当前分步执行进度并释放屏幕常亮，确定退出吗？',
              'Leaving will end this execution session and release keep-awake. Exit anyway?',
            ),
        [
          { text: tr('继续执行', 'Continue'), style: 'cancel' },
          {
            text: tr('退出执行', 'Exit'),
            style: 'destructive',
            onPress: () => {
              stopExecution();
              afterExit?.();
            },
          },
        ],
      );
      return true;
    },
    [timerRunning, stopExecution, tr],
  );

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
          '当前 SOP 有尚未保存的修改，离开前是否保存？',
          'This SOP has unsaved changes. Save before leaving?',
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
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (saving) return true;
      if (executing) {
        return confirmExitExecution();
      }
      if (adding) {
        setAdding(false);
        setAddQuery('');
        return true;
      }
      if (isDirty) {
        return confirmOrLeave(onBack);
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, saving, executing, confirmExitExecution, adding, isDirty, confirmOrLeave, onBack]);

  const comps = draft?.prepComponents ?? EMPTY_COMPONENTS;

  const candidates = useMemo(() => {
    const needle = addQuery.trim().toLowerCase();
    const used = new Set(comps.map((c) => c.ingredientId));
    return ingredients
      .filter((i) => !used.has(i.id))
      .filter(
        (i) =>
          needle === '' ||
          i.name.toLowerCase().includes(needle) ||
          (i.nameEn ?? '').toLowerCase().includes(needle),
      )
      .slice(0, 20);
  }, [ingredients, addQuery, comps]);

  // ⚠️ 所有 hook 都必须在下面这个早退之前。draft 从 null 变成有值时
  // hook 数量若发生变化，React 会抛 "Rendered more hooks than during the
  // previous render" 并卸载整棵树 —— 表现是整个界面冻结、所有按钮失灵。
  if (!draft) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        {backLabel !== undefined && onBack !== undefined ? (
          <BackBar label={backLabel} onBack={onBack} />
        ) : null}
        <ScreenEmpty
          title={tr('没有选中 SOP', 'No SOP Selected')}
          hint={tr('从配方库的「自制原料 SOP」里选一条。', 'Select one from the Homemade SOP list.')}
          icon="◇"
        />
      </View>
    );
  }

  const steps = resolvedSteps;
  const sopDisplayName = getSeedSopName(draft.name, locale);

  const update = (next: Partial<Recipe>): void => {
    setDraft({ ...draft, ...next });
  };

  const commitStructuredSteps = (nextSteps: SopStep[]): void => {
    const normalized = nextSteps.map((st, idx) => ({ ...st, stepOrder: idx + 1 }));
    update({
      structuredSteps: normalized,
      steps: normalized.map((st) => st.title),
    });
  };

  const patchComponent = (i: number, comp: PrepComponent): void => {
    update({ prepComponents: comps.map((c, k) => (k === i ? comp : c)) });
  };

  const setAmount = (i: number, value: number): void => {
    const c = comps[i]!;
    patchComponent(
      i,
      c.massG !== undefined
        ? { ingredientId: c.ingredientId, massG: value, ...(c.note !== undefined ? { note: c.note } : {}) }
        : { ingredientId: c.ingredientId, volumeMl: value, ...(c.note !== undefined ? { note: c.note } : {}) },
    );
  };

  /** 克 ⇄ 毫升。换单位时把数值原样带过去，让用户自己改成想要的数量 */
  const toggleUnit = (i: number): void => {
    const c = comps[i]!;
    const isGram = c.massG !== undefined;
    const amount = isGram ? (c.massG ?? 0) : (c.volumeMl ?? 0);
    patchComponent(
      i,
      isGram
        ? { ingredientId: c.ingredientId, volumeMl: amount, ...(c.note !== undefined ? { note: c.note } : {}) }
        : { ingredientId: c.ingredientId, massG: amount, ...(c.note !== undefined ? { note: c.note } : {}) },
    );
  };

  const removeComponent = (i: number): void => {
    update({ prepComponents: comps.filter((_, k) => k !== i) });
  };

  const addComponent = (ingredientId: string): void => {
    update({ prepComponents: [...comps, { ingredientId, massG: 100 }] });
    setAdding(false);
    setAddQuery('');
  };

  const patchStepTitle = (i: number, text: string): void => {
    commitStructuredSteps(steps.map((s, k) => (k === i ? { ...s, title: text } : s)));
  };

  const patchStepMeta = (i: number, patch: Partial<SopStep>): void => {
    commitStructuredSteps(steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  };

  const addStep = (): void => {
    commitStructuredSteps([...steps, { stepOrder: steps.length + 1, title: '' }]);
  };

  const removeStep = (i: number): void => {
    commitStructuredSteps(steps.filter((_, k) => k !== i));
    if (expandedStepIdx === i) setExpandedStepIdx(null);
  };

  const moveStep = (i: number, dir: -1 | 1): void => {
    const target = i + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const a = next[i]!;
    next[i] = next[target]!;
    next[target] = a;
    commitStructuredSteps(next);
  };

  // —— 吧台 SOP 分步执行视图（单手拇指底部操作 + 48dp+ 热区 + 屏幕常亮） ——
  if (executing) {
    const activeStep = steps[execStepIdx];
    const isLastStep = execStepIdx >= steps.length - 1;
    const params = activeStep?.criticalParams;
    return (
      <View className="flex-1 bg-bg">
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24, gap: 16 }}
        >
          <BackBar
            label={tr('退出执行', 'Exit')}
            title={sopDisplayName}
            onBack={() => void confirmExitExecution()}
          />

          <View className="flex-row items-center justify-between">
            <Eyebrow>{tr('SOP Execution · 屏幕常亮已启用', 'SOP Execution · Keep Awake On')}</Eyebrow>
            <Mono className="text-[13px] font-bold text-accent">
              {steps.length > 0 ? `${execStepIdx + 1} / ${steps.length}` : '0 / 0'}
            </Mono>
          </View>

          {activeStep ? (
            <GlassCard className="gap-4">
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Text className="text-[12px] font-bold text-accent">
                  {isEn ? `Step ${execStepIdx + 1}` : `第 ${execStepIdx + 1} 步`}
                </Text>
                {activeStep.techniqueType ? (
                  <View className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1">
                    <Text className="text-[11px] font-semibold text-accent">
                      {getModernTechniqueLabel(activeStep.techniqueType, locale)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text className="text-[20px] font-bold leading-8 text-ink">
                {activeStep.title
                  ? getSopStepDisplay(activeStep.title, locale)
                  : tr('（该步骤未填写内容）', '(No step description)')}
              </Text>

              {params &&
              (params.temperatureCelsius !== undefined ||
                params.pressureBar !== undefined ||
                params.rpm !== undefined ||
                params.durationSeconds !== undefined) ? (
                <View className="flex-row flex-wrap gap-2">
                  {params.temperatureCelsius !== undefined ? (
                    <View className="rounded-xl border border-too-sweet/40 bg-too-sweet/10 px-3 py-2">
                      <Text className="text-[10px] text-dim">{tr('目标温度', 'Target Temp')}</Text>
                      <Mono className="text-[16px] font-bold text-too-sweet">
                        {params.temperatureCelsius} ℃
                      </Mono>
                    </View>
                  ) : null}
                  {params.durationSeconds !== undefined ? (
                    <View className="rounded-xl border border-balanced/40 bg-balanced/10 px-3 py-2">
                      <Text className="text-[10px] text-dim">{tr('工艺时长', 'Duration')}</Text>
                      <Mono className="text-[16px] font-bold text-balanced">
                        {formatCountdown(params.durationSeconds)}
                      </Mono>
                    </View>
                  ) : null}
                  {params.pressureBar !== undefined ? (
                    <View className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2">
                      <Text className="text-[10px] text-dim">{tr('工作压力', 'Pressure')}</Text>
                      <Mono className="text-[16px] font-bold text-accent">
                        {params.pressureBar} bar
                      </Mono>
                    </View>
                  ) : null}
                  {params.rpm !== undefined ? (
                    <View className="rounded-xl border border-spirit-forward/40 bg-spirit-forward/10 px-3 py-2">
                      <Text className="text-[10px] text-dim">{tr('离心转速', 'Centrifuge')}</Text>
                      <Mono className="text-[16px] font-bold text-spirit-forward">
                        {params.rpm} RPM
                      </Mono>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {activeStep.filtrationSpec ? (
                <View className="rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 py-2.5">
                  <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                    {tr('过滤耗材标准', 'Filtration Spec')}
                  </Text>
                  <Text className="mt-1 text-[13px] font-medium text-ink">
                    {activeStep.filtrationSpec}
                  </Text>
                </View>
              ) : null}
            </GlassCard>
          ) : (
            <ScreenEmpty
              title={tr('暂无工序步骤', 'No Procedure Steps')}
              hint={tr('请先在编辑模式下添加至少一步工序。', 'Add at least one step in edit mode first.')}
              icon="◇"
            />
          )}

          {/* 吧台工艺倒计时器（48dp+ 盲操热区 + tabular-nums） */}
          <GlassCard className="gap-4">
            <View className="flex-row items-center justify-between">
              <Eyebrow>{tr('工艺计时器', 'Process Timer')}</Eyebrow>
              {timerDoneBanner ? (
                <Text className="text-[12px] font-bold text-balanced">
                  {tr('✓ 计时结束', '✓ Timer Done')}
                </Text>
              ) : null}
            </View>

            <View className="items-center py-2">
              <Mono
                className={cx(
                  'text-[52px] font-bold tracking-tight',
                  timerDoneBanner
                    ? 'text-balanced'
                    : timerRunning
                      ? 'text-too-sweet'
                      : 'text-ink',
                )}
              >
                {formatCountdown(timerSeconds)}
              </Mono>
            </View>

            <View className="flex-row flex-wrap gap-2">
              {TIMER_PRESETS_SEC.map((sec) => (
                <Pill
                  key={sec}
                  label={`${sec / 60} min`}
                  active={timerSeconds === sec && !timerRunning}
                  onPress={() => {
                    setTimerRunning(false);
                    setTimerDoneBanner(false);
                    setTimerSeconds(sec);
                    triggerHaptic('tap');
                  }}
                />
              ))}
            </View>

            <View className="flex-row gap-3">
              <PressableRow
                onPress={() => {
                  if (timerSeconds <= 0) return;
                  setTimerDoneBanner(false);
                  setTimerRunning((v) => !v);
                  triggerHaptic('tap');
                }}
                accessibilityRole="button"
                className={cx(
                  'h-[52px] flex-1 items-center justify-center rounded-2xl',
                  timerRunning ? 'bg-too-sweet' : 'bg-accent',
                )}
              >
                <Text className="text-[15px] font-bold text-on-accent">
                  {timerRunning ? tr('暂停计时', 'Pause') : tr('开始计时', 'Start Timer')}
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() => {
                  setTimerRunning(false);
                  setTimerDoneBanner(false);
                  setTimerSeconds(activeStep?.criticalParams?.durationSeconds ?? 0);
                  triggerHaptic('tap');
                }}
                accessibilityRole="button"
                className="h-[52px] min-w-[88px] items-center justify-center rounded-2xl border border-veil/15 bg-veil/[0.04] px-4"
              >
                <Text className="text-[14px] font-semibold text-muted">{tr('重置', 'Reset')}</Text>
              </PressableRow>
            </View>
          </GlassCard>

          {draft.storageCondition || draft.shelfLifeDays ? (
            <GlassCard className="gap-1.5">
              <Eyebrow>{tr('成品储存标准', 'Storage Standard')}</Eyebrow>
              <Text className="text-[13px] text-soft">
                {draft.storageCondition || tr('建议密封冷藏保存', 'Store sealed and refrigerated')}
                {draft.shelfLifeDays
                  ? isEn
                    ? ` · Shelf life ${draft.shelfLifeDays} d`
                    : ` · 保质期 ${draft.shelfLifeDays} 天`
                  : ''}
              </Text>
            </GlassCard>
          ) : null}
        </ScrollView>

        {/* 单手拇指置底核心操作栏（>= 52dp，间距 >= 12px） */}
        <View className="flex-row gap-3 border-t border-veil/10 bg-surface px-5 py-3.5">
          <PressableRow
            onPress={() => goExecStep(execStepIdx - 1)}
            disabled={execStepIdx <= 0}
            accessibilityRole="button"
            className={cx(
              'h-[52px] flex-1 items-center justify-center rounded-2xl border border-veil/15 bg-veil/[0.04]',
              execStepIdx <= 0 && 'opacity-40',
            )}
          >
            <Text className="text-[14px] font-semibold text-muted">
              {tr('← 上一步', '← Previous')}
            </Text>
          </PressableRow>

          <PressableRow
            onPress={() => {
              if (isLastStep) {
                triggerHaptic('step_done');
                stopExecution();
              } else {
                triggerHaptic('step_done');
                goExecStep(execStepIdx + 1);
              }
            }}
            accessibilityRole="button"
            className="h-[52px] flex-[1.5] items-center justify-center rounded-2xl bg-balanced"
          >
            <Text className="text-[15px] font-bold text-on-accent">
              {isLastStep ? tr('✓ 完成 SOP', '✓ Finish SOP') : tr('下一步 →', 'Next →')}
            </Text>
          </PressableRow>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 56, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      {backLabel !== undefined && onBack !== undefined ? (
        <BackBar label={backLabel} title={sopDisplayName} onBack={() => void confirmOrLeave(onBack)} />
      ) : null}

      <View className="gap-1.5">
        <Eyebrow>Homemade Component · SOP</Eyebrow>
        <Text className="text-[26px] font-bold tracking-tight text-ink">{sopDisplayName}</Text>
        <Text className="text-[11px] text-muted">
          {tr(
            '自制原料与现代工艺 SOP · 非成品酒，支持分步计时与屏幕常亮执行',
            'Homemade prep & modern process SOP · Supports step-by-step timer with keep-awake',
          )}
        </Text>
      </View>

      {steps.length > 0 ? (
        <View style={glow(c.balanced, 16, 0.35)}>
          <PressableRow
            onPress={enterExecution}
            accessibilityRole="button"
            testID="sop-start-execution"
            className="h-[52px] items-center justify-center rounded-2xl bg-balanced"
          >
            <Text className="text-[15px] font-bold text-on-accent">
              {tr(
                '▶ 进入吧台分步执行模式（屏幕常亮 + 计时器）',
                '▶ Start Step-by-Step Execution (Keep Awake + Timer)',
              )}
            </Text>
          </PressableRow>
        </View>
      ) : null}

      <GlassCard className="gap-4">
        <Eyebrow>{tr('基本信息', 'Basic Info')}</Eyebrow>
        <View className="gap-2">
          <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
            {tr('SOP 名称', 'SOP Name')}
          </Text>
          <TextInput
            value={draft.name}
            onChangeText={(name) => update({ name })}
            placeholder={tr('例如：SOP：香茅糖浆（1 L）', 'e.g. SOP: Lemongrass Syrup (1 L)')}
            placeholderTextColor={c.faint}
            selectionColor={c.accent}
            className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-4 text-[15px] text-ink"
          />
        </View>
        <View className="flex-row gap-3">
          <NumericField
            label={tr('产出量', 'Batch Yield')}
            value={draft.yieldMl ?? 0}
            onChange={(v) => update({ yieldMl: v })}
            min={0}
            max={50000}
            step={50}
            unit="ml"
            hint={tr('这一锅大概能做多少，备料时按它缩放', 'Approx. batch yield for scaling')}
          />
          <NumericField
            label={tr('保质期', 'Shelf Life')}
            value={draft.shelfLifeDays ?? 0}
            onChange={(v) => update({ shelfLifeDays: v })}
            min={0}
            max={730}
            step={1}
            unit={tr('天', 'd')}
          />
        </View>
        <View className="gap-2">
          <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
            {tr('储存温度与避光要求', 'Storage Condition')}
          </Text>
          <TextInput
            value={draft.storageCondition ?? ''}
            onChangeText={(storageCondition) => update({ storageCondition })}
            placeholder={tr('例如：2–4 ℃ 避光冷藏密封', 'e.g. Sealed, 2–4 °C, away from light')}
            placeholderTextColor={c.faint}
            selectionColor={c.accent}
            className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-4 text-[14px] text-ink"
          />
        </View>
      </GlassCard>

      {/* —— 成分 —— */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>{isEn ? `Components · ${comps.length}` : `成分 · ${comps.length} 项`}</Eyebrow>
          <Text className="text-[10px] leading-4 text-muted">
            {tr(
              '固体按克称，液体按毫升量。每项均可切换单位或删除。',
              'Weigh solids in grams and measure liquids in ml. Toggle units or remove any row.',
            )}
          </Text>
        </View>

        <DashedLine />

        {comps.length === 0 ? (
          <Text className="text-[11px] text-dim">
            {tr('还没有成分。点下面的「＋ 添加成分」。', 'No components yet. Tap "+ Add Component" below.')}
          </Text>
        ) : (
          comps.map((comp, i) => {
            const ing = index.get(comp.ingredientId);
            const isGram = comp.massG !== undefined;
            return (
              <View
                key={`${comp.ingredientId}-${i}`}
                className="gap-3 rounded-xl border border-veil/10 bg-veil/[0.03] p-3.5"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-1 gap-0.5">
                    <Text className="text-[15px] font-semibold text-ink">
                      {ing ? getIngredientName(ing, locale) : comp.ingredientId}
                    </Text>
                    <Text className="text-[10px] text-dim">
                      {ing
                        ? getCategoryLabel(ing.category as ComponentCategory, locale)
                        : tr('原料已删除', 'Deleted ingredient')}
                    </Text>
                  </View>
                  <PressableRow
                    onPress={() => toggleUnit(i)}
                    accessibilityRole="button"
                    className="h-12 items-center justify-center rounded-xl border border-accent/40 bg-accent/[0.08] px-3"
                  >
                    <Text className="text-[11px] font-bold text-accent">
                      {isGram ? tr('按克 (g)', 'Grams (g)') : tr('按毫升 (ml)', 'Volume (ml)')}
                    </Text>
                  </PressableRow>
                  <PressableRow
                    onPress={() => removeComponent(i)}
                    accessibilityRole="button"
                    className="h-12 items-center justify-center rounded-xl border border-too-sour/35 px-3"
                  >
                    <Text className="text-[11px] font-semibold text-too-sour/90">
                      {tr('移除', 'Remove')}
                    </Text>
                  </PressableRow>
                </View>
                <NumericField
                  label={isGram ? tr('投料重量', 'Weight') : tr('投料体积', 'Volume')}
                  value={isGram ? (comp.massG ?? 0) : (comp.volumeMl ?? 0)}
                  onChange={(v) => setAmount(i, v)}
                  min={0}
                  max={20000}
                  step={isGram ? 5 : 10}
                  unit={isGram ? 'g' : 'ml'}
                />
              </View>
            );
          })
        )}

        {adding ? (
          <View className="gap-3 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
            <SearchInput
              value={addQuery}
              onChangeText={setAddQuery}
              placeholder={tr('搜名称或英文名，如「糖」「水」', 'Search ingredients, e.g. sugar, water')}
            />
            {candidates.length === 0 ? (
              <Text className="text-[10px] leading-4 text-dim">
                {tr(
                  '没有匹配的原料。需要新原料的话，去「原料」页新建一条。',
                  'No matching ingredients. Create new ones in the Library tab.',
                )}
              </Text>
            ) : (
              candidates.map((ing) => (
                <View
                  key={ing.id}
                  className="flex-row items-center justify-between gap-3 border-b border-veil/5 py-2"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-[13px] font-semibold text-ink">
                      {getIngredientName(ing, locale)}
                    </Text>
                    <Text className="text-[10px] text-dim">
                      {getCategoryLabel(ing.category, locale)}
                    </Text>
                  </View>
                  <PressableRow
                    onPress={() => addComponent(ing.id)}
                    className="rounded-lg border border-accent/40 px-3 py-1.5"
                  >
                    <Text className="text-[11px] font-semibold text-accent">{tr('添加', 'Add')}</Text>
                  </PressableRow>
                </View>
              ))
            )}
            <PressableRow
              onPress={() => setAdding(false)}
              className="h-10 items-center justify-center rounded-xl border border-veil/10"
            >
              <Text className="text-[11px] font-semibold text-muted">
                {tr('收起列表', 'Close List')}
              </Text>
            </PressableRow>
          </View>
        ) : (
          <PressableRow
            onPress={() => setAdding(true)}
            className="h-11 items-center justify-center rounded-xl border border-dashed border-veil/15 bg-veil/[0.02]"
          >
            <Text className="text-[12px] font-semibold text-muted">
              {tr('＋ 添加成分', '+ Add Component')}
            </Text>
          </PressableRow>
        )}
      </GlassCard>

      {/* —— 工序 —— */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>{isEn ? `Procedure · ${steps.length} steps` : `制作工序 · ${steps.length} 步`}</Eyebrow>
          <Text className="text-[10px] leading-4 text-muted">
            {tr(
              '一步一条，按顺序执行。温度与时间建议写在对应的那一步里。',
              'One action per step in order. Add temperatures and timings in critical params.',
            )}
          </Text>
        </View>

        <DashedLine />

        {steps.length === 0 ? (
          <Text className="text-[11px] text-dim">
            {tr('还没有工序。点下面的「＋ 添加一步」。', 'No steps yet. Tap "+ Add Step" below.')}
          </Text>
        ) : (
          steps.map((s, i) => {
            const isExpanded = expandedStepIdx === i;
            const cp = s.criticalParams ?? {};
            return (
              <View key={`step-${i}`} className="gap-3 rounded-xl border border-veil/10 bg-veil/[0.02] p-3.5">
                <View className="flex-row items-center gap-2">
                  <Text className="flex-1 text-[12px] font-bold text-accent">
                    {isEn ? `Step ${i + 1}` : `第 ${i + 1} 步`}
                    {s.techniqueType ? ` · ${getModernTechniqueLabel(s.techniqueType, locale)}` : ''}
                  </Text>
                  <PressableRow
                    onPress={() => setExpandedStepIdx(isExpanded ? null : i)}
                    className="h-12 items-center justify-center rounded-xl border border-accent/30 bg-accent/[0.06] px-3"
                  >
                    <Text className="text-[11px] font-semibold text-accent">
                      {isExpanded ? tr('收起参数', 'Hide Params') : tr('工艺参数', 'Params')}
                    </Text>
                  </PressableRow>
                  <PressableRow
                    onPress={() => moveStep(i, -1)}
                    className="h-12 min-w-[48px] items-center justify-center rounded-xl border border-veil/10 px-2.5"
                  >
                    <Text className="text-[11px] text-muted">↑</Text>
                  </PressableRow>
                  <PressableRow
                    onPress={() => moveStep(i, 1)}
                    className="h-12 min-w-[48px] items-center justify-center rounded-xl border border-veil/10 px-2.5"
                  >
                    <Text className="text-[11px] text-muted">↓</Text>
                  </PressableRow>
                  <PressableRow
                    onPress={() => removeStep(i)}
                    className="h-12 items-center justify-center rounded-xl border border-too-sour/35 px-3"
                  >
                    <Text className="text-[11px] font-semibold text-too-sour/90">
                      {tr('删除', 'Delete')}
                    </Text>
                  </PressableRow>
                </View>

                <TextInput
                  value={s.title}
                  onChangeText={(t) => patchStepTitle(i, t)}
                  multiline
                  placeholder={tr(
                    '例如：水烧至刚沸后离火 / 4℃ 冷藏凝结后双层咖啡滤纸过滤',
                    'e.g. Bring water just to a boil / Chill to 4°C then strain through coffee filters',
                  )}
                  placeholderTextColor={c.faint}
                  selectionColor={c.accent}
                  className="min-h-[64px] rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2.5 text-[13px] leading-5 text-ink"
                />

                {isExpanded ? (
                  <View className="gap-3 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
                    <Text className="text-[10px] font-semibold uppercase tracking-[1.4px] text-dim">
                      {tr('现代工艺类型', 'Modern Technique')}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      {MODERN_TECHNIQUE_TYPES.map((tech: ModernTechniqueType) => (
                        <Pill
                          key={tech}
                          label={getModernTechniqueLabel(tech, locale)}
                          active={s.techniqueType === tech}
                          onPress={() => patchStepMeta(i, { techniqueType: tech })}
                        />
                      ))}
                    </View>

                    <View className="flex-row gap-2">
                      <NumericField
                        label={tr('温度', 'Temp')}
                        value={cp.temperatureCelsius ?? 0}
                        onChange={(v) =>
                          patchStepMeta(i, {
                            criticalParams: { ...cp, temperatureCelsius: v },
                          })
                        }
                        min={-30}
                        max={120}
                        step={1}
                        unit="℃"
                      />
                      <NumericField
                        label={tr('时长', 'Duration')}
                        value={cp.durationSeconds ?? 0}
                        onChange={(v) =>
                          patchStepMeta(i, {
                            criticalParams: { ...cp, durationSeconds: Math.max(0, Math.round(v)) },
                          })
                        }
                        min={0}
                        max={86400}
                        step={60}
                        unit="s"
                      />
                    </View>

                    <View className="flex-row gap-2">
                      <NumericField
                        label={tr('压力', 'Pressure')}
                        value={cp.pressureBar ?? 0}
                        onChange={(v) =>
                          patchStepMeta(i, {
                            criticalParams: { ...cp, pressureBar: v },
                          })
                        }
                        min={0}
                        max={20}
                        step={0.5}
                        unit="bar"
                      />
                      <NumericField
                        label={tr('离心转速', 'Centrifuge')}
                        value={cp.rpm ?? 0}
                        onChange={(v) =>
                          patchStepMeta(i, {
                            criticalParams: { ...cp, rpm: Math.max(0, Math.round(v)) },
                          })
                        }
                        min={0}
                        max={15000}
                        step={500}
                        unit="RPM"
                      />
                    </View>

                    <View className="gap-1.5">
                      <Text className="text-[10px] font-semibold uppercase tracking-[1.4px] text-dim">
                        {tr('过滤耗材标准', 'Filtration Spec')}
                      </Text>
                      <TextInput
                        value={s.filtrationSpec ?? ''}
                        onChangeText={(filtrationSpec) => patchStepMeta(i, { filtrationSpec })}
                        placeholder={tr(
                          '例如：100目滤网初滤 -> 咖啡滤纸精滤',
                          'e.g. 100-mesh strainer -> coffee filter',
                        )}
                        placeholderTextColor={c.faint}
                        selectionColor={c.accent}
                        className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[13px] text-ink"
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })
        )}

        <PressableRow
          onPress={addStep}
          className="h-12 items-center justify-center rounded-xl border border-dashed border-veil/15 bg-veil/[0.02]"
        >
          <Text className="text-[12px] font-semibold text-muted">
            {tr('＋ 添加一步', '+ Add Step')}
          </Text>
        </PressableRow>
      </GlassCard>

      <GlassCard className="gap-3">
        <Eyebrow>{tr('备注', 'Notes')}</Eyebrow>
        <TextInput
          value={draft.notes ?? ''}
          onChangeText={(notes) => update({ notes })}
          multiline
          placeholder={tr(
            '例如：这是默认比例，想更耐稀释就改做 2:1',
            'e.g. Baseline 1:1 ratio; use 2:1 for stronger dilution resistance',
          )}
          placeholderTextColor={c.faint}
          selectionColor={c.accent}
          className="min-h-[72px] rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2.5 text-[13px] leading-5 text-ink"
        />
      </GlassCard>

      <View className="gap-3">
        <View style={glow(c.accent, 18, 0.35)}>
          <PressableRow
            onPress={() => void handleSave()}
            disabled={saving}
            accessibilityRole="button"
            className={cx(
              'h-[52px] items-center justify-center rounded-2xl bg-accent',
              saving && 'opacity-60',
            )}
          >
            <Text className="text-[15px] font-bold text-on-accent">
              {saving ? tr('保存中…', 'Saving…') : tr('保存 SOP', 'Save SOP')}
            </Text>
          </PressableRow>
        </View>
        <PressableRow
          onPress={revertDraft}
          disabled={saving}
          accessibilityRole="button"
          className={cx(
            'h-12 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]',
            saving && 'opacity-60',
          )}
        >
          <Text className="text-[13px] font-semibold text-muted">
            {tr('放弃修改', 'Discard Changes')}
          </Text>
        </PressableRow>
      </View>
    </ScrollView>
  );
}
