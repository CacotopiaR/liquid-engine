// Supervisor acceptance probe. Run: node --import tsx scripts/verify-transfer-safety.ts
// In-memory only: never reads or writes a user's database.
import assert from 'node:assert/strict';
import { mergeImport, parseTransfer, TransferFormatError } from '../packages/core/src/transfer/transfer';
import type { Ingredient, Recipe } from '../packages/types/src';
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
let failed = 0;
function check(name: string, run: () => void) {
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
console.log(`Supervisor transfer probes: ${8 - failed}/8 passed`);
if (failed) process.exitCode = 1;
