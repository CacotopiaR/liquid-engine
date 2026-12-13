/**
 * T2-1 单元测试：LegacyAsyncStorageAdapter、移动端统一存储门面（DI）与非敏感 KV 路由隔离。
 * 运行方式：pnpm --filter @liquid/app test
 */

import {
  AtomicCommitUnsupportedError,
  KeyValueDatabase,
  MemoryKeyValueAdapter,
  registerStorageAdapters,
  resetStorageAdapters,
} from '@liquid/state';
import {
  createLegacyAsyncStorageAdapter,
  type AsyncStorageLike,
} from '../src/storage/LegacyAsyncStorageAdapter';
import {
  bootstrapLocalLibrary,
  canCommitAtomically,
  getAppKeyValueStorage,
  getStorageCapabilities,
  hasPersistentStorage,
  loadThemePreference,
  saveThemePreference,
} from '../src/storage/localStorage';
import {
  AI_CONFIG_STORAGE_KEY,
  DEFAULT_AI_CONFIG,
  loadAiConfig,
  saveAiConfig,
} from '../src/storage/aiConfig';
import {
  __setSecretStorageDriverForTests,
  LLM_API_KEY_STORAGE_KEY,
  type SecureStoreLike,
} from '../src/storage/secretStorage';
import {
  FEEDBACK_DRAFTS_STORAGE_KEY,
  offlineDraftFeedbackStore,
} from '../src/services/feedback/draftStore';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed: ${message} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`,
    );
  }
}

function createMockNativeAsyncStorage(options?: {
  withMultiSet?: boolean;
  failMultiSet?: boolean;
}): { driver: AsyncStorageLike; backing: Map<string, string>; calls: string[] } {
  const backing = new Map<string, string>();
  const calls: string[] = [];
  const driver: AsyncStorageLike = {
    async getItem(key: string): Promise<string | null> {
      calls.push(`getItem:${key}`);
      return backing.get(key) ?? null;
    },
    async setItem(key: string, value: string): Promise<void> {
      calls.push(`setItem:${key}`);
      backing.set(key, value);
    },
    async removeItem(key: string): Promise<void> {
      calls.push(`removeItem:${key}`);
      backing.delete(key);
    },
    async multiGet(keys: readonly string[]) {
      calls.push(`multiGet:${keys.length}`);
      return keys.map((k) => [k, backing.get(k) ?? null] as const);
    },
    async multiRemove(keys: readonly string[]) {
      calls.push(`multiRemove:${keys.length}`);
      for (const k of keys) backing.delete(k);
    },
    async getAllKeys() {
      calls.push('getAllKeys');
      return [...backing.keys()];
    },
  };

  if (options?.withMultiSet !== false) {
    driver.multiSet = async (pairs: [string, string][]) => {
      calls.push(`multiSet:${pairs.length}`);
      if (options?.failMultiSet) {
        throw new Error('simulated multiSet failure');
      }
      for (const [k, v] of pairs) {
        backing.set(k, v);
      }
    };
  }

  return { driver, backing, calls };
}

function createMockSecureStore(): { driver: SecureStoreLike; store: Map<string, string> } {
  const store = new Map<string, string>();
  const driver: SecureStoreLike = {
    async isAvailableAsync() {
      return true;
    },
    async getItemAsync(key: string) {
      return store.get(key) ?? null;
    },
    async setItemAsync(key: string, value: string) {
      store.set(key, value);
    },
    async deleteItemAsync(key: string) {
      store.delete(key);
    },
  };
  return { driver, store };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    resetStorageAdapters();
    __setSecretStorageDriverForTests(null);
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    resetStorageAdapters();
    __setSecretStorageDriverForTests(null);
  }
}

async function run(): Promise<void> {
  await test('LegacyAsyncStorageAdapter: routes native multiGet/multiSet/multiRemove/getAllKeys and exposes capabilities', async () => {
    const { driver, backing, calls } = createMockNativeAsyncStorage();
    const adapter = createLegacyAsyncStorageAdapter(driver);

    assertEqual(adapter.capabilities.driver, 'async-storage', 'driver is async-storage');
    assertEqual(adapter.capabilities.persistent, true, 'persistent is true');
    assertEqual(adapter.capabilities.atomicBatch, true, 'atomicBatch is true when multiSet exists');

    await adapter.setMany([
      ['a', '1'],
      ['b', '2'],
    ]);
    assert(calls.includes('multiSet:2'), 'uses native multiSet');

    const batch = await adapter.getMany(['a', 'b', 'c']);
    assertEqual(batch.get('a'), '1', 'reads a');
    assertEqual(batch.get('b'), '2', 'reads b');
    assertEqual(batch.get('c'), null, 'missing key is null');

    const keys = await adapter.getAllKeys();
    assertEqual(keys.sort().join(','), 'a,b', 'enumerates keys');

    await adapter.removeMany(['a']);
    assertEqual(backing.has('a'), false, 'multiRemove deletes key');
    assertEqual(backing.get('b'), '2', 'other keys untouched');
  });

  await test('LegacyAsyncStorageAdapter: rejects non-atomic commit without falling back to setItem', async () => {
    const { driver, calls } = createMockNativeAsyncStorage({ withMultiSet: false });
    const adapter = createLegacyAsyncStorageAdapter(driver);

    assertEqual(adapter.capabilities.persistent, true, 'driver is persistent');
    assertEqual(adapter.capabilities.atomicBatch, false, 'atomicBatch is false without multiSet');

    const db = new KeyValueDatabase(adapter);
    assertEqual(db.capabilities.atomicCommit, false, 'db reflects atomicCommit=false');

    let caught: unknown = null;
    try {
      await db.commitLibrary({
        ingredients: [],
        recipes: [],
        recipeCategories: [],
        aromaTags: [],
      });
    } catch (err) {
      caught = err;
    }
    assert(
      caught instanceof AtomicCommitUnsupportedError,
      'commitLibrary throws AtomicCommitUnsupportedError',
    );
    assertEqual(calls.length, 0, 'no fallback setItem calls executed');
  });

  await test('LegacyAsyncStorageAdapter(null): pure memory fallback supports atomic batch and reports non-persistent', async () => {
    const adapter = createLegacyAsyncStorageAdapter(null);
    assertEqual(adapter.capabilities.driver, 'memory', 'driver is memory');
    assertEqual(adapter.capabilities.persistent, false, 'persistent is false');
    assertEqual(adapter.capabilities.atomicBatch, true, 'memory setMany is atomic');

    await adapter.setMany([
      ['x', '10'],
      ['y', '20'],
    ]);
    assertEqual(await adapter.getItem('x'), '10', 'reads x');
    assertEqual((await adapter.getAllKeys()).sort().join(','), 'x,y', 'lists memory keys');
  });

  await test('DI wiring: theme, feedback drafts, and non-sensitive AI config follow injected KV while apiKey stays in secretStorage', async () => {
    const injectedKv = new MemoryKeyValueAdapter();
    const injectedDocs = new KeyValueDatabase(injectedKv);
    const { driver: secureDriver, store: secureMap } = createMockSecureStore();
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: secureDriver });

    registerStorageAdapters({ kv: injectedKv, documents: injectedDocs });
    assertEqual(getAppKeyValueStorage(), injectedKv, 'app KV resolves to injected adapter');
    assertEqual(hasPersistentStorage(), false, 'memory adapter reports non-persistent');
    assertEqual(canCommitAtomically(), true, 'memory adapter supports atomic commit');
    assertEqual(getStorageCapabilities().documents.fullTextSearch, false, 'KV DB has no FTS5');

    // Theme preference routes through injected KV
    await saveThemePreference('light');
    assertEqual(await loadThemePreference(), 'light', 'theme persisted to injected KV');
    assertEqual(await injectedKv.getItem('liquid.themeMode.v1'), 'light', 'theme key stored');

    // Offline feedback drafts route through injected KV
    const draft = await offlineDraftFeedbackStore.saveDraft({
      category: 'bug',
      title: 'Adapter DI check',
      description: 'Draft stored via injected KV adapter',
      includeDiagnostics: false,
    });
    const drafts = await offlineDraftFeedbackStore.listDrafts();
    assertEqual(drafts.length, 1, 'saved 1 draft');
    assertEqual(drafts[0]!.id, draft.id, 'draft id matches');
    assert(
      (await injectedKv.getItem(FEEDBACK_DRAFTS_STORAGE_KEY)) !== null,
      'draft persisted in injected KV',
    );

    // AI config non-sensitive fields go to injected KV; apiKey strictly isolated to secretStorage
    const sampleKey = 'demo-t2-1-isolated-secret-value';
    await saveAiConfig({
      ...DEFAULT_AI_CONFIG,
      preset: 'openai',
      model: 'gpt-4o-mini',
      apiKey: sampleKey,
    });
    const rawAi = await injectedKv.getItem(AI_CONFIG_STORAGE_KEY);
    assert(rawAi !== null, 'non-sensitive AI config persisted to injected KV');
    assert(!rawAi!.includes('apiKey'), 'injected KV must never contain apiKey field');
    assert(!rawAi!.includes(sampleKey), 'injected KV must never contain credential value');
    assertEqual(secureMap.get(LLM_API_KEY_STORAGE_KEY), sampleKey, 'secretStorage holds credential');

    const loadedAi = await loadAiConfig();
    assertEqual(loadedAi.apiKey, sampleKey, 'loadAiConfig rehydrates apiKey from secretStorage');

    // bootstrapLocalLibrary with override seeds injected repository
    await bootstrapLocalLibrary({ kv: injectedKv, documents: injectedDocs });
    assert((await injectedDocs.ingredients.all()).length > 30, 'bootstrap seeded ingredients');
  });

  console.log(`Mobile storage adapter tests: ${passed}/${passed + failed} passed`);
  if (failed > 0) {
    throw new Error(`${failed} mobile storage adapter test(s) failed`);
  }
}

void run().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  const proc = (globalThis as { process?: { exitCode?: number } }).process;
  if (proc) proc.exitCode = 1;
});
