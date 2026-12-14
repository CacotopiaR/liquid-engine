/**
 * 风味分子图谱与桥接建议 —— 模块 D 的可见界面（LiquidEngine 深色液态风）。
 *
 * 三层辅助，从近到远：
 *   1. 分子层：共享香气化合物的相近原料（数据算出来）
 *   2. 知识层：风味圣经 / 风味矩阵里的经典搭配方向（知识库）
 *   3. 桥接层：想同时用两种原料时，中间该垫什么
 *
 * —— 2026-11 改版 ——
 * 加了「风味网」可视化：辐射式布局，中心是起点原料，第二圈是风味家族，
 * 外圈是真正共享那些风味分子的原料。同一份数据每次画出来位置一致 ——
 * 力导向每次布局都变，吧台没法凭位置记东西。
 *
 * 布局算法在 `@liquid/core` 的 `flavor/webLayout`，纯函数、可在 node 里测；
 * 相似度计算复用 `@liquid/core` 的现成实现，UI 不重算。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { AromaFamily, Ingredient, PairingSource } from '@liquid/types';
import { layoutFlavorWeb } from '@liquid/core';
import {
  useBridges,
  useIngredientFlavor,
  usePairAffinity,
  useLiquidStore,
} from '@liquid/state';
import {
  cx,
  DashedLine,
  Eyebrow,
  GlassCard,
  Mono,
  PressableRow,
  ScreenEmpty,
  SearchInput,
  useGlow,
} from '../ui/liquid';
import { useThemeColors } from '../theme/ThemeProvider';
import { FlavorLegend, FlavorWeb, useFamilyColor } from '../ui/FlavorWeb';
import {
  getIngredientName,
  getIngredientSubName,
  getPairingSourceLabel,
  useI18n,
} from '../i18n';

/**
 * 风味网画布边长范围。
 * 尺寸通过 GlassCard 内部容器 onLayout 实测获得，并同时喂给 layoutFlavorWeb 和 <FlavorWeb>，
 * 避免在小屏或系统显示放大时 360dp 硬编码宽度被卡片 overflow-hidden 裁切。
 */
const MIN_WEB_SIZE = 240;
const MAX_WEB_SIZE = 360;

