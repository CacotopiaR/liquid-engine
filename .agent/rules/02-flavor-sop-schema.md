---
trigger: glob
globs: packages/types/src/**, data/schema/**, docs/**
---

# 原料库、风味图谱与现代工艺 SOP 数据契约规范

## 1. 契约先行原则

- `packages/types/src/` 是 `Mixology Engine Dev` 与 `Android UX Dev` 并行开发的唯一接口真源（Single Source of Truth）。
- 修改任何核心字段前，必须检查是否影响本地数据库的向后兼容（`liquid.ingredients.v1`、`liquid.recipes.v1`、`liquid.ai-config.v1`）与 `liquid-engine.transfer` v1 导入导出格式，严禁破坏性删除已有字段，废弃字段需标记 `@deprecated` 并保留默认回退值。

## 2. 核心实体结构必须包含的字段

1. **原料实体（`Ingredient`）**：
   - 基础标识：`id`、`name`、`nameEn`、`category`（基酒/利口酒/糖浆/酸汁/澄清果汁/苦精/修饰酒/乳制品与澄清辅料）。
   - 理化参数：`abv`（%）、`brix`（°Bx）、`ta`（% 柠檬酸当量）、`density`（g/ml，默认 1.00，高糖糖浆如 2:1 富糖浆需标注 ~1.33）、`ph`（可选）。
   - 风味与安全特征：`aromaTags`（芳香分子/风味轮标签）、`allergens`（过敏原标签）、`isUnclarifiedDairy`（未澄清乳制品/高蛋白植物奶标记）。
2. **配方实体（`Recipe`）**：
   - 包含 `lines`（关联原料 ID、用量、备注、可选标记）、`technique`、`iceType`、`glassware`、`glasswareMl`、`customDilution`、`batchLossRate`（预调损耗率）、`clarificationMethod`（如 `clarification_milk`）以及关联的 `sopId`。
3. **现代调酒工艺 SOP 实体（`Recipe` 自制 SOP 与 `SopStep`）**：
   - 支持结构化分步流程（`structuredSteps`），每一步（`SopStep`）包含：
     - `stepOrder`（步骤序号）与 `title`（动作简述）
     - `techniqueType`（如 `clarification_agar` 琼脂澄清、`clarification_milk` 奶洗、`fat_wash` 脂肪洗、`sous_vide` 低温慢煮、`n2o_rapid_infusion` 氮气快速萃取、`wood_smoke` 醇化木屑熏香）
     - `criticalParams`：精确量化参数对象（`temperatureCelsius` 温度、`durationSeconds` 时长、`pressureBar` 压力、`rpm` 离心转速）
     - `filtrationSpec`：过滤耗材标准（如“100目滤网初滤 -> 咖啡滤纸精滤”）
   - `shelfLifeDays`（冷藏保质期天数）与 `storageCondition`（储存温度与避光要求）。
