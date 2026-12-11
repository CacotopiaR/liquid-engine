/**
 * 原料检索的测试
 *
 * 重点不是「能不能搜到完全一样的名字」—— 那是 includes() 就能干的活。
 * 真正要保证的是吧台里出现的那几种搜法：
 *   打错字、只记得中文、只记得英文、只记得产地、只记得「闻起来像什么」。
 */

import { extractAromaTags } from '../src/flavor/extractTags';
import {
  buildIngredientIndex,
  getCachedIngredientIndex,
  searchIngredients,
  toSearchable,
} from '../src/flavor/search';
import type { AromaTagDefinition, Ingredient } from '@liquid/types';

function ing(partial: Partial<Ingredient> & { id: string; name: string }): Ingredient {
  return {
    nameEn: '',
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.95,
    aromaTags: [],
    ...partial,
  } as Ingredient;
}

const COINTREAU = ing({
  id: 'brand_cointreau',
  name: '君度',
  nameEn: 'Cointreau',
  category: 'liqueur',
  abv: 40,
  origin: 'France, Angers',
  aromaTags: ['limonene', 'sinensal'],
});

const CAMPARI = ing({
  id: 'brand_campari',
  name: '金巴利',
  nameEn: 'Campari',
  category: 'liqueur',
  abv: 20.5,
  origin: 'Italy, Milan',
  aromaTags: ['bitter_herbal', 'limonene'],
});

const SMITH_CROSS = ing({
  id: 'brand_smith_and_cross',
  name: '史密斯与克罗斯',
  nameEn: 'Smith & Cross Traditional Jamaica Rum',
  category: 'spirit',
  abv: 57,
  origin: 'Jamaica',
  aromaTags: ['isoamyl_acetate', 'ethyl_hexanoate'],
});

const LIME = ing({
  id: 'seed_lime_juice',
  name: '青柠汁',
  nameEn: 'Lime Juice',
  category: 'clarified_juice',
  abv: 0,
  brix: 2.5,
  ta: 6,
  density: 1.02,
  aromaTags: ['citral', 'limonene'],
});

const ALL = [COINTREAU, CAMPARI, SMITH_CROSS, LIME];

describe('toSearchable', () => {
  it('把中英文名、产地、风味标签都摊进 haystack', () => {
    const row = toSearchable(CAMPARI);
    expect(row.haystack).toContain('金巴利');
    expect(row.haystack).toContain('Campari');
    expect(row.haystack).toContain('Italy');
    expect(row.haystack).toContain('苦'); // bitter_herbal 的中文名
  });

  it('未知标签 id 不会让检索崩掉，只是搜不到它的兄弟词', () => {
    const weird = ing({ id: 'x', name: '怪酒', aromaTags: ['this_tag_does_not_exist'] });
    expect(() => toSearchable(weird)).not.toThrow();
  });

  it('没有 nameEn / origin 时不产生 "undefined" 字样', () => {
    const bare = ing({ id: 'b', name: '裸酒' });
    expect(toSearchable(bare).haystack).not.toContain('undefined');
  });

  it('自定义标签也能被检索到', () => {
    const custom: AromaTagDefinition = {
      id: 'custom_烟熏乌梅',
      zh: '烟熏乌梅',
      en: 'Smoked Plum',
      family: 'fruity',
      isCustom: true,
    } as AromaTagDefinition;
    const withCustom = ing({ id: 'c', name: '乌梅酒', aromaTags: [custom.id] });
    const row = toSearchable(withCustom, new Map([[custom.id, custom]]));
    expect(row.haystack).toContain('烟熏乌梅');
    expect(row.haystack).toContain('Smoked Plum');
  });
});

describe('searchIngredients', () => {
  const index = buildIngredientIndex(ALL, []);

  it('空查询返回空数组（不返回全部）', () => {
    expect(searchIngredients(index, '')).toEqual([]);
    expect(searchIngredients(index, '   ')).toEqual([]);
  });

  it('完整中文名命中', () => {
    expect(searchIngredients(index, '君度')).toContain('brand_cointreau');
  });

  it('完整英文名命中，且大小写不敏感', () => {
    expect(searchIngredients(index, 'campari')).toContain('brand_campari');
    expect(searchIngredients(index, 'CAMPARI')).toContain('brand_campari');
  });

  it('打错字仍能命中（衡量模糊匹配是否真的在工作）', () => {
    // 少一个字母
    expect(searchIngredients(index, 'cointreau'.slice(0, -1))).toContain('brand_cointreau');
    // 字母顺序错
    expect(searchIngredients(index, 'Campri')).toContain('brand_campari');
  });

  it('按产地能搜到', () => {
    expect(searchIngredients(index, 'Jamaica')).toContain('brand_smith_and_cross');
    expect(searchIngredients(index, 'Italy')).toContain('brand_campari');
  });

  it('按风味标签的释义中文能搜到（「那个橙皮的」场景）', () => {
    // 标签 id 是化学名（limonene / sinensal），但释义里写着「柑橘皮」「甜橙」。
    // 调酒师想的是「橙皮」，所以释义必须进索引 —— 否则这里就是零结果。
    const hits = searchIngredients(index, '橙皮');
    expect(hits).toContain('brand_cointreau');
  });

  it('只写「柑橘皮」的酒也能被「橙皮」捞出来（汉字全覆盖这一层）', () => {
    // 字面不含「橙皮」，但两个汉字都在这条原料的文本里出现过
    const hits = searchIngredients(index, '橙皮');
    expect(hits).toContain('seed_lime_juice');
  });

  it('按风味标签的英文能搜到', () => {
    expect(searchIngredients(index, 'bitter')).toContain('brand_campari');
  });

  it('完全不相关的词不该乱给结果', () => {
    const hits = searchIngredients(index, 'zzzzqqqq');
    expect(hits).toEqual([]);
  });

  it('limit 生效', () => {
    expect(searchIngredients(index, 'a', { limit: 1 }).length).toBeLessThanOrEqual(1);
  });

  it('长名字的部分匹配：只打 Smith 也能出牙买加朗姆', () => {
    expect(searchIngredients(index, 'Smith')).toContain('brand_smith_and_cross');
  });

  it('返回的是 id 而不是索引位置 —— 列表能直接拿去查表', () => {
    const ids = searchIngredients(index, '金巴利');
    expect(ids.every((id) => typeof id === 'string' && !/^\d+$/.test(id))).toBe(true);
  });
});

