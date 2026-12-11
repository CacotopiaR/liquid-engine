import { buildIndex } from '../src/physics/calculate';
import { SEED_INGREDIENTS } from '../src/data/seed';
import { YIELD_LOSS_PRESETS, generatePrepSheet } from '../src/batch/prepSheet';
import type { Recipe } from '@liquid/types';

const index = buildIndex(SEED_INGREDIENTS);

const daiquiri: Recipe = {
  id: 'recipe-daiquiri',
  name: 'Daiquiri',
  technique: 'shaken',
  servings: 1,
  glasswareMl: 120,
  lines: [
    { ingredientId: 'spirit-white-rum', volumeMl: 60 },
    { ingredientId: 'acid-lime-juice', volumeMl: 20 },
    { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
  ],
};

describe('generatePrepSheet —— 结构完整性', () => {
  it('生成的单子包含元数据、行与 SOP', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    expect(sheet.meta.recipeName).toBe('Daiquiri');
    expect(sheet.meta.servings).toBe(20);
    expect(sheet.lines.length).toBeGreaterThan(0);
    expect(sheet.instructions.length).toBeGreaterThanOrEqual(3);
    expect(sheet.meta.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('目标杯数模式下 targetDescription 写明杯数与单杯体积', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 50 } });
    expect(sheet.meta.targetDescription).toContain('50 杯');
    expect(sheet.meta.targetDescription).toContain('122'); // 121.6 取整
  });

  it('目标容量模式下 targetDescription 用升', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'volume', totalVolumeMl: 5000 } });
    expect(sheet.meta.targetDescription).toContain('5 L');
  });

  it('技法被翻译成中文', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 10 } });
    expect(sheet.meta.technique).toContain('摇酒');
  });
});

describe('generatePrepSheet —— 损耗与克重', () => {
  it('奶洗 15% 损耗时，投料按 1.1765 倍放大', () => {
    const clean = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    const washed = generatePrepSheet(daiquiri, index, {
      target: { kind: 'servings', servings: 20 },
      yieldLossRate: YIELD_LOSS_PRESETS.milkWash,
    });

    expect(washed.meta.scaleFactor).toBeCloseTo(1 / 0.85, 3);
    expect(washed.totalIngredientG).toBeGreaterThan(clean.totalIngredientG);
    expect(washed.totalIngredientG / clean.totalIngredientG).toBeCloseTo(1 / 0.85, 2);
  });

  it('每行称重值是克，且能拍到一位小数', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    for (const line of sheet.lines) {
      expect(Number.isFinite(line.weighG)).toBe(true);
      expect(line.weighG).toBe(Math.round(line.weighG * 10) / 10);
    }
  });

  it('20 杯 Daiquiri 的朗姆称重 ≈ 60×20×0.941 = 1129.2 g', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    const rum = sheet.lines.find((l) => l.ingredientId === 'spirit-white-rum')!;
    expect(rum.weighG).toBeCloseTo(1129.2, 0);
  });

  it('损耗下的称重 = 原始重量 × 投料倍率', () => {
    const sheet = generatePrepSheet(daiquiri, index, {
      target: { kind: 'servings', servings: 20 },
      yieldLossRate: 0.15,
    });
    const rum = sheet.lines.find((l) => l.ingredientId === 'spirit-white-rum')!;
    expect(rum.weighG).toBeCloseTo(60 * 20 * (1 / 0.85) * 0.941, 0);
  });
});

describe('generatePrepSheet —— 水份处理选项', () => {
  it('选项 A：备料单里出现一行「稀释水」', () => {
    const sheet = generatePrepSheet(daiquiri, index, {
      target: { kind: 'servings', servings: 20 },
      waterHandling: 'premixed',
    });
    const water = sheet.lines.find((l) => l.isWater);
    expect(water).toBeDefined();
    expect(water!.name).toContain('稀释水');
    expect(sheet.dilutionWaterG).toBeGreaterThan(0);
  });

  it('选项 B：没有水行，且 SOP 提示现场摇酒', () => {
    const sheet = generatePrepSheet(daiquiri, index, {
      target: { kind: 'servings', servings: 20 },
      waterHandling: 'concentrate',
    });
    expect(sheet.lines.some((l) => l.isWater)).toBe(false);
    expect(sheet.dilutionWaterG).toBe(0);
    expect(sheet.instructions.join('\n')).toContain('浓缩');
  });

  it('选项 B 的成品 ABV 高于选项 A', () => {
    const a = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    const b = generatePrepSheet(daiquiri, index, {
      target: { kind: 'servings', servings: 20 },
      waterHandling: 'concentrate',
    });
    expect(b.finishedAbv).toBeGreaterThan(a.finishedAbv);
  });

  it('选项 A 的 SOP 明确要求冷藏直倒', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    expect(sheet.instructions.join('\n')).toContain('直倒');
  });
});

describe('generatePrepSheet —— 边界', () => {
  it('1 杯也能生成单子', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 1 } });
    expect(sheet.meta.servings).toBe(1);
    expect(sheet.totalIngredientG).toBeGreaterThan(0);
  });

  it('按容量目标时杯数是小数，不取整（保留精度）', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'volume', totalVolumeMl: 1000 } });
    expect(sheet.meta.servings).toBeCloseTo(1000 / 121.6, 1);
    expect(Number.isInteger(sheet.meta.servings)).toBe(false);
  });

  it('备料总重量 = 原料总重 + 稀释水重', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    expect(sheet.totalBatchWeightG).toBeCloseTo(sheet.totalIngredientG + sheet.dilutionWaterG, 0);
  });

  it('每一行都带 ingredientId 与名称，能直接打印', () => {
    const sheet = generatePrepSheet(daiquiri, index, { target: { kind: 'servings', servings: 20 } });
    for (const line of sheet.lines) {
      expect(line.ingredientId.length).toBeGreaterThan(0);
      expect(line.name.length).toBeGreaterThan(0);
      expect(line.category.length).toBeGreaterThan(0);
    }
  });
});

describe('YIELD_LOSS_PRESETS', () => {
  it('奶洗 15% 与规范一致', () => {
    expect(YIELD_LOSS_PRESETS.milkWash).toBe(0.15);
  });
  it('所有预设都在合法区间', () => {
    for (const v of Object.values(YIELD_LOSS_PRESETS)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
