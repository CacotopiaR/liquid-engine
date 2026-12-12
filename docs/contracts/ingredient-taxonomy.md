# Liquid Engine 阶段四数据契约：两级专业原料分类体系与存量平滑迁移

> **契约版本**：Database Schema `v2 → v3`（`SCHEMA_VERSION = 3`） / Transfer Format `v2 → v3`（`TRANSFER_VERSION = 3`，向下兼容 `v1` / `v2` / `v3`）
> **类型真源**：`packages/types/src/ingredient.ts`
> **纯函数迁移真源**：`packages/core/src/taxonomy/ingredientTaxonomy.ts`
> **持久化迁移真源**：`packages/state/src/persistence/migrations.ts`
> **JSON Schema 真源**：`data/schema/ingredient.schema.json`、`data/schema/brand-entry.schema.json`

---

## 1. 两级专业分类体系（`category` + `subCategory`）

将原有 8 个扁平原料类别升级为面向专业吧台研发的 **9 大一级分类（`IngredientCategory`）+ 52 个二级专业子类（`IngredientSubCategory`）**，解决早期香料、干货、添加剂、糖类、果泥、强化酒与软饮混杂在 `dairy` / `modifier` 中的问题。

| 一级大类 `category` | 中文名称 | 窄屏短标签 | 二级子类 `subCategory` |
| --- | --- | --- | --- |
| `spirit` | 烈酒 | 烈酒 | `gin`、`whisky`、`rum`、`agave`、`brandy`、`vodka`、`asian_spirit`、`botanical_spirit`、`other_spirit` |
| `liqueur` | 利口酒与开胃酒 | 利口与开胃 | `citrus_fruit_liqueur`、`herbal_amaro`、`aperitif_bitter`、`nut_coffee_cream_liqueur`、`floral_spice_liqueur`、`other_liqueur` |
| `wine_fermented` | 葡萄酒 / 啤酒 / 发酵酒 | 葡啤发酵 | `vermouth_aromatized`、`fortified_wine`、`sparkling_wine`、`still_wine`、`sake_rice_wine`、`beer_cider` |
| `acid_juice` | 酸味与果汁 | 酸味果汁 | `fresh_citrus`、`fruit_juice`、`clarified_juice`、`acid_solution`、`puree_shrub` |
| `sweetener_syrup` | 甜味剂与糖浆 | 甜味糖浆 | `simple_rich_syrup`、`flavored_syrup`、`honey_agave_maple`、`solid_sugar`、`jam_cordial` |
| `bitters_extract` | 苦精 / 酊剂 / 风味萃取 | 苦精萃取 | `aromatic_bitters`、`citrus_herbal_bitters`、`tincture_hydrosol`、`saline_seasoning` |
| `mixer_dairy` | 软饮 / 茶咖 / 乳制品 | 软饮茶乳 | `carbonated_mixer`、`water_ice`、`tea_coffee`、`dairy_cream`、`plant_milk`、`foaming_agent` |
| `homemade_prep` | 自制备料（Prep SOP 联动） | 自制备料 | `house_syrup_cordial`、`house_infusion_wash`、`house_clarified`、`house_acid_saline`、`house_bitters_tincture`、`other_prep` |
| `garnish_dry` | 装饰与干货辅料 | 装饰干货 | `citrus_peel_fresh`、`dried_spice_botanical`、`acid_powder_salt`、`hydrocolloid_additive`、`garnish_other` |

### 1.1 `Ingredient` 实体新增可选字段（向后兼容）

| 字段名 | 类型 | 默认 / 迁移行为 | 业务语义 |
| --- | --- | --- | --- |
| `subCategory` | `IngredientSubCategory \| undefined` | 缺失或不匹配父级时自动按规则推断补齐 | 专业二级子类，与 `category` 严格构成父子归属关系 |
| `storageCondition` | `string \| undefined` | 可选，如 `2–4℃ 密封冷藏`、`常温避光` | 储存温湿度与避光条件备注 |

> **成本字段禁令延续**：遵循 `docs/DATA_SCHEMA.md` §1.3，全仓契约与种子 JSON 严禁写入 `cost` / `price` 等价格字段。

---

## 2. 旧分类映射与非破坏性规则（`resolveIngredientTaxonomy`）

旧版 6 个历史分类键（`LegacyComponentCategory`：`syrup`、`acid_solution`、`clarified_juice`、`bitters`、`modifier`、`dairy`）在类型层标记 `@deprecated` 并保留兼容，确保历史备份文件与既有单测零破坏。

迁移规则遵循三条硬性红线：

