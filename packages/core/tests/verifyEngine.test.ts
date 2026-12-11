/**
 * 调酒算法与理化引擎黄金基准误差测试集（对应 .agent/workflows/verify-engine.md）。
 *
 * 覆盖四项必过黄金关卡（误差 ≤ ±0.1%）+ 高酒精度收缩 + 基酒整瓶反推 + CSV 导出。
 */

import type { Ingredient, Recipe } from '@liquid/types';
import {
  buildIndex,
  calculateRecipe,
  computeEthanolWaterContraction,
  detectCurdlingRisk,
  formatPrepSheetCsv,
  generatePrepSheet,
  scaleToBottles,
} from '../src';

const GOLDEN_INGREDIENTS: readonly Ingredient[] = [
  {
    id: 'golden-gin',
    name: '伦敦干金酒（基准 40%）',
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.941,
    aromaTags: ['terpinene', 'limonene'],
    isHomemade: false,
  },
  {
    id: 'golden-sweet-vermouth',
    name: '甜味美思（基准 16% / 14°Bx）',
    category: 'liqueur',
    abv: 16,
    brix: 14,
    ta: 0.5,
    density: 1.02,
    aromaTags: ['vanillin', 'bitter_herbal'],
    isHomemade: false,
  },
  {
    id: 'golden-campari',
    name: '金巴利（基准 25% / 24°Bx）',
    category: 'liqueur',
    abv: 25,
    brix: 24,
    ta: 0.1,
    density: 1.04,
    bitterness: 55,
    aromaTags: ['bitter_herbal', 'limonene'],
    isHomemade: false,
  },
  {
    id: 'golden-white-rum',
    name: '白朗姆（基准 40%）',
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.941,
    aromaTags: ['tropical', 'vanillin'],
    isHomemade: false,
  },
  {
    id: 'golden-lime-juice',
    name: '新鲜青柠汁（基准 6.0% TA / 8°Bx）',
    category: 'acid_solution',
    abv: 0,
    brix: 8.0,
    ta: 6.0,
    ph: 2.3,
    density: 1.03,
    aromaTags: ['limonene', 'citral'],
    isHomemade: false,
  },
  {
    id: 'golden-rich-syrup',
    name: '2:1 富糖浆（基准 66.7°Bx / ρ=1.33）',
    category: 'syrup',
    abv: 0,
    brix: 66.7,
    ta: 0,
    density: 1.33,
    aromaTags: ['caramel'],
    isHomemade: true,
  },
  {
    id: 'golden-whole-milk',
    name: '未澄清全脂牛奶',
    nameEn: 'Whole Milk',
    category: 'dairy',
    abv: 0,
    brix: 4.8,
    ta: 0.16,
    ph: 6.7,
    density: 1.03,
    aromaTags: ['dairy'],
    allergens: ['dairy'],
    isUnclarifiedDairy: true,
    isHomemade: false,
  },
  {
    id: 'golden-lemon-juice',
    name: '鲜柠檬汁',
    nameEn: 'Fresh Lemon Juice',
    category: 'acid_solution',
    abv: 0,
    brix: 8.0,
    ta: 5.5,
    ph: 2.2,
    density: 1.03,
    aromaTags: ['limonene', 'citral'],
    isHomemade: false,
  },
  {
    id: 'golden-neutral-95',
    name: '95% 中性谷物烈酒',
    category: 'spirit',
    abv: 95,
    brix: 0,
    ta: 0,
    density: 0.816,
    aromaTags: [],
    isHomemade: false,
  },
];

const index = buildIndex(GOLDEN_INGREDIENTS);

function expectWithinRelativeTolerance(actual: number, expected: number, relTolerance = 0.001): void {
  const diff = Math.abs(actual - expected);
  const maxErr = Math.max(Math.abs(expected) * relTolerance, 0.01);
  expect(diff).toBeLessThanOrEqual(maxErr);
}

