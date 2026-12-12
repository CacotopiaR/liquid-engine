/**
 * 在线识酒与风味富化服务（客户端 I/O 层）
 *
 * 三级联动流程：
 *   1. 本地 249+ 酒款库优先匹配（`matchLocalIngredients`）：已有酒款直接命中并提示一键上架。
 *   2. 视觉 / 文本大模型解构（当用户配置了兼容 OpenAI `/chat/completions` 的 API Key 时）：
 *      支持拍照识酒标或按酒名解构理化参数（ABV / Brix / TA / 苦度）+ 78 分子标签 + 稀有新标签建议。
 *   3. 免费公开库兜底（Open Food Facts + Wikipedia 中英百科）：
 *      免 Key 模式下或大模型请求失败时，按酒名/条码拉取公开词条并经本地词典与物理模型推导风味与糖酸度。
 *
 * 安全红线：
 *   - 绝不打印、上报或回显 `config.apiKey` 及 `Authorization` 头。
 */

import type { AromaTagDefinition, Ingredient } from '@liquid/types';
import {
  buildBottleVisionMessages,
  buildEnrichedIngredientDraft,
  extractAromaTags,
  inferCategoryFromText,
  matchLocalIngredients,
  parseAiBottleJson,
  parseOpenFoodFactsResponse,
  type EnrichedIngredientResult,
  type LocalIngredientMatch,
  type ParsedBottleCandidate,
} from '@liquid/core';
import { newId } from '@liquid/state';
import { AI_PRESETS, hasConfiguredLlm, type AiConfig } from '../storage/aiConfig';

export interface BottleLookupInput {
  imageBase64?: string;
  mimeType?: string;
  hintText?: string;
  config: AiConfig;
  ingredients: readonly Ingredient[];
  customTags: readonly AromaTagDefinition[];
}

export interface BottleLookupOutput {
  /** 本地已有酒款库命中的相近条目 */
  localMatches: LocalIngredientMatch[];
  /** 识别并富化后的新原料草稿与按风味家族分组的标签 */
  enriched: EnrichedIngredientResult | null;
  /** 本次结果的数据来源说明（用于界面展示） */
  channelLabel: string;
  /** 非致命提示（如“大模型未配置 Key，已自动切换免费公开库检索”） */
  notice: string | null;
  /** 致命错误消息（当本地、AI 与公开库均未拿到结果时） */
  error: string | null;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function extractChatCompletionText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const root = payload as Record<string, unknown>;
  if (!Array.isArray(root.choices) || root.choices.length === 0) return null;
  const first = root.choices[0] as Record<string, unknown> | undefined;
  if (!first || typeof first.message !== 'object' || first.message === null) return null;
  const msg = first.message as Record<string, unknown>;
  if (typeof msg.content === 'string') {
    return msg.content;
  }
  if (Array.isArray(msg.content)) {
    const parts = msg.content
      .map((item) => {
        if (typeof item === 'object' && item !== null && 'text' in item) {
          const t = (item as { text?: unknown }).text;
          return typeof t === 'string' ? t : '';
        }
        return '';
      })
      .filter((s) => s.length > 0);
    return parts.length > 0 ? parts.join('\n') : null;
  }
  return null;
}

interface WikiSummary {
  title: string;
  extract: string;
  pageUrl?: string;
}

async function queryWikipediaSummary(
  query: string,
  lang: 'zh' | 'en',
): Promise<WikiSummary | null> {
  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&utf8=1&format=json&origin=*&srlimit=1`;

  try {
    const searchJson = await fetchJsonWithTimeout(
      searchUrl,
      { headers: { Accept: 'application/json' } },
      8000,
    );
    if (typeof searchJson !== 'object' || searchJson === null) return null;
    const qNode = (searchJson as Record<string, unknown>).query as
      | Record<string, unknown>
      | undefined;
    const list = qNode && Array.isArray(qNode.search) ? qNode.search : [];
    if (list.length === 0) return null;
    const first = list[0] as Record<string, unknown>;
    const title = typeof first.title === 'string' ? first.title.trim() : '';
    if (!title) return null;

    const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      title,
    )}`;
    const summaryJson = await fetchJsonWithTimeout(
      summaryUrl,
      { headers: { Accept: 'application/json' } },
      8000,
    );
    if (typeof summaryJson !== 'object' || summaryJson === null) return null;
    const sObj = summaryJson as Record<string, unknown>;
    const extract = typeof sObj.extract === 'string' ? sObj.extract.trim() : '';
    if (!extract) return null;

    const contentUrls = sObj.content_urls as Record<string, unknown> | undefined;
    const desktop = contentUrls?.desktop as Record<string, unknown> | undefined;
    const pageUrl = typeof desktop?.page === 'string' ? desktop.page : undefined;

    return {
      title,
      extract,
      ...(pageUrl ? { pageUrl } : {}),
    };
  } catch {
    return null;
  }
}

