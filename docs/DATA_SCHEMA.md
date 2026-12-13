# Liquid Engine 数据契约与录入规范（Data Schema）

本文档定义了 `data/seeds/` 下所有公开 JSON 种子数据的结构、单位口径、外键约束与 78 个标准风味标签，供贡献者与工具链遵循。所有文件均由 [data/schema/](../data/schema) 中的 JSON Schema (Draft 2020-12) 与 `pnpm validate:data` 自动校验。

---

## 1. 全局通用约束

1. **编码与格式**：必须为 **UTF-8 无 BOM**、**2 空格缩进**、**文件末尾保留单个 LF 换行**。可运行 `pnpm validate:data -- --format` 自动格式化。
2. **统一公制单位（全工程不可混用）**：
   - 体积：`ml`（毫升）
   - 质量：`g`（克）
   - 酒精度 `abv`：`0–100` 百分数（例如 `40` 表示 40% ABV，**禁止**写 `0.4`）
   - 糖度 `brix`：`0–100`（蔗糖当量 °Bx，质量分数 g 蔗糖 / 100 g 溶液）
   - 可滴定酸度 `ta`：`0–100`（柠檬酸当量 %）
   - 密度 `density`：`g/ml`（水 = `1.0`，40% 烈酒 ≈ `0.941`，1:1 糖浆 ≈ `1.19`，2:1 富糖浆 ≈ `1.26–1.33`）
   - 酸碱度 `ph`：`0–14`（可选；`pH < 3.8` 或 `TA > 1.5%` 视为高酸，参与絮凝风险判定）
3. **禁用成本/价格字段**：严禁在任何 JSON 条目中写入 `cost`、`costPerMl`、`price`、`pricePerMl`、`estimated_cost_per_ml`、`totalCost`。
4. **命名与 ID 规范**：所有 `id` / `slug` 必须为小写 `kebab-case`（正则：`^[a-z0-9]+(?:-[a-z0-9]+)*$`），全局唯一。

---

## 2. 种子文件与 Schema 映射

| 文件路径 | Schema 契约 | 说明 |
| --- | --- | --- |
| `data/seeds/base-ingredients.json` | [ingredient.schema.json](../data/schema/ingredient.schema.json) | 吧台高频基础原料（39 条） |
| `data/seeds/auxiliaries.json` | [ingredient.schema.json](../data/schema/ingredient.schema.json) | 水、糖类、柑橘皮、香料、食品添加剂、乳制品、果酱与果泥（87 条） |
| `data/seeds/brands/brands-*.json` | [brand-entry.schema.json](../data/schema/brand-entry.schema.json) | 商业品牌酒款分片（420 条；运行期自动补全缺失的 Brix/TA/密度并抽取风味标签） |
| `data/seeds/categories.json` | [category.schema.json](../data/schema/category.schema.json) | 种子配方分类（3 条） |
| `data/seeds/recipes.json` | [recipe.schema.json](../data/schema/recipe.schema.json) | 公开成品鸡尾酒配方 |
| `data/seeds/sops.json` | [sop.schema.json](../data/schema/sop.schema.json) | 自制原料与现代调酒工艺 SOP |

---

## 3. 各实体字段详解与示例

### 3.1 基础原料 / 辅料（`Ingredient`）

- 本地持久化 Schema 已由 `v2` 递增至 **`v3`**（`SCHEMA_VERSION = 3`），导入导出格式同步递增至 **`v3`**（`TRANSFER_VERSION = 3`，完整兼容 `v1` / `v2` 旧格式）。完整两级分类枚举与迁移契约见 [docs/contracts/ingredient-taxonomy.md](./contracts/ingredient-taxonomy.md)。
- 允许的一级 `category` 枚举（9 大类）：
  `spirit` | `liqueur` | `wine_fermented` | `acid_juice` | `sweetener_syrup` | `bitters_extract` | `mixer_dairy` | `homemade_prep` | `garnish_dry`
- `subCategory`（可选但推荐在种子中显式填写）：必须归属于对应 `category` 下的合法二级专业子类（共 52 个子类，真源见 `packages/types/src/ingredient.ts`）。

