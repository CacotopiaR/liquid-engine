/**
 * T3-1：非理想溶液边界诊断与误差带披露（纯 TypeScript，零 UI/DOM/Native 依赖）。
 *
 * 物理背景：
 *   1. 常规鸡尾酒（低-中酒精、低-中糖度澄清液）在 20°C 近似符合理想稀溶液或 OIML R22 乙醇-水二元收缩模型，
 *      线性密度叠加与质量分数计算的误差通常在 ±0.3%–±0.8% 以内。
 *   2. 当配方进入以下非理想边界区时，理想/二元模型的物理假设开始偏移，必须向调酒师显式披露误差带与校准建议：
 *      - **乙醇-蔗糖-水三元非理想体系**：高酒精度与高糖度共存时，三元偏摩尔体积交互与氢键重排会导致
 *        纯二元收缩表与线性密度模型产生约 1–3% 偏移（详见 derive.ts 已知误差说明）；
 *      - **超高醇 / 超高糖极端边界**：成品 ABV ≥ 45% 或 Brix ≥ 35°Bx 时，温度膨胀系数、粘度挂壁与挥发效应显著放大；
 *      - **非均相胶体/悬浮体系**：含未澄清乳制品、蛋清/鹰嘴豆水或果泥等悬浮固形物与气泡相时，
 *        体积并非均相液态体积，折射率（折光仪）与密度计读数均受悬浮相干扰；
 *      - **原料密度异常**：某原料标注密度偏离常温液态物理范围（0.78–1.45 g/mL）或与 ABV/Brix 估算密度偏差过大。
 *
 * 工程原则：
 *   本模块仅做边界评估与误差带披露，**不篡改**既有 `calculateRecipe` 的黄金基准计算值，
 *   保证 100% 向后兼容与零回归。
 */

import type {
  Ingredient,
  IngredientIndex,
  PhysicsAccuracyProfile,
  PhysicsBoundaryWarning,
  PhysicsErrorBand,
  Recipe,
  ResolvedLine,
  ResolvedLocale,
  SolutionRegime,
} from '@liquid/types';
import { estimateDensity } from '../data/derive';
import { round } from '../utils/numeric';
import { HIGH_ABV_CONTRACTION_THRESHOLD } from './abv';

/** 三元非理想体系（高醇 + 高糖共存）触发阈值 */
export const TERNARY_MIN_ABV_PCT = 15;
export const TERNARY_MIN_BRIX_PCT = 12;
export const TERNARY_COMPONENT_ABV_PCT = 35;
export const TERNARY_COMPONENT_BRIX_PCT = 40;

/** 极端高醇 / 极端高糖边界阈值 */
export const EXTREME_ABV_PCT = 45;
export const EXTREME_BRIX_PCT = 35;

/** 乙醇-水二元体积收缩显著提示门槛（净收缩 ≥ 0.3%） */
export const SIGNIFICANT_CONTRACTION_DELTA = 0.003;

/** 常温液态原料密度合理物理区间与相对估算模型的异常偏差门槛 */
export const PHYSICAL_DENSITY_MIN = 0.78;
export const PHYSICAL_DENSITY_MAX = 1.45;
export const DENSITY_ANOMALY_DELTA = 0.14;

const HETEROGENEOUS_KEYWORD_RE =
  /egg\s*white|aquafaba|pur[eé]e|coconut\s*cream|heavy\s*cream|whipping\s*cream|whole\s*milk|oat\s*milk|soy\s*milk|yogurt|蛋清|蛋白|鹰嘴豆水|果泥|椰浆|淡奶油|鲜奶油|全脂牛奶|牛奶|燕麦奶|酸奶/i;

export interface SolutionBoundaryInput {
  recipe: Recipe;
  index: IngredientIndex;
  lines: readonly (ResolvedLine & { density: number })[];
  rawVolumeMl: number;
  finalVolumeMl: number;
  nominalAbv: number;
  finalAbv: number;
  finalBrix: number;
  contractionFactor: number;
  sopRecipe?: Recipe;
  locale?: ResolvedLocale;
}

function hasClarificationCraft(recipe: Recipe, sopRecipe?: Recipe): boolean {
  const method = recipe.clarificationMethod;
  if (method === 'clarification_milk' || method === 'clarification_agar') {
    return true;
  }
  const steps = [
    ...(recipe.structuredSteps ?? []),
    ...(sopRecipe?.structuredSteps ?? []),
  ];
  return steps.some(
    (st) =>
      st.techniqueType === 'clarification_milk' ||
      st.techniqueType === 'clarification_agar' ||
      (st.criticalParams?.rpm !== undefined && st.criticalParams.rpm > 0),
  );
}

