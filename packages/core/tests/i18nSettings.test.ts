import {
  applySettingsPatch,
  assessBalance,
  calculateRecipe,
  createDefaultSettingsState,
  detectCurdlingRisk,
  formatPrepSheetCsv,
  generatePrepSheet,
  normalizeSettingsState,
  parseSystemLocaleTag,
  resolveAppLocale,
  resolveVersionLabel,
  summarizeImport,
  validateCustomTag,
} from '../src';
import type { Ingredient, Recipe } from '@liquid/types';

describe('language preference & system locale detection', () => {
  it('recognizes Chinese BCP-47/POSIX locale tags as zh and other locales as en', () => {
    expect(parseSystemLocaleTag('zh-CN')).toBe('zh');
    expect(parseSystemLocaleTag('zh_Hans_CN')).toBe('zh');
    expect(parseSystemLocaleTag('zh-Hant-TW')).toBe('zh');
    expect(parseSystemLocaleTag('yue-HK')).toBe('zh');
    expect(parseSystemLocaleTag('cmn-Hans')).toBe('zh');

    expect(parseSystemLocaleTag('en-US')).toBe('en');
    expect(parseSystemLocaleTag('en_GB')).toBe('en');
    expect(parseSystemLocaleTag('ja-JP')).toBe('en');
    expect(parseSystemLocaleTag('fr-FR')).toBe('en');
    expect(parseSystemLocaleTag('')).toBe('en');
    expect(parseSystemLocaleTag(null)).toBe('en');
    expect(parseSystemLocaleTag(undefined)).toBe('en');
  });

  it('resolves effective locale from preference and environment tag', () => {
    expect(resolveAppLocale('system', 'zh-CN')).toBe('zh');
    expect(resolveAppLocale('system', 'en-US')).toBe('en');
    expect(resolveAppLocale('en', 'zh-CN')).toBe('en');
    expect(resolveAppLocale('zh', 'en-US')).toBe('zh');
  });

  it('normalizes settings with languagePreference defaulting to system', () => {
    const def = createDefaultSettingsState();
    expect(def.languagePreference).toBe('system');

    const fromLegacy = normalizeSettingsState({ themePreference: 'light' });
    expect(fromLegacy.languagePreference).toBe('system');
    expect(fromLegacy.themePreference).toBe('light');

    const patched = applySettingsPatch(fromLegacy, { languagePreference: 'en' });
    expect(patched.languagePreference).toBe('en');

    const invalid = normalizeSettingsState({ languagePreference: 'jp' });
    expect(invalid.languagePreference).toBe('system');
  });
});

describe('core English localization outputs', () => {
  const gin: Ingredient = {
    id: 'ing-gin',
    name: '伦敦干金酒',
    nameEn: 'London Dry Gin',
    category: 'spirit',
    abv: 43,
    brix: 0,
    ta: 0,
    density: 0.941,
    aromaTags: ['juniper', 'citrus'],
    isHomemade: false,
  };
  const lime: Ingredient = {
    id: 'ing-lime',
    name: '鲜榨青柠汁',
    nameEn: 'Fresh Lime Juice',
    category: 'acid_solution',
    abv: 0,
    brix: 8,
    ta: 6,
    ph: 2.3,
    density: 1.03,
    aromaTags: ['citrus'],
    isHomemade: false,
  };
  const syrup: Ingredient = {
    id: 'ing-syrup',
    name: '简单糖浆 1:1',
    nameEn: 'Simple Syrup 1:1',
    category: 'syrup',
    abv: 0,
    brix: 50,
    ta: 0,
    density: 1.23,
    aromaTags: ['sweet'],
    isHomemade: false,
  };
  const milk: Ingredient = {
    id: 'ing-milk',
    name: '全脂牛奶',
    nameEn: 'Whole Milk',
    category: 'dairy',
    abv: 0,
    brix: 4.8,
    ta: 0.15,
    ph: 6.7,
    density: 1.03,
    isUnclarifiedDairy: true,
    aromaTags: ['dairy'],
    isHomemade: false,
  };

  const index = new Map<string, Ingredient>([
    [gin.id, gin],
    [lime.id, lime],
    [syrup.id, syrup],
    [milk.id, milk],
  ]);

  const recipe: Recipe = {
    id: 'rec-gimlet',
    name: 'Gimlet 螺丝钻',
    technique: 'shaken',
    lines: [
      { ingredientId: gin.id, volumeMl: 60 },
      { ingredientId: lime.id, volumeMl: 20 },
      { ingredientId: syrup.id, volumeMl: 15 },
    ],
    servings: 1,
    isCanonical: true,
    versionLabel: '经典版',
  };

  it('produces English warnings, balance advice, and curdling messages when locale=en', () => {
    const dairyAcidRecipe: Recipe = {
      ...recipe,
      lines: [
        { ingredientId: milk.id, volumeMl: 60 },
        { ingredientId: lime.id, volumeMl: 30 },
      ],
    };
    const curdling = detectCurdlingRisk(dairyAcidRecipe, index, undefined, 'en');
    expect(curdling.curdlingRisk).toBe(true);
    expect(curdling.curdlingReason).toContain('curdl');

    const res = calculateRecipe(recipe, index, { locale: 'en' });
    expect(res.balance.advice).not.toMatch(/[\u4e00-\u9fff]/);
    const bal = assessBalance(res.liquid, { locale: 'en' });
    expect(bal.advice).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('generates English prep sheets, CSV, version labels, tag validation, and import summary', () => {
    const sheet = generatePrepSheet(recipe, index, {
      target: { kind: 'servings', servings: 10 },
      waterHandling: 'premixed',
      locale: 'en',
    });
    expect(sheet.meta.targetDescription).toContain('drinks');
    expect(sheet.lines.some((l) => l.name === 'London Dry Gin')).toBe(true);
    expect(sheet.lines.some((l) => l.name === 'Dilution Water (Pre-diluted)')).toBe(true);
    expect(sheet.instructions.join(' ').replace(recipe.name, '')).not.toMatch(/[\u4e00-\u9fff]/);

    const csv = formatPrepSheetCsv(sheet, 'en');
    expect(csv).toContain('Ingredient');
    expect(csv).not.toContain('原料名称');

    expect(resolveVersionLabel(recipe, 'en')).toBe('Classic');
    expect(validateCustomTag({ zh: '', en: '', family: 'citrus' }, [], 'en').join(' ')).toContain(
      'name',
    );
    expect(
      summarizeImport(
        {
          ingredients: { added: 1, updated: 0, skipped: 0, renamed: 0 },
          recipes: { added: 2, updated: 0, skipped: 0, renamed: 0 },
          recipeCategories: { added: 0, updated: 0, skipped: 0, renamed: 0 },
          aromaTags: { added: 0, skipped: 0 },
          idRemaps: [],
          danglingRefs: [],
          deprecatedRedirects: [],
          warnings: [],
        },
        'en',
      ),
    ).toContain('Imported');
  });
});
