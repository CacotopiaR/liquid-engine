/**
 * 渲染级回归测试 —— 直接盯住「卡死」这个真实故障
 *
 * selectors.test.ts 验的是「同一状态两次调用必须 === 」这条不变量（快、纯逻辑）。
 * 这个文件再往前一步：真的用 React 渲染一个订阅 selector 的组件，数渲染次数。
 *
 * 为什么非要有这一层：
 *   不变量被破坏时，React 的表现是**失控重渲染** —— JS 线程被打满，
 *   界面上就是「整屏卡死、底部导航和按钮全都没反应」，只能杀进程重开。
 *   而且警告 "The result of getSnapshot should be cached" 只在 React 开发版打印，
 *   正式包（我们发的 APK）**一声不响**，用户只会看到卡死，看不到任何原因。
 *
 * 实测数据（A/B 对照）：
 *   旧实现（每次 new Map）→ 渲染 60+ 次且不收敛
 *   修复后（按引用缓存）  → 渲染 1 次
 *
 * 这个文件里没有 react-native 依赖：store 和 selector 都是纯 TS，
 * 所以只用 react + react-test-renderer 就能跑，不需要 RN 的 jest preset。
 */

import React from 'react';
// 用 require 而不是 import：避免为这一个测试再引 @types/react-test-renderer
// eslint-disable-next-line @typescript-eslint/no-var-requires
const TestRenderer = require('react-test-renderer') as {
  create: (el: React.ReactElement) => { unmount: () => void };
  act: (fn: () => void) => void;
};

import {
  selectGroupedIngredients,
  selectIngredientSearchIndex,
  selectShelfIdSet,
  selectShelfIngredients,
  selectTagRegistry,
  useLiquidStore,
} from '../src/store/liquidStore';

/** 超过这个次数就判定为失控，主动抛错打断，绝不让测试进程挂死 */
const RUNAWAY = 60;

/**
 * 渲染一个只订阅该 selector 的组件，返回渲染次数。
 *
 * 关键点：selector 必须是**稳定引用**，否则 React 的 useSyncExternalStore
 * 每次比对都认为快照变了，于是无限重渲染。
 */
function countRenders(selector: (s: never) => unknown): { renders: number; runaway: boolean } {
  let renders = 0;
  const Probe = (): null => {
    useLiquidStore(selector as never);
    renders++;
    if (renders > RUNAWAY) throw new Error('RENDER_LOOP');
    return null;
  };

  let runaway = false;
  try {
    TestRenderer.act(() => {
      TestRenderer.create(React.createElement(Probe));
    });
  } catch {
    runaway = true;
  }
  return { renders, runaway };
}

// React 会把这些当错误打到 console，测试里静音掉，免得刷屏
const realError = console.error;
beforeAll(() => {
  console.error = () => {};
});
afterAll(() => {
  console.error = realError;
});

describe('订阅 store 的组件不得失控重渲染', () => {
  beforeEach(() => {
    useLiquidStore.setState({ ingredients: [], aromaTags: [], shelfIds: [] });
  });

  it('selectTagRegistry：只渲染 1 次', () => {
    const r = countRenders(selectTagRegistry);
    expect(r.runaway).toBe(false);
    expect(r.renders).toBe(1);
  });

  it('selectShelfIdSet：只渲染 1 次', () => {
    const r = countRenders(selectShelfIdSet);
    expect(r.runaway).toBe(false);
    expect(r.renders).toBe(1);
  });

  it('selectShelfIngredients：只渲染 1 次', () => {
    const r = countRenders(selectShelfIngredients);
    expect(r.runaway).toBe(false);
    expect(r.renders).toBe(1);
  });

  it('对照组：故意写坏的 selector 会失控 —— 证明这个测试真的抓得住', () => {
    // 这行就是修复前 selectTagRegistry 的形状：每次调用返回新对象。
    // 如果哪天有人把它改回去，上面几个用例会连同这个一起报红。
    const broken = (s: { aromaTags: readonly unknown[] }) => [...s.aromaTags];

    const r = countRenders(broken as never);

    expect(r.runaway).toBe(true);
    expect(r.renders).toBeGreaterThan(RUNAWAY);
  });

  it('真实 store 数据下也不失控（种子数据 + 非空酒架）', async () => {
    const { KeyValueDatabase, MemoryStore } = await import('../src/persistence/database');
    await useLiquidStore.getState().bootstrap(new KeyValueDatabase(new MemoryStore()));

    const s = useLiquidStore.getState();
    expect(s.ingredients.length).toBeGreaterThan(30);
    expect(s.aromaTags.length).toBeGreaterThanOrEqual(0);

    for (const sel of [
      selectTagRegistry,
      selectShelfIdSet,
      selectShelfIngredients,
      selectGroupedIngredients,
      selectIngredientSearchIndex,
    ]) {
      const r = countRenders(sel);
      expect({ sel: sel.name, runaway: r.runaway, renders: r.renders }).toEqual({
        sel: sel.name,
        runaway: false,
        renders: 1,
      });
    }
  });
});