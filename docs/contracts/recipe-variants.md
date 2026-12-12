# Liquid Engine 阶段二数据契约：多版本配方谱系、安全迁移与理化 Diff

> **契约版本**：Database Schema `v1 → v2`（`SCHEMA_VERSION = 2`） / Transfer Format `v1 → v2`（`TRANSFER_VERSION = 2`）
> **类型真源**：`packages/types/src/recipe.ts`、`packages/types/src/diff.ts`
> **JSON Schema 真源**：`data/schema/recipe.schema.json`、`data/schema/sop.schema.json`

---

## 1. 配方多版本谱系字段（`Recipe` 扩展）

所有新增字段均声明为**可选（Optional）**，严禁破坏既有 `v1` 存储键（`liquid.recipes.v1`）与 `liquid-engine.transfer` v1 导入文件。

| 字段名 | TypeScript 类型 | 允许值 / 默认回填 | 业务语义 |
| --- | --- | --- | --- |
| `familyId` | `string \| undefined` | 非空字符串；迁移默认回填为 `recipe.id`（若存在已知父版本则继承父版本 `familyId`） | 酒款家族唯一标识，同一款酒的经典/店版/实验/预调版本共享同一 `familyId` |
| `parentRecipeId` | `string \| null \| undefined` | 父配方 `id` 或 `null`（根版本为 `null`） | 记录 Fork 派生谱系，支持构建版本演化链 |
| `versionLabel` | `string \| undefined` | 如 `经典版` / `店版` / `House v2` / `奶洗实验` | 同家族内区分版本的短标签 |
| `variantType` | `'classic' \| 'house' \| 'experiment' \| 'batch'` | 默认按分类推导：`cat-classic → 'classic'`，其余 → `'house'` | 版本定位分类，用于筛选与徽标语义着色 |
| `isCanonical` | `boolean \| undefined` | 同家族中优先根版本为 `true`，其余派生版本为 `false` | 列表「按酒款家族折叠」视图下默认展示的代表主版本 |

---

## 2. 数据库安全迁移契约（v1 → v2）

### 2.1 存储驱动与原子性

- Android 真机使用 `@react-native-async-storage/async-storage` 底层 SQLite（`catalystLocalStorage`），通过 `AsyncStorageAdapter.setMany()` 调用单次 `multiSet`（底层包裹于 Android SQLite `beginTransaction / setTransactionSuccessful / endTransaction`）。
- 迁移入口：`packages/state/src/persistence/migrations.ts` → `migrateDatabaseToLatest()`，在 `KeyValueDatabase.seed()` 中对新老库统一执行。

### 2.2 幂等与非破坏性红线

1. **绝不覆盖用户已有字段**：若某配方已具备非空 `familyId`、`versionLabel`、`variantType` 或显式 `isCanonical` 布尔值，迁移脚本原样保留。
2. **自动回填默认家族与主版本**：
   - 无 `familyId` 的存量配方：若 `parentRecipeId` 指向库中已有配方，则继承其家族 ID；否则回填为自身 `id`。
   - 无 `variantType`：按 `categoryId === 'cat-classic'` 推断 `'classic'`，否则 `'house'`。
   - 无 `versionLabel`：按推导后的 `variantType` 回填合理默认标签（`经典版` / `主版本` / `实验版` / `预调版`）。
   - 主版本唯一性兜底：每个家族若尚无任何条目显式声明 `isCanonical === true`，则自动选出该家族主版本（优先无 `parentRecipeId` 的根配方，否则第一条）标记 `isCanonical: true`，同家族其余未设标记的条目回填 `isCanonical: false`。
3. **严格幂等**：重复执行 `migrateDatabaseToLatest()` 或 `normalizeRecipeVariants()` 产生 `changedCount === 0`，零重复写入。
4. **删除主版本/父版本保护**：
   - 删除家族内 `isCanonical === true` 的配方时，自动将同家族下一个候选版本提升为 `isCanonical = true`。
   - 删除被其他版本引用的父配方时，将其子版本的 `parentRecipeId` 重挂至被删父配方的 `parentRecipeId ?? null`，杜绝悬空引用。

