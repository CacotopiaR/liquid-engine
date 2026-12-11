---
description: 将新调酒功能需求拆解为契约定义 + 算法/UI 双线并行派单任务书
---

# 工作流：新功能架构拆解与并行派单 (`/feature-split`)

当收到一个新的产品功能需求时，严格按以下步骤执行结构化拆解，输出可直接复制给对应 Agent 的派单指令：

## 第一步：架构与数据契约评估（串行前置）

1. 检查该功能是否需要新增或修改 `packages/types/src/` 中的数据类型（`Ingredient`、`Recipe`、`FlavorPair`、`SopStep`、`BatchTarget`）。
2. 若涉及数据结构变更，**首先只修改 Schema 定义文件**，并确保 `tsc --noEmit` 类型检查零报错及 `transfer.ts` 向后兼容。
3. 禁止在此阶段编写 UI 页面或复杂理化计算实现。

## 第二步：生成双线并行任务书（严格隔离文件边界）

将实现工作拆分为互不冲突的两个独立子任务，明确列出允许修改与禁止触碰的目录：

- **任务包 A（指派给 `Mixology Engine Dev`）**：
  - **可写范围**：仅限 `packages/core/src/**`、`packages/state/src/**` 与 `data/seeds/**`。
  - **交付目标**：实现纯 TypeScript 计算/风味匹配算法，补全边界输入保护（如除以零、负体积、超 100% 酒精度拦截）。
- **任务包 B（指派给 `Android UX Dev`）**：
  - **可写范围**：仅限 `apps/mobile/src/**` 与 `apps/mobile/android/**`。
  - **交付目标**：基于锁定后的 TypeScript 接口实现 OLED 暗光界面、48dp+ 盲操热区交互、震动反馈及原生屏幕常亮适配。

## 第三步：验收清单生成

同步输出一条提供给 `QA & Verifier`（独立会话）的验收核对单，包含：

1. 至少 3 组经典调酒或现代工艺数值测试用例；
2. 断网状态下端到端操作路径验证步骤。
