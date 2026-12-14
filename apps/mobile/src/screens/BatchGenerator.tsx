/**
 * BatchGenerator —— Pre-batch 备料单生成器（LiquidEngine 深色液态风）。
 *
 * 现场逻辑不变：
 *   输入目标杯数（或目标容量）→ 选损耗率 → 选水份处理 → 出一张能打印的称重单。
 *
 * 视觉这次做成「Prep Receipt」小票：
 *   - 等宽大数字标克重，打印出来吧台远远就能看清
 *   - 每行可点勾选，勾掉后划线 + 降透明度，避免重复投料
 *   - 顶部有单号 / 生成时间 / 投料倍率，分享出去是一张完整的单子
 *
 * 关键交互：
 *   - 目标可以用「杯数」或「容量」两种方式给，吧台两种说法都有
 *   - 损耗率用预设按钮（奶洗 15% / 离心 5% / 无损耗），不让人手打小数
 *   - 水份处理 A/B 用大按钮，因为选错会毁掉一整桶
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import type { BatchTarget, PrepSheet, ResolvedLocale, WaterHandling } from '@liquid/types';
import { formatPrepSheetCsv, YIELD_LOSS_PRESETS } from '@liquid/core';
import { useLiquidStore, usePrepSheet } from '@liquid/state';
import { saveBackupToDownloads, triggerHaptic, useKeepScreenOn } from '../native/barNative';
import { BackBar } from '../ui/BackBar';
import { PhysicsAccuracyBanner } from '../ui/PhysicsAccuracyBanner';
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
  useGlow,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';
import { getIngredientName, useI18n } from '../i18n';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';

type TargetMode = 'servings' | 'volume' | 'bottle';

const SERVING_PRESETS = [1, 10, 25, 50, 100] as const;
const VOLUME_PRESETS = [1000, 2500, 5000, 10000] as const;
const BOTTLE_COUNT_PRESETS = [1, 2, 3, 5] as const;
const BOTTLE_SIZE_PRESETS = [700, 750, 1000] as const;

const LOSS_PRESETS: { labelZh: string; labelEn: string; value: number; hintZh: string; hintEn: string }[] = [
  { labelZh: '无损耗', labelEn: 'No loss', value: YIELD_LOSS_PRESETS.none, hintZh: '直接混合', hintEn: 'Direct mix' },
  { labelZh: '离心 5%', labelEn: 'Centrifuge 5%', value: YIELD_LOSS_PRESETS.centrifuge, hintZh: '离心澄清', hintEn: 'Centrifugal' },
  { labelZh: '硅藻土 8%', labelEn: 'Supercel 8%', value: YIELD_LOSS_PRESETS.supercel, hintZh: '过滤澄清', hintEn: 'Filtration' },
  { labelZh: '奶洗 15%', labelEn: 'Milk Wash 15%', value: YIELD_LOSS_PRESETS.milkWash, hintZh: '牛奶澄清', hintEn: 'Clarified' },
];

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 从 recipeId 派生一个短单号（FNV-1a），比直接截 uuid 好看也好念 */
function batchCode(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(5, '0').slice(-5);
}

/** 把小票内容拼成纯文本，分享出去能直接贴到群里 */
function buildReceiptText(sheet: PrepSheet, locale: ResolvedLocale = 'zh'): string {
  const displayName = splitBilingualRecipeName(sheet.meta.recipeName, locale).primary;
  const isEn = locale === 'en';
  const head = [
    `${displayName} · ${sheet.meta.targetDescription}`,
    isEn
      ? `${sheet.meta.waterHandling === 'premixed' ? 'Pre-diluted' : 'Concentrate'} · Scale ×${sheet.meta.scaleFactor.toFixed(3)} · ${formatTime(sheet.meta.generatedAt)}`
      : `${sheet.meta.waterHandling === 'premixed' ? '含融水' : '无水浓缩'} · 投料倍率 ×${sheet.meta.scaleFactor.toFixed(3)} · 生成 ${formatTime(sheet.meta.generatedAt)}`,
    '————————————————',
  ];
  const body = sheet.lines.map((l) => `☐ ${l.name}   ${l.weighG.toFixed(0)} g`);
  const tail = [
    '————————————————',
    isEn
      ? `Ingredients ${sheet.totalIngredientG.toFixed(0)} g`
      : `原料总重 ${sheet.totalIngredientG.toFixed(0)} g`,
    ...(sheet.dilutionWaterG > 0
      ? [
          isEn
            ? `Dilution Water ${sheet.dilutionWaterG.toFixed(0)} g`
            : `稀释水 ${sheet.dilutionWaterG.toFixed(0)} g`,
        ]
      : []),
    isEn
      ? `Total Batch Weight ${sheet.totalBatchWeightG.toFixed(0)} g`
      : `备料总重 ${sheet.totalBatchWeightG.toFixed(0)} g`,
  ];
  return [...head, ...body, ...tail].join('\n');
}

