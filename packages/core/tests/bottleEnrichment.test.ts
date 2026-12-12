/**
 * 拍照识酒与联网风味富化模块测试
 *
 * 覆盖四条核心链路：
 *   1. 本地 249 款原料库优先匹配（精确命中 + 符号/重音折叠 + 模糊兜底）
 *   2. 多模态与纯文本识酒 Prompt 构建
 *   3. 大模型返回 JSON 清洗、物理区间裁剪、标签库对齐与新标签建议提取
 *   4. Open Food Facts 响应解析 + deriveNumbers 物理推导 + 10 大风味家族分类聚合
 */

import { describe, expect, it } from '@jest/globals';
import { BRAND_INGREDIENTS } from '../src/data/brands';
import { SEED_INGREDIENTS } from '../src/data/seed';
import {
  buildBottleVisionMessages,
  buildEnrichedIngredientDraft,
  extractJsonObjectString,
  groupTagsByFamily,
  inferCategoryFromText,
  matchLocalIngredients,
  parseAiBottleJson,
  parseOpenFoodFactsResponse,
} from '../src/scan/bottleEnrichment';

const ALL_INGREDIENTS = [...SEED_INGREDIENTS, ...BRAND_INGREDIENTS];

describe('matchLocalIngredients —— 本地原料库优先匹配', () => {
  it('英文品牌全称精确命中（含撇号与大小写折叠）', () => {
    const hits = matchLocalIngredients("hendrick's gin", ALL_INGREDIENTS);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.exact).toBe(true);
    expect(hits[0]!.score).toBe(1);
    expect(hits[0]!.ingredient.id).toBe('brand_hendricks-gin');
  });

  it('中文名精确命中', () => {
    const hits = matchLocalIngredients({ nameZh: '猴王 47 黑森林干金酒' }, ALL_INGREDIENTS);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.exact).toBe(true);
    expect(hits[0]!.ingredient.id).toBe('brand_monkey-47-schwarzwald-dry-gin');
  });

  it('带重音符号的法语/西班牙语酒款能折叠命中', () => {
    const hits = matchLocalIngredients({ nameEn: 'Benedictine D.O.M.' }, ALL_INGREDIENTS);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.exact).toBe(true);
    expect(hits[0]!.ingredient.id).toBe('brand_benedictine-dom');
  });

  it('部分关键词或拼写微差能走包含/模糊检索返回候选', () => {
    const hits = matchLocalIngredients('Carpano Antica', ALL_INGREDIENTS, { limit: 3 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(3);
    expect(hits[0]!.ingredient.id).toBe('brand_carpano-antica-formula');
  });

  it('空查询或空库返回空数组', () => {
    expect(matchLocalIngredients('   ', ALL_INGREDIENTS)).toEqual([]);
    expect(matchLocalIngredients('Campari', [])).toEqual([]);
  });
});

