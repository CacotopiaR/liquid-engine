/**
 * 新增：风味原型知识库、图谱新 API 与自定义标签的覆盖测试。
 *
 * 覆盖重构后新增的：
 *   - suggestPairings / resolveArchetypes / lookupPairingKnowledge / matchIngredientsToArchetype
 *   - pairAffinity 的 verdict 与知识库字段
 *   - aromaTags 的双语标签、家族分组、自定义标签生成与校验
 */

import { buildIndex } from '../src/physics/calculate';
import { SEED_INGREDIENTS } from '../src/data/seed';
import {
  AROMA_FAMILY_ORDER,
  BUILTIN_AROMA_TAGS,
  BUILTIN_TAG_MAP,
  createCustomTag,
  findTag,
  mergeTagRegistry,
  tagLabel,
  tagLabels,
  tagsByFamily,
  validateCustomTag,
  type CustomTagInput,
} from '../src/data/aromaTags';
import {
  ARCHETYPE_IDS,
  ARCHETYPE_MAP,
  FLAVOR_ARCHETYPES,
  INGREDIENT_ARCHETYPE_HINTS,
  PAIRINGS,
  buildPairingIndex,
} from '../src/data/pairings';
import {
  lookupPairingKnowledge,
  matchIngredientsToArchetype,
  pairAffinity,
  resolveArchetypes,
  suggestPairings,
} from '../src/flavor/graph';
import type { AromaFamily, AromaTagDefinition } from '@liquid/types';

const index = buildIndex(SEED_INGREDIENTS);

const HOUSE_LIMONENE: AromaTagDefinition = {
  id: 'limonene',
  en: 'Limonene (house)',
  zh: '柠檬烯（自定）',
  family: 'citrus',
  isCustom: true,
};

describe('内置标签库', () => {
  it('每个内置标签都有 id / 中英名 / 家族', () => {
    expect(BUILTIN_AROMA_TAGS.length).toBeGreaterThan(50);
    for (const t of BUILTIN_AROMA_TAGS) {
      expect(t.id.length).toBeGreaterThan(0);
      expect(t.zh.length).toBeGreaterThan(0);
      expect(t.en.length).toBeGreaterThan(0);
      expect(t.family.length).toBeGreaterThan(0);
    }
  });

  it('BUILTIN_TAG_MAP 与数组一一对应', () => {
    expect(BUILTIN_TAG_MAP.size).toBe(BUILTIN_AROMA_TAGS.length);
    for (const t of BUILTIN_AROMA_TAGS) {
      expect(BUILTIN_TAG_MAP.get(t.id)).toBe(t);
    }
  });

  it('种子数据用到的每个标签 id 都在内置字典里', () => {
    for (const ing of SEED_INGREDIENTS) {
      for (const tag of ing.aromaTags) {
        expect(BUILTIN_TAG_MAP.has(tag)).toBe(true);
      }
    }
  });

  it('tagLabel 返回中英双语', () => {
    expect(tagLabel('limonene')).toEqual({ zh: '柠檬烯', en: 'Limonene' });
  });

  it('tagLabel 查不到时兜底成 id 本身', () => {
    expect(tagLabel('这个标签不存在')).toEqual({ zh: '这个标签不存在', en: '这个标签不存在' });
  });

  it('tagLabels 批量取标签', () => {
    const labels = tagLabels(['limonene', 'guaiacol']);
    expect(labels.map((l) => l.zh)).toEqual(['柠檬烯', '愈创木酚']);
  });
});

describe('mergeTagRegistry —— 自定义标签', () => {
  it('合并后既能查到自定义，也能查到内置', () => {
    const custom: AromaTagDefinition = {
      id: 'house_umami',
      en: 'House Umami',
      zh: '自制鲜味',
      family: 'savory',
      isCustom: true,
    };
    const registry = mergeTagRegistry([custom]);
    expect(registry.get('house_umami')).toBe(custom);
    expect(registry.get('limonene')?.zh).toBe('柠檬烯');
  });

  it('自定义标签可以覆盖同名内置标签', () => {
    const registry = mergeTagRegistry([HOUSE_LIMONENE]);
    expect(tagLabel('limonene', registry)).toEqual({ zh: '柠檬烯（自定）', en: 'Limonene (house)' });
  });

  it('空自定义列表等于内置表', () => {
    expect(mergeTagRegistry([]).size).toBe(BUILTIN_TAG_MAP.size);
  });
});

