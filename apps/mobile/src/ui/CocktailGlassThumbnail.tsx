/**
 * CocktailGlassThumbnail —— 参数化矢量酒液缩略图渲染组件（react-native-svg）。
 *
 * 架构约束（01-mixology-engine.md / 03-bar-ui-tailwind.md）：
 *   1. 纯展示组件，不含任何理化或混色算式；所有视觉推导均由 `@liquid/core` 的
 *      `deriveCocktailVisualSpec` 在纯 TS 层完成。
 *   2. 内置 9 种专业吧台杯型（Rocks / Coupe / Nick & Nora / Highball / Collins /
 *      Martini / Flute / Tiki / Mug）+ 通用默认杯型（Generic），零位图资源依赖。
 *   3. 使用 `React.memo` + `useMemo` + 实例级唯一 `useId()`（防止 Android SVG
 *      列表回收时 `<ClipPath>` / `<LinearGradient>` ID 冲突串色）。
 */

import React, { useId, useMemo } from 'react';
import { View } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import type {
  CocktailVisualSpec,
  GarnishType,
  GlasswareShape,
  IceVisualType,
  IngredientIndex,
  Recipe,
} from '@liquid/types';
import { deriveCocktailVisualSpec } from '@liquid/core';
import { useThemeColors } from '../theme/ThemeProvider';

interface GlassGeometry {
  /** 内腔裁切路径（液面 / 冰块 / 泡沫 / 气泡全部裁切于此） */
  cavityPath: string;
  /** 外杯壁轮廓路径 */
  outlinePath: string;
  /** 杯柄 / 底座 / 把手等附属结构路径 */
  extraPath?: string;
  /** 杯壁左侧高光折线 */
  highlightPath: string;
  /** 厚底玻璃内折线 */
  baseLinePath?: string;
  /** 杯口椭圆参数 */
  rimCx: number;
  rimCy: number;
  rimRx: number;
  rimRy: number;
  /** 液腔有效纵横边界 */
  cavityTopY: number;
  cavityBottomY: number;
  cavityCenterX: number;
  cavityWidth: number;
  /** 杯口右侧装饰锚点 */
  rimRightX: number;
}

