/**
 * 模块 D：风味分子图谱 —— 类型定义
 *
 * 三条互补的辅助路径：
 *   1. 分子层：共享香气化合物（Limonene / Eugenol / Guaiacol ...）
 *   2. 原型层：风味原型（青柠 / 姜 / 烟熏 ...）之间的经典配对
 *   3. 图谱层：原料两两之间的桥接与相似度
 *
 * 参考来源（结构化整理后本地存储，运行时不联网）：
 *   - The Flavor Bible (Karen Page & Andrew Dornenburg)
 *   - The Flavor Matrix (James Briscione)
 *   - Foodpairing.com 公开的化合物共享思路
 */

import type { AromaTagDefinition } from './ingredient';

/** 图谱节点 */
export interface FlavorNode {
  ingredientId: string;
  name: string;
  nameEn?: string;
  category: string;
  /** 风味标签 id 列表 */
  tags: string[];
  /** 人类可读的标签（双语） */
  tagLabels?: { zh: string; en: string }[];
  /** 与查询起点共享的标签 */
  sharedTags?: string[];
  /** 加权 Jaccard 相似度 0–1 */
  similarity?: number;
}

/** 风味桥梁建议 */
export interface BridgeSuggestion {
  ingredientId: string;
  name: string;
  nameEn?: string;
  category: string;
  /** 与起点 A 共享的标签（双语） */
  sharedWithA: string[];
  /** 与终点 B 共享的标签 */
  sharedWithB: string[];
  sharedWithALabels?: { zh: string; en: string }[];
  sharedWithBLabels?: { zh: string; en: string }[];
  /** 桥接得分 */
  bridgeScore: number;
  connectivityGain: number;
  alreadyInPair: boolean;
  role: 'bridge' | 'amplifier';
  /** 中文推荐理由 */
  reason: string;
  /** 英文推荐理由 */
  reasonEn: string;
}

/** 相似原料推荐 */
export interface SimilarIngredient {
  ingredientId: string;
  name: string;
  nameEn?: string;
  category: string;
  sharedTags: string[];
  sharedTagLabels?: { zh: string; en: string }[];
  similarity: number;
}

/** 一对原料的风味相容性 */
export interface PairAffinity {
  aId: string;
  bId: string;
  sharedTags: string[];
  sharedTagLabels?: { zh: string; en: string }[];
  affinity: number;
  verdict: 'classic_pairing' | 'good_match' | 'experimental' | 'clash';
  reason: string;
  reasonEn: string;
  /** 若命中经典配对知识库，强度 1–5 */
  knowledgeStrength?: number;
  /** 知识库来源 */
  knowledgeSource?: PairingSource;
}

/** 图谱边 */
export interface FlavorEdge {
  aId: string;
  bId: string;
  sharedTags: string[];
  weight: number;
}

// ———————————————————— 风味原型与配对知识库 ————————————————————

/** 配对知识来源 */
export type PairingSource = 'flavor_bible' | 'flavor_matrix' | 'foodpairing' | 'local';

export const PAIRING_SOURCE_LABELS: Readonly<Record<PairingSource, { zh: string; en: string }>> = {
  flavor_bible: { zh: '风味圣经', en: 'The Flavor Bible' },
  flavor_matrix: { zh: '风味矩阵', en: 'The Flavor Matrix' },
  foodpairing: { zh: 'Foodpairing', en: 'Foodpairing.com' },
  local: { zh: '本项目整理', en: 'LiquidEngine' },
};

/** 风味原型所在大类 */
export type ArchetypeClass =
  | 'fruit'
  | 'citrus'
  | 'spice'
  | 'herb'
  | 'vegetable'
  | 'floral'
  | 'dairy'
  | 'sweet'
  | 'roasted'
  | 'spirit'
  | 'savory';

/**
 * 风味原型 —— 配对知识库的节点。
 *
 * 为什么不直接拿原料两两配对：原料太多（几百种），配对表会爆炸。
 * 原型只有几十个（青柠、姜、罗勒、烟熏……），原料挂在原型上，
 * 配对表就变成可控的 O(n²)，而且换个产地 / 品牌也照样适用。
 */
export interface FlavorArchetype {
  id: string;
  zh: string;
  en: string;
  cls: ArchetypeClass;
}

/** 一条配对关系（无向，存一次即可） */
export interface PairingEntry {
  a: string;
  b: string;
  /** 强度 1–5：5 = 教科书级经典，1 = 冷门但可行 */
  strength: 1 | 2 | 3 | 4 | 5;
  source: PairingSource;
  /** 中文备注：为什么搭 */
  noteZh?: string;
  noteEn?: string;
}

/** 配对查询结果 */
export interface PairingSuggestion {
  archetypeId: string;
  zh: string;
  en: string;
  cls: ArchetypeClass;
  strength: number;
  source: PairingSource;
  noteZh?: string;
  noteEn?: string;
  /** 能否对应到原料库里的具体原料 */
  matchedIngredientIds: string[];
}

/** 标签注册表快照（含内置 + 自定义） */
export interface AromaTagRegistrySnapshot {
  builtin: AromaTagDefinition[];
  custom: AromaTagDefinition[];
}
