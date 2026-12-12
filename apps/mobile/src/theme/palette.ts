/**
 * 双主题色板 —— LiquidEngine 高对比度暗色工作台 / 克制亮色纸面。
 *
 * 暗色工作台设计约束（03-bar-ui-tailwind.md）：
 *   - 深炭黑背景 #09090B，微浮起卡片底色 #121215，次级抬升 #18181D，低对比 1px 极细描边 #24242A
 *   - 高对比主文字 #F4F4F6，中性弱化副文字 #C4C4CC / #9494A1 / #71717E
 *   - 暖金 / 琥珀强调色 #E5A83B（暗底对比度 ~9.6:1），严禁高饱和霓虹光晕与杂乱渐变
 *   - 亮色模式使用暖石纸面 #F5F4F1 + 深琥珀棕 #9A650C（白底对比度 ~5.3:1，满足 WCAG AA）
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
  surface2: '#18181D',
  line: '#24242A',

  ink: '#F4F4F6',
  soft: '#C4C4CC',
  muted: '#9494A1',
  dim: '#71717E',
  faint: '#52525E',

  accent: '#E5A83B',
  accentSoft: '#F2C66D',
  accentDeep: '#A8751E',
  onAccent: '#0D0B07',

  balanced: '#34C78B',
  tooSour: '#E05D6F',
  tooSweet: '#E0863B',
  spiritForward: '#A78BFA',
  watery: '#6898E8',

  veil: '#FFFFFF',
};

/**
 * 亮色主题（暖石纸面 + 深琥珀棕）。
 *
 *   - bg 用 #F5F4F1 暖石浅灰，避免射灯下纯白刺眼
 *   - accent 换深琥珀棕 #9A650C（白底对比度 ~5.3:1，满足 WCAG AA）
 *   - 语义色统一压深一档，确保白底高对比可读
 */
const LIGHT_HEX: Record<keyof ThemeColors, string> = {
  bg: '#F5F4F1',
  surface: '#FFFFFF',
  surface2: '#ECEAE4',
  line: '#DCD9D0',

  ink: '#141417',
  soft: '#3A3A42',
  muted: '#52525C',
  dim: '#686873',
  faint: '#878794',

  accent: '#9A650C',
  accentSoft: '#B87D18',
  accentDeep: '#784D06',
  onAccent: '#FFFFFF',

  balanced: '#0F7A52',
  tooSour: '#BE2945',
  tooSweet: '#B45309',
  spiritForward: '#6D44C4',
  watery: '#2563EB',

  veil: '#141417',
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