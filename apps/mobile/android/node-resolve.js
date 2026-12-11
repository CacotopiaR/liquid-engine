// Shim target for the Expo-generated settings.gradle in this project.
//
// Gradle builds its child-process command as an ARGUMENT LIST, but cmd.exe
// only receives a single command string - so the JS expression after --eval
// (which contains spaces, parens and quotes) arrives here split into pieces
// and with its quotes stripped. Rejoining argv recovers the original text.
//
// Supported forms (all this project uses):
//   --print  "require.resolve('<pkg>')"
//   --print  "require.resolve('<pkg>', { paths: [require.resolve('<pkg2>')] })"
//   --no-warnings --eval "require(require.resolve('expo-modules-autolinking', ...))(argv)" react-native-config --json --platform android
const path = require('path');

const argv = process.argv.slice(2);

/** Resolve relative to the project that contains this script's cwd. */
function resolveFrom(spec, opts) {
  return require.resolve(spec, opts);
}

const printAt = argv.indexOf('--print');
const evalAt = argv.indexOf('--eval');

if (printAt !== -1) {
  const expr = argv.slice(printAt + 1).join(' ');
  // 形如 require.resolve('X', { paths: [require.resolve('Y')] })
  const withPaths = expr.match(/require\.resolve\(\s*['"]([^'"]+)['"]\s*,\s*\{\s*paths:\s*\[\s*require\.resolve\(\s*['"]([^'"]+)['"]\s*\)/);
  if (withPaths) {
    process.stdout.write(resolveFrom(withPaths[1], { paths: [resolveFrom(withPaths[2])] }));
    process.exit(0);
  }
  const plain = expr.match(/require\.resolve\(\s*['"]([^'"]+)['"]\s*\)/);
  if (plain) {
    process.stdout.write(resolveFrom(plain[1]));
    process.exit(0);
  }
  process.stderr.write('node-resolve: unsupported --print expression: ' + expr + '\n');
  process.exit(2);
}

if (evalAt !== -1) {
  // autolinking：把被拆散的表达式重新拼好，直接交给 node 执行。
  //
  // 不手工调用 expo-modules-autolinking 的导出函数 —— 它的 CLI 入口
  // 期望特定 argv 形态，猜错了就是 "unknown command"。让 node 跑原表达式最稳。
  const rest = argv.slice(evalAt + 1);
  const sep = rest.findIndex((a) => a === 'react-native-config');
  const expr = (sep === -1 ? rest : rest.slice(0, sep)).join(' ');
  const cliArgs = sep === -1 ? [] : rest.slice(sep + 1);

  const { spawnSync } = require('child_process');

  // 表达式写的是 process.argv.slice(1)。
  // `node --eval X -- a b` 时 process.argv = [node路径, a, b]，slice(1) → [a, b]。
  // Expo 的 CLI 把 a 当**子命令**（它期望 a 是 react-native-config 之后的第一项），
  // 所以 `--` 之后必须先放 react-native-config 本身，否则 commander 报
  // unknown command。`--` 也必须有：否则 --json / --platform 会被 node
  // 当成自己的选项，直接 bad option 退出。
  const result = spawnSync(
    process.execPath,
    ['--eval', expr, '--', 'react-native-config', ...cliArgs],
    { stdio: 'inherit', cwd: process.cwd() },
  );
  process.exit(result.status ?? 1);
}

process.stderr.write('node-resolve: unrecognised invocation: ' + argv.join(' ') + '\n');
process.exit(2);