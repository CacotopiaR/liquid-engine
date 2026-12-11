/**
 * 基准线自校验：CLASSIC_BENCHMARKS 里的数字必须是**引擎自己算出来的**。
 * 这条测试是防止「文档写一套、代码跑一套」的护栏。
 */

import { CLASSIC_BENCHMARKS } from '@liquid/types';
import { buildIndex, calculateRecipe } from '../src/physics/calculate';
import { SEED_INGREDIENTS } from '../src/data/seed';

const index = buildIndex(SEED_INGREDIENTS);

describe('CLASSIC_BENCHMARKS 与引擎输出一致', () => {
  const entries = Object.entries(CLASSIC_BENCHMARKS) as [
    keyof typeof CLASSIC_BENCHMARKS,
    (typeof CLASSIC_BENCHMARKS)[keyof typeof CLASSIC_BENCHMARKS],
  ][];

  it.each(entries)('%s 的基准数值与引擎重算结果吻合', (_key, bench) => {
    const r = calculateRecipe(
      {
        id: bench.id,
        name: bench.name,
        technique: bench.technique,
        lines: bench.spec.map((s) => ({ ingredientId: s.ingredientId, volumeMl: s.volumeMl })),
        servings: 1,
      },
      index,
    );

    expect(r.liquid.abv).toBeCloseTo(bench.abv, 1);
    expect(r.liquid.brix).toBeCloseTo(bench.brix, 1);
    // TA 很小，用绝对误差
    expect(Math.abs(r.liquid.ta - bench.ta)).toBeLessThanOrEqual(0.02);
  });

  it.each(entries)('%s 的 ratio 字段与 brix/ta 自洽', (_key, bench) => {
    if (bench.ta === 0) {
      // 完全无酸 → 糖酸比按定义是 Infinity（见 balance.ts 的 sugarAcidRatio）
      expect(bench.ratio).toBe(Number.POSITIVE_INFINITY);
      return;
    }
    expect(bench.ratio).toBeCloseTo(bench.brix / bench.ta, 0);
  });

  it('每个基准都带着可复算的 spec，不是凭空的数', () => {
    for (const [, bench] of entries) {
      expect(bench.spec.length).toBeGreaterThan(0);
      for (const line of bench.spec) {
        expect(index.has(line.ingredientId)).toBe(true);
      }
    }
  });
});
