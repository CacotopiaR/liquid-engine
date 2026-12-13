import { describe, expect, it } from '@jest/globals';
import { diffDeletedSeedIds, validateDeprecationGraph } from '../src/data/seedContract';

describe('T1-2 · 公开种子 ID 不可变契约与废弃替代校验', () => {
  const validIds = new Set(['ing-old', 'ing-mid', 'ing-new', 'brand_a', 'brand_b']);

  it('合法的 deprecated + replacedBy 链（含多跳无环）通过校验', () => {
    const errors = validateDeprecationGraph(
      [
        { id: 'ing-old', ctx: 'seed[0]', deprecated: true, replacedBy: 'ing-mid' },
        { id: 'ing-mid', ctx: 'seed[1]', deprecated: true, replacedBy: 'ing-new' },
        { id: 'brand_a', ctx: 'brands[0]', deprecated: true },
      ],
      validIds,
    );
    expect(errors).toEqual([]);
  });

  it('拦截悬空的 replacedBy 目标 ID', () => {
    const errors = validateDeprecationGraph(
      [{ id: 'ing-old', ctx: 'seed[0]', deprecated: true, replacedBy: 'non-existent-id' }],
      validIds,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('dangling "replacedBy" target "non-existent-id"');
  });

  it('拦截未设置 deprecated: true 却填写了 replacedBy 的记录', () => {
    const errors = validateDeprecationGraph(
      [{ id: 'ing-old', ctx: 'seed[0]', deprecated: false, replacedBy: 'ing-new' }],
      validIds,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('requires "deprecated": true');
  });

  it('拦截自指循环（A -> A）', () => {
    const errors = validateDeprecationGraph(
      [{ id: 'ing-old', ctx: 'seed[0]', deprecated: true, replacedBy: 'ing-old' }],
      validIds,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('cannot reference itself');
  });

  it('拦截两节点与多节点循环引用（A -> B -> A 及 A -> B -> C -> A）', () => {
    const twoNodeErrors = validateDeprecationGraph(
      [
        { id: 'ing-old', ctx: 'seed[0]', deprecated: true, replacedBy: 'ing-mid' },
        { id: 'ing-mid', ctx: 'seed[1]', deprecated: true, replacedBy: 'ing-old' },
      ],
      validIds,
    );
    expect(twoNodeErrors).toHaveLength(1);
    expect(twoNodeErrors[0]).toContain('circular "replacedBy" chain detected');

    const threeNodeErrors = validateDeprecationGraph(
      [
        { id: 'ing-old', ctx: 'seed[0]', deprecated: true, replacedBy: 'ing-mid' },
        { id: 'ing-mid', ctx: 'seed[1]', deprecated: true, replacedBy: 'ing-new' },
        { id: 'ing-new', ctx: 'seed[2]', deprecated: true, replacedBy: 'ing-old' },
      ],
      validIds,
    );
    expect(threeNodeErrors).toHaveLength(1);
    expect(threeNodeErrors[0]).toContain('circular "replacedBy" chain detected');
  });

  it('diffDeletedSeedIds 精准识别被硬删除的已发布 ID，新增 ID 不误报', () => {
    const base = new Map<string, string>([
      ['spirit-gin', 'data/seeds/base-ingredients.json'],
      ['brand_cointreau', 'data/seeds/brands/brands-c.json'],
      ['acid-lime-juice', 'data/seeds/base-ingredients.json'],
    ]);
    const current = new Set<string>(['spirit-gin', 'acid-lime-juice', 'brand_new_gin']);

    const deleted = diffDeletedSeedIds(base, current);
    expect(deleted).toEqual([
      { id: 'brand_cointreau', source: 'data/seeds/brands/brands-c.json' },
    ]);

    const noneDeleted = diffDeletedSeedIds(
      base,
      new Set(['spirit-gin', 'brand_cointreau', 'acid-lime-juice', 'brand_extra']),
    );
    expect(noneDeleted).toEqual([]);
  });
});
