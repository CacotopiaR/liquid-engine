/**
 * 商业品牌原料种子数据 —— 直接静态导入 `data/seeds/brands/brands-*.json`。
 *
 * 设计（方案 B：代码与数据彻底解耦）：
 *   - 原始数据以 2 空格格式化 JSON 存于 `data/seeds/brands/`，无 12,000 行生成文件与合并冲突。
 *   - 缺省的 `brix` / `ta` / `density` 与自动抽取的风味标签，在模块初始化时通过纯 TS 函数
 *     `deriveNumbers` 与 `extractAromaTags` 确定性推导，保持零 I/O、零 DOM/原生依赖。
 *   - 数据完整性与 Schema 校验由 `pnpm validate:data` 与 GitHub Actions CI 把关。
 */

import type { AromaTagId, ComponentCategory, Ingredient, IngredientSubCategory } from '@liquid/types';
import { extractAromaTags } from '../flavor/extractTags';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';
import { deriveNumbers } from './derive';

import brandsA from '../../../../data/seeds/brands/brands-a.json';
import brandsB from '../../../../data/seeds/brands/brands-b.json';
import brandsC from '../../../../data/seeds/brands/brands-c.json';
import brandsD from '../../../../data/seeds/brands/brands-d.json';
import brandsE from '../../../../data/seeds/brands/brands-e.json';
import brandsF from '../../../../data/seeds/brands/brands-f.json';
import brandsG from '../../../../data/seeds/brands/brands-g.json';
import brandsH from '../../../../data/seeds/brands/brands-h.json';
import brandsI from '../../../../data/seeds/brands/brands-i.json';
import brandsJ from '../../../../data/seeds/brands/brands-j.json';

export interface RawBrandSeedEntry {
  slug: string;
  nameZh?: string;
  nameEn: string;
  category: ComponentCategory;
  subCategory?: IngredientSubCategory;
  abv: number;
  brix?: number;
  ta?: number;
  origin?: string;
  tastingNotesZh?: string;
  tastingNotesEn?: string;
  aromaTags?: AromaTagId[];
  confidence?: number;
  sourceUrl?: string;
  notes?: string;
  deprecated?: boolean;
  replacedBy?: string;
  dataSourceNote?: string;
}

const RAW_BRAND_ENTRIES: readonly RawBrandSeedEntry[] = [
  ...(brandsA as readonly RawBrandSeedEntry[]),
  ...(brandsB as readonly RawBrandSeedEntry[]),
  ...(brandsC as readonly RawBrandSeedEntry[]),
  ...(brandsD as readonly RawBrandSeedEntry[]),
  ...(brandsE as readonly RawBrandSeedEntry[]),
  ...(brandsF as readonly RawBrandSeedEntry[]),
  ...(brandsG as readonly RawBrandSeedEntry[]),
  ...(brandsH as readonly RawBrandSeedEntry[]),
  ...(brandsI as readonly RawBrandSeedEntry[]),
  ...(brandsJ as readonly RawBrandSeedEntry[]),
];

/** 品牌原料的 id 前缀，用于和内置种子、用户自建区分 */
export const BRAND_ID_PREFIX = 'brand_';

function buildBrandIngredients(entries: readonly RawBrandSeedEntry[]): readonly Ingredient[] {
  const seen = new Set<string>();
  const out: Ingredient[] = [];

  for (const raw of entries) {
    if (seen.has(raw.slug)) continue;
    seen.add(raw.slug);

    const nameEn = raw.nameEn.trim();
    const nameZh = raw.nameZh?.trim() || nameEn;
    const notesZh = raw.tastingNotesZh?.trim() ?? '';
    const notesEn = raw.tastingNotesEn?.trim() ?? '';
    const declaredTags = raw.aromaTags ?? [];

    const taxonomy = resolveIngredientTaxonomy({
      id: `${BRAND_ID_PREFIX}${raw.slug}`,
      name: nameZh,
      nameEn,
      category: raw.category,
      ...(raw.subCategory !== undefined ? { subCategory: raw.subCategory } : {}),
      abv: raw.abv,
      ...(raw.brix !== undefined ? { brix: raw.brix } : {}),
      ...(raw.ta !== undefined ? { ta: raw.ta } : {}),
      isHomemade: false,
    });

    const derived = deriveNumbers({
      category: taxonomy.category,
      nameEn,
      abv: raw.abv,
      brix: raw.brix,
      ta: raw.ta,
    });

    const text = [notesZh, notesEn].filter(Boolean).join(' 。 ');
    const extracted = extractAromaTags(text, { limit: 12, minScore: 0.8 });
    const tags = new Set<AromaTagId>(declaredTags);
    for (const t of extracted.tags) tags.add(t);

    const tagsWereExtracted = declaredTags.length === 0;
    const noteParts: string[] = [];
    if (raw.notes?.trim()) noteParts.push(raw.notes.trim());
    noteParts.push(derived.method);
    if (tagsWereExtracted) noteParts.push('风味标签由描述文本自动抽取');
    if (extracted.unmapped.length > 0) {
      noteParts.push(`描述中未被标签库覆盖的词：${extracted.unmapped.join(' / ')}`);
    }

    const baseConfidence = raw.confidence ?? 0.5;

    const ingredient: Ingredient = {
      id: `${BRAND_ID_PREFIX}${raw.slug}`,
      name: nameZh,
      nameEn,
      category: taxonomy.category,
      subCategory: taxonomy.subCategory,
      abv: raw.abv,
      brix: derived.brix,
      ta: derived.ta,
      density: derived.density,
      aromaTags: [...tags],
      isHomemade: false,
      vendor: nameEn,
      ...(raw.origin?.trim() ? { origin: raw.origin.trim() } : {}),
      notes: noteParts.join('；'),
      ...(raw.deprecated !== undefined ? { deprecated: raw.deprecated } : {}),
      ...(raw.replacedBy?.trim() ? { replacedBy: raw.replacedBy.trim() } : {}),
      ...(raw.dataSourceNote?.trim() ? { dataSourceNote: raw.dataSourceNote.trim() } : {}),
      provenance: {
        source: 'curated',
        ...(raw.sourceUrl?.trim() ? { sourceUrl: raw.sourceUrl.trim() } : {}),
        license: 'MIT（风味描述为原创改述；数值口径见 notes）',
        confidence: derived.fullyProvided ? baseConfidence : Math.min(baseConfidence, 0.7),
      },
    };

    out.push(ingredient);
  }

  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return out;
}

export const BRAND_INGREDIENTS: readonly Ingredient[] = buildBrandIngredients(RAW_BRAND_ENTRIES);

export const BRAND_INGREDIENT_COUNT: number = BRAND_INGREDIENTS.length;
