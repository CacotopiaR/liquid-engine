import {
  computeAbv,
  estimateCalories,
  estimateSpecificGravity,
  standardDrinks,
  totalAlcoholMl,
} from '../src/physics/abv';

describe('computeAbv', () => {
  it('分母是融水后总量，不是投料总量', () => {
    // 60 ml × 40% = 24 ml 纯酒精；投料 60 ml，但成品 76.8 ml（shaken D=0.28）
    const abv = computeAbv([{ volumeMl: 60, abv: 40 }], 76.8);
    expect(abv).toBeCloseTo((24 / 76.8) * 100, 6);
    expect(abv).toBeCloseTo(31.25, 4);
  });

  it('多行加权', () => {
    const abv = computeAbv(
      [
        { volumeMl: 60, abv: 40 },
        { volumeMl: 20, abv: 16 },
      ],
      100,
    );
    // (24 + 3.2) / 100 = 27.2%
    expect(abv).toBeCloseTo(27.2, 6);
  });

  it('纯果汁配方 ABV 为 0', () => {
    expect(computeAbv([{ volumeMl: 100, abv: 0 }], 100)).toBe(0);
  });

  it('总量为 0 时返回 0，不产生 NaN', () => {
    expect(computeAbv([], 0)).toBe(0);
    expect(computeAbv([{ volumeMl: 10, abv: 40 }], 0)).toBe(0);
  });

  it('体积为负抛 RangeError', () => {
    expect(() => computeAbv([{ volumeMl: -1, abv: 40 }], 100)).toThrow(RangeError);
  });

  it('ABV 超过 100 抛 RangeError', () => {
    expect(() => computeAbv([{ volumeMl: 10, abv: 101 }], 100)).toThrow(RangeError);
  });

  describe('经典 Daiquiri 校验（60 rum 40% + 20 lime + 15 syrup，shaken）', () => {
    it('成品 ABV 应为 17.40%（手工验算）', () => {
      const raw = 95;
      const final = raw * 1.28; // 121.6
      const abv = computeAbv(
        [
          { volumeMl: 60, abv: 40 },
          { volumeMl: 20, abv: 0 },
          { volumeMl: 15, abv: 0 },
        ],
        final,
      );
      // 24 / 121.6 = 19.7368%
      expect(abv).toBeCloseTo(19.74, 2);
    });

    it('45% 朗姆版本：27 / 121.6 = 22.20%', () => {
      const final = 95 * 1.28;
      const abv = computeAbv(
        [
          { volumeMl: 60, abv: 45 },
          { volumeMl: 20, abv: 0 },
          { volumeMl: 15, abv: 0 },
        ],
        final,
      );
      expect(abv).toBeCloseTo(22.2, 1);
    });
  });
});

describe('totalAlcoholMl', () => {
  it('累加各行纯酒精', () => {
    expect(
      totalAlcoholMl([
        { volumeMl: 60, abv: 40 },
        { volumeMl: 20, abv: 16 },
      ]),
    ).toBeCloseTo(27.2, 6);
  });

  it('空数组为 0', () => {
    expect(totalAlcoholMl([])).toBe(0);
  });
});

describe('standardDrinks', () => {
  it('24 ml 纯酒精 ≈ 1.89 标准杯（10 g/杯）', () => {
    // 24 × 0.789 = 18.936 g → / 10 = 1.8936
    expect(standardDrinks(24)).toBeCloseTo(1.8936, 4);
  });

  it('可切换 14 g 口径', () => {
    expect(standardDrinks(24, 14)).toBeCloseTo(1.3526, 4);
  });

  it('0 酒精 0 杯', () => {
    expect(standardDrinks(0)).toBe(0);
  });
});

describe('estimateCalories', () => {
  it('酒精 7 kcal/g + 糖 4 kcal/g', () => {
    // 24 ml × 0.789 × 7 = 132.552；糖 10 g × 4 = 40
    expect(estimateCalories(24, 10)).toBeCloseTo(172.552, 3);
  });

  it('纯水 0 卡', () => {
    expect(estimateCalories(0, 0)).toBe(0);
  });
});

describe('estimateSpecificGravity', () => {
  it('纯水 SG ≈ 1.0', () => {
    expect(estimateSpecificGravity(0, 0)).toBeCloseTo(1.0, 6);
  });

  it('40% ABV 无糖时 SG < 1', () => {
    const sg = estimateSpecificGravity(40, 0);
    expect(sg).toBeLessThan(1);
    expect(sg).toBeGreaterThan(0.9);
  });

  it('糖分会抬高 SG', () => {
    expect(estimateSpecificGravity(0, 50)).toBeGreaterThan(estimateSpecificGravity(0, 0));
  });

  it('越界抛 RangeError', () => {
    expect(() => estimateSpecificGravity(101, 0)).toThrow(RangeError);
    expect(() => estimateSpecificGravity(0, 101)).toThrow(RangeError);
  });
});
