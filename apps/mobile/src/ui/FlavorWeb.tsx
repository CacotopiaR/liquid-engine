/**
 * 风味网 —— 把 `layoutFlavorWeb` 算出来的坐标画成 SVG。
 *
 * 这里只管**画**。坐标计算在 `@liquid/core` 的 `flavor/webLayout`
 * （纯函数、零 UI 依赖、node 里可测）。分开的好处是换渲染方式
 * （比如以后改成 canvas 或 Skia）不用动数学。
 */

import React, { useMemo } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';
import type { AromaFamily, ResolvedLocale } from '@liquid/types';
import { AROMA_FAMILY_LABELS } from '@liquid/types';
import { asAromaFamily, FAMILY_RING_RATIO, OUTER_RING_RATIO } from '@liquid/core';
import type { WebLayout, WebNode } from '@liquid/core';
import { useThemeColors } from '../theme/ThemeProvider';
import { useLocale } from '../i18n';

function familyLabel(family: string | null, locale: ResolvedLocale): string {
  if (family === null) return '';
  const entry = AROMA_FAMILY_LABELS[family as AromaFamily];
  if (!entry) return family;
  return locale === 'en' ? entry.en : entry.zh;
}

/**
 * 暗色 / 亮色主题下的高辨识度风味家族色表。
 *
 * 保持两套主题的色相认知一致（柑橘=橙黄、草本=翠绿、木质烟熏=紫…），
 * 同时针对底色单独校准明度与饱和度：
 *   - 暗色主题（#121824 底）：提亮原本偏暗的泥土/发酵/咸鲜，避免混入深色背景
 *   - 亮色主题（#FFFFFF 底）：大幅压深柑橘/甜香/草本/果香等高明度色，确保 9–10dp 小字清晰可读
 */
const DARK_FAMILY_COLORS: Readonly<Record<AromaFamily, string>> = {
  citrus: '#FFB830',
  spice: '#F4845F',
  herbal: '#3EE6A0',
  floral: '#FF7AA8',
  fruity: '#FFA64D',
  woody_smoky: '#B79CFF',
  sweet: '#FCD074',
  savory: '#74A2FF',
  fermented: '#C4B2A3',
  earthy: '#A3B87E',
};

const LIGHT_FAMILY_COLORS: Readonly<Record<AromaFamily, string>> = {
  citrus: '#9A5E0A',
  spice: '#9C3E22',
  herbal: '#1E6B4B',
  floral: '#9E325B',
  fruity: '#A34F14',
  woody_smoky: '#5D4498',
  sweet: '#885B14',
  savory: '#2C5B94',
  fermented: '#635243',
  earthy: '#4B5D32',
};

