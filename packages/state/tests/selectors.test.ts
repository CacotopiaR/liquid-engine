/**
 * Selector 引用稳定性 —— 防「无限重渲染」回归
 *
 * 背景（踩过的坑）：
 *   zustand v5 把 selector 原样当作 React 的 getSnapshot：
 *     useSyncExternalStore(subscribe, () => selector(api.getState()), ...)
 *   React 一次渲染至少调 getSnapshot 两次，用 Object.is 比对返回值。
 *   只要 selector 每次返回新建的 Map / Set / 数组，两次比对就永不相等
 *   → React 认为快照变了 → 强制重渲染 → 再比对 → 再不等 …… 无限循环。
 *   JS 线程被打满，界面上表现为整屏卡死、底部导航和所有按钮全部失灵。
 *
 *   注意这个循环**不需要状态变化**：selector 自己每次新建对象就够了。
 *
 * 这个文件用「同一状态连续调用两次必须 === 相等」来锁住这条不变量。
 * 它同时也是回归测试 —— 旧实现（无条件 mergeTagRegistry / new Set / filter）
 * 会在这里全部失败。
 */

import { toCanonicalCategory } from '@liquid/core';
import { KeyValueDatabase, MemoryStore } from '../src/persistence/database';
import {
  selectGroupedIngredients,
  selectIngredientIndex,
  selectIngredientSearchIndex,
  selectShelfIdSet,
  selectShelfIngredients,
  selectTagRegistry,
  useLiquidStore,
  type LiquidState,
} from '../src/store/liquidStore';

/** 直接拿真实 store 的 state，避免手搓一份和实现脱节的假 state */
async function realState(): Promise<LiquidState> {
  useLiquidStore.setState({
    ingredients: [],
    recipes: [],
    history: [],
    aromaTags: [],
    shelfIds: [],
    ready: false,
    draft: null,
    selectedRecipeId: null,
  });
  await useLiquidStore.getState().bootstrap(new KeyValueDatabase(new MemoryStore()));
  return useLiquidStore.getState();
}

/**
 * 模拟 React 的循环检测：连续调用 getSnapshot 若干次，
 * 只要返回的引用始终不变，就不会触发生成新快照的重渲染。
 * 返回独有的引用个数 —— 必须是 1。
 */
function distinctRefs<T>(fn: () => T, times = 5): number {
  const seen = new Set<unknown>();
  for (let i = 0; i < times; i++) seen.add(fn());
  return seen.size;
}

