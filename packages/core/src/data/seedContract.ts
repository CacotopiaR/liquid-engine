/**
 * 公开种子数据 ID 不可变契约与废弃替代图校验（纯 TypeScript，零 Node/DOM/原生依赖）。
 *
 * 被以下两处共享：
 *   1. `scripts/validate-data.ts`：校验所有公开原料、品牌与芳香标签的 `deprecated` / `replacedBy` 引用完整性与无环性；
 *   2. `scripts/verify-seed-immutability.ts`：对比 Git 基准分支检测已发布种子 ID 是否被硬删除。
 */

export interface DeprecationRecord {
  /** 实体全局 ID（如 `spirit-london-dry-gin`、`brand_cointreau`、`limonene`） */
  id: string;
  /** 报错上下文（如 `data/seeds/base-ingredients.json[0]`） */
  ctx: string;
  deprecated?: boolean;
  replacedBy?: string;
}

export interface DeletedSeedId {
  id: string;
  /** 原先所在的种子文件或来源标识 */
  source: string;
}

/**
 * 校验一组实体的 `deprecated` / `replacedBy` 替代图：
 *   1. 声明 `replacedBy` 时，当前实体必须显式设置 `deprecated: true`；
 *   2. `replacedBy` 目标 ID 必须存在于 `validTargetIds` 中（禁止悬空引用）；
 *   3. 禁止自指（`id === replacedBy`）与任意长度的循环引用（如 `A -> B -> A` 或 `A -> B -> C -> A`）。
 */
export function validateDeprecationGraph(
  records: readonly DeprecationRecord[],
  validTargetIds: ReadonlySet<string>,
): string[] {
  const errors: string[] = [];
  const edgeMap = new Map<string, { ctx: string; target: string }>();

  for (const rec of records) {
    if (rec.replacedBy === undefined) continue;
    const target = rec.replacedBy.trim();
    if (target.length === 0) {
      errors.push(`${rec.ctx}: "replacedBy" must be a non-empty string when provided`);
      continue;
    }
    if (rec.deprecated !== true) {
      errors.push(
        `${rec.ctx}: "replacedBy" ("${target}") requires "deprecated": true on entity "${rec.id}"`,
      );
    }
    if (target === rec.id) {
      errors.push(`${rec.ctx}: "replacedBy" cannot reference itself ("${rec.id}")`);
      continue;
    }
    if (!validTargetIds.has(target)) {
      errors.push(
        `${rec.ctx}: dangling "replacedBy" target "${target}" (does not exist in entity set)`,
      );
      continue;
    }
    edgeMap.set(rec.id, { ctx: rec.ctx, target });
  }

  // 检测所有有向环（0 = 未访问，1 = 当前路径中，2 = 已确认无环）
  const state = new Map<string, 0 | 1 | 2>();
  const reportedCycleStarts = new Set<string>();

  for (const [startId] of edgeMap) {
    if ((state.get(startId) ?? 0) === 2) continue;
    const path: string[] = [];
    const pathIndex = new Map<string, number>();
    let curr: string | undefined = startId;

    while (curr !== undefined) {
      const currState = state.get(curr) ?? 0;
      if (currState === 2) break;
      if (currState === 1) {
        const cycleIdx = pathIndex.get(curr) ?? 0;
        const cycleNodes = [...path.slice(cycleIdx), curr];
        const canonicalKey = [...cycleNodes.slice(0, -1)].sort().join('|');
        if (!reportedCycleStarts.has(canonicalKey)) {
          reportedCycleStarts.add(canonicalKey);
          const ctx = edgeMap.get(curr)?.ctx ?? curr;
          errors.push(
            `${ctx}: circular "replacedBy" chain detected (${cycleNodes.join(' -> ')})`,
          );
        }
        break;
      }

      state.set(curr, 1);
      pathIndex.set(curr, path.length);
      path.push(curr);

      const nextEdge = edgeMap.get(curr);
      curr = nextEdge?.target;
    }

    for (const node of path) {
      state.set(node, 2);
    }
  }

  return errors;
}

/**
 * 对比基准集合与当前集合，找出所有被硬删除的已发布种子 ID（按 ID 字典序返回）。
 */
export function diffDeletedSeedIds(
  baseIds: ReadonlyMap<string, string>,
  currentIds: ReadonlySet<string>,
): DeletedSeedId[] {
  const deleted: DeletedSeedId[] = [];
  for (const [id, source] of baseIds) {
    if (!currentIds.has(id)) {
      deleted.push({ id, source });
    }
  }
  deleted.sort((a, b) => a.id.localeCompare(b.id));
  return deleted;
}
