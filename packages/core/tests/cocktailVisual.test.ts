/**
 * 参数化酒液缩略图推导引擎单元测试（packages/core/src/visual/cocktailVisual.ts）
 *
 * 覆盖：
 *   1. 缺失字段与空配方安全降级（不传 ingredients、空 lines、非法 hex）
 *   2. 澄清透明酒液（奶洗澄清 / 琼脂澄清 / 干马天尼）
 *   3. 深色搅拌酒液（Manhattan / Negroni）
 *   4. 酸酒泡沫层与咖啡泡沫（Whiskey Sour + 蛋清 / Espresso Martini）
 *   5. Float 分层、碳酸气泡、溢杯检测与全部专业杯型解析
 *   6. 手动 visualOverride 与原料 colorHex 优先级
 */

import type { Ingredient, Recipe } from '@liquid/types';
import { buildIndex, deriveCocktailVisualSpec, normalizeHexColor } from '../src';

const HEX_RE = /^#[0-9A-F]{6}$/;

function hexLuminance(hex: string): number {
  const c = hex.replace('#', '');
  const r = Number.parseInt(c.slice(0, 2), 16);
  const g = Number.parseInt(c.slice(2, 4), 16);
  const b = Number.parseInt(c.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

const TEST_INGREDIENTS: readonly Ingredient[] = [
  {
    id: 'spirit-gin-london-dry',
    name: '伦敦干金酒',
    nameEn: 'London Dry Gin',
    category: 'spirit',
    abv: 43,
    brix: 0,
    ta: 0,
    density: 0.938,
    aromaTags: ['terpinene', 'limonene'],
    isHomemade: false,
  },
  {
    id: 'spirit-rye-whiskey',
    name: '黑麦威士忌',
    nameEn: 'Rye Whiskey',
    category: 'spirit',
    abv: 45,
    brix: 0.3,
    ta: 0,
    density: 0.936,
    aromaTags: ['vanillin', 'oak_lactone'],
    isHomemade: false,
  },
  {
    id: 'spirit-bourbon',
    name: '波本威士忌',
    nameEn: 'Bourbon Whiskey',
    category: 'spirit',
    abv: 43,
    brix: 1.2,
    ta: 0,
    density: 0.938,
    aromaTags: ['vanillin', 'caramel'],
    isHomemade: false,
  },
  {
    id: 'spirit-vodka',
    name: '伏特加',
    nameEn: 'Vodka',
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.941,
    aromaTags: [],
    isHomemade: false,
  },
  {
    id: 'liqueur-sweet-vermouth',
    name: '甜味美思',
    nameEn: 'Sweet Vermouth',
    category: 'liqueur',
    abv: 16,
    brix: 15,
    ta: 0.5,
    density: 1.02,
    aromaTags: ['vanillin', 'bitter_herbal'],
    isHomemade: false,
  },
  {
    id: 'liqueur-dry-vermouth',
    name: '干味美思',
    nameEn: 'Dry Vermouth',
    category: 'liqueur',
    abv: 18,
    brix: 3.5,
    ta: 0.55,
    density: 0.99,
    aromaTags: ['bitter_herbal', 'floral'],
    isHomemade: false,
  },
  {
    id: 'liqueur-campari',
    name: '金巴利 Campari',
    nameEn: 'Campari',
    category: 'liqueur',
    abv: 25,
    brix: 22,
    ta: 0.1,
    density: 1.03,
    aromaTags: ['bitter_herbal', 'limonene'],
    isHomemade: false,
  },
  {
    id: 'bitters-angostura',
    name: '安高天娜芳香苦精',
    nameEn: 'Angostura Aromatic Bitters',
    category: 'bitters',
    abv: 44.7,
    brix: 5,
    ta: 0.3,
    density: 0.96,
    aromaTags: ['eugenol', 'bitter_herbal'],
    isHomemade: false,
  },
  {
    id: 'acid-lemon-juice',
    name: '鲜柠檬汁',
    nameEn: 'Fresh Lemon Juice',
    category: 'acid_solution',
    abv: 0,
    brix: 8,
    ta: 5.5,
    ph: 2.2,
    density: 1.03,
    aromaTags: ['limonene', 'citral'],
    isHomemade: false,
  },
  {
    id: 'syrup-simple-1-1',
    name: '简单糖浆 1:1',
    nameEn: 'Simple Syrup 1:1',
    category: 'syrup',
    abv: 0,
    brix: 50,
    ta: 0,
    density: 1.2,
    aromaTags: [],
    isHomemade: true,
  },
  {
    id: 'dairy-egg-white',
    name: '巴氏杀菌蛋清',
    nameEn: 'Pasteurized Egg White',
    category: 'dairy',
    abv: 0,
    brix: 1,
    ta: 0,
    density: 1.03,
    aromaTags: [],
    isUnclarifiedDairy: false,
    isHomemade: false,
  },
  {
    id: 'dairy-whole-milk',
    name: '全脂牛奶',
    nameEn: 'Whole Milk',
    category: 'dairy',
    abv: 0,
    brix: 4.8,
    ta: 0.16,
    density: 1.03,
    aromaTags: ['dairy'],
    isUnclarifiedDairy: true,
    isHomemade: false,
  },
  {
    id: 'modifier-tonic-water',
    name: '汤力水',
    nameEn: 'Tonic Water',
    category: 'modifier',
    abv: 0,
    brix: 8.5,
    ta: 0.25,
    density: 1.03,
    aromaTags: ['limonene'],
    isHomemade: false,
  },
  {
    id: 'prep-espresso',
    name: '意式浓缩咖啡',
    nameEn: 'Espresso',
    category: 'modifier',
    abv: 0,
    brix: 1.5,
    ta: 0.3,
    density: 1.01,
    aromaTags: ['coffee'],
    isHomemade: false,
  },
  {
    id: 'modifier-red-wine',
    name: '干红葡萄酒',
    nameEn: 'Dry Red Wine',
    category: 'modifier',
    abv: 13.5,
    brix: 0.5,
    ta: 0.6,
    density: 0.995,
    aromaTags: ['berry'],
    isHomemade: false,
  },
];

const index = buildIndex(TEST_INGREDIENTS);

describe('deriveCocktailVisualSpec — 参数化酒液缩略图推导', () => {
  it('边界 1：空配方与缺失字段平稳降级为通用默认杯型且不抛错', () => {
    const emptyRecipe: Recipe = {
      id: 'empty-draft',
      name: '未命名草稿',
      technique: 'custom',
      lines: [],
    };

    const spec = deriveCocktailVisualSpec(emptyRecipe);
    expect(spec.isEmpty).toBe(true);
    expect(spec.glasswareShape).toBe('generic');
    expect(spec.fillRatio).toBe(0);
    expect(spec.layers).toHaveLength(0);
    expect(spec.iceVisual).toBe('none');
    expect(spec.hasFoam).toBe(false);
    expect(spec.primaryColorHex).toMatch(HEX_RE);
    expect(spec.topColorHex).toMatch(HEX_RE);
  });

  it('边界 2：省略 ingredients 参数时仍能根据 ingredientId 与技法推导出有效视觉规格', () => {
    const recipe: Recipe = {
      id: 'no-index-negroni',
      name: 'Negroni',
      technique: 'stirred',
      lines: [
        { ingredientId: 'spirit-gin-london-dry', volumeMl: 30 },
        { ingredientId: 'liqueur-campari', volumeMl: 30 },
        { ingredientId: 'liqueur-sweet-vermouth', volumeMl: 30 },
      ],
    };

    const spec = deriveCocktailVisualSpec(recipe);
    expect(spec.isEmpty).toBe(false);
    expect(spec.glasswareShape).toBe('rocks');
    expect(spec.iceVisual).toBe('large_cube');
    expect(spec.primaryColorHex).toMatch(HEX_RE);
    expect(spec.layers.length).toBe(1);
    expect(spec.fillRatio).toBeGreaterThan(0.3);
  });

  it('边界 3：澄清透明酒液（奶洗澄清 & 干马天尼）呈现低不透明度 crystal 透亮质感', () => {
    const milkPunch: Recipe = {
      id: 'clarified-milk-punch',
      name: 'Clarified Whiskey Milk Punch',
      technique: 'stirred',
      glassware: 'Rocks',
      iceType: '老冰块',
      clarificationMethod: 'clarification_milk',
      lines: [
        { ingredientId: 'spirit-bourbon', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 20 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
        { ingredientId: 'dairy-whole-milk', volumeMl: 30 },
      ],
    };

    const unclarified: Recipe = {
      ...milkPunch,
      id: 'unclarified-milk-drink',
      clarificationMethod: undefined,
    };

    const clarifiedSpec = deriveCocktailVisualSpec(milkPunch, index);
    const creamySpec = deriveCocktailVisualSpec(unclarified, index);

    expect(clarifiedSpec.clarity).toBe('crystal');
    expect(clarifiedSpec.opacity).toBeLessThanOrEqual(0.55);
    expect(clarifiedSpec.hasFoam).toBe(false);
    expect(creamySpec.clarity).toBe('creamy');
    expect(creamySpec.opacity).toBeGreaterThan(0.85);
    expect(hexLuminance(clarifiedSpec.primaryColorHex)).toBeGreaterThan(150);

    const martini: Recipe = {
      id: 'dry-martini',
      name: 'Dry Martini',
      technique: 'stirred',
      glassware: 'Martini',
      lines: [
        { ingredientId: 'spirit-gin-london-dry', volumeMl: 60 },
        { ingredientId: 'liqueur-dry-vermouth', volumeMl: 15 },
      ],
    };
    const martiniSpec = deriveCocktailVisualSpec(martini, TEST_INGREDIENTS);
    expect(martiniSpec.glasswareShape).toBe('martini');
    expect(martiniSpec.clarity).toBe('crystal');
    expect(martiniSpec.iceVisual).toBe('none');
    expect(martiniSpec.garnish).toBe('olive');
  });

  it('边界 4：深色搅拌酒液（Manhattan）呈现深红棕渐变、无冰与樱桃装饰', () => {
    const manhattan: Recipe = {
      id: 'manhattan',
      name: 'Manhattan 曼哈顿',
      technique: 'stirred',
      glassware: 'Nick & Nora',
      glasswareMl: 120,
      lines: [
        { ingredientId: 'spirit-rye-whiskey', volumeMl: 60 },
        { ingredientId: 'liqueur-sweet-vermouth', volumeMl: 20 },
        { ingredientId: 'bitters-angostura', volumeMl: 2 },
      ],
    };

    const spec = deriveCocktailVisualSpec(manhattan, index);
    expect(spec.glasswareShape).toBe('nick_nora');
    expect(spec.clarity).toBe('translucent');
    expect(spec.iceVisual).toBe('none');
    expect(spec.hasFoam).toBe(false);
    expect(spec.garnish).toBe('cherry');
    // 深琥珀/红棕色亮度应低于透亮透明酒液
    expect(hexLuminance(spec.primaryColorHex)).toBeLessThan(155);
    expect(spec.topColorHex).not.toBe(spec.primaryColorHex);
  });

  it('边界 5：酸酒泡沫层（Whiskey Sour 含蛋清 & Espresso Martini）自动启用泡沫层与云雾感', () => {
    const whiskeySour: Recipe = {
      id: 'whiskey-sour-egg',
      name: 'Whiskey Sour',
      technique: 'shaken',
      glassware: 'Coupe',
      lines: [
        { ingredientId: 'spirit-bourbon', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 22.5 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
        { ingredientId: 'dairy-egg-white', volumeMl: 15 },
        { ingredientId: 'bitters-angostura', volumeMl: 1 },
      ],
    };

    const sourSpec = deriveCocktailVisualSpec(whiskeySour, index);
    expect(sourSpec.glasswareShape).toBe('coupe');
    expect(sourSpec.hasFoam).toBe(true);
    expect(sourSpec.foamColorHex).toBe('#FAF6EE');
    expect(sourSpec.clarity).toBe('cloudy');
    expect(sourSpec.garnish).toBe('foam_art');

    const espressoMartini: Recipe = {
      id: 'espresso-martini',
      name: 'Espresso Martini',
      technique: 'shaken',
      glassware: 'Coupe',
      lines: [
        { ingredientId: 'spirit-vodka', volumeMl: 45 },
        { ingredientId: 'prep-espresso', volumeMl: 30 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
      ],
    };
    const espSpec = deriveCocktailVisualSpec(espressoMartini, index);
    expect(espSpec.hasFoam).toBe(true);
    expect(espSpec.foamColorHex).toBe('#D8B78E');
    expect(espSpec.garnish).toBe('espresso_beans');
  });

  it('边界 6：Float 分层、碳酸气泡与溢杯检测', () => {
    const nySour: Recipe = {
      id: 'ny-sour',
      name: 'New York Sour',
      technique: 'shaken',
      glassware: 'Rocks',
      glasswareMl: 95,
      lines: [
        { ingredientId: 'spirit-bourbon', volumeMl: 60 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 25 },
        { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
        { ingredientId: 'modifier-red-wine', volumeMl: 15, note: '最后 float 漂浮' },
      ],
    };

    const nySpec = deriveCocktailVisualSpec(nySour, index);
    expect(nySpec.layers).toHaveLength(2);
    expect(nySpec.layers[0]!.ratio + nySpec.layers[1]!.ratio).toBeCloseTo(1, 2);
    expect(nySpec.primaryColorHex).not.toBe(nySpec.topColorHex);
    expect(nySpec.isOverfilled).toBe(true);

    const ginTonic: Recipe = {
      id: 'gin-tonic',
      name: 'Gin & Tonic',
      technique: 'built',
      lines: [
        { ingredientId: 'spirit-gin-london-dry', volumeMl: 45 },
        { ingredientId: 'modifier-tonic-water', volumeMl: 120 },
      ],
    };
    const gtSpec = deriveCocktailVisualSpec(ginTonic, index);
    expect(gtSpec.glasswareShape).toBe('highball');
    expect(gtSpec.hasBubbles).toBe(true);
    expect(gtSpec.iceVisual).toBe('spear');
  });

  it('边界 7：手动 visualOverride 优先于自动推导，且支持原料自定义 colorHex', () => {
    const recipe: Recipe = {
      id: 'override-test',
      name: 'Custom Neon Drink',
      technique: 'shaken',
      glassware: 'Coupe',
      lines: [{ ingredientId: 'spirit-gin-london-dry', volumeMl: 50 }],
      visualOverride: {
        glasswareShape: 'tiki',
        liquidColorHex: '#00f2fe',
        topColorHex: '#7df9ff',
        opacity: 0.77,
        fillRatio: 0.82,
        iceVisual: 'crushed',
        foamLayer: true,
        garnish: 'mint_sprig',
      },
    };

    const spec = deriveCocktailVisualSpec(recipe, index);
    expect(spec.glasswareShape).toBe('tiki');
    expect(spec.primaryColorHex).toBe('#00F2FE');
    expect(spec.topColorHex).toBe('#7DF9FF');
    expect(spec.opacity).toBe(0.77);
    expect(spec.fillRatio).toBe(0.82);
    expect(spec.iceVisual).toBe('crushed');
    expect(spec.hasFoam).toBe(true);
    expect(spec.garnish).toBe('mint_sprig');

    // 原料自定义 colorHex 生效
    const customBlue: Ingredient = {
      ...TEST_INGREDIENTS[0]!,
      id: 'custom-blue-spirit',
      name: '定制蓝蝶花金酒',
      colorHex: '#2563EB',
    };
    const customSpec = deriveCocktailVisualSpec(
      {
        id: 'blue-drink',
        name: 'Blue Drink',
        technique: 'stirred',
        lines: [{ ingredientId: 'custom-blue-spirit', volumeMl: 60 }],
      },
      [customBlue],
    );
    expect(customSpec.primaryColorHex).toBe('#2563EB');

    // normalizeHexColor 校验
    expect(normalizeHexColor('#abc')).toBe('#AABBCC');
    expect(normalizeHexColor('invalid')).toBeNull();
  });

  it('边界 8：覆盖 8+ 专业杯型文本解析（Rocks / Coupe / Nick & Nora / Highball / Collins / Martini / Flute / Tiki / Mug）', () => {
    const cases: readonly [string, string][] = [
      ['Rocks', 'rocks'],
      ['古典杯', 'rocks'],
      ['Coupe', 'coupe'],
      ['Nick & Nora', 'nick_nora'],
      ['Highball', 'highball'],
      ['Collins', 'collins'],
      ['Martini', 'martini'],
      ['Flute', 'flute'],
      ['Tiki', 'tiki'],
      ['Copper Mug', 'mug'],
    ];

    for (const [glassware, expected] of cases) {
      const spec = deriveCocktailVisualSpec(
        {
          id: `glass-${expected}`,
          name: 'Test',
          technique: 'stirred',
          glassware,
          lines: [{ ingredientId: 'spirit-gin-london-dry', volumeMl: 50 }],
        },
        index,
      );
      expect(spec.glasswareShape).toBe(expected);
    }
  });
});