describe('findTag / tagsByFamily', () => {
  it('findTag 命中内置，未命中返回 undefined', () => {
    expect(findTag('guaiacol')?.zh).toBe('愈创木酚');
    expect(findTag('这个标签不存在')).toBeUndefined();
  });

  it('findTag 优先用传入的 registry（自定义覆盖内置）', () => {
    const registry = mergeTagRegistry([HOUSE_LIMONENE]);
    expect(findTag('limonene', registry)).toBe(HOUSE_LIMONENE);
    expect(findTag('limonene')?.zh).toBe('柠檬烯');
  });

  it('AROMA_FAMILY_ORDER 覆盖全部 10 个家族且不重复', () => {
    expect(AROMA_FAMILY_ORDER).toHaveLength(10);
    expect(new Set(AROMA_FAMILY_ORDER).size).toBe(10);
  });

  it('tagsByFamily 把内置标签按家族分桶，总数不变', () => {
    const grouped = tagsByFamily();
    let total = 0;
    for (const family of AROMA_FAMILY_ORDER) {
      expect(grouped.has(family)).toBe(true);
      total += grouped.get(family)?.length ?? 0;
    }
    expect(total).toBe(BUILTIN_AROMA_TAGS.length);
  });

  it('每个家族桶内按中文名排序', () => {
    for (const tags of tagsByFamily().values()) {
      for (let i = 1; i < tags.length; i += 1) {
        expect(tags[i - 1]!.zh.localeCompare(tags[i]!.zh, 'zh-Hans-CN')).toBeLessThanOrEqual(0);
      }
    }
  });

  it('传入 registry 时自定义标签也进桶', () => {
    const custom: AromaTagDefinition = {
      id: 'house_umami',
      en: 'House Umami',
      zh: '自制鲜味',
      family: 'savory',
      isCustom: true,
    };
    const grouped = tagsByFamily(mergeTagRegistry([custom]));
    expect(grouped.get('savory')?.some((t) => t.id === 'house_umami')).toBe(true);
  });
});

describe('createCustomTag / validateCustomTag', () => {
  const validInput: CustomTagInput = {
    zh: '烤芝麻',
    en: 'Toasted Sesame',
    family: 'savory',
    noteZh: '芝麻烘烤后的坚果香',
    noteEn: 'Nutty roasted sesame',
  };

  it('createCustomTag 从英文名派生 id 并标记 isCustom', () => {
    const tag = createCustomTag(validInput);
    expect(tag.id).toBe('toasted_sesame');
    expect(tag.zh).toBe('烤芝麻');
    expect(tag.en).toBe('Toasted Sesame');
    expect(tag.family).toBe('savory');
    expect(tag.isCustom).toBe(true);
    expect(tag.noteZh).toBe('芝麻烘烤后的坚果香');
  });

  it('id 里的非字母数字压成下划线，首尾不留', () => {
    const tag = createCustomTag({ zh: '焦糖脆片', en: "Caramel  Crunch's!", family: 'sweet' });
    expect(tag.id).toBe('caramel_crunch_s');
  });

  it('空白注释不写入字段', () => {
    const tag = createCustomTag({ zh: '空注释', en: 'Blank Note', family: 'sweet', noteZh: '   ' });
    expect(tag.noteZh).toBeUndefined();
    expect(tag.noteEn).toBeUndefined();
  });

  it('合法输入没有错误', () => {
    expect(validateCustomTag(validInput)).toEqual([]);
  });

  it('中英文名缺失都会报错', () => {
    const errors = validateCustomTag({ zh: '  ', en: '', family: 'savory' });
    expect(errors).toContain('请填写中文名');
    expect(errors).toContain('请填写英文名');
  });

  it('名字超长会报错', () => {
    const errors = validateCustomTag({ zh: '柠'.repeat(41), en: 'L'.repeat(61), family: 'citrus' });
    expect(errors).toContain('中文名不超过 40 字');
    expect(errors).toContain('英文名不超过 60 字');
  });

  it('与内置标签重名会被拦下', () => {
    const errors = validateCustomTag({ zh: '柠檬烯', en: 'Limonene', family: 'citrus' });
    expect(errors.some((e) => e.includes('内置标签库已有'))).toBe(true);
  });

  it('与已有自定义标签重名会被拦下', () => {
    const errors = validateCustomTag(validInput, [createCustomTag(validInput)]);
    expect(errors.some((e) => e.includes('已存在同名标签'))).toBe(true);
  });

  it('未知家族会被拦下（边界：绕过类型）', () => {
    const bogus = 'not_a_family' as AromaFamily;
    const errors = validateCustomTag({ zh: '怪家族', en: 'Bogus Family', family: bogus });
    expect(errors).toContain('请选择风味家族');
  });
});