describe('/verify-engine 黄金基准校验', () => {
  it('关卡 2.1：经典 Stir 鸡尾酒（Negroni 基准，20% 稀释）误差 ≤ ±0.1%', () => {
    const negroni: Recipe = {
      id: 'golden-negroni',
      name: 'Negroni Golden',
      technique: 'stirred',
      lines: [
        { ingredientId: 'golden-gin', volumeMl: 30 },
        { ingredientId: 'golden-sweet-vermouth', volumeMl: 30 },
        { ingredientId: 'golden-campari', volumeMl: 30 },
      ],
    };

    const r = calculateRecipe(negroni, index, { overrideRate: 0.2 });

    // 原液 90ml，稀释水 18ml，名义总容量 108ml，乙醇-水体积收缩修正后约 107.99ml
    // 总质量 = 30*0.941 + 30*1.02 + 30*1.04 + 18 = 108.03g
    // 糖重 = 30*1.02*0.14 + 30*1.04*0.24 = 4.284 + 7.488 = 11.772g -> Brix = 10.90°Bx
    expect(r.liquid.rawVolumeMl).toBe(90);
    expect(r.liquid.dilutionWaterMl).toBe(18);
    expect(r.liquid.volumeContractionFactor).toBeLessThanOrEqual(1);
    expectWithinRelativeTolerance(r.liquid.finalVolumeMl, 108.0, 0.001);
    expectWithinRelativeTolerance(r.liquid.abv, 22.5, 0.001);
    expectWithinRelativeTolerance(r.liquid.brix, 10.9, 0.001);
    expect(r.liquid.curdlingRisk).toBe(false);
  });

  it('关卡 2.2：经典 Shake 酸甜平衡型（Daiquiri 基准，2:1 富糖浆密度 1.33，28% 稀释）质量分数误差 ≤ ±0.1%', () => {
    const daiquiri: Recipe = {
      id: 'golden-daiquiri',
      name: 'Daiquiri Golden',
      technique: 'shaken',
      lines: [
        { ingredientId: 'golden-white-rum', volumeMl: 60 },
        { ingredientId: 'golden-lime-juice', volumeMl: 25 },
        { ingredientId: 'golden-rich-syrup', volumeMl: 15 },
      ],
    };

    const r = calculateRecipe(daiquiri, index, { overrideRate: 0.28 });

    // 纯酒精 = 24ml / 128ml = 18.75% ABV（<=20%，无收缩修正）
    // 总质量 = 60*0.941 + 25*1.03 + 15*1.33 + 28.0 = 56.46 + 25.75 + 19.95 + 28.0 = 130.16g
    // 糖质量 = 25.75*0.08 + 19.95*0.667 = 2.06 + 13.30665 = 15.36665g -> 11.81°Bx
    // 酸质量 = 25.75*0.06 = 1.545g -> 1.187% TA
    // 糖酸比 = 11.81 / 1.187 = 9.95
    expect(r.liquid.finalVolumeMl).toBe(128);
    expect(r.liquid.volumeContractionFactor).toBe(1);
    expectWithinRelativeTolerance(r.liquid.abv, 18.75, 0.001);
    expectWithinRelativeTolerance(r.liquid.finalWeightG, 130.16, 0.001);
    expectWithinRelativeTolerance(r.liquid.brix, 11.81, 0.001);
    expectWithinRelativeTolerance(r.liquid.ta, 1.187, 0.001);
    expectWithinRelativeTolerance(r.balance.sugarAcidRatio, 9.95, 0.005);
  });

  it('高酒精度混合（95% 中性烈酒 + 稀释水）显著触发乙醇-水体积收缩修正', () => {
    const contraction = computeEthanolWaterContraction([{ volumeMl: 50, abv: 95 }], 100);
    // 实验室 95% 乙醇 + 水 1:1 混合至 ~47.5% ABV 收缩约 3.2%
    expect(contraction.contractionFactor).toBeLessThan(0.98);
    expect(contraction.contractionFactor).toBeGreaterThan(0.95);
    expect(contraction.contractedVolumeMl).toBeLessThan(100);
  });

  it('关卡 2.3：5L 级 Pre-batch 批量反推与 3% 过滤损耗模型精确匹配', () => {
    const daiquiri: Recipe = {
      id: 'golden-daiquiri',
      name: 'Daiquiri Golden',
      technique: 'shaken',
      lines: [
        { ingredientId: 'golden-white-rum', volumeMl: 60 },
        { ingredientId: 'golden-lime-juice', volumeMl: 25 },
        { ingredientId: 'golden-rich-syrup', volumeMl: 15 },
      ],
    };

    const sheet = generatePrepSheet(daiquiri, index, {
      target: { kind: 'volume', totalVolumeMl: 5000 },
      yieldLossRate: 0.03,
      waterHandling: 'premixed',
      overrideDilution: 0.28,
    });

    // 目标 5000ml / 128ml = 39.0625 杯；投料倍率 = 1 / 0.97 = 1.030928
    // 单杯总重 130.16g -> 净重 5084.375g -> 含3%损耗应称 5241.6g
    const expectedTotalBatchG = (5000 / 128) * 130.16 * (1 / 0.97);
    expectWithinRelativeTolerance(sheet.totalBatchWeightG, expectedTotalBatchG, 0.001);
    expectWithinRelativeTolerance(
      sheet.totalIngredientG + sheet.dilutionWaterG,
      sheet.totalBatchWeightG,
      0.001,
    );
    expect(sheet.meta.yieldLossRate).toBe(0.03);
    expect(sheet.dilutionWaterG).toBeGreaterThan(0);

    // CSV 导出包含关键头与总重
    const csv = formatPrepSheetCsv(sheet);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Daiquiri Golden');
    expect(csv).toContain('备料总重(g)');
  });

  it('关卡 2.3b：按核心基酒整瓶数量（2 × 700ml）反推零剩酒', () => {
    const negroni: Recipe = {
      id: 'golden-negroni',
      name: 'Negroni Golden',
      technique: 'stirred',
      lines: [
        { ingredientId: 'golden-gin', volumeMl: 30 },
        { ingredientId: 'golden-sweet-vermouth', volumeMl: 30 },
        { ingredientId: 'golden-campari', volumeMl: 30 },
      ],
    };

    const scaled = scaleToBottles(
      negroni,
      index,
      { ingredientId: 'golden-gin', bottleCount: 2, bottleSizeMl: 700 },
      { yieldLossRate: 0.05, waterHandling: 'premixed', overrideDilution: 0.2 },
    );

    const ginRow = scaled.amounts.find((a) => a.ingredientId === 'golden-gin')!;
    // 2 瓶 × 700ml = 1400ml 精准耗尽
    expect(ginRow.scaledMl).toBeCloseTo(1400, 1);
    // 扣除 5% 损耗后的实际可出杯数 = 1400 * 0.95 / 30 = 44.33 杯
    expect(scaled.servings).toBeCloseTo((1400 * 0.95) / 30, 2);

    const sheet = generatePrepSheet(negroni, index, {
      target: { kind: 'bottle', ingredientId: 'golden-gin', bottleCount: 2, bottleSizeMl: 700 },
      yieldLossRate: 0.05,
      waterHandling: 'premixed',
      overrideDilution: 0.2,
    });
    expect(sheet.meta.targetDescription).toContain('2 瓶 × 700 ml');
  });

  it('关卡 2.4：感官冲突拦截（未澄清全脂牛奶 + 鲜柠檬汁 -> curdlingRisk: true；奶洗澄清 -> false）', () => {
    const unsafeDrink: Recipe = {
      id: 'milk-acid-clash',
      name: '未澄清牛奶酸饮',
      technique: 'shaken',
      lines: [
        { ingredientId: 'golden-white-rum', volumeMl: 45 },
        { ingredientId: 'golden-lemon-juice', volumeMl: 25 },
        { ingredientId: 'golden-whole-milk', volumeMl: 30 },
      ],
    };

    const unsafeRes = calculateRecipe(unsafeDrink, index);
    expect(unsafeRes.liquid.curdlingRisk).toBe(true);
    expect(unsafeRes.liquid.curdlingReason).toContain('感官絮凝警告');

    const milkWashDrink: Recipe = {
      ...unsafeDrink,
      id: 'milk-wash-clarified',
      clarificationMethod: 'clarification_milk',
    };
    const safeRes = calculateRecipe(milkWashDrink, index);
    expect(safeRes.liquid.curdlingRisk).toBe(false);
    expect(detectCurdlingRisk(milkWashDrink, index).curdlingRisk).toBe(false);
  });
});
