/**
 * 静态纯度门禁（.agent/workflows/verify-engine.md 关卡 1）：
 * 扫描 packages/core/src/ 下所有 .ts 文件，确认计算引擎保持纯 TypeScript，
 * 未引入任何 react / react-native / expo / DOM / Android 原生依赖。
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CORE_SRC = path.resolve(__dirname, '..', 'packages', 'core', 'src');

const FORBIDDEN_PATTERNS = [
  { name: 'react import', re: /\bfrom\s+['"]react(?:\/|['"])/ },
  { name: 'react-native import', re: /\bfrom\s+['"]react-native(?:\/|['"])/ },
  { name: 'expo import', re: /\bfrom\s+['"]expo-[^'"]+['"]/ },
  { name: 'nativewind import', re: /\bfrom\s+['"]nativewind(?:\/|['"])/ },
  { name: 'window global', re: /\bwindow\./ },
  { name: 'document global', re: /\bdocument\./ },
  { name: 'NativeModules bridge', re: /\bNativeModules\b/ },
];

function walkTs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTs(full));
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = walkTs(CORE_SRC);
const violations = [];

for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8');
  // 去掉块注释和行注释，避免文档说明误报
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(stripped)) {
      violations.push({
        file: path.relative(path.resolve(__dirname, '..'), file),
        rule: rule.name,
      });
    }
  }
}

if (violations.length > 0) {
  console.error('❌ Engine purity gate FAILED:');
  for (const v of violations) {
    console.error(`  - ${v.file}: ${v.rule}`);
  }
  process.exit(1);
}

console.log(`✅ Engine purity gate PASSED (${files.length}/${files.length} pure TS files in packages/core/src).`);