function isHeterogeneousIngredient(ing: Ingredient | undefined): boolean {
  if (!ing) return false;
  if (ing.isUnclarifiedDairy === true) return true;
  if (
    ing.category === 'dairy' ||
    ing.subCategory === 'dairy_cream' ||
    ing.subCategory === 'plant_milk' ||
    ing.subCategory === 'foaming_agent' ||
    ing.subCategory === 'puree_shrub'
  ) {
    return true;
  }
  const text = `${ing.name} ${ing.nameEn ?? ''}`;
  return HETEROGENEOUS_KEYWORD_RE.test(text);
}

const REGIME_LABELS: Readonly<Record<SolutionRegime, string>> = {
  ideal_dilute: '理想稀溶液区间',
  ethanol_water_binary: '乙醇-水二元收缩区间',
  ternary_high_sugar_alcohol: '乙醇-蔗糖-水三元非理想区',
  heterogeneous_colloid: '非均相乳液 / 悬浮胶体区',
  extreme_concentration: '超高醇 / 超高糖边界区',
};

const REGIME_LABELS_EN: Readonly<Record<SolutionRegime, string>> = {
  ideal_dilute: 'Ideal Dilute Solution',
  ethanol_water_binary: 'Ethanol-Water Binary Contraction',
  ternary_high_sugar_alcohol: 'Ternary Ethanol-Sucrose-Water Non-Ideal',
  heterogeneous_colloid: 'Heterogeneous Emulsion / Colloid',
  extreme_concentration: 'Extreme ABV / Brix Boundary',
};

const BASE_ERROR_BANDS: Readonly<Record<SolutionRegime, PhysicsErrorBand>> = {
  ideal_dilute: {
    abvMarginPct: 0.3,
    brixMarginPct: 0.3,
    volumeMarginPct: 0.5,
    weightMarginPct: 0.5,
  },
  ethanol_water_binary: {
    abvMarginPct: 0.4,
    brixMarginPct: 0.4,
    volumeMarginPct: 0.8,
    weightMarginPct: 0.6,
  },
  ternary_high_sugar_alcohol: {
    abvMarginPct: 0.8,
    brixMarginPct: 1.0,
    volumeMarginPct: 1.8,
    weightMarginPct: 1.5,
  },
  heterogeneous_colloid: {
    abvMarginPct: 1.0,
    brixMarginPct: 1.5,
    volumeMarginPct: 2.5,
    weightMarginPct: 2.0,
  },
  extreme_concentration: {
    abvMarginPct: 1.2,
    brixMarginPct: 1.8,
    volumeMarginPct: 2.8,
    weightMarginPct: 2.2,
  },
};

/**
 * 评估当前配方是否进入非理想溶液边界，返回体系分类、量化误差带与工程校核建议。
 */