describe('风味原型表与配对表', () => {
  it('原型数量可观且 id 唯一', () => {
    expect(FLAVOR_ARCHETYPES.length).toBeGreaterThan(50);
    expect(ARCHETYPE_MAP.size).toBe(FLAVOR_ARCHETYPES.length);
    expect(ARCHETYPE_IDS.size).toBe(FLAVOR_ARCHETYPES.length);
  });

  it('每条配对的 a 端都在原型表里，且端点不同、强度合法', () => {
    for (const e of PAIRINGS) {
      expect(ARCHETYPE_IDS.has(e.a)).toBe(true);
      expect(e.a).not.toBe(e.b);
      expect(e.strength).toBeGreaterThanOrEqual(1);
      expect(e.strength).toBeLessThanOrEqual(5);
    }
  });

  it('配对表两端引用的原型都真实存在（不允许悬空引用）', () => {
    // 曾经 peach×bourbon / apple×calvados 引用了未定义原型，是死数据。
    // 现已补上 bourbon / calvados 原型，这里改为强约束：不允许任何悬空引用。
    const danglingA = PAIRINGS.filter((e) => !ARCHETYPE_IDS.has(e.a)).map((e) => e.a);
    const danglingB = PAIRINGS.filter((e) => !ARCHETYPE_IDS.has(e.b)).map((e) => e.b);
    expect({ a: danglingA, b: danglingB }).toEqual({ a: [], b: [] });
  });

  it('buildPairingIndex 双向可查，且指向同一条记录', () => {
    const table = buildPairingIndex();
    const entry = table.get('lime|mint');
    expect(entry).toBeDefined();
    expect(entry?.strength).toBe(5);
    expect(table.get('mint|lime')).toBe(entry);
  });

  it('INGREDIENT_ARCHETYPE_HINTS 里引用的原型都真实存在', () => {
    for (const ids of Object.values(INGREDIENT_ARCHETYPE_HINTS)) {
      for (const id of ids) {
        expect(ARCHETYPE_IDS.has(id)).toBe(true);
      }
    }
  });

  it('INGREDIENT_ARCHETYPE_HINTS 的 key 都是种子原料 id', () => {
    for (const key of Object.keys(INGREDIENT_ARCHETYPE_HINTS)) {
      expect(index.has(key)).toBe(true);
    }
  });
});

describe('resolveArchetypes', () => {
  it('显式提示优先', () => {
    expect(resolveArchetypes('acid-lime-juice', index)).toEqual(['lime']);
    expect(resolveArchetypes('spirit-islay-scotch', index)).toEqual(['whisky', 'smoke']);
  });

  it('没有显式提示时用标签反推', () => {
    // 10% 乳酸液没有 hint，但带 dairy 标签 → cream
    expect(resolveArchetypes('acid-lactic-10', index)).toEqual(['cream']);
  });

  it('不传 index 时只能靠显式提示', () => {
    expect(resolveArchetypes('acid-lactic-10')).toEqual([]);
    expect(resolveArchetypes('acid-lime-juice')).toEqual(['lime']);
  });

  it('不存在的原料 → 空数组', () => {
    expect(resolveArchetypes('not-exist', index)).toEqual([]);
  });
});

describe('matchIngredientsToArchetype', () => {
  it('青柠原型下能挂到鲜榨青柠汁', () => {
    expect(matchIngredientsToArchetype('lime', index)).toContain('acid-lime-juice');
  });

  it('没有原料挂在原型下时返回空数组', () => {
    expect(matchIngredientsToArchetype('这个原型不存在', index)).toEqual([]);
  });
});