### 2.3 未来关系型 SQLite 迁移参考 DDL

若后续切换至关系型 SQLite（如 WatermelonDB / expo-sqlite），等价非破坏性迁移步骤为：

```sql
ALTER TABLE recipes ADD COLUMN family_id TEXT;
ALTER TABLE recipes ADD COLUMN parent_recipe_id TEXT;
ALTER TABLE recipes ADD COLUMN version_label TEXT;
ALTER TABLE recipes ADD COLUMN variant_type TEXT DEFAULT 'house';
ALTER TABLE recipes ADD COLUMN is_canonical INTEGER DEFAULT 1;

UPDATE recipes
SET
  family_id = COALESCE(NULLIF(family_id, ''), id),
  variant_type = COALESCE(NULLIF(variant_type, ''), CASE WHEN category_id = 'cat-classic' THEN 'classic' ELSE 'house' END),
  version_label = COALESCE(NULLIF(version_label, ''), CASE WHEN category_id = 'cat-classic' THEN '经典版' ELSE '主版本' END),
  is_canonical = COALESCE(is_canonical, 1);

CREATE INDEX IF NOT EXISTS idx_recipes_family_id ON recipes (family_id);
CREATE INDEX IF NOT EXISTS idx_recipes_parent_recipe_id ON recipes (parent_recipe_id);
```

---

## 3. JSON 导入/导出（`liquid-engine.transfer`）新旧格式兼容

- 导出格式版本递增至 `TRANSFER_VERSION = 2`。
- 导入解析器 `parseTransfer()` 同时接受 `version === 1` 与 `version === 2`：
  - **旧格式 v1 文件**：缺少五个版本字段时完全合法；导入后按原字段无损合并（并由 UI/迁移工具自动提供默认家族与版本语义）。
  - **新格式 v2 文件**：严格校验 `variantType` 枚举、`isCanonical` 布尔与字符串字段，合法性错误整批拒绝。
- **冲突重映射（`mergeImport`）**：
  - 当导入包中的父配方在 `keep_both` 策略下因 ID 冲突被重新分配 `newId` 时，同批子配方的 `parentRecipeId` 与受影响的 `familyId`（以及 `sopId`）同步通过 `recipeIdMap` / `familyIdMap` 重建引用，保持导入家族谱系完整，且绝不污染本地既有配方。

---

## 4. 版本理化 Diff 引擎契约（`diffRecipes`）

- 纯函数位置：`packages/core/src/diff/diffRecipes.ts`（零 UI / React Native / DOM 依赖）。
- 函数签名：`diffRecipes(baseRecipe: Recipe, targetRecipe: Recipe, engineMetrics?: RecipeDiffMetricsInput): RecipeDiffResult`
- 输出维度：
  1. **原料配比变更清单（`lines` / `lineSummary`）**：逐原料分类为 `added` / `removed` / `changed` / `unchanged`，含 `baseVolumeMl`、`targetVolumeMl`、`deltaVolumeMl`、`deltaPercent` 与备注变更。
  2. **技法与稀释变化（`technique`）**：`technique`、`dilutionRate` 差值、`iceType`、`clarificationMethod`。
  3. **杯型与容量变化（`glassware`）**：`glassware`、`glasswareMl` 及 `deltaGlasswareMl`。
  4. **关联 Prep SOP 差异（`sop`）**：`sopId` 变更、投料成分 `PrepComponentDiff[]`（质量 g 与体积 ml 差值）、工序步骤数与内容变更、`yieldMl` 与 `shelfLifeDays` 差值。
  5. **关键理化指标差值（`metrics`）**：`ΔABV`、`ΔBrix`、`ΔTA`、`Δ糖酸比`、`Δ原液/成品容积`、`Δ成品重量`、`Δ融水量`、`Δ热量`、`Δ平衡分`、`verdictChanged`、`curdlingRiskChanged`。注：全仓契约已移除成本/价格字段（见 `docs/DATA_SCHEMA.md` §1.3），因此不输出成本字段。
  6. **风味标签差异（`aromaTags`）**：新增、移除与保留标签。
