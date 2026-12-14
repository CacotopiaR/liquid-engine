/**
 * 设置模块核心服务单测（版本检测、HMI 门控、离线法律文档、持久化迁移）。
 * 运行方式：pnpm --filter @liquid/app test
 */

let vibrateCount = 0;
let lastKeepScreenOn: boolean | null = null;
const openedUrls: string[] = [];

// 在加载依赖 react-native 的移动端服务前注入最小原生替身
const modApi = require('node:module') as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const origLoad = modApi._load;
modApi._load = function (request: string, parent: unknown, isMain: boolean): unknown {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android', Version: 35 },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeModules: {
        LiquidBarNative: {
          setKeepScreenOn: (enabled: boolean) => {
            lastKeepScreenOn = enabled;
          },
          copyToClipboard: async () => true,
        },
      },
      Vibration: {
        vibrate: () => {
          vibrateCount += 1;
        },
      },
      Linking: {
        canOpenURL: async () => true,
        openURL: async (url: string) => {
          openedUrls.push(url);
        },
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

function assert(cond: boolean, message: string): void {
  if (!cond) {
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
  const { MemoryKeyValueAdapter } = await import('@liquid/state');
  const { openExternalUrl, triggerHaptic } = await import('../src/native/barNative');
  const {
    getAppVersionInfo,
    hmiControllerService,
    legalDocumentService,
    SettingsStorageService,
    VersionCheckService,
  } = await import('../src/services/settings');

  // 1. 当前版本读取
  const versionInfo = getAppVersionInfo();
  assert(/^\d+\.\d+\.\d+/.test(versionInfo.version), `合法 SemVer 版本号: ${versionInfo.version}`);
  assertEqual(versionInfo.source, 'app_config', '零原生改动模式应由 app.json 读取版本号');

  // 2. 版本检测：发现新版本 + ETag 304 缓存命中 + 403 限流 + 离线降级
  const kv = new MemoryKeyValueAdapter();
  let fetchCalls = 0;
  let lastIfNoneMatch: string | undefined;

  const updateService = new VersionCheckService({
    getVersionInfo: () => ({
      version: '0.4.1',
      buildCode: 15,
      platform: 'android',
      source: 'app_config',
    }),
    getStorage: () => kv,
    cacheTtlMs: 30 * 60 * 1000,
    openUrl: async (url) => {
      openedUrls.push(url);
      return true;
    },
    fetchImpl: (async (_url, init) => {
      fetchCalls += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      lastIfNoneMatch = headers['If-None-Match'];
      if (fetchCalls === 1) {
        return {
          ok: true,
          status: 200,
          headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? '"etag-v050"' : null) },
          json: async () => ({
            tag_name: 'v0.5.0',
            name: 'Liquid Engine v0.5.0',
            body: '新增设置模块与版本检测。',
            html_url: 'https://github.com/CacotopiaR/liquid-engine/releases/tag/v0.5.0',
            published_at: '2026-12-14T12:00:00Z',
          }),
        } as unknown as Response;
      }
      return {
        ok: false,
        status: 304,
        headers: { get: () => null },
      } as unknown as Response;
    }) as typeof fetch,
  });

  const r1 = await updateService.checkForUpdate({ forceRefresh: true });
  assertEqual(r1.status, 'update_available', '0.4.1 对比 v0.5.0 应判定有更新');
  assertEqual(r1.latestVersion, '0.5.0', '规范化最新版本号');
  assertEqual(r1.fromCache, false, '首次网络检测非缓存');

  // 缓存有效期内非强刷不触发网络请求
  const rCached = await updateService.checkForUpdate({ forceRefresh: false });
  assertEqual(fetchCalls, 1, '缓存 TTL 内不重复请求 GitHub API');
  assertEqual(rCached.fromCache, true, '命中本地缓存');

  // 强制刷新应携带 ETag 并兼容 304
  const r304 = await updateService.checkForUpdate({ forceRefresh: true });
  assertEqual(fetchCalls, 2, '强刷发起第二次请求');
  assertEqual(lastIfNoneMatch, '"etag-v050"', '强刷携带 If-None-Match ETag');
  assertEqual(r304.status, 'update_available', '304 复用已缓存版本判定');

  // 恶意域名 Release URL 必须回落至仓库官方 Releases 页
  await updateService.openReleasePage('https://evil.example.com/fake.apk');
  assertEqual(
    openedUrls[openedUrls.length - 1],
    'https://github.com/CacotopiaR/liquid-engine/releases',
    '非官方仓库域名必须被白名单拦截并回退',
  );

  // 403 限流与网络断网优雅降级
  const rateLimitedService = new VersionCheckService({
    getVersionInfo: () => versionInfo,
    getStorage: () => new MemoryKeyValueAdapter(),
    fetchImpl: (async () => ({ ok: false, status: 403, headers: { get: () => null } })) as unknown as typeof fetch,
  });
  const rLimit = await rateLimitedService.checkForUpdate({ forceRefresh: true });
  assertEqual(rLimit.status, 'rate_limited', '403 应返回 rate_limited');

  const offlineService = new VersionCheckService({
    getVersionInfo: () => versionInfo,
    getStorage: () => new MemoryKeyValueAdapter(),
    fetchImpl: (async () => {
      throw new Error('Network down');
    }) as unknown as typeof fetch,
  });
  const rOff = await offlineService.checkForUpdate({ forceRefresh: true });
  assertEqual(rOff.status, 'offline', '网络异常应安全降级为 offline');

  // 3. HMI 门控与安全外链白名单
  vibrateCount = 0;
  hmiControllerService.setHapticsEnabled(true);
  triggerHaptic('tap');
  assertEqual(vibrateCount, 1, '开启触觉反馈后触发震动');

  hmiControllerService.setHapticsEnabled(false);
  triggerHaptic('step_done');
  assertEqual(vibrateCount, 1, '关闭触觉反馈后全局静音');

  hmiControllerService.setHapticsEnabled(true);
  await hmiControllerService.applyKeepScreenOn(true);
  assertEqual(lastKeepScreenOn, true, 'WakeLock 桥接开启生效');
  await hmiControllerService.applyKeepScreenOn(false);
  assertEqual(lastKeepScreenOn, false, 'WakeLock 桥接释放生效');

  assertEqual(await openExternalUrl('javascript:alert(1)'), false, '阻断非 HTTPS 危险协议');
  assertEqual(await openExternalUrl('http://example.com'), false, '仅允许 HTTPS 外部链接');

  // 4. SettingsStorageService 旧键迁移与持久化
  const storageKv = new MemoryKeyValueAdapter();
  await storageKv.setItem('liquid.themeMode.v1', 'light');
  const storageSvc = new SettingsStorageService(() => storageKv);
  const migrated = await storageSvc.load();
  assertEqual(migrated.themePreference, 'light', '自动读取旧键 liquid.themeMode.v1');
  assert((await storageKv.getItem('liquid.settings.v1')) !== null, '迁移后补写 liquid.settings.v1');

  // 5. 离线法律与开源许可文档
  const docs = legalDocumentService.listDocuments();
  assertEqual(docs.length, 3, '包含使用协议、隐私政策、开源许可 3 篇离线文档');
  const oss = legalDocumentService.getOpenSourceNotices();
  assertEqual(oss.projectLicenseName, 'MIT License', '项目许可证为 MIT License');
  assert(oss.projectLicenseText.includes('Copyright (c) 2026 CacotopiaR'), '包含 MIT 版权声明');
  assert(oss.thirdPartyNotices.length >= 5, '包含核心第三方开源组件清单');
  assert(
    legalDocumentService.formatDocumentPlainText('privacy').includes('expo-secure-store'),
    '隐私政策包含密钥隔离说明',
  );

  console.log('✅ settingsServices.test.ts PASSED (all checks)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
