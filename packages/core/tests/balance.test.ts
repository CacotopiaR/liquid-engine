import {
  ACID_FAMILY_THRESHOLD,
  FAMILY_LABELS_ZH,
  SOUR_TARGET_RATIO,
  assessBalance,
  benchmarkByName,
  classifyFamily,
  suggestAdjustment,
} from '../src/physics/balance';

const v = (abv: number, brix: number, ta: number, bitterness?: number) => ({
  abv,
  brix,
  ta,
  finalVolumeMl: 120,
  ...(bitterness !== undefined ? { bitterness } : {}),
});

describe('classifyFamily 自动分族', () => {
  it('有酸（TA ≥ 0.3%）归入含酸族', () => {
    expect(classifyFamily({ abv: 19.7, brix: 7.3, ta: 0.99 })).toBe('sour_family');
    expect(classifyFamily({ abv: 18, brix: 9, ta: ACID_FAMILY_THRESHOLD })).toBe('sour_family');
  });

  it('低度无酸归入 highball', () => {
    expect(classifyFamily({ abv: 10, brix: 5.7, ta: 0 })).toBe('highball');
  });

  it('高度无酸归入 spirit_forward', () => {
    expect(classifyFamily({ abv: 31, brix: 3.2, ta: 0.1 })).toBe('spirit_forward');
    expect(classifyFamily({ abv: 23, brix: 10, ta: 0.16 })).toBe('spirit_forward');
  });

  it('中间地带归入 aromatic', () => {
    expect(classifyFamily({ abv: 16, brix: 12, ta: 0.1 })).toBe('aromatic');
  });

  it('每个族都有中文标签', () => {
    for (const label of Object.values(FAMILY_LABELS_ZH)) {
      expect(typeof label).toBe('string');
      expect(label.length).toBeGreaterThan(0);
    }
  });
});

describe('assessBalance —— 含酸族', () => {
  it('Daiquiri 量级判为平衡', () => {
    const r = assessBalance(v(19.74, 7.32, 0.987));
    expect(r.verdict).toBe('balanced');
    expect(r.benchmarkId).toBe('sour_band');
  });

  it('糖酸比过低 → 偏酸', () => {
    // 糖 3 / 酸 2 = 1.5，远低于 7.6
    const r = assessBalance(v(20, 3, 2));
    expect(r.verdict).toBe('too_sour');
    expect(r.advice).toContain('偏酸');
  });

  it('糖酸比过高 → 偏甜', () => {
    // 糖 20 / 酸 0.5 = 40
    const r = assessBalance(v(20, 20, 0.5));
    expect(r.verdict).toBe('too_sweet');
    expect(r.advice).toContain('偏甜');
  });

  it('糖酸比恰在目标带内 → 平衡', () => {
    // 直接构造 ratio ≈ 7.6
    const r = assessBalance(v(18, 7.6, 1.0));
    expect(r.verdict).toBe('balanced');
  });

  it('苦味抑制甜感：苦度 ≥ 25 时偏甜改判平衡', () => {
    const sweet = v(20, 20, 0.5);
    expect(assessBalance(sweet).verdict).toBe('too_sweet');
    expect(assessBalance({ ...sweet, bitterness: 40 }).verdict).toBe('balanced');
  });
});

describe('assessBalance —— Spirit Forward 族', () => {
  it('Manhattan 量级（糖 3.2 / 酸 0.1 / 31% ABV）判为平衡，不是偏甜', () => {
    // 这是旧实现会误判的案例：糖酸比 30，按 Daiquiri 尺子会被判「严重偏甜」
    const r = assessBalance(v(31.08, 3.2, 0.106));
    expect(r.verdict).toBe('balanced');
    expect(r.benchmarkId).toBe('spirit_forward_band');
  });

  it('Negroni 量级（糖 10 / 酸 0.16 / 23% ABV）判为平衡，不是偏甜', () => {
    const r = assessBalance(v(22.95, 10.11, 0.164));
    expect(r.verdict).toBe('balanced');
  });

  it('糖度失控的甜味烈酒 → 偏甜', () => {
    const r = assessBalance(v(25, 35, 0.1));
    expect(r.verdict).toBe('too_sweet');
  });

  it('极端干 + 高酒精度 → spirit_forward', () => {
    const r = assessBalance(v(45, 1, 0.02));
    expect(r.verdict).toBe('spirit_forward');
    expect(r.advice).toContain('设计意图');
  });

  it('带苦的烈酒不会被判偏甜', () => {
    expect(assessBalance(v(25, 35, 0.1, 60)).verdict).toBe('balanced');
  });
});

