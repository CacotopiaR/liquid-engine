---
trigger: glob
globs: packages/core/src/**, data/seeds/**
---

# 调酒理化计算与风味引擎规范 (Mixology Engine Rules)

## 1. 模块隔离红线

- `packages/core/src/` 下的所有文件必须是**纯 TypeScript 函数**，严禁引入 React、React Native、DOM API（`window`/`document`）、Tailwind 类名或 Android 原生 Bridge 调用。
- 所有内部计算统一采用标准公制单位：**质量克（g）**、**体积毫升（ml）**、**百分比（0–100，如 `40.0` 代表 40% ABV）**。英制单位（oz / dash / barspoon）仅允许在 UI 展示层换算。

## 2. 理化指标核心公式约束

1. **成品酒精度（Final ABV）**：
   - 必须计入调制技法引入的**融水稀释率（Dilution Rate）**（例如：Stir 约 18%–22%、Shake 约 25%–32%、Built/Neat 0%–15%），不可仅算原液加权平均。
   - 高酒精度混合（总酒精含量 > 20%）必须应用**乙醇-水体积收缩修正系数**，避免预调大容量装瓶时出现体积误差。
2. **糖度（Brix / °Bx）与可滴定酸度（Titratable Acidity, TA）**：
   - 糖度按质量分数加权计算（必须基于每种原料的密度 $\rho$ 先将体积 ml 换算为质量 g，严禁直接用体积加权算 Brix）。
   - 酸度统一折算为**柠檬酸当量百分比（% w/w）**，计算糖酸比（Brix / TA Ratio）以辅助风味平衡诊断。
3. **Pre-batch（预调液）反推算法**：
   - 必须支持三种计算模式：`按目标杯数（Servings）`、`按目标总产量（Target Volume）反推` 与 `按核心基酒整瓶数量（Bottle Count, 如 700ml/750ml）反推`。
   - 预调计算必须显式输出三项独立数值：**原液配比（g / ml）**、**目标补水量（Dilution Water）**、**工艺过滤/挂壁损耗余量（Loss Allowance %）**。

## 3. 风味搭配与感官冲突拦截

- 风味推荐权重需综合计算：**共享关键芳香分子权重（如芳樟醇、丁香酚、柠檬烯等）** + **风味轮互补维度** + **口感骨架平衡度（甜/酸/苦/鲜/单宁）**。
- **强制预警规则**：当配方中同时包含高酸度原料（`pH < 3.8` 或 `TA > 1.5%`）与未澄清乳制品/高蛋白植物奶，且未标注“奶洗澄清（Milk Wash）”工艺时，引擎必须返回 `curdlingRisk: true` 感官絮凝警告。
