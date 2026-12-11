import {
  acidGrams,
  computeBrix,
  computeTa,
  sugarAcidRatio,
  sugarGrams,
} from '../src/physics/concentration';

describe('computeBrix', () => {
  it('单行：60 ml @ 0 Brix 稀释到 76.8 ml → 0', () => {
    expect(computeBrix([{ volumeMl: 60, brix: 0 }], 76.8)).toBe(0);
  });

  it('Daiquiri 糖度：15 ml 简单糖浆（48 Brix）稀释到 121.6 ml', () => {
    const brix = computeBrix(
      [
        { volumeMl: 60, brix: 0 },
        { volumeMl: 20, brix: 8.5 },
        { volumeMl: 15, brix: 48 },
      ],
      121.6,
    );
    // (0 + 170 + 720) / 121.6 = 7.319%
    expect(brix).toBeCloseTo(7.32, 2);
  });

  it('总量 0 时返回 0', () => {
    expect(computeBrix([{ volumeMl: 10, brix: 50 }], 0)).toBe(0);
  });

  it('负数体积抛错', () => {
    expect(() => computeBrix([{ volumeMl: -1, brix: 50 }], 100)).toThrow(RangeError);
  });

  it('Brix 越界抛错', () => {
    expect(() => computeBrix([{ volumeMl: 10, brix: 150 }], 100)).toThrow(RangeError);
  });
});

describe('computeTa', () => {
  it('Daiquiri 酸度：20 ml 青柠汁（6% TA）稀释到 121.6 ml', () => {
    const ta = computeTa(
      [
        { volumeMl: 60, ta: 0 },
        { volumeMl: 20, ta: 6 },
        { volumeMl: 15, ta: 0 },
      ],
      121.6,
    );
    // 120 / 121.6 = 0.9868%
    expect(ta).toBeCloseTo(0.9868, 3);
  });

  it('酸液浓度 10%，体积占比即最终浓度', () => {
    // 10 ml 酸液 → 100 ml 成品
    expect(computeTa([{ volumeMl: 10, ta: 10 }], 100)).toBeCloseTo(1.0, 6);
  });

  it('总量 0 时返回 0', () => {
    expect(computeTa([{ volumeMl: 10, ta: 6 }], 0)).toBe(0);
  });

  it('TA 越界抛错', () => {
    expect(() => computeTa([{ volumeMl: 10, ta: -1 }], 100)).toThrow(RangeError);
  });
});

describe('sugarGrams / acidGrams', () => {
  it('糖重 = Brix% × 体积 / 100', () => {
    // 100 ml 成品，糖度 10% → 10 g
    expect(sugarGrams([{ volumeMl: 100, brix: 10 }], 100)).toBeCloseTo(10, 6);
  });

  it('酸重 = TA% × 体积 / 100', () => {
    expect(acidGrams([{ volumeMl: 100, ta: 2 }], 100)).toBeCloseTo(2, 6);
  });
});

describe('sugarAcidRatio', () => {
  it('常规比值', () => {
    expect(sugarAcidRatio(10, 2)).toBeCloseTo(5, 6);
  });

  it('TA 为 0 且糖 > 0 → Infinity', () => {
    expect(sugarAcidRatio(10, 0)).toBe(Number.POSITIVE_INFINITY);
  });

  it('糖酸都为 0 → 0', () => {
    expect(sugarAcidRatio(0, 0)).toBe(0);
  });
});
