/**
 * 纯 TypeScript SemVer 2.0.0 解析与比较器（无 React / RN / DOM / 原生依赖）。
 *
 * 用于 GitHub Releases Tag（如 `v0.5.0`、`0.4.2-beta.1`）与本地版本号的严格比对，
 * 遵循 Semantic Versioning 2.0.0 优先级规则（第 11 节）：
 *   1. 依次比较 major / minor / patch 数值；
 *   2. 同主次修订号时，正式版 > 预发布版（`1.0.0 > 1.0.0-rc.1`）；
 *   3. 预发布标识符逐段比对：纯数字按数值比，数字 < 字母，字符串按 ASCII 字典序，长列表 > 短列表；
 *   4. 构建元数据（`+build.123`）不参与优先级比较。
 */

import type { ParsedSemVer } from '@liquid/types';

const SEMVER_PATTERN =
  /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const NUMERIC_IDENT = /^(?:0|[1-9]\d*)$/;

/**
 * 解析语义化版本字符串；格式非法时返回 `null`。
 * 允许可选前导 `v` / `V` 与首尾空白。
 */
export function parseSemVer(raw: string): ParsedSemVer | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = SEMVER_PATTERN.exec(trimmed);
  if (!match) return null;

  const major = Number.parseInt(match[1]!, 10);
  const minor = Number.parseInt(match[2]!, 10);
  const patch = Number.parseInt(match[3]!, 10);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }

  const prerelease: (number | string)[] = match[4]
    ? match[4].split('.').map((part) => (NUMERIC_IDENT.test(part) ? Number.parseInt(part, 10) : part))
    : [];
  const build: string[] = match[5] ? match[5].split('.') : [];

  return {
    major,
    minor,
    patch,
    prerelease,
    build,
    raw: trimmed,
  };
}

/**
 * 规范化语义化版本（去除前导 `v` 与空白）；非法输入返回 `null`。
 */
export function normalizeSemVer(raw: string): string | null {
  const parsed = parseSemVer(raw);
  if (!parsed) return null;
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const pre = parsed.prerelease.length > 0 ? `-${parsed.prerelease.join('.')}` : '';
  return `${core}${pre}`;
}

/**
 * 比较两个已解析的语义化版本：
 *   - 返回 `-1`：`a < b`
 *   - 返回 `0`：`a == b`（忽略构建元数据）
 *   - 返回 `1`：`a > b`
 */
export function compareParsedSemVer(a: ParsedSemVer, b: ParsedSemVer): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;

  const aHasPre = a.prerelease.length > 0;
  const bHasPre = b.prerelease.length > 0;
  if (!aHasPre && !bHasPre) return 0;
  if (!aHasPre && bHasPre) return 1;
  if (aHasPre && !bHasPre) return -1;

  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aIsNum = typeof ai === 'number';
    const bIsNum = typeof bi === 'number';
    if (aIsNum && bIsNum) {
      return ai < bi ? -1 : 1;
    }
    if (aIsNum && !bIsNum) return -1;
    if (!aIsNum && bIsNum) return 1;
    return String(ai) < String(bi) ? -1 : 1;
  }

  return 0;
}

/**
 * 比较两个语义化版本字符串；任一版本非法时返回 `null`。
 */
export function compareSemVer(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (!pa || !pb) return null;
  return compareParsedSemVer(pa, pb);
}

/**
 * 判断 `candidate` 是否严格高于 `current`（存在可用更新）。
 */
export function isNewerSemVer(current: string, candidate: string): boolean {
  const cmp = compareSemVer(current, candidate);
  return cmp === -1;
}
