import { buildIndex } from '../src/physics/calculate';
import { SEED_INGREDIENTS } from '../src/data/seed';
import { MAX_YIELD_LOSS, batchConcentration, scaleRecipe, scaleToVolume } from '../src/batch/scale';
import type { Recipe } from '@liquid/types';

const index = buildIndex(SEED_INGREDIENTS);

const daiquiri: Recipe = {
  id: 'recipe-daiquiri',
  name: 'Daiquiri',
  technique: 'shaken',
  servings: 1,
  lines: [
    { ingredientId: 'spirit-white-rum', volumeMl: 60 },
    { ingredientId: 'acid-lime-juice', volumeMl: 20 },
    { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
  ],
};

describe('scaleRecipe —— 放大倍率与损耗', () => {
  it('无损耗时 scaleFactor = 1', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    expect(r.scaleFactor).toBe(1);
    // 不能直接拿 950 ml 当克：三行密度都 ≠ 1
    // 600×0.941 + 200×1.03 + 150×1.19 = 564.6 + 206 + 178.5 = 949.1 g
    expect(r.totalIngredientG).toBeCloseTo(949.1, 1);
  });

  it('15% 损耗 → 投料倍率 1 / 0.85 = 1.1765', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10, yieldLossRate: 0.15 });
    expect(r.scaleFactor).toBeCloseTo(1 / 0.85, 3);
    // 每行放大 1.1765 倍
    const rum = r.amounts.find((a) => a.ingredientId === 'spirit-white-rum')!;
    expect(rum.scaledMl).toBeCloseTo(60 * 10 * (1 / 0.85), 1);
  });

  it('损耗率越高，投料越多', () => {
    const low = scaleRecipe(daiquiri, index, { servings: 10, yieldLossRate: 0 });
    const high = scaleRecipe(daiquiri, index, { servings: 10, yieldLossRate: 0.3 });
    expect(high.totalIngredientG).toBeGreaterThan(low.totalIngredientG);
  });

  it('0 杯抛错', () => {
    expect(() => scaleRecipe(daiquiri, index, { servings: 0 })).toThrow(RangeError);
  });

  it('负杯数抛错', () => {
    expect(() => scaleRecipe(daiquiri, index, { servings: -5 })).toThrow(RangeError);
  });

  it('损耗率超过上限抛错', () => {
    expect(() =>
      scaleRecipe(daiquiri, index, { servings: 10, yieldLossRate: MAX_YIELD_LOSS + 0.01 }),
    ).toThrow(RangeError);
  });

  it('损耗率 100% 被挡住（否则除零）', () => {
    expect(() => scaleRecipe(daiquiri, index, { servings: 10, yieldLossRate: 1 })).toThrow(RangeError);
  });
});

describe('scaleRecipe —— 克重换算（ml × density = g）', () => {
  it('每行 weighG 等于 scaledG（保留 1 位）', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    for (const a of r.amounts) {
      expect(a.weighG).toBeCloseTo(a.scaledG, 1);
    }
  });

  it('朗姆 60 ml × 10 杯 = 600 ml × 0.941 = 564.6 g', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    const rum = r.amounts.find((a) => a.ingredientId === 'spirit-white-rum')!;
    expect(rum.scaledMl).toBe(600);
    expect(rum.scaledG).toBeCloseTo(564.6, 1);
    expect(rum.weighG).toBeCloseTo(564.6, 0);
  });

  it('糖浆 15 ml × 10 = 150 ml × 1.19 = 178.5 g', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    const syrup = r.amounts.find((a) => a.ingredientId === 'syrup-simple-1-1')!;
    expect(syrup.scaledG).toBeCloseTo(150 * 1.19, 1);
  });

  it('总重量等于各行之和（+ 水，若含）', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'concentrate' });
    const sum = r.amounts.reduce((s, a) => s + a.scaledG, 0);
    expect(r.totalIngredientG).toBeCloseTo(sum, 0);
    expect(r.totalBatchWeightG).toBeCloseTo(r.totalIngredientG + r.dilutionWaterG, 0);
  });

  it('密度不同 → 相同 ml 给出不同 g', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    const rum = r.amounts.find((a) => a.ingredientId === 'spirit-white-rum')!;
    const syrup = r.amounts.find((a) => a.ingredientId === 'syrup-simple-1-1')!;
    // 每 100 ml：朗姆 94.1 g，糖浆 119 g
    expect(syrup.scaledG / syrup.scaledMl).toBeGreaterThan(rum.scaledG / rum.scaledMl);
  });
});