> **絮凝安全标记（重要）**：未澄清牛奶、奶油、椰浆、燕麦奶等高蛋白乳制品/植物奶应归类为 `mixer_dairy`（`dairy_cream` / `plant_milk`）并设置 `"isUnclarifiedDairy": true`；糖类、香料、添加剂、蛋清等非乳制品辅料已分别迁入 `sweetener_syrup` / `garnish_dry` / `foaming_agent` 且保留 `"isUnclarifiedDairy": false`，确保与高酸果汁同杯时精确触发絮凝预警且零误报。

```json
{
  "id": "syrup-lemongrass",
  "name": "自制香茅糖浆",
  "nameEn": "House Lemongrass Syrup",
  "category": "homemade_prep",
  "subCategory": "house_syrup_cordial",
  "abv": 0,
  "brix": 50,
  "ta": 0.1,
  "density": 1.2,
  "aromaTags": ["citral", "limonene", "vegetal", "gingerol"],
  "isHomemade": true,
  "recipeId": "recipe-sop-lemongrass-syrup",
  "shelfLifeDays": 14,
  "storageCondition": "2–4℃ 密封冷藏"
}
```

### 3.2 商业品牌酒款分片（`RawBrandSeedEntry`）

商业酒款写入 `data/seeds/brands/brands-*.json`，引擎在加载时会自动为其生成 `brand_<slug>` 作为全局 ID，并根据 `category` / `subCategory` 与 `abv` 补算缺省的 `brix` / `ta` / `density`（也可手动提供实测 `brix` / `ta`）。

```json
{
  "slug": "cointreau",
  "nameZh": "君度橙酒",
  "nameEn": "Cointreau",
  "category": "liqueur",
  "subCategory": "citrus_fruit_liqueur",
  "abv": 40,
  "brix": 28,
  "origin": "France, Angers",
  "tastingNotesZh": "清冽甜橙皮、苦橙花、微辛温暖尾韵。",
  "tastingNotesEn": "Crisp sweet and bitter orange peel, orange blossom, clean warm finish.",
  "aromaTags": ["limonene", "sinensal", "nerol", "linalool"],
  "confidence": 0.9,
  "notes": "ABV 40% 为官方标示值。"
}
```

### 3.3 成品鸡尾酒配方（`Recipe`）

- 本地持久化 Schema 版本已由 `v1` 递增至 **`v2`**（`SCHEMA_VERSION = 2`），导入导出格式同步递增至 **`v2`**（`TRANSFER_VERSION = 2`，完全兼容旧版 `v1` 导入文件）。详细版本谱系与迁移契约见 [docs/contracts/recipe-variants.md](./contracts/recipe-variants.md)。
- 允许的 `technique` 枚举：`shaken` | `stirred` | `built` | `carbonated` | `blended` | `custom`
- 允许的 `clarificationMethod` 枚举：`clarification_agar` | `clarification_milk` | `fat_wash` | `sous_vide` | `n2o_rapid_infusion` | `wood_smoke` | `centrifuge` | `infusion` | `syrup` | `other`
- 多版本谱系可选字段（向下兼容 v1，迁移期自动回填默认值）：
  - `familyId`：酒款家族 ID（同一款酒的不同版本共享该值；独立配方默认回填自身 `id`）
  - `parentRecipeId`：派生父版本 `Recipe.id`（根版本为 `null` 或省略）
  - `versionLabel`：版本标签（如 `经典版`、`House v2`、`奶洗实验`、`5L 预调`）
  - `variantType`：`classic` | `house` | `experiment` | `batch`
  - `isCanonical`：是否为家族默认代表主版本（boolean）
- `lines[].ingredientId` 必须指向已存在的基础原料、辅料或 `brand_<slug>` 商业酒款。

```json
{
  "id": "recipe-daiquiri",
  "categoryId": "cat-classic",
  "name": "Daiquiri 大吉利",
  "technique": "shaken",
  "lines": [
    { "ingredientId": "spirit-white-rum", "volumeMl": 60 },
    { "ingredientId": "acid-lime-juice", "volumeMl": 20 },
    { "ingredientId": "syrup-simple-1-1", "volumeMl": 15 }
  ],
  "glasswareMl": 120,
  "aromaTags": ["tropical", "limonene", "citral"],
  "servings": 1,
  "notes": "IBA 经典配方：6:2:1.5"
}
```

