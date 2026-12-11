/**
 * 风味网布局的测试。
 *
 * 这个布局是**确定性**的，这是它存在的全部理由 ——
 * 力导向布局每次位置都不一样，吧台没法凭位置记东西。
 * 所以这里重点盯三件事：
 *   1. 同一份数据算两次，结果必须逐字段相等（含浮点数）
 *   2. 空数据 / 单节点 / 全无标签这些边界不能炸，也不能除零
 *   3. 家族顺序固定，不能因为命中的多寡就互换位置
 */

import {
  asAromaFamily,
  CENTER_NODE_ID,
  FAMILY_ORDER,
  FAMILY_RING_RATIO,
  layoutFlavorWeb,
  OUTER_RING_RATIO,
  type LayoutSimilar,
  type LayoutTagDef,
  type WebLayout,
} from '../src/flavor/webLayout';

/** 与真实标签库同构的最小注册表 */
const REGISTRY: ReadonlyMap<string, LayoutTagDef> = new Map<string, LayoutTagDef>([
  ['limonene', { family: 'citrus' }],
  ['citral', { family: 'citrus' }],
  ['sinensal', { family: 'citrus' }],
  ['linalool', { family: 'citrus' }],
  ['eugenol', { family: 'spice' }],
  ['cinnamaldehyde', { family: 'spice' }],
  ['menthol', { family: 'herbal' }],
  ['geraniol', { family: 'floral' }],
  ['vanillin', { family: 'sweet' }],
  ['guaiacol', { family: 'woody_smoky' }],
]);

function near(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}

function sameLayout(a: WebLayout, b: WebLayout): boolean {
  if (a.nodes.length !== b.nodes.length) return false;
  if (a.edges.length !== b.edges.length) return false;
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.nodes.length; i++) {
    const x = a.nodes[i]!;
    const y = b.nodes[i]!;
    if (x.id !== y.id || x.kind !== y.kind || x.family !== y.family) return false;
    if (!near(x.x, y.x) || !near(x.y, y.y) || !near(x.r, y.r)) return false;
  }
  for (let i = 0; i < a.edges.length; i++) {
    const x = a.edges[i]!;
    const y = b.edges[i]!;
    if (x.from !== y.from || x.to !== y.to || x.family !== y.family) return false;
  }
  return true;
}

const SIMILAR: readonly LayoutSimilar[] = [
  { ingredientId: 'i1', name: '柠檬', similarity: 0.55, sharedTags: ['limonene', 'citral'] },
  { ingredientId: 'i2', name: '青柠', similarity: 0.48, sharedTags: ['limonene'] },
  { ingredientId: 'i3', name: '肉桂', similarity: 0.3, sharedTags: ['cinnamaldehyde'] },
  { ingredientId: 'i4', name: '薄荷', similarity: 0.26, sharedTags: ['menthol'] },
  { ingredientId: 'i5', name: '未知物', similarity: 0.2, sharedTags: ['not-a-real-tag'] },
];

function base(over: Partial<Parameters<typeof layoutFlavorWeb>[0]> = {}) {
  return layoutFlavorWeb({
    centerLabel: '金酒',
    centerTags: ['limonene', 'eugenol'],
    similar: SIMILAR,
    registry: REGISTRY,
    ...over,
  });
}

describe('确定性', () => {
  it('同一份数据算两次，逐字段完全相等', () => {
    expect(sameLayout(base(), base())).toBe(true);
  });

  it('十次调用结果都一样', () => {
    const first = base();
    for (let i = 0; i < 10; i++) {
      expect(sameLayout(first, base())).toBe(true);
    }
  });

  it('输入数组顺序变了，位置会跟着变（说明顺序是显式依赖，不是随机）', () => {
    const reversed = [...SIMILAR].reverse();
    const a = base();
    const b = base({ similar: reversed });
    // 不是要它们相等，而是要它们**稳定地**不同 —— 证明没有隐式排序在捣鬼
    expect(sameLayout(a, b)).toBe(false);
    expect(sameLayout(b, base({ similar: reversed }))).toBe(true);
  });

  it('不依赖 size 的默认值以外的东西：同样的 size 给两次结果一致', () => {
    expect(sameLayout(base({ size: 500 }), base({ size: 500 }))).toBe(true);
  });
});

