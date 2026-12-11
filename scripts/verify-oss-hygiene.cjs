/**
 * Open-source hygiene gate:
 * Scans repository source/docs/config files to catch accidental leaks of
 * personal absolute paths, hardcoded keystore passwords, or real API tokens.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.gradle',
  'build',
  'dist',
  'coverage',
  '.expo',
  'private',
]);

const TEXT_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.cjs',
  '.mjs',
  '.json',
  '.md',
  '.txt',
  '.ps1',
  '.py',
  '.kt',
  '.java',
  '.gradle',
  '.properties',
  '.xml',
  '.yml',
  '.yaml',
  '.css',
  '.cmd',
  '.sh',
]);

const SKIP_FILES = new Set([
  'pnpm-lock.yaml',
  'keystore.properties',
  'verify-oss-hygiene.cjs',
]);

const RULES = [
  { name: 'Windows user profile path', re: /[A-Za-z]:\\Users\\[^\\\s]+\\/i },
  { name: 'macOS/Linux personal home path', re: /\/(?:Users|home)\/[a-zA-Z0-9._-]+\// },
  { name: 'Hardcoded personal workspace path', re: /D:\\鸡尾酒风味/i },
  { name: 'Hardcoded personal Android SDK path', re: /E:\\(?:AndroidSdk|gradle-home|le-build|le-test)/i },
  { name: 'Hardcoded legacy keystore password', re: /liquidengine2026/i },
  { name: 'OpenAI/DeepSeek-like API key', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z\-_]{30,}\b/ },
  { name: 'GitHub Personal Access Token', re: /\bghp_[A-Za-z0-9]{20,}\b/ },
];

const violations = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full);
      continue;
    }
    if (!entry.isFile()) continue;
    if (SKIP_FILES.has(entry.name)) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!TEXT_EXTS.has(ext) && entry.name !== '.gitignore' && entry.name !== '.env.example') {
      continue;
    }

    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');

    for (let i = 0; i < lines.length; i++) {
      for (const rule of RULES) {
        if (rule.re.test(lines[i])) {
          violations.push(`${rel}:${i + 1} [${rule.name}]`);
        }
      }
    }
  }
}

walk(ROOT);

if (violations.length > 0) {
  console.error(`❌ Open-source hygiene gate FAILED (${violations.length} finding(s)):`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log('✅ Open-source hygiene gate PASSED (0 sensitive paths, passwords, or tokens found).');
