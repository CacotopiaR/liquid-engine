/**
 * Babel 配置 —— NativeWind v4 接入点。
 *
 * `jsxImportSource: 'nativewind'` 让 JSX 走 NativeWind 的运行时，
 * 这样 `<View className="...">` 才会被翻译成 RN style。
 * `nativewind/babel` 必须排在 expo preset 之后。
 *
 * 注：装了 react-native-reanimated 后，babel-preset-expo 会自动补上
 * reanimated 的 babel 插件，这里不用再手动加（加了反而会重复）。
 */
module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
  };
};