describe('边界', () => {
  it('空近邻 + 空标签：只有中心节点，不炸', () => {
    const l = base({ similar: [], centerTags: [] });
    expect(l.nodes).toHaveLength(1);
    expect(l.nodes[0]!.id).toBe(CENTER_NODE_ID);
    expect(l.nodes[0]!.kind).toBe('center');
    expect(l.edges).toHaveLength(0);
  });

  it('单个近邻：能画出来，且不产生 NaN / Infinity', () => {
    const l = base({
      similar: [{ ingredientId: 'solo', name: '独苗', similarity: 0.4, sharedTags: ['limonene'] }],
    });
    for (const n of l.nodes) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
      expect(Number.isFinite(n.r)).toBe(true);
    }
    expect(l.nodes.filter((n) => n.kind === 'ingredient')).toHaveLength(1);
  });

  it('近邻全都没有可识别的标签：归到 null 家族，直连中心', () => {
    const l = base({
      centerTags: [],
      similar: [
        { ingredientId: 'x1', name: '甲', similarity: 0.3, sharedTags: ['nope'] },
        { ingredientId: 'x2', name: '乙', similarity: 0.2, sharedTags: [] },
      ],
    });
    const ings = l.nodes.filter((n) => n.kind === 'ingredient');
    expect(ings).toHaveLength(2);
    for (const n of ings) expect(n.family).toBeNull();
    // 没有家族节点，所有边都直连中心
    expect(l.nodes.filter((n) => n.kind === 'family')).toHaveLength(0);
    for (const e of l.edges) expect(e.from).toBe(CENTER_NODE_ID);
  });

  it('size 为 0 或极小时不产生 NaN', () => {
    for (const size of [0, 1, 10]) {
      const l = base({ size });
      for (const n of l.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
    }
  });

  it('中心标签命中的家族，即使没有任何近邻也会画出来', () => {
    const l = base({ similar: [], centerTags: ['limonene', 'eugenol'] });
    const fams = l.nodes.filter((n) => n.kind === 'family').map((n) => n.family);
    expect(fams).toContain('citrus');
    expect(fams).toContain('spice');
  });
});

describe('家族顺序固定', () => {
  it('家族节点按 FAMILY_ORDER 排列，与命中次数无关', () => {
    const l = base();
    const fams = l.nodes.filter((n) => n.kind === 'family').map((n) => n.family!);
    const expected = FAMILY_ORDER.filter((f) => fams.includes(f));
    expect(fams).toEqual(expected);
  });

  it('把某个家族的命中数抬高，它不会插队到前面', () => {
    // citrus 本来就在最前，换个靠后的家族来试
    const heavy: readonly LayoutSimilar[] = [
      { ingredientId: 'a', name: 'A', similarity: 0.5, sharedTags: ['guaiacol'] },
      { ingredientId: 'b', name: 'B', similarity: 0.5, sharedTags: ['guaiacol'] },
      { ingredientId: 'c', name: 'C', similarity: 0.5, sharedTags: ['guaiacol'] },
      { ingredientId: 'd', name: 'D', similarity: 0.4, sharedTags: ['limonene'] },
    ];
    const l = base({ centerTags: [], similar: heavy });
    const fams = l.nodes.filter((n) => n.kind === 'family').map((n) => n.family!);
    // citrus 仍排在 woody_smoky 之前，哪怕后者命中 3 次
    expect(fams.indexOf('citrus')).toBeLessThan(fams.indexOf('woody_smoky'));
  });

  it('自定义 familyOrder 生效', () => {
    const l = base({ familyOrder: ['spice', 'citrus'] });
    const fams = l.nodes.filter((n) => n.kind === 'family').map((n) => n.family!);
    expect(fams).toEqual(['spice', 'citrus']);
  });

  it('familyOrder 之外的家族不会被画出', () => {
    const l = base({ familyOrder: ['citrus'] });
    const fams = l.nodes.filter((n) => n.kind === 'family').map((n) => n.family!);
    expect(fams).toEqual(['citrus']);
    // 但那些近邻不会消失，只是没了家族节点、边改直连中心
    const ings = l.nodes.filter((n) => n.kind === 'ingredient');
    expect(ings.length).toBeGreaterThan(0);
  });
});

