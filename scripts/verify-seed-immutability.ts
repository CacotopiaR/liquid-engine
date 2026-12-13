/**
 * 公开种子 ID 不可变防删门禁脚本（`pnpm verify:seed-immutability`）。
 *
 * 目的：
 *   对比 Git 基准分支（默认依次尝试 `origin/main`、`main`、`governance-baseline`，
 *   或由 `--base <ref>` / 环境变量 `SEED_IMMUTABILITY_BASE` 显式指定），
 *   检查 `data/seeds/` 中所有已发布实体（基础原料、辅料、商业品牌 slug、分类、配方、SOP）的 ID
 *   是否被硬删除或改名。
 *
 * 契约：
 *   已发布的公开种子 ID 永不硬删除，淘汰/重命名时必须保留原 ID 并标记 `"deprecated": true`
 *   及可选 `"replacedBy": "<target-id>"`（见 `docs/DATA_SCHEMA.md`）。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BRAND_ID_PREFIX } from '../packages/core/src/data/brands';
import { diffDeletedSeedIds } from '../packages/core/src/data/seedContract';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

function runGit(args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return null;
  }
}

function resolveBaseRef(): string | null {
  const args = process.argv.slice(2);
  const baseFlagIdx = args.indexOf('--base');
  if (baseFlagIdx >= 0 && args[baseFlagIdx + 1]) {
    const explicit = args[baseFlagIdx + 1];
    return runGit(['rev-parse', '--verify', `${explicit}^{commit}`]) ? explicit : null;
  }
  const envRef = process.env.SEED_IMMUTABILITY_BASE?.trim();
  if (envRef) {
    return runGit(['rev-parse', '--verify', `${envRef}^{commit}`]) ? envRef : null;
  }
  const githubBase = process.env.GITHUB_BASE_REF?.trim();
  const candidates = [
    ...(githubBase ? [`origin/${githubBase}`, githubBase] : []),
    'origin/main',
    'main',
    'governance-baseline',
  ];
  for (const ref of candidates) {
    if (runGit(['rev-parse', '--verify', `${ref}^{commit}`])) {
      return ref;
    }
  }
  return null;
}

interface SeedIdSnapshot {
  ingredients: Map<string, string>;
  categories: Map<string, string>;
  recipes: Map<string, string>;
}

function extractIdsFromJson(
  relPath: string,
  rawJson: string,
  target: SeedIdSnapshot,
): void {
  const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '')) as unknown;
  if (!Array.isArray(parsed)) return;

  if (relPath === 'data/seeds/base-ingredients.json' || relPath === 'data/seeds/auxiliaries.json') {
    for (const row of parsed) {
      if (row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string') {
        target.ingredients.set((row as { id: string }).id, relPath);
      }
    }
  } else if (relPath.startsWith('data/seeds/brands/brands-') && relPath.endsWith('.json')) {
    for (const row of parsed) {
      if (row && typeof row === 'object' && typeof (row as { slug?: unknown }).slug === 'string') {
        target.ingredients.set(`${BRAND_ID_PREFIX}${(row as { slug: string }).slug}`, relPath);
      }
    }
  } else if (relPath === 'data/seeds/categories.json') {
    for (const row of parsed) {
      if (row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string') {
        target.categories.set((row as { id: string }).id, relPath);
      }
    }
  } else if (relPath === 'data/seeds/recipes.json' || relPath === 'data/seeds/sops.json') {
    for (const row of parsed) {
      if (row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string') {
        target.recipes.set((row as { id: string }).id, relPath);
      }
    }
  }
}

function readSnapshotFromWorktree(): SeedIdSnapshot {
  const snap: SeedIdSnapshot = {
    ingredients: new Map(),
    categories: new Map(),
    recipes: new Map(),
  };
  const fixedFiles = [
    'data/seeds/base-ingredients.json',
    'data/seeds/auxiliaries.json',
    'data/seeds/categories.json',
    'data/seeds/recipes.json',
    'data/seeds/sops.json',
  ];
  for (const rel of fixedFiles) {
    const full = join(ROOT, rel);
    if (existsSync(full)) {
      extractIdsFromJson(rel, readFileSync(full, 'utf8'), snap);
    }
  }
  const brandsDir = join(ROOT, 'data', 'seeds', 'brands');
  if (existsSync(brandsDir)) {
    const files = readdirSync(brandsDir)
      .filter((f) => f.startsWith('brands-') && f.endsWith('.json'))
      .sort();
    for (const file of files) {
      const rel = `data/seeds/brands/${file}`;
      extractIdsFromJson(rel, readFileSync(join(brandsDir, file), 'utf8'), snap);
    }
  }
  return snap;
}

function readSnapshotFromGitRef(ref: string): SeedIdSnapshot {
  const snap: SeedIdSnapshot = {
    ingredients: new Map(),
    categories: new Map(),
    recipes: new Map(),
  };
  const listOut = runGit(['ls-tree', '-r', '--name-only', ref, 'data/seeds']);
  if (!listOut) return snap;

  for (const rel of listOut.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.endsWith('.json'))) {
    const content = runGit(['show', `${ref}:${rel}`]);
    if (content) {
      extractIdsFromJson(rel, content, snap);
    }
  }
  return snap;
}

function main(): void {
  const strict = process.argv.includes('--strict');
  const baseRef = resolveBaseRef();
  if (!baseRef) {
    const msg = 'No Git base ref found (tried origin/main, main, governance-baseline).';
    if (strict) {
      console.error(`❌ Seed immutability check FAILED: ${msg}`);
      process.exit(1);
    }
    console.log(`⚠️ Seed immutability check skipped: ${msg}`);
    return;
  }

  const baseSnap = readSnapshotFromGitRef(baseRef);
  const currSnap = readSnapshotFromWorktree();

  const deletedIngredients = diffDeletedSeedIds(
    baseSnap.ingredients,
    new Set(currSnap.ingredients.keys()),
  );
  const deletedCategories = diffDeletedSeedIds(
    baseSnap.categories,
    new Set(currSnap.categories.keys()),
  );
  const deletedRecipes = diffDeletedSeedIds(
    baseSnap.recipes,
    new Set(currSnap.recipes.keys()),
  );

  const totalDeleted =
    deletedIngredients.length + deletedCategories.length + deletedRecipes.length;

  if (totalDeleted > 0) {
    console.error(
      `❌ Seed immutability check FAILED vs "${baseRef}": ${totalDeleted} published ID(s) hard-deleted!`,
    );
    for (const item of deletedIngredients) {
      console.error(`  - [ingredient] "${item.id}" (previously in ${item.source})`);
    }
    for (const item of deletedCategories) {
      console.error(`  - [category]   "${item.id}" (previously in ${item.source})`);
    }
    for (const item of deletedRecipes) {
      console.error(`  - [recipe/sop] "${item.id}" (previously in ${item.source})`);
    }
    console.error(
      '\nPublished seed IDs must NEVER be hard-deleted or renamed. Restore the ID and set "deprecated": true (with optional "replacedBy") instead. See docs/DATA_SCHEMA.md.',
    );
    process.exit(1);
  }

  console.log(
    `✅ Seed immutability check PASSED vs "${baseRef}" (ingredients: ${baseSnap.ingredients.size} -> ${currSnap.ingredients.size}, categories: ${baseSnap.categories.size} -> ${currSnap.categories.size}, recipes/SOPs: ${baseSnap.recipes.size} -> ${currSnap.recipes.size}).`,
  );
}

main();
