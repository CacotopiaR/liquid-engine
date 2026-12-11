/**
 * 双主题色板 —— LiquidEngine 暗色 / 亮色。
 *
 * 为什么要有这个文件，而不是像以前那样两处硬编码：
 *   暗色阶段所有颜色直接写死成 `bg-[#0B0F17]` 这类字面量，全仓库 460 处。
 *   加到第二套主题时，如果继续写死，就是 920 处，且两边必然漂移 ——
 *   改了一边忘了另一边，是最典型也最没救的维护债。
 *
 * 所以这里把「颜色」变成「颜色槽位」：组件只说 `bg` / `ink` / `accent`，
 * 具体是哪个 hex 由当前主题决定。加第三套主题（比如高对比度）只需要再加一个对象。
 *
 * 两种形态，各有用途：
 *   - `vars`   给 NativeWind：CSS 变量需要 "R G B" 三元组，才能支持 `bg-surface/80` 这种带透明度写法
 *   - `hex`    给 StyleSheet：RN 的静态样式表不认识 CSS 变量，只能吃完整 hex
 *
 * ⚠️ 亮色不是暗色的反色 —— 强调色必须重新设计：
 *   电光青 #00F2FE 在白底上对比度约 1.4:1，等于看不见。
 *   亮色主题的 accent 是深青 #00707D（白底 5.81:1），语义色也全部压深。
 */

export type ThemeMode = 'dark' | 'light';

/**
 * 颜色槽位表。
 *
 * 键名是「语义」不是「外观」：叫 `ink` 不叫 `nearWhite`，
 * 否则亮色主题里一个叫「nearWhite」的槽位填深墨色，读代码的人会疯。
 */
export interface ThemeColors {
  /** 页面底色 */
  bg: string;
  /** 卡片 / 玻璃面 */
  surface: string;
  /** 抬高一层（输入框、次按钮） */
  surface2: string;
  /** 分隔线 */
  line: string;

  /** 正文 */
  ink: string;
  /** 比正文次一级，但比 muted 实（原 #A9B7CC：卡片小标题、次级数值） */
  soft: string;
  /** 次要文字 */
  muted: string;
  /** 三级文字 / 标签 */
  dim: string;
  /** 最弱（占位符、禁用） */
  faint: string;

  /** 主色 */
  accent: string;
  accentSoft: string;
  accentDeep: string;

  /**
   * 主色底上的字。
   *
   * 暗色主题的 accent 是亮青，上面配近黑字；
   * 亮色主题的 accent 是深青，上面必须配白字 —— 这条不能靠透明度推导，只能显式给。
   */
  onAccent: string;

  /** 平衡判定 */
  balanced: string;
  tooSour: string;
  tooSweet: string;
  spiritForward: string;
  watery: string;

  /**
   * 叠加层基色。
   *
   * 暗色主题靠「白色低透明度」提亮层次，亮色主题靠「黑色低透明度」压暗。
   * 组件写 `bg-veil/5` 就能自动两套主题都对，
   * 不用在 460 处判断「这是暗色还是亮色」。
   */
  veil: string;
}

export interface Theme {
  mode: ThemeMode;
  /** NativeWind 用：CSS 变量值，形如 "11 15 23" */
  vars: Readonly<Record<string, string>>;
  /** StyleSheet 用：完整 hex */
  hex: Readonly<Record<keyof ThemeColors, string>>;
}

/** hex → "R G B"，NativeWind 的 CSS 变量必须是这个形式才能带透明度 */
function toRgbTriplet(hex: string): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

const DARK_HEX: Record<keyof ThemeColors, string> = {
  bg: '#09090B',
  surface: '#121215',
  surface2: '#1A1A20',
  line: '#27272E',

  ink: '#F4F7FB',
  soft: '#B4C0D3',
  muted: '#8E9CB2',
  dim: '#7A889E',
  faint: '#5A667A',

  accent: '#00F2FE',
  accentSoft: '#7DF9FF',
  accentDeep: '#0B8FA0',
  onAccent: '#041014',

  balanced: '#34D399',
  tooSour: '#FF2D78',
  tooSweet: '#F59E0B',
  spiritForward: '#B26CFF',
  watery: '#5B8DEF',

  veil: '#FFFFFF',
};

/**
 * 亮色主题。
 *
 * 不是简单反色，逐条说明为什么：
 *   - bg 用 #F2F5FA 而不是纯白：吧台顶部有射灯，纯白卡片会眩光；
 *     浅冷灰也能让白色卡片「浮」起来，层次靠明度差而不是靠边框
 *   - accent 换深青 #00707D：原电光青在白底 1.4:1，不可读。
 *     深青在纯白上 5.81:1，做主按钮底色配白字也达标
 *   - 语义色全部压深一档：暗色下的 #34D399 在白底只有 1.9:1，
 *     #FF2D78 是 3.9:1 —— 都必须换成深色版才够 AA
 *   - faint 反而要「更深」而不是更浅：暗色里 faint 是深灰（弱化），
 *     亮色里弱化 = 偏浅但不能太浅，否则占位符像没加载出来
 */
const LIGHT_HEX: Record<keyof ThemeColors, string> = {
  bg: '#F2F5FA',
  surface: '#FFFFFF',
  surface2: '#E9EFF7',
  line: '#D3DEEB',

  ink: '#0A1220',
  soft: '#33445C',
  muted: '#41516A',
  /** 亮色下三级文字要压到 4.5:1 以上 —— 暗色里 #7A8CA6 达标，这个值搬到白底只有 4.35，必须换 */
  dim: '#56657D',
  /**
   * 占位符 / 禁用态。
   *
   * 亮色的弱化方向是「偏浅」，但 #93A2B8 只有 2.37:1 —— 白底上像没加载出来。
   * 提到 #7B8AA0（3.30:1）：仍明显弱于正文，又还能读出字。
   * 占位符按 WCAG 属于非必需文本，不强求 4.5，但 2.37 太低了。
   */
  faint: '#7B8AA0',

  accent: '#00707D',
  accentSoft: '#00A3B4',
  accentDeep: '#0B5F6B',
  onAccent: '#FFFFFF',

  balanced: '#0B7A52',
  tooSour: '#BE1E5B',
  tooSweet: '#8A5A00',
  spiritForward: '#6730C4',
  watery: '#1D4ED8',

  veil: '#0A1220',
};

function buildTheme(mode: ThemeMode, hex: Record<keyof ThemeColors, string>): Theme {
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(hex)) {
    // kebab-case 变量名：spiritForward → --c-spirit-forward
    const name = `--c-${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`;
    vars[name] = toRgbTriplet(value);
  }
  return { mode, vars: Object.freeze(vars), hex: Object.freeze(hex) };
}

export const DARK_THEME: Theme = buildTheme('dark', DARK_HEX);
export const LIGHT_THEME: Theme = buildTheme('light', LIGHT_HEX);

export const THEMES: Readonly<Record<ThemeMode, Theme>> = {
  dark: DARK_THEME,
  light: LIGHT_THEME,
};

/** 主题模式的中文名，给切换按钮用 */
export const THEME_LABELS: Readonly<Record<ThemeMode, string>> = {
  dark: '暗色',
  light: '亮色',
};