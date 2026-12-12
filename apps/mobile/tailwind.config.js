/**
 * NativeWind / Tailwind 配置 —— LiquidEngine 双主题。
 *
 * 关键设计：颜色**不在这里写死**，全部指向 CSS 变量。
 *
 *   colors: { bg: 'rgb(var(--c-bg) / <alpha-value>)' }
 *
 * 为什么要 `rgb(... / <alpha-value>)` 这种写法：
 *   1. 组件里 `bg-surface/80`、`border-white/10` 这类带透明度的 class 才有意义 ——
 *      如果值是死 hex，`/80` 直接失效，只能退回写 rgba 字面量
 *   2. 变量值用 "11 15 23" 三元组而不是完整 hex，就是为了让 Tailwind 能把
 *      `<alpha-value>` 填进去
 *   3. 换主题 = 换一组变量值，class 名一个都不用改
 *
 * 变量由 `src/theme/ThemeProvider.tsx` 通过 NativeWind 的 `vars()` 注入，
 * 值来自 `src/theme/palette.ts`（那里同时是 StyleSheet 用的 hex 来源，两套不会漂移）。
 *
 * 注：native 端 RN 不认 CSS 字体栈，font-mono 只在 web 生效。
 *     组件里另按平台覆盖 fontFamily（见 ui/liquid.tsx 的 Mono）。
 */
module.exports = {
  content: ['./index.js', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // 底层（暗色工作台：深炭黑背景 / 微浮起卡片 / 次级抬升 / 低对比 1px 描边）
        bg: 'rgb(var(--c-bg) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--c-surface-2) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',

        // 工作台语义别名（指向同一组主题变量，保证暗/亮双主题零漂移）
        'workbench-bg': 'rgb(var(--c-bg) / <alpha-value>)',
        'workbench-card': 'rgb(var(--c-surface) / <alpha-value>)',
        'workbench-elevated': 'rgb(var(--c-surface-2) / <alpha-value>)',
        'workbench-border': 'rgb(var(--c-line) / <alpha-value>)',
        'workbench-gold': 'rgb(var(--c-accent) / <alpha-value>)',

        // 文字（高对比主文字 + 克制弱化副文字）
        ink: 'rgb(var(--c-ink) / <alpha-value>)',
        soft: 'rgb(var(--c-soft) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        dim: 'rgb(var(--c-dim) / <alpha-value>)',
        faint: 'rgb(var(--c-faint) / <alpha-value>)',

        // 主色（暖金 / 琥珀强调色，严禁高饱和霓虹）
        accent: 'rgb(var(--c-accent) / <alpha-value>)',
        'accent-soft': 'rgb(var(--c-accent-soft) / <alpha-value>)',
        'accent-deep': 'rgb(var(--c-accent-deep) / <alpha-value>)',
        'on-accent': 'rgb(var(--c-on-accent) / <alpha-value>)',

        /**
         * 叠加层基色：暗色=白、亮色=近黑。
         *
         * 原来组件里写的是 `bg-white/[0.03]`、`border-white/10`，
         * 在亮色主题下「白色叠白色」等于什么都没有，卡片会消失。
         * 换成 `bg-veil/[0.03]` / `border-veil/10` 后两套主题自动都对。
         */
        veil: 'rgb(var(--c-veil) / <alpha-value>)',

        // 平衡状态
        balanced: 'rgb(var(--c-balanced) / <alpha-value>)',
        'too-sour': 'rgb(var(--c-too-sour) / <alpha-value>)',
        'too-sweet': 'rgb(var(--c-too-sweet) / <alpha-value>)',
        'spirit-forward': 'rgb(var(--c-spirit-forward) / <alpha-value>)',
        watery: 'rgb(var(--c-watery) / <alpha-value>)',
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};