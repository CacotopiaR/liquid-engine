/**
 * 风味网的**布局计算** —— 纯函数，零 UI 依赖。
 *
 * 这个文件刻意不 import react / react-native / react-native-svg：
 * 它只做算术，跑在 node 里，测试可以直接覆盖。
 * 渲染在 `apps/mobile/src/ui/FlavorWeb.tsx`，那边只管把坐标画成 <Svg>。
 *
 * 为什么不用力导向（force-directed）：
 *   力导向每次算出来的位置都不一样，同一份数据两次打开长得不同，
 *   吧台没法凭位置记东西。这里用**确定性辐射布局**：中心是起点原料，
 *   第二圈是风味家族，外圈是共享那些家族分子的原料。
 *   同一份数据每次画出来一模一样，位置本身就成了记忆线索。
 *
 * 确定性是可以用测试断言的：同样的输入必须逐字段相等，所以 `layoutFlavorWeb`
 * 里不能出现 Math.random、Date.now，也不能依赖 Map 的插入顺序之外的隐式顺序。
 */

import type { AromaFamily } from '@liquid/types';

/** 布局只需要 family 字段，所以任何带 family 的对象都能喂进来 */
export interface LayoutTagDef {
  family: string;
}

/** 布局需要的近邻信息 —— 与 `SimilarIngredient` 结构兼容，但只取用到的字段 */
export interface LayoutSimilar {
  ingredientId: string;
  name: string;
  similarity: number;
  sharedTags: readonly string[];
}

export type WebNodeKind = 'center' | 'family' | 'ingredient';

export interface WebNode {
  id: string;
  kind: WebNodeKind;
  label: string;
  /** 所属风味家族，决定颜色与扇区；中心节点与无家族近邻为 null */
  family: string | null;
  x: number;
  y: number;
  r: number;
  /** 0–1，相似度或权重，决定边的粗细 */
  weight: number;
}

export interface WebEdge {
  from: string;
  to: string;
  family: string | null;
  weight: number;
}

export interface WebLayout {
  nodes: WebNode[];
  edges: WebEdge[];
  width: number;
  height: number;
}

/**
 * 家族绘制顺序 —— **必须固定**。
 *
 * 按命中次数排序会让「柑橘」和「草本」每换一条原料就互换位置，
 * 用户刚建立的方位记忆立刻作废。固定顺序 + 只画用得上的家族。
 */
export const FAMILY_ORDER: readonly string[] = [
  'citrus',
  'herbal',
  'spice',
  'fruity',
  'floral',
  'sweet',
  'woody_smoky',
  'savory',
  'fermented',
  'earthy',
];

export const CENTER_NODE_ID = '__center__';

/** 家族环半径占画布边长的比例（留出外圈与标签余量） */
export const FAMILY_RING_RATIO = 0.245;

/** 外圈原料环基准半径占画布边长的比例（避免贴边被裁切） */
export const OUTER_RING_RATIO = 0.385;

const DEFAULT_SIZE = 320;
const CENTER_RADIUS = 24;

