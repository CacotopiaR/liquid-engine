// Supervisor probe of adapter wiring; stubs native module, not a device test.
// Run: node scripts/verify-android-storage.cjs
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
const calls = [];
const native = {
  async getItem() { return null; },
  async setItem(...args) { calls.push(['setItem', args]); },
  async removeItem() {},
  async multiSet(entries) { calls.push(['multiSet', entries]); },
};
Module._load = function(request, parent, isMain) {
  if (request === '@react-native-async-storage/async-storage') return { default: native };
  if (request === 'react-native') return { Platform: { OS: 'android' } };
  return originalLoad.call(this, request, parent, isMain);
};
require('tsx/cjs');
const { AsyncStorageAdapter } = require('../apps/mobile/src/storage/AsyncStorageAdapter.ts');
const { KeyValueDatabase } = require('../packages/state/src/persistence/database.ts');
async function main() {
  const adapter = new AsyncStorageAdapter();
  assert.equal(typeof adapter.setMany, 'function', 'Android adapter must expose atomic batch capability');
  const db = new KeyValueDatabase(adapter);
  await db.commitLibrary({ ingredients: [], recipes: [], recipeCategories: [], aromaTags: [] });
  assert.equal(calls.length, 1, 'must make exactly one native call');
  assert.equal(calls[0][0], 'multiSet', 'must not perform sequential setItem writes');
  assert.deepEqual(calls[0][1].map(([key]) => key).sort(), [
    'liquid.ingredients.v1', 'liquid.recipes.v1', 'liquid.recipe-categories.v1', 'liquid.aromatags.v1',
  ].sort());
  for (const [, value] of calls[0][1]) assert.deepEqual(JSON.parse(value), []);
  native.multiSet = async () => { throw new Error('native injected failure'); };
  await assert.rejects(db.commitLibrary({ ingredients: [], recipes: [], recipeCategories: [], aromaTags: [] }), /native injected failure/);
  assert.equal(db.pendingWriteCount, 0, 'failure must release in-flight counter');
  console.log('PASS Android adapter routes four tables through one multiSet and propagates failure');
  console.log('Scope: mocked native boundary; actual Android launch and SQLite runtime remain device checks.');
}
void main().catch(error => { console.error(error.message); process.exitCode = 1; });
