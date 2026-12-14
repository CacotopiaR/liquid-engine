/**
 * 双主题色板 —— LiquidEngine 高对比度暗色工作台 / 克制亮色纸面。
 *
 * 暗色工作台设计约束（03-bar-ui-tailwind.md）：
 *   - 深炭黑背景 #09090B，微浮起卡片底色 #121215，次级抬升 #18181D，低对比 1px 极细描边 #24242A
 *   - 高对比主文字 #F4F4F6，中性弱化副文字 #C4C4CC / #9494A1 / #71717E
 *   - 暖金 / 琥珀强调色 #E5A83B（暗底对比度 ~9.6:1），严禁高饱和霓虹光晕与杂乱渐变
 *   - 亮色日间模式采用低眩光暖羊皮纸 / 燕麦亚麻色系（底色 #E8E3D9、纸面卡片 #F3EFE7、
 *     深焙琥珀 #8B5610、暖炭墨字 #26231F），杜绝刺眼纯白与高饱和荧光色，全档满足 WCAG AA 对比度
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
 * 亮色日间主题（低眩光暖羊皮纸 / 燕麦亚麻 + 柔和深琥珀）。
 *
 * 设计考量：
 *   - 杜绝纯白（#FFFFFF）卡片与冷白底色：页面底采用低亮度暖亚麻 #E8E3D9，
 *     卡片采用柔和暖棉纸 #F3EFE7，输入控件与次级区域采用暖沙色 #DFD9CC，大幅削减强光与暗室切换时的眩光；
 *   - 主文字使用暖深焙炭墨 #26231F（而非死黑 #000），在 #F3EFE7 上对比度 ~13.5:1，柔和且无光晕散射；
 *   - 强调色与语义色统一采用低饱和度自然植物/酒液色调（陈酿琥珀 #8B5610、深鼠尾草绿 #1E6D4E、
 *     砖红 #A83343、暖赭石 #964D0F、烟熏紫 #5D4498、柔和钴蓝 #2C5B94），均在卡片与页面底满足 WCAG AA (>= 4.5:1)。
 */
const LIGHT_HEX: Record<keyof ThemeColors, string> = {
  bg: '#E8E3D9',
  surface: '#F3EFE7',
  surface2: '#DFD9CC',
  line: '#CBC3B4',

  ink: '#26231F',
  soft: '#443F37',
  muted: '#5D574D',
  dim: '#686156',
  faint: '#8D8578',

  accent: '#8B5610',
  accentSoft: '#A66D1E',
  accentDeep: '#6B410A',
  onAccent: '#F8F4EC',

  balanced: '#1E6D4E',
  tooSour: '#A83343',
  tooSweet: '#964D0F',
  spiritForward: '#5D4498',
  watery: '#2C5B94',

  veil: '#2A251F',
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const ch = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/**
 * 柔化分类圆点 / 装饰色值：亮色日间模式下自动压暗高明度荧光色（如 #00F2FE），
 * 避免刺眼或与浅暖底色融为一体。
 */
/** 将 `#RRGGBB` 转为带透明度的 `rgba(r, g, b, alpha)`，便于亮/暗双主题复用 */
export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})`;
}

export function harmonizeDotColor(
  hex: string | undefined,
  mode: ThemeMode,
  fallback: string,
): string {
  if (!hex) return fallback;
  if (mode !== 'light') return hex;
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  const lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  if (lum <= 0.36) return hex;
  // 混入深暖炭 #2A251F 压低刺眼亮度，同时保留原色相识别度
  const target: [number, number, number] = [42, 37, 31];
  const blend = lum > 0.6 ? 0.48 : 0.34;
  const out = rgb.map((c, i) =>
    Math.round(c * (1 - blend) + target[i]! * blend)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${out.join('')}`;
}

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