/**
 * T0-1b 单元测试：LLM API Key SecureStore 隔离存储、Web 内存降级与旧数据无损热迁移。
 * 运行方式：pnpm --filter @liquid/app test
 */

// 在纯 Node 环境下为 @react-native-async-storage/async-storage 的 Web shim 提供内存态 localStorage，
// 从而可以端到端验证 AsyncStorage / localStorage 中绝不残留明文 apiKey。
const mockLocalStorageBacking = new Map<string, string>();
const mockLocalStorage = {
  get length(): number {
    return mockLocalStorageBacking.size;
  },
  clear(): void {
    mockLocalStorageBacking.clear();
  },
  getItem(key: string): string | null {
    return mockLocalStorageBacking.has(key) ? (mockLocalStorageBacking.get(key) ?? null) : null;
  },
  key(index: number): string | null {
    return Array.from(mockLocalStorageBacking.keys())[index] ?? null;
  },
  removeItem(key: string): void {
    mockLocalStorageBacking.delete(key);
  },
  setItem(key: string, value: string): void {
    mockLocalStorageBacking.set(key, String(value));
  },
};
if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
  (globalThis as unknown as { window: { localStorage: typeof mockLocalStorage } }).window = {
    localStorage: mockLocalStorage,
  };
}

import {
  readStorageKey,
  removeStorageKey,
  writeStorageKey,
} from '../src/storage/AsyncStorageAdapter';
import {
  AI_CONFIG_STORAGE_KEY,
  clearAiConfig,
  DEFAULT_AI_CONFIG,
  loadAiConfig,
  saveAiConfig,
} from '../src/storage/aiConfig';
import {
  __setSecretStorageDriverForTests,
  deleteApiKey,
  getApiKey,
  getSecretStorageMode,
  isSecretStoragePersistent,
  LLM_API_KEY_STORAGE_KEY,
  resolveSecretStorageMode,
  type SecureStoreLike,
} from '../src/storage/secretStorage';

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

function createMockSecureStore(options?: {
  available?: boolean;
  failOnSet?: boolean;
}): {
  driver: SecureStoreLike;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const available = options?.available ?? true;
  const failOnSet = options?.failOnSet ?? false;
  const driver: SecureStoreLike = {
    async isAvailableAsync(): Promise<boolean> {
      return available;
    },
    async getItemAsync(key: string): Promise<string | null> {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      if (failOnSet) {
        throw new Error('simulated keystore unavailable');
      }
      store.set(key, value);
    },
    async deleteItemAsync(key: string): Promise<void> {
      store.delete(key);
    },
  };
  return { driver, store };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    mockLocalStorageBacking.clear();
    await removeStorageKey(AI_CONFIG_STORAGE_KEY);
    __setSecretStorageDriverForTests(null);
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    mockLocalStorageBacking.clear();
    await removeStorageKey(AI_CONFIG_STORAGE_KEY);
    __setSecretStorageDriverForTests(null);
  }
}