describe('selector 引用稳定性（防无限重渲染）', () => {
  it('selectTagRegistry 对同一状态返回同一实例', async () => {
    const s = await realState();
    const a = selectTagRegistry(s);
    const b = selectTagRegistry(s);
    // 这一行是核心断言：=== 而非 toEqual
    expect(a).toBe(b);
    expect(distinctRefs(() => selectTagRegistry(s))).toBe(1);
  });

  it('selectIngredientIndex 对同一状态返回同一实例', async () => {
    const s = await realState();
    expect(selectIngredientIndex(s)).toBe(selectIngredientIndex(s));
    expect(distinctRefs(() => selectIngredientIndex(s))).toBe(1);
  });

  it('selectShelfIdSet 对同一状态返回同一实例', async () => {
    const s = await realState();
    expect(selectShelfIdSet(s)).toBe(selectShelfIdSet(s));
    expect(distinctRefs(() => selectShelfIdSet(s))).toBe(1);
  });

  it('selectShelfIngredients 对同一状态返回同一实例', async () => {
    const s = await realState();
    expect(selectShelfIngredients(s)).toBe(selectShelfIngredients(s));
    expect(distinctRefs(() => selectShelfIngredients(s))).toBe(1);
  });

  it('selectGroupedIngredients 对同一状态返回同一实例，原料变更后自动失效重建', async () => {
    const s = await realState();
    const first = selectGroupedIngredients(s);
    expect(selectGroupedIngredients(s)).toBe(first);
    expect(distinctRefs(() => selectGroupedIngredients(s))).toBe(1);

    // 无关字段变化不影响缓存引用
    useLiquidStore.setState({ lastError: 'unrelated' });
    expect(selectGroupedIngredients(useLiquidStore.getState())).toBe(first);

    // 原料变化后返回新分组实例
    const extra = { ...s.ingredients[0]!, id: 'test_extra_grouped', name: '测试新增原料' };
    useLiquidStore.setState({ ingredients: [...s.ingredients, extra] });
    const second = selectGroupedIngredients(useLiquidStore.getState());
    expect(second).not.toBe(first);
    expect(second.get(toCanonicalCategory(extra.category))!.some((i) => i.id === extra.id)).toBe(true);
  });

  it('selectIngredientSearchIndex 对同一状态返回同一实例，原料或标签变更后重建', async () => {
    const s = await realState();
    const first = selectIngredientSearchIndex(s);
    expect(selectIngredientSearchIndex(s)).toBe(first);
    expect(distinctRefs(() => selectIngredientSearchIndex(s))).toBe(1);

    useLiquidStore.setState({
      aromaTags: [{ id: 'custom_search_tag', zh: '桂花蜜', en: 'Osmanthus', family: 'floral' }],
    });
    const second = selectIngredientSearchIndex(useLiquidStore.getState());
    expect(second).not.toBe(first);
    expect(selectIngredientSearchIndex(useLiquidStore.getState())).toBe(second);
  });

  it('无关字段变化时，selector 仍返回同一实例（不会误触发重渲染）', async () => {
    const s = await realState();
    const before = selectTagRegistry(s);

    // 只改 lastError —— aromaTags 的引用没动
    useLiquidStore.setState({ lastError: '随便一个错误' });
    const after = selectTagRegistry(useLiquidStore.getState());

    expect(after).toBe(before);
  });

  it('缓存不会让数据过期：标签变了就返回新的注册表', async () => {
    const s = await realState();
    const before = selectTagRegistry(s);
    expect(before.has('自定义标签_x')).toBe(false);

    // 换掉 aromaTags 数组（store 里一律是替换式写入，不原地 push）
    useLiquidStore.setState({
      aromaTags: [
        { id: '自定义标签_x', zh: '自定义标签', en: 'custom_x', family: 'sweet' },
      ],
    });
    const after = selectTagRegistry(useLiquidStore.getState());

    expect(after).not.toBe(before);
    expect(after.has('自定义标签_x')).toBe(true);
  });

  it('缓存不会让数据过期：酒架变了就返回新的集合', async () => {
    const s = await realState();
    const before = selectShelfIdSet(s);

    useLiquidStore.setState({ shelfIds: [...s.shelfIds, 'brand_cointreau'] });
    const after = selectShelfIdSet(useLiquidStore.getState());

    expect(after).not.toBe(before);
    expect(after.has('brand_cointreau')).toBe(true);
  });

  it('selectShelfIngredients 反映两个来源的变化，且不返回过期结果', async () => {
    const s = await realState();
    const first = selectShelfIngredients(s);
    const ids = new Set(first.map((i) => i.id));
    expect(first.length).toBe(ids.size);

    // 改酒架 → 必须变
    const dropped = s.shelfIds.slice(1);
    useLiquidStore.setState({ shelfIds: dropped });
    const second = selectShelfIngredients(useLiquidStore.getState());
    expect(second).not.toBe(first);
    expect(second.length).toBe(Math.min(dropped.length, second.length));
    expect(second.every((i) => dropped.includes(i.id))).toBe(true);

    // 同一状态再取一次 → 必须还是同一个实例
    const third = selectShelfIngredients(useLiquidStore.getState());
    expect(third).toBe(second);
  });

  it('空酒架 / 空标签时也不炸，且引用稳定', async () => {
    useLiquidStore.setState({ aromaTags: [], shelfIds: [] });
    const s = useLiquidStore.getState();

    expect(selectTagRegistry(s)).toBe(selectTagRegistry(s));
    expect(selectShelfIdSet(s).size).toBe(0);
    expect(selectShelfIdSet(s)).toBe(selectShelfIdSet(s));
    expect(selectShelfIngredients(s)).toEqual([]);
    expect(selectShelfIngredients(s)).toBe(selectShelfIngredients(s));
  });
});