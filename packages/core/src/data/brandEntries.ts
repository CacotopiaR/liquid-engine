/**
 * 商业品牌原料原始 JSON 索引 —— 轻量入口（零理化推导、零风味抽取、零排序）。
 *
 * 与 `brands.ts` 拆分的意义：
 *   - 常规冷启动（数据库已完成首轮初始化）只需比对内置 ID 列表判断是否有新增品牌，
 *     通过 `getBrandSeedIds()` 即可 O(N) 扫描 slug，无需构造 420+ 完整 `Ingredient` 对象；
 *   - 仅首次安装或版本升级检测到未入库品牌 ID 时，才按需触发 `brands.ts` 的完整构建逻辑。
 */

import type { AromaTagId, ComponentCategory, IngredientSubCategory } from '@liquid/types';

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

/** 品牌原料的 id 前缀，用于和内置种子、用户自建区分 */
export const BRAND_ID_PREFIX = 'brand_';

export const RAW_BRAND_ENTRIES: readonly RawBrandSeedEntry[] = [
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

let cachedBrandSeedIds: readonly string[] | null = null;

/**
 * 轻量读取全部商业品牌种子 ID（仅扫描 slug 去重，不触发理化推导、风味抽取与中文排序）。
 * 供启动增量补种检查做极速短路比对。
 */
export function getBrandSeedIds(): readonly string[] {
  if (cachedBrandSeedIds === null) {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const raw of RAW_BRAND_ENTRIES) {
      if (seen.has(raw.slug)) continue;
      seen.add(raw.slug);
      ids.push(`${BRAND_ID_PREFIX}${raw.slug}`);
    }
    cachedBrandSeedIds = ids;
  }
  return cachedBrandSeedIds;
}
