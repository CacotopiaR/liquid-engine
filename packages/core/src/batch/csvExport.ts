/**
 * 标准 CSV 导出与导入解析纯函数（04-android-native.md：支持导出标准 JSON / CSV 至 Downloads/LiquidEngine/）。
 *
 * 位于 @liquid/core 保持纯 TypeScript，不依赖任何文件系统或 RN 模块。
 * 阶段四新增原料库两级分类 CSV 导出（formatIngredientsCsv）与向后兼容解析（parseIngredientsCsv）。
 */

import type { Ingredient, IngredientIndex, PrepSheet, Recipe, ResolvedLocale } from '@liquid/types';
import {
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ZH,
  isComponentCategory,
  SUBCATEGORY_LABELS_ZH,
  TECHNIQUE_LABELS_EN,
  TECHNIQUE_LABELS_ZH,
} from '@liquid/types';
import { resolveIngredientTaxonomy } from '../taxonomy/ingredientTaxonomy';

function escapeCsvCell(value: string | number | undefined): string {
  const raw = value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function row(cells: Array<string | number | undefined>): string {
  return cells.map(escapeCsvCell).join(',');
}

/** 将 Pre-batch 备料单格式化为带 UTF-8 BOM 的标准 CSV（Excel/WPS 直接打开不乱码） */
export function formatPrepSheetCsv(sheet: PrepSheet, locale: ResolvedLocale = 'zh'): string {
  const isEn = locale === 'en';
  const catLabels = isEn ? CATEGORY_LABELS_EN : CATEGORY_LABELS_ZH;
  const lines: string[] = [
    row([
      isEn ? 'Recipe' : '配方名称',
      sheet.meta.recipeName,
      isEn ? 'Target' : '目标',
      sheet.meta.targetDescription,
    ]),
    row([
      isEn ? 'Water Mode' : '水份模式',
      sheet.meta.waterHandling === 'premixed'
        ? isEn
          ? 'Pre-diluted'
          : '全预制含融水'
        : isEn
          ? 'Concentrate'
          : '无水浓缩',
      isEn ? 'Yield Loss (%)' : '损耗率(%)',
      (sheet.meta.yieldLossRate * 100).toFixed(1),
      isEn ? 'Scale Factor' : '投料倍率',
      sheet.meta.scaleFactor.toFixed(4),
    ]),
    row([
      isEn ? 'Finished ABV (%)' : '成品ABV(%)',
      sheet.finishedAbv.toFixed(2),
      isEn ? 'Finished Brix (°Bx)' : '成品Brix(°Bx)',
      sheet.finishedBrix.toFixed(2),
      isEn ? 'Finished TA (%)' : '成品TA(%)',
      sheet.finishedTa.toFixed(3),
      isEn ? 'Est. Servings' : '预计出杯',
      sheet.yieldServings.toFixed(1),
    ]),
    '',
    row(
      isEn
        ? ['Ingredient', 'Category', 'Per Drink (ml)', 'Scaled (ml)', 'Density (g/ml)', 'Weigh (g)', 'Notes']
        : ['原料名称', '类别', '单杯用量(ml)', '放大体积(ml)', '密度(g/ml)', '称重值(g)', '备注'],
    ),
    ...sheet.lines.map((l) =>
      row([
        l.name,
        l.isWater
          ? isEn
            ? 'Dilution Water'
            : '稀释水'
          : isComponentCategory(l.category)
            ? catLabels[l.category]
            : l.category,
        l.perServingMl.toFixed(2),
        l.scaledMl.toFixed(2),
        l.density.toFixed(3),
        l.weighG.toFixed(1),
        l.note ?? '',
      ]),
    ),
    '',
    row([isEn ? 'Ingredients Total (g)' : '原料总重(g)', sheet.totalIngredientG.toFixed(1)]),
    row([isEn ? 'Dilution Water (g)' : '稀释水(g)', sheet.dilutionWaterG.toFixed(1)]),
    row([isEn ? 'Total Batch Weight (g)' : '备料总重(g)', sheet.totalBatchWeightG.toFixed(1)]),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 将配方库导出为标准 CSV 备份表 */
export function formatRecipesCsv(
  recipes: readonly Recipe[],
  index: IngredientIndex,
  locale: ResolvedLocale = 'zh',
): string {
  const isEn = locale === 'en';
  const techLabels = isEn ? TECHNIQUE_LABELS_EN : TECHNIQUE_LABELS_ZH;
  const header = row(
    isEn
      ? ['Recipe ID', 'Recipe Name', 'Type', 'Technique', 'Clarification', 'Ingredients', 'Notes']
      : ['配方ID', '配方名称', '类型', '技法', '澄清工艺', '原料明细', '备注'],
  );
  const rows = recipes.map((r) => {
    const pickName = (id: string): string => {
      const ing = index.get(id);
      if (!ing) return id;
      return isEn ? (ing.nameEn?.trim() || ing.name) : ing.name;
    };
    const detail = r.isHomemadeComponent
      ? (r.prepComponents ?? [])
          .map((c) => {
            const name = pickName(c.ingredientId);
            return c.massG !== undefined ? `${name} ${c.massG}g` : `${name} ${c.volumeMl ?? 0}ml`;
          })
          .join(' / ')
      : r.lines
          .map((l) => {
            const name = pickName(l.ingredientId);
            return `${name} ${l.volumeMl}ml`;
          })
          .join(' / ');

    return row([
      r.id,
      r.name,
      r.isHomemadeComponent ? (isEn ? 'Homemade SOP' : '自制SOP') : isEn ? 'Cocktail' : '成品酒',
      techLabels[r.technique] ?? r.technique,
      r.clarificationMethod ?? '',
      detail,
      r.notes ?? '',
    ]);
  });
  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

/** 将原料库导出为标准两级分类 CSV（UTF-8 BOM，Excel / WPS 直开不乱码，不含禁止的成本字段） */
export function formatIngredientsCsv(ingredients: readonly Ingredient[]): string {
  const header = row([
    'id',
    'name',
    'nameEn',
    'category',
    'categoryZh',
    'subCategory',
    'subCategoryZh',
    'abv',
    'brix',
    'ta',
    'ph',
    'density',
    'bitterness',
    'vendor',
    'origin',
    'packSizeMl',
    'shelfLifeDays',
    'storageCondition',
    'isHomemade',
    'recipeId',
    'aromaTags',
    'notes',
  ]);

  const rows = ingredients.map((ing) => {
    const tax = resolveIngredientTaxonomy(ing);
    return row([
      ing.id,
      ing.name,
      ing.nameEn ?? '',
      tax.category,
      CATEGORY_LABELS_ZH[tax.category],
      tax.subCategory,
      SUBCATEGORY_LABELS_ZH[tax.subCategory],
      ing.abv,
      ing.brix,
      ing.ta,
      ing.ph ?? '',
      ing.density,
      ing.bitterness ?? '',
      ing.vendor ?? '',
      ing.origin ?? '',
      ing.packSizeMl ?? '',
      ing.shelfLifeDays ?? '',
      ing.storageCondition ?? '',
      ing.isHomemade ? 'true' : 'false',
      ing.recipeId ?? '',
      ing.aromaTags.join(';'),
      ing.notes ?? '',
    ]);
  });

  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

/** 轻量 RFC 4180 CSV 行解析器（支持双引号转义与引号内换行） */
function parseCsvMatrix(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      currentRow.push(cell);
      if (currentRow.some((c) => c.trim() !== '')) {
        matrix.push(currentRow);
      }
      currentRow = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  currentRow.push(cell);
  if (currentRow.some((c) => c.trim() !== '')) {
    matrix.push(currentRow);
  }
  return matrix;
}

function numOrFallback(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optionalNum(raw: string | undefined): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析原料 CSV（同时兼容新版两级分类 `category + subCategory` 与旧版单列 `category`），
 * 自动通过 `resolveIngredientTaxonomy()` 补全规范两级分类，零数据丢失。
 */
export function parseIngredientsCsv(csvText: string): Ingredient[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) return [];

  const headers = matrix[0]!.map((h) => h.trim().toLowerCase());
  const idx = (names: readonly string[]): number => {
    for (const n of names) {
      const pos = headers.indexOf(n.toLowerCase());
      if (pos >= 0) return pos;
    }
    return -1;
  };

  const iId = idx(['id', '原料id']);
  const iName = idx(['name', '名称', '原料名称']);
  const iNameEn = idx(['nameen', '英文名']);
  const iCat = idx(['category', '一级分类', '类别']);
  const iSubCat = idx(['subcategory', '二级子类', '子类']);
  const iAbv = idx(['abv', '酒精度']);
  const iBrix = idx(['brix', '糖度']);
  const iTa = idx(['ta', '总酸', '酸度']);
  const iPh = idx(['ph']);
  const iDensity = idx(['density', '密度', '比重']);
  const iBitter = idx(['bitterness', '苦度']);
  const iVendor = idx(['vendor', '品牌', '供应商']);
  const iOrigin = idx(['origin', '产地']);
  const iPack = idx(['packsizeml', '包装规格']);
  const iShelf = idx(['shelflifedays', '保质期']);
  const iStorage = idx(['storagecondition', '储存条件']);
  const iHomemade = idx(['ishomemade', '自制']);
  const iRecipeId = idx(['recipeid', '关联sop']);
  const iTags = idx(['aromatags', '风味标签']);
  const iNotes = idx(['notes', '备注']);

  const read = (r: readonly string[], col: number): string | undefined =>
    col >= 0 ? r[col]?.trim() : undefined;

  const out: Ingredient[] = [];
  for (let rIdx = 1; rIdx < matrix.length; rIdx += 1) {
    const r = matrix[rIdx]!;
    const name = read(r, iName);
    if (!name) continue;

    const id = read(r, iId) || `csv-ing-${rIdx}`;
    const nameEn = read(r, iNameEn);
    const rawCat = read(r, iCat);
    const rawSub = read(r, iSubCat);
    const abv = numOrFallback(read(r, iAbv), 0);
    const brix = numOrFallback(read(r, iBrix), 0);
    const ta = numOrFallback(read(r, iTa), 0);
    const ph = optionalNum(read(r, iPh));
    const density = numOrFallback(read(r, iDensity), 1);
    const bitterness = optionalNum(read(r, iBitter));
    const vendor = read(r, iVendor);
    const origin = read(r, iOrigin);
    const packSizeMl = optionalNum(read(r, iPack));
    const shelfLifeDays = optionalNum(read(r, iShelf));
    const storageCondition = read(r, iStorage);
    const homemadeStr = (read(r, iHomemade) ?? '').toLowerCase();
    const isHomemade = homemadeStr === 'true' || homemadeStr === '1' || homemadeStr === '是';
    const recipeId = read(r, iRecipeId);
    const tagsRaw = read(r, iTags);
    const aromaTags = tagsRaw
      ? tagsRaw
          .split(/[;|,]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const notes = read(r, iNotes);

    const tax = resolveIngredientTaxonomy({
      id,
      name,
      ...(nameEn ? { nameEn } : {}),
      ...(rawCat ? { category: rawCat } : {}),
      ...(rawSub ? { subCategory: rawSub } : {}),
      abv,
      brix,
      ta,
      isHomemade,
      ...(recipeId ? { recipeId } : {}),
    });

    out.push({
      id,
      name,
      ...(nameEn ? { nameEn } : {}),
      category: tax.category,
      subCategory: tax.subCategory,
      abv,
      brix,
      ta,
      density,
      aromaTags,
      isHomemade,
      ...(recipeId ? { recipeId } : {}),
      ...(ph !== undefined ? { ph } : {}),
      ...(bitterness !== undefined ? { bitterness } : {}),
      ...(vendor ? { vendor } : {}),
      ...(origin ? { origin } : {}),
      ...(packSizeMl !== undefined ? { packSizeMl } : {}),
      ...(shelfLifeDays !== undefined ? { shelfLifeDays } : {}),
      ...(storageCondition ? { storageCondition } : {}),
      ...(notes ? { notes } : {}),
    });
  }

  return out;
}