export function FlavorGraphScreen({
  onRegisterBack,
}: {
  onRegisterBack?: (handler: (() => boolean) | null) => void;
} = {}): React.JSX.Element {
  const c = useThemeColors();
  const { locale, isEn, tr } = useI18n();
  const glow = useGlow();
  const familyColor = useFamilyColor();
  const verdictColors = useMemo(() => makePairingColors(c), [c]);
  const sourceColors = useMemo(() => makeSourceColors(c), [c]);
  const ingredients = useLiquidStore((s) => s.ingredients);
  const draft = useLiquidStore((s) => s.draft);
  const addDraftLine = useLiquidStore((s) => s.addDraftLine);

  const { width: windowWidth } = useWindowDimensions();
  // ScrollView 左右各 20dp + GlassCard p-5 左右各 20dp + 边框 2dp = 82dp
  const fallbackWebSize = Math.min(
    MAX_WEB_SIZE,
    Math.max(MIN_WEB_SIZE, Math.floor(windowWidth - 82)),
  );
  const [measuredWebSize, setMeasuredWebSize] = useState<number | null>(null);
  const webSize = measuredWebSize ?? fallbackWebSize;

  const handleWebLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w <= 0) return;
    const clamped = Math.min(MAX_WEB_SIZE, Math.max(MIN_WEB_SIZE, w));
    setMeasuredWebSize((prev) => (prev === clamped ? prev : clamped));
  }, []);

  const [baseId, setBaseId] = useState<string | null>(null);
  const [secondId, setSecondId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<'base' | 'second'>('base');

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => {
      if (secondId !== null || picking === 'second') {
        setSecondId(null);
        setPicking('base');
        return true;
      }
      return false;
    });
    return () => onRegisterBack(null);
  }, [onRegisterBack, secondId, picking]);

  const effectiveBase = baseId ?? ingredients[0]?.id ?? null;

  const flavor = useIngredientFlavor(effectiveBase);
  const affinity = usePairAffinity(effectiveBase, secondId);
  const bridges = useBridges(effectiveBase, secondId);

  const base = useMemo(
    () => ingredients.find((i) => i.id === effectiveBase) ?? null,
    [ingredients, effectiveBase],
  );

  const second = useMemo(
    () => (secondId ? ingredients.find((i) => i.id === secondId) ?? null : null),
    [ingredients, secondId],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return ingredients;
    return ingredients.filter(
      (i) => i.name.toLowerCase().includes(q) || (i.nameEn ?? '').toLowerCase().includes(q),
    );
  }, [ingredients, query]);

  const draftIds = useMemo(
    () => new Set(draft?.lines.map((l) => l.ingredientId) ?? []),
    [draft],
  );

  /** 风味网布局：纯函数，只在起点 / 邻近原料 / 画布尺寸 / 语言变化时重算 */
  const layout = useMemo(() => {
    if (!base || !flavor) return null;
    return layoutFlavorWeb({
      centerLabel: getIngredientName(base, locale),
      centerTags: base.aromaTags,
      similar: flavor.similar.map((s) => ({
        ...s,
        name: isEn ? (s.nameEn?.trim() || s.name) : s.name,
      })),
      registry: flavor.registry,
      size: webSize,
    });
  }, [base, flavor, webSize, locale, isEn]);

  const usedFamilies = useMemo<readonly AromaFamily[]>(() => {
    if (!layout) return [];
    const set = new Set<AromaFamily>();
    for (const n of layout.nodes) {
      if (n.family !== null) set.add(n.family as AromaFamily);
    }
    return [...set];
  }, [layout]);

  const similarCount = flavor?.similar.length ?? 0;

  const baseDisplayName = base ? getIngredientName(base, locale) : null;
  const secondDisplayName = second ? getIngredientName(second, locale) : null;

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 56, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="gap-1.5">
        <Eyebrow>Flavor Network</Eyebrow>
        <Text className="text-[28px] font-bold tracking-tight text-ink">
          {tr('风味图谱', 'Flavor Graph')}
        </Text>
        <Text className="text-[11px] leading-4 text-muted">
          {tr(
            '基于香气化合物共享度 + 风味配对知识库。全部本地计算，不联网。',
            'Powered by shared aroma chemistry and classic pairing knowledge — computed 100% offline.',
          )}
        </Text>
      </View>

      {/* —— 风味网 —— */}
      <GlassCard className="gap-3 overflow-hidden">
        <View className="flex-row items-center justify-between">
          <Eyebrow>{tr('风味网', 'Flavor Web')}</Eyebrow>
          <Mono className="text-[10px] text-dim">
            {isEn ? `${similarCount} neighbors` : `${similarCount} 条近邻`}
          </Mono>
        </View>

        {base && layout ? (
          <>
            <View className="flex-row items-center gap-2 pb-1">
              <View className="h-1.5 w-1.5 rounded-full bg-accent" style={glow(c.accent, 6, 0.9)} />
              <Text className="flex-1 text-[13px] font-bold text-ink" numberOfLines={1}>
                {baseDisplayName}
              </Text>
              {draftIds.has(base.id) ? (
                <View className="rounded-full border border-balanced/45 bg-balanced/[0.10] px-2 py-0.5">
                  <Text className="text-[10px] font-bold text-balanced">
                    {tr('已在配方', 'In Recipe')}
                  </Text>
                </View>
              ) : null}
            </View>

            <View onLayout={handleWebLayout} className="w-full items-center">
              <FlavorWeb
                layout={layout}
                size={webSize}
                onSelect={(id) => {
                  setBaseId(id);
                  if (secondId === id) setSecondId(null);
                }}
              />
            </View>

            <FlavorLegend families={usedFamilies} />

            <Text className="text-[10px] leading-4 text-dim">
              {tr(
                '由内到外：起点原料 → 风味家族 → 共享该家族分子的原料。圈越大表示相似度越高，点外圈的点可以把它设为新起点。',
                'Inside out: anchor ingredient → aroma families → ingredients sharing those compounds. Larger nodes indicate higher similarity; tap any outer node to recenter.',
              )}
            </Text>
          </>
        ) : (
          <ScreenEmpty
            title={tr('先去原料库建一条原料', 'Add an ingredient first')}
            hint={tr('图谱需要至少一条原料。', 'The flavor graph needs at least one ingredient.')}
            icon="◇"
          />
        )}
      </GlassCard>

      {/* —— 选择起点 / 第二样 —— */}
      <GlassCard className="gap-3">
        <Eyebrow>{tr('选择原料', 'Select Ingredients')}</Eyebrow>
        <View className="flex-row gap-2">
          <Pill2
            label={
              picking === 'base'
                ? tr('① 起点原料', '① Anchor Ingredient')
                : tr('① 起点', '① Anchor')
            }
            active={picking === 'base'}
            onPress={() => setPicking('base')}
          />
          <Pill2
            label={
              picking === 'second'
                ? tr('② 第二样原料', '② Second Ingredient')
                : tr('② 第二样', '② Second')
            }
            active={picking === 'second'}
            onPress={() => setPicking('second')}
          />
        </View>

        <View className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-[11px] text-muted" numberOfLines={1}>
            {picking === 'base'
              ? isEn
                ? `Anchor: ${baseDisplayName ?? 'None'}`
                : `起点：${baseDisplayName ?? '未选'}`
              : isEn
                ? `Second: ${secondDisplayName ?? 'None (pick to find bridges)'}`
                : `第二样：${secondDisplayName ?? '未选（选定后出桥接建议）'}`}
          </Text>
          {second && base ? (
            <View className="flex-row items-center gap-1.5">
              <PressableRow
                onPress={() => {
                  const prevBase = base.id;
                  setBaseId(second.id);
                  setSecondId(prevBase);
                }}
                className="h-7 items-center justify-center rounded-lg border border-accent/40 bg-accent/[0.08] px-2.5"
              >
                <Text className="text-[10px] font-semibold text-accent">
                  {tr('⇄ 互换', '⇄ Swap')}
                </Text>
              </PressableRow>
              <PressableRow
                onPress={() => {
                  setSecondId(null);
                  setPicking('base');
                }}
                className="h-7 items-center justify-center rounded-lg border border-veil/10 bg-veil/[0.03] px-2.5"
              >
                <Text className="text-[10px] text-muted">{tr('清空', 'Clear')}</Text>
              </PressableRow>
            </View>
          ) : null}
        </View>

        <SearchInput
          value={query}
          onChangeText={setQuery}
          placeholder={tr('搜名称或英文名', 'Search ingredients')}
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {filtered.slice(0, 40).map((ing) => (
            <PickerChip
              key={ing.id}
              ingredient={ing}
              active={picking === 'base' ? ing.id === effectiveBase : ing.id === secondId}
              disabled={picking === 'second' && ing.id === effectiveBase}
              onPress={() => {
                if (picking === 'base') {
                  setBaseId(ing.id);
                  if (secondId === ing.id) setSecondId(null);
                } else {
                  setSecondId(ing.id === secondId ? null : ing.id);
                }
              }}
            />
          ))}
        </ScrollView>
      </GlassCard>

      {/* —— 分子层：相近原料 —— */}
      {flavor && base ? (
        <GlassCard className="gap-3">
          <Eyebrow>{tr('共享香气分子的原料', 'Molecular Neighbors')}</Eyebrow>
          <Text className="text-[10px] leading-4 text-muted">
            {tr(
              '加权 Jaccard 相似度。稀有的分子权重更高 —— 「烟熏」比「柑橘」更能说明问题。',
              'IDF-weighted Jaccard similarity. Rare aroma compounds carry more weight than common notes.',
            )}
          </Text>
          {flavor.similar.length === 0 ? (
            <Text className="text-[11px] text-dim">
              {base.aromaTags.length === 0
                ? tr(
                    '这条原料还没标注风味标签，图谱算不出来。',
                    'This ingredient has no aroma tags yet, so similarity cannot be computed.',
                  )
                : tr('没有找到共享标签的原料。', 'No ingredients found with shared aroma tags.')}
            </Text>
          ) : (
            flavor.similar.map((s) => {
              const fam = s.sharedTags
                .map((t) => flavor.registry.get(t)?.family)
                .find((f): f is AromaFamily => f !== undefined);
              const color = familyColor(fam ?? null);
              const sharedText = (s.sharedTagLabels ?? [])
                .map((l) => (isEn ? l.en : l.zh))
                .join(isEn ? ', ' : '、');
              return (
                <PressableRow
                  key={s.ingredientId}
                  onPress={() => setBaseId(s.ingredientId)}
                  className="gap-1 rounded-xl border border-veil/[0.07] bg-veil/[0.02] px-3 py-2.5"
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="flex-1 text-[13px] font-semibold text-ink" numberOfLines={1}>
                      {isEn ? (s.nameEn?.trim() || s.name) : s.name}
                    </Text>
                    <View
                      className="rounded-full border px-2 py-0.5"
                      style={{ borderColor: `${color}55`, backgroundColor: `${color}14` }}
                    >
                      <Mono className="text-[10px] font-bold" style={{ color }}>
                        {(s.similarity * 100).toFixed(0)}%
                      </Mono>
                    </View>
                  </View>
                  <Text className="text-[10px] text-muted">
                    {isEn ? `Shared: ${sharedText}` : `共享：${sharedText}`}
                  </Text>
                </PressableRow>
              );
            })
          )}
        </GlassCard>
      ) : null}

      {/* —— 知识层：经典搭配方向 —— */}
      {flavor && flavor.pairings.length > 0 ? (
        <GlassCard className="gap-3">
          <Eyebrow>{tr('经典搭配方向', 'Classic Pairing Directions')}</Eyebrow>
          <Text className="text-[10px] leading-4 text-muted">
            {tr(
              '风味原型之间的配对，参考《The Flavor Bible》《The Flavor Matrix》与 Foodpairing 的公开结论重新整理；强度 1–5 星。',
              'Flavor archetype pairings synthesized from The Flavor Bible, The Flavor Matrix, and Foodpairing (1–5 stars).',
            )}
          </Text>
          {flavor.pairings.map((p) => {
            const noteText = isEn ? (p.noteEn ?? p.noteZh) : p.noteZh;
            return (
              <View key={p.archetypeId} className="gap-1 rounded-xl border border-veil/[0.07] bg-veil/[0.02] px-3 py-2.5">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="flex-1 text-[13px] font-semibold text-ink">
                    {isEn ? p.en : p.zh}
                    {!isEn ? (
                      <Text className="text-[10px] font-normal text-dim">{` ${p.en}`}</Text>
                    ) : null}
                  </Text>
                  <Text className="text-[10px] tracking-[1px] text-too-sweet">
                    {'★'.repeat(p.strength)}
                    {'☆'.repeat(Math.max(0, 5 - p.strength))}
                  </Text>
                </View>
                <Text className="text-[10px] font-semibold" style={{ color: sourceColors[p.source] }}>
                  {getPairingSourceLabel(p.source, locale)}
                </Text>
                {noteText ? (
                  <Text className="text-[10px] leading-4 text-muted">{noteText}</Text>
                ) : null}
                {p.matchedIngredientIds.length > 0 ? (
                  <View className="mt-1 flex-row flex-wrap gap-1.5">
                    <Text className="text-[10px] text-dim">{tr('库里可用：', 'In library:')}</Text>
                    {p.matchedIngredientIds.slice(0, 4).map((id) => {
                      const ing = ingredients.find((i) => i.id === id);
                      if (!ing) return null;
                      return (
                        <PressableRow
                          key={id}
                          onPress={() => setBaseId(id)}
                          className="rounded-md border border-accent/30 bg-accent/[0.07] px-1.5 py-0.5"
                        >
                          <Text className="text-[10px] text-accent">
                            {getIngredientName(ing, locale)}
                          </Text>
                        </PressableRow>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </GlassCard>
      ) : null}

      <DashedLine />

      {/* —— 桥接层 —— */}
      <GlassCard className="gap-3">
        <Eyebrow>{tr('桥接建议', 'Bridge Suggestions')}</Eyebrow>
        <Text className="text-[10px] leading-4 text-muted">
          {tr(
            '想同时用两种原料、又怕它们打架？选第二样，引擎找出能接上两者的中间原料。',
            'Combining two bold ingredients? Pick a second ingredient to discover aromatic bridges between them.',
          )}
        </Text>

        {second === null ? (
          <Text className="text-[11px] text-dim">
            {tr(
              '还没有选第二样原料（在上面切到「② 第二样」）',
              'No second ingredient selected yet (switch to "② Second" above).',
            )}
          </Text>
        ) : affinity ? (
          <View
            className="gap-1.5 rounded-xl border p-3"
            style={{
              borderColor: `${verdictColors[affinity.verdict]}55`,
              backgroundColor: `${verdictColors[affinity.verdict]}12`,
            }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-[12px] font-bold text-ink" numberOfLines={1}>
                {baseDisplayName ?? ''} × {secondDisplayName ?? ''}
              </Text>
              <Text
                className="text-[10px] font-bold"
                style={{ color: verdictColors[affinity.verdict] }}
              >
                {VERDICT_LABELS[affinity.verdict][locale]}
              </Text>
            </View>
            <Text className="text-[10px] leading-4 text-soft">
              {isEn ? affinity.reasonEn : affinity.reason}
            </Text>
            <Mono className="text-[10px]" style={{ color: verdictColors[affinity.verdict] }}>
              {isEn
                ? `Affinity ${(affinity.affinity * 100).toFixed(0)}%`
                : `相容度 ${(affinity.affinity * 100).toFixed(0)}%`}
              {affinity.knowledgeStrength !== undefined
                ? isEn
                  ? ` · Knowledge ${affinity.knowledgeStrength}★`
                  : ` · 知识库 ${affinity.knowledgeStrength}★`
                : ''}
            </Mono>
          </View>
        ) : null}

        {second !== null && bridges.length > 0 ? (
          <View className="gap-2">
            <Text className="text-[10px] text-muted">
              {tr('可以用这些当桥梁：', 'Recommended bridges:')}
            </Text>
            {bridges.map((b) => (
              <View
                key={b.ingredientId}
                className="gap-1.5 rounded-xl border border-spirit-forward/25 bg-spirit-forward/[0.06] p-3"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="flex-1 text-[12px] font-semibold text-ink" numberOfLines={1}>
                    {isEn ? (b.nameEn?.trim() || b.name) : b.name}
                  </Text>
                  <Mono className="text-[10px] text-spirit-forward">
                    {isEn
                      ? `Bridge ${(b.bridgeScore * 100).toFixed(0)}`
                      : `桥接 ${(b.bridgeScore * 100).toFixed(0)}`}
                  </Mono>
                </View>
                <Text className="text-[10px] leading-4 text-soft">
                  {isEn ? b.reasonEn : b.reason}
                </Text>
                {draft && !draftIds.has(b.ingredientId) ? (
                  <PressableRow
                    onPress={() => addDraftLine(b.ingredientId)}
                    className="h-8 self-start rounded-lg border border-spirit-forward/45 bg-spirit-forward/[0.12] px-3"
                  >
                    <Text className="text-[10px] font-bold text-spirit-forward">
                      {tr('加入配方', 'Add to Recipe')}
                    </Text>
                  </PressableRow>
                ) : null}
              </View>
            ))}
          </View>
        ) : second !== null ? (
          <ScreenEmpty
            title={tr('找不到合适的桥接原料', 'No suitable bridges found')}
            hint={tr(
              '这两样可能真的不搭，或者原料库的风味标签还不够全',
              'These two may clash directly, or more aroma tags are needed in the library.',
            )}
            icon="✕"
          />
        ) : null}
      </GlassCard>

      <Text className="text-[10px] leading-4 text-faint">
        {tr(
          '数据出处：《The Flavor Bible》(Page & Dornenburg)、《The Flavor Matrix》(Briscione)、Foodpairing.com 公开资料，以及食品科学文献中的香气化合物资料，在本地重新整理为结构化数据。',
          'Sources: Structured locally from The Flavor Bible (Page & Dornenburg), The Flavor Matrix (Briscione), public Foodpairing references, and food-science aroma literature.',
        )}
      </Text>
    </ScrollView>
  );
}

// ———————————————————— 小部件 ————————————————————

function Pill2({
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
        'h-10 flex-1 items-center justify-center rounded-xl border',
        active
          ? 'border-accent/60 bg-accent/[0.10]'
          : 'border-veil/10 bg-veil/[0.03]',
      )}
    >
      <Text
        className={cx('text-[11px] font-bold', active ? 'text-accent' : 'text-muted')}
      >
        {label}
      </Text>
    </PressableRow>
  );
}

function PickerChip({
  ingredient,
  active,
  disabled = false,
  onPress,
}: {
  ingredient: Ingredient;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { locale } = useI18n();
  const primaryName = getIngredientName(ingredient, locale);
  const subName = getIngredientSubName(ingredient, locale);
  return (
    <PressableRow
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      className={cx(
        'min-h-[44px] min-w-[92px] justify-center rounded-xl border px-3',
        active
          ? 'border-accent/60 bg-accent/[0.10]'
          : 'border-veil/10 bg-veil/[0.03]',
        disabled && 'opacity-30',
      )}
    >
      <Text
        className={cx(
          'text-[12px] font-semibold',
          active ? 'text-accent' : 'text-soft',
        )}
        numberOfLines={1}
      >
        {primaryName}
      </Text>
      {subName ? (
        <Text className="text-[10px] text-dim" numberOfLines={1}>
          {subName}
        </Text>
      ) : null}
    </PressableRow>
  );
}

/** 配对知识库出处 → 随主题自适应的高对比度色 */
function makeSourceColors(
  c: ReturnType<typeof useThemeColors>,
): Readonly<Record<PairingSource, string>> {
  return {
    flavor_bible: c.tooSour,
    flavor_matrix: c.balanced,
    foodpairing: c.watery,
    local: c.muted,
  };
}

const VERDICT_LABELS = {
  classic_pairing: { zh: '经典搭配', en: 'Classic Pairing' },
  good_match: { zh: '搭配良好', en: 'Good Match' },
  experimental: { zh: '值得一试', en: 'Experimental' },
  clash: { zh: '容易打架', en: 'Likely Clash' },
} as const;

/**
 * 搭配可信度 → 颜色。
 *
 * 原来这里是模块级常量（写死暗色 hex），换成函数后跟着主题走：
 * 亮色主题下 #34D399 在白底只有 1.9:1，必须换成深绿才读得清。
 */
function makePairingColors(
  c: ReturnType<typeof useThemeColors>,
): Record<keyof typeof VERDICT_LABELS, string> {
  return {
    classic_pairing: c.balanced,
    good_match: c.watery,
    experimental: c.tooSweet,
    clash: c.tooSour,
  };
}