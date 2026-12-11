/**
 * 模块 D：风味分子图谱与桥接引擎
 *
 * 纯 TypeScript、零外部运行时依赖，全部本地计算。
 *
 * 三条互补的辅助路径：
 *   1. 分子层 —— 加权 Jaccard 相似度（IDF 权重，稀有标签更有信息量）
 *   2. 原型层 —— 风味原型之间的经典配对（来自风味圣经 / 风味矩阵的重新表述）
 *   3. 图谱层 —— 桥接原料：同时连接 A 与 B 的中间体
 */

import type {
  AromaTagDefinition,
  BridgeSuggestion,
  FlavorEdge,
  FlavorNode,
  Ingredient,
  IngredientIndex,
  PairAffinity,
  PairingSuggestion,
  PairingSource,
  SimilarIngredient,
} from '@liquid/types';

import { tagLabel, tagLabels, mergeTagRegistry } from '../data/aromaTags';
import { ARCHETYPE_MAP, INGREDIENT_ARCHETYPE_HINTS, buildPairingIndex } from '../data/pairings';

/** 相似度阈值：低于此值认为「没有实质关联」 */
export const SIMILARITY_THRESHOLD = 0.08;

/** 桥接得分阈值 */
export const BRIDGE_THRESHOLD = 0.1;

/** 判定为「经典配对」的亲和度线 */
export const CLASSIC_AFFINITY = 0.35;

/** 判定为「不搭」的线 */
export const CLASH_AFFINITY = 0.02;

type TagRegistry = ReadonlyMap<string, AromaTagDefinition>;

/**
 * 计算每个标签的 IDF 权重。
 *
 * 为什么需要：`citrus` 这种标签出现在一半原料上，指向性很弱；
 * `guaiacol` 只出现在泥煤威士忌和烟熏液里，一出现就是强信号。
 * IDF = log(1 + N/df)，出现越少的标签权重越高。
 */
export function computeTagWeights(
  ingredients: readonly Ingredient[],
): ReadonlyMap<string, number> {
  const df = new Map<string, number>();
  for (const ing of ingredients) {
    // 同一原料里的重复标签只算一次，否则会虚高权重
    for (const tag of new Set(ing.aromaTags)) {
      df.set(tag, (df.get(tag) ?? 0) + 1);
    }
  }

  const n = Math.max(ingredients.length, 1);
  const weights = new Map<string, number>();
  for (const [tag, count] of df) {
    weights.set(tag, Math.log(1 + n / Math.max(count, 1)));
  }
  return weights;
}

/**
 * 加权 Jaccard 相似度。
 *
 * 分母用并集的权重和，而不是简单的标签个数 ——
 * 否则一个带了 20 个标签的原料会跟所有人「相似」。
 */
export function weightedSimilarity(
  aTags: readonly string[],
  bTags: readonly string[],
  weights: ReadonlyMap<string, number>,
): { score: number; shared: string[] } {
  const setA = new Set(aTags);
  const setB = new Set(bTags);
  if (setA.size === 0 || setB.size === 0) return { score: 0, shared: [] };

  const shared: string[] = [];
  let sharedWeight = 0;
  for (const tag of setA) {
    if (setB.has(tag)) {
      shared.push(tag);
      sharedWeight += tagWeight(tag, weights);
    }
  }
  if (shared.length === 0) return { score: 0, shared: [] };

  const union = new Set([...setA, ...setB]);
  let unionWeight = 0;
  for (const tag of union) unionWeight += tagWeight(tag, weights);

  const score = unionWeight > 0 ? sharedWeight / unionWeight : 0;
  return { score, shared };
}

/** 取标签权重，缺省为 1（用户新增、未参与统计的标签） */
function tagWeight(tag: string, weights: ReadonlyMap<string, number>): number {
  return weights.get(tag) ?? 1;
}

/**
 * 找出与指定原料最相似的 N 个原料（分子层）。
 */
