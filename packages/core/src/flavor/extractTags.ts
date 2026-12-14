/**
 * 从自由文本提取风味标签（离线、确定性、可测试）
 *
 * 这是「风味标签自动化」的兜底实现：不依赖任何外部 API，
 * 给定同一段文本永远得到同一结果，方便复核和写测试。
 *
 * 两条匹配路径
 * ------------
 * - 英文：先做口音折叠与分词，再按「词序列」匹配短语。
 *   走词序列而不是正则，是为了避开 \b 在 Hermes 上的各种边角问题，
 *   也让 "orange-peel"、"orange, peel"、"Orange Peel" 能统一命中。
 * - 中文：按「最长优先 + 区间屏蔽」匹配子串。
 *   命中「苦橙皮」之后会把这三个字屏蔽掉，避免又回去命中「橙皮」「橙」，
 *   但同一段文字里另一处的「橙皮」仍然正常命中。
 *
 * 注意：这里刻意没有用正则 lookbehind —— Hermes 对它支持不稳，
 * 而这个包是要跑在手机上的。
 */

import type { AromaTagId } from '@liquid/types';
import {
  TAG_LEXICON,
  UNMAPPED_FLAVOR_WORDS,
  type TagLexemes,
} from '../data/flavorLexicon';

export interface TagMatch {
  id: AromaTagId;
  /** 累加得分：命中词权重之和 */
  score: number;
  /** 命中的原始词（用于人工复核「为什么打上这个标签」） */
  matched: readonly string[];
}

export interface TagExtractionResult {
  /** 按得分降序的标签 id */
  tags: readonly AromaTagId[];
  /** 带得分与命中的明细 */
  matches: readonly TagMatch[];
  /** 文本里出现、但当前标签库覆盖不到的风味词 */
  unmapped: readonly string[];
  /** 语言判别 */
  lang: 'zh' | 'en' | 'mixed';
}

export interface ExtractAromaTagsOptions {
  /** 最多保留几个标签，默认 8 */
  limit?: number;
  /** 最低得分，默认 0.8（约等于一个强匹配） */
  minScore?: number;
  /** 额外词表，用于合并用户自定义标签 */
  extraLexicon?: Readonly<Record<AromaTagId, TagLexemes>>;
}

const DEFAULT_LIMIT = 8;
const DEFAULT_MIN_SCORE = 0.8;

/** 口音折叠。刻意手写而不是用 String.normalize('NFD')，后者在 Hermes 上不保证可用。 */
const ACCENT_MAP: Readonly<Record<string, string>> = {
  à: 'a', á: 'a', â: 'a', ã: 'a', ä: 'a', å: 'a',
  è: 'e', é: 'e', ê: 'e', ë: 'e',
  ì: 'i', í: 'i', î: 'i', ï: 'i',
  ò: 'o', ó: 'o', ô: 'o', õ: 'o', ö: 'o',
  ù: 'u', ú: 'u', û: 'u', ü: 'u',
  ç: 'c', ñ: 'n', ý: 'y', ÿ: 'y',
  æ: 'ae', œ: 'oe', ß: 'ss',
};

/** 归一化：小写 + 去口音。折叠表里没有的字符原样保留。 */
export function foldAccents(input: string): string {
  let out = '';
  const lower = input.toLowerCase();
  for (const ch of lower) out += ACCENT_MAP[ch] ?? ch;
  return out;
}

