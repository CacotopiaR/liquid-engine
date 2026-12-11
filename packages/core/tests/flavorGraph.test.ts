import { buildIndex } from '../src/physics/calculate';
import { SEED_INGREDIENTS } from '../src/data/seed';
import {
  buildGraph,
  computeTagWeights,
  findBridges,
  findSimilarIngredients,
  pairAffinity,
  suggestNextIngredient,
  weightedSimilarity,
} from '../src/flavor/graph';

const index = buildIndex(SEED_INGREDIENTS);

describe('computeTagWeights', () => {
  it('出现越少的标签权重越高（IDF）', () => {
    const w = computeTagWeights(SEED_INGREDIENTS);
    // limonene 很常见，guaiacol 极少
    const limonene = w.get('limonene');
    const guaiacol = w.get('guaiacol');
    expect(limonene).toBeDefined();
    expect(guaiacol).toBeDefined();
    expect(guaiacol!).toBeGreaterThan(limonene!);
  });

  it('每个出现过的标签都有权重', () => {
    const w = computeTagWeights(SEED_INGREDIENTS);
    for (const ing of SEED_INGREDIENTS) {
      for (const tag of ing.aromaTags) {
        expect(w.has(tag)).toBe(true);
      }
    }
  });

  it('空原料表不炸', () => {
    expect(computeTagWeights([]).size).toBe(0);
  });
});

describe('weightedSimilarity', () => {
  const weights = new Map([
    ['a', 1],
    ['b', 1],
    ['c', 5], // 稀有
  ]);

  it('完全相同 → 1', () => {
    expect(weightedSimilarity(['a', 'b'], ['a', 'b'], weights).score).toBeCloseTo(1, 6);
  });

  it('完全不同 → 0', () => {
    expect(weightedSimilarity(['a'], ['b'], weights).score).toBe(0);
  });

  it('稀有标签共享比常见标签共享更值钱', () => {
    const rare = weightedSimilarity(['c'], ['c'], weights).score;
    const common = weightedSimilarity(['a'], ['a'], weights).score;
    expect(rare).toBeCloseTo(1, 6);
    expect(common).toBeCloseTo(1, 6);
    // 但混合场景下权重会体现出来
    const withRare = weightedSimilarity(['a', 'c'], ['c'], weights).score;
    const withCommon = weightedSimilarity(['a', 'b'], ['a'], weights).score;
    expect(withRare).toBeGreaterThan(withCommon);
  });

  it('返回共享标签列表', () => {
    const r = weightedSimilarity(['a', 'b', 'c'], ['b', 'c'], weights);
    expect(r.shared.sort()).toEqual(['b', 'c']);
  });

  it('空集合 → 0', () => {
    expect(weightedSimilarity([], [], weights).score).toBe(0);
  });
});

describe('findSimilarIngredients', () => {
  it('给定青柠汁，能找到同样带柑橘萜烯的原料', () => {
    const similar = findSimilarIngredients('acid-lime-juice', index, { limit: 5 });
    expect(similar.length).toBeGreaterThan(0);
    const names = similar.map((s) => s.name);
    // 香茅糖浆里有 citral + limonene
    expect(names).toContain('自制香茅糖浆');
  });

  it('结果按相似度降序', () => {
    const similar = findSimilarIngredients('spirit-islay-scotch', index, { limit: 8 });
    for (let i = 1; i < similar.length; i += 1) {
      expect(similar[i - 1]!.similarity).toBeGreaterThanOrEqual(similar[i]!.similarity);
    }
  });

  it('不会把自己算进去', () => {
    const similar = findSimilarIngredients('acid-lime-juice', index, { limit: 20 });
    expect(similar.some((s) => s.ingredientId === 'acid-lime-juice')).toBe(false);
  });

  it('limit 生效', () => {
    expect(findSimilarIngredients('acid-lime-juice', index, { limit: 2 })).toHaveLength(2);
  });

  it('limit 为 0 时返回空数组', () => {
    expect(findSimilarIngredients('acid-lime-juice', index, { limit: 0 })).toEqual([]);
  });

  it('没有风味的原料（伏特加）返回空', () => {
    expect(findSimilarIngredients('spirit-vodka', index, { limit: 5 })).toEqual([]);
  });

  it('不存在的 id 返回空数组（新签名不再抛错）', () => {
    expect(findSimilarIngredients('nope', index)).toEqual([]);
  });

  it('每个结果都带 sharedTags 与 similarity', () => {
    for (const s of findSimilarIngredients('acid-lime-juice', index, { limit: 5 })) {
      expect(s.sharedTags.length).toBeGreaterThan(0);
      expect(s.similarity).toBeGreaterThan(0);
      expect(s.similarity).toBeLessThanOrEqual(1);
    }
  });
});