1. **绝不覆盖已规范化的两级分类**：若原料已具备合法 `IngredientCategory` 且 `subCategory` 归属于该大类，原样返回，零修改。
2. **仅补全不破坏用户大类**：若原料已使用新版一级大类（且非需细分的历史混合类），仅补齐缺失的 `subCategory`，不擅自改写用户的 `category`。
3. **自制原料优先联动 Prep SOP**：历史条目若标注 `isHomemade: true` 或携带 `recipeId`，迁移至 `homemade_prep` 并按语义精确归入 `house_syrup_cordial` / `house_clarified` / `house_acid_saline` / `house_bitters_tincture` / `house_infusion_wash` / `other_prep`；若用户后续在编辑页显式改回其他规范大类并选定子类，迁移脚本严格尊重其选择。
4. **絮凝安全边界不变**：仅 `mixer_dairy` 下的未澄清 `dairy_cream` / `plant_milk`（或显式 `isUnclarifiedDairy: true` / 历史 `dairy`）触发高酸絮凝预警；迁移至 `garnish_dry`、`sweetener_syrup`、`acid_juice`、`foaming_agent` 的非乳制品辅料绝不误报。

---

## 3. 数据库安全迁移契约（v2 → v3）

### 3.1 Android AsyncStorage / SQLite 原子事务

- 迁移入口：`packages/state/src/persistence/migrations.ts` → `migrateDatabaseToLatest(store, recipes, ingredients)`。
- 在单次 `store.setMany(...)`（Android 底层 SQLite `beginTransaction / setTransactionSuccessful / endTransaction`）中同时提交：
  - `liquid.recipes.v1`（若存在 v1 → v2 待迁移配方）
  - `liquid.ingredients.v1`（若存在 v2 → v3 待迁移原料）
  - `liquid.schema.v1 = 3`
- **严格幂等**：重复执行 `migrateDatabaseToLatest()` 返回 `migratedCount === 0`、`migratedIngredientCount === 0`、`performedWrite === false`。

### 3.2 未来关系型 SQLite 参考 DDL（非破坏性）

```sql
ALTER TABLE ingredients ADD COLUMN sub_category TEXT;
ALTER TABLE ingredients ADD COLUMN storage_condition TEXT;

-- 1. 自制备料优先归入 homemade_prep
UPDATE ingredients
SET category = 'homemade_prep',
    sub_category = COALESCE(NULLIF(sub_category, ''), CASE
      WHEN category = 'syrup' THEN 'house_syrup_cordial'
      WHEN category = 'clarified_juice' THEN 'house_clarified'
      WHEN category = 'acid_solution' THEN 'house_acid_saline'
      WHEN category = 'bitters' THEN 'house_bitters_tincture'
      ELSE 'other_prep'
    END)
WHERE is_homemade = 1
  AND category IN ('syrup', 'acid_solution', 'clarified_juice', 'bitters', 'modifier', 'dairy');

-- 2. 旧扁平类别回填至规范两级分类（精细子类由应用层规则补全）
UPDATE ingredients SET category = 'sweetener_syrup', sub_category = COALESCE(NULLIF(sub_category, ''), 'flavored_syrup') WHERE category = 'syrup';
UPDATE ingredients SET category = 'acid_juice',      sub_category = COALESCE(NULLIF(sub_category, ''), 'fresh_citrus') WHERE category = 'acid_solution';
UPDATE ingredients SET category = 'acid_juice',      sub_category = COALESCE(NULLIF(sub_category, ''), 'clarified_juice') WHERE category = 'clarified_juice';
UPDATE ingredients SET category = 'bitters_extract', sub_category = COALESCE(NULLIF(sub_category, ''), 'aromatic_bitters') WHERE category = 'bitters';
UPDATE ingredients SET category = 'wine_fermented',  sub_category = COALESCE(NULLIF(sub_category, ''), 'vermouth_aromatized') WHERE category = 'modifier';
UPDATE ingredients SET category = 'mixer_dairy',     sub_category = COALESCE(NULLIF(sub_category, ''), 'dairy_cream') WHERE category = 'dairy';

CREATE INDEX IF NOT EXISTS idx_ingredients_category_sub ON ingredients (category, sub_category);
```

---

## 4. JSON / CSV 导入导出向后兼容

- **JSON 传输格式（`liquid-engine.transfer`）**：
  - 版本号递增至 `TRANSFER_VERSION = 3`，解析器 `parseTransfer()` 完整兼容 `version === 1 | 2 | 3`。
  - 导入旧版 v1/v2 文件时，通过 `normalizeIngredientTaxonomy()` 自动平滑映射 `category` 与 `subCategory`，保留全部用户自定义参数与 `id` / `recipeId` 引用，零数据丢失。
  - 若传入合法新版 `subCategory`，校验其合法性并保留；若携带 `storageCondition`，校验为字符串并保留。
- **CSV 导出与解析（`@liquid/core`）**：
  - 新增 `formatIngredientsCsv(ingredients)`：导出带 UTF-8 BOM 的标准 CSV，包含 `一级分类`、`二级子类`、`ABV`、`Brix`、`TA`、`pH`、`密度`、`储存条件`、`保质期(天)` 等字段。
  - 新增 `parseIngredientsCsv(csvText)`：支持读取新版两级分类列以及旧版单列分类，自动通过 `resolveIngredientTaxonomy()` 补全两级分类。