export function findSimilarIngredients(
  targetId: string,
  index: IngredientIndex,
  options: {
    limit?: number;
    weights?: ReadonlyMap<string, number>;
    threshold?: number;
    registry?: TagRegistry;
  } = {},
): SimilarIngredient[] {
  const target = index.get(targetId);
  if (!target) return [];

  const limit = options.limit ?? 8;
  const threshold = options.threshold ?? SIMILARITY_THRESHOLD;
  const weights = options.weights ?? computeTagWeights([...index.values()]);

  const results: SimilarIngredient[] = [];
  for (const [id, ing] of index) {
    if (id === targetId) continue;
    const { score, shared } = weightedSimilarity(target.aromaTags, ing.aromaTags, weights);
    if (score < threshold) continue;
    results.push({
      ingredientId: id,
      name: ing.name,
      ...(ing.nameEn !== undefined ? { nameEn: ing.nameEn } : {}),
      category: ing.category,
      sharedTags: shared,
      sharedTagLabels: tagLabels(shared, options.registry),
      similarity: score,
    });
  }

  results.sort((a, b) => b.similarity - a.similarity || a.name.localeCompare(b.name));
  return results.slice(0, limit);
}

/**
 * 桥接推荐：找出同时靠近 A 和 B 的中间原料。
 *
 * 场景：想把「泥煤威士忌」和「青柠」放进同一杯，但直接怼会打架。
 * 引擎找出与两者都有共享标签的原料作为过渡（比如烟熏水、姜）。
 */
export function findBridges(
  aId: string,
  bId: string,
  index: IngredientIndex,
  options: {
    limit?: number;
    weights?: ReadonlyMap<string, number>;
    threshold?: number;
    registry?: TagRegistry;
  } = {},
): BridgeSuggestion[] {
  const a = index.get(aId);
  const b = index.get(bId);
  if (!a || !b) return [];

  const limit = options.limit ?? 6;
  const threshold = options.threshold ?? BRIDGE_THRESHOLD;
  const weights = options.weights ?? computeTagWeights([...index.values()]);

  const aTags = new Set(a.aromaTags);
  const bTags = new Set(b.aromaTags);

  const results: BridgeSuggestion[] = [];
  for (const [id, ing] of index) {
    if (id === aId || id === bId) continue;

    const sharedWithA = ing.aromaTags.filter((t) => aTags.has(t));
    const sharedWithB = ing.aromaTags.filter((t) => bTags.has(t));
    // 必须两边都沾，单边的不算桥
    if (sharedWithA.length === 0 || sharedWithB.length === 0) continue;

    const wa = sumWeights(sharedWithA, weights);
    const wb = sumWeights(sharedWithB, weights);
    // 几何平均：偏科（只强连一边）的原料不该拿高分
    const bridgeScore = Math.sqrt(wa * wb);
    if (bridgeScore < threshold) continue;

    const connectivityGain = wa + wb;

    // 桥 vs 放大器的判据：
    //   如果它跟 A 共享的标签、跟 B 共享的标签**是同一批**，
    //   说明 A 和 B 本身就在同一条风味轴上，这条原料只是把这条轴加粗
    //   —— 它是放大器，不是桥。
    //   两批标签不相交，才是真的把两个不同风味轴接起来。
    const sharedWithASet = new Set(sharedWithA);
    const onSameAxis = sharedWithB.some((t) => sharedWithASet.has(t));
    const role: BridgeSuggestion['role'] = onSameAxis ? 'amplifier' : 'bridge';

    results.push({
      ingredientId: id,
      name: ing.name,
      ...(ing.nameEn !== undefined ? { nameEn: ing.nameEn } : {}),
      category: ing.category,
      sharedWithA,
      sharedWithB,
      sharedWithALabels: tagLabels(sharedWithA, options.registry),
      sharedWithBLabels: tagLabels(sharedWithB, options.registry),
      bridgeScore,
      connectivityGain,
      alreadyInPair: onSameAxis,
      role,
      reason: buildBridgeReason(ing.name, a.name, b.name, sharedWithA, sharedWithB, options.registry),
      reasonEn: buildBridgeReasonEn(
        ing.nameEn ?? ing.name,
        a.nameEn ?? a.name,
        b.nameEn ?? b.name,
        sharedWithA,
        sharedWithB,
        options.registry,
      ),
    });
  }

  results.sort((x, y) => y.bridgeScore - x.bridgeScore || x.name.localeCompare(y.name));
  return results.slice(0, limit);
}