describe('findBridges —— 风味桥接', () => {
  it('青柠 ↔ 艾雷岛威士忌：能找到共享 guaiacol / smoke 的中间物', () => {
    const bridges = findBridges('acid-lime-juice', 'spirit-islay-scotch', index, { limit: 5 });
    expect(bridges.length).toBeGreaterThan(0);
  });

  it('桥接结果包含 bridge 角色（同时连上两边）', () => {
    const bridges = findBridges('acid-lime-juice', 'spirit-islay-scotch', index, { limit: 10 });
    const hasBridge = bridges.some((b) => b.role === 'bridge');
    expect(hasBridge).toBe(true);
  });

  it('烟熏水应当能把烟熏接进柑橘', () => {
    const bridges = findBridges('juice-grapefruit', 'spirit-islay-scotch', index, { limit: 10 });
    const smoke = bridges.find((b) => b.ingredientId === 'modifier-smoked-water');
    if (smoke) {
      expect(smoke.sharedWithB).toContain('smoke');
    }
    expect(bridges.length).toBeGreaterThan(0);
  });

  it('每个建议都给出人话理由', () => {
    for (const b of findBridges('acid-lime-juice', 'spirit-islay-scotch', index, { limit: 5 })) {
      expect(b.reason.length).toBeGreaterThan(10);
    }
  });

  it('bridgeScore 降序排列', () => {
    const bridges = findBridges('acid-lime-juice', 'spirit-islay-scotch', index, { limit: 8 });
    for (let i = 1; i < bridges.length; i += 1) {
      expect(bridges[i - 1]!.bridgeScore).toBeGreaterThanOrEqual(bridges[i]!.bridgeScore);
    }
  });

  it('不会把 A 或 B 自己当成桥', () => {
    const bridges = findBridges('acid-lime-juice', 'spirit-islay-scotch', index, { limit: 20 });
    expect(bridges.some((b) => b.ingredientId === 'acid-lime-juice')).toBe(false);
    expect(bridges.some((b) => b.ingredientId === 'spirit-islay-scotch')).toBe(false);
  });

  it('不存在的 id 返回空数组（新签名不再抛错）', () => {
    expect(findBridges('nope', 'acid-lime-juice', index)).toEqual([]);
  });
});

describe('pairAffinity', () => {
  it('青柠 + 香茅糖浆 → 经典搭配', () => {
    const r = pairAffinity('acid-lime-juice', 'syrup-lemongrass', index);
    expect(['classic_pairing', 'good_match']).toContain(r.verdict);
    expect(r.sharedTags.length).toBeGreaterThan(0);
  });

  it('伏特加 + 任何东西 → 无共享标签', () => {
    const r = pairAffinity('spirit-vodka', 'acid-lime-juice', index);
    expect(r.sharedTags).toEqual([]);
    expect(r.verdict).toBe('clash');
  });

  it('亲和度在 0–1 之间', () => {
    const r = pairAffinity('acid-lime-juice', 'syrup-lemongrass', index);
    expect(r.affinity).toBeGreaterThanOrEqual(0);
    expect(r.affinity).toBeLessThanOrEqual(1);
  });

  it('原因描述非空', () => {
    expect(pairAffinity('acid-lime-juice', 'spirit-gin-london-dry', index).reason.length).toBeGreaterThan(0);
  });
});

describe('buildGraph', () => {
  it('返回所有原料为节点', () => {
    const g = buildGraph(index);
    expect(g.nodes).toHaveLength(SEED_INGREDIENTS.length);
  });

  it('边只连有共享标签的原料', () => {
    const g = buildGraph(index);
    for (const e of g.edges) {
      expect(e.sharedTags.length).toBeGreaterThan(0);
      expect(e.aId).not.toBe(e.bId);
    }
  });

  it('边的权重都不低于阈值', () => {
    const g = buildGraph(index, { threshold: 0.2 });
    for (const e of g.edges) {
      expect(e.weight).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('提高阈值会减少边数', () => {
    const loose = buildGraph(index, { threshold: 0.05 });
    const tight = buildGraph(index, { threshold: 0.3 });
    expect(tight.edges.length).toBeLessThanOrEqual(loose.edges.length);
  });

  it('图不含自环', () => {
    const g = buildGraph(index, { threshold: 0.01 });
    for (const e of g.edges) {
      expect(e.aId === e.bId).toBe(false);
    }
  });
});

describe('suggestNextIngredient', () => {
  it('给定 Daiquiri 的已用原料，建议里不应包含已用的原料', () => {
    const used = ['spirit-white-rum', 'acid-lime-juice', 'syrup-simple-1-1'];
    const suggestions = suggestNextIngredient(used, index, { limit: 5 });
    expect(suggestions.length).toBeGreaterThan(0);
    for (const s of suggestions) {
      expect(used).not.toContain(s.ingredientId);
    }
  });

  it('建议按相似度降序', () => {
    const s = suggestNextIngredient(['spirit-islay-scotch', 'modifier-smoked-water'], index, {
      limit: 5,
    });
    expect(s.length).toBeGreaterThan(0);
    for (let i = 1; i < s.length; i += 1) {
      expect(s[i - 1]!.similarity).toBeGreaterThanOrEqual(s[i]!.similarity);
    }
  });

  it('空原料列表 → 空建议', () => {
    expect(suggestNextIngredient([], index, { limit: 5 })).toEqual([]);
  });

  it('limit 生效', () => {
    const s = suggestNextIngredient(['spirit-islay-scotch'], index, { limit: 2 });
    expect(s.length).toBeLessThanOrEqual(2);
  });
});
