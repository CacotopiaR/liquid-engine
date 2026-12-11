/**
 * 用户反馈接口体系行为验证脚本
 *
 * 验证范围：
 *   1. `.github/ISSUE_TEMPLATE/` 4 个模板文件结构与 `blank_issues_enabled: false`
 *   2. `GitHubIssueFeedbackTransport` 预填 URL 参数、超长正文安全截断（含中文/代理对）及浏览器失败降级
 *   3. `collectSanitizedDiagnostics` 隐私脱敏字段白名单校验
 *   4. `OfflineDraftFeedbackStore` 离线存储、更新、联网提交自动清理与失败保留
 *   5. `createFeedbackTransport` 根据 `FEEDBACK_ENDPOINT` 环境变量自动切换通道
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '..');

// 为 Node 环境提供最小 react-native / @liquid/core 替身以加载移动端服务层
const origResolve = Module._resolveFilename;
const origLoad = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android', Version: 34 },
      Linking: {
        canOpenURL: async () => true,
        openURL: async () => undefined,
      },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeModules: {},
      Vibration: { vibrate: () => undefined },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

require('tsx/cjs');

const {
  GitHubIssueFeedbackTransport,
  OfflineDraftFeedbackStore,
  collectSanitizedDiagnostics,
  createFeedbackTransport,
} = require(path.join(ROOT, 'apps', 'mobile', 'src', 'services', 'feedback', 'index.ts'));

let pass = 0;
let fail = 0;

function check(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${extra ? ` -> ${extra}` : ''}`);
  }
}

async function run() {
  console.log('\nLiquid Engine 反馈接口体系验证\n');

  // 1. Issue 模板文件校验
  const templateDir = path.join(ROOT, '.github', 'ISSUE_TEMPLATE');
  const expectedFiles = [
    'bug_report.yml',
    'feature_request.yml',
    'data_submission.yml',
    'config.yml',
  ];
  for (const f of expectedFiles) {
    check(`.github/ISSUE_TEMPLATE/${f} 存在`, fs.existsSync(path.join(templateDir, f)));
  }
  const configYaml = fs.readFileSync(path.join(templateDir, 'config.yml'), 'utf8');
  check('config.yml 禁用 blank_issues_enabled', /blank_issues_enabled:\s*false/.test(configYaml));

  // 2. 脱敏诊断白名单校验
  const diag = collectSanitizedDiagnostics(false);
  const diagKeys = Object.keys(diag).sort();
  const expectedKeys = ['appVersion', 'isOnline', 'platform', 'schemaVersion', 'timestamp', 'userAgent'];
  check(
    'collectSanitizedDiagnostics 仅包含 6 个脱敏字段',
    JSON.stringify(diagKeys) === JSON.stringify(expectedKeys),
    JSON.stringify(diagKeys),
  );
  check('collectSanitizedDiagnostics 不含配方或密钥字段', !('recipes' in diag) && !('apiKey' in diag));

  // 3. GitHubIssueFeedbackTransport URL 生成与截断校验
  let openedUrl = '';
  const ghTransport = new GitHubIssueFeedbackTransport({
    maxUrlLength: 2000,
    openUrl: async (url) => {
      openedUrl = url;
      return true;
    },
  });

  const normalPayload = {
    category: 'bug',
    title: '称重页单位切换异常',
    description: '在飞行模式下切换浓浆模式后页面数值未同步。',
    includeDiagnostics: true,
    diagnostics: diag,
  };
  const normalResult = await ghTransport.submit(normalPayload);
  check('GitHub 预填 URL 提交成功', normalResult.ok === true && normalResult.channel === 'github_issue');
  check(
    'GitHub URL 指向仓库 issues/new 且携带 template/labels/title/body',
    openedUrl.startsWith('https://github.com/CacotopiaR/liquid-engine/issues/new?') &&
      openedUrl.includes('template=bug_report.yml') &&
      openedUrl.includes('labels=bug%2Ctriage') &&
      openedUrl.includes('title=') &&
      openedUrl.includes('body='),
    openedUrl.slice(0, 180),
  );
  check('常规长度反馈不触发截断', normalResult.truncated === false);

  // 超长中文 + emoji 代理对截断测试
  const hugePayload = {
    category: 'feature',
    title: '支持多段冷萃计时',
    description: '🍸吧台痛点场景说明：'.repeat(300),
    includeDiagnostics: true,
    diagnostics: diag,
  };
  const hugeResult = await ghTransport.submit(hugePayload);
  check(
    '超长反馈自动截断且总 URL 长度严格 <= maxUrlLength',
    hugeResult.truncated === true &&
      typeof hugeResult.targetUrl === 'string' &&
      hugeResult.targetUrl.length <= 2000,
    `len=${hugeResult.targetUrl?.length}`,
  );
  check(
    '截断时保留完整 Markdown 供剪贴板兜底',
    hugeResult.markdown.length > 2000 && hugeResult.markdown.includes('🍸吧台痛点场景说明'),
  );

  // 浏览器拉起失败兜底
  const failTransport = new GitHubIssueFeedbackTransport({
    openUrl: async () => false,
  });
  const failResult = await failTransport.submit(normalPayload);
  check('浏览器拉起失败返回 ok:false 且不抛异常', failResult.ok === false && failResult.markdown.length > 0);

  // 4. OfflineDraftFeedbackStore 测试
  const mem = new Map();
  const draftStore = new OfflineDraftFeedbackStore({
    getItem: async (k) => mem.get(k) ?? null,
    setItem: async (k, v) => {
      mem.set(k, v);
    },
    removeItem: async (k) => {
      mem.delete(k);
    },
  });

  const saved = await draftStore.saveDraft({
    category: 'data',
    title: '补充 Campari Brix',
    description: '实测约 32°Bx，参考瓶标与折光仪。',
    includeDiagnostics: true,
    diagnostics: diag,
  });
  let list = await draftStore.listDrafts();
  check('离线草稿写入并可读取', list.length === 1 && list[0].id === saved.id);

  const failedSubmit = await draftStore.submitDraft(saved.id, failTransport);
  list = await draftStore.listDrafts();
  check('草稿提交失败时草稿保留不丢失', failedSubmit.ok === false && list.length === 1);

  const okSubmit = await draftStore.submitDraft(saved.id, ghTransport);
  list = await draftStore.listDrafts();
  check('草稿联网提交成功后自动从本地清理', okSubmit.ok === true && list.length === 0);

  // 5. FEEDBACK_ENDPOINT 环境变量路由切换测试
  const defaultTransport = createFeedbackTransport({ endpointOverride: '' });
  const customTransport = createFeedbackTransport({
    endpointOverride: 'https://feedback.example.com/api/v1/issues/',
  });
  check('FEEDBACK_ENDPOINT 留空默认走 github-issue 适配器', defaultTransport.id === 'github-issue');
  check('FEEDBACK_ENDPOINT 配置后自动切换 custom-endpoint 适配器', customTransport.id === 'custom-endpoint');

  console.log(`\n结果: ${pass} 通过, ${fail} 失败\n`);
  process.exit(fail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
