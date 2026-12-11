/**
 * 数值工具 —— 全工程唯一的取整 / 校验入口。
 * 核心引擎不依赖任何第三方库（Definition of Done 要求）。
 */

/** 保留 n 位小数（四舍五入，处理浮点负零） */
export function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return value;
  const f = 10 ** digits;
  const r = Math.round((value + Number.EPSILON * Math.sign(value)) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

/** 限制在 [min, max] 区间 */
export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 线性映射到 0–100 分位，越界即夹紧 */
export function normalize(value: number, min: number, max: number): number {
  if (max <= min) return 50;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}

/** 安全除法：分母为 0 时返回 fallback */
export function safeDivide(numerator: number, denominator: number, fallback = 0): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return fallback;
  }
  return numerator / denominator;
}

/** 断言为有限数值且 >= min，否则抛错 —— 用于挡住脏数据 */
export function assertFinite(value: number, label: string, min = 0): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} 必须是有限数值，收到 ${String(value)}`);
  }
  if (value < min) {
    throw new RangeError(`${label} 不能小于 ${min}，收到 ${value}`);
  }
}

/** 断言在闭区间内 */
export function assertRange(value: number, min: number, max: number, label: string): void {
  assertFinite(value, label, min);
  if (value > max) {
    throw new RangeError(`${label} 不能大于 ${max}，收到 ${value}`);
  }
}
