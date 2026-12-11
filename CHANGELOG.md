# Changelog

All notable changes to Liquid Engine are documented in this file.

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