describe('scaleRecipe —— 水份处理 A / B', () => {
  it('选项 A（premixed）把稀释水计入备料单', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'premixed' });
    expect(r.dilutionWaterG).toBeGreaterThan(0);
    const water = r.amounts.find((a) => a.isWater);
    expect(water).toBeDefined();
    expect(water!.weighG).toBeCloseTo(r.dilutionWaterG, 0);
  });

  it('选项 B（concentrate）不加水，且单杯体积按原液算', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'concentrate' });
    expect(r.dilutionWaterG).toBe(0);
    expect(r.amounts.some((a) => a.isWater)).toBe(false);
    expect(r.servingVolumeMl).toBe(95);
  });

  it('选项 A 的单杯体积大于选项 B（多出融水）', () => {
    const a = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'premixed' });
    const b = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'concentrate' });
    expect(a.servingVolumeMl).toBeCloseTo(121.6, 1);
    expect(b.servingVolumeMl).toBe(95);
    expect(a.servingVolumeMl).toBeGreaterThan(b.servingVolumeMl);
  });

  it('选项 A 的目标总量 = 单杯成品体积 × 杯数', () => {
    const r = scaleRecipe(daiquiri, index, { servings: 10 });
    expect(r.targetVolumeMl).toBeCloseTo(121.6 * 10, 1);
  });

  it('稀释水同样按损耗放大（水也会被滤渣带走）', () => {
    const noLoss = scaleRecipe(daiquiri, index, { servings: 10, waterHandling: 'premixed' });
    const withLoss = scaleRecipe(daiquiri, index, {
      servings: 10,
      waterHandling: 'premixed',
      yieldLossRate: 0.15,
    });
    expect(withLoss.dilutionWaterG).toBeGreaterThan(noLoss.dilutionWaterG);
    expect(withLoss.dilutionWaterG / noLoss.dilutionWaterG).toBeCloseTo(1 / 0.85, 2);
  });
});

describe('scaleToVolume', () => {
  it('要 5 L 成品 → 杯数 = 5000 / 121.6', () => {
    const r = scaleToVolume(daiquiri, index, 5000);
    expect(r.servings).toBeCloseTo(5000 / 121.6, 2);
    expect(r.targetVolumeMl).toBeCloseTo(5000, 1);
  });

  it('5 L 成品的投料总量按体积比例放大', () => {
    const r = scaleToVolume(daiquiri, index, 5000);
    const rum = r.amounts.find((a) => a.ingredientId === 'spirit-white-rum')!;
    // 60 ml/杯 × (5000/121.6) 杯
    expect(rum.scaledMl).toBeCloseTo(60 * (5000 / 121.6), 0);
  });

  it('浓缩模式下 5 L 指浓缩液体积', () => {
    const r = scaleToVolume(daiquiri, index, 5000, { waterHandling: 'concentrate' });
    expect(r.servings).toBeCloseTo(5000 / 95, 2);
  });

  it('带损耗时目标体积不变，但投料变多', () => {
    const clean = scaleToVolume(daiquiri, index, 5000);
    const lossy = scaleToVolume(daiquiri, index, 5000, { yieldLossRate: 0.15 });
    expect(lossy.targetVolumeMl).toBeCloseTo(clean.targetVolumeMl, 1);
    expect(lossy.totalIngredientG).toBeGreaterThan(clean.totalIngredientG);
  });

  it('空配方按体积放大抛错', () => {
    const empty: Recipe = { id: 'e', name: 'e', technique: 'built', lines: [], servings: 1 };
    expect(() => scaleToVolume(empty, index, 1000)).toThrow(RangeError);
  });
});

describe('batchConcentration', () => {
  it('premixed 时 ABV 是成品浓度', () => {
    const c = batchConcentration(daiquiri, index, 'premixed');
    expect(c.abv).toBeCloseTo(19.74, 1);
  });

  it('concentrate 时 ABV 更高（没被水稀释）', () => {
    const premixed = batchConcentration(daiquiri, index, 'premixed');
    const concentrate = batchConcentration(daiquiri, index, 'concentrate');
    expect(concentrate.abv).toBeGreaterThan(premixed.abv);
    // 24 / 95 = 25.26%
    expect(concentrate.abv).toBeCloseTo(25.26, 1);
  });

  it('两种模式的 Brix 都随稀释下降', () => {
    const premixed = batchConcentration(daiquiri, index, 'premixed');
    const concentrate = batchConcentration(daiquiri, index, 'concentrate');
    expect(concentrate.brix).toBeGreaterThan(premixed.brix);
  });
});
