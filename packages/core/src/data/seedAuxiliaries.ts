/**
 * 常用基础辅料与添加剂种子数据（零算法成本静态扩充）。
 *
 * 唯一真源：`data/seeds/auxiliaries.json`（标准 2 空格格式化 JSON，便于社区 PR 与 Git Diff）。
 * 运行期通过 TypeScript `resolveJsonModule` 静态内联，无文件 I/O、无 DOM/原生依赖。
 */

import type { Ingredient } from '@liquid/types';
import rawAuxiliaries from '../../../../data/seeds/auxiliaries.json';

export const SEED_AUXILIARY_INGREDIENTS: readonly Ingredient[] =
  rawAuxiliaries as readonly Ingredient[];