/** 英文分词：只保留字母数字与内部撇号 */
function tokenize(text: string): string[] {
  const normalized = foldAccents(text).replace(/[^a-z0-9']+/g, ' ');
  return normalized.split(' ').filter((t) => t.length > 0);
}

interface EnPhrase {
  tokens: readonly string[];
  id: AromaTagId;
  weight: number;
  /** 原始词，用于 matched 展示 */
  term: string;
}

interface EnIndex {
  /** 首词 → 候选短语，已按长度降序（最长优先） */
  byFirstToken: ReadonlyMap<string, readonly EnPhrase[]>;
}

function buildEnIndex(lexicon: Readonly<Record<AromaTagId, TagLexemes>>): EnIndex {
  const byFirstToken = new Map<string, EnPhrase[]>();
  for (const id of Object.keys(lexicon)) {
    const entry = lexicon[id];
    if (!entry?.en) continue;
    const weight = entry.weight ?? 1;
    for (const term of entry.en) {
      const tokens = tokenize(term);
      const first = tokens[0];
      if (tokens.length === 0 || first === undefined) continue;
      const bucket = byFirstToken.get(first) ?? [];
      bucket.push({ tokens, id, weight, term });
      byFirstToken.set(first, bucket);
    }
  }
  // 最长优先：先试三词短语，再试单词
  for (const bucket of byFirstToken.values()) {
    bucket.sort((a, b) => b.tokens.length - a.tokens.length);
  }
  return { byFirstToken };
}

interface ZhEntry {
  term: string;
  id: AromaTagId;
  weight: number;
}

function buildZhIndex(lexicon: Readonly<Record<AromaTagId, TagLexemes>>): readonly ZhEntry[] {
  const entries: ZhEntry[] = [];
  for (const id of Object.keys(lexicon)) {
    const entry = lexicon[id];
    if (!entry?.zh) continue;
    const weight = entry.weight ?? 1;
    for (const term of entry.zh) entries.push({ term, id, weight });
  }
  // 最长优先
  entries.sort((a, b) => b.term.length - a.term.length);
  return entries;
}

interface ParsedUnmappedWord {
  readonly word: string;
  readonly isCjk: boolean;
  readonly singleToken: string | null;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const CJK_GLOBAL_RE = /[\u4e00-\u9fff]/g;

let cachedDefaultEnIndex: EnIndex | null = null;
let cachedDefaultZhIndex: readonly ZhEntry[] | null = null;
let cachedUnmappedWords: readonly ParsedUnmappedWord[] | null = null;

function getDefaultEnIndex(): EnIndex {
  if (cachedDefaultEnIndex === null) {
    cachedDefaultEnIndex = buildEnIndex(TAG_LEXICON);
  }
  return cachedDefaultEnIndex;
}

function getDefaultZhIndex(): readonly ZhEntry[] {
  if (cachedDefaultZhIndex === null) {
    cachedDefaultZhIndex = buildZhIndex(TAG_LEXICON);
  }
  return cachedDefaultZhIndex;
}

function getParsedUnmappedWords(): readonly ParsedUnmappedWord[] {
  if (cachedUnmappedWords === null) {
    cachedUnmappedWords = UNMAPPED_FLAVOR_WORDS.map((word) => {
      const isCjk = CJK_CHAR_RE.test(word);
      if (isCjk) {
        return { word, isCjk: true, singleToken: null };
      }
      const t = tokenize(word);
      return {
        word,
        isCjk: false,
        singleToken: t.length === 1 && t[0] !== undefined ? t[0] : null,
      };
    });
  }
  return cachedUnmappedWords;
}

/** 语言判别：中英文各自占比都够高才算混排 */
function detectLang(cjkCount: number, latinWordCount: number): 'zh' | 'en' | 'mixed' {
  if (cjkCount === 0) return 'en';
  if (latinWordCount === 0) return 'zh';
  const cjkShare = cjkCount / (cjkCount + latinWordCount);
  if (cjkShare > 0.85) return 'zh';
  if (cjkShare < 0.15) return 'en';
  return 'mixed';
}

/**
 * 主入口：从一段描述文本里提取风味标签。
 *
 * @example
 *   extractAromaTags('Bitter orange peel, acacia blossom and vanilla')
 *   // → tags: ['nerol', 'limonene', 'vanillin', ...]
 */
export function extractAromaTags(
  text: string,
  options: ExtractAromaTagsOptions = {},
): TagExtractionResult {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const lexicon: Readonly<Record<AromaTagId, TagLexemes>> = options.extraLexicon
    ? { ...TAG_LEXICON, ...options.extraLexicon }
    : TAG_LEXICON;

  if (!text.trim()) {
    return { tags: [], matches: [], unmapped: [], lang: 'en' };
  }

  /** id → { 累计权重, 命中词 } */
  const acc = new Map<AromaTagId, { score: number; matched: string[] }>();
  const bump = (id: AromaTagId, weight: number, term: string): void => {
    const cur = acc.get(id) ?? { score: 0, matched: [] };
    cur.score += weight;
    if (!cur.matched.includes(term)) cur.matched.push(term);
    acc.set(id, cur);
  };

  /**
   * 每个标签各自记录已占用的字符区间。
   *
   * 为什么按标签分别记录，而不是全局屏蔽：
   *   - 同一区间本来就可能属于多个标签 —— "cream" 既是乳香(dairy)
   *     也是双乙酰(diacetyl)，"苦橙皮" 既有苦味也含果皮香。
   *     全局屏蔽会把后面那个吃掉，信息就丢了。
   *   - 但同一标签内部不能重复计分：命中 "orange peel" 之后
   *     不能再把 "orange" 算一遍，否则长短语等于给同一件事刷分。
   */
  const consumed = new Map<AromaTagId, Array<readonly [number, number]>>();
  const isTaken = (id: AromaTagId, start: number, end: number): boolean => {
    const spans = consumed.get(id);
    if (!spans) return false;
    return spans.some(([s, e]) => start < e && s < end);
  };
  const take = (id: AromaTagId, start: number, end: number): void => {
    const spans = consumed.get(id) ?? [];
    spans.push([start, end]);
    consumed.set(id, spans);
  };

  // ——— 英文：词序列匹配，逐词推进 ———
  // 默认词典索引按需构建一次后复用，避免启动加载 420+ 品牌原料时重复建索引与排序
  const enIndex = options.extraLexicon ? buildEnIndex(lexicon) : getDefaultEnIndex();
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (first === undefined) continue;
    const candidates = enIndex.byFirstToken.get(first);
    if (!candidates) continue;
    for (const phrase of candidates) {
      let ok = true;
      for (let k = 1; k < phrase.tokens.length; k++) {
        if (tokens[i + k] !== phrase.tokens[k]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const end = i + phrase.tokens.length;
      // 命中即占用；同一标签的重叠短语跳过，不同标签互不影响
      if (isTaken(phrase.id, i, end)) continue;
      take(phrase.id, i, end);
      bump(phrase.id, phrase.weight, phrase.term);
    }
  }

  // ——— 中文：最长优先，逐字推进 ———
  const zhEntries = options.extraLexicon ? buildZhIndex(lexicon) : getDefaultZhIndex();
  const hasCjk = CJK_CHAR_RE.test(text);
  if (hasCjk) {
    for (const entry of zhEntries) {
      let from = 0;
      for (;;) {
        const at = text.indexOf(entry.term, from);
        if (at < 0) break;
        const end = at + entry.term.length;
        if (!isTaken(entry.id, at, end)) {
          take(entry.id, at, end);
          bump(entry.id, entry.weight, entry.term);
        }
        from = at + 1;
      }
    }
  }

  // ——— 未覆盖的风味词 ———
  const unmappedFound: string[] = [];
  const tokenSet = new Set(tokens);
  for (const item of getParsedUnmappedWords()) {
    if (item.isCjk) {
      if (hasCjk && text.includes(item.word)) unmappedFound.push(item.word);
    } else if (item.singleToken !== null && tokenSet.has(item.singleToken)) {
      unmappedFound.push(item.word);
    }
  }

  const matches: TagMatch[] = [...acc.entries()]
    .filter(([, v]) => v.score >= minScore)
    .map(([id, v]) => ({ id, score: Number(v.score.toFixed(3)), matched: v.matched }))
    .sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id))
    .slice(0, limit);

  const cjkCount = hasCjk ? (text.match(CJK_GLOBAL_RE) ?? []).length : 0;

  return {
    tags: matches.map((m) => m.id),
    matches,
    unmapped: unmappedFound,
    lang: detectLang(cjkCount, tokens.length),
  };
}

/**
 * 供大模型清洗使用：列出所有可用标签及其同义词。
 *
 * 之所以要喂同义词而不是只喂标签名：模型对 "limonene" 未必熟，
 * 但对 "orange peel" 一定熟。给它看对照表，它就能把描述语准确地
 * 归到我们不那么直观的分子 id 上。
 */
export function describeLexiconForPrompt(
  lexicon: Readonly<Record<AromaTagId, TagLexemes>> = TAG_LEXICON,
): string {
  const lines: string[] = [];
  for (const id of Object.keys(lexicon).sort()) {
    const entry = lexicon[id];
    if (!entry) continue;
    const en = (entry.en ?? []).slice(0, 6).join(', ');
    const zh = (entry.zh ?? []).slice(0, 6).join('、');
    lines.push(`- ${id}\n    EN: ${en}\n    ZH: ${zh}`);
  }
  return lines.join('\n');
}

/** 词典规模统计，README 与测试用 */
export function lexiconStats(
  lexicon: Readonly<Record<AromaTagId, TagLexemes>> = TAG_LEXICON,
): { tags: number; enTerms: number; zhTerms: number } {
  let enTerms = 0;
  let zhTerms = 0;
  for (const id of Object.keys(lexicon)) {
    const entry = lexicon[id];
    if (!entry) continue;
    enTerms += entry.en?.length ?? 0;
    zhTerms += entry.zh?.length ?? 0;
  }
  return { tags: Object.keys(lexicon).length, enTerms, zhTerms };
}