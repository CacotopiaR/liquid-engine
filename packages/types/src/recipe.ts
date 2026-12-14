/**
 * 配方（Recipe）与配方行（RecipeLine）
 *
 * 一条 Recipe 既可以是一杯成品酒，也可以是一份自制原料 SOP
 * （此时被 `Ingredient.recipeId` 引用）。
 */

import type { RecipeVisualOverride } from './visual';

/** 制备技法 —— 直接决定融水稀释率 D */
export type Technique = 'shaken' | 'stirred' | 'built' | 'carbonated' | 'blended' | 'custom';

export const TECHNIQUES: readonly Technique[] = [
  'shaken',
  'stirred',
  'built',
  'carbonated',
  'blended',
  'custom',
];

export const TECHNIQUE_LABELS_ZH: Readonly<Record<Technique, string>> = {
  shaken: '摇酒 Shaken',
  stirred: '搅拌 Stirred',
  built: '直调 Built',
  carbonated: '打气 Carbonated',
  blended: '电动搅拌 Blended',
  custom: '自定义 Custom',
};

export const TECHNIQUE_LABELS_EN: Readonly<Record<Technique, string>> = {
  shaken: 'Shaken',
  stirred: 'Stirred',
  built: 'Built',
  carbonated: 'Carbonated',
  blended: 'Blended',
  custom: 'Custom',
};

/**
 * 各技法的标准融水稀释率 D —— 仅用于 UI 展示与输入框默认值。
 * 引擎侧的真值定义在 `@liquid/core` 的 `CANONICAL_DILUTION_RATES`。
 */
export const TECHNIQUE_DILUTION_ZH: Readonly<Record<Technique, string>> = {
  shaken: '0.28（摇酒，标准冰块）',
  stirred: '0.22（搅拌）',
  built: '0.15（直调 / 加气）',
  carbonated: '0.15（直调 / 加气）',
  blended: '0.35（电动搅拌，非标准）',
  custom: '由你指定',
};

export const TECHNIQUE_DILUTION_EN: Readonly<Record<Technique, string>> = {
  shaken: '0.28 (Shaken, standard ice)',
  stirred: '0.22 (Stirred)',
  built: '0.15 (Built / Carbonated)',
  carbonated: '0.15 (Built / Carbonated)',
  blended: '0.35 (Blended, non-standard)',
  custom: 'Custom',
};

/** 配方中的一行原料 */
export interface RecipeLine {
  /** 指向 Ingredient.id */
  ingredientId: string;
  /** 单杯用量 ml（设计值，非称重值） */
  volumeMl: number;
  /** 该行备注，如「最后 float」 */
  note?: string;
  /** 是否计入稀释/平衡计算（例如装饰性 dash 也可计） */
  optional?: boolean;
}

/**
 * 自制原料的一项投料。
 *
 * 为什么不复用 `RecipeLine`：糖浆的「配方」是**一锅料**，不是一杯酒的单杯投料。
 * 糖按克称、水按毫升量，而且没有「技法 / 融水 / 单杯」这些概念。
 * 硬塞进 RecipeLine 会让 `calculateRecipe` 把一个糖浆 SOP 当成一杯酒去算 ABV 和平衡 ——
 * 那正是这次要修掉的「不合理」。
 */
export interface PrepComponent {
  /** 指向 Ingredient.id */
  ingredientId: string;
  /** 投料重量（克）。固体（糖、盐、香料）按重量投，比按体积准 */
  massG?: number;
  /** 投料体积（ml）。液体按体积投 */
  volumeMl?: number;
  /** 该步备注，如「拍碎」「先炒香」 */
  note?: string;
}

/** 现代调酒工艺类型（02-flavor-sop-schema.md） */
export type ModernTechniqueType =
  | 'clarification_agar'
  | 'clarification_milk'
  | 'fat_wash'
  | 'sous_vide'
  | 'n2o_rapid_infusion'
  | 'wood_smoke'
  | 'centrifuge'
  | 'infusion'
  | 'syrup'
  | 'other';

