# Changelog

All notable changes to Liquid Engine are documented in this file.

## [v0.3.0] - 2026-12-13

Android APK (`versionCode 13`, `versionName 0.3.0`)

### Added
- **参数化 SVG 鸡尾酒缩略图引擎 (`CocktailGlassThumbnail` / `cocktailVisual`)**：基于酒体颜色、浑浊度、冰块形态、杯型与装饰物实时生成矢量酒杯缩略图，零外部图片依赖。
- **一等配方变体、分支克隆与理化对比 (`RecipeCompareScreen` / `ForkRecipeModal` / `diffRecipes`)**：支持派生变体、配方家族分组、配料差异与 ABV / Brix / 酸度 / pH 差值对比，并新增 `SCHEMA_VERSION` 1→2 幂等迁移。
- **两级专业原料分类体系与存量迁移 (`ingredientTaxonomy`)**：将原料分类升级为 9 大专业一级类目与 52 个细分子类，完成 546 条种子数据平滑迁移、幂等 `SCHEMA_VERSION` 2→3 本地迁移、Transfer v3 与新旧双格式 CSV 兼容。
- **只读原料详情页与操作菜单 (`IngredientDetailView` / `IngredientActionSheet`)**：点击原料卡片进入只读详情页，展示 `tabular-nums` 理化仪表盘、香气标签、储存条件、关联 Prep SOP 入口及可点击反查的关联配方列表；编辑/上下架/复制/删除统一收拢至右上角与卡片 `⋯` 菜单。
- **无干扰数值直填输入组件 (`DecimalInputField`)**：彻底移除理化参数输入框两侧的加减步进按钮与原生 spinner，采用 `inputMode="decimal"`、防光标跳动与「上方独立标签 + 宽输入区 + 物理隔离右侧单位槽」布局，适配 360px 窄屏零遮挡。

### Changed
- **深色吧台工作台视觉与 360px 窄屏适配**：重构暗光设计 Token、配方列表卡片信息层级与 360px 窄屏布局，补齐 `recipeDisplay` 基酒与风味摘要展示。
- **原料库分类筛选与状态保持**：顶部升级为带数量统计的一级大类横滑栏 + 动态展开且隐藏空项的二级子类胶囊栏 + 150ms 防抖模糊搜索，并保持从详情/配方返回后的筛选与滚动位置。

### Release Artifact
- 文件名：`LiquidEngine-0.3.0.apk`
- 大小：33.79 MB
- SHA256：`0FA86C754A242641C9B0EB67050CB07D737BE0ABCAF08D96740C12A168BA1115`
- 签名：APK Signature Scheme v2 验签通过

## [v0.2.10] - 2026-12-12

Android APK (`versionCode 12`, `versionName 0.2.10`)

### Added
- **配方操作抽屉与防误触删除 (`RecipeActionSheet`)**：统一收拢「编辑配方 / 进入备料面板 / 另存为副本 / 移动分类 / 删除配方」，删除时提供二次确认并清理关联引用。
- **统一配方数据访问层 (`recipeDal`)**：新增 `packages/state/src/dal/recipeDal.ts`，收拢配方 CRUD、复制、分类归属、关键词/类型/分类筛选及本地索引清理。
- **离线反馈与问题上报 (`FeedbackScreen`)**：新增吧台暗光反馈页与脱敏诊断信息采集（不含配方/原料/密钥），支持离线本地草稿队列、Markdown 复制兜底以及 GitHub Issue 预填或自建 `FEEDBACK_ENDPOINT` 上报。
- **GitHub Issue 模板**：新增 Bug 报告、功能建议与公开数据提交表单模板。

### Changed
- **底部主导航收敛**：主导航精简为「配方 / 图谱 / 原料」三个一级 Tab，配方详情、配方/SOP 编辑器与 Pre-batch 备料面板统一纳入二级详情栈，消除空态跳转。
- **CI 环境同步**：工作流 Node.js 升级至 24 并在 `pnpm-workspace.yaml` 中允许 `esbuild` postinstall，对齐 `pnpm@11.28.5`。

### Fixed
- **Gradle 构建脚本顺序**：调整 `apps/mobile/android/settings.gradle` 中 `def isWindows` / `def nodeCmd` 声明至 `plugins {}` 之后，修复 Gradle 8.10.2 `pluginManagement {} must appear before any other statements` 编译失败问题。

### Release Artifact
- 文件名：`LiquidEngine-0.2.10.apk`
- 大小：33.74 MB
- SHA256：`C8AE4112728A7E9D9C7D5C881D80DB340D00155E4646252F81D35EC7C7D1A151`
- 签名：APK Signature Scheme v2 验签通过

## [v0.1.0] - 2026-12-12

- 初始开源版本发布，解耦 JSON 种子库与 CI 质量门禁。