/** 权重求和 */
function sumWeights(tags: readonly string[], weights: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const t of tags) total += tagWeight(t, weights);
  return total;
}

/** 生成中文推荐理由 */
function buildBridgeReason(
  bridgeName: string,
  aName: string,
  bName: string,
  sharedA: readonly string[],
  sharedB: readonly string[],
  registry?: TagRegistry,
): string {
  const la = sharedA.map((t) => tagLabel(t, registry).zh).join('、');
  const lb = sharedB.map((t) => tagLabel(t, registry).zh).join('、');
  return `${bridgeName}同时带有${la}与${lb}，可以把${aName}与${bName}接起来。`;
}

/** 生成英文推荐理由 */
function buildBridgeReasonEn(
  bridgeName: string,
  aName: string,
  bName: string,
  sharedA: readonly string[],
  sharedB: readonly string[],
  registry?: TagRegistry,
): string {
  const la = sharedA.map((t) => tagLabel(t, registry).en).join(', ');
  const lb = sharedB.map((t) => tagLabel(t, registry).en).join(', ');
  return `${bridgeName} carries both ${la} and ${lb}, bridging ${aName} and ${bName}.`;
}

/**
 * 两两原料的相容性判断。
 *
 * 先看分子共享度，再看是否命中配对知识库 ——
 * 命中经典配对时给加成，因为风味圣经的结论来自大量实践，
 * 单纯算分子交集会低估「盐 + 焦糖」这类非分子型的搭配。
 */
export function pairAffinity(
  aId: string,
  bId: string,
  index: IngredientIndex,
  options: { weights?: ReadonlyMap<string, number>; registry?: TagRegistry } = {},
): PairAffinity {
  const a = index.get(aId);
  const b = index.get(bId);
  if (!a || !b) {
    return {
      aId,
      bId,
      sharedTags: [],
      affinity: 0,
      verdict: 'clash',
      reason: '原料不存在',
      reasonEn: 'Ingredient not found',
    };
  }

  const weights = options.weights ?? computeTagWeights([...index.values()]);
  const { score, shared } = weightedSimilarity(a.aromaTags, b.aromaTags, weights);
  const sharedTagLabels = tagLabels(shared, options.registry);

  // 传 index 进去：没有显式原型提示的原料（多数糖浆 / 酸液）
  // 要靠标签反推原型，漏了它这些原料就永远吃不到知识库加成
  const knowledge = lookupPairingKnowledge(a.id, b.id, index);
  const bonus = knowledge ? knowledge.strength * 0.04 : 0;
  const affinity = Math.min(1, score + bonus);

  let verdict: PairAffinity['verdict'];
  if (knowledge && knowledge.strength >= 4) verdict = 'classic_pairing';
  else if (affinity >= CLASSIC_AFFINITY) verdict = 'good_match';
  else if (affinity > CLASH_AFFINITY) verdict = 'experimental';
  else verdict = 'clash';

  const { reason, reasonEn } = buildAffinityReason(a, b, shared, knowledge, verdict, options.registry);

  return {
    aId,
    bId,
    sharedTags: shared,
    sharedTagLabels,
    affinity,
    verdict,
    reason,
    reasonEn,
    ...(knowledge ? { knowledgeStrength: knowledge.strength } : {}),
    ...(knowledge ? { knowledgeSource: knowledge.source } : {}),
  };
}