describe('buildBottleVisionMessages —— AI 识酒请求构建', () => {
  it('传入 base64 图片时生成带 data URL 的多模态消息', () => {
    const msgs = buildBottleVisionMessages({
      imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAUA',
      mimeType: 'image/png',
      hintText: '瓶身写着 Chartreuse',
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe('system');
    expect(typeof msgs[0]!.content).toBe('string');
    expect(msgs[1]!.role).toBe('user');
    expect(Array.isArray(msgs[1]!.content)).toBe(true);
    const parts = msgs[1]!.content as Array<{ type: string; image_url?: { url: string }; text?: string }>;
    expect(parts[0]!.type).toBe('image_url');
    expect(parts[0]!.image_url?.url).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA');
    expect(parts[1]!.text).toContain('Chartreuse');
  });

  it('已有 data: 前缀的 base64 不会重复拼接前缀', () => {
    const msgs = buildBottleVisionMessages({
      imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    });
    const parts = msgs[1]!.content as Array<{ type: string; image_url?: { url: string } }>;
    expect(parts[0]!.image_url?.url).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  });

  it('不传图片时退化为纯文本 user 消息', () => {
    const msgs = buildBottleVisionMessages({
      hintText: '季之美京都干金酒 Ki No Bi Kyoto Dry Gin',
    });
    expect(msgs).toHaveLength(2);
    expect(typeof msgs[1]!.content).toBe('string');
    expect(String(msgs[1]!.content)).toContain('Ki No Bi');
  });
});

describe('parseAiBottleJson & extractJsonObjectString —— 大模型输出清洗', () => {
  it('能从 Markdown 代码块与前后解释文字中提取并解析 JSON', () => {
    const raw = `
好的，我已经识别出图中的酒瓶信息如下：
\`\`\`json
{
  "name": "季之美京都干金酒",
  "nameEn": "Ki No Bi Kyoto Dry Gin",
  "category": "spirit",
  "abv": 45.7,
  "origin": "Japan, Kyoto",
  "vendor": "The Kyoto Distillery",
  "tastingNotesZh": "日本柚子皮、扁柏木片、玉露绿茶、山椒与生姜的精致草本柑橘层次。",
  "tastingNotesEn": "Yuzu peel, hinoki wood chips, gyokuro tea, sansho pepper and ginger.",
  "aromaTagIds": ["nootkatone", "limonene", "gingerol", "invalid_tag_id"],
  "suggestedNewTags": [
    { "zh": "日本扁柏", "en": "Hinoki Cypress", "family": "woody_smoky" },
    { "zh": "柠檬烯", "en": "Limonene", "family": "citrus" },
    { "zh": "非法家族标签", "en": "Bad Family", "family": "not_a_family" }
  ],
  "confidence": 0.94
}
\`\`\`
希望以上信息对您的配方有帮助！`;

    expect(extractJsonObjectString(raw)).not.toBeNull();
    const parsed = parseAiBottleJson(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('季之美京都干金酒');
    expect(parsed!.nameEn).toBe('Ki No Bi Kyoto Dry Gin');
    expect(parsed!.category).toBe('spirit');
    expect(parsed!.abv).toBe(45.7);
    // 非法标签被过滤，内置标签保留
    expect(parsed!.aromaTagIds).toContain('nootkatone');
    expect(parsed!.aromaTagIds).toContain('limonene');
    expect(parsed!.aromaTagIds).not.toContain('invalid_tag_id');
    // suggestedNewTags 中与内置重名的 Limonene 被自动归并，非法家族被剔除，只留真正的新标签
    expect(parsed!.suggestedNewTags).toEqual([
      { zh: '日本扁柏', en: 'Hinoki Cypress', family: 'woody_smoky' },
    ]);
  });

  it('对超出物理范围的 ABV / Brix / TA / Confidence 做安全裁剪，并能自动推断类别', () => {
    const raw = JSON.stringify({
      name: '某款神秘密酒 Amaro',
      category: 'unknown_category',
      abv: '128%',
      brix: -10,
      ta: 150,
      bitterness: 200,
      confidence: 5,
    });
    const parsed = parseAiBottleJson(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.category).toBe('liqueur'); // 从 Amaro 推断出 liqueur
    expect(parsed!.abv).toBe(96);
    expect(parsed!.brix).toBe(0);
    expect(parsed!.ta).toBe(100);
    expect(parsed!.bitterness).toBe(100);
    expect(parsed!.confidence).toBe(1);
  });

  it('完全非 JSON 或缺名称时返回 null', () => {
    expect(parseAiBottleJson('抱歉，图片太模糊无法识别')).toBeNull();
    expect(parseAiBottleJson('{"abv": 40}')).toBeNull();
  });
});

describe('parseOpenFoodFactsResponse —— 公开食品库响应解析', () => {
  it('能从 products 搜索列表中提取酒名、品牌、ABV、糖度与风味标签', () => {
    const offJson = {
      count: 1,
      products: [
        {
          code: '3012345678901',
          product_name_en: 'Pimm\'s No. 1 Cup',
          product_name_zh: '皮姆斯一号果杯酒',
          brands: 'Diageo',
          origins: 'United Kingdom',
          categories: 'Beverages, Alcoholic beverages, Liqueurs',
          ingredients_text_en: 'Gin infused with orange peel, caramel and herbal spices',
          nutriments: {
            alcohol_100g: 25,
            sugars_100g: 19.5,
          },
        },
      ],
    };

    const parsed = parseOpenFoodFactsResponse(offJson, 'Pimms');
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('皮姆斯一号果杯酒');
    expect(parsed!.nameEn).toBe("Pimm's No. 1 Cup");
    expect(parsed!.category).toBe('liqueur');
    expect(parsed!.abv).toBe(25);
    expect(parsed!.brix).toBe(19.5);
    expect(parsed!.barcode).toBe('3012345678901');
    expect(parsed!.aromaTagIds).toContain('limonene');
    expect(parsed!.aromaTagIds).toContain('caramel');
  });

  it('空列表或非对象返回 null', () => {
    expect(parseOpenFoodFactsResponse({ products: [] })).toBeNull();
    expect(parseOpenFoodFactsResponse(null)).toBeNull();
  });
});

describe('buildEnrichedIngredientDraft & groupTagsByFamily —— 物理推导与家族分类组装', () => {
  it('结合品鉴词自动补全标签、推导密度并按 10 大风味家族分组', () => {
    const candidate = parseAiBottleJson(
      JSON.stringify({
        name: '山崎 12 年单一麦芽威士忌',
        nameEn: 'Yamazaki 12 Year Old Single Malt Whisky',
        category: 'spirit',
        abv: 43,
        origin: 'Japan, Osaka',
        vendor: 'Suntory',
        tastingNotesZh: '熟桃、香草、蜂蜜、椰子与水楢木的檀香木质调。',
        tastingNotesEn: 'Ripe peach, vanilla, honey, coconut and Mizunara oak sandalwood.',
        aromaTagIds: ['oak_lactone', 'vanillin'],
        suggestedNewTags: [{ zh: '水楢木内酯', en: 'Mizunara Lactone', family: 'woody_smoky' }],
        confidence: 0.95,
      }),
    )!;

    const result = buildEnrichedIngredientDraft(candidate, { source: 'user' });
    expect(result.draft.name).toBe('山崎 12 年单一麦芽威士忌');
    expect(result.draft.abv).toBe(43);
    expect(result.draft.brix).toBe(0);
    expect(result.draft.density).toBeGreaterThan(0.93);
    expect(result.draft.density).toBeLessThan(0.96);
    expect(result.draft.isCustom).toBe(true);
    // 既有显式标签，也有从「熟桃 / 蜂蜜 / 椰子」自动抽出的标签，以及建议新标签生成的 id
    expect(result.draft.aromaTags).toContain('oak_lactone');
    expect(result.draft.aromaTags).toContain('vanillin');
    expect(result.draft.aromaTags).toContain('gamma_decalactone');
    expect(result.draft.aromaTags).toContain('honey');
    expect(result.draft.aromaTags).toContain('mizunara_lactone');
    expect(result.suggestedCustomTags).toHaveLength(1);
    expect(result.suggestedCustomTags[0]!.id).toBe('mizunara_lactone');

    // 风味家族分组包含 fruity / sweet / woody_smoky 等
    const families = result.familyGroups.map((g) => g.family);
    expect(families).toContain('fruity');
    expect(families).toContain('sweet');
    expect(families).toContain('woody_smoky');
    const woodyGroup = result.familyGroups.find((g) => g.family === 'woody_smoky')!;
    expect(woodyGroup.familyZh).toBe('木质烟熏');
    expect(woodyGroup.suggestedNewTags).toHaveLength(1);
  });

  it('inferCategoryFromText 能准确区分苦精、糖浆、味美思、利口酒与烈酒', () => {
    expect(inferCategoryFromText('Angostura Orange Bitters')).toBe('bitters_extract');
    expect(inferCategoryFromText('Real Pomegranate Grenadine Syrup')).toBe('sweetener_syrup');
    expect(inferCategoryFromText('Carpano Antica Sweet Vermouth')).toBe('wine_fermented');
    expect(inferCategoryFromText('Chartreuse Green Liqueur')).toBe('liqueur');
    expect(inferCategoryFromText('Lagavulin 16 Islay Single Malt Scotch')).toBe('spirit');
  });

  it('groupTagsByFamily 只返回非空家族并保持 AROMA_FAMILY_ORDER 顺序', () => {
    const groups = groupTagsByFamily(
      ['guaiacol', 'limonene'],
      [{ zh: '新柑橘分子', en: 'New Citrus', family: 'citrus' }],
    );
    expect(groups.map((g) => g.family)).toEqual(['citrus', 'woody_smoky']);
    expect(groups[0]!.builtinTags[0]!.id).toBe('limonene');
    expect(groups[0]!.suggestedNewTags[0]!.zh).toBe('新柑橘分子');
  });
});
