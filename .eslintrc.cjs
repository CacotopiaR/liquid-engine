/**
 * ESLint 只做一件事：抓 React hooks 的调用顺序问题。
 *
 * 为什么不加整套规则：
 *   这个项目已经靠 TypeScript strict + 388 个测试兜底，
 *   再引一堆风格规则只会制造噪音，让真正的警告被淹没。
 *   唯一 TS 查不出、测试又抓不到、而且**一出现就整页卡死**的，
 *   就是 hooks 顺序 —— 所以只装这一条。
 *
 * 实际踩过的坑：
 *   RecipeEditor 里 `if (!draft) return` 之后还有 useMemo。
 *   draft 从 null 变成有值时 hook 数量变化，React 抛
 *   "Rendered more hooks than during the previous render"，
 *   整棵组件树被卸载 —— 用户看到的是「点进编辑页后底部导航全都没反应」。
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  plugins: ['react-hooks'],
  rules: {
    // 这条就是全部目的：hooks 必须在每次渲染时以相同顺序调用
    'react-hooks/rules-of-hooks': 'error',
    // 依赖数组的完整性降级为警告 —— 它值得看，但不该挡住构建
    'react-hooks/exhaustive-deps': 'warn',
  },
  ignorePatterns: ['node_modules/', 'dist/', '*.js', '*.d.ts'],
};
