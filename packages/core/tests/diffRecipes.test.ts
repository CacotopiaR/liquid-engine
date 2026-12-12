import type { Ingredient, Recipe } from '@liquid/types';
import { buildIndex, calculateRecipe } from '../src/physics/calculate';
import { diffRecipes } from '../src/diff/diffRecipes';
import { SEED_INGREDIENTS } from '../src/data/seed';

const INDEX = buildIndex(SEED_INGREDIENTS);

const DAIQUIRI_CLASSIC: Recipe = {
  id: 'recipe-daiquiri-classic',
  familyId: 'fam-daiquiri',
  parentRecipeId: null,
  versionLabel: '经典版',
  variantType: 'classic',
  isCanonical: true,
  name: 'Daiquiri 大吉利',
  technique: 'shaken',
  glassware: 'Coupe',
  glasswareMl: 120,
  iceType: '标准方冰',
  lines: [
    { ingredientId: 'spirit-white-rum', volumeMl: 60 },
    { ingredientId: 'acid-lime-juice', volumeMl: 20 },
    { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
  ],
  aromaTags: ['tropical', 'limonene'],
};

const DAIQUIRI_HOUSE: Recipe = {
  id: 'recipe-daiquiri-house',
  familyId: 'fam-daiquiri',
  parentRecipeId: 'recipe-daiquiri-classic',
  versionLabel: 'House v2',
  variantType: 'house',
  isCanonical: false,
  name: 'Daiquiri 大吉利',
  technique: 'shaken',
  glassware: 'Nick & Nora',
  glasswareMl: 140,
  iceType: '老冰块',
  lines: [
    { ingredientId: 'spirit-white-rum', volumeMl: 50, note: '轻盈底酒' },
    { ingredientId: 'acid-lime-juice', volumeMl: 25 },
    { ingredientId: 'syrup-lemongrass', volumeMl: 15 },
    { ingredientId: 'modifier-saline-20', volumeMl: 2, note: '2 dash' },
  ],
  aromaTags: ['limonene', 'citral'],
};

describe('diffRecipes —— 双版本配方理化 Diff 引擎', () => {
  it('相同配方对比：无任何变更，理化差值均为 0', () => {
    const res = diffRecipes(DAIQUIRI_CLASSIC, DAIQUIRI_CLASSIC, { ingredientIndex: INDEX });
    expect(res.hasChanges).toBe(false);
    expect(res.sameFamily).toBe(true);
    expect(res.lineSummary).toEqual({ added: 0, removed: 0, changed: 0, unchanged: 3 });
    expect(res.technique.changed).toBe(false);
    expect(res.glassware.changed).toBe(false);
    expect(res.sop.changed).toBe(false);
    expect(res.metrics).not.toBeNull();
    expect(res.metrics!.abv.delta).toBe(0);
    expect(res.metrics!.brix.delta).toBe(0);
    expect(res.metrics!.ta.delta).toBe(0);
    expect(res.metrics!.finalVolumeMl.delta).toBe(0);
  });

  it('精准输出原料新增、删除、用量差值与变化百分比，以及杯型与风味标签变更', () => {
    const res = diffRecipes(DAIQUIRI_CLASSIC, DAIQUIRI_HOUSE, { ingredientIndex: INDEX });
    expect(res.hasChanges).toBe(true);
    expect(res.sameFamily).toBe(true);
    expect(res.baseVersionLabel).toBe('经典版');
    expect(res.targetVersionLabel).toBe('House v2');

    // 白朗姆 60 -> 50 (-10ml, -16.7%, note changed)
    // 青柠汁 20 -> 25 (+5ml, +25%)
    // 简单糖浆 15 -> 0 (removed)
    // 香茅糖浆 0 -> 15 (added)
    // 盐水 0 -> 2 (added)
    expect(res.lineSummary).toEqual({ added: 2, removed: 1, changed: 2, unchanged: 0 });

    const rum = res.lines.find((l) => l.ingredientId === 'spirit-white-rum')!;
    expect(rum.kind).toBe('changed');
    expect(rum.deltaVolumeMl).toBe(-10);
    expect(rum.deltaPercent).toBe(-16.7);
    expect(rum.noteChanged).toBe(true);
    expect(rum.name).toContain('白朗姆');

    const lime = res.lines.find((l) => l.ingredientId === 'acid-lime-juice')!;
    expect(lime.kind).toBe('changed');
    expect(lime.deltaVolumeMl).toBe(5);
    expect(lime.deltaPercent).toBe(25);

    const simple = res.lines.find((l) => l.ingredientId === 'syrup-simple-1-1')!;
    expect(simple.kind).toBe('removed');
    expect(simple.baseVolumeMl).toBe(15);
    expect(simple.targetVolumeMl).toBe(0);
    expect(simple.deltaVolumeMl).toBe(-15);

    const saline = res.lines.find((l) => l.ingredientId === 'modifier-saline-20')!;
    expect(saline.kind).toBe('added');
    expect(saline.baseVolumeMl).toBe(0);
    expect(saline.targetVolumeMl).toBe(2);
    expect(saline.deltaVolumeMl).toBe(2);
    expect(saline.deltaPercent).toBeNull();

    // 杯型变化
    expect(res.glassware.changed).toBe(true);
    expect(res.glassware.baseGlassware).toBe('Coupe');
    expect(res.glassware.targetGlassware).toBe('Nick & Nora');
    expect(res.glassware.deltaGlasswareMl).toBe(20);

    // 冰型变化
    expect(res.technique.changed).toBe(true);
    expect(res.technique.techniqueChanged).toBe(false);
    expect(res.technique.iceTypeChanged).toBe(true);

    // 风味标签变化
    expect(res.aromaTags.added).toEqual(['citral']);
    expect(res.aromaTags.removed).toEqual(['tropical']);
    expect(res.aromaTags.unchanged).toEqual(['limonene']);

    // 理化差值校验：基酒减少 10ml 且酸汁增加 5ml → ABV 下降、TA 上升
    expect(res.metrics).not.toBeNull();
    expect(res.metrics!.abv.delta).toBeLessThan(0);
    expect(res.metrics!.ta.delta).toBeGreaterThan(0);
  });

  it('支持直接传入预计算的 engineMetrics（无需重复调用 calculateRecipe）', () => {
    const baseCalc = calculateRecipe(DAIQUIRI_CLASSIC, INDEX);
    const targetCalc = calculateRecipe(DAIQUIRI_HOUSE, INDEX);

    const res = diffRecipes(DAIQUIRI_CLASSIC, DAIQUIRI_HOUSE, {
      base: { liquid: baseCalc.liquid, balance: baseCalc.balance },
      target: { liquid: targetCalc.liquid, balance: targetCalc.balance },
    });

    expect(res.metrics).not.toBeNull();
    expect(res.metrics!.abv.base).toBe(baseCalc.liquid.abv);
    expect(res.metrics!.abv.target).toBe(targetCalc.liquid.abv);
    expect(res.metrics!.abv.delta).toBeCloseTo(targetCalc.liquid.abv - baseCalc.liquid.abv, 2);
    expect(res.metrics!.brix.delta).toBeCloseTo(targetCalc.liquid.brix - baseCalc.liquid.brix, 2);
    expect(res.metrics!.ta.delta).toBeCloseTo(targetCalc.liquid.ta - baseCalc.liquid.ta, 3);
  });

  it('技法与奶洗澄清变化可精准反映稀释率差值与絮凝风险解除', () => {
    const milk: Ingredient = {
      id: 'dairy-whole-milk-test',
      name: '全脂牛奶',
      category: 'dairy',
      abv: 0,
      brix: 4.8,
      ta: 0.15,
      density: 1.03,
      aromaTags: ['dairy'],
      isHomemade: false,
      isUnclarifiedDairy: true,
    };
    const extendedIndex = buildIndex([...SEED_INGREDIENTS, milk]);

    const rawMilkPunch: Recipe = {
      id: 'punch-v1',
      familyId: 'fam-punch',
      name: 'Milk Punch',
      technique: 'shaken',
      lines: [
        { ingredientId: 'spirit-white-rum', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 25 },
        { ingredientId: 'dairy-whole-milk-test', volumeMl: 30 },
      ],
    };

    const clarifiedMilkPunch: Recipe = {
      ...rawMilkPunch,
      id: 'punch-v2',
      technique: 'stirred',
      clarificationMethod: 'clarification_milk',
    };

    const res = diffRecipes(rawMilkPunch, clarifiedMilkPunch, { ingredientIndex: extendedIndex });
    expect(res.technique.techniqueChanged).toBe(true);
    expect(res.technique.dilutionChanged).toBe(true);
    expect(res.technique.deltaDilutionRate).toBeCloseTo(0.22 - 0.28, 4);
    expect(res.technique.clarificationChanged).toBe(true);

    expect(res.metrics!.curdlingRiskChanged).toBe(true);
    expect(res.metrics!.baseCurdlingRisk).toBe(true);
    expect(res.metrics!.targetCurdlingRisk).toBe(false);
  });

  it('关联 Prep SOP 变化与自制 SOP 投料差异可完整检出', () => {
    const sopV1: Recipe = {
      id: 'sop-syrup-v1',
      name: '自制糖浆 1:1',
      technique: 'built',
      isHomemadeComponent: true,
      lines: [],
      prepComponents: [
        { ingredientId: 'prep-sugar-white', massG: 500 },
        { ingredientId: 'prep-water', volumeMl: 500 },
      ],
      steps: ['烧水', '融糖'],
      yieldMl: 1000,
      shelfLifeDays: 14,
    };

    const sopV2: Recipe = {
      id: 'sop-syrup-v2',
      name: '自制富糖浆 2:1',
      technique: 'built',
      isHomemadeComponent: true,
      lines: [],
      prepComponents: [
        { ingredientId: 'prep-sugar-white', massG: 1000 },
        { ingredientId: 'prep-water', volumeMl: 500 },
        { ingredientId: 'modifier-saline-20', volumeMl: 5 },
      ],
      steps: ['烧水', '慢火融糖', '冷却加盐水'],
      yieldMl: 1200,
      shelfLifeDays: 30,
    };

    const recipesById = new Map<string, Recipe>([
      [sopV1.id, sopV1],
      [sopV2.id, sopV2],
    ]);

    const drinkA: Recipe = { ...DAIQUIRI_CLASSIC, sopId: sopV1.id };
    const drinkB: Recipe = { ...DAIQUIRI_CLASSIC, id: 'recipe-daiquiri-sop2', sopId: sopV2.id };

    const res = diffRecipes(drinkA, drinkB, { ingredientIndex: INDEX, recipesById });
    expect(res.sop.changed).toBe(true);
    expect(res.sop.sopIdChanged).toBe(true);
    expect(res.sop.baseSopName).toBe('自制糖浆 1:1');
    expect(res.sop.targetSopName).toBe('自制富糖浆 2:1');
    expect(res.sop.deltaYieldMl).toBe(200);
    expect(res.sop.deltaShelfLifeDays).toBe(16);
    expect(res.sop.stepsChanged).toBe(true);
    expect(res.sop.baseStepCount).toBe(2);
    expect(res.sop.targetStepCount).toBe(3);

    const sugarDiff = res.sop.prepComponents.find((c) => c.ingredientId === 'prep-sugar-white')!;
    expect(sugarDiff.kind).toBe('changed');
    expect(sugarDiff.deltaMassG).toBe(500);

    const addedComp = res.sop.prepComponents.find((c) => c.ingredientId === 'modifier-saline-20')!;
    expect(addedComp.kind).toBe('added');
    expect(addedComp.deltaVolumeMl).toBe(5);
  });
});
