/**
 * 标准 CSV 导出纯函数（04-android-native.md：支持导出标准 JSON / CSV 至 Downloads/LiquidEngine/）。
 *
 * 位于 @liquid/core 保持纯 TypeScript，不依赖任何文件系统或 RN 模块。
 */

import type { IngredientIndex, PrepSheet, Recipe } from '@liquid/types';
import { TECHNIQUE_LABELS_ZH } from '@liquid/types';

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
export function formatPrepSheetCsv(sheet: PrepSheet): string {
  const lines: string[] = [
    row(['配方名称', sheet.meta.recipeName, '目标', sheet.meta.targetDescription]),
    row([
      '水份模式',
      sheet.meta.waterHandling === 'premixed' ? '全预制含融水' : '无水浓缩',
      '损耗率(%)',
      (sheet.meta.yieldLossRate * 100).toFixed(1),
      '投料倍率',
      sheet.meta.scaleFactor.toFixed(4),
    ]),
    row([
      '成品ABV(%)',
      sheet.finishedAbv.toFixed(2),
      '成品Brix(°Bx)',
      sheet.finishedBrix.toFixed(2),
      '成品TA(%)',
      sheet.finishedTa.toFixed(3),
      '预计出杯',
      sheet.yieldServings.toFixed(1),
    ]),
    '',
    row(['原料名称', '类别', '单杯用量(ml)', '放大体积(ml)', '密度(g/ml)', '称重值(g)', '备注']),
    ...sheet.lines.map((l) =>
      row([
        l.name,
        l.isWater ? '稀释水' : l.category,
        l.perServingMl.toFixed(2),
        l.scaledMl.toFixed(2),
        l.density.toFixed(3),
        l.weighG.toFixed(1),
        l.note ?? '',
      ]),
    ),
    '',
    row(['原料总重(g)', sheet.totalIngredientG.toFixed(1)]),
    row(['稀释水(g)', sheet.dilutionWaterG.toFixed(1)]),
    row(['备料总重(g)', sheet.totalBatchWeightG.toFixed(1)]),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 将配方库导出为标准 CSV 备份表 */
export function formatRecipesCsv(recipes: readonly Recipe[], index: IngredientIndex): string {
  const header = row([
    '配方ID',
    '配方名称',
    '类型',
    '技法',
    '澄清工艺',
    '原料明细',
    '备注',
  ]);
  const rows = recipes.map((r) => {
    const detail = r.isHomemadeComponent
      ? (r.prepComponents ?? [])
          .map((c) => {
            const name = index.get(c.ingredientId)?.name ?? c.ingredientId;
            return c.massG !== undefined ? `${name} ${c.massG}g` : `${name} ${c.volumeMl ?? 0}ml`;
          })
          .join(' / ')
      : r.lines
          .map((l) => {
            const name = index.get(l.ingredientId)?.name ?? l.ingredientId;
            return `${name} ${l.volumeMl}ml`;
          })
          .join(' / ');

    return row([
      r.id,
      r.name,
      r.isHomemadeComponent ? '自制SOP' : '成品酒',
      TECHNIQUE_LABELS_ZH[r.technique] ?? r.technique,
      r.clarificationMethod ?? '',
      detail,
      r.notes ?? '',
    ]);
  });
  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}