/** 生成相容性说明 */
function buildAffinityReason(
  a: Ingredient,
  b: Ingredient,
  shared: readonly string[],
  knowledge: {
    strength: number;
    source: PairingSource;
    noteZh?: string | undefined;
    noteEn?: string | undefined;
  } | null,
  verdict: PairAffinity['verdict'],
  registry?: TagRegistry,
): { reason: string; reasonEn: string } {
  if (knowledge?.noteZh || knowledge?.noteEn) {
    // 中文理由必须有；英文缺失时**不能拿中文顶上**，
    // 否则英文界面会冒出中文句子。退回通用英文表述。
    const zh = knowledge.noteZh ?? knowledge.noteEn ?? '';
    const en =
      knowledge.noteEn ??
      `${a.nameEn ?? a.name} and ${b.nameEn ?? b.name} are a documented pairing.`;
    return { reason: zh, reasonEn: en };
  }
  if (shared.length > 0) {
    const la = shared.map((t) => tagLabel(t, registry).zh).join('、');
    const le = shared.map((t) => tagLabel(t, registry).en).join(', ');
    return {
      reason: `${a.name}与${b.name}共享${la}，风味有天然交集。`,
      reasonEn: `${a.nameEn ?? a.name} and ${b.nameEn ?? b.name} share ${le}.`,
    };
  }
  if (verdict === 'clash') {
    return {
      reason: `${a.name}与${b.name}没有共同的香气标签，直接混用容易各自为政。`,
      reasonEn: `${a.nameEn ?? a.name} and ${b.nameEn ?? b.name} share no aroma tags.`,
    };
  }
  return {
    reason: `${a.name}与${b.name}的关联较间接，属于实验性组合。`,
    reasonEn: `${a.nameEn ?? a.name} and ${b.nameEn ?? b.name} is an experimental pairing.`,
  };
}

/**
 * 查询配对知识库。
 * 优先用原料显式挂了哪些原型；没有就用标签反推。
 */
export function lookupPairingKnowledge(
  aId: string,
  bId: string,
  ingredientIndex?: IngredientIndex,
): { strength: number; source: PairingSource; noteZh?: string; noteEn?: string; aArch: string; bArch: string } | null {
  const aArchetypes = resolveArchetypes(aId, ingredientIndex);
  const bArchetypes = resolveArchetypes(bId, ingredientIndex);
  if (aArchetypes.length === 0 || bArchetypes.length === 0) return null;

  const table = buildPairingIndex();
  let best: { strength: number; source: PairingSource; noteZh?: string; noteEn?: string; aArch: string; bArch: string } | null = null;

  for (const a of aArchetypes) {
    for (const b of bArchetypes) {
      if (a === b) continue;
      const entry = table.get(`${a}|${b}`);
      if (!entry) continue;
      if (!best || entry.strength > best.strength) {
        best = {
          strength: entry.strength,
          source: entry.source,
          aArch: a,
          bArch: b,
          ...(entry.noteZh !== undefined ? { noteZh: entry.noteZh } : {}),
          ...(entry.noteEn !== undefined ? { noteEn: entry.noteEn } : {}),
        };
      }
    }
  }
  return best;
}

/** 解析原料对应的风味原型 */
export function resolveArchetypes(
  ingredientId: string,
  index?: IngredientIndex,
): string[] {
  const explicit = INGREDIENT_ARCHETYPE_HINTS[ingredientId];
  if (explicit && explicit.length > 0) return [...explicit];
  if (!index) return [];

  const ing = index.get(ingredientId);
  if (!ing) return [];

  // 标签 → 原型 的推断表
  const inferred = new Set<string>();
  for (const tag of ing.aromaTags) {
    const archetype = TAG_TO_ARCHETYPE[tag];
    if (archetype) inferred.add(archetype);
  }
  return [...inferred];
}

/** 由香气标签反推风味原型 */
const TAG_TO_ARCHETYPE: Readonly<Record<string, string>> = {
  limonene: 'orange',
  citral: 'lemon',
  terpinene: 'lime',
  nootkatone: 'grapefruit',
  linalool: 'bergamot',
  eugenol: 'clove',
  cinnamaldehyde: 'cinnamon',
  anethole: 'anise',
  estragole: 'tarragon',
  gingerol: 'ginger',
  shogaol: 'ginger',
  cineole: 'cardamom',
  myristicin: 'nutmeg',
  menthol: 'mint',
  menthone: 'mint',
  thymol: 'thyme',
  camphor: 'rosemary',
  cis3hexenol: 'cucumber',
  geraniol: 'rose',
  nerol: 'orange_blossom',
  phenylethyl_alcohol: 'rose',
  jasmone: 'jasmine',
  methyl_jasmonate: 'jasmine',
  alpha_ionone: 'violet',
  beta_ionone: 'violet',
  isoamyl_acetate: 'banana',
  ethyl_butyrate: 'pineapple',
  gamma_decalactone: 'peach',
  furaneol: 'strawberry',
  benzaldehyde: 'cherry',
  raspberry_ketone: 'raspberry',
  guaiacol: 'smoke',
  '4_methylguaiacol': 'smoke',
  p_cresol: 'smoke',
  oak_lactone: 'toasted_oak',
  furfural: 'toast',
  vanillin: 'vanilla',
  ethyl_vanillin: 'vanilla',
  maltol: 'caramel',
  sotolon: 'maple',
  diacetyl: 'butter',
  acetoin: 'butter',
  butyric_acid: 'butter',
  coconut_lactone: 'coconut',
  geosmin: 'beetroot',
  tropical: 'pineapple',
  stone_fruit: 'peach',
  berry: 'raspberry',
  honey: 'honey',
  caramel: 'caramel',
  coffee: 'coffee',
  cocoa: 'chocolate',
  dairy: 'cream',
  vegetal: 'agave',
  saline: 'salt',
  umami: 'mushroom',
  bitter_herbal: 'wormwood',
  smoke: 'smoke',
  floral: 'rose',
  mineral: 'salt',
};

