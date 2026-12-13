import type { Ingredient, Recipe } from '@liquid/types';
import {
  buildIndex,
  calculateRecipe,
  generatePrepSheet,
  EXTREME_ABV_PCT,
  EXTREME_BRIX_PCT,
} from '../src';

const FIXTURES: readonly Ingredient[] = [
  {
    id: 'gin-40',
    name: '伦敦干金酒',
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.941,
    aromaTags: ['terpinene'],
    isHomemade: false,
  },
  {
    id: 'neutral-95',
    name: '95% 中性烈酒',
    category: 'spirit',
    abv: 95,
    brix: 0,
    ta: 0,
    density: 0.816,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'dry-vermouth',
    name: '干味美思',
    category: 'wine_fermented',
    abv: 18,
    brix: 3,
    ta: 0.5,
    density: 0.99,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'campari',
    name: '金巴利',
    category: 'liqueur',
    abv: 25,
    brix: 24,
    ta: 0.1,
    density: 1.04,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'sweet-vermouth',
    name: '甜味美思',
    category: 'wine_fermented',
    abv: 16,
    brix: 15,
    ta: 0.5,
    density: 1.02,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'lime-juice',
    name: '鲜青柠汁',
    category: 'acid_juice',
    abv: 0,
    brix: 8,
    ta: 6.0,
    density: 1.03,
    aromaTags: ['limonene'],
    isHomemade: false,
  },
  {
    id: 'simple-1-1',
    name: '1:1 基础糖浆',
    category: 'sweetener_syrup',
    abv: 0,
    brix: 48,
    ta: 0,
    density: 1.19,
    aromaTags: [],
    isHomemade: true,
  },
  {
    id: 'rich-2-1',
    name: '2:1 富糖浆',
    category: 'sweetener_syrup',
    abv: 0,
    brix: 66.7,
    ta: 0,
    density: 1.33,
    aromaTags: [],
    isHomemade: true,
  },
  {
    id: 'soda',
    name: '苏打水',
    category: 'mixer_dairy',
    abv: 0,
    brix: 0,
    ta: 0.05,
    density: 1.0,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'egg-white',
    name: '巴氏杀菌蛋清',
    nameEn: 'Pasteurized Egg White',
    category: 'mixer_dairy',
    abv: 0,
    brix: 1,
    ta: 0,
    density: 1.03,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'whole-milk',
    name: '全脂牛奶',
    nameEn: 'Whole Milk',
    category: 'mixer_dairy',
    subCategory: 'dairy_cream',
    abv: 0,
    brix: 4.8,
    ta: 0.16,
    density: 1.03,
    aromaTags: [],
    isUnclarifiedDairy: true,
    isHomemade: false,
  },
  {
    id: 'bad-density',
    name: '异常密度糖浆',
    category: 'sweetener_syrup',
    abv: 0,
    brix: 50,
    ta: 0,
    density: 2.0,
    aromaTags: [],
    isHomemade: true,
  },
];

const index = buildIndex(FIXTURES);

