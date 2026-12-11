import {
  CANONICAL_DILUTION_RATES,
  MAX_DILUTION,
  applyDilution,
  invertDilution,
  resolveDilutionRate,
} from '../src/physics/dilution';

describe('稀释率 resolveDilutionRate', () => {
  it('规范三档与 PROMPT_SPECS 完全一致', () => {
    expect(resolveDilutionRate('shaken')).toBe(0.28);
    expect(resolveDilutionRate('stirred')).toBe(0.22);
    expect(resolveDilutionRate('built')).toBe(0.15);
    expect(resolveDilutionRate('carbonated')).toBe(0.15);
  });

  it('常量表也能对上', () => {
    expect(CANONICAL_DILUTION_RATES.shaken).toBe(0.28);
    expect(CANONICAL_DILUTION_RATES.stirred).toBe(0.22);
    expect(CANONICAL_DILUTION_RATES.built).toBe(0.15);
    expect(CANONICAL_DILUTION_RATES.carbonated).toBe(0.15);
  });

  it('custom 技法用传入的自定义稀释率', () => {
    expect(resolveDilutionRate('custom', { customRate: 0.1 })).toBe(0.1);
    expect(resolveDilutionRate('custom', { customRate: 0 })).toBe(0);
  });

  it('custom 缺 customRate 时抛错', () => {
    expect(() => resolveDilutionRate('custom')).toThrow(RangeError);
  });

  it('严格模式下 blended 回退到 built 的 0.15', () => {
    expect(resolveDilutionRate('blended')).toBe(0.15);
    expect(resolveDilutionRate('blended', { strict: true })).toBe(0.15);
  });

  it('非严格模式下 blended 使用扩展档 0.35', () => {
    expect(resolveDilutionRate('blended', { strict: false })).toBe(0.35);
  });

  it('overrideRate 优先于一切', () => {
    expect(resolveDilutionRate('shaken', { overrideRate: 0.12 })).toBe(0.12);
    expect(resolveDilutionRate('custom', { customRate: 0.5, overrideRate: 0.05 })).toBe(0.05);
  });

  it('overrideRate 超界抛错', () => {
    expect(() => resolveDilutionRate('shaken', { overrideRate: MAX_DILUTION + 0.01 })).toThrow(RangeError);
    expect(() => resolveDilutionRate('shaken', { overrideRate: -0.01 })).toThrow(RangeError);
  });

  it('customRate 超界抛错', () => {
    expect(() => resolveDilutionRate('custom', { customRate: 0.99 })).toThrow(RangeError);
  });
});

describe('applyDilution', () => {
  it('V_final = V_raw × (1 + D)', () => {
    const r = applyDilution(100, 0.28);
    expect(r.dilutionWaterMl).toBeCloseTo(28, 10);
    expect(r.finalVolumeMl).toBeCloseTo(128, 10);
    expect(r.rawVolumeMl).toBe(100);
  });

  it('0 稀释率时最终体积等于原液', () => {
    expect(applyDilution(90, 0).finalVolumeMl).toBe(90);
  });

  it('0 投料时全部为 0', () => {
    const r = applyDilution(0, 0.28);
    expect(r.dilutionWaterMl).toBe(0);
    expect(r.finalVolumeMl).toBe(0);
  });

  it('负数投料抛 RangeError', () => {
    expect(() => applyDilution(-10, 0.28)).toThrow(RangeError);
  });

  it('稀释率超界抛 RangeError', () => {
    expect(() => applyDilution(100, 0.7)).toThrow(RangeError);
  });
});

describe('invertDilution', () => {
  it('反推投料量：120 ml 成品 @ 0.28 → 93.75 ml', () => {
    expect(invertDilution(120, 0.28)).toBeCloseTo(93.75, 6);
  });

  it('与 applyDilution 往返一致', () => {
    const forwards = applyDilution(60, 0.22);
    expect(invertDilution(forwards.finalVolumeMl, 0.22)).toBeCloseTo(60, 10);
  });
});