/**
 * 给定原料，推荐可以搭配的**具体原料** —— 这是给吧台用的最终输出。
 *
 * 综合三条路径打分：
 *   分子共享 + 原型配对强度 + 同类别加成
 */
export function suggestPairings(
  ingredientId: string,
  index: IngredientIndex,
  options: {
    limit?: number;
    weights?: ReadonlyMap<string, number>;
    registry?: TagRegistry;
    /** 只看这几个风味原型 */
    archetypeFilter?: readonly string[];
  } = {},
): PairingSuggestion[] {
  const limit = options.limit ?? 10;
  const weights = options.weights ?? computeTagWeights([...index.values()]);
  const archetypes = resolveArchetypes(ingredientId, index);
  const table = buildPairingIndex();

  const results: PairingSuggestion[] = [];
  const allowed = options.archetypeFilter ? new Set(options.archetypeFilter) : null;

  // 路径一：原型配对 —— 找出与起点原型经典搭配的其它原型
  for (const a of archetypes) {
    for (const entry of table.values()) {
      // 索引里每个方向都存了一份，只处理 a 作为起点的那一半
      if (entry.a !== a) continue;
      const other = entry.b;
      // 调用方限定只看某几个原型时，这里要挡掉其余的
      if (allowed && !allowed.has(other)) continue;
      const arch = ARCHETYPE_MAP.get(other);
      if (!arch) continue;
      const matched = matchIngredientsToArchetype(other, index);
      if (matched.length === 0) continue;

      // 一条原料可能挂多个原型，同一个 other 会被命中多次 —— 取强度最高的那次
      const existing = results.find((r) => r.archetypeId === other);
      if (existing) {
        if (entry.strength > existing.strength) {
          existing.strength = entry.strength;
          existing.source = entry.source;
          if (entry.noteZh !== undefined) existing.noteZh = entry.noteZh;
          if (entry.noteEn !== undefined) existing.noteEn = entry.noteEn;
        }
        continue;
      }

      results.push({
        archetypeId: other,
        zh: arch.zh,
        en: arch.en,
        cls: arch.cls,
        strength: entry.strength,
        source: entry.source,
        ...(entry.noteZh !== undefined ? { noteZh: entry.noteZh } : {}),
        ...(entry.noteEn !== undefined ? { noteEn: entry.noteEn } : {}),
        matchedIngredientIds: matched,
      });
    }
  }

  // 路径二：分子共享 —— 补充知识库没覆盖到的组合
  const similar = findSimilarIngredients(ingredientId, index, {
    limit: 50,
    weights,
    threshold: SIMILARITY_THRESHOLD,
    ...(options.registry ? { registry: options.registry } : {}),
  });
  const covered = new Set(results.map((r) => r.archetypeId));
  for (const s of similar) {
    const sArch = resolveArchetypes(s.ingredientId, index);
    const first = sArch[0];
    if (!first || covered.has(first)) continue;
    if (allowed && !allowed.has(first)) continue;
    const arch = ARCHETYPE_MAP.get(first);
    if (!arch) continue;
    covered.add(first);
    results.push({
      archetypeId: first,
      zh: arch.zh,
      en: arch.en,
      cls: arch.cls,
      strength: Math.max(1, Math.round(s.similarity * 12)),
      source: 'local',
      noteZh: `与起始原料共享${s.sharedTags
        .map((t) => tagLabel(t, options.registry).zh)
        .join('、')}`,
      noteEn: `Shares ${s.sharedTags.map((t) => tagLabel(t, options.registry).en).join(', ')}`,
      matchedIngredientIds: [s.ingredientId],
    });
  }

  results.sort((x, y) => y.strength - x.strength || y.matchedIngredientIds.length - x.matchedIngredientIds.length);
  return results.slice(0, limit);
}

