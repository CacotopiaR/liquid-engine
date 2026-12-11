import { clamp, normalize, round, safeDivide, assertFinite, assertRange } from '../src/utils/numeric';

describe('numeric utils', () => {
  describe('round', () => {
    it('保留指定小数位', () => {
      expect(round(1.2345, 2)).toBe(1.23);
      expect(round(1.2355, 3)).toBe(1.236);
      expect(round(2, 0)).toBe(2);
    });

    it('负数也正确四舍五入', () => {
      expect(round(-1.2345, 2)).toBe(-1.23);
      expect(round(-0.001, 2)).toBe(0);
    });

    it('不把 -0 漏出去', () => {
      expect(Object.is(round(-0.0001, 2), 0)).toBe(true);
    });

    it('Infinity 原样返回，不炸', () => {
      expect(round(Number.POSITIVE_INFINITY, 2)).toBe(Number.POSITIVE_INFINITY);
      expect(round(Number.NaN, 2)).toBeNaN();
    });
  });

  describe('clamp', () => {
    it('夹在区间内', () => {
      expect(clamp(5, 0, 10)).toBe(5);
      expect(clamp(-5, 0, 10)).toBe(0);
      expect(clamp(50, 0, 10)).toBe(10);
    });

    it('NaN 回落到下界', () => {
      expect(clamp(Number.NaN, 3, 10)).toBe(3);
    });
  });

  describe('normalize', () => {
    it('线性映射到 0–100', () => {
      expect(normalize(5, 0, 10)).toBe(50);
      expect(normalize(0, 0, 10)).toBe(0);
      expect(normalize(10, 0, 10)).toBe(100);
    });

    it('越界夹紧', () => {
      expect(normalize(-5, 0, 10)).toBe(0);
      expect(normalize(15, 0, 10)).toBe(100);
    });

    it('min === max 时返回中点，不除零', () => {
      expect(normalize(1, 5, 5)).toBe(50);
    });
  });

  describe('safeDivide', () => {
    it('正常除法', () => {
      expect(safeDivide(10, 4)).toBe(2.5);
    });
    it('除零走 fallback', () => {
      expect(safeDivide(10, 0)).toBe(0);
      expect(safeDivide(10, 0, 99)).toBe(99);
    });
    it('NaN 输入走 fallback', () => {
      expect(safeDivide(Number.NaN, 2, 7)).toBe(7);
    });
  });

  describe('assertFinite / assertRange', () => {
    it('合法值不抛', () => {
      expect(() => assertFinite(3, 'x')).not.toThrow();
      expect(() => assertRange(3, 0, 10, 'x')).not.toThrow();
    });
    it('非数值抛 TypeError', () => {
      expect(() => assertFinite(Number.NaN, 'x')).toThrow(TypeError);
      expect(() => assertFinite(Number.POSITIVE_INFINITY, 'y')).toThrow(TypeError);
    });
    it('越界抛 RangeError', () => {
      expect(() => assertFinite(-1, 'x')).toThrow(RangeError);
      expect(() => assertRange(11, 0, 10, 'x')).toThrow(RangeError);
    });
  });
});