describe('T3-1 非理想溶液边界诊断（assessSolutionBoundary）', () => {
  it('低度清爽长饮归类为理想稀溶液区间，误差带最小且无警戒', () => {
    const ginFizz: Recipe = {
      id: 'gin-soda',
      name: 'Gin Soda',
      technique: 'built',
      lines: [
        { ingredientId: 'gin-40', volumeMl: 45 },
        { ingredientId: 'lime-juice', volumeMl: 15 },
        { ingredientId: 'soda', volumeMl: 120 },
      ],
    };
    const res = calculateRecipe(ginFizz, index);
    const acc = res.liquid.physicsAccuracy!;
    expect(acc).toBeDefined();
    expect(acc.regime).toBe('ideal_dilute');
    expect(acc.isNonIdeal).toBe(false);
    expect(acc.warnings).toHaveLength(0);
    expect(acc.errorBand.abvMarginPct).toBeLessThanOrEqual(0.35);
  });

  it('高醇低糖配方（95% 中性烈酒加水）归类为乙醇-水二元收缩区间并披露收缩系数', () => {
    const dilutionSpirit: Recipe = {
      id: 'neutral-dilution',
      name: '95% 烈酒稀释',
      technique: 'stirred',
      lines: [
        { ingredientId: 'neutral-95', volumeMl: 40 },
        { ingredientId: 'soda', volumeMl: 50 },
      ],
    };
    const res = calculateRecipe(dilutionSpirit, index);
    const acc = res.liquid.physicsAccuracy!;
    expect(acc.regime).toBe('ethanol_water_binary');
    expect(acc.isNonIdeal).toBe(false);
    expect(acc.warnings.some((w) => w.kind === 'high_abv_contraction')).toBe(true);
    expect(res.liquid.volumeContractionFactor).toBeLessThan(0.99);
  });

  it('高醇 + 高糖共存（烈酒 + 2:1 富糖浆）进入乙醇-蔗糖-水三元非理想区', () => {
    const ternaryDrink: Recipe = {
      id: 'old-fashioned-rich',
      name: '高糖 Old Fashioned',
      technique: 'stirred',
      lines: [
        { ingredientId: 'gin-40', volumeMl: 60 },
        { ingredientId: 'rich-2-1', volumeMl: 25 },
      ],
    };
    const res = calculateRecipe(ternaryDrink, index);
    const acc = res.liquid.physicsAccuracy!;
    expect(acc.regime).toBe('ternary_high_sugar_alcohol');
    expect(acc.isNonIdeal).toBe(true);
    expect(acc.warnings.some((w) => w.kind === 'ternary_ethanol_sugar')).toBe(true);
    expect(acc.errorBand.volumeMarginPct).toBeGreaterThanOrEqual(1.5);
  });

  it('同一份 Negroni 在 concentrate 无水浓缩 Pre-batch 下进入三元非理想区，并透出到 PrepSheet', () => {
    const negroni: Recipe = {
      id: 'negroni',
      name: 'Negroni',
      technique: 'stirred',
      lines: [
        { ingredientId: 'gin-40', volumeMl: 30 },
        { ingredientId: 'campari', volumeMl: 30 },
        { ingredientId: 'sweet-vermouth', volumeMl: 30 },
      ],
    };
    const premixedSheet = generatePrepSheet(negroni, index, {
      target: { kind: 'servings', servings: 20 },
      waterHandling: 'premixed',
    });
    const concSheet = generatePrepSheet(negroni, index, {
      target: { kind: 'servings', servings: 20 },
      waterHandling: 'concentrate',
    });

    expect(premixedSheet.physicsAccuracy).toBeDefined();
    expect(concSheet.physicsAccuracy).toBeDefined();
    expect(concSheet.physicsAccuracy?.regime).toBe('ternary_high_sugar_alcohol');
    expect(concSheet.physicsAccuracy?.isNonIdeal).toBe(true);
  });

  it(`超高酒精度（≥${EXTREME_ABV_PCT}% ABV）与超高糖度（≥${EXTREME_BRIX_PCT}°Bx）均触发极端边界区`, () => {
    const caskStrength: Recipe = {
      id: 'cask-high',
      name: '桶强直饮',
      technique: 'custom',
      customDilution: 0,
      lines: [{ ingredientId: 'neutral-95', volumeMl: 60 }],
    };
    const highAbvRes = calculateRecipe(caskStrength, index);
    expect(highAbvRes.liquid.physicsAccuracy?.regime).toBe('extreme_concentration');
    expect(highAbvRes.liquid.physicsAccuracy?.isNonIdeal).toBe(true);
    expect(
      highAbvRes.liquid.physicsAccuracy?.warnings.some((w) => w.kind === 'extreme_abv'),
    ).toBe(true);

    const heavySyrup: Recipe = {
      id: 'syrup-only',
      name: '纯富糖浆',
      technique: 'custom',
      customDilution: 0,
      lines: [{ ingredientId: 'rich-2-1', volumeMl: 100 }],
    };
    const highBrixRes = calculateRecipe(heavySyrup, index);
    expect(highBrixRes.liquid.physicsAccuracy?.regime).toBe('extreme_concentration');
    expect(
      highBrixRes.liquid.physicsAccuracy?.warnings.some((w) => w.kind === 'extreme_brix'),
    ).toBe(true);
  });

  it('未澄清蛋清/牛奶触发非均相悬浮区；标注奶洗澄清后解除悬浮预警', () => {
    const sourWithEgg: Recipe = {
      id: 'whiskey-sour',
      name: '蛋清酸酒',
      technique: 'shaken',
      lines: [
        { ingredientId: 'gin-40', volumeMl: 45 },
        { ingredientId: 'lime-juice', volumeMl: 20 },
        { ingredientId: 'simple-1-1', volumeMl: 15 },
        { ingredientId: 'egg-white', volumeMl: 15 },
      ],
    };
    const res = calculateRecipe(sourWithEgg, index);
    expect(res.liquid.physicsAccuracy?.regime).toBe('heterogeneous_colloid');
    expect(res.liquid.physicsAccuracy?.isNonIdeal).toBe(true);
    expect(
      res.liquid.physicsAccuracy?.warnings.some((w) => w.kind === 'heterogeneous_suspension'),
    ).toBe(true);

    const milkPunchClarified: Recipe = {
      id: 'clarified-punch',
      name: '奶洗澄清宾治',
      technique: 'stirred',
      clarificationMethod: 'clarification_milk',
      lines: [
        { ingredientId: 'gin-40', volumeMl: 45 },
        { ingredientId: 'lime-juice', volumeMl: 20 },
        { ingredientId: 'whole-milk', volumeMl: 30 },
      ],
    };
    const clarifiedRes = calculateRecipe(milkPunchClarified, index);
    expect(
      clarifiedRes.liquid.physicsAccuracy?.warnings.some(
        (w) => w.kind === 'heterogeneous_suspension',
      ),
    ).toBe(false);
  });

  it('录入异常密度原料会触发 density_anomaly 并扩大质量/糖度误差带', () => {
    const badRecipe: Recipe = {
      id: 'bad-rho',
      name: '异常密度测试',
      technique: 'built',
      lines: [{ ingredientId: 'bad-density', volumeMl: 30 }],
    };
    const res = calculateRecipe(badRecipe, index);
    const acc = res.liquid.physicsAccuracy!;
    expect(acc.isNonIdeal).toBe(true);
    expect(acc.warnings.some((w) => w.kind === 'density_anomaly')).toBe(true);
    expect(acc.errorBand.weightMarginPct).toBeGreaterThanOrEqual(1.3);
  });

  it('空配方不会产生 NaN 或异常，返回安全默认评估', () => {
    const empty: Recipe = {
      id: 'empty',
      name: '空配方',
      technique: 'built',
      lines: [],
    };
    const res = calculateRecipe(empty, index);
    const acc = res.liquid.physicsAccuracy!;
    expect(acc.regime).toBe('ideal_dilute');
    expect(acc.isNonIdeal).toBe(false);
    expect(Number.isFinite(acc.errorBand.abvMarginPct)).toBe(true);
    expect(Number.isFinite(acc.errorBand.volumeMarginPct)).toBe(true);
  });
});
