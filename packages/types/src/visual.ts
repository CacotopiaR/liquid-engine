/**
 * 参数化 / 矢量酒液缩略图视觉契约（纯类型，零运行时 / UI 依赖）
 *
 * 架构边界：
 *   - `@liquid/core` 仅依据此契约推导纯数据结构的 `CocktailVisualSpec`；
 *   - `apps/mobile/src/ui/` 中的 SVG 组件仅负责将 `CocktailVisualSpec` 映射为矢量图元。
 */

/** 专业杯型枚举（含 9 种标准吧台杯型 + 通用默认杯型） */
export type GlasswareShape =
  | 'rocks'
  | 'coupe'
  | 'nick_nora'
  | 'highball'
  | 'collins'
  | 'martini'
  | 'flute'
  | 'tiki'
  | 'mug'
  | 'generic';

export const GLASSWARE_SHAPES: readonly GlasswareShape[] = [
  'rocks',
  'coupe',
  'nick_nora',
  'highball',
  'collins',
  'martini',
  'flute',
  'tiki',
  'mug',
  'generic',
];

export const GLASSWARE_SHAPE_LABELS_ZH: Readonly<Record<GlasswareShape, string>> = {
  rocks: '古典杯 Rocks',
  coupe: '碟形杯 Coupe',
  nick_nora: '尼克诺拉杯 Nick & Nora',
  highball: '高球杯 Highball',
  collins: '柯林杯 Collins',
  martini: '马天尼杯 Martini',
  flute: '香槟笛杯 Flute',
  tiki: '提基杯 Tiki',
  mug: '铜杯 Mug',
  generic: '通用酒杯',
};

export const GLASSWARE_SHAPE_LABELS_EN: Readonly<Record<GlasswareShape, string>> = {
  rocks: 'Rocks',
  coupe: 'Coupe',
  nick_nora: 'Nick & Nora',
  highball: 'Highball',
  collins: 'Collins',
  martini: 'Martini',
  flute: 'Flute',
  tiki: 'Tiki',
  mug: 'Copper Mug',
  generic: 'Generic Glass',
};

/** 冰块几何视觉样式 */
export type IceVisualType = 'none' | 'large_cube' | 'cubes' | 'spear' | 'crushed' | 'pebble';

export const ICE_VISUAL_TYPES: readonly IceVisualType[] = [
  'none',
  'large_cube',
  'cubes',
  'spear',
  'crushed',
  'pebble',
];

/** 杯口装饰视觉标记 */
export type GarnishType =
  | 'none'
  | 'citrus_wheel'
  | 'citrus_twist'
  | 'cherry'
  | 'olive'
  | 'mint_sprig'
  | 'salt_rim'
  | 'espresso_beans'
  | 'foam_art';

export const GARNISH_TYPES: readonly GarnishType[] = [
  'none',
  'citrus_wheel',
  'citrus_twist',
  'cherry',
  'olive',
  'mint_sprig',
  'salt_rim',
  'espresso_beans',
  'foam_art',
];

/** 酒液澄清度分级 */
export type LiquidClarity = 'crystal' | 'translucent' | 'cloudy' | 'creamy';

/** 液面分层定义（自底向上堆叠） */
export interface VisualLiquidLayer {
  /** 液层色值 #RRGGBB */
  colorHex: string;
  /** 该层占总液面高度比例（0–1） */
  ratio: number;
  /** 该层不透明度（0–1），可选 */
  opacity?: number;
}

/** 配方可选视觉覆写字段（手动覆写优先于引擎推导） */
export interface RecipeVisualOverride {
  glasswareShape?: GlasswareShape;
  /** 手动覆写主液色 / 渐变底色（#RRGGBB） */
  liquidColorHex?: string;
  /** 手动覆写渐变顶色（#RRGGBB） */
  topColorHex?: string;
  /** 手动覆写液面不透明度（0–1） */
  opacity?: number;
  /** 手动覆写液面填充比例（0–1） */
  fillRatio?: number;
  /** 手动覆写多层液面（自底向上） */
  layers?: readonly VisualLiquidLayer[];
  /** 手动覆写冰块样式 */
  iceVisual?: IceVisualType;
  /** 手动覆写是否显示泡沫层 */
  foamLayer?: boolean;
  /** 手动覆写装饰标记 */
  garnish?: GarnishType;
}

/** 纯数据结构酒液缩略图渲染规格 */
export interface CocktailVisualSpec {
  /** 最终杯型 */
  glasswareShape: GlasswareShape;
  /** 液面填充比例（0–1，0 表示空杯） */
  fillRatio: number;
  /** 线性渐变主色 / 底色（#RRGGBB） */
  primaryColorHex: string;
  /** 线性渐变顶色 / 表面高光色（#RRGGBB） */
  topColorHex: string;
  /** 液面整体不透明度（0.15–0.98） */
  opacity: number;
  /** 澄清度分级 */
  clarity: LiquidClarity;
  /** 冰块样式 */
  iceVisual: IceVisualType;
  /** 是否存在蛋白 / Aquafaba / 气雾泡沫层 */
  hasFoam: boolean;
  /** 泡沫层色值（#RRGGBB） */
  foamColorHex?: string;
  /** 是否存在碳酸气泡 */
  hasBubbles: boolean;
  /** 分层液面（自底向上；空杯为空数组） */
  layers: readonly VisualLiquidLayer[];
  /** 杯口装饰类型 */
  garnish: GarnishType;
  /** 装饰主色（#RRGGBB） */
  garnishColorHex?: string;
  /** 成品容量是否超过杯型容量 */
  isOverfilled: boolean;
  /** 是否为空配方 / 无液态投料 */
  isEmpty: boolean;
}