const GLASS_GEOMETRIES: Readonly<Record<GlasswareShape, GlassGeometry>> = {
  rocks: {
    cavityPath:
      'M 16.5 19.5 L 47.5 19.5 L 45.8 49.5 Q 45.5 51 43.5 51 L 20.5 51 Q 18.5 51 18.2 49.5 Z',
    outlinePath:
      'M 15 18 L 17.2 53 Q 17.6 56 21 56 L 43 56 Q 46.4 56 46.8 53 L 49 18',
    baseLinePath: 'M 19.5 51.8 L 44.5 51.8',
    highlightPath: 'M 19.2 22 L 20.4 47.5',
    rimCx: 32,
    rimCy: 18,
    rimRx: 17,
    rimRy: 2.1,
    cavityTopY: 19.5,
    cavityBottomY: 51,
    cavityCenterX: 32,
    cavityWidth: 28,
    rimRightX: 48,
  },
  coupe: {
    cavityPath: 'M 13.4 17.4 C 13.4 28.8 21 34 32 34 C 43 34 50.6 28.8 50.6 17.4 Z',
    outlinePath: 'M 12 16 C 12 29.5 20.5 35.5 32 35.5 C 43.5 35.5 52 29.5 52 16',
    extraPath: 'M 32 35.5 L 32 54.5 M 21 56 Q 32 53.6 43 56',
    highlightPath: 'M 15.8 20 C 16.4 25.8 19.8 30 24.5 31.8',
    rimCx: 32,
    rimCy: 16,
    rimRx: 20,
    rimRy: 2.2,
    cavityTopY: 17.4,
    cavityBottomY: 34,
    cavityCenterX: 32,
    cavityWidth: 34,
    rimRightX: 50.8,
  },
  nick_nora: {
    cavityPath: 'M 20.2 15.4 C 19.8 28.2 24 34.8 32 34.8 C 40 34.8 44.2 28.2 43.8 15.4 Z',
    outlinePath: 'M 19 14 C 18.5 29 23.2 36 32 36 C 40.8 36 45.5 29 45 14',
    extraPath: 'M 32 36 L 32 54.5 M 22 56 Q 32 53.6 42 56',
    highlightPath: 'M 22.2 18 C 22 25.5 24 30.2 27.2 32.5',
    rimCx: 32,
    rimCy: 14,
    rimRx: 13,
    rimRy: 1.9,
    cavityTopY: 15.4,
    cavityBottomY: 34.8,
    cavityCenterX: 32,
    cavityWidth: 22,
    rimRightX: 44.5,
  },
  highball: {
    cavityPath:
      'M 20.2 11.4 L 43.8 11.4 L 42.6 51.5 Q 42.3 52.8 40.8 52.8 L 23.2 52.8 Q 21.7 52.8 21.4 51.5 Z',
    outlinePath:
      'M 19 10 L 20.5 54.5 Q 20.8 57 23.5 57 L 40.5 57 Q 43.2 57 43.5 54.5 L 45 10',
    baseLinePath: 'M 22.5 53.5 L 41.5 53.5',
    highlightPath: 'M 22.6 15 L 23.4 49',
    rimCx: 32,
    rimCy: 10,
    rimRx: 13,
    rimRy: 1.8,
    cavityTopY: 11.4,
    cavityBottomY: 52.8,
    cavityCenterX: 32,
    cavityWidth: 22,
    rimRightX: 44.4,
  },
  collins: {
    cavityPath:
      'M 22.6 9.4 L 41.4 9.4 L 41 53.2 Q 40.8 54.2 39.5 54.2 L 24.5 54.2 Q 23.2 54.2 23 53.2 Z',
    outlinePath:
      'M 21.5 8 L 22.1 55.8 Q 22.3 58 24.5 58 L 39.5 58 Q 41.7 58 41.9 55.8 L 42.5 8',
    baseLinePath: 'M 24 54.8 L 40 54.8',
    highlightPath: 'M 24.8 13 L 25.1 50',
    rimCx: 32,
    rimCy: 8,
    rimRx: 10.5,
    rimRy: 1.6,
    cavityTopY: 9.4,
    cavityBottomY: 54.2,
    cavityCenterX: 32,
    cavityWidth: 18,
    rimRightX: 42,
  },
  martini: {
    cavityPath: 'M 13.4 16.4 L 50.6 16.4 L 32 35.4 Z',
    outlinePath: 'M 11.5 15 L 32 36.8 L 52.5 15',
    extraPath: 'M 32 36.8 L 32 54.5 M 21 56 Q 32 53.6 43 56',
    highlightPath: 'M 16.5 18.8 L 28.6 31.2',
    rimCx: 32,
    rimCy: 15,
    rimRx: 20.5,
    rimRy: 2.1,
    cavityTopY: 16.4,
    cavityBottomY: 35.4,
    cavityCenterX: 32,
    cavityWidth: 34,
    rimRightX: 51.4,
  },
  flute: {
    cavityPath:
      'M 25.6 9.4 L 38.4 9.4 C 38.4 26 36.5 36.2 32 37.6 C 27.5 36.2 25.6 26 25.6 9.4 Z',
    outlinePath: 'M 24.5 8 C 24.5 27 26.8 38 32 39.2 C 37.2 38 39.5 27 39.5 8',
    extraPath: 'M 32 39.2 L 32 55.5 M 23 57 Q 32 54.6 41 57',
    highlightPath: 'M 27.4 12.5 C 27.4 23 28.4 31 30.2 34.5',
    rimCx: 32,
    rimCy: 8,
    rimRx: 7.5,
    rimRy: 1.5,
    cavityTopY: 9.4,
    cavityBottomY: 37.6,
    cavityCenterX: 32,
    cavityWidth: 12.5,
    rimRightX: 39,
  },
  tiki: {
    cavityPath:
      'M 19.6 13 C 18.6 22 21 30 19.6 40 C 18.9 47 20.6 53.5 23 54.5 L 41 54.5 C 43.4 53.5 45.1 47 44.4 40 C 43 30 45.4 22 44.4 13 Z',
    outlinePath:
      'M 18.5 11.5 C 17.2 21.5 19.8 30 18.2 40.5 C 17.5 48.5 19.5 55 22.8 56 L 41.2 56 C 44.5 55 46.5 48.5 45.8 40.5 C 44.2 30 46.8 21.5 45.5 11.5',
    extraPath: 'M 21.5 29 L 26.5 26.5 L 32 29 L 37.5 26.5 L 42.5 29 M 22 42.5 L 27 40 L 32 42.5 L 37 40 L 42 42.5',
    highlightPath: 'M 22.2 16 C 21.6 24 23 32 22 44',
    rimCx: 32,
    rimCy: 11.5,
    rimRx: 13.5,
    rimRy: 1.9,
    cavityTopY: 13,
    cavityBottomY: 54.5,
    cavityCenterX: 32,
    cavityWidth: 23,
    rimRightX: 44.8,
  },
  mug: {
    cavityPath:
      'M 17.5 18.5 L 42.5 18.5 C 43.8 29 43.8 44 41.5 52.5 Q 40.8 53.8 38.5 53.8 L 21.5 53.8 Q 19.2 53.8 18.5 52.5 C 16.2 44 16.2 29 17.5 18.5 Z',
    outlinePath:
      'M 16.5 17 C 15 28.5 15 44.5 17.8 53.8 Q 18.6 55.5 21.5 55.5 L 38.5 55.5 Q 41.4 55.5 42.2 53.8 C 45 44.5 45 28.5 43.5 17',
    extraPath: 'M 44 24 C 52.5 24 52.5 45 43.2 45',
    highlightPath: 'M 20 22 C 19.2 32 19.4 42 20.8 49',
    rimCx: 30,
    rimCy: 17,
    rimRx: 13.5,
    rimRy: 2.0,
    cavityTopY: 18.5,
    cavityBottomY: 53.8,
    cavityCenterX: 30,
    cavityWidth: 25,
    rimRightX: 43,
  },
  generic: {
    cavityPath:
      'M 18.4 16.4 L 45.6 16.4 L 43 51.2 Q 42.5 52.5 40.5 52.5 L 23.5 52.5 Q 21.5 52.5 21 51.2 Z',
    outlinePath:
      'M 17 15 L 20 53 Q 20.5 55.5 23.5 55.5 L 40.5 55.5 Q 43.5 55.5 44 53 L 47 15',
    baseLinePath: 'M 22 53 L 42 53',
    highlightPath: 'M 21.2 19.5 L 23 48.5',
    rimCx: 32,
    rimCy: 15,
    rimRx: 15,
    rimRy: 2.0,
    cavityTopY: 16.4,
    cavityBottomY: 52.5,
    cavityCenterX: 32,
    cavityWidth: 24,
    rimRightX: 46.5,
  },
};

