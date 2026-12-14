/**
 * Metro 配置。
 *
 * 必须处理的几件事：
 *
 * 1. 工作区包是 `workspace:*` 依赖，pnpm 用符号链接到 packages/*。
 *    Metro 默认不跟随 pnpm 的符号链接结构，`@liquid/core` 这类包会解析失败。
 *    所以显式把 workspace 根加进 watchFolders，并让 resolver 认识 nodeModulesPaths。
 *
 * 2. `nodeLinker: hoisted` 把所有依赖平铺到根 node_modules。
 *    apps/mobile 自己也有一层 node_modules，两边都要能被找到。
 *
 * 3. NativeWind：用 withNativeWind 包一层，把 global.css 编译成 RN 样式。
 *    inlineRem 显式设成 16，和 web / Tailwind 默认的 1rem = 16px 对齐，
 *    否则 NativeWind 默认 14 会让所有间距、字号整体缩水。
 */

const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// 监听整个 workspace —— 改 packages/core 的代码要能热更新
config.watchFolders = [workspaceRoot];

// 先找 app 自己那层，再找 workspace 根（hoisted 后大部分在这）
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// pnpm 的符号链接必须跟随
config.resolver.disableHierarchicalLookup = false;

// 桌面/真机调试时保留 sourcemap，方便看崩溃堆栈
config.resolver.sourceExts = [...config.resolver.sourceExts, 'cjs', 'mjs'];

const wrappedConfig = withNativeWind(config, {
  input: './global.css',
  inlineRem: 16,
});

// 启用 Metro inlineRequires：首屏仅执行实际用到的模块，
// 其余页面（图谱、原料库、编辑器、识酒弹窗、反馈等）推迟到首次进入时再求值，显著缩短冷启动耗时。
const prevGetTransformOptions = wrappedConfig.transformer?.getTransformOptions;
wrappedConfig.transformer = {
  ...wrappedConfig.transformer,
  getTransformOptions: async (entryPoints, options, getDependenciesOf) => {
    const prev = prevGetTransformOptions
      ? await prevGetTransformOptions(entryPoints, options, getDependenciesOf)
      : {};
    return {
      ...prev,
      transform: {
        experimentalImportSupport: false,
        ...(prev?.transform ?? {}),
        inlineRequires: true,
      },
    };
  },
};

module.exports = wrappedConfig;