async function run(): Promise<void> {
  const sampleCredential = 'demo-credential-unit-test-value-001';
  const legacyCredential = 'demo-legacy-credential-unit-test-002';

  await test('native secure_store: save isolates apiKey out of AsyncStorage and roundtrips cleanly', async () => {
    const { driver, store } = createMockSecureStore();
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: driver });

    assertEqual(await resolveSecretStorageMode(), 'secure_store', 'mode should be secure_store');
    assertEqual(isSecretStoragePersistent(), true, 'should report persistent on native');

    await saveAiConfig({
      ...DEFAULT_AI_CONFIG,
      preset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: `  ${sampleCredential}  `,
      enablePublicFallback: false,
    });

    const rawAsync = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assert(rawAsync !== null, 'non-sensitive config must persist to AsyncStorage');
    assert(!rawAsync!.includes('apiKey'), 'AsyncStorage JSON must not contain apiKey field');
    assert(!rawAsync!.includes(sampleCredential), 'AsyncStorage JSON must not contain credential value');

    assertEqual(
      store.get(LLM_API_KEY_STORAGE_KEY),
      sampleCredential,
      'SecureStore must hold trimmed credential',
    );

    const loaded = await loadAiConfig();
    assertEqual(loaded.preset, 'openai', 'preset restored');
    assertEqual(loaded.model, 'gpt-4o-mini', 'model restored');
    assertEqual(loaded.enablePublicFallback, false, 'fallback flag restored');
    assertEqual(loaded.apiKey, sampleCredential, 'apiKey restored from SecureStore');

    await clearAiConfig();
    assertEqual(store.has(LLM_API_KEY_STORAGE_KEY), false, 'SecureStore cleared');
    assertEqual(await readStorageKey(AI_CONFIG_STORAGE_KEY), null, 'AsyncStorage cleared');
    assertEqual(await getApiKey(), null, 'getApiKey returns null after clear');
  });

  await test('legacy migration: moves plaintext apiKey from AsyncStorage to SecureStore and scrubs old JSON idempotently', async () => {
    const { driver, store } = createMockSecureStore();
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: driver });

    await writeStorageKey(
      AI_CONFIG_STORAGE_KEY,
      JSON.stringify({
        preset: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        model: 'glm-4v-flash',
        apiKey: legacyCredential,
        enablePublicFallback: true,
      }),
    );

    const firstLoad = await loadAiConfig();
    assertEqual(firstLoad.apiKey, legacyCredential, 'first load returns migrated key');
    assertEqual(
      store.get(LLM_API_KEY_STORAGE_KEY),
      legacyCredential,
      'SecureStore receives migrated key',
    );

    const scrubbedRaw = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assert(scrubbedRaw !== null, 'AsyncStorage keeps non-sensitive fields after scrub');
    assert(!scrubbedRaw!.includes('apiKey'), 'legacy apiKey field must be scrubbed');
    assert(!scrubbedRaw!.includes(legacyCredential), 'legacy key value must be scrubbed');

    const secondLoad = await loadAiConfig();
    assertEqual(secondLoad.apiKey, legacyCredential, 'subsequent load remains idempotent');
  });

  await test('interrupted migration: reuses existing SecureStore key and scrubs stale AsyncStorage key', async () => {
    const { driver, store } = createMockSecureStore();
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: driver });
    store.set(LLM_API_KEY_STORAGE_KEY, sampleCredential);

    await writeStorageKey(
      AI_CONFIG_STORAGE_KEY,
      JSON.stringify({
        preset: 'qwen',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen-vl-plus',
        apiKey: legacyCredential,
        enablePublicFallback: true,
      }),
    );

    const loaded = await loadAiConfig();
    assertEqual(loaded.apiKey, sampleCredential, 'prefers already-migrated SecureStore key');
    const scrubbedRaw = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assert(scrubbedRaw !== null && !scrubbedRaw.includes('apiKey'), 'stale legacy key scrubbed');
  });

  await test('migration failure protection: preserves legacy AsyncStorage key when SecureStore setItemAsync throws', async () => {
    const { driver, store } = createMockSecureStore({ failOnSet: true });
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: driver });

    const originalLegacyJson = JSON.stringify({
      preset: 'zhipu',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4v-flash',
      apiKey: legacyCredential,
      enablePublicFallback: true,
    });
    await writeStorageKey(AI_CONFIG_STORAGE_KEY, originalLegacyJson);

    const loaded = await loadAiConfig();
    assertEqual(loaded.apiKey, legacyCredential, 'still returns usable in-memory key');
    assertEqual(store.size, 0, 'SecureStore remained empty after failure');

    const preservedRaw = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assertEqual(
      preservedRaw,
      originalLegacyJson,
      'legacy AsyncStorage record must NOT be deleted when SecureStore write fails',
    );
  });

  await test('native write failure: saveAiConfig rejects and never writes apiKey to AsyncStorage', async () => {
    const { driver } = createMockSecureStore({ failOnSet: true });
    __setSecretStorageDriverForTests({ platformOs: 'android', secureStore: driver });

    let threw = false;
    try {
      await saveAiConfig({
        ...DEFAULT_AI_CONFIG,
        apiKey: sampleCredential,
      });
    } catch {
      threw = true;
    }
    assert(threw, 'saveAiConfig must propagate SecureStore write error');
    const rawAsync = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assert(
      rawAsync === null || !rawAsync.includes(sampleCredential),
      'failed native save must never fall back to AsyncStorage plaintext',
    );
  });

  await test('web memory_only fallback: reports non-persistent and never persists apiKey to AsyncStorage', async () => {
    __setSecretStorageDriverForTests({ platformOs: 'web', secureStore: null });

    assertEqual(getSecretStorageMode(), 'memory_only', 'sync mode on web is memory_only');
    assertEqual(await resolveSecretStorageMode(), 'memory_only', 'async mode on web is memory_only');
    assertEqual(isSecretStoragePersistent(), false, 'web mode must report non-persistent');

    await saveAiConfig({
      ...DEFAULT_AI_CONFIG,
      preset: 'deepseek',
      apiKey: sampleCredential,
    });

    const rawAsync = await readStorageKey(AI_CONFIG_STORAGE_KEY);
    assert(rawAsync !== null, 'non-sensitive config persisted');
    assert(!rawAsync!.includes('apiKey'), 'AsyncStorage must not contain apiKey on web');
    assert(!rawAsync!.includes(sampleCredential), 'AsyncStorage must not contain key value on web');
    for (const [k, v] of mockLocalStorageBacking.entries()) {
      assert(!k.includes('api_key') && !v.includes(sampleCredential), 'localStorage must never hold apiKey');
    }

    assertEqual(await getApiKey(), sampleCredential, 'key readable from process memory in session');
    await deleteApiKey();
    assertEqual(await getApiKey(), null, 'deleteApiKey clears process memory key');
  });

  console.log(`Mobile secret storage tests: ${passed}/${passed + failed} passed`);
  if (failed > 0) {
    throw new Error(`${failed} mobile secret storage test(s) failed`);
  }
}

void run().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  const proc = (globalThis as { process?: { exitCode?: number } }).process;
  if (proc) proc.exitCode = 1;
});