### 3.4 自制原料与现代工艺 SOP（`SOP`）

SOP 必须设置 `"isHomemadeComponent": true`、保持 `"lines": []`，并使用 `prepComponents`（按重量 `massG` 或体积 `volumeMl` 投料）与 `yieldMl`（单锅产量），支持纯文本 `steps` 以及结构化 `structuredSteps`（含温度 `temperatureCelsius`、时长 `durationSeconds`、压力 `pressureBar`、离心转速 `rpm` 与过滤耗材 `filtrationSpec`）：

```json
{
  "id": "recipe-sop-simple-syrup",
  "categoryId": "cat-syrup",
  "name": "SOP：简单糖浆 1:1（1 L）",
  "technique": "built",
  "customDilution": 0,
  "isHomemadeComponent": true,
  "lines": [],
  "prepComponents": [
    { "ingredientId": "prep-sugar-white", "massG": 500, "note": "细砂糖" },
    { "ingredientId": "prep-water", "volumeMl": 500, "note": "热水，加速溶解" }
  ],
  "steps": [
    "水烧至刚沸后离火。",
    "倒入细砂糖，搅拌至完全溶解、液体澄清。",
    "冷却至室温后装瓶，贴日期标签。"
  ],
  "yieldMl": 1000,
  "shelfLifeDays": 21,
  "storageCondition": "2–4℃ 密封冷藏",
  "servings": 1
}
```

---

## 4. 内置 78 个风味标签速查表（`aromaTags`）

所有 JSON 中的 `aromaTags` 元素必须严格使用下表中的 ID（真源：[packages/core/src/data/aromaTags.ts](../packages/core/src/data/aromaTags.ts)）：

| 风味家族 | 可用标签 ID（中文名） |
| --- | --- |
| **柑橘 `citrus` (7)** | `limonene`（柠檬烯）、`citral`（柠檬醛）、`linalool`（芳樟醇）、`terpinene`（松油烯）、`nootkatone`（圆柚酮）、`sinensal`（甜橙醛）、`bergapten`（佛手柑内酯） |
| **香料 `spice` (10)** | `eugenol`（丁香酚）、`cinnamaldehyde`（肉桂醛）、`anethole`（茴香脑）、`safrole`（黄樟素）、`estragole`（草蒿脑）、`piperine`（胡椒碱）、`gingerol`（姜辣素）、`shogaol`（姜烯酚）、`cineole`（1,8-桉叶素）、`myristicin`（肉豆蔻醚） |
| **草本 `herbal` (9)** | `menthol`（薄荷脑）、`menthone`（薄荷酮）、`thymol`（百里香酚）、`carvacrol`（香芹酚）、`camphor`（樟脑）、`cis3hexenol`（顺-3-己烯醇）、`hexanal`（己醛）、`vegetal`（植物感）、`bitter_herbal`（苦草本） |
| **花香 `floral` (9)** | `geraniol`（香叶醇）、`nerol`（橙花醇）、`phenylethyl_alcohol`（β-苯乙醇）、`jasmone`（茉莉酮）、`methyl_jasmonate`（茉莉酸甲酯）、`alpha_ionone`（α-紫罗兰酮）、`beta_ionone`（β-紫罗兰酮）、`indole`（吲哚）、`floral`（花香） |
| **果香 `fruity` (14)** | `isoamyl_acetate`（乙酸异戊酯）、`ethyl_butyrate`（丁酸乙酯）、`gamma_decalactone`（γ-癸内酯）、`furaneol`（呋喃酮）、`mesifurane`（呋喃酮甲醚）、`hexyl_acetate`（乙酸己酯）、`ethyl_hexanoate`（己酸乙酯）、`allyl_hexanoate`（己酸烯丙酯）、`benzaldehyde`（苯甲醛）、`gamma_undecalactone`（γ-十一内酯）、`raspberry_ketone`（覆盆子酮）、`tropical`（热带水果）、`stone_fruit`（核果）、`berry`（浆果） |
| **木质烟熏 `woody_smoky` (8)** | `guaiacol`（愈创木酚）、`4_methylguaiacol`（4-甲基愈创木酚）、`syringol`（丁香酚二甲醚）、`oak_lactone`（威士忌内酯）、`furfural`（糠醛）、`5_methylfurfural`（5-甲基糠醛）、`p_cresol`（对甲酚）、`smoke`（烟熏） |
| **甜香 `sweet` (10)** | `vanillin`（香兰素）、`ethyl_vanillin`（乙基香兰素）、`maltol`（麦芽酚）、`ethyl_maltol`（乙基麦芽酚）、`sotolon`（葫芦巴内酯）、`diacetyl`（双乙酰）、`honey`（蜂蜜）、`caramel`（焦糖）、`coffee`（咖啡）、`cocoa`（可可） |
| **发酵 `fermented` (5)** | `acetoin`（乙偶姻）、`lactic_acid`（乳酸）、`butyric_acid`（丁酸）、`coconut_lactone`（椰子内酯）、`dairy`（乳制品） |
| **咸鲜 `savory` (3)** | `saline`（咸鲜）、`umami`（鲜味）、`mineral`（矿物） |
| **泥土 `earthy` (3)** | `geosmin`（土臭素）、`2_mib`（2-甲基异冰片）、`skatole`（粪臭素） |