async function lookupPublicSources(
  query: string,
): Promise<{
  candidate: ParsedBottleCandidate;
  source: 'open_food_facts' | 'wikipedia';
  sourceUrl?: string;
  channelLabel: string;
} | null> {
  const offUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
    query,
  )}&search_simple=1&action=process&json=1&page_size=5`;

  const [offRaw, wikiZh, wikiEn] = await Promise.all([
    fetchJsonWithTimeout(offUrl, { headers: { Accept: 'application/json' } }, 10000).catch(
      () => null,
    ),
    queryWikipediaSummary(query, 'zh'),
    queryWikipediaSummary(query, 'en'),
  ]);

  const offCandidate = offRaw ? parseOpenFoodFactsResponse(offRaw, query) : null;

  if (offCandidate) {
    const mergedZh = [offCandidate.tastingNotesZh, wikiZh?.extract].filter(Boolean).join(' ');
    const mergedEn = [offCandidate.tastingNotesEn, wikiEn?.extract].filter(Boolean).join(' ');
    const extraTags = extractAromaTags(`${mergedZh} ${mergedEn}`, { limit: 8, minScore: 0.8 });
    const tagSet = new Set<string>([...offCandidate.aromaTagIds, ...extraTags.tags]);

    return {
      candidate: {
        ...offCandidate,
        ...(mergedZh ? { tastingNotesZh: mergedZh.slice(0, 260) } : {}),
        ...(mergedEn ? { tastingNotesEn: mergedEn.slice(0, 320) } : {}),
        aromaTagIds: [...tagSet],
      },
      source: 'open_food_facts',
      sourceUrl: wikiZh?.pageUrl ?? wikiEn?.pageUrl ?? 'https://world.openfoodfacts.org',
      channelLabel:
        wikiZh || wikiEn
          ? 'Open Food Facts + Wikipedia 公开库'
          : 'Open Food Facts 公开库',
    };
  }

  if (wikiZh || wikiEn) {
    const combinedText = `${query} ${wikiZh?.title ?? ''} ${wikiEn?.title ?? ''} ${wikiZh?.extract ?? ''} ${wikiEn?.extract ?? ''}`;
    const category = inferCategoryFromText(combinedText);
    const abvMatch = /(\d{1,2}(?:\.\d)?)\s*%\s*(?:abv|vol|alc)?/i.exec(combinedText);
    const parsedAbv = abvMatch && abvMatch[1] ? Number(abvMatch[1]) : undefined;
    const defaultAbv =
      category === 'spirit' || category === 'bitters_extract'
        ? 40
        : category === 'liqueur'
          ? 24
          : category === 'wine_fermented'
            ? 15
            : 0;
    const abv =
      parsedAbv !== undefined && parsedAbv >= 0 && parsedAbv <= 96 ? parsedAbv : defaultAbv;

    const extracted = extractAromaTags(combinedText, { limit: 8, minScore: 0.8 });
    const wikiUrl = wikiZh?.pageUrl ?? wikiEn?.pageUrl;

    return {
      candidate: {
        name: wikiZh?.title || query,
        ...(wikiEn?.title ? { nameEn: wikiEn.title } : {}),
        category,
        abv,
        ...(wikiZh?.extract ? { tastingNotesZh: wikiZh.extract.slice(0, 260) } : {}),
        ...(wikiEn?.extract ? { tastingNotesEn: wikiEn.extract.slice(0, 320) } : {}),
        aromaTagIds: [...extracted.tags],
        suggestedNewTags: [],
        confidence: parsedAbv !== undefined ? 0.68 : 0.55,
      },
      source: 'wikipedia',
      ...(wikiUrl ? { sourceUrl: wikiUrl } : {}),
      channelLabel: 'Wikipedia 公开词条 + 本地风味词典',
    };
  }

  return null;
}

export async function lookupBottleOnline(input: BottleLookupInput): Promise<BottleLookupOutput> {
  const { imageBase64, mimeType, config, ingredients, customTags } = input;
  const hint = (input.hintText ?? '').trim();
  const hasImage = Boolean(imageBase64 && imageBase64.trim().length > 0);

  if (!hasImage && hint.length === 0) {
    return {
      localMatches: [],
      enriched: null,
      channelLabel: '',
      notice: null,
      error: '请先拍一张酒瓶照片，或输入酒款名称再检索。',
    };
  }

  // 1. 本地库预匹配（用户输入了名称时立即比对 249+ 本地库）
  let localMatches: LocalIngredientMatch[] =
    hint.length > 0 ? matchLocalIngredients(hint, ingredients, { customTags, limit: 4 }) : [];

  const presetMeta = AI_PRESETS[config.preset];
  const llmReady = hasConfiguredLlm(config);
  let aiFailureNotice: string | null = null;

  // 2. 若已配置大模型 Key，优先走多模态 / 文本大模型解构
  if (llmReady) {
    const canSendImage = hasImage && presetMeta.supportsVision;
    if (hasImage && !presetMeta.supportsVision && hint.length === 0) {
      return {
        localMatches,
        enriched: null,
        channelLabel: presetMeta.shortLabel,
        notice: null,
        error: `当前所选「${presetMeta.shortLabel}」为纯文本模型，不支持直接识图。请补充输入酒名检索，或在设置中切换为智谱 GLM-4V / 通义千问 Qwen-VL / OpenAI。`,
      };
    }

    try {
      const messages = buildBottleVisionMessages({
        ...(canSendImage && imageBase64 ? { imageBase64 } : {}),
        ...(canSendImage && mimeType ? { mimeType } : {}),
        ...(hint.length > 0 ? { hintText: hint } : {}),
        customTags,
      });

      const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const rawResponse = await fetchJsonWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey.trim()}`,
          },
          body: JSON.stringify({
            model: config.model.trim(),
            messages,
            temperature: 0.2,
            max_tokens: 900,
          }),
        },
        25000,
      );

      const contentText = extractChatCompletionText(rawResponse);
      const candidate = contentText ? parseAiBottleJson(contentText, customTags) : null;

      if (candidate) {
        const recognizedMatches = matchLocalIngredients(
          {
            nameZh: candidate.name,
            nameEn: candidate.nameEn,
            brand: candidate.vendor,
            ...(hint.length > 0 ? { query: hint } : {}),
          },
          ingredients,
          { customTags, limit: 4 },
        );
        if (recognizedMatches.length > 0) {
          localMatches = recognizedMatches;
        }

        const enriched = buildEnrichedIngredientDraft(candidate, {
          id: newId('ing'),
          source: 'user',
          customTags,
        });

        return {
          localMatches,
          enriched,
          channelLabel: `${presetMeta.shortLabel} (${config.model})`,
          notice:
            hasImage && !presetMeta.supportsVision
              ? `当前模型不支持直接看图，已按输入的「${hint}」完成风味解构。`
              : null,
          error: null,
        };
      }

      aiFailureNotice = '大模型返回格式未能解析，已自动尝试公开库兜底。';
    } catch (err) {
      const code = err instanceof Error ? err.message : '请求异常';
      aiFailureNotice = `AI 接口调用未成功（${code}），已尝试免费公开库兜底。`;
    }
  }

  // 3. 免费公开库兜底（Open Food Facts + Wikipedia）
  if (hint.length === 0) {
    return {
      localMatches,
      enriched: null,
      channelLabel: '',
      notice: aiFailureNotice,
      error: llmReady
        ? `${aiFailureNotice ?? '图片未能识别出酒款'} 请在输入框补充酒瓶上的中英文名称后再试。`
        : '直接拍照识标需要配置视觉大模型 API Key（点击下方「⚙ AI 识图与联网设置」即可填入）。你也可以直接在输入框填写酒名，免 Key 检索公开库与本地库。',
    };
  }

  if (llmReady && !config.enablePublicFallback) {
    return {
      localMatches,
      enriched: null,
      channelLabel: presetMeta.shortLabel,
      notice: null,
      error: aiFailureNotice ?? 'AI 识别未返回有效结果，请检查模型配置或开启公开库兜底。',
    };
  }

  const publicHit = await lookupPublicSources(hint);
  if (publicHit) {
    const pubMatches = matchLocalIngredients(
      {
        nameZh: publicHit.candidate.name,
        nameEn: publicHit.candidate.nameEn,
        brand: publicHit.candidate.vendor,
        query: hint,
      },
      ingredients,
      { customTags, limit: 4 },
    );
    if (pubMatches.length > 0) {
      localMatches = pubMatches;
    }

    const enriched = buildEnrichedIngredientDraft(publicHit.candidate, {
      id: newId('ing'),
      source: publicHit.source,
      ...(publicHit.sourceUrl ? { sourceUrl: publicHit.sourceUrl } : {}),
      customTags,
    });

    return {
      localMatches,
      enriched,
      channelLabel: publicHit.channelLabel,
      notice:
        aiFailureNotice ??
        (!llmReady && hasImage
          ? '当前未配置视觉大模型 Key，已根据你输入的酒名从公开库与本地词典完成风味归类。'
          : null),
      error: null,
    };
  }

  // 4. 若公开网络也没查到，但用户输入了酒名，则用本地词典与物理模型生成一个保底草稿供用户微调
  const fallbackCategory = inferCategoryFromText(hint);
  const fallbackExtracted = extractAromaTags(hint, { limit: 6, minScore: 0.8 });
  const fallbackCandidate: ParsedBottleCandidate = {
    name: hint,
    category: fallbackCategory,
    abv:
      fallbackCategory === 'spirit' || fallbackCategory === 'bitters_extract'
        ? 40
        : fallbackCategory === 'liqueur'
          ? 24
          : fallbackCategory === 'wine_fermented'
            ? 15
            : 0,
    aromaTagIds: [...fallbackExtracted.tags],
    suggestedNewTags: [],
    confidence: 0.45,
  };
  const fallbackEnriched = buildEnrichedIngredientDraft(fallbackCandidate, {
    id: newId('ing'),
    source: 'user',
    customTags,
  });

  return {
    localMatches,
    enriched: fallbackEnriched,
    channelLabel: '本地物理模型推导（未命中公开词条）',
    notice:
      aiFailureNotice ??
      '公开库未收录该酒款词条，已按名称为你预填默认度数与分类，确认前可微调参数或带入表单。',
    error: null,
  };
}