export interface CocktailGlassThumbnailProps {
  /** 优先直接传入由 `@liquid/core` 推导的纯规格（列表页可复用 memo 缓存） */
  spec?: CocktailVisualSpec;
  /** 便捷模式：未传 spec 时，由组件在 useMemo 内自动调用 deriveCocktailVisualSpec */
  recipe?: Recipe;
  ingredientById?: IngredientIndex;
  /** 渲染尺寸（正方形边长，单位 dp，默认 52） */
  size?: number;
  testID?: string;
}

/**
 * 轻量级参数化 SVG 鸡尾酒缩略图组件。
 */
export const CocktailGlassThumbnail = React.memo(function CocktailGlassThumbnail({
  spec: externalSpec,
  recipe,
  ingredientById,
  size = 52,
  testID,
}: CocktailGlassThumbnailProps): React.JSX.Element {
  const c = useThemeColors();
  const isLight = c.veil !== '#FFFFFF';
  const rawUid = useId();
  const uid = useMemo(() => rawUid.replace(/[^a-zA-Z0-9]/g, ''), [rawUid]);

  const spec = useMemo<CocktailVisualSpec>(() => {
    if (externalSpec) return externalSpec;
    if (recipe) return deriveCocktailVisualSpec(recipe, ingredientById);
    return {
      glasswareShape: 'generic',
      fillRatio: 0,
      primaryColorHex: '#DDF0F6',
      topColorHex: '#EFF8FB',
      opacity: 0.2,
      clarity: 'crystal',
      iceVisual: 'none',
      hasFoam: false,
      hasBubbles: false,
      layers: [],
      garnish: 'none',
      isOverfilled: false,
      isEmpty: true,
    };
  }, [externalSpec, recipe, ingredientById]);

  const geo = GLASS_GEOMETRIES[spec.glasswareShape] ?? GLASS_GEOMETRIES.generic;

  const layout = useMemo(() => {
    const cavityH = geo.cavityBottomY - geo.cavityTopY;
    const liquidH = spec.isEmpty ? 0 : cavityH * spec.fillRatio;
    const liquidTopY = geo.cavityBottomY - liquidH;
    const foamH = spec.hasFoam && !spec.isEmpty ? Math.min(Math.max(liquidH * 0.22, 3.2), 6.5) : 0;
    const bodyTopY = liquidTopY + foamH;
    const bodyH = Math.max(0, geo.cavityBottomY - bodyTopY);

    // 自底向上构建多层液带纵坐标
    const bands: { y: number; height: number; colorHex: string; opacity: number }[] = [];
    if (!spec.isEmpty && spec.layers.length > 1 && bodyH > 0) {
      let cursorBottom = geo.cavityBottomY;
      for (const layer of spec.layers) {
        const h = bodyH * layer.ratio;
        const y = cursorBottom - h;
        bands.push({
          y,
          height: h + 0.6, // 微量重叠消除抗锯齿缝隙
          colorHex: layer.colorHex,
          opacity: layer.opacity ?? spec.opacity,
        });
        cursorBottom = y;
      }
    }

    return { liquidH, liquidTopY, foamH, bodyTopY, bodyH, bands };
  }, [geo, spec]);

  const strokeColor = useMemo(() => {
    if (spec.glasswareShape === 'mug') return isLight ? '#B45309' : '#D97742';
    return isLight ? '#334155' : '#E2E8F0';
  }, [spec.glasswareShape, isLight]);

  const strokeOpacity = spec.glasswareShape === 'mug' ? (isLight ? 0.72 : 0.68) : isLight ? 0.45 : 0.36;
  const highlightOpacity = isLight ? 0.55 : 0.24;
  const iceStroke = isLight ? '#475569' : '#F8FAFC';
  const iceFill = isLight ? '#FFFFFF' : '#E0F2FE';

  const clipId = `cgc${uid}`;
  const gradId = `cgg${uid}`;

  return (
    <View
      testID={testID}
      style={{ width: size, height: size }}
      className="items-center justify-center"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Defs>
          <ClipPath id={clipId}>
            <Path d={geo.cavityPath} />
          </ClipPath>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={spec.topColorHex} stopOpacity={spec.opacity} />
            <Stop offset="1" stopColor={spec.primaryColorHex} stopOpacity={Math.min(0.98, spec.opacity + 0.08)} />
          </LinearGradient>
        </Defs>

        {/* 杯口后半椭圆（杯壁景深感） */}
        <Ellipse
          cx={geo.rimCx}
          cy={geo.rimCy}
          rx={geo.rimRx}
          ry={geo.rimRy}
          fill="none"
          stroke={strokeColor}
          strokeOpacity={strokeOpacity * 0.55}
          strokeWidth={1}
        />

        {/* 动态裁切腔体内的酒液、分层、冰块、气泡与泡沫层 */}
        <G clipPath={`url(#${clipId})`}>
          {spec.isEmpty ? (
            <Line
              x1={geo.cavityCenterX - geo.cavityWidth * 0.4}
              y1={geo.cavityBottomY - (geo.cavityBottomY - geo.cavityTopY) * 0.35}
              x2={geo.cavityCenterX + geo.cavityWidth * 0.4}
              y2={geo.cavityBottomY - (geo.cavityBottomY - geo.cavityTopY) * 0.35}
              stroke={strokeColor}
              strokeOpacity={0.22}
              strokeWidth={1}
              strokeDasharray="2 2.5"
            />
          ) : (
            <>
              {/* 单层渐变液面 或 多层 Float 液带 */}
              {layout.bands.length > 1 ? (
                layout.bands.map((band, idx) => (
                  <Rect
                    key={`layer-${idx}`}
                    x={0}
                    y={band.y}
                    width={64}
                    height={band.height}
                    fill={band.colorHex}
                    fillOpacity={band.opacity}
                  />
                ))
              ) : (
                <Rect
                  x={0}
                  y={layout.bodyTopY}
                  width={64}
                  height={layout.bodyH + 1}
                  fill={`url(#${gradId})`}
                />
              )}

              {/* 冰块几何轮廓 */}
              {spec.iceVisual !== 'none' ? (
                <IceGeometry
                  type={spec.iceVisual}
                  centerX={geo.cavityCenterX}
                  width={geo.cavityWidth}
                  topY={Math.max(geo.cavityTopY + 1, layout.bodyTopY + 1)}
                  bottomY={geo.cavityBottomY - 1.5}
                  stroke={iceStroke}
                  fill={iceFill}
                  isLight={isLight}
                />
              ) : null}

              {/* 碳酸气泡 */}
              {spec.hasBubbles ? (
                <BubbleNodes
                  centerX={geo.cavityCenterX}
                  width={geo.cavityWidth}
                  topY={layout.bodyTopY + 2}
                  bottomY={geo.cavityBottomY - 3}
                />
              ) : null}

              {/* 蛋白 / Aquafaba / 气雾泡沫层 */}
              {spec.hasFoam && layout.foamH > 0 ? (
                <G>
                  <Rect
                    x={0}
                    y={layout.liquidTopY}
                    width={64}
                    height={layout.foamH + 0.8}
                    fill={spec.foamColorHex ?? '#FAF6EE'}
                    fillOpacity={0.94}
                  />
                  <Line
                    x1={8}
                    y1={layout.liquidTopY + layout.foamH}
                    x2={56}
                    y2={layout.liquidTopY + layout.foamH}
                    stroke="#FFFFFF"
                    strokeOpacity={0.35}
                    strokeWidth={0.8}
                  />
                </G>
              ) : (
                /* 液面微高光弯月面 */
                <Ellipse
                  cx={geo.cavityCenterX}
                  cy={layout.liquidTopY + 0.4}
                  rx={geo.cavityWidth * 0.56}
                  ry={1.5}
                  fill="#FFFFFF"
                  fillOpacity={spec.clarity === 'crystal' ? 0.34 : 0.22}
                />
              )}
            </>
          )}
        </G>

        {/* 杯体极细描边、杯柄/把手与玻璃高光 */}
        {geo.extraPath ? (
          <Path
            d={geo.extraPath}
            fill="none"
            stroke={strokeColor}
            strokeOpacity={strokeOpacity * 0.9}
            strokeWidth={spec.glasswareShape === 'tiki' ? 0.95 : 1.35}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {geo.baseLinePath ? (
          <Path
            d={geo.baseLinePath}
            fill="none"
            stroke={strokeColor}
            strokeOpacity={strokeOpacity * 0.45}
            strokeWidth={0.9}
            strokeLinecap="round"
          />
        ) : null}

        <Path
          d={geo.outlinePath}
          fill="none"
          stroke={strokeColor}
          strokeOpacity={strokeOpacity}
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* 左侧玻璃弧面高光 */}
        <Path
          d={geo.highlightPath}
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity={highlightOpacity}
          strokeWidth={1.1}
          strokeLinecap="round"
        />

        {/* 杯口装饰提示点 */}
        {spec.garnish !== 'none' ? (
          <GarnishMark
            garnish={spec.garnish}
            color={spec.garnishColorHex ?? '#F59E0B'}
            rimCx={geo.rimCx}
            rimCy={geo.rimCy}
            rimRx={geo.rimRx}
            rimRightX={geo.rimRightX}
            liquidTopY={spec.isEmpty ? geo.rimCy + 4 : layout.liquidTopY}
          />
        ) : null}
      </Svg>
    </View>
  );
});

// ———————————————————— 冰块 / 气泡 / 装饰子图元 ————————————————————

function IceGeometry({
  type,
  centerX,
  width,
  topY,
  bottomY,
  stroke,
  fill,
  isLight,
}: {
  type: IceVisualType;
  centerX: number;
  width: number;
  topY: number;
  bottomY: number;
  stroke: string;
  fill: string;
  isLight: boolean;
}): React.JSX.Element | null {
  const h = bottomY - topY;
  if (h < 4) return null;
  const strokeOp = isLight ? 0.32 : 0.42;
  const fillOp = isLight ? 0.36 : 0.16;

  if (type === 'large_cube') {
    const side = Math.min(width * 0.62, h * 0.72, 18);
    const x = centerX - side / 2;
    const y = topY + (h - side) * 0.42;
    return (
      <G>
        <Rect
          x={x}
          y={y}
          width={side}
          height={side}
          rx={2.5}
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth={0.95}
        />
        <Line
          x1={x + 2.5}
          y1={y + 3}
          x2={x + side - 3}
          y2={y + 3}
          stroke="#FFFFFF"
          strokeOpacity={0.35}
          strokeWidth={0.8}
        />
      </G>
    );
  }

  if (type === 'spear') {
    const spearW = Math.min(width * 0.44, 9.5);
    const spearH = Math.max(8, h * 0.86);
    const x = centerX - spearW / 2;
    const y = bottomY - spearH;
    return (
      <G>
        <Rect
          x={x}
          y={y}
          width={spearW}
          height={spearH}
          rx={2}
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth={0.9}
        />
        <Line
          x1={x + 2.2}
          y1={y + 3}
          x2={x + 2.2}
          y2={y + spearH - 3}
          stroke="#FFFFFF"
          strokeOpacity={0.32}
          strokeWidth={0.8}
        />
      </G>
    );
  }

  if (type === 'crushed' || type === 'pebble') {
    const pts = [
      { dx: -width * 0.24, dy: 0.18, r: 2.3 },
      { dx: 0.5, dy: 0.14, r: 2.6 },
      { dx: width * 0.22, dy: 0.22, r: 2.2 },
      { dx: -width * 0.16, dy: 0.42, r: 2.5 },
      { dx: width * 0.12, dy: 0.45, r: 2.4 },
      { dx: -width * 0.04, dy: 0.68, r: 2.2 },
    ];
    return (
      <G>
        {pts.map((p, i) => (
          <Rect
            key={`cr-${i}`}
            x={centerX + p.dx - p.r}
            y={topY + h * p.dy - p.r}
            width={p.r * 2}
            height={p.r * 2}
            rx={type === 'pebble' ? 1.8 : 0.9}
            rotation={i % 2 === 0 ? 18 : -22}
            origin={`${centerX + p.dx}, ${topY + h * p.dy}`}
            fill={fill}
            fillOpacity={fillOp + 0.06}
            stroke={stroke}
            strokeOpacity={strokeOp * 0.85}
            strokeWidth={0.75}
          />
        ))}
      </G>
    );
  }

  // cubes：两块错落方冰
  const s1 = Math.min(width * 0.42, h * 0.44, 10.5);
  const cx1 = centerX - width * 0.14;
  const cy1 = topY + h * 0.28;
  const cx2 = centerX + width * 0.14;
  const cy2 = topY + h * 0.66;
  return (
    <G>
      <Rect
        x={cx1 - s1 / 2}
        y={cy1 - s1 / 2}
        width={s1}
        height={s1}
        rx={1.8}
        rotation={-11}
        origin={`${cx1}, ${cy1}`}
        fill={fill}
        fillOpacity={fillOp}
        stroke={stroke}
        strokeOpacity={strokeOp}
        strokeWidth={0.9}
      />
      {h > 14 ? (
        <Rect
          x={cx2 - s1 / 2}
          y={cy2 - s1 / 2}
          width={s1}
          height={s1}
          rx={1.8}
          rotation={14}
          origin={`${cx2}, ${cy2}`}
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth={0.9}
        />
      ) : null}
    </G>
  );
}

function BubbleNodes({
  centerX,
  width,
  topY,
  bottomY,
}: {
  centerX: number;
  width: number;
  topY: number;
  bottomY: number;
}): React.JSX.Element | null {
  const h = bottomY - topY;
  if (h < 6) return null;
  const bubbles = [
    { x: centerX - width * 0.22, y: topY + h * 0.22, r: 1.0 },
    { x: centerX + width * 0.18, y: topY + h * 0.34, r: 0.9 },
    { x: centerX - width * 0.06, y: topY + h * 0.56, r: 1.1 },
    { x: centerX + width * 0.24, y: topY + h * 0.72, r: 0.85 },
    { x: centerX - width * 0.18, y: topY + h * 0.82, r: 0.9 },
  ];
  return (
    <G>
      {bubbles.map((b, i) => (
        <Circle key={`bb-${i}`} cx={b.x} cy={b.y} r={b.r} fill="#FFFFFF" fillOpacity={0.5} />
      ))}
    </G>
  );
}

function GarnishMark({
  garnish,
  color,
  rimCx,
  rimCy,
  rimRx,
  rimRightX,
  liquidTopY,
}: {
  garnish: GarnishType;
  color: string;
  rimCx: number;
  rimCy: number;
  rimRx: number;
  rimRightX: number;
  liquidTopY: number;
}): React.JSX.Element | null {
  switch (garnish) {
    case 'citrus_wheel':
      return (
        <G>
          <Circle
            cx={rimRightX - 1.5}
            cy={rimCy - 0.5}
            r={5.2}
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={1.3}
          />
          <Circle cx={rimRightX - 1.5} cy={rimCy - 0.5} r={1.4} fill={color} fillOpacity={0.85} />
        </G>
      );
    case 'citrus_twist':
      return (
        <Path
          d={`M ${rimRightX - 5} ${rimCy - 2.5} Q ${rimRightX} ${rimCy - 5} ${rimRightX + 3.2} ${rimCy + 1.2}`}
          fill="none"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      );
    case 'cherry':
    case 'olive':
      return (
        <G>
          <Line
            x1={rimRightX + 1}
            y1={rimCy - 4.5}
            x2={rimCx + 1}
            y2={Math.max(rimCy + 4, liquidTopY + 5)}
            stroke="#CBD5E1"
            strokeOpacity={0.7}
            strokeWidth={0.9}
            strokeLinecap="round"
          />
          <Circle
            cx={rimCx + 3.5}
            cy={Math.max(rimCy + 2.5, liquidTopY + 2)}
            r={3.1}
            fill={color}
          />
          {garnish === 'olive' ? (
            <Circle
              cx={rimCx + 4.3}
              cy={Math.max(rimCy + 2.2, liquidTopY + 1.7)}
              r={0.95}
              fill="#DC2626"
            />
          ) : null}
        </G>
      );
    case 'mint_sprig':
      return (
        <G>
          <Path
            d={`M ${rimRightX - 4} ${rimCy + 1} Q ${rimRightX - 8} ${rimCy - 5.5} ${rimRightX - 1} ${rimCy - 5.5} Q ${rimRightX - 1} ${rimCy - 1} ${rimRightX - 4} ${rimCy + 1} Z`}
            fill={color}
            fillOpacity={0.85}
          />
          <Path
            d={`M ${rimRightX - 3.5} ${rimCy + 1} Q ${rimRightX + 1.5} ${rimCy - 4.5} ${rimRightX + 4} ${rimCy - 1.2} Q ${rimRightX + 0.5} ${rimCy + 1.5} ${rimRightX - 3.5} ${rimCy + 1} Z`}
            fill={color}
            fillOpacity={0.68}
          />
        </G>
      );
    case 'salt_rim':
      return (
        <Path
          d={`M ${rimCx - rimRx + 1} ${rimCy} A ${rimRx} ${2.1} 0 0 1 ${rimCx + rimRx - 1} ${rimCy}`}
          fill="none"
          stroke={color}
          strokeWidth={2.2}
          strokeDasharray="1.4 2.2"
          strokeLinecap="round"
        />
      );
    case 'espresso_beans':
      return (
        <G>
          <Ellipse cx={rimCx - 3.2} cy={liquidTopY + 2.2} rx={1.7} ry={1.1} fill={color} />
          <Ellipse cx={rimCx} cy={liquidTopY + 2.6} rx={1.7} ry={1.1} fill={color} />
          <Ellipse cx={rimCx + 3.2} cy={liquidTopY + 2.2} rx={1.7} ry={1.1} fill={color} />
        </G>
      );
    case 'foam_art':
      return (
        <G>
          <Circle cx={rimCx - 4} cy={liquidTopY + 2.3} r={1.15} fill={color} />
          <Circle cx={rimCx} cy={liquidTopY + 2.0} r={1.35} fill={color} />
          <Circle cx={rimCx + 4} cy={liquidTopY + 2.3} r={1.15} fill={color} />
        </G>
      );
    case 'none':
    default:
      return null;
  }
}
