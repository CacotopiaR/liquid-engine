// Independent supervisor probe; isolated in-memory KV only.
// Run: node --import tsx scripts/verify-import-persistence.ts
import assert from 'node:assert/strict';
import { KeyValueDatabase, MemoryStore } from '../packages/state/src/persistence/database';
import { useLiquidStore } from '../packages/state/src/store/liquidStore';

const fixture = JSON.stringify({
  format: 'liquid-engine.transfer', version: 1, exportedAt: '2026-11-04T00:00:00Z',
  ingredients: [{ id: 'supervisor-import', name: '隔离验收酒', category: 'spirit', abv: 47,
    brix: 0, ta: 0, density: 0.95, aromaTags: [], isHomemade: false }],
  recipes: [], recipeCategories: [], aromaTags: [],
});
let passed = 0;
let failed = 0;
async function check(name: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`); }
}
async function boot(kv = new MemoryStore()) {
  const db = new KeyValueDatabase(kv);
  await useLiquidStore.getState().bootstrap(db);
  return { db, kv };
}
const tables = () => {
  const s = useLiquidStore.getState();
  return { ingredients: s.ingredients, recipes: s.recipes, recipeCategories: s.recipeCategories, aromaTags: s.aromaTags };
};

async function main() {
  await check('successful import survives reload', async () => {
    await boot();
    const merged = useLiquidStore.getState().previewImport(fixture);
    await useLiquidStore.getState().applyImport(merged);
    await useLiquidStore.getState().reload();
    assert.equal(useLiquidStore.getState().ingredients.filter(x => x.id === 'supervisor-import').length, 1);
  });
  await check('failed commit leaves memory and persistent snapshot unchanged', async () => {
    const { db, kv } = await boot();
    const before = structuredClone(tables());
    const diskBefore = kv.snapshot();
    const merged = useLiquidStore.getState().previewImport(fixture);
    // Commit failure injection at the database boundary, before any durable write.
    (db as unknown as { commitLibrary: () => Promise<void> }).commitLibrary = async () => { throw new Error('supervisor injected commit failure'); };
    // The old implementation ignores commitLibrary and will fail this assertion.
    await assert.rejects(useLiquidStore.getState().applyImport(merged));
    assert.deepEqual(tables(), before);
    assert.deepEqual(kv.snapshot(), diskBefore);
  });
  await check('stale preview cannot overwrite a newer local ingredient', async () => {
    await boot();
    const merged = useLiquidStore.getState().previewImport(fixture);
    const old = useLiquidStore.getState().ingredients;
    useLiquidStore.setState({ ingredients: [...old, { ...old[0]!, id: 'newer-local-edit', name: '预览后新建' }] });
    await assert.rejects(useLiquidStore.getState().applyImport(merged));
    assert.ok(useLiquidStore.getState().ingredients.some(x => x.id === 'newer-local-edit'));
  });
  await check('the same preview cannot be committed twice', async () => {
    await boot();
    const merged = useLiquidStore.getState().previewImport(fixture);
    await useLiquidStore.getState().applyImport(merged);
    await assert.rejects(useLiquidStore.getState().applyImport(merged));
  });
  await check('editing during an awaited import cannot be silently lost', async () => {
    const { db } = await boot();
    const commitBoundary = (db as unknown as { commitLibrary: (snapshot: unknown) => Promise<void> });
    const originalCommit = commitBoundary.commitLibrary.bind(db);
    let release!: () => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    commitBoundary.commitLibrary = async snapshot => { entered(); await gate; await originalCommit(snapshot); };
    const merged = useLiquidStore.getState().previewImport(fixture);
    const importing = useLiquidStore.getState().applyImport(merged);
    await enteredPromise;
    const fresh = { ...useLiquidStore.getState().ingredients[0]!, id: 'during-import-edit', name: '提交期间编辑' };
    const editing = useLiquidStore.getState().upsertIngredient(fresh).then(() => true, () => false);
    // Flush immediate optimistic writes/rejections; then allow import to finish.
    await Promise.resolve();
    release();
    await importing;
    const accepted = await editing;
    if (accepted) {
      assert.ok(useLiquidStore.getState().ingredients.some(x => x.id === fresh.id), 'accepted edit was lost in memory');
      assert.ok((await db.ingredients.all()).some(x => x.id === fresh.id), 'accepted edit was lost on disk');
    }
  });
  await check('an earlier in-flight edit cannot overwrite a later import', async () => {
    const { db } = await boot();
    const old = await db.ingredients.all();
    const existingUpsert = db.ingredients.upsert.bind(db.ingredients);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    db.ingredients.upsert = async item => {
      // Emulate a repository read occurring before the import commit.
      const captured = [...old.filter(x => x.id !== item.id), item];
      await gate;
      await db.ingredients.set(captured);
    };
    const edit = { ...old[0]!, id: 'earlier-edit', name: '导入前在途编辑' };
    const editing = useLiquidStore.getState().upsertIngredient(edit);
    const merged = useLiquidStore.getState().previewImport(fixture);
    const importing = useLiquidStore.getState().applyImport(merged).then(() => true, () => false);
    // Allow an unguarded in-memory commit to finish before the earlier write.
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    release();
    const imported = await importing;
    await editing;
    db.ingredients.upsert = existingUpsert;
    assert.ok((await db.ingredients.all()).some(x => x.id === edit.id));
    if (imported) {
      assert.ok((await db.ingredients.all()).some(x => x.id === 'supervisor-import'), 'earlier write erased accepted import');
    }
  });
  await check('unsupported atomic backend refuses before any write', async () => {
    let writes = 0;
    const unsupported = {
      async getItem() { return null; },
      async setItem() { writes++; },
      async removeItem() { writes++; },
    };
    const db = new KeyValueDatabase(unsupported);
    const commit = (db as unknown as { commitLibrary?: (snapshot: unknown) => Promise<void> }).commitLibrary;
    assert.equal(typeof commit, 'function', 'database must expose the agreed commit boundary');
    await assert.rejects(commit!.call(db, { ingredients: [], recipes: [], recipeCategories: [], aromaTags: [] }));
    assert.equal(writes, 0, 'must never downgrade to sequential writes');
  });
  console.log(`Supervisor persistence probes: ${passed}/${passed + failed} passed`);
  if (failed) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