export function assessSolutionBoundary(input: SolutionBoundaryInput): PhysicsAccuracyProfile {
  const {
    recipe,
    index,
    lines,
    rawVolumeMl,
    nominalAbv,
    finalAbv,
    finalBrix,
    contractionFactor,
    sopRecipe,
    locale = 'zh',
  } = input;

  const isEn = locale === 'en';
  const regimeLabelMap = isEn ? REGIME_LABELS_EN : REGIME_LABELS;

  if (!(rawVolumeMl > 0) || lines.length === 0) {
    return {
      regime: 'ideal_dilute',
      label: regimeLabelMap.ideal_dilute,
      isNonIdeal: false,
      errorBand: { ...BASE_ERROR_BANDS.ideal_dilute },
      warnings: [],
      summary: isEn
        ? 'No ingredients added yet; boundary analysis pending.'
        : '待投料，尚未进入理化边界评估。',
    };
  }

  const warnings: PhysicsBoundaryWarning[] = [];
  const clarified = hasClarificationCraft(recipe, sopRecipe);

  let hasHighAbvComponent = false;
  let hasHighBrixComponent = false;
  const heterogeneousNames: string[] = [];
  const anomalousDensityNames: string[] = [];

  for (const line of lines) {
    if (!(line.amountMl > 0) || line.isMissingPlaceholder) continue;
    const ing = index.get(line.ingredientId);
    const displayName = isEn ? (line.nameEn?.trim() || ing?.nameEn?.trim() || line.name) : line.name;
    if (line.abv >= TERNARY_COMPONENT_ABV_PCT) {
      hasHighAbvComponent = true;
    }
    if (line.brix >= TERNARY_COMPONENT_BRIX_PCT) {
      hasHighBrixComponent = true;
    }
    if (!clarified && isHeterogeneousIngredient(ing)) {
      heterogeneousNames.push(displayName);
    }
    const outOfPhysicalRange =
      line.density < PHYSICAL_DENSITY_MIN || line.density > PHYSICAL_DENSITY_MAX;
    const expectedRho = estimateDensity(line.abv, line.brix);
    const largeDeviation = Math.abs(line.density - expectedRho) > DENSITY_ANOMALY_DELTA;
    if (outOfPhysicalRange || largeDeviation) {
      anomalousDensityNames.push(`${displayName}(ρ=${round(line.density, 3)})`);
    }
  }

  const netContraction = Math.max(0, 1 - contractionFactor);
  const isBinaryHighAbv = nominalAbv > HIGH_ABV_CONTRACTION_THRESHOLD;
  const isExtremeAbv = finalAbv >= EXTREME_ABV_PCT;
  const isExtremeBrix = finalBrix >= EXTREME_BRIX_PCT;
  const isTernary =
    (finalAbv >= TERNARY_MIN_ABV_PCT && finalBrix >= TERNARY_MIN_BRIX_PCT) ||
    (hasHighAbvComponent && hasHighBrixComponent && finalAbv >= 12 && finalBrix >= 10);
  const isHeterogeneous = heterogeneousNames.length > 0;

  if (isExtremeAbv) {
    warnings.push({
      kind: 'extreme_abv',
      severity: 'caution',
      title: isEn ? 'Extreme ABV Boundary (≥45% ABV)' : '超高酒精度边界（≥45% ABV）',
      message: isEn
        ? `Finished ABV reaches ${round(finalAbv, 1)}%. High-ethanol builds are highly sensitive to thermal expansion (20°C vs -5°C) and bottling evaporation.`
        : `当前成品酒精度达 ${round(finalAbv, 1)}%，高乙醇体系对温度膨胀（20°C vs -5°C）与装瓶挥发高度敏感。`,
      advice: isEn
        ? 'Weigh large batches strictly by grams (g) instead of volume, and verify actual yield after chilling.'
        : '大容量预调请严格按克重（g）称量而非量杯体积，并在冷库平衡温度后复测实得容量。',
    });
  } else if (isBinaryHighAbv && netContraction >= SIGNIFICANT_CONTRACTION_DELTA) {
    warnings.push({
      kind: 'high_abv_contraction',
      severity: 'info',
      title: isEn ? 'Ethanol-Water Volume Contraction Applied' : '乙醇-水体积收缩已修正',
      message: isEn
        ? `High-proof mix triggered OIML R22 contraction adjustment (~${round(netContraction * 100, 2)}% contraction, factor ${round(contractionFactor, 4)}).`
        : `高醇混合触发 OIML R22 体积收缩修正（收缩约 ${round(netContraction * 100, 2)}%，系数 ${round(contractionFactor, 4)}）。`,
      advice: isEn
        ? 'Actual bottled volume will be slightly less than the sum of liquid volumes; use total gram weight as source of truth.'
        : '预调装瓶实际液位将略低于各原液体积简单相加，请以称重总质量为准。',
    });
  }

  if (isExtremeBrix) {
    warnings.push({
      kind: 'extreme_brix',
      severity: 'caution',
      title: isEn ? 'Extreme Viscosity / Sugar Boundary (≥35°Bx)' : '超高糖度粘稠边界（≥35°Bx）',
      message: isEn
        ? `Finished Brix reaches ${round(finalBrix, 1)}°Bx. High viscosity increases wall cling loss and nonlinear density deviation.`
        : `成品糖度达 ${round(finalBrix, 1)}°Bx，高糖溶液粘度显著上升且挂壁损耗与非线性密度偏差增大。`,
      advice: isEn
        ? 'Add 3%–5% extra yield-loss buffer in Pre-batch and verify with a refractometer at 20°C.'
        : '建议在 Pre-batch 中额外设置 3%–5% 挂壁损耗余量，并用折光仪在 20°C 校准。',
    });
  }

  if (isTernary) {
    warnings.push({
      kind: 'ternary_ethanol_sugar',
      severity: 'caution',
      title: isEn ? 'Ternary Ethanol-Sucrose-Water Non-Ideal Regime' : '乙醇-蔗糖-水三元非理想体系',
      message: isEn
        ? `High alcohol (${round(finalAbv, 1)}% ABV) combined with high sugar (${round(finalBrix, 1)}°Bx) introduces ternary partial molar volume interactions (~±1–2% deviation from binary contraction).`
        : `高醇（${round(finalAbv, 1)}% ABV）与高糖（${round(finalBrix, 1)}°Bx）共存，三元偏摩尔体积交互会导致纯二元收缩模型产生约 ±1–2% 偏差。`,
      advice: isEn
        ? 'Accurate enough for single-serve trials; for 5L+ commercial pre-batches, run a 200ml test and verify by scale/hydrometer.'
        : '单杯试调足够准确；若放大至 5L 以上商业预调，建议先做 200ml 小试并用比重计/电子秤复核。',
    });
  }

  if (isHeterogeneous) {
    const sample = heterogeneousNames.slice(0, 3).join(isEn ? ', ' : '、');
    warnings.push({
      kind: 'heterogeneous_suspension',
      severity: 'caution',
      title: isEn ? 'Heterogeneous Suspension / Colloid' : '非均相悬浮 / 胶体体系',
      message: isEn
        ? `Contains unclarified dairy, puree, or foaming agents (${sample}). Suspended solids and entrained air deviate from homogeneous solution assumptions.`
        : `配方含未澄清乳制品、果泥或蛋白类原料（${sample}），存在悬浮固形物与夹气相，偏离均相真溶液假设。`,
      advice: isEn
        ? 'Apparent volume expands when shaken; treat density and refractometer Brix readings as reference and dial in by taste and weight.'
        : '摇和后表观体积会因起泡膨胀，密度与折光仪 Brix 读数仅供参考，请以口感和克重配比为准。',
    });
  }

  if (anomalousDensityNames.length > 0) {
    const sample = anomalousDensityNames.slice(0, 2).join(isEn ? ', ' : '、');
    warnings.push({
      kind: 'density_anomaly',
      severity: 'caution',
      title: isEn ? 'Ingredient Density Deviation' : '原料密度偏离常规液态模型',
      message: isEn
        ? `${sample} has a recorded density far from the expected liquid estimate for its ABV/Brix, which may skew mass-fraction metrics and total batch weight.`
        : `${sample} 的录入密度显著偏离其 ABV/Brix 对应的常温液态估算值，可能影响质量分数糖酸度与称重总重。`,
      advice: isEn
        ? 'Verify density (g/ml) in your Ingredient Library (spirits ~0.94, 1:1 syrup ~1.19, 2:1 syrup ~1.33).'
        : '请检查原料库中该原料的密度（g/ml）是否录入准确（烈酒约 0.94，1:1 糖浆约 1.19，2:1 糖浆约 1.33）。',
    });
  }

  // 决定主导体系（按非理想程度从高到低）
  let regime: SolutionRegime = 'ideal_dilute';
  if (isExtremeAbv || isExtremeBrix) {
    regime = 'extreme_concentration';
  } else if (isHeterogeneous) {
    regime = 'heterogeneous_colloid';
  } else if (isTernary) {
    regime = 'ternary_high_sugar_alcohol';
  } else if (isBinaryHighAbv) {
    regime = 'ethanol_water_binary';
  }

  const baseBand = BASE_ERROR_BANDS[regime];
  const densityPenalty = anomalousDensityNames.length > 0 ? 0.8 : 0;
  const errorBand: PhysicsErrorBand = {
    abvMarginPct: round(baseBand.abvMarginPct + (anomalousDensityNames.length > 0 ? 0.3 : 0), 2),
    brixMarginPct: round(baseBand.brixMarginPct + densityPenalty, 2),
    volumeMarginPct: round(baseBand.volumeMarginPct + (anomalousDensityNames.length > 0 ? 0.5 : 0), 2),
    weightMarginPct: round(baseBand.weightMarginPct + densityPenalty, 2),
  };

  const isNonIdeal =
    regime === 'ternary_high_sugar_alcohol' ||
    regime === 'heterogeneous_colloid' ||
    regime === 'extreme_concentration' ||
    anomalousDensityNames.length > 0;

  let summary: string;
  if (!isNonIdeal && regime === 'ideal_dilute') {
    summary = isEn
      ? `Ideal dilute regime: estimated margin ±${errorBand.abvMarginPct}% ABV / ±${errorBand.brixMarginPct}°Bx — ready for bar & batch prep.`
      : `处于理想稀溶液区间，估算误差带约 ±${errorBand.abvMarginPct}% ABV / ±${errorBand.brixMarginPct}°Bx，可直接用于吧台与预调。`;
  } else if (!isNonIdeal && regime === 'ethanol_water_binary') {
    summary = isEn
      ? `Ethanol-water binary regime (contraction applied): margin ±${errorBand.abvMarginPct}% ABV / ±${errorBand.volumeMarginPct}% vol.`
      : `处于乙醇-水二元高醇区间（已自动修正体积收缩），误差带约 ±${errorBand.abvMarginPct}% ABV / ±${errorBand.volumeMarginPct}% 体积。`;
  } else {
    summary = isEn
      ? `${regimeLabelMap[regime]}: margin widens to ±${errorBand.abvMarginPct}% ABV / ±${errorBand.brixMarginPct}°Bx / ±${errorBand.volumeMarginPct}% vol. Weigh large batches by grams and verify.`
      : `${regimeLabelMap[regime]}：模型估算误差带扩大至 ±${errorBand.abvMarginPct}% ABV / ±${errorBand.brixMarginPct}°Bx / ±${errorBand.volumeMarginPct}% 体积，批量预调建议按克称量并复测。`;
  }

  return {
    regime,
    label: regimeLabelMap[regime],
    isNonIdeal,
    errorBand,
    warnings,
    summary,
  };
}
