# 贡献指南（Contributing to Liquid Engine）

感谢你关注并愿意参与 **Liquid Engine** 开源项目！无论是完善调酒理化引擎、优化吧台暗光交互，还是向社区贡献新的商业酒款、经典配方与现代工艺 SOP，我们都非常欢迎。

---

## 1. 仓库架构与目录红线

本项目采用 pnpm Monorepo，并遵循严格的单向依赖与分层隔离（详见 [AGENTS.md](./AGENTS.md)）：

```text
@liquid/types  ←  @liquid/core (纯 TS 引擎)  ←  @liquid/state  ←  @liquid/app (Expo / Android)
```

- **计算引擎纯度红线**：`packages/core/src/**` 必须保持 **100% 纯 TypeScript**，严禁引入 `react`、`react-native`、`expo-*`、`window`、`document`、`NativeModules` 或运行期 `node:fs` 依赖。
- **契约先行原则**：修改 `packages/types/src/` 中的任何核心字段前，必须保证与本地持久化键（`liquid.ingredients.v1`、`liquid.recipes.v1`、`liquid.ai-config.v1`）及 `liquid-engine.transfer` v1 导出格式向后兼容，禁止破坏性删除字段。
- **无成本/价格字段红线**：本仓库专注于风味、理化平衡与工艺 SOP，所有原料与配方 JSON 严禁包含 `cost` / `price` / `costPerMl` 等商业采购价字段。

---

## 2. 分支策略与提交规范

### 分支命名建议

从 `main` 拉取特性分支进行开发，通过 Pull Request 合入 `main`：

- `feat/<short-name>`：新功能开发（如 `feat/milk-wash-timer`）
- `fix/<short-name>`：缺陷修复（如 `fix/brix-rounding`）
- `data/<short-name>`：新增或修订原料、品牌、配方与 SOP 数据（如 `data/add-amari-brands`）
- `docs/<short-name>`：文档改进
- `chore/<short-name>`：构建、CI 或依赖维护

### Conventional Commits 提交规范

请使用标准 [Conventional Commits](https://www.conventionalcommits.org/) 格式：

```text
<type>(<scope>): <concise summary>
```

常用类型：
- `feat`: 新功能
- `fix`: Bug 修复
- `data`: 种子数据（`data/seeds/`）新增或校对
- `docs`: 文档更新
- `test`: 单元测试或黄金基准测试补充
- `refactor`: 重构（不改变外部行为）
- `chore`: 构建工具、CI 或配置变更

示例：
```text
data(brands): add 5 Italian amari with verified ABV and aroma tags
fix(core): clamp custom dilution rate between 0 and 1
feat(mobile): add haptic alert on SOP step countdown completion
```

---

## 3. 零代码贡献：提交原料 / 配方 / SOP 数据 PR

即使不写 TypeScript 代码，你也可以直接在 GitHub 网页端或本地修改 `data/seeds/` 下的 JSON 文件来扩充社区数据库：

| 数据类型 | 目标文件 | 对应 Schema |
| --- | --- | --- |
| 基础原料 | `data/seeds/base-ingredients.json` | `data/schema/ingredient.schema.json` |
| 辅料与添加剂 | `data/seeds/auxiliaries.json` | `data/schema/ingredient.schema.json` |
| 商业品牌酒款 | `data/seeds/brands/brands-*.json` | `data/schema/brand-entry.schema.json` |
| 配方分类 | `data/seeds/categories.json` | `data/schema/category.schema.json` |
| 成品鸡尾酒配方 | `data/seeds/recipes.json` | `data/schema/recipe.schema.json` |
| 自制原料与现代工艺 SOP | `data/seeds/sops.json` | `data/schema/sop.schema.json` |

### 数据 PR 必须满足的 5 条要求

1. **格式规范**：UTF-8 无 BOM、2 空格缩进、文件末尾保留一个换行符（可运行 `pnpm validate:data -- --format` 一键格式化）。
2. **字段与单位准确**：严格遵守 [docs/DATA_SCHEMA.md](./docs/DATA_SCHEMA.md) 的公制单位与数值范围（`abv` 0–100、`brix` 0–100、`ta` 柠檬酸当量 %、`density` g/ml）。
3. **标签受控**：`aromaTags` 仅允许填写内置 78 个标准标签 ID，不得拼写错误或自造未注册 ID。
4. **外键有效**：配方中引用的 `ingredientId`、`categoryId` 与 `sopId` 必须存在于当前种子库中。
5. **原创与合规**：风味品鉴描述需为原创改述，不直接大段照搬受版权保护的出版物原表；禁止包含私人采购价、个人路径或门店隐私信息。

---

## 4. 提交 PR 前本地校验清单

在推送分支或发起 PR 之前，请在仓库根目录运行以下全部守门命令（与 GitHub Actions CI 完全一致）：

```bash
pnpm install
pnpm verify:engine        # 校验 @liquid/core 零 React/DOM/Native 依赖
pnpm typecheck            # 4 个包全量 strict TypeScript 类型检查
pnpm lint                 # React Hooks 与代码规范检查
pnpm test                 # 引擎黄金误差测试集（≤ ±0.1%）+ 全量单测
pnpm verify:ui            # 错误边界渲染验证
pnpm validate:data        # 种子 JSON 格式、Schema、标签与外键校验
pnpm verify:hygiene       # 检查无本机绝对路径、硬编码密码或 API Key
```

所有命令全部绿灯通过后即可提交 PR，并在 PR 描述中简述改动动机与验证结果。
