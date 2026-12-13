/**
 * 传输包跨版本迁移与外键解析降级契约（纯类型，零运行时依赖）。
 */

import type { Ingredient } from './ingredient';

/** 迁移执行状态 */
export type TransferMigrationStatus = 'current' | 'migrated';

/** 单步纯函数迁移器输出 */
export interface TransferMigrationStepResult {
  raw: Record<string, unknown>;
  warnings: string[];
}

/** 顺序版本迁移器契约（例如 v1 -> v2、v2 -> v3） */
export interface TransferMigrator {
  readonly fromVersion: number;
  readonly toVersion: number;
  migrate(raw: Record<string, unknown>): TransferMigrationStepResult;
}

/** 外键解析期间产生的非致命预警 */
export interface IngredientResolutionWarning {
  kind: 'deprecated_redirect' | 'missing_placeholder' | 'cycle_detected';
  requestedId: string;
  resolvedId: string;
  message: string;
}

/** 原料 ID 解析结果（含废弃重定向与未知占位降级信息） */
export interface ResolvedIngredientOutcome {
  ingredient: Ingredient;
  requestedId: string;
  resolvedId: string;
  wasRedirected: boolean;
  isMissingPlaceholder: boolean;
  warning?: IngredientResolutionWarning;
}
