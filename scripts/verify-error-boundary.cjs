/**
 * ErrorBoundary 行为验证
 *
 * 为什么值得单独有个脚本：
 *   这个项目没有移动端 jest 环境（apps/mobile 里没配 jest）。
 *   而 ErrorBoundary 是「一个页面崩了不要拖垮整个 App」的唯一安全网 ——
 *   它一旦失效，症状就和之前那个卡死 bug 一模一样：界面冻住、
 *   底部导航点不动、只能杀进程。所以它必须能被随时验证。
 *
 * 跑法（在仓库根目录）：
 *   node scripts/verify-error-boundary.cjs      # 或 pnpm verify:ui
 *
 * 做法：用 scripts/stubs/react-native.cjs 替掉 react-native 的入口，
 *       再用 react-test-renderer 真渲染组件、真触发 onPress。
 *       被测的是组件自己的 state / 生命周期 / 事件，没有被 mock 掉。
 */

const path = require('path');
const Module = require('module');

// ── 把 'react-native' 指到替身上 ──
// 必须在 require 被测组件**之前**打好这个补丁
const stubPath = path.join(__dirname, 'stubs', 'react-native.cjs');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'react-native') return stubPath;
  return origResolve.call(this, request, ...rest);
};

require('tsx/cjs'); // 让 Node 能 require .tsx

const React = require('react');
const TestRenderer = require('react-test-renderer');

const ROOT = path.join(__dirname, '..');
const { ErrorBoundary } = require(path.join(ROOT, 'apps', 'mobile', 'src', 'ui', 'ErrorBoundary.tsx'));

/** 收集树里所有 Text 的文字，便于断言界面内容 */
const textOf = (tree) =>
  JSON.stringify(
    tree.root
      .findAll((n) => typeof n.type === 'string' && n.type === 'Text')
      .map((n) => n.children.join('')),
  );

/** 只数宿主节点：复合节点会把同一个 props 重复计入 */
const hostNodes = (tree, type) =>
  tree.root.findAll((n) => typeof n.type === 'string' && n.type === type);

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  \u2713 ' + name);
  } else {
    fail++;
    console.log('  \u2717 ' + name + (extra ? '   → ' + extra : ''));
  }
}

// React 会把被捕获的异常打到 console.error，这里静音，免得刷屏
const realError = console.error;
console.error = () => {};

console.log('\nErrorBoundary 行为验证\n');

// ── 1. 子组件正常时，原样渲染子组件 ──
{
  const tree = TestRenderer.create(
    React.createElement(ErrorBoundary, null, React.createElement('Text', null, '正常内容')),
  );
  check('无异常时渲染子组件', textOf(tree).includes('正常内容'), textOf(tree));
  tree.unmount();
}

// ── 2. 子组件抛异常时，渲染兜底界面而不是整树崩掉 ──
{
  // 「只崩第一次」的子组件，这样才能验证重试之后真的能恢复。
  // （用闭包变量改组件引用是没用的：props.children 在创建时就固定了。）
  let shouldThrow = true;
  const Flaky = () => {
    if (shouldThrow) {
      shouldThrow = false;
      throw new Error('验证用的崩溃');
    }
    return React.createElement('Text', null, '恢复正常了');
  };

  const tree = TestRenderer.create(
    React.createElement(ErrorBoundary, null, React.createElement(Flaky)),
  );
  const t = textOf(tree);
  check('异常时显示兜底标题', t.includes('这一页出错了'), t);
  check('异常时显示原始错误信息（不吞错）', t.includes('验证用的崩溃'), t);
  check('提示其他页面仍可用', t.includes('其他页面还能正常用'), t);

  const buttons = hostNodes(tree, 'Pressable');
  check('兜底界面有且只有一个重试按钮', buttons.length === 1, 'buttons=' + buttons.length);

  // ── 3. 点重试：子组件恢复正常后，应重新渲染子组件 ──
  if (buttons.length >= 1) {
    TestRenderer.act(() => {
      buttons[0].props.onPress();
    });
    const after = textOf(tree);
    check('点重试后恢复到正常内容', after.includes('恢复正常了'), after);
  } else {
    check('点重试后恢复到正常内容', false, '没有按钮可点');
  }
  tree.unmount();
}

// ── 4. resetKey 变化时自动清错（切 Tab 场景） ──
{
  const boom = () => {
    throw new Error('崩一下');
  };
  const tree = TestRenderer.create(
    React.createElement(ErrorBoundary, { resetKey: 'a' }, React.createElement(boom)),
  );
  check('resetKey 初值时是兜底界面', textOf(tree).includes('这一页出错了'), textOf(tree));

  TestRenderer.act(() => {
    tree.update(
      React.createElement(ErrorBoundary, { resetKey: 'b' }, React.createElement('Text', null, '切页之后')),
    );
  });
  check('resetKey 变化后自动清错', textOf(tree).includes('切页之后'), textOf(tree));
  tree.unmount();
}

console.error = realError;

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败\n');
process.exit(fail === 0 ? 0 : 1);