export const MODERN_TECHNIQUE_TYPES: readonly ModernTechniqueType[] = [
  'clarification_agar',
  'clarification_milk',
  'fat_wash',
  'sous_vide',
  'n2o_rapid_infusion',
  'wood_smoke',
  'centrifuge',
  'infusion',
  'syrup',
  'other',
];

export const MODERN_TECHNIQUE_LABELS_ZH: Readonly<Record<ModernTechniqueType, string>> = {
  clarification_agar: '琼脂澄清 Agar',
  clarification_milk: '奶洗澄清 Milk Wash',
  fat_wash: '脂肪洗 Fat Wash',
  sous_vide: '低温慢煮 Sous Vide',
  n2o_rapid_infusion: '氮气快速萃取 N₂O',
  wood_smoke: '木屑熏香 Smoke',
  centrifuge: '离心澄清 Centrifuge',
  infusion: '浸泡萃取 Infusion',
  syrup: '熬制糖浆 Syrup',
  other: '其他工艺',
};

export const MODERN_TECHNIQUE_LABELS_EN: Readonly<Record<ModernTechniqueType, string>> = {
  clarification_agar: 'Agar Clarification',
  clarification_milk: 'Milk Wash',
  fat_wash: 'Fat Wash',
  sous_vide: 'Sous Vide',
  n2o_rapid_infusion: 'N₂O Rapid Infusion',
  wood_smoke: 'Wood Smoke',
  centrifuge: 'Centrifuge Clarification',
  infusion: 'Infusion',
  syrup: 'Syrup Prep',
  other: 'Other Process',
};

/** 配方版本定位类型（阶段二多版本一等公民契约） */
export type RecipeVariantType = 'classic' | 'house' | 'experiment' | 'batch';

export const RECIPE_VARIANT_TYPES: readonly RecipeVariantType[] = [
  'classic',
  'house',
  'experiment',
  'batch',
];

export const RECIPE_VARIANT_LABELS_ZH: Readonly<Record<RecipeVariantType, string>> = {
  classic: '经典 Classic',
  house: '店版 House',
  experiment: '实验 Experiment',
  batch: '预调 Batch',
};

export const RECIPE_VARIANT_LABELS_EN: Readonly<Record<RecipeVariantType, string>> = {
  classic: 'Classic',
  house: 'House',
  experiment: 'Experiment',
  batch: 'Batch',
};

/** 现代工艺 SOP 步骤的关键量化参数 */
export interface SopCriticalParams {
  /** 目标温度 ℃ */
  temperatureCelsius?: number;
  /** 持续时长（秒） */
  durationSeconds?: number;
  /** 压力（bar，如氮气枪/打气） */
  pressureBar?: number;
  /** 离心机转速 RPM */
  rpm?: number;
}

/** 结构化现代调酒工艺 SOP 步骤 */
export interface SopStep {
  /** 步骤序号（从 1 开始） */
  stepOrder: number;
  /** 动作简述 */
  title: string;
  /** 工艺类型 */
  techniqueType?: ModernTechniqueType;
  /** 关键量化参数 */
  criticalParams?: SopCriticalParams;
  /** 过滤耗材标准，如「100目滤网初滤 -> 咖啡滤纸精滤」 */
  filtrationSpec?: string;
  /** 详细操作备注 */
  notes?: string;
}