describe('lookupPairingKnowledge', () => {
  it('青柠 × 香茅：命中 flavor_matrix，强度 4', () => {
    const k = lookupPairingKnowledge('acid-lime-juice', 'syrup-lemongrass', index);
    expect(k).not.toBeNull();
    expect(k?.strength).toBe(4);
    expect(k?.source).toBe('flavor_matrix');
    expect(k?.aArch).toBe('lime');
    expect(k?.bArch).toBe('lemongrass');
    expect(k?.noteZh?.length).toBeGreaterThan(0);
  });

  it('伏特加 × 青柠：知识库里没有这对', () => {
    expect(lookupPairingKnowledge('spirit-vodka', 'acid-lime-juice', index)).toBeNull();
  });

  it('不传 index 且原料没有显式提示 → null', () => {
    // 10% 乳酸液没有 hint，不给 index 就推不出任何原型
    expect(lookupPairingKnowledge('acid-lactic-10', 'acid-lime-juice')).toBeNull();
  });

  it('不存在的原料 → null', () => {
    expect(lookupPairingKnowledge('not-exist', 'acid-lime-juice', index)).toBeNull();
  });
});

describe('pairAffinity —— 知识库加成与新字段', () => {
  it('青柠 × 香茅命中经典配对，带 verdict / 理由 / 知识强度', () => {
    const r = pairAffinity('acid-lime-juice', 'syrup-lemongrass', index);
    expect(r.verdict).toBe('classic_pairing');
    expect(r.knowledgeStrength).toBe(4);
    expect(r.knowledgeSource).toBe('flavor_matrix');
    expect(r.reason.length).toBeGreaterThan(0);
    expect(r.reasonEn.length).toBeGreaterThan(0);
    expect(r.sharedTagLabels?.length).toBe(r.sharedTags.length);
  });

  it('伏特加 × 青柠：verdict 为 clash', () => {
    const r = pairAffinity('spirit-vodka', 'acid-lime-juice', index);
    expect(r.verdict).toBe('clash');
    expect(r.knowledgeStrength).toBeUndefined();
    expect(r.reasonEn.length).toBeGreaterThan(0);
  });

  it('传入自定义 registry 后共享标签用自定义显示名', () => {
    const registry = mergeTagRegistry([HOUSE_LIMONENE]);
    const r = pairAffinity('acid-lime-juice', 'syrup-lemongrass', index, { registry });
    const labels = r.sharedTagLabels?.map((l) => l.zh) ?? [];
    expect(labels).toContain('柠檬烯（自定）');
  });

  it('不存在的原料：返回 clash 兜底而不是抛错', () => {
    const r = pairAffinity('not-exist', 'acid-lime-juice', index);
    expect(r.affinity).toBe(0);
    expect(r.verdict).toBe('clash');
    expect(r.sharedTags).toEqual([]);
  });
});

describe('suggestPairings', () => {
  it('青柠汁能推荐出知识库里的经典搭档', () => {
    const s = suggestPairings('acid-lime-juice', index, { limit: 10 });
    const ids = s.map((x) => x.archetypeId);
    expect(s.length).toBeGreaterThan(0);
    expect(ids).toContain('mint'); // lime × mint，强度 5
    expect(ids).toContain('rum'); // Daiquiri 原型
  });

  it('结果按强度降序，强度至少为 1，limit 生效', () => {
    const all = suggestPairings('acid-lime-juice', index, { limit: 20 });
    for (let i = 1; i < all.length; i += 1) {
      expect(all[i - 1]!.strength).toBeGreaterThanOrEqual(all[i]!.strength);
    }
    for (const x of all) {
      expect(x.strength).toBeGreaterThanOrEqual(1);
    }
    expect(suggestPairings('acid-lime-juice', index, { limit: 3 })).toHaveLength(3);
  });

  it('每个建议都带双语名、来源与匹配到的原料 id', () => {
    const s = suggestPairings('acid-lime-juice', index, { limit: 5 });
    for (const x of s) {
      expect(x.zh.length).toBeGreaterThan(0);
      expect(x.en.length).toBeGreaterThan(0);
      expect(x.source.length).toBeGreaterThan(0);
      expect(x.matchedIngredientIds.length).toBeGreaterThan(0);
    }
  });

  it('泥煤威士忌能推荐到烟熏 / 甜香一侧的搭档', () => {
    const s = suggestPairings('spirit-islay-scotch', index, { limit: 20 });
    const ids = s.map((x) => x.archetypeId);
    expect(s.length).toBeGreaterThan(0);
    // smoke × honey（Penicillin 结构）与 whisky × caramel 都在知识库里
    expect(ids.some((id) => id === 'honey' || id === 'caramel' || id === 'orange')).toBe(true);
  });

  it('没有风味原型可推的原料 → 空数组', () => {
    expect(suggestPairings('not-exist', index)).toEqual([]);
  });
});