export function BatchGenerator({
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
  const ingredients = useLiquidStore((s) => s.ingredients);
  const history = useLiquidStore((s) => s.history);
  const appendHistory = useLiquidStore((s) => s.appendHistory);

  // 进入 Pre-batch 称重清单页自动启用屏幕常亮（FLAG_KEEP_SCREEN_ON），离开自动释放
  useKeepScreenOn(draft !== null);

  const ingredientMap = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients],
  );

  const bottleCandidates = useMemo(() => {
    if (!draft) return [];
    const seen = new Set<string>();
    const list: { ingredientId: string; name: string; abv: number; packSizeMl: number }[] = [];
    for (const line of draft.lines) {
      if (!(line.volumeMl > 0) || seen.has(line.ingredientId)) continue;
      seen.add(line.ingredientId);
      const ing = ingredientMap.get(line.ingredientId);
      list.push({
        ingredientId: line.ingredientId,
        name: ing ? getIngredientName(ing, locale) : line.ingredientId,
        abv: ing?.abv ?? 0,
        packSizeMl: ing?.packSizeMl ?? 700,
      });
    }
    // 核心基酒（最高酒精度）排在首位
    return list.sort((a, b) => b.abv - a.abv);
  }, [draft, ingredientMap, locale]);

  const [mode, setMode] = useState<TargetMode>('servings');
  const [servings, setServings] = useState(25);
  const [volumeMl, setVolumeMl] = useState(5000);
  const [bottleIngredientId, setBottleIngredientId] = useState<string>('');
  const [bottleCount, setBottleCount] = useState(1);
  const [bottleSizeMl, setBottleSizeMl] = useState(700);
  const [lossRate, setLossRate] = useState(0);
  const [waterHandling, setWaterHandling] = useState<WaterHandling>('premixed');
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // 自定义技法时，融水率由用户给；其它技法交给引擎按公式取
  const [overrideDilution, setOverrideDilution] = useState(
    draft?.customDilution !== undefined ? draft.customDilution : 0.28,
  );

  useEffect(() => {
    setOverrideDilution(draft?.customDilution !== undefined ? draft.customDilution : 0.28);
    setLossRate(draft?.batchLossRate ?? 0);
    setChecked({});
    setShareNote(null);
  }, [draft?.id, draft?.customDilution, draft?.batchLossRate]);

  useEffect(() => {
    const first = bottleCandidates[0];
    if (!first) {
      setBottleIngredientId('');
      return;
    }
    if (!bottleCandidates.some((item) => item.ingredientId === bottleIngredientId)) {
      setBottleIngredientId(first.ingredientId);
      setBottleSizeMl(first.packSizeMl || 700);
    }
  }, [bottleCandidates, bottleIngredientId]);

  const activeBottleId = bottleIngredientId || bottleCandidates[0]?.ingredientId || '';

  const target: BatchTarget = useMemo(() => {
    if (mode === 'servings') return { kind: 'servings', servings };
    if (mode === 'volume') return { kind: 'volume', totalVolumeMl: volumeMl };
    return {
      kind: 'bottle',
      ingredientId: activeBottleId,
      bottleCount,
      bottleSizeMl,
    };
  }, [mode, servings, volumeMl, activeBottleId, bottleCount, bottleSizeMl]);

  const isCustomTechnique = draft?.technique === 'custom';

  const { sheet, error } = usePrepSheet({
    target,
    yieldLossRate: lossRate,
    waterHandling,
    ...(isCustomTechnique ? { overrideDilution } : {}),
    locale,
  });

  const checkedCount = sheet ? sheet.lines.filter((l) => checked[l.ingredientId]).length : 0;

  // 称重核对进行中按返回键二次确认，防湿手误退丢失进度（03-bar-ui-tailwind.md）
  const confirmLeaveIfWeighing = useCallback(
    (leaveAction?: () => void): boolean => {
      if (checkedCount === 0) {
        leaveAction?.();
        return false;
      }
      Alert.alert(
        tr('称重核对进行中', 'Weighing In Progress'),
        isEn
          ? `${checkedCount} ingredient(s) checked off. Leaving will clear your current checklist. Leave anyway?`
          : `当前已勾选 ${checkedCount} 项原料，离开将清空本轮称重进度，确定离开吗？`,
        [
          { text: tr('继续称重', 'Keep Weighing'), style: 'cancel' },
          {
            text: tr('确认离开', 'Leave'),
            style: 'destructive',
            onPress: () => {
              setChecked({});
              leaveAction?.();
            },
          },
        ],
      );
      return true;
    },
    [checkedCount, isEn, tr],
  );

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (checkedCount > 0) {
        return confirmLeaveIfWeighing(onBack);
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, checkedCount, confirmLeaveIfWeighing, onBack]);

  if (!draft) {
    return (
      <View className="flex-1 gap-4 bg-bg px-5 pt-5">
        {backLabel !== undefined && onBack !== undefined ? (
          <BackBar label={backLabel} onBack={onBack} />
        ) : null}
        <ScreenEmpty
          title={tr('先选一个配方', 'Select a Recipe First')}
          hint={tr('备料单需要一个基础配方才能放大。', 'A base recipe is required to generate a pre-batch sheet.')}
          icon="⊞"
        />
      </View>
    );
  }

  const toggleCheck = (id: string): void => {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      const nextCount = sheet ? sheet.lines.filter((l) => next[l.ingredientId]).length : 0;
      if (sheet && sheet.lines.length > 0 && nextCount === sheet.lines.length) {
        triggerHaptic('step_done');
      } else {
        triggerHaptic('tap');
      }
      return next;
    });
  };

  const draftDisplayName = splitBilingualRecipeName(draft.name, locale).primary;

  const handleExportCsv = async (): Promise<void> => {
    if (!sheet) return;
    const csv = formatPrepSheetCsv(sheet, locale);
    const displayName = splitBilingualRecipeName(sheet.meta.recipeName, locale).primary;
    const safeName = displayName.replace(/[\\/:*?"<>|\s]+/g, '-');
    const filename = `prebatch-${safeName}-${new Date().toISOString().slice(0, 10)}.csv`;
    const res = await saveBackupToDownloads(filename, csv, 'text/csv');
    if (res.savedPath) {
      triggerHaptic('step_done');
      setShareNote(
        isEn ? `Exported CSV to ${res.savedPath}` : `已导出 CSV 至 ${res.savedPath}`,
      );
      return;
    }
    try {
      await Share.share({
        message: csv,
        title: isEn ? `${displayName} Prep Sheet CSV` : `${displayName} 备料单 CSV`,
      });
      setShareNote(tr('已打开系统分享导出 CSV', 'Opened system share sheet for CSV'));
    } catch {
      setShareNote(
        res.error
          ? isEn
            ? `Export failed: ${res.error}`
            : `导出失败：${res.error}`
          : tr('当前环境不支持 CSV 导出', 'CSV export is unavailable in this environment'),
      );
    }
  };

  const handleSaveHistory = (): void => {
    if (!sheet) return;
    void appendHistory({
      id: `batch-${Date.now().toString(36)}`,
      recipeId: sheet.meta.recipeId,
      recipeName: sheet.meta.recipeName,
      servings: sheet.meta.servings,
      targetVolumeMl: sheet.meta.targetVolumeMl,
      waterHandling: sheet.meta.waterHandling,
      yieldLossRate: sheet.meta.yieldLossRate,
      totalBatchWeightG: sheet.totalBatchWeightG,
      sheet,
      createdAt: new Date().toISOString(),
    });
    setShareNote(tr('已存入历史记录', 'Saved to batch history'));
  };

  const handleShare = async (): Promise<void> => {
    if (!sheet) return;
    const displayName = splitBilingualRecipeName(sheet.meta.recipeName, locale).primary;
    const message = buildReceiptText(sheet, locale);
    try {
      await Share.share({
        message,
        title: isEn ? `${displayName} Prep Sheet` : `${displayName} 备料单`,
      });
      setShareNote(tr('已打开系统分享', 'Opened system share sheet'));
    } catch {
      // Web / 部分模拟器没有系统分享，退回剪贴板
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(message);
          setShareNote(tr('已复制备料单到剪贴板', 'Copied prep sheet to clipboard'));
          return;
        } catch {
          // fallthrough
        }
      }
      setShareNote(tr('当前环境不支持分享', 'Sharing is not supported in this environment'));
    }
  };

  const allChecked = sheet !== null && sheet.lines.length > 0 && checkedCount === sheet.lines.length;
  const batchNo = sheet ? `LE-${batchCode(sheet.meta.recipeId)}` : '——';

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
      {backLabel !== undefined && onBack !== undefined ? (
        <BackBar
          label={backLabel}
          title={draftDisplayName}
          onBack={() => void confirmLeaveIfWeighing(onBack)}
        />
      ) : null}

      {/* 标题 */}
      <View className="gap-1.5">
        <Eyebrow>{tr('Pre-batch Station · 屏幕常亮已启用', 'Pre-batch Station · Keep Awake On')}</Eyebrow>
        <Text className="text-[28px] font-bold tracking-tight text-ink">
          {tr('称重备料单', 'Pre-batch Sheet')}
        </Text>
        <View className="mt-1 flex-row flex-wrap items-center gap-2">
          <MetaChip>{draftDisplayName}</MetaChip>
          <MetaChip>
            {waterHandling === 'premixed'
              ? tr('A · 含融水', 'A · Pre-diluted')
              : tr('B · 无水浓缩', 'B · Concentrate')}
          </MetaChip>
          {sheet ? (
            <MetaChip>
              {isEn
                ? `Scale ×${sheet.meta.scaleFactor.toFixed(3)}`
                : `倍率 ×${sheet.meta.scaleFactor.toFixed(3)}`}
            </MetaChip>
          ) : null}
        </View>
      </View>

      {/* 目标设定 */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>{tr('目标产量', 'Target Yield')}</Eyebrow>
          <Text className="text-[11px] leading-5 text-muted">
            {tr(
              '支持按杯数、按总容量（ml）或按核心基酒整瓶数量（700/750ml 零剩酒）反推。',
              'Scale by servings, total volume (ml), or whole bottles of base spirit (700/750ml zero waste).',
            )}
          </Text>
        </View>

        <View className="flex-row gap-2">
          <ModeButton
            label={tr('按杯数', 'Servings')}
            active={mode === 'servings'}
            onPress={() => setMode('servings')}
          />
          <ModeButton
            label={tr('按容量', 'Volume')}
            active={mode === 'volume'}
            onPress={() => setMode('volume')}
          />
          <ModeButton
            label={tr('按整瓶', 'Bottles')}
            active={mode === 'bottle'}
            onPress={() => setMode('bottle')}
          />
        </View>

        {mode === 'servings' ? (
          <>
            <View className="flex-row flex-wrap gap-2">
              {SERVING_PRESETS.map((n) => (
                <Pill
                  key={n}
                  label={isEn ? `${n} srv` : `${n} 杯`}
                  active={servings === n}
                  onPress={() => setServings(n)}
                />
              ))}
            </View>
            <NumericField
              label={tr('自定义目标杯数', 'Custom Servings')}
              value={servings}
              onChange={(v) => setServings(Math.max(1, Math.round(v)))}
              min={1}
              max={5000}
              step={1}
              unit={tr('杯', 'srv')}
              testID="batch-custom-servings"
            />
          </>
        ) : mode === 'volume' ? (
          <>
            <View className="flex-row flex-wrap gap-2">
              {VOLUME_PRESETS.map((n) => (
                <Pill
                  key={n}
                  label={`${n / 1000} L`}
                  active={volumeMl === n}
                  onPress={() => setVolumeMl(n)}
                />
              ))}
            </View>
            <NumericField
              label={tr('自定义目标容量', 'Custom Volume')}
              value={volumeMl}
              onChange={(v) => setVolumeMl(Math.max(50, Math.round(v)))}
              min={50}
              max={100000}
              step={100}
              unit="ml"
              testID="batch-custom-volume"
            />
          </>
        ) : (
          <View className="gap-3">
            {bottleCandidates.length > 0 ? (
              <View className="gap-2">
                <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
                  {tr('锚定核心基酒', 'Anchor Spirit')}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {bottleCandidates.map((cand) => (
                    <Pill
                      key={cand.ingredientId}
                      label={cand.name}
                      active={activeBottleId === cand.ingredientId}
                      onPress={() => {
                        setBottleIngredientId(cand.ingredientId);
                        if (cand.packSizeMl > 0) setBottleSizeMl(cand.packSizeMl);
                      }}
                    />
                  ))}
                </View>
              </View>
            ) : null}

            <View className="gap-2">
              <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
                {tr('整瓶规格', 'Bottle Size')}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {BOTTLE_SIZE_PRESETS.map((sz) => (
                  <Pill
                    key={sz}
                    label={`${sz} ml`}
                    active={bottleSizeMl === sz}
                    onPress={() => setBottleSizeMl(sz)}
                  />
                ))}
              </View>
            </View>

            <View className="gap-2">
              <Text className="text-[10px] font-semibold uppercase tracking-[1.6px] text-dim">
                {tr('整瓶数量', 'Bottle Count')}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {BOTTLE_COUNT_PRESETS.map((n) => (
                  <Pill
                    key={n}
                    label={isEn ? `${n} btl` : `${n} 瓶`}
                    active={bottleCount === n}
                    onPress={() => setBottleCount(n)}
                  />
                ))}
              </View>
            </View>

            <NumericField
              label={tr('自定义整瓶数量', 'Custom Bottles')}
              value={bottleCount}
              onChange={(v) => setBottleCount(Math.max(0.5, v))}
              min={0.5}
              max={50}
              step={1}
              unit={tr('瓶', 'btl')}
              testID="batch-custom-bottles"
            />
          </View>
        )}

        <View className="flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2.5">
          <Text className="text-[10px] text-muted">{tr('当前目标', 'Target')}</Text>
          <Mono className="text-[13px] font-semibold text-accent">
            {mode === 'servings'
              ? isEn
                ? `${servings} servings`
                : `${servings} 杯`
              : mode === 'volume'
                ? `${volumeMl} ml`
                : isEn
                  ? `${bottleCount} × ${bottleSizeMl} ml`
                  : `${bottleCount} 瓶 × ${bottleSizeMl} ml`}
          </Mono>
        </View>
      </GlassCard>

      {/* 损耗 + 水份处理 */}
      <GlassCard className="gap-4">
        <View className="gap-1">
          <Eyebrow>{tr('工艺损耗率', 'Yield Loss Rate')}</Eyebrow>
          <Text className="text-[11px] leading-5 text-muted">
            {tr(
              '澄清 / 过滤会带走一部分液体，投料必须按 1/(1−损耗) 放大。',
              'Clarification and filtration retain liquid; inputs scale up by 1 / (1 − loss).',
            )}
          </Text>
        </View>

        <View className="flex-row flex-wrap gap-2">
          {LOSS_PRESETS.map((p) => (
            <Pill
              key={p.value}
              label={isEn ? p.labelEn : p.labelZh}
              hint={isEn ? p.hintEn : p.hintZh}
              active={Math.abs(lossRate - p.value) < 1e-6}
              onPress={() => setLossRate(p.value)}
            />
          ))}
        </View>

        {sheet ? (
          <Text className="text-[10px] leading-4 text-dim">
            {isEn
              ? `Scale ×${sheet.meta.scaleFactor.toFixed(3)} — batch inputs are ${((sheet.meta.scaleFactor - 1) * 100).toFixed(1)}% above net yield`
              : `投料倍率 ×${sheet.meta.scaleFactor.toFixed(3)} —— 本批料会比成品多 ${((sheet.meta.scaleFactor - 1) * 100).toFixed(1)}%`}
          </Text>
        ) : null}

        <DashedLine />

        <View className="gap-1">
          <Eyebrow>{tr('水份处理', 'Water Handling')}</Eyebrow>
          <Text className="text-[11px] leading-5 text-muted">
            {tr(
              '选错会毁掉一整桶，所以做成大按钮，并且把两种做法的后果写清楚。',
              'Choose carefully — pre-diluted batches pour straight from cold storage; concentrates require ice dilution to order.',
            )}
          </Text>
        </View>

        <View className="gap-2">
          <WaterOption
            title={tr('A · 全预制（含融水）', 'A · Pre-diluted (Water Included)')}
            desc={tr(
              '稀释水直接计入备料单，出杯时冷藏直倒。',
              'Dilution water is weighed into the batch for chilled straight pours.',
            )}
            active={waterHandling === 'premixed'}
            onPress={() => setWaterHandling('premixed')}
          />
          <WaterOption
            title={tr('B · 无水浓缩', 'B · Concentrate (No Water)')}
            desc={tr(
              '不加水，出品时现场摇酒 / 加冰补足融水。',
              'Omit water; shake or stir with ice to order at service.',
            )}
            active={waterHandling === 'concentrate'}
            onPress={() => setWaterHandling('concentrate')}
          />
        </View>
      </GlassCard>

      {/* 自定义技法：备料前得先确认融水率，不然整批浓度是错的 */}
      {isCustomTechnique ? (
        <GlassCard className="gap-4">
          <View className="gap-1">
            <Eyebrow>{tr('自定义融水率', 'Custom Dilution Rate')}</Eyebrow>
            <Text className="text-[11px] leading-5 text-muted">
              {tr(
                '这个配方用的是「自定义」技法，放大前必须指定融水率 —— 它同时决定成品的 ABV 和要补多少稀释水。',
                'This recipe uses a Custom technique. Set the dilution rate before batching — it determines finished ABV and dilution water.',
              )}
            </Text>
          </View>
          <NumericField
            label={tr('融水率 D（%）', 'Dilution D (%)')}
            value={Number.parseFloat((overrideDilution * 100).toFixed(2))}
            onChange={(percent) => setOverrideDilution(percent / 100)}
            min={0}
            max={60}
            step={1}
            unit="%"
            hint={tr('例如 28 表示 D = 0.28', 'e.g. 28 equals D = 0.28')}
            testID="batch-custom-dilution"
          />
          <Mono className="text-[11px] text-balanced">
            {isEn ? `Current D = ${overrideDilution.toFixed(4)}` : `当前 D = ${overrideDilution.toFixed(4)}`}
          </Mono>
        </GlassCard>
      ) : null}

      {error ? (
        <View className="rounded-2xl border border-too-sour/40 bg-too-sour/10 p-4">
          <Text className="text-[11px] leading-5 text-too-sour">{error}</Text>
        </View>
      ) : null}

      {/* ★ Prep Receipt 小票 */}
      {sheet ? (
        <View
          testID="prep-receipt"
          className="overflow-hidden rounded-2xl border border-veil/10 bg-surface/80"
        >
          <View className="gap-4 p-5">
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1 gap-1">
                <Eyebrow>{tr('Prep Receipt · 称重单', 'Prep Receipt · Weigh Sheet')}</Eyebrow>
                <Text className="text-[18px] font-bold text-ink">
                  {splitBilingualRecipeName(sheet.meta.recipeName, locale).primary}
                </Text>
              </View>
              <View
                className={cx(
                  'rounded-full border px-2.5 py-1',
                  allChecked
                    ? 'border-balanced/60 bg-balanced/15'
                    : 'border-veil/15 bg-veil/[0.04]',
                )}
                style={allChecked ? glow(c.balanced, 12, 0.5) : undefined}
              >
                <Text
                  className={cx(
                    'text-[10px] font-semibold',
                    allChecked ? 'text-balanced' : 'text-muted',
                  )}
                >
                  {allChecked
                    ? tr('已配齐', 'Complete')
                    : isEn
                      ? `${checkedCount}/${sheet.lines.length} weighed`
                      : `${checkedCount}/${sheet.lines.length} 已备`}
                </Text>
              </View>
            </View>

            <View className="gap-1">
              <Text className="text-[11px] leading-5 text-muted">
                {sheet.meta.targetDescription} ·{' '}
                {sheet.meta.waterHandling === 'premixed'
                  ? tr('含融水', 'Pre-diluted')
                  : tr('无水浓缩', 'Concentrate')}
              </Text>
              <View className="flex-row items-center justify-between">
                <Mono className="text-[10px] uppercase tracking-[1.2px] text-dim">
                  NO. {batchNo} · {formatTime(sheet.meta.generatedAt)}
                </Mono>
                <Mono className="text-[10px] text-dim">
                  ×{sheet.meta.scaleFactor.toFixed(3)}
                </Mono>
              </View>
            </View>
          </View>

          <ReceiptTear />

          <View className="px-5">
            {sheet.lines.map((line) => (
              <PrepCheckRow
                key={line.ingredientId}
                name={line.name}
                sub={`${line.scaledMl.toFixed(1)} ml × ρ ${line.density}${line.isWater ? tr(' · 饮用水', ' · Drinking water') : ''}`}
                weighG={line.weighG}
                isWater={line.isWater}
                checked={!!checked[line.ingredientId]}
                onToggle={() => toggleCheck(line.ingredientId)}
                testID={`check-${line.ingredientId}`}
              />
            ))}
          </View>

          <ReceiptTear />

          <View className="gap-3 p-5">
            <View className="gap-1">
              <TotalLine
                label={tr('原料总重', 'Ingredients Weight')}
                value={`${sheet.totalIngredientG.toFixed(0)} g`}
              />
              {sheet.dilutionWaterG > 0 ? (
                <TotalLine
                  label={tr('稀释水', 'Dilution Water')}
                  value={`${sheet.dilutionWaterG.toFixed(0)} g`}
                />
              ) : null}
            </View>

            <View className="mt-1 flex-row items-end justify-between border-t border-veil/10 pt-3">
              <View className="gap-0.5">
                <Text className="text-[11px] font-semibold uppercase tracking-[1.4px] text-muted">
                  {tr('备料总重', 'Total Batch Weight')}
                </Text>
                {!isEn ? (
                  <Text className="text-[10px] uppercase tracking-[1.2px] text-dim">
                    Total batch weight
                  </Text>
                ) : null}
              </View>
              <View className="flex-row items-baseline gap-1">
                <Mono className="font-mono text-[36px] font-bold tracking-tight text-accent">
                  {sheet.totalBatchWeightG.toFixed(0)}
                </Mono>
                <Text className="text-[12px] font-semibold text-dim">g</Text>
              </View>
            </View>

            <Text className="text-[10px] leading-4 text-dim">
              {tr(
                '按行称重：勾掉一行，秤归零，再下一行。生成的单子可直接打印或分享。',
                'Weigh line by line: check off each item, tare the scale, then pour the next.',
              )}
            </Text>
          </View>
        </View>
      ) : null}

      {/* 成品指标 */}
      {sheet ? (
        <GlassCard className="gap-3">
          <Eyebrow>{tr('成品指标', 'Finished Spec')}</Eyebrow>
          <View className="flex-row gap-2">
            <StatBox label="ABV" value={`${sheet.finishedAbv.toFixed(2)}%`} accent />
            <StatBox label="Brix" value={`${sheet.finishedBrix.toFixed(2)}%`} />
          </View>
          <View className="flex-row gap-2">
            <StatBox label="TA" value={`${sheet.finishedTa.toFixed(3)}%`} />
            <StatBox
              label={tr('预计出杯', 'Est. Yield')}
              value={isEn ? `${sheet.yieldServings.toFixed(1)} srv` : `${sheet.yieldServings.toFixed(1)} 杯`}
            />
          </View>
          <View className="flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2">
            <Text className="text-[10px] text-muted">{tr('单杯体积', 'Serving Volume')}</Text>
            <Mono className="text-[12px] font-semibold text-ink">
              {sheet.meta.servingVolumeMl.toFixed(0)} ml
            </Mono>
          </View>
          {sheet.physicsAccuracy ? (
            <PhysicsAccuracyBanner
              profile={sheet.physicsAccuracy}
              testID="batch-physics-accuracy"
            />
          ) : null}
        </GlassCard>
      ) : null}

      {/* SOP */}
      {sheet ? (
        <GlassCard className="gap-3">
          <Eyebrow>{tr('操作步骤', 'Procedure')}</Eyebrow>
          {sheet.instructions.map((step, i) => (
            <View key={i} className="flex-row gap-3">
              <View className="h-6 w-6 items-center justify-center rounded-lg border border-accent/30 bg-accent/10">
                <Mono className="text-[10px] text-accent">
                  {String(i + 1).padStart(2, '0')}
                </Mono>
              </View>
              <Text className="flex-1 text-[12px] leading-5 text-soft">{step}</Text>
            </View>
          ))}
        </GlassCard>
      ) : null}

      {/* 操作 */}
      <View className="gap-3">
        <View style={glow(c.accent, 18, 0.35)}>
          <PressableRow
            onPress={() => void handleShare()}
            accessibilityRole="button"
            className="h-[52px] items-center justify-center rounded-2xl bg-accent"
          >
            <Text className="text-[15px] font-bold text-on-accent">
              {tr('分享备料单', 'Share Prep Sheet')}
            </Text>
          </PressableRow>
        </View>

        <PressableRow
          onPress={() => void handleExportCsv()}
          accessibilityRole="button"
          className="h-12 items-center justify-center rounded-2xl border border-balanced/40 bg-balanced/[0.10]"
        >
          <Text className="text-[13px] font-semibold text-balanced">
            {tr('↓ 导出 CSV 至 Downloads/LiquidEngine', '↓ Export CSV to Downloads/LiquidEngine')}
          </Text>
        </PressableRow>

        <View className="flex-row gap-3">
          <PressableRow
            onPress={handleSaveHistory}
            className="h-12 flex-1 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]"
          >
            <Text className="text-[12px] font-semibold text-muted">
              {tr('存档到历史', 'Save to History')}
            </Text>
          </PressableRow>
          <PressableRow
            onPress={() => {
              setChecked({});
              setShareNote(null);
            }}
            className="h-12 flex-1 items-center justify-center rounded-2xl border border-veil/10 bg-veil/[0.03]"
          >
            <Text className="text-[12px] font-semibold text-muted">
              {tr('重置勾选', 'Reset Checks')}
            </Text>
          </PressableRow>
        </View>

        {shareNote ? (
          <Text className="text-center text-[10px] text-balanced">{shareNote}</Text>
        ) : null}
      </View>

      {/* 最近备料存档 */}
      {history.length > 0 ? (
        <GlassCard className="gap-3">
          <PressableRow
            onPress={() => setShowHistory((v) => !v)}
            className="flex-row items-center justify-between"
          >
            <Eyebrow>
              {isEn
                ? `Recent Batches · ${history.length}`
                : `最近备料存档 · ${history.length} 条`}
            </Eyebrow>
            <Text className="text-[11px] font-semibold text-accent">
              {showHistory ? tr('收起', 'Hide') : tr('展开查看', 'Expand')}
            </Text>
          </PressableRow>
          {showHistory ? (
            <View className="gap-2">
              {history.slice(0, 6).map((item) => (
                <View
                  key={item.id}
                  className="flex-row items-center justify-between gap-3 rounded-xl border border-veil/10 bg-veil/[0.02] px-3 py-2.5"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-[12px] font-semibold text-ink" numberOfLines={1}>
                      {splitBilingualRecipeName(item.recipeName, locale).primary}
                    </Text>
                    <Text className="text-[10px] text-dim">
                      {item.sheet.meta.targetDescription} · {formatTime(item.createdAt)}
                    </Text>
                  </View>
                  <Mono className="text-[12px] font-bold text-accent">
                    {item.totalBatchWeightG.toFixed(0)} g
                  </Mono>
                </View>
              ))}
            </View>
          ) : null}
        </GlassCard>
      ) : null}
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

function ModeButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <PressableRow
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      className={cx(
        'h-12 flex-1 items-center justify-center rounded-xl border',
        active ? 'border-accent/70 bg-accent/10' : 'border-veil/10 bg-veil/[0.03]',
      )}
    >
      <Text
        className={cx(
          'text-[13px] font-semibold',
          active ? 'text-accent' : 'text-muted',
        )}
      >
        {label}
      </Text>
    </PressableRow>
  );
}