/** 配方 */
export interface Recipe {
  id: string;
  name: string;
  /**
   * 所属酒款家族 ID：同一款酒的经典/店版/实验/预调版本共享相同 familyId。
   * 存量 v1 数据迁移时默认回填为自身的 `id`（单版本独立家族）。
   */
  familyId?: string;
  /**
   * 派生来源配方 ID（Fork 时的父版本 Recipe.id）。
   * 根版本为 `null` 或 `undefined`。
   */
  parentRecipeId?: string | null;
  /**
   * 版本标签，如「经典版」「House v2」「奶洗实验」「5L 预调」。
   */
  versionLabel?: string;
  /**
   * 版本定位类型：classic / house / experiment / batch。
   */
  variantType?: RecipeVariantType;
  /**
   * 是否为该酒款家族的主版本（列表「按家族折叠」视图默认展示的代表卡片）。
   */
  isCanonical?: boolean;
  /** 出品技法 */
  technique: Technique;
  /** 自定义稀释率 0–1，仅 technique === 'custom' 时使用 */
  customDilution?: number;
  lines: RecipeLine[];
  /** 杯型名称，如 Coupe / Rocks / Nick & Nora */
  glassware?: string;
  /** 杯型容量 ml（用于提示是否装得下） */
  glasswareMl?: number;
  /** 冰型，如「老冰块」「标准方冰」「碎冰」「无冰」 */
  iceType?: string;
  /** 默认预调工艺损耗率 0–0.95 */
  batchLossRate?: number;
  /** 澄清/现代工艺标记（如 clarification_milk 奶洗澄清，解除絮凝误报） */
  clarificationMethod?: ModernTechniqueType;
  /** 关联的工艺 SOP（Recipe.id） */
  sopId?: string;
  /** 可选视觉覆写配置（手动指定杯型、液色、分层、冰型或装饰） */
  visualOverride?: RecipeVisualOverride;
  /** 出品杯数基准，默认 1 */
  servings?: number;
  /** 风味标签（作者手动标注，参与图谱） */
  aromaTags?: string[];
  isHomemadeComponent?: boolean;
  notes?: string;

  /**
   * 配方分类的 id（指向 `RecipeCategory.id`）。
   *
   * 为什么存 id 而不是分类名字符串：分类可改名（「特调」→「本季特调」），
   * 名字一改，用名字当外键的历史配方就全成了孤儿。
   * 未分类的配方不写这个字段（undefined），UI 归到「未分类」组。
   */
  categoryId?: string;

  // —— 自制原料 SOP 专用字段，仅 isHomemadeComponent 为 true 时有意义 ——
  /**
   * 投料成分。与成品酒的 `lines` 分开存，避免糖浆 SOP 被当成一杯酒计算。
   */
  prepComponents?: PrepComponent[];
  /** 工序步骤（纯文本，兼容旧数据）。一步一条，不挤在一段文字里 */
  steps?: string[];
  /** 结构化现代工艺步骤（含温度、时长、压力、转速、过滤耗材） */
  structuredSteps?: SopStep[];
  /** 这一锅的产出量 ml —— 备料时按它缩放投料量 */
  yieldMl?: number;
  /** 产出后的建议保质期（天） */
  shelfLifeDays?: number;
  /** 储存温度与避光要求，如「2–4℃ 避光冷藏密封」 */
  storageCondition?: string;
}

/**
 * 配方分类 —— 用户自建的扁平分类（不做嵌套）。
 *
 * 为什么单独存一张表，而不是在 Recipe 上放一个字符串：
 *   1. 改名要能一次性生效（存 id，改名字不影响引用）
 *   2. 要给分类排序 / 配色 / 收放状态
 *   3. 空分类要能存在（新建了还没放配方）
 *
 * 自制原料 SOP 复用同一张表 —— Recipe 本来就同时承载两种东西，
 * 分成两套分类反而会让「移过去的配方看不见」。
 * `kind` 只用来说明这个分类默认给谁看，不参与校验：
 * 用户完全可以把一条成品酒拖进「糖浆」分类，那是他的自由。
 */
export interface RecipeCategory {
  id: string;
  name: string;
  /** 排序权重，小的在前 */
  order: number;
  /** 这个分类主要装什么。仅用于新建时的默认提示 */
  kind: 'drink' | 'component';
  /** 十六进制色，用于分类标题的小圆点 */
  color?: string;
}

/** 未分类配方在 UI 上用的虚拟分组 id —— 不落盘，别写进 Recipe.categoryId */
export const UNCATEGORIZED_ID = '__uncategorized__';

