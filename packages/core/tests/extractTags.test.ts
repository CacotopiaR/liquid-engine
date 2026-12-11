/**
 * 风味标签提取器测试
 *
 * 关注三件事：
 *   1. 词典对内置标签的覆盖率 —— 漏一个标签，就等于那类风味永远提取不出来；
 *   2. 中英双语的真实描述能否落到正确的分子 id 上；
 *   3. 边界行为：最长优先、口音折叠、空文本、未覆盖词的报告。
 */

import { BUILTIN_AROMA_TAGS } from '../src/data/aromaTags';
import { TAG_LEXICON, UNMAPPED_FLAVOR_WORDS } from '../src/data/flavorLexicon';
import {
  extractAromaTags,
  foldAccents,
  lexiconStats,
  describeLexiconForPrompt,
} from '../src/flavor/extractTags';

describe('词典覆盖率', () => {
  it('每个内置标签都有词典条目', () => {
    const missing = BUILTIN_AROMA_TAGS.filter((t) => !TAG_LEXICON[t.id]).map((t) => t.id);
    expect(missing).toEqual([]);
  });

  it('每个词典条目的键都是真实存在的标签 id', () => {
    const known = new Set(BUILTIN_AROMA_TAGS.map((t) => t.id));
    const stray = Object.keys(TAG_LEXICON).filter((id) => !known.has(id));
    expect(stray).toEqual([]);
  });

  it('每个标签至少有一个中文词和一个英文词', () => {
    const bad: string[] = [];
    for (const tag of BUILTIN_AROMA_TAGS) {
      const entry = TAG_LEXICON[tag.id];
      if (!entry) continue;
      if (!entry.en || entry.en.length === 0) bad.push(`${tag.id}: 缺英文词`);
      if (!entry.zh || entry.zh.length === 0) bad.push(`${tag.id}: 缺中文词`);
    }
    expect(bad).toEqual([]);
  });

  it('词典规模达到可用量级', () => {
    const stats = lexiconStats();
    expect(stats.tags).toBe(BUILTIN_AROMA_TAGS.length);
    expect(stats.enTerms).toBeGreaterThan(250);
    expect(stats.zhTerms).toBeGreaterThan(250);
  });

  it('同一个词可以有意地指向多个标签', () => {
    // "smoky" 既指向愈创木酚（具体分子）也指向烟熏（综合描述），
    // 这不是错误，是真实情况。匹配器必须让两者都命中。
    const r = extractAromaTags('smoky');
    expect(r.tags).toContain('guaiacol');
    expect(r.tags).toContain('smoke');
  });

  it('单个标签内部没有重复的同义词', () => {
    const dups: string[] = [];
    for (const id of Object.keys(TAG_LEXICON)) {
      const entry = TAG_LEXICON[id];
      if (!entry) continue;
      for (const list of [entry.en ?? [], entry.zh ?? []]) {
        const seen = new Set<string>();
        for (const term of list) {
          if (seen.has(term)) dups.push(`${id}: "${term}"`);
          seen.add(term);
        }
      }
    }
    expect(dups).toEqual([]);
  });
});

describe('口音折叠', () => {
  it('折叠常见西欧重音字符', () => {
    expect(foldAccents('Crème de Cassis')).toBe('creme de cassis');
    expect(foldAccents('Curaçao')).toBe('curacao');
    expect(foldAccents('Kahlúa')).toBe('kahlua');
  });

  it('保留中文字符', () => {
    expect(foldAccents('苦橙皮')).toBe('苦橙皮');
  });

  it('处理连字 æ / œ / ß', () => {
    expect(foldAccents('æther')).toBe('aether');
    expect(foldAccents('œuf')).toBe('oeuf');
    expect(foldAccents('Straße')).toBe('strasse');
  });
});

describe('英文描述提取', () => {
  it('苦橙皮 / 刺槐花 / 香草 —— 用户给的例子', () => {
    const r = extractAromaTags(
      'Bitter orange peel up front, acacia blossom and vanilla mid-palate',
    );
    expect(r.lang).toBe('en');
    expect(r.tags).toContain('limonene'); // orange peel
    expect(r.tags).toContain('nerol'); // acacia blossom
    expect(r.tags).toContain('vanillin'); // vanilla
    expect(r.tags).toContain('bitter_herbal'); // bitter orange
  });

  it('君度风格描述', () => {
    const r = extractAromaTags(
      'Clean orange peel, candied citrus and a hint of orange blossom',
    );
    expect(r.tags).toContain('limonene');
    expect(r.tags).toContain('sinensal'); // candied citrus / sweet orange
    expect(r.tags).toContain('nerol');
  });

  it('查特酒风格描述（草本 + 苦）', () => {
    const r = extractAromaTags(
      'Intensely herbal with gentian, angelica, hyssop and piney camphor',
    );
    expect(r.tags).toContain('bitter_herbal');
    expect(r.tags).toContain('camphor');
  });

  it('咖啡利口酒描述', () => {
    const r = extractAromaTags('Rich roasted coffee, cocoa and vanilla cream');
    expect(r.tags).toContain('coffee');
    expect(r.tags).toContain('cocoa');
    expect(r.tags).toContain('vanillin');
    expect(r.tags).toContain('dairy');
  });

  it('泥煤威士忌描述', () => {
    const r = extractAromaTags('Peaty, medicinal smoke with leather and iodine');
    expect(r.tags).toContain('p_cresol');
    expect(r.tags).toContain('smoke');
  });

  it('识别菠萝等热带酯香', () => {
    const r = extractAromaTags('Pineapple, banana and coconut over rum');
    expect(r.tags).toContain('ethyl_butyrate');
    expect(r.tags).toContain('isoamyl_acetate');
    expect(r.tags).toContain('coconut_lactone');
  });

  it('忽略大小写', () => {
    const a = extractAromaTags('VANILLA and ORANGE PEEL');
    const b = extractAromaTags('vanilla and orange peel');
    expect(a.tags).toEqual(b.tags);
  });
});

