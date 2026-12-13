/**
 * 模块 C：Pre-batch 放大与损耗引擎 —— 输出类型
 *
 * 注：成本 / COGS 计量模块已按要求移除。
 * 备料单只关心「称多少克」，不再带价格与毛利。
 */

import type { PhysicsAccuracyProfile } from './liquid';

/** 备料单的生成目标 */
export type BatchTarget =
  | { readonly kind: 'volume'; readonly totalVolumeMl: number }
  | { readonly kind: 'servings'; readonly servings: number }
  | {
      readonly kind: 'bottle';
      /** 作为反推锚点的核心基酒 ingredientId */
      readonly ingredientId: string;
      /** 整瓶数量（如 1 / 2 / 3 瓶） */
      readonly bottleCount: number;
      /** 单瓶容量 ml（常见 700 / 750 / 1000 ml） */
      readonly bottleSizeMl: number;
    };

/** 是否把稀释水计入备料单 */
export type WaterHandling =
  /** 选项 A：全预制预融水，出酒只需冷藏直倒 */
  | 'premixed'
  /** 选项 B：仅预制无水浓缩，出品时现场摇酒 / 加冰 */
  | 'concentrate';

/** 备料单中的一行（吧台称重 SOP） */
export interface PrepLine {
  ingredientId: string;
  name: string;
  nameEn?: string;
  category: string;
  /** 单杯原始用量 ml */
  perServingMl: number;
  /** 放大后的原始用量 ml（未扣损耗） */
  scaledMl: number;
  /** 放大后的原始重量 g（未扣损耗） */
  scaledG: number;
  /** 实际称重值 g —— 已按投料倍率放大以抵消工艺损耗 */
  weighG: number;
  density: number;
  isWater: boolean;
  note?: string;
}

/** 备料单头部元数据 */
export interface BatchMeta {
  recipeId: string;
  recipeName: string;
  targetDescription: string;
  waterHandling: WaterHandling;
  /** 目标成品杯数 */
  servings: number;
  /** 单杯成品量 ml（含融水） */
  servingVolumeMl: number;
  /** 目标成品总量 ml */
  targetVolumeMl: number;
  /** 损耗率 0–1 */
  yieldLossRate: number;
  /** 为抵消损耗而放大的投料倍率 = 1 / (1 - loss) */
  scaleFactor: number;
  /** 高酒精度混合时的乙醇-水体积收缩修正系数 */
  volumeContractionFactor?: number;
  technique: string;
  generatedAt: string;
}

/** 完整备料单 */
export interface PrepSheet {
  meta: BatchMeta;
  lines: PrepLine[];
  /** 不含水的投料总重量 g */
  totalIngredientG: number;
  /** 若选项 A，则为本批需加入的稀释水重量 g；选项 B 为 0 */
  dilutionWaterG: number;
  /** 备料总重量 g（含稀释水，若选项 A） */
  totalBatchWeightG: number;
  /** 实际可出杯数 */
  yieldServings: number;
  /** 成品 ABV（选项 B 时是浓缩液 ABV） */
  finishedAbv: number;
  /** 成品 Brix */
  finishedBrix: number;
  /** 成品 TA */
  finishedTa: number;
  /** 非理想溶液边界诊断与误差带披露（按当前 premixed / concentrate 实际批次浓度评估） */
  physicsAccuracy?: PhysicsAccuracyProfile;
  /** 吧台操作提示 */
  instructions: string[];
}
