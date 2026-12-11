// Compare frozen, tested business sources with the workspace or an ASCII build mirror.
// Usage: node scripts/verify-build-input.cjs [mirror-root] [baseline-path]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const workspace = path.resolve(__dirname, '..');
const target = process.argv[2] ? path.resolve(process.argv[2]) : workspace;
const baselineArg = process.argv[3] || 'docs/build-input-baseline-0.2.8.json';
const baselinePath = path.isAbsolute(baselineArg) ? baselineArg : path.join(workspace, baselineArg);
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8').replace(/^\uFEFF/, ''));
let failed = 0;
for (const row of baseline) {
  const file = path.join(target, row.path);
  try {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (hash.toLowerCase() !== row.sha256.toLowerCase()) throw new Error('hash differs from tested source');
  } catch (error) {
    failed++;
    console.error('FAIL', row.path, error.message);
  }
}
console.log(`Build source identity: ${baseline.length - failed}/${baseline.length} at ${target} (baseline: ${path.relative(workspace, baselinePath) || baselinePath})`);
console.log('Scope: frozen business source identity, not dependency/config integrity or runtime correctness.');
process.exitCode = failed ? 1 : 0;