/** 按比例混合两个 #RRGGBB 颜色（ratioA 为 hexA 的权重，0–1） */
function blendHex(hexA: string, hexB: string, ratioA: number): string {
  const a = hexA.replace('#', '');
  const b = hexB.replace('#', '');
  if (a.length !== 6 || b.length !== 6) return hexA;
  const wA = Math.min(1, Math.max(0, ratioA));
  const wB = 1 - wA;
  const ch = [0, 2, 4].map((i) => {
    const va = parseInt(a.slice(i, i + 2), 16);
    const vb = parseInt(b.slice(i, i + 2), 16);
    return Math.round(va * wA + vb * wB)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${ch.join('')}`;
}

/** 估算字符串的视觉字宽（中文/全角记 1.0，英文/数字/半角记 0.58） */
function estimateVisualUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) <= 0x00ff ? 0.58 : 1.0;
  }
  return units;
}

/** 按视觉宽度截断标签，避免长英文或长中文撑出胶囊 */
function truncateByVisualUnits(text: string, maxUnits: number): string {
  if (estimateVisualUnits(text) <= maxUnits) return text;
  let acc = 0;
  let out = '';
  for (const ch of text) {
    const w = ch.charCodeAt(0) <= 0x00ff ? 0.58 : 1.0;
    if (acc + w > maxUnits - 0.7) break;
    acc += w;
    out += ch;
  }
  return `${out}…`;
}

/**
 * 风味家族配色 Hook（随暗色 / 亮色主题自适应切换）。
 */
export function useFamilyColor(): (family: string | null) => string {
  const c = useThemeColors();
  // 亮色判定：veil 是叠加层基色，暗色主题为白（#FFFFFF）、亮色主题为近黑
  const isLight = c.veil !== '#FFFFFF';
  return useMemo(() => {
    return (family: string | null): string => {
      const fam = asAromaFamily(family);
      if (fam === null) return c.dim;
      const table = isLight ? LIGHT_FAMILY_COLORS : DARK_FAMILY_COLORS;
      const mapped = table[fam];
      if (mapped) return mapped;
      const base = AROMA_FAMILY_LABELS[fam]?.color ?? c.dim;
      return isLight ? blendHex(base, '#0A1220', 0.62) : base;
    };
  }, [c, isLight]);
}

interface PlacedLabel {
  node: WebNode;
  isFamily: boolean;
  label: string;
  fontSize: number;
  pillW: number;
  pillH: number;
  cx: number;
  cy: number;
  textColor: string;
  accentColor: string;
}

export function FlavorWeb({
  layout,
  selectedId,
  onSelect,
  size,
}: {
  layout: WebLayout;
  /** 当前被点选的节点 id，高亮用 */
  selectedId?: string | null;
  onSelect?: (ingredientId: string) => void;
  size?: number;
}): React.JSX.Element {
  const c = useThemeColors();
  const locale = useLocale();
  const isLight = c.veil !== '#FFFFFF';
  const familyColor = useFamilyColor();
  const byId = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout.nodes]);

  // 始终以 layout 的坐标系为准，避免外部传入的 size 与 layout 尺寸脱节导致错位
  const canvasSize = size ?? layout.width;
  const viewW = layout.width;
  const viewH = layout.height;
  const centerX = viewW / 2;
  const centerY = viewH / 2;

  const placedLabels = useMemo< readonly PlacedLabel[] >(() => {
    const results: PlacedLabel[] = [];

    for (const n of layout.nodes) {
      if (n.kind === 'center') continue;
      const isFamily = n.kind === 'family';
      const accentColor = familyColor(n.family);
      // 家族标签用高对比度主题家族色；外圈原料标签以主题正文色 c.ink 为主（74%）混入家族色（26%），
      // 保证暗色下接近高亮白字、亮色下接近深墨字，彻底解决小字号彩字辨识度不足的问题。
      const textColor = isFamily ? accentColor : blendHex(c.ink, accentColor, 0.74);

      const raw = isFamily ? familyLabel(n.family, locale) : n.label;
      const fontSize = isFamily ? 10 : 9.5;
      const maxUnits = isFamily ? 6.5 : 7.5;
      const label = truncateByVisualUnits(raw, maxUnits);
      const textW = estimateVisualUnits(label) * fontSize;
      const pillW = Math.ceil(textW + (isFamily ? 10 : 8));
      const pillH = Math.ceil(fontSize + 5);
      const halfW = pillW / 2;
      const halfH = pillH / 2;

      // 按实际胶囊半宽做水平边界收拢，避免固定 64dp 大框把短标签强行推离圆心
      const cx = Math.min(Math.max(n.x, halfW + 2), viewW - halfW - 2);

      const aboveCy = n.y - n.r - 3 - halfH;
      const belowCy = n.y + n.r + 3 + halfH;

      // 外圈节点标签朝外辐射（上半圈朝上、下半圈朝下）；
      // 家族节点标签朝内侧空旷区放置（下半圈朝上、上半圈朝下），避开外圈辐射连线簇
      const preferAbove = isFamily ? n.y > centerY + 14 : n.y < centerY - 14;
      const primaryCy = preferAbove ? aboveCy : belowCy;
      const secondaryCy = preferAbove ? belowCy : aboveCy;

      const scoreCandidate = (candCy: number): number => {
        let penalty = 0;
        if (candCy - halfH < 2 || candCy + halfH > viewH - 2) {
          penalty += 1000;
        }
        // 检查与其他节点圆的碰撞
        for (const other of layout.nodes) {
          if (other.id === n.id) continue;
          const dx = Math.max(0, Math.abs(other.x - cx) - halfW);
          const dy = Math.max(0, Math.abs(other.y - candCy) - halfH);
          if (dx * dx + dy * dy < (other.r + 2) * (other.r + 2)) {
            penalty += 120;
          }
        }
        // 检查与已放置标签胶囊的碰撞
        for (const prev of results) {
          const overlapX = halfW + prev.pillW / 2 + 2 - Math.abs(cx - prev.cx);
          const overlapY = halfH + prev.pillH / 2 + 1.5 - Math.abs(candCy - prev.cy);
          if (overlapX > 0 && overlapY > 0) {
            penalty += overlapX * overlapY * 4;
          }
        }
        return penalty;
      };

      const p1 = scoreCandidate(primaryCy);
      const p2 = scoreCandidate(secondaryCy);
      let chosenCy = p1 <= p2 ? primaryCy : secondaryCy;

      // 若与已放置的相邻标签仍有轻微垂直重叠，做确定性微调推开
      for (const prev of results) {
        const overlapX = halfW + prev.pillW / 2 + 1 - Math.abs(cx - prev.cx);
        const overlapY = halfH + prev.pillH / 2 + 1 - Math.abs(chosenCy - prev.cy);
        if (overlapX > 0 && overlapY > 0) {
          const dir = chosenCy >= prev.cy ? 1 : -1;
          chosenCy += dir * (overlapY + 1);
        }
      }

      chosenCy = Math.min(Math.max(chosenCy, halfH + 2), viewH - halfH - 2);

      results.push({
        node: n,
        isFamily,
        label,
        fontSize,
        pillW,
        pillH,
        cx,
        cy: chosenCy,
        textColor,
        accentColor,
      });
    }

    return results;
  }, [layout.nodes, viewW, viewH, centerY, familyColor, c.ink, locale]);

  return (
    <View className="items-center">
      <Svg width={canvasSize} height={canvasSize} viewBox={`0 0 ${viewW} ${viewH}`}>
        {/* 同心参考圆：随主题切换描边颜色与透明度，亮色/暗色下均清晰可见 */}
        <Circle
          cx={centerX}
          cy={centerY}
          r={viewW * FAMILY_RING_RATIO}
          stroke={c.veil}
          strokeOpacity={isLight ? 0.09 : 0.06}
          strokeWidth={1}
          fill="none"
        />
        <Circle
          cx={centerX}
          cy={centerY}
          r={viewW * OUTER_RING_RATIO}
          stroke={c.veil}
          strokeOpacity={isLight ? 0.07 : 0.05}
          strokeWidth={1}
          fill="none"
        />

        {/* 边先画，节点压在上面 */}
        <G>
          {layout.edges.map((e) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            const color = familyColor(e.family);
            const opacity = (isLight ? 0.26 : 0.2) + Math.min(e.weight, 0.8) * 0.65;
            return (
              <Line
                key={`${e.from}->${e.to}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={color}
                strokeOpacity={opacity}
                strokeWidth={0.9 + Math.min(e.weight, 0.8) * 2.8}
                strokeLinecap="round"
              />
            );
          })}
        </G>

        {/* 节点 */}
        <G>
          {layout.nodes.map((n) => {
            const color = n.kind === 'center' ? c.accent : familyColor(n.family);
            const active = selectedId === n.id;
            const ringWidth = n.kind === 'center' ? 2.5 : active ? 2.5 : 1.4;
            const ringOpacity = n.kind === 'center' || active ? 1 : isLight ? 0.65 : 0.55;
            const ingId = n.kind === 'ingredient' ? n.id.replace(/^ing:/, '') : null;
            const handlePress = ingId && onSelect ? () => onSelect(ingId) : undefined;
            return (
              <G key={n.id}>
                {/* 外发光：用一圈半透明大圆模拟，比 filter 便宜且 RN 端可用 */}
                <Circle
                  cx={n.x}
                  cy={n.y}
                  r={n.r + 4.5}
                  fill={color}
                  fillOpacity={active ? 0.24 : isLight ? 0.14 : 0.11}
                  onPress={handlePress}
                />
                <Circle
                  cx={n.x}
                  cy={n.y}
                  r={n.r}
                  fill={c.surface}
                  stroke={color}
                  strokeOpacity={ringOpacity}
                  strokeWidth={ringWidth}
                  onPress={handlePress}
                />
                {n.kind === 'center' ? (
                  <SvgText
                    x={n.x}
                    y={n.y + 3.6}
                    fontSize={11}
                    fontWeight="700"
                    fill={c.accent}
                    textAnchor="middle"
                  >
                    ★
                  </SvgText>
                ) : null}
              </G>
            );
          })}
        </G>

        {/* 标签层：使用圆角胶囊底板 + 纯 fill 高对比度文字，彻底避免 Android SvgText 描边吃字发糊 */}
        <G>
          {placedLabels.map((item) => {
            const { node: n, isFamily, label, fontSize, pillW, pillH, cx, cy, textColor, accentColor } =
              item;
            const ingId = !isFamily ? n.id.replace(/^ing:/, '') : null;
            const handlePress = ingId && onSelect ? () => onSelect(ingId) : undefined;
            // SvgText 的 y 为基线坐标，中英混排字体的视觉中心约在基线上方 0.34 * fontSize 处
            const baselineY = cy + fontSize * 0.34;
            return (
              <G key={`label:${n.id}`}>
                <Rect
                  x={cx - pillW / 2}
                  y={cy - pillH / 2}
                  width={pillW}
                  height={pillH}
                  rx={4}
                  ry={4}
                  fill={c.surface}
                  fillOpacity={isLight ? 0.92 : 0.88}
                  stroke={accentColor}
                  strokeOpacity={isFamily ? (isLight ? 0.45 : 0.5) : isLight ? 0.32 : 0.36}
                  strokeWidth={isFamily ? 0.9 : 0.75}
                  onPress={handlePress}
                />
                <SvgText
                  x={cx}
                  y={baselineY}
                  fontSize={fontSize}
                  fontWeight={isFamily ? '700' : '600'}
                  fill={textColor}
                  textAnchor="middle"
                  onPress={handlePress}
                >
                  {label}
                </SvgText>
              </G>
            );
          })}
        </G>
      </Svg>
    </View>
  );
}

/** 图例：哪个颜色是哪个风味家族 */
export function FlavorLegend({
  families,
}: {
  families: readonly string[];
}): React.JSX.Element {
  // familyColor 已改成 hook（支持主题切换），每个组件都要自己拿一份。
  // 之前这里直接调是漏了 —— FlavorLegend 是独立组件，拿不到 FlavorWeb 里的那份。
  const familyColor = useFamilyColor();
  const locale = useLocale();
  return (
    <View className="flex-row flex-wrap gap-x-3 gap-y-1.5">
      {families.map((f) => (
        <View key={f} className="flex-row items-center gap-1">
          <View
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: familyColor(f) }}
          />
          <Text className="text-[10px] font-semibold" style={{ color: familyColor(f) }}>
            {familyLabel(f, locale)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** 供外部按节点 id 找到它对应的原料 id（去掉 `ing:` 前缀） */
export function ingredientIdOf(node: WebNode): string | null {
  return node.kind === 'ingredient' ? node.id.replace(/^ing:/, '') : null;
}