function WaterOption({
  title,
  desc,
  active,
  onPress,
}: {
  title: string;
  desc: string;
  active: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <PressableRow
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      className={cx(
        'flex-row items-center gap-3 rounded-xl border p-3',
        active ? 'border-accent/60 bg-accent/[0.06]' : 'border-veil/10 bg-veil/[0.02]',
      )}
    >
      <View
        className={cx(
          'h-4 w-4 items-center justify-center rounded-full border-2',
          active ? 'border-accent' : 'border-veil/25',
        )}
      >
        {active ? <View className="h-2 w-2 rounded-full bg-accent" /> : null}
      </View>
      <View className="flex-1 gap-0.5">
        <Text
          className={cx(
            'text-[12px] font-semibold',
            active ? 'text-accent' : 'text-ink',
          )}
        >
          {title}
        </Text>
        <Text className="text-[10px] leading-4 text-muted">{desc}</Text>
      </View>
    </PressableRow>
  );
}

/** 小票撕口：虚线 + 两端半圆缺角 */
function ReceiptTear(): React.JSX.Element {
  return (
    <View className="relative justify-center">
      <DashedLine />
      <View className="absolute -left-2 -top-1.5 h-3 w-3 rounded-full bg-bg" />
      <View className="absolute -right-2 -top-1.5 h-3 w-3 rounded-full bg-bg" />
    </View>
  );
}