---

## 5. ID 不可变契约与废弃替代规范

用户的私有配方、SOP 与离线备份文件（`liquid-engine.transfer`）会长期通过 `ingredientId`、`categoryId` 与 `aromaTags` 外键引用 `data/seeds/` 中的公开实体。因此本仓库执行**「ID 永不硬删规范」**：

1. **禁止硬删除与原地改名**：任何已合入 `main` 的公开种子 `id`（基础原料、辅料、分类、配方、SOP）与商业品牌 `slug`（映射到 `brand_<slug>`）**严禁删除或修改 ID**。
2. **标准废弃流程**：若某条记录因勘误、合并或停产需要下线，必须保留原实体与原 ID，并设置以下可选生命周期字段：
   - `"deprecated": true`（默认为 `false`）
   - `"replacedBy": "<target-id>"`（可选；当 `deprecated: true` 时指向目标替代实体 ID，如 `brand_<new-slug>` 或基础原料 `id`）
   - `"dataSourceNote": "<说明>"`（可选；标注标称值或实测口径，例如 `"公开酒厂标称 ABV / 实验室折光仪实测"`）
3. **自动门禁约束**：
   - `pnpm validate:data` 自动校验 `replacedBy` 目标必须存在、必须同时声明 `"deprecated": true`，且严禁出现自指或任意长度的循环替代链（`A -> B -> A`）。
   - `pnpm verify:seed-immutability` 对比 Git 基准分支（默认 `origin/main` / `main`），拦截任何已发布种子 ID 被硬删除的变更。

---

## 6. 商业品牌数据版权与开源合规声明

Liquid Engine 仓库与 `data/seeds/` 数据集以 **MIT License** 开源。为确保 420+ 商业品牌酒款数据边界清晰、无侵权风险，所有数据贡献必须遵守以下口径：

1. **允许收录的内容（客观理化参数与公开事实）**：
   - 公开酒厂官网或酒标标称的酒精度（`abv`）、产地（`origin`）、酒类大类/子类（`category` / `subCategory`）与客观理化实测值（`brix`、`ta`、`density`、`ph`）；
   - 通过 `dataSourceNote` 与 `provenance` 标明参数口径（如「公开酒厂标称 ABV」「折光仪实测」「按品类模型估算」）；
   - 由贡献者基于自身感官品鉴**独立原创撰写**的简短中英文风味概括及本项目的 78 标准分子标签映射。
2. **严格禁止收录的内容**：
   - 严禁整段复制、抓取或翻译受版权保护的第三方酒评网站、付费风味数据库或商业出版物的专有品鉴文案；
   - 严禁在公开种子中写入任何商业采购价/成本字段（`cost`、`price` 等）或门店私有秘方。

---

## 7. 校验命令

```bash
# 检查全部 JSON 格式、Schema、标签、废弃替代图与外键
pnpm validate:data

# 对比基准分支检查已发布种子 ID 是否被硬删除
pnpm verify:seed-immutability

# 自动将所有种子与 Schema 格式化为标准 2 空格 UTF-8 无 BOM JSON
pnpm validate:data -- --format
```
