// Supervisor acceptance probe. Run: node --import tsx scripts/verify-transfer-safety.ts
// In-memory only: never reads or writes a user's database.
import assert from 'node:assert/strict';
import {
  buildExportPayload,
  mergeImport,
  parseTransfer,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  TransferFormatError,
} from '../packages/core/src/transfer/transfer';
import type { AromaTagDefinition, Ingredient, Recipe, RecipeCategory } from '../packages/types/src';
import type { TransferPayload } from '../packages/core/src/transfer/transfer';

const ingredient: Ingredient = {
  id: 'probe-ingredient', name: '验收原料', category: 'spirit',
  abv: 40, brix: 0, ta: 0, density: 0.95, aromaTags: [],
  isHomemade: true, recipeId: 'probe-recipe',
};
const recipe: Recipe = {
  id: 'probe-recipe', name: '验收SOP', technique: 'built',
  lines: [{ ingredientId: ingredient.id, volumeMl: 30 }],
};
const local = () => ({
  ingredients: [structuredClone(ingredient)], recipes: [structuredClone(recipe)],
  recipeCategories: [], aromaTags: [],
});
const payload = (): TransferPayload => ({
  format: 'liquid-engine.transfer', version: 1, exportedAt: '2026-11-04T00:00:00Z',
  ingredients: [{ ...structuredClone(ingredient), abv: 47 }],
  recipes: [{ ...structuredClone(recipe), name: '导入SOP' }], recipeCategories: [],
});
let total = 0;
let failed = 0;
function check(name: string, run: () => void) {
  total++;
  try { run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`); }
}

check('keep_both preserves every field of existing local ingredient and recipe', () => {
  const before = local();
  const result = mergeImport(before, payload());
  assert.deepEqual(result.ingredients.find(x => x.id === ingredient.id), ingredient);
  assert.deepEqual(result.recipes.find(x => x.id === recipe.id), recipe);
  assert.deepEqual(before, local(), 'merge must not mutate its input');
});
check('identical recipe text with conflicting ingredient preserves imported references', () => {
  const incoming = payload(); incoming.recipes = [structuredClone(recipe)];
  const result = mergeImport(local(), incoming);
  const importedIngredient = result.ingredients.find(x => x.abv === 47);
  assert.ok(importedIngredient && importedIngredient.id !== ingredient.id);
  const importedRecipe = result.recipes.find(x => x.id !== recipe.id);
  assert.ok(importedRecipe, 'incoming recipe must not be skipped when remapped references differ');
  assert.equal(importedRecipe.lines[0]?.ingredientId, importedIngredient.id);
  assert.equal(importedIngredient.recipeId, importedRecipe.id);
});
check('three consecutive imports of the same conflicting file converge', () => {
  const first = mergeImport(local(), payload());
  const second = mergeImport(first, payload());
  const third = mergeImport(second, payload());
  const counts = (x: typeof first) => [x.ingredients.length, x.recipes.length, x.recipeCategories.length, x.aromaTags.length];
  assert.deepEqual(counts(second), counts(first));
  assert.deepEqual(counts(third), counts(first));
  assert.deepEqual(third.ingredients.find(x => x.id === ingredient.id), ingredient);
});
check('different density and SOP instructions are preserved as distinct content', () => {
  const incoming = payload();
  incoming.ingredients = [{ ...structuredClone(ingredient), density: 1.1 }];
  incoming.recipes = [{ ...structuredClone(recipe), steps: ['导入方不同工序'], customDilution: 0.3 }];
  const result = mergeImport(local(), incoming);
  assert.ok(result.ingredients.some(x => x.id !== ingredient.id && x.density === 1.1), 'density difference must not be skipped');
  assert.ok(result.recipes.some(x => x.id !== recipe.id && x.steps?.[0] === '导入方不同工序'), 'SOP instructions must not be skipped');
});
check('valid v1 export shape remains accepted', () => {
  const result = parseTransfer(JSON.stringify(payload()));
  assert.equal(result.ingredients.length, 1);
  assert.equal(result.recipes.length, 1);
});
for (const [name, alter] of [
  ['non-array recipe lines', (p: TransferPayload) => { (p.recipes[0] as unknown as Record<string, unknown>).lines = {}; }],
  ['missing physical fields', (p: TransferPayload) => { p.ingredients = [{ id: 'bad', name: '坏原料' } as Ingredient]; }],
  ['duplicate ingredient IDs', (p: TransferPayload) => { p.ingredients.push({ ...p.ingredients[0]!, abv: 20 }); }],
] as const) {
  check(`parse rejects ${name} before merge`, () => {
    const incoming = payload(); alter(incoming);
    assert.throws(() => parseTransfer(JSON.stringify(incoming)), TransferFormatError);
  });
}

// ———— T0-1a: Export & import allowlist secret-leak probes ————
const secretKeys = ['apiKey', 'APIKey', 'token', 'accessToken', 'secret', 'password', 'authorization', 'Authorization'] as const;
const secretValues = [
  'PROBE_FAKE_APIKEY_01',
  'PROBE_FAKE_UPPER_APIKEY_02',
  'PROBE_FAKE_TOKEN_03',
  'PROBE_FAKE_ACCESS_TOKEN_04',
  'PROBE_FAKE_SECRET_05',
  'PROBE_FAKE_PASSWORD_06',
  'PROBE_FAKE_AUTH_07',
  'PROBE_FAKE_NESTED_AUTH_08',
] as const;

function assertNoSecretLeak(serialized: string) {
  for (const key of secretKeys) {
    assert.ok(!serialized.includes(`"${key}"`), `serialized output must not contain sensitive key "${key}"`);
  }
  for (const val of secretValues) {
    assert.ok(!serialized.includes(val), `serialized output must not contain sensitive value "${val}"`);
  }
}

function buildPoisonedTransferEntities() {
  const cleanCategory: RecipeCategory = { id: 'probe-cat', name: '探针分类', order: 1, kind: 'drink', color: '#FFB020' };
  const cleanTag: AromaTagDefinition = { id: 'probe-tag', en: 'Probe', zh: '探针香', family: 'citrus', isCustom: true };
  const cleanIng: Ingredient = {
    ...structuredClone(ingredient),
    subCategory: 'gin',
    provenance: { source: 'curated', confidence: 0.9 },
  };
  const cleanRec: Recipe = {
    ...structuredClone(recipe),
    categoryId: 'probe-cat',
    visualOverride: { glasswareShape: 'rocks', layers: [{ colorHex: '#FFB020', ratio: 1 }] },
    structuredSteps: [{ stepOrder: 1, title: '控温静置', criticalParams: { temperatureCelsius: 4 } }],
  };

  const poisonedIng = {
    ...structuredClone(cleanIng),
    apiKey: secretValues[0],
    APIKey: secretValues[1],
    token: secretValues[2],
    accessToken: secretValues[3],
    provenance: { ...cleanIng.provenance!, secret: secretValues[4], authorization: secretValues[6] },
  } as unknown as Ingredient;

  const poisonedRec = {
    ...structuredClone(cleanRec),
    password: secretValues[5],
    Authorization: secretValues[6],
    nestedCredentials: { apiKey: secretValues[0], accessToken: secretValues[3], Authorization: secretValues[7] },
    lines: [{ ...cleanRec.lines[0]!, token: secretValues[2] }],
    visualOverride: {
      ...cleanRec.visualOverride!,
      secret: secretValues[4],
      layers: [{ ...cleanRec.visualOverride!.layers![0]!, apiKey: secretValues[0] }],
    },
    structuredSteps: [{
      ...cleanRec.structuredSteps![0]!,
      password: secretValues[5],
      criticalParams: { ...cleanRec.structuredSteps![0]!.criticalParams!, authorization: secretValues[6] },
    }],
  } as unknown as Recipe;

  const poisonedCat = { ...cleanCategory, apiKey: secretValues[0], token: secretValues[2] } as unknown as RecipeCategory;
  const poisonedTag = { ...cleanTag, secret: secretValues[4], password: secretValues[5] } as unknown as AromaTagDefinition;

  return { cleanIng, cleanRec, cleanCategory, cleanTag, poisonedIng, poisonedRec, poisonedCat, poisonedTag };
}

check('export allowlist strips sensitive keys and values while preserving valid fields', () => {
  const f = buildPoisonedTransferEntities();
  const poisonedState = {
    ingredients: [f.poisonedIng],
    recipes: [f.poisonedRec],
    recipeCategories: [f.poisonedCat],
    aromaTags: [f.poisonedTag],
    apiKey: secretValues[0],
    token: secretValues[2],
    secret: secretValues[4],
    password: secretValues[5],
    authorization: secretValues[6],
  };
  const exported = buildExportPayload(poisonedState, {
    exportedBy: 'probe',
    apiKey: secretValues[0],
  } as unknown as { exportedBy?: string });
  const json = JSON.stringify(exported);
  assertNoSecretLeak(json);
  const roundTripped = parseTransfer(json);
  assert.deepEqual(roundTripped.ingredients, [f.cleanIng]);
  assert.deepEqual(roundTripped.recipes, [f.cleanRec]);
  assert.deepEqual(roundTripped.recipeCategories, [f.cleanCategory]);
  assert.deepEqual(roundTripped.aromaTags, [f.cleanTag]);
});

check('parseTransfer strips sensitive and unknown keys from imported JSON', () => {
  const f = buildPoisonedTransferEntities();
  const poisonedPayload = {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: '2026-11-04T00:00:00Z',
    apiKey: secretValues[0],
    APIKey: secretValues[1],
    accessToken: secretValues[3],
    authorization: secretValues[6],
    ingredients: [f.poisonedIng],
    recipes: [f.poisonedRec],
    recipeCategories: [f.poisonedCat],
    aromaTags: [f.poisonedTag],
  };
  const parsed = parseTransfer(JSON.stringify(poisonedPayload));
  assertNoSecretLeak(JSON.stringify(parsed));
  assert.deepEqual(parsed.ingredients, [f.cleanIng]);
  assert.deepEqual(parsed.recipes, [f.cleanRec]);
  assert.deepEqual(parsed.recipeCategories, [f.cleanCategory]);
  assert.deepEqual(parsed.aromaTags, [f.cleanTag]);
});

check('mergeImport strips sensitive keys even when called directly without parseTransfer', () => {
  const f = buildPoisonedTransferEntities();
  const directIncoming = {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: '2026-11-04T00:00:00Z',
    apiKey: secretValues[0],
    secret: secretValues[4],
    ingredients: [f.poisonedIng],
    recipes: [f.poisonedRec],
    recipeCategories: [f.poisonedCat],
    aromaTags: [f.poisonedTag],
  } as unknown as TransferPayload;
  const merged = mergeImport(
    { ingredients: [], recipes: [], recipeCategories: [], aromaTags: [] },
    directIncoming,
  );
  assertNoSecretLeak(JSON.stringify(merged));
  assert.deepEqual(merged.ingredients, [{ ...f.cleanIng, isCustom: true }]);
  assert.deepEqual(merged.recipes, [f.cleanRec]);
  assert.deepEqual(merged.recipeCategories, [f.cleanCategory]);
  assert.deepEqual(merged.aromaTags, [f.cleanTag]);
});

console.log(`Supervisor transfer probes: ${total - failed}/${total} passed`);
if (failed) process.exitCode = 1;