/** 找出所有挂在某个原型下的原料 */
export function matchIngredientsToArchetype(
  archetypeId: string,
  index: IngredientIndex,
): string[] {
  const out: string[] = [];
  for (const [id] of index) {
    if (resolveArchetypes(id, index).includes(archetypeId)) out.push(id);
  }
  return out;
}

/** 构建完整图谱（用于可视化） */
export function buildGraph(
  index: IngredientIndex,
  options: {
    threshold?: number;
    weights?: ReadonlyMap<string, number>;
    registry?: TagRegistry;
  } = {},
): { nodes: FlavorNode[]; edges: FlavorEdge[] } {
  const threshold = options.threshold ?? SIMILARITY_THRESHOLD;
  const weights = options.weights ?? computeTagWeights([...index.values()]);

  const nodes: FlavorNode[] = [...index.values()].map((ing) => ({
    ingredientId: ing.id,
    name: ing.name,
    ...(ing.nameEn !== undefined ? { nameEn: ing.nameEn } : {}),
    category: ing.category,
    tags: ing.aromaTags,
    // 带上 registry：不传的话自定义标签只能退化成 id 显示
    tagLabels: tagLabels(ing.aromaTags, options.registry),
  }));

  const edges: FlavorEdge[] = [];
  const ids = [...index.keys()];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const aId = ids[i];
      const bId = ids[j];
      if (aId === undefined || bId === undefined) continue;
      const a = index.get(aId);
      const b = index.get(bId);
      if (!a || !b) continue;
      const { score, shared } = weightedSimilarity(a.aromaTags, b.aromaTags, weights);
      if (score >= threshold) {
        edges.push({ aId, bId, sharedTags: shared, weight: score });
      }
    }
  }

  return { nodes, edges };
}

/**
 * 给「当前配方」推荐下一个该加的原料。
 *
 * 逻辑：把配方里已有的原料视为一个集合，
 * 找出与这个集合整体最搭、且尚未使用的原料。
 */
export function suggestNextIngredient(
  currentIds: readonly string[],
  index: IngredientIndex,
  options: { limit?: number; weights?: ReadonlyMap<string, number>; registry?: TagRegistry } = {},
): SimilarIngredient[] {
  const limit = options.limit ?? 5;
  if (currentIds.length === 0) return [];
  const weights = options.weights ?? computeTagWeights([...index.values()]);

  const current = new Set(currentIds);
  const mergedTags = new Set<string>();
  for (const id of currentIds) {
    const ing = index.get(id);
    if (!ing) continue;
    for (const t of ing.aromaTags) mergedTags.add(t);
  }
  if (mergedTags.size === 0) return [];

  const mergedList = [...mergedTags];
  const results: SimilarIngredient[] = [];

  for (const [id, ing] of index) {
    if (current.has(id)) continue;
    const { score, shared } = weightedSimilarity(mergedList, ing.aromaTags, weights);
    if (score < SIMILARITY_THRESHOLD) continue;
    results.push({
      ingredientId: id,
      name: ing.name,
      ...(ing.nameEn !== undefined ? { nameEn: ing.nameEn } : {}),
      category: ing.category,
      sharedTags: shared,
      sharedTagLabels: tagLabels(shared, options.registry),
      similarity: score,
    });
  }

  results.sort((a, b) => b.similarity - a.similarity || a.name.localeCompare(b.name));
  return results.slice(0, limit);
}

/** 用自定义标签合并出注册表（UI 层方便调用） */
export { mergeTagRegistry };