/**
 * 经典基准线 —— 用于「你这个配方偏酸还是偏甜」的相对判断。
 *
 * 这些数字不是抄来的，是**用本项目自己的引擎算出来的**：
 * 把 IBA 配方逐行喂进 `calculateRecipe`，取输出的成品 ABV / Brix / TA。
 * 这样基准线和被测配方走的是同一套公式，比较才有意义
 * （详见 tests/benchmark.test.ts —— 那里会校验这些常量与引擎输出一致）。
 */
export interface BalanceBenchmark {
  id: string;
  name: string;
  abv: number;
  brix: number;
  /** 总酸 %（柠檬酸当量） */
  ta: number;
  /** 生成该基准线的原始配方，便于复算与追溯 */
  spec: readonly { ingredientId: string; volumeMl: number }[];
  technique: 'shaken' | 'stirred' | 'built';
  /** 该基准的糖酸比，= brix / max(ta, 0.05) */
  ratio: number;
}

export const CLASSIC_BENCHMARKS: Readonly<
  Record<'daiquiri' | 'manhattan' | 'sour' | 'highball' | 'negroni', BalanceBenchmark>
> = {
  /** 60 白朗姆 40% + 20 青柠汁 + 15 简单糖浆 1:1，摇酒 D=0.28（质量分数 Brix/TA） */
  daiquiri: {
    id: 'daiquiri',
    name: 'Daiquiri',
    abv: 19.74,
    brix: 8.49,
    ta: 1.017,
    ratio: 8.35,
    technique: 'shaken',
    spec: [
      { ingredientId: 'spirit-white-rum', volumeMl: 60 },
      { ingredientId: 'acid-lime-juice', volumeMl: 20 },
      { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
    ],
  },
  /** 60 黑麦 45% + 20 甜味美思 + 2 dash 安高天娜，搅拌 D=0.22（含乙醇-水收缩修正） */
  manhattan: {
    id: 'manhattan',
    name: 'Manhattan',
    abv: 31.18,
    brix: 3.37,
    ta: 0.112,
    ratio: 30.09,
    technique: 'stirred',
    spec: [
      { ingredientId: 'spirit-rye-whiskey', volumeMl: 60 },
      { ingredientId: 'liqueur-sweet-vermouth', volumeMl: 20 },
      { ingredientId: 'bitters-angostura', volumeMl: 2 },
    ],
  },
  /** 45 波本 43% + 22 柠檬汁 + 15 糖浆 1:1，摇酒 D=0.28（质量分数 Brix/TA） */
  sour: {
    id: 'sour',
    name: 'Whiskey Sour',
    abv: 18.44,
    brix: 10.3,
    ta: 1.179,
    ratio: 8.74,
    technique: 'shaken',
    spec: [
      { ingredientId: 'spirit-bourbon', volumeMl: 45 },
      { ingredientId: 'acid-lemon-juice', volumeMl: 22 },
      { ingredientId: 'syrup-simple-1-1', volumeMl: 15 },
    ],
  },
  /** 45 金酒 43% + 120 汤力水，直调 D=0.15 */
  highball: {
    id: 'highball',
    name: 'Highball',
    abv: 10.2,
    brix: 5.86,
    ta: 0,
    ratio: Number.POSITIVE_INFINITY,
    technique: 'built',
    spec: [
      { ingredientId: 'spirit-gin-london-dry', volumeMl: 45 },
      { ingredientId: 'modifier-tonic-water', volumeMl: 120 },
    ],
  },
  /** 30 金酒 + 30 金巴利 + 30 甜味美思，搅拌 D=0.22（质量分数 Brix/TA + 收缩修正） */
  negroni: {
    id: 'negroni',
    name: 'Negroni',
    abv: 22.96,
    brix: 10.41,
    ta: 0.168,
    ratio: 61.96,
    technique: 'stirred',
    spec: [
      { ingredientId: 'spirit-gin-london-dry', volumeMl: 30 },
      { ingredientId: 'liqueur-campari', volumeMl: 30 },
      { ingredientId: 'liqueur-sweet-vermouth', volumeMl: 30 },
    ],
  },
};