function PrepCheckRow({
  name,
  sub,
  weighG,
  isWater,
  checked,
  onToggle,
  testID,
}: {
  name: string;
  sub: string;
  weighG: number;
  isWater: boolean;
  checked: boolean;
  onToggle: () => void;
  testID?: string;
}): React.JSX.Element {
  const { isEn } = useI18n();
  return (
    <PressableRow
      onPress={onToggle}
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={
        isEn
          ? `${name}, weigh ${weighG.toFixed(0)} g`
          : `${name}，称重 ${weighG.toFixed(0)} 克`
      }
      className={cx(
        'min-h-[56px] flex-row items-center gap-3 border-b border-veil/5 py-3',
        checked && 'opacity-50',
      )}
    >
      <View
        className={cx(
          'h-7 w-7 items-center justify-center rounded-lg border',
          checked ? 'border-accent bg-accent' : 'border-veil/25 bg-veil/[0.03]',
        )}
      >
        {checked ? <Text className="text-[13px] font-black text-on-accent">✓</Text> : null}
      </View>

      <View className="flex-1 gap-0.5">
        <Text
          className={cx(
            'text-[15px] font-semibold',
            isWater ? 'text-watery' : 'text-ink',
            checked && 'line-through',
          )}
        >
          {name}
        </Text>
        <Mono className={cx('text-[10px] text-dim', checked && 'line-through')}>
          {sub}
        </Mono>
      </View>

      <View className="flex-row items-baseline gap-1">
        <Mono className="font-mono text-3xl font-bold tracking-tight text-accent">
          {weighG.toFixed(0)}
        </Mono>
        <Text className="text-[10px] font-semibold text-dim">g</Text>
      </View>
    </PressableRow>
  );
}

function TotalLine({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <View className="flex-row items-center justify-between py-0.5">
      <Text className="text-[11px] text-muted">{label}</Text>
      <Mono className="text-[12px] text-ink">{value}</Mono>
    </View>
  );
}

function StatBox({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}): React.JSX.Element {
  return (
    <View className="flex-1 gap-1 rounded-xl border border-veil/10 bg-veil/[0.03] p-3">
      <Text className="text-[10px] uppercase tracking-[1.4px] text-dim">{label}</Text>
      <Mono
        className={cx(
          'text-[16px] font-semibold',
          accent ? 'text-accent' : 'text-ink',
        )}
      >
        {value}
      </Mono>
    </View>
  );
}