describe('图结构完整性', () => {
  it('每条边的两端都真实存在', () => {
    const l = base();
    const ids = new Set(l.nodes.map((n) => n.id));
    for (const e of l.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
  });

  it('节点 id 不重复', () => {
    const l = base();
    const ids = l.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每个近邻都有且只有一条进来的边', () => {
    const l = base();
    const ings = l.nodes.filter((n) => n.kind === 'ingredient');
    for (const n of ings) {
      const incoming = l.edges.filter((e) => e.to === n.id);
      expect(incoming).toHaveLength(1);
    }
  });

  it('所有坐标都落在画布内', () => {
    const l = base();
    for (const n of l.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(l.width);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(l.height);
    }
  });

  it('中心节点在正中央', () => {
    const l = base({ size: 400 });
    const c = l.nodes.find((n) => n.kind === 'center')!;
    expect(c.x).toBe(200);
    expect(c.y).toBe(200);
  });

  it('相似度越高，外圈节点半径越大', () => {
    const l = base({
      centerTags: [],
      similar: [
        { ingredientId: 'hi', name: '高', similarity: 0.6, sharedTags: ['limonene'] },
        { ingredientId: 'lo', name: '低', similarity: 0.1, sharedTags: ['limonene'] },
      ],
    });
    const hi = l.nodes.find((n) => n.label === '高')!;
    const lo = l.nodes.find((n) => n.label === '低')!;
    expect(hi.r).toBeGreaterThan(lo.r);
  });

  it('外圈节点（含自身半径）留有画布安全边距，不贴边裁切', () => {
    expect(FAMILY_RING_RATIO).toBeLessThan(OUTER_RING_RATIO);
    for (const size of [240, 280, 320, 360]) {
      const l = base({ size });
      const margin = size * 0.05;
      for (const n of l.nodes) {
        expect(n.x - n.r).toBeGreaterThanOrEqual(margin);
        expect(n.x + n.r).toBeLessThanOrEqual(size - margin);
        expect(n.y - n.r).toBeGreaterThanOrEqual(margin);
        expect(n.y + n.r).toBeLessThanOrEqual(size - margin);
      }
    }
  });

  it('无家族近邻与有家族近邻并存时，分配独立弧段不重叠', () => {
    const l = base({ size: 320 });
    const cx = l.width / 2;
    const cy = l.height / 2;
    const ings = l.nodes.filter((n) => n.kind === 'ingredient');
    const grayNode = ings.find((n) => n.family === null)!;
    const familyNodes = ings.filter((n) => n.family !== null);
    const grayAngle = Math.atan2(grayNode.y - cy, grayNode.x - cx);
    for (const fn of familyNodes) {
      const a = Math.atan2(fn.y - cy, fn.x - cx);
      const diff = Math.abs(Math.atan2(Math.sin(grayAngle - a), Math.cos(grayAngle - a)));
      expect(diff).toBeGreaterThan(0.2);
    }
  });

  it('单扇区多近邻（密集扇区）采用确定性奇偶径向错位，拉开节点间距', () => {
    const denseSimilar: readonly LayoutSimilar[] = [
      { ingredientId: 'c1', name: '柠檬', similarity: 0.55, sharedTags: ['limonene'] },
      { ingredientId: 'c2', name: '青柠', similarity: 0.52, sharedTags: ['limonene'] },
      { ingredientId: 'c3', name: '西柚', similarity: 0.48, sharedTags: ['limonene'] },
      { ingredientId: 'c4', name: '佛手柑', similarity: 0.44, sharedTags: ['limonene'] },
      { ingredientId: 'c5', name: '甜橙', similarity: 0.4, sharedTags: ['limonene'] },
      { ingredientId: 's1', name: '肉桂', similarity: 0.35, sharedTags: ['cinnamaldehyde'] },
      { ingredientId: 'h1', name: '薄荷', similarity: 0.3, sharedTags: ['menthol'] },
      { ingredientId: 'f1', name: '玫瑰', similarity: 0.28, sharedTags: ['geraniol'] },
    ];
    const l1 = base({ size: 320, similar: denseSimilar });
    const l2 = base({ size: 320, similar: denseSimilar });
    expect(sameLayout(l1, l2)).toBe(true);

    const cx = l1.width / 2;
    const cy = l1.height / 2;
    const citrusIngs = l1.nodes.filter((n) => n.kind === 'ingredient' && n.family === 'citrus');
    expect(citrusIngs).toHaveLength(5);
    const radii = citrusIngs.map((n) => Math.hypot(n.x - cx, n.y - cy));
    // 偶奇索引半径应该不同（存在错位）
    expect(Math.abs(radii[0]! - radii[1]!)).toBeGreaterThan(10);
  });
});

describe('asAromaFamily', () => {
  it('合法家族能收窄', () => {
    expect(asAromaFamily('citrus')).toBe('citrus');
    expect(asAromaFamily('woody_smoky')).toBe('woody_smoky');
  });

  it('null 与非法值都返回 null', () => {
    expect(asAromaFamily(null)).toBeNull();
    expect(asAromaFamily('not-a-family')).toBeNull();
    expect(asAromaFamily('')).toBeNull();
  });

  it('FAMILY_ORDER 里的每个值都能收窄（防止两个列表漂移）', () => {
    for (const f of FAMILY_ORDER) {
      expect(asAromaFamily(f)).toBe(f);
    }
  });
});
