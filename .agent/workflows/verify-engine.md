---
description: 自动化校验调酒理化引擎精度（ABV/Brix/酸度/稀释/Pre-batch）与风味冲突规则
---

# 工作流：调酒算法与理化引擎验收 (`/verify-engine`)

在 `Mixology Engine Dev` 完成代码修改后，由**独立隔离会话的验收 Agent** 运行以下检查关卡，任一关卡失败必须打回修复：

## 关卡 1：纯函数边界与静态类型检查

1. 运行四包 TypeScript 严格检查（`tsc --noEmit` 覆盖 `packages/types`、`packages/core`、`packages/state`、`apps/mobile`），确认零报错。
2. 运行 `node scripts/verify-engine-purity.cjs`，静态扫描 `packages/core/src/` 目录，确认未引入任何 `react`、`react-native`、`window`、`document` 或 `android` 原生依赖。

## 关卡 2：经典配方黄金基准误差校验

运行 `jest --config packages/core/jest.config.cjs --runInBand`（含 `verifyEngine.test.ts`），校验以下基准场景的误差必须控制在 **±0.1% 以内**：

1. **经典 Stir 鸡尾酒（Negroni 基准）**：金酒 30ml (40% ABV) + 甜味美思 30ml (16% ABV, 14°Bx) + 金巴利 30ml (25% ABV, 24°Bx)，预设 Stir 稀释率 20%，校验成品酒精度（含乙醇-水体积收缩修正）、质量分数糖度与总容量。
2. **经典 Shake 酸甜平衡型（Daiquiri 基准）**：白朗姆 60ml (40% ABV) + 新鲜青柠汁 25ml (6.0% TA, 8°Bx) + 2:1 富糖浆 15ml (66.7°Bx, 密度 1.33)，预设 Shake 稀释率 28%，校验质量分数糖度、酸度、糖酸比与成品 ABV。
3. **5L 级 Pre-batch 批量反推与整瓶反推测试**：输入 5000ml 目标成品量与 3% 过滤损耗，验证各基酒/辅料克重反推与补水量之和精确匹配工艺损耗模型；同步验证按基酒整瓶数量（700ml/750ml）反推模式。
4. **感官冲突拦截测试**：输入“未澄清全脂牛奶 + 鲜柠檬汁（无奶洗 SOP）”，断言引擎必须触发 `curdlingRisk: true` 警报；标记奶洗澄清后警报解除。

## 关卡 3：输出量化验收报告

以表格形式输出各项实测值、预期基准值与偏差率，确认全部通过后方可进入安卓端联调。