describe('assessBalance —— highball 族', () => {
  it('Gin & Tonic 量级判为平衡', () => {
    const r = assessBalance(v(10.2, 5.69, 0));
    expect(r.verdict).toBe('balanced');
    expect(r.benchmarkId).toBe('highball_band');
  });

  it('风味太淡 → 偏水', () => {
    const r = assessBalance(v(5, 1, 0));
    expect(r.verdict).toBe('watery');
    expect(r.advice).toContain('风味太淡');
  });
});

describe('assessBalance —— aromatic 族', () => {
  it('中度加味酒判为平衡', () => {
    expect(assessBalance(v(16, 12, 0.1)).verdict).toBe('balanced');
  });
  it('过甜 → 偏甜', () => {
    expect(assessBalance(v(16, 30, 0.1)).verdict).toBe('too_sweet');
  });
  it('几乎无糖 → 偏酸/干', () => {
    expect(assessBalance(v(16, 1, 0.1)).verdict).toBe('too_sour');
  });
});

describe('assessBalance 输出结构', () => {
  it(' sweetnessIndex / sournessIndex 落在 0–100', () => {
    for (const input of [v(10, 2, 0), v(20, 8, 1), v(40, 30, 3)]) {
      const r = assessBalance(input);
      expect(r.sweetnessIndex).toBeGreaterThanOrEqual(0);
      expect(r.sweetnessIndex).toBeLessThanOrEqual(100);
      expect(r.sournessIndex).toBeGreaterThanOrEqual(0);
      expect(r.sournessIndex).toBeLessThanOrEqual(100);
      expect(r.balanceScore).toBeGreaterThanOrEqual(0);
      expect(r.balanceScore).toBeLessThanOrEqual(100);
    }
  });

  it('越偏离平衡，balanceScore 越低', () => {
    const balanced = assessBalance(v(18, 7.6, 1.0));
    const off = assessBalance(v(20, 30, 0.5));
    expect(off.balanceScore).toBeLessThan(balanced.balanceScore);
  });

  it('无酸时 sugarAcidRatio 为 Infinity 而不是 NaN', () => {
    const r = assessBalance(v(31, 3.2, 0));
    expect(r.sugarAcidRatio).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(r.sugarAcidRatio)).toBe(false);
  });

  it('advice 永远非空', () => {
    for (const input of [v(5, 0, 0), v(20, 8, 1), v(45, 30, 0.01)]) {
      expect(assessBalance(input).advice.length).toBeGreaterThan(0);
    }
  });
});

describe('suggestAdjustment', () => {
  it('糖多时建议加酸', () => {
    const r = suggestAdjustment(20, 0.5, SOUR_TARGET_RATIO);
    expect(r.addAcidMl).toBeGreaterThan(0);
    expect(r.addSyrupMl).toBe(0);
    expect(r.note).toContain('酸液');
  });

  it('酸多时建议加糖', () => {
    const r = suggestAdjustment(3, 2, SOUR_TARGET_RATIO);
    expect(r.addSyrupMl).toBeGreaterThan(0);
    expect(r.addAcidMl).toBe(0);
    expect(r.note).toContain('糖浆');
  });

  it('已经平衡时建议量为 0', () => {
    const r = suggestAdjustment(7.6, 1.0, SOUR_TARGET_RATIO);
    expect(r.addAcidMl).toBe(0);
    expect(r.addSyrupMl).toBeCloseTo(0, 1);
  });

  it('无酸时不建议加任何东西', () => {
    const r = suggestAdjustment(10, 0, SOUR_TARGET_RATIO);
    expect(r.addAcidMl).toBe(0);
    expect(r.addSyrupMl).toBe(0);
    expect(r.note).toContain('不适用');
  });

  it('建议量可被手工验算：糖 20 / 酸 0.5 拉回 7.6 需酸 (20/7.6 − 0.5)/0.1 = 21.3 ml', () => {
    const r = suggestAdjustment(20, 0.5, 7.6, { acidSolutionTa: 10 });
    // (2.6316 − 0.5) × 100 / 10 = 21.316
    expect(r.addAcidMl).toBeCloseTo(21.3, 1);
  });
});

describe('benchmarkByName', () => {
  it('可取到经典基准线', () => {
    expect(benchmarkByName('daiquiri').name).toBe('Daiquiri');
    expect(benchmarkByName('negroni').technique).toBe('stirred');
  });

  it('强制指定基准时按其糖酸比判定', () => {
    // 用 Daiquiri（ratio 7.42）当尺子判一个 ratio 40 的配方 → 偏甜
    const r = assessBalance(v(20, 20, 0.5), { benchmark: benchmarkByName('daiquiri') });
    expect(r.verdict).toBe('too_sweet');
    expect(r.benchmarkId).toBe('daiquiri');
  });
});
