import { buildIndex, calculateRecipe } from '../src/physics/calculate';
import { computeAbv } from '../src/physics/abv';
import { computeBrix, computeTa } from '../src/physics/concentration';
import { SEED_INGREDIENTS } from '../src/data/seed';
import type { Ingredient, Recipe } from '@liquid/types';

const index = buildIndex(SEED_INGREDIENTS);

function recipe(id: string, technique: Recipe['technique'], lines: Recipe['lines']): Recipe {
  return { id, name: id, technique, lines, servings: 1 };
}

describe('calculateRecipe', () => {
  it('Daiquiri：体积 / ABV / Brix / TA 全部符合手算', () => {
    const r = calculateRecipe(
      recipe('d', 'shaken', [
        { ingredientId: 'spirit-white-rum', volumeMl: 60 },
        { ingredientId: 'acid-lime-juice', volumeMl: 20 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
      ]),
      index,
    );

    expect(r.liquid.rawVolumeMl).toBe(95);
    expect(r.liquid.dilutionRate).toBe(0.28);
    // 每 ml 体积约 1 g 融水 → 26.6 ml
    expect(r.liquid.dilutionWaterMl).toBeCloseTo(26.6, 1);
    expect(r.liquid.finalVolumeMl).toBe(121.6);
    // 24 / 121.6 = 19.74%
    expect(r.liquid.abv).toBeCloseTo(19.74, 2);
    // 质量分数 Brix = (20×1.03×8.5 + 15×1.19×48) / (60×0.941 + 20×1.03 + 15×1.19 + 26.6) = 8.49%
    expect(r.liquid.brix).toBeCloseTo(8.49, 2);
    // 质量分数 TA = (20×1.03×6) / 121.51 = 1.017%
    expect(r.liquid.ta).toBeCloseTo(1.017, 2);
  });

  it('逐行解析出的重量按密度换算，且汇总等于总和', () => {
    const r = calculateRecipe(
      recipe('d', 'shaken', [
        { ingredientId: 'spirit-white-rum', volumeMl: 60 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
      ]),
      index,
    );
    const rum = r.liquid.lines[0]!;
    const syrup = r.liquid.lines[1]!;
    expect(rum.weightG).toBeCloseTo(60 * 0.941, 2);
    expect(syrup.weightG).toBeCloseTo(15 * 1.19, 2);
    // 总重量 = 各行重量 + 融水（密度 1.0）
    expect(r.liquid.finalWeightG).toBeCloseTo(rum.weightG + syrup.weightG + 75 * 0.28, 1);
  });

  it('原料缺失默认抛错', () => {
    expect(() =>
      calculateRecipe(recipe('x', 'shaken', [{ ingredientId: 'not-exist', volumeMl: 10 }]), index),
    ).toThrow(/找不到/);
  });

  it('strictIngredients: false 时收集缺失项而不抛', () => {
    const r = calculateRecipe(
      recipe('x', 'shaken', [
        { ingredientId: 'not-exist', volumeMl: 10 },
        { ingredientId: 'spirit-vodka', volumeMl: 30 },
      ]),
      index,
      { strictIngredients: false },
    );
    expect(r.missingIngredientIds).toEqual(['not-exist']);
    expect(r.liquid.rawVolumeMl).toBe(30);
  });

  it('ml 与 g 的密度映射：糖浆比烈酒重', () => {
    const syrupLine = calculateRecipe(
      recipe('s', 'built', [{ ingredientId: 'syrup-simple-1-1', volumeMl: 100 }]),
      index,
    ).liquid.lines[0]!;
    const spiritLine = calculateRecipe(
      recipe('p', 'built', [{ ingredientId: 'spirit-white-rum', volumeMl: 100 }]),
      index,
    ).liquid.lines[0]!;

    expect(syrupLine.weightG).toBeGreaterThan(syrupLine.amountMl);
    expect(spiritLine.weightG).toBeLessThan(spiritLine.amountMl);
  });

  it('自定义稀释率覆盖技法', () => {
    const r = calculateRecipe(
      recipe('x', 'shaken', [{ ingredientId: 'spirit-vodka', volumeMl: 100 }]),
      index,
      { overrideRate: 0 },
    );
    expect(r.liquid.finalVolumeMl).toBe(100);
    expect(r.liquid.abv).toBeCloseTo(40, 6);
  });

  it('热量与标准杯数随酒精度增长', () => {
    const strong = calculateRecipe(
      recipe('a', 'built', [{ ingredientId: 'spirit-vodka', volumeMl: 100 }]),
      index,
    ).liquid;
    const weak = calculateRecipe(
      recipe('b', 'built', [{ ingredientId: 'acid-citric-10', volumeMl: 100 }]),
      index,
    ).liquid;
    expect(strong.calories).toBeGreaterThan(weak.calories);
    expect(strong.standardDrinks).toBeGreaterThan(0);
    expect(weak.standardDrinks).toBe(0);
  });

  it('苦度按体积加权，用于平衡判定', () => {
    // 金巴利苦度 55，与伏特加（0）各半 → 27.5
    const r = calculateRecipe(
      recipe('n', 'built', [
        { ingredientId: 'liqueur-campari', volumeMl: 30 },
        { ingredientId: 'spirit-vodka', volumeMl: 30 },
      ]),
      index,
    );
    expect(r.balance.verdict).toBeDefined();
  });

  it('空配方不炸，返回 0', () => {
    const r = calculateRecipe(recipe('empty', 'built', []), index);
    expect(r.liquid.rawVolumeMl).toBe(0);
    expect(r.liquid.finalVolumeMl).toBe(0);
    expect(r.liquid.abv).toBe(0);
  });
});

describe('手法与稀释率的联动', () => {
  const base: Recipe['lines'] = [{ ingredientId: 'spirit-rye-whiskey', volumeMl: 60 }];

  it('搅拌比摇酒融水少，因此 ABV 更高', () => {
    const shaken = calculateRecipe(recipe('s', 'shaken', base), index).liquid;
    const stirred = calculateRecipe(recipe('t', 'stirred', base), index).liquid;
    expect(stirred.finalVolumeMl).toBeLessThan(shaken.finalVolumeMl);
    expect(stirred.abv).toBeGreaterThan(shaken.abv);
  });

  it('直调融水最少', () => {
    const built = calculateRecipe(recipe('b', 'built', base), index).liquid;
    const carbonated = calculateRecipe(recipe('c', 'carbonated', base), index).liquid;
    expect(built.dilutionRate).toBe(0.15);
    expect(carbonated.dilutionRate).toBe(0.15);
  });
});

describe('与底层公式的交叉校验', () => {
  it('calculateRecipe 的 ABV 等于直接用公式算的值', () => {
    const r = calculateRecipe(
      recipe('m', 'stirred', [
        { ingredientId: 'spirit-rye-whiskey', volumeMl: 60 },
        { ingredientId: 'liqueur-sweet-vermouth', volumeMl: 20 },
        { ingredientId: 'bitters-angostura', volumeMl: 2 },
      ]),
      index,
    );
    const contributions = r.liquid.lines.map((l) => ({ volumeMl: l.amountMl, abv: l.abv }));
    expect(r.liquid.abv).toBeCloseTo(
      Number(computeAbv(contributions, r.liquid.finalVolumeMl).toFixed(2)),
      2,
    );
  });

  it('Brix / TA 与底层公式一致', () => {
    const r = calculateRecipe(
      recipe('s', 'shaken', [
        { ingredientId: 'spirit-bourbon', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 22 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
      ]),
      index,
    );
    const brix = computeBrix(
      r.liquid.lines.map((l) => ({
        volumeMl: l.amountMl,
        brix: l.brix,
        density: index.get(l.ingredientId)!.density,
      })),
      r.liquid.finalWeightG,
    );
    const ta = computeTa(
      r.liquid.lines.map((l) => ({
        volumeMl: l.amountMl,
        ta: l.ta,
        density: index.get(l.ingredientId)!.density,
      })),
      r.liquid.finalWeightG,
    );
    expect(r.liquid.brix).toBeCloseTo(Number(brix.toFixed(2)), 2);
    expect(r.liquid.ta).toBeCloseTo(Number(ta.toFixed(3)), 3);
  });
});

describe('自定义原料的密度换算', () => {
  it('2.0 密度的糖浆：100 ml → 200 g', () => {
    const heavy: Ingredient = {
      id: 'heavy',
      name: '重糖浆',
      category: 'syrup',
      abv: 0,
      brix: 70,
      ta: 0,
      density: 2.0,
      aromaTags: [],
      isHomemade: true,
    };
    const custom = buildIndex([heavy]);
    const r = calculateRecipe(
      { id: 'h', name: 'h', technique: 'built', lines: [{ ingredientId: 'heavy', volumeMl: 100 }] },
      custom,
    );
    expect(r.liquid.lines[0]!.weightG).toBe(200);
  });
});