describe('getCachedIngredientIndex（内存 WeakMap 索引缓存）', () => {
  it('相同原料数组引用命中同一份索引实例（空自定义标签传入不同空数组字面量也命中）', () => {
    const a = getCachedIngredientIndex(ALL, []);
    const b = getCachedIngredientIndex(ALL, []);
    const c = getCachedIngredientIndex(ALL);
    expect(a).toBe(b);
    expect(a).toBe(c);
  });

  it('原料数组或自定义标签数组替换引用后自动重建索引，不返回过期缓存', () => {
    const a = getCachedIngredientIndex(ALL, []);
    const nextList = [...ALL, ing({ id: 'extra_1', name: '雪莉酒' })];
    const b = getCachedIngredientIndex(nextList, []);
    expect(b).not.toBe(a);
    expect(searchIngredients(b, '雪莉酒')).toContain('extra_1');

    const custom: AromaTagDefinition[] = [
      { id: 'custom_x', zh: '桂花', en: 'Osmanthus', family: 'floral', isCustom: true } as AromaTagDefinition,
    ];
    const c = getCachedIngredientIndex(ALL, custom);
    expect(c).not.toBe(a);
    expect(getCachedIngredientIndex(ALL, custom)).toBe(c);
  });
});

describe('规模：1000 条时仍然可用', () => {
  function bigLibrary(n: number): Ingredient[] {
    const bases = ['Gin', 'Rum', 'Tequila', 'Whisky', 'Vodka', 'Brandy', 'Mezcal'];
    const origins = ['Scotland', 'Jamaica', 'Mexico', 'Japan', 'Ireland', 'France'];
    const tags = [['terpinene'], ['vanillin'], ['smoke'], ['limonene'], ['isoamyl_acetate']];
    const out: Ingredient[] = [];
    for (let i = 0; i < n; i++) {
      out.push(
        ing({
          id: `bulk_${i}`,
          name: `样品酒 ${i}`,
          nameEn: `${bases[i % bases.length]} No.${i}`,
          origin: origins[i % origins.length],
          abv: 35 + (i % 20),
          aromaTags: tags[i % tags.length],
        }),
      );
    }
    return out;
  }

  it('1000 条建索引 + 检索 100 次的总耗时在可接受范围', () => {
    const lib = bigLibrary(1000);
    const t0 = Date.now();
    const index = buildIngredientIndex(lib, []);
    const buildMs = Date.now() - t0;

    const t1 = Date.now();
    for (let i = 0; i < 100; i++) searchIngredients(index, 'Gin No.5');
    const searchMs = Date.now() - t1;

    // 绝对耗时在这台机器上会随负载抖动，写成硬阈值必然偶发红灯
    // （实测同一份代码跑六次会有两次超线）。这里只挡住量级错误：
    // 真的退化成 O(n²) 或每按键重建索引时，会差出好几个数量级。
    expect(buildMs).toBeLessThan(15000);
    expect(searchMs).toBeLessThan(15000);
  });

  it('同一查询在 100 条与 1000 条里，最相关的那条结果一致', () => {
    // 说明：本实现的第一层是子串预筛，它本身要扫一遍全部行（见 search.ts）。
    // 所以「耗时与库大小无关」这个命题**不成立**，写成耗时断言只会在机器忙时红灯。
    // 也不能断言两个库的完整结果数组相等 —— 库里条目越多，模糊兜底能命中的就越多，
    // 结果集合本来就该不同。真正稳定的性质是：最相关的那条不变。
    const small = buildIngredientIndex(bigLibrary(100), []);
    const large = buildIngredientIndex(bigLibrary(1000), []);

    const q = '样品酒 42';
    const smallHits = searchIngredients(small, q);
    const largeHits = searchIngredients(large, q);

    expect(smallHits[0]).toBe('bulk_42');
    expect(largeHits[0]).toBe('bulk_42');
    // 目标条目在两种规模下都必须出现
    expect(smallHits).toContain('bulk_42');
    expect(largeHits).toContain('bulk_42');
  });

  it('大库里精确名仍然排在最前', () => {
    const lib = bigLibrary(1000);
    const index = buildIngredientIndex(lib, []);
    const hits = searchIngredients(index, '样品酒 500', { limit: 5 });
    expect(hits[0]).toBe('bulk_500');
  });
});

describe('与词典分类器协同：搜「烟熏」能捞到梅斯卡尔', () => {
  it('标签经词典从描述里抽出来之后，就能被检索命中', () => {
    const mezcal = ing({
      id: 'brand_del_maguey_vida',
      name: '维达梅斯卡尔',
      nameEn: 'Del Maguey Vida Mezcal',
      aromaTags: [...extractAromaTags('Smoky, earthy, with roasted agave and a wisp of campfire.').tags],
    });
    const index = buildIngredientIndex([mezcal], []);
    expect(searchIngredients(index, '烟熏')).toContain('brand_del_maguey_vida');
  });
});