export function layoutFlavorWeb({
  centerLabel,
  centerTags,
  similar,
  registry,
  size = DEFAULT_SIZE,
  familyOrder = FAMILY_ORDER,
}: {
  centerLabel: string;
  centerTags: readonly string[];
  similar: readonly LayoutSimilar[];
  /** tagId → 定义。只用到 family 字段 */
  registry: ReadonlyMap<string, LayoutTagDef>;
  size?: number;
  familyOrder?: readonly string[];
}): WebLayout {
  const cx = size / 2;
  const cy = size / 2;

  const familyOf = (tagId: string): string | null => registry.get(tagId)?.family ?? null;

  // —— 每个近邻归到哪个家族 ——
  // 取它和中心共享的标签里出现次数最多的那个家族；都没标就归到 null（画成灰点）
  const hits = new Map<string, number>();
  const familyPerSimilar = new Map<string, string | null>();

  for (const s of similar) {
    const counts = new Map<string, number>();
    for (const tag of s.sharedTags) {
      const fam = familyOf(tag);
      if (fam === null) continue;
      counts.set(fam, (counts.get(fam) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [fam, n] of counts) {
      if (n > bestCount) {
        best = fam;
        bestCount = n;
      }
    }
    familyPerSimilar.set(s.ingredientId, best);
    if (best !== null) hits.set(best, (hits.get(best) ?? 0) + 1);
  }

  // 中心自己的标签家族也要算进去 —— 否则一个近邻都没有时图是空的
  for (const tag of centerTags) {
    const fam = familyOf(tag);
    if (fam !== null && !hits.has(fam)) hits.set(fam, 0);
  }

  const families = familyOrder.filter((f) => hits.has(f));

  // 统计无家族（null）的近邻数量：有家族节点时也要在圆周上给它们留专属扇区，
  // 否则硬编码放在 0.75π 会直接压在左下角的合法家族扇区上。
  let grayCount = 0;
  for (const s of similar) {
    if ((familyPerSimilar.get(s.ingredientId) ?? null) === null) {
      grayCount += 1;
    }
  }

  /** 每个家族在圆周上占的弧度区间 */
  const arcs = new Map<string, { start: number; end: number; mid: number }>();
  let grayArc: { start: number; span: number } | null = null;
  if (families.length > 0) {
    // 权重用 hit+1，避免 0 命中的家族被压成一条线；无家族近邻同样参与总弧度分配
    const grayWeight = grayCount > 0 ? grayCount + 1 : 0;
    const total =
      families.reduce((sum, f) => sum + (hits.get(f) ?? 0) + 1, 0) + grayWeight;
    let cursor = -Math.PI / 2; // 从正上方开始，视觉上最稳
    for (const fam of families) {
      const span = (((hits.get(fam) ?? 0) + 1) / total) * Math.PI * 2;
      arcs.set(fam, { start: cursor, end: cursor + span, mid: cursor + span / 2 });
      cursor += span;
    }
    if (grayWeight > 0) {
      const span = (grayWeight / total) * Math.PI * 2;
      grayArc = { start: cursor, span };
    }
  } else if (grayCount > 0) {
    grayArc = {
      start: Math.PI * 0.75,
      span: Math.min(Math.PI * 1.5, Math.max(0.32, grayCount * 0.32)),
    };
  }

  const nodes: WebNode[] = [];
  const edges: WebEdge[] = [];

  // 中心节点
  nodes.push({
    id: CENTER_NODE_ID,
    kind: 'center',
    label: centerLabel,
    family: null,
    x: cx,
    y: cy,
    r: CENTER_RADIUS,
    weight: 1,
  });

  const familyRingR = size * FAMILY_RING_RATIO;
  const outerRingR = size * OUTER_RING_RATIO;

  // 家族节点
  const familyNodeId = new Map<string, string>();
  for (const fam of families) {
    const arc = arcs.get(fam);
    if (!arc) continue;
    const id = `fam:${fam}`;
    familyNodeId.set(fam, id);
    const count = hits.get(fam) ?? 0;
    nodes.push({
      id,
      kind: 'family',
      label: fam,
      family: fam,
      x: cx + Math.cos(arc.mid) * familyRingR,
      y: cy + Math.sin(arc.mid) * familyRingR,
      r: 11 + Math.min(count, 5) * 1.6,
      weight: count,
    });
    edges.push({ from: CENTER_NODE_ID, to: id, family: fam, weight: 0.5 });
  }

  // 近邻：按家族分组，组内均分扇区，组间按顺序排
  const byFamily = new Map<string | null, LayoutSimilar[]>();
  for (const s of similar) {
    const fam = familyPerSimilar.get(s.ingredientId) ?? null;
    const list = byFamily.get(fam) ?? [];
    list.push(s);
    byFamily.set(fam, list);
  }

  let grayFallbackCursor = Math.PI * 0.75;
  for (const [fam, list] of byFamily) {
    let cursor: number;
    let span: number;
    if (fam !== null) {
      const arc = arcs.get(fam);
      if (!arc) continue;
      cursor = arc.start;
      span = arc.end - arc.start;
    } else if (grayArc !== null) {
      cursor = grayArc.start;
      span = grayArc.span;
    } else {
      cursor = grayFallbackCursor;
      span = Math.min(0.7, list.length * 0.24);
      grayFallbackCursor += span + 0.15;
    }

    // 空数组时步长为 0，不会除零；forEach 也不会执行
    const step = list.length > 0 ? span / list.length : 0;
    // 同扇区密集节点（>=3 且角步长 < 0.75 rad）采用奇偶径向错位，拉开相邻圆与文字标签距离
    const denseSector = list.length >= 3 && step < 0.75;
    list.forEach((s, i) => {
      const angle = cursor + step * (i + 0.5);
      const stagger = denseSector ? (i % 2 === 0 ? -1 : 1) * (size * 0.032) : 0;
      const ringR = outerRingR + stagger;
      const id = `ing:${s.ingredientId}`;
      const toFamily = fam === null ? null : (familyNodeId.get(fam) ?? null);

      nodes.push({
        id,
        kind: 'ingredient',
        label: s.name,
        family: fam,
        x: cx + Math.cos(angle) * ringR,
        y: cy + Math.sin(angle) * ringR,
        r: 6 + Math.min(s.similarity, 0.6) * 14,
        weight: s.similarity,
      });

      // 近邻连到自己的家族节点；没有家族的直连中心
      edges.push({
        from: toFamily ?? CENTER_NODE_ID,
        to: id,
        family: fam,
        weight: s.similarity,
      });
    });
  }

  return { nodes, edges, width: size, height: size };
}

/**
 * 家族字符串是否是合法的 `AromaFamily`。
 *
 * 布局里 family 是 `string`（因为注册表可能来自用户自定义标签），
 * 但 UI 上色要查 `AROMA_FAMILY_LABELS`，所以要有个收窄的地方。
 */
export function asAromaFamily(value: string | null): AromaFamily | null {
  if (value === null) return null;
  return (FAMILY_ORDER as readonly string[]).includes(value) ? (value as AromaFamily) : null;
}