describe('中文描述提取', () => {
  it('苦橙皮 / 刺槐花 / 香草 —— 用户给的例子原文', () => {
    const r = extractAromaTags('带有浓郁的苦橙皮香气，中段伴随刺槐花与香草的甜美');
    expect(r.lang).toBe('zh');
    expect(r.tags).toContain('limonene');
    expect(r.tags).toContain('nerol');
    expect(r.tags).toContain('vanillin');
  });

  it('中式苦精描述', () => {
    const r = extractAromaTags('龙胆草与大黄的苦味，带陈皮和丁香');
    expect(r.tags).toContain('bitter_herbal');
    expect(r.tags).toContain('limonene');
    expect(r.tags).toContain('eugenol');
  });

  it('中英混排', () => {
    const r = extractAromaTags('Orange peel 与香草，尾韵有 smoky 气息');
    expect(r.lang).toBe('mixed');
    expect(r.tags).toContain('limonene');
    expect(r.tags).toContain('vanillin');
    expect(r.tags).toContain('smoke');
  });
});

describe('匹配边界行为', () => {
  it('最长优先：orange peel 不会再单独计一次 orange', () => {
    const r = extractAromaTags('orange peel');
    const m = r.matches.find((x) => x.id === 'limonene');
    expect(m?.matched).toEqual(['orange peel']);
  });

  it('但隔开的两个词各算各的', () => {
    const r = extractAromaTags('orange juice and lemon peel');
    const ids = r.tags;
    expect(ids).toContain('sinensal'); // orange juice
    expect(ids).toContain('limonene'); // lemon peel
  });

  it('中文区间屏蔽：苦橙皮 不会重复命中 橙皮 和 橙', () => {
    const r = extractAromaTags('苦橙皮');
    const m = r.matches.find((x) => x.id === 'limonene');
    expect(m?.matched).toEqual(['橙皮']);
  });

  it('中文不同位置的同一个词仍然会各自计分', () => {
    const once = extractAromaTags('橙皮');
    const twice = extractAromaTags('橙皮与橙皮');
    const s1 = once.matches.find((m) => m.id === 'limonene')?.score ?? 0;
    const s2 = twice.matches.find((m) => m.id === 'limonene')?.score ?? 0;
    expect(s2).toBeGreaterThan(s1);
  });

  it('标点与连字符不影响英文短语', () => {
    expect(extractAromaTags('orange-peel').tags).toContain('limonene');
    expect(extractAromaTags('orange, peel').tags).toContain('limonene');
  });

  it('空文本返回空结果而不是抛错', () => {
    const r = extractAromaTags('   ');
    expect(r.tags).toEqual([]);
    expect(r.matches).toEqual([]);
  });

  it('完全无关的文本不产出标签', () => {
    const r = extractAromaTags('a chair and a table');
    expect(r.tags).toEqual([]);
  });

  it('limit 生效', () => {
    const text = 'vanilla orange peel coffee cocoa smoke honey caramel mint';
    expect(extractAromaTags(text, { limit: 3 }).tags).toHaveLength(3);
  });

  it('minScore 生效：调高之后弱线索被剔除', () => {
    const weak = extractAromaTags('floral', { minScore: 1.0 });
    expect(weak.tags).not.toContain('floral');
  });

  it('结果是确定的：同一输入多次调用完全一致', () => {
    const text = 'Bitter orange peel, gentian, vanilla and smoky oak';
    const a = extractAromaTags(text);
    const b = extractAromaTags(text);
    expect(a).toEqual(b);
  });

  it('得分降序排列', () => {
    const r = extractAromaTags('vanilla vanilla orange peel');
    const scores = r.matches.map((m) => m.score);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });
});

describe('未覆盖词报告', () => {
  it('报告标签库覆盖不到的风味词', () => {
    const r = extractAromaTags('A smooth, velvety texture with a long finish');
    expect(r.unmapped.length).toBeGreaterThan(0);
    expect(r.unmapped).toContain('smooth');
  });

  it('已覆盖的词不会出现在未覆盖列表', () => {
    const r = extractAromaTags('vanilla and orange peel');
    expect(r.unmapped).not.toContain('vanilla');
  });

  it('未覆盖词表本身非空', () => {
    expect(UNMAPPED_FLAVOR_WORDS.length).toBeGreaterThan(50);
  });
});

describe('自定义标签合并', () => {
  it('extraLexicon 能补充新标签', () => {
    const r = extractAromaTags('芭乐与番石榴的果香', {
      extraLexicon: { guava_custom: { zh: ['芭乐', '番石榴'], en: ['guava'] } },
    });
    expect(r.tags).toContain('guava_custom');
  });

  it('extraLexicon 可以覆盖内置权重', () => {
    const r = extractAromaTags('floral', {
      minScore: 1.0,
      extraLexicon: { floral: { en: ['floral'], zh: ['花香'], weight: 1.0 } },
    });
    expect(r.tags).toContain('floral');
  });
});

describe('给大模型的词典描述', () => {
  it('输出包含标签 id 与中英同义词', () => {
    const text = describeLexiconForPrompt();
    expect(text).toContain('- limonene');
    expect(text).toContain('orange peel');
    expect(text).toContain('柠檬皮');
  });

  it('覆盖全部标签', () => {
    const text = describeLexiconForPrompt();
    for (const tag of BUILTIN_AROMA_TAGS) {
      expect(text).toContain(`- ${tag.id}`);
    }
  });
});