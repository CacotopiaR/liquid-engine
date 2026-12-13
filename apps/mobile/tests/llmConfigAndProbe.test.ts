/**
 * T3-3 单元测试：识酒 LLM 全参数配置化、URL 安全校验、本地 Ollama 免 Key 与连通性自测。
 * 运行方式：pnpm --filter @liquid/app test
 */

import { MemoryKeyValueAdapter } from '@liquid/state';
import {
  AI_CONFIG_STORAGE_KEY,
  applyAiPreset,
  hasConfiguredLlm,
  loadAiConfig,
  normalizeAiConfig,
  saveAiConfig,
  validateAiBaseUrl,
} from '../src/storage/aiConfig';
import { __setSecretStorageDriverForTests } from '../src/storage/secretStorage';
import { lookupBottleOnline, testLlmConnection } from '../src/services/bottleLookup';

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

async function run(): Promise<void> {
  __setSecretStorageDriverForTests({ platformOs: 'web', secureStore: null });

  let passed = 0;
  let failed = 0;

  async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`PASS ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  await test('URL validation allows https and local LAN http, warns on public http, rejects bad protocols', () => {
    const okHttps = validateAiBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai/');
    assert(okHttps.valid && okHttps.warning === null, 'https should be valid without warning');
    assertEqual(
      okHttps.normalizedUrl,
      'https://generativelanguage.googleapis.com/v1beta/openai',
      'trailing slash stripped',
    );

    const okLan = validateAiBaseUrl('http://192.168.1.20:11434/v1');
    assert(okLan.valid && okLan.isLocalNetwork && !okLan.insecureHttp, 'LAN http should be allowed without insecure warning');

    const warnPublicHttp = validateAiBaseUrl('http://example.com/v1');
    assert(warnPublicHttp.valid && warnPublicHttp.insecureHttp && warnPublicHttp.warning !== null, 'public http should warn');

    const badProto = validateAiBaseUrl('file:///etc/passwd');
    assert(!badProto.valid && badProto.error !== null, 'non-http protocol must fail');
  });

  await test('Legacy v1 config upgrades seamlessly and new advanced fields persist without leaking apiKey', async () => {
    const kv = new MemoryKeyValueAdapter();
    const legacyRaw = JSON.stringify({
      preset: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      enablePublicFallback: false,
    });
    await kv.setItem(AI_CONFIG_STORAGE_KEY, legacyRaw);

    const loadedLegacy = await loadAiConfig(kv);
    assertEqual(loadedLegacy.preset, 'gemini', 'preset preserved');
    assertEqual(loadedLegacy.timeoutMs, 25000, 'default timeout backfilled');
    assertEqual(loadedLegacy.temperature, 0.2, 'default temperature backfilled');
    assertEqual(loadedLegacy.maxTokens, 900, 'default maxTokens backfilled');
    assertEqual(loadedLegacy.visionDetail, 'auto', 'default visionDetail backfilled');
    assertEqual(loadedLegacy.supportsVision, true, 'gemini supportsVision defaults true');

    const updated = {
      ...loadedLegacy,
      apiKey: 'UNIT_TEST_CREDENTIAL_ALPHA',
      timeoutMs: 45000,
      temperature: 0.5,
      maxTokens: 1500,
      visionDetail: 'high' as const,
      supportsVision: false,
      extraPromptHint: '优先中国大陆常见酒名译法',
    };
    await saveAiConfig(updated, kv);

    const storedKvJson = await kv.getItem(AI_CONFIG_STORAGE_KEY);
    assert(storedKvJson !== null, 'config persisted in KV');
    assert(!storedKvJson!.includes('UNIT_TEST_CREDENTIAL_ALPHA'), 'apiKey must never appear in KV JSON');
    assert(!storedKvJson!.includes('"apiKey"'), 'apiKey property must be stripped from KV JSON');

    const reloaded = await loadAiConfig(kv);
    assertEqual(reloaded.timeoutMs, 45000, 'timeoutMs roundtripped');
    assertEqual(reloaded.temperature, 0.5, 'temperature roundtripped');
    assertEqual(reloaded.maxTokens, 1500, 'maxTokens roundtripped');
    assertEqual(reloaded.visionDetail, 'high', 'visionDetail roundtripped');
    assertEqual(reloaded.supportsVision, false, 'supportsVision override roundtripped');
    assertEqual(reloaded.extraPromptHint, '优先中国大陆常见酒名译法', 'extraPromptHint roundtripped');
    assertEqual(reloaded.apiKey, 'UNIT_TEST_CREDENTIAL_ALPHA', 'apiKey loaded from secretStorage');
  });

  await test('Local Ollama preset works keyless and passes configured inference params to request body', async () => {
    const ollamaCfg = normalizeAiConfig({
      ...applyAiPreset('ollama'),
      apiKey: '',
      timeoutMs: 30000,
      temperature: 0.1,
      maxTokens: 1200,
      visionDetail: 'low',
      extraPromptHint: '重点提取泥煤风味',
    });

    assert(hasConfiguredLlm(ollamaCfg), 'ollama should be considered configured without API key');

    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: '拉弗格 10 年单一麦芽威士忌',
                  nameEn: 'Laphroaig 10 Year Old',
                  category: 'spirit',
                  abv: 40,
                  aromaTagIds: ['peat'],
                  suggestedNewTags: [],
                  confidence: 0.91,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await lookupBottleOnline({
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
      hintText: 'Laphroaig 10',
      config: ollamaCfg,
      ingredients: [],
      customTags: [],
      fetchImpl: mockFetch,
    });

    assertEqual(capturedUrl, 'http://127.0.0.1:11434/v1/chat/completions', 'endpoint resolved cleanly');
    assert(!('Authorization' in capturedHeaders), 'keyless Ollama must not send Authorization header');
    assertEqual(capturedBody.model, 'qwen2.5vl:7b', 'model passed');
    assertEqual(capturedBody.temperature, 0.1, 'temperature passed');
    assertEqual(capturedBody.max_tokens, 1200, 'max_tokens passed');

    const msgs = capturedBody.messages as Array<{ role: string; content: unknown }>;
    assert(
      typeof msgs[0]?.content === 'string' && msgs[0].content.includes('重点提取泥煤风味'),
      'extraPromptHint injected into system prompt',
    );
    const userContent = msgs[1]?.content as Array<{ type: string; image_url?: { detail?: string } }>;
    assertEqual(userContent[0]?.image_url?.detail, 'low', 'visionDetail passed into image_url part');
    assert(result.enriched !== null && result.enriched.draft.name.includes('拉弗格'), 'enriched draft returned');
  });

  await test('testLlmConnection reports structured diagnostics for 200 / 401 / 404 without leaking key', async () => {
    const cfg = normalizeAiConfig({
      ...applyAiPreset('openai'),
      apiKey: 'UNIT_TEST_PROBE_SECRET_NEVER_ECHO',
    });

    const okRes = await testLlmConnection(cfg, {
      fetchImpl: (async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    assert(okRes.ok && okRes.statusCode === 200, '200 probe succeeds');

    const authFail = await testLlmConnection(cfg, {
      fetchImpl: (async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
    });
    assert(!authFail.ok && authFail.statusCode === 401, '401 probe reports auth error');
    assert(!JSON.stringify(authFail).includes('UNIT_TEST_PROBE_SECRET_NEVER_ECHO'), '401 error never leaks apiKey');

    const notFound = await testLlmConnection(cfg, {
      fetchImpl: (async () => new Response('not found', { status: 404 })) as typeof fetch,
    });
    assert(!notFound.ok && notFound.statusCode === 404, '404 probe reports path/model error');
  });

  console.log(`Mobile LLM config & probe tests: ${passed}/${passed + failed} passed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

void run();
