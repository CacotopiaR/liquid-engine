# Changelog

All notable changes to Liquid Engine are documented in this file.

## [v0.4.3] - 2026-12-15

Android APK (`versionCode 17`, `versionName 0.4.3`)

### Added
- **全量英文版本与语言设置 (`apps/mobile/src/i18n/` / `packages/core/src/settings/normalize.ts` / `SettingsScreen`)**：
  - 支持默认自动识别用户系统/浏览器环境语言（中文子标签解析为简体中文，其余环境默认英文），并可在「设置 → 语言 / Language」中即时切换「跟随系统 / 简体中文 / English」，持久化保存至 `liquid.settings.v1` 且向下兼容旧配置。
  - 全链路覆盖配方库、配方详情、配方编辑器、自制 SOP 编辑器与执行模式、Pre-batch 称重单与 CSV 导出、版本对比 Diff、风味图谱、原料库与详情、拍照识酒弹窗、导入导出、反馈与离线法律文档的英文展示。

### Changed
- **简化底部导航栏 (`App.tsx`)**：移除底部「设置」旁的独立日夜模式切换按钮，底栏仅保留 3 个主 Tab 与「设置 / Settings」，显示模式统一收敛至设置页管理。
- **日间模式护眼低眩光配色优化 (`apps/mobile/src/theme/palette.ts` 及全端组件)**：将原纯白高眩光亮色主题升级为暖纸白/亚麻低眩光色板（`bg #E8E3D9` / `surface #F3EFE7` / `accent #8B5610` / `ink #26231F`），所有文本与语义色均满足 WCAG AA `>= 4.5:1` 对比度，并清理全端组件中在日间模式偏亮或硬编码的暗色残留。

### Release Artifact
- 文件名：`LiquidEngine-0.4.3.apk`
- 大小：39.48 MB
- SHA256：`D5142ED5E4442CD2AC76E8856773A0BACC2BE4DD4AB37E149011DFDF6484E7F3`
- 签名：APK Signature Scheme v2 验签通过（证书 SHA-256 与 `v0.4.2` 一致，支持无损覆盖升级）

## [v0.4.2] - 2026-12-14

Android APK (`versionCode 16`, `versionName 0.4.2`)

### Added
- **工作台「设置（Settings）」模块 (`SettingsScreen` / `settingsStore` / `packages/types/src/settings.ts`)**：
  - **三态显示模式切换**：支持「跟随系统 / 暗色工作台（OLED）/ 浅色日间」三态切换，底栏保留「配方 / 图谱 / 原料」3 主 Tab + 一键主题切换 + `⚙ 设置` 入口，并自动兼容迁移存量 `liquid.themeMode.v1` 偏好至 `liquid.settings.v1`。
  - **人机交互（HMI）与吧台适配 (`hmiController` / `barNative`)**：支持屏幕常亮三策略（`auto` 仅 SOP/备料页常亮、`always` 前台全工作台常亮、`off` 省电关闭，退后台自动释放并补充 Web WakeLock 降级）、触觉震动总开关与试震预览、显示密度（紧凑 / 舒适 / 宽松）及四档字号缩放（92%–124%，严格保持触控热区 `>= 48dp` 与实时等宽数值校对条）。
  - **程序版本检测接口 (`versionCheck` / `packages/core/src/settings/semver.ts`)**：动态统一读取当前版本，调用 GitHub Releases API 执行纯 TS SemVer 2.0.0 比对，内置 ETag / 30 分钟节流缓存（`liquid.version-check-cache.v1`）、仓库域名白名单校验及离线/超时/403 限流安全降级。
  - **Bug 反馈与意见建议收敛复用 (`feedbackService` / `FeedbackScreen`)**：在设置页提供一键直达入口与离线草稿计数徽标，复用 6 字段严格白名单脱敏诊断、GitHub Issues 预填跳转与离线草稿/剪贴板兜底。
  - **离线使用协议、隐私政策与开源许可页 (`LegalDocumentScreen` / `legalDocuments`)**：全离线内置使用协议、隐私政策、MIT 许可原文及核心第三方开源组件声明，支持三标签切换、全文一键复制与安全跳转 GitHub 仓库。

### Changed
- **消除启动主题闪烁（FOUC）闭环 (`localStorage` / `ThemeProvider` / `App`)**：将 `useSettingsStore.hydrate()` 并行前置至 `bootstrapLocalLibrary()`，以 `ready && settingsHydrated` 双重门控解锁主界面，并在 Web 端引入渲染前同步预读与 `:root` CSS 变量/配色同步。

### Release Artifact
- 文件名：`LiquidEngine-0.4.2.apk`
- 大小：39.42 MB
- SHA256：`174FA64E8FF4D88BEB67E4C27216C2418070B9B537D3AE97B9AB7C36B56AF5AB`
- 签名：APK Signature Scheme v2 验签通过（证书 SHA-256 与 `v0.4.1` 一致，支持无损覆盖升级）

## [v0.4.1] - 2026-12-14

Android APK (`versionCode 15`, `versionName 0.4.1`)

### Performance
- **Android Release 启用 Hermes 字节码（HBC）预编译 (`scripts/build-apk.ps1` / `scripts/build-test-apk.ps1` / `scripts/verify-apk-content.py`)**：打包链路在 `expo export:embed` 后自动调用 `hermesc -emit-binary -O -w` 预编译 `index.android.bundle` 并校验 HBC 魔数头（`c61fbc03c103191f`），消除真机每次冷启动现场解析与编译数 MB 明文 JS 的主线程开销；同步升级 APK 内容校验脚本兼容 HBC UTF-16LE 字符串表。
- **Metro `inlineRequires`、首屏立即挂载与非首屏按需加载 (`apps/mobile/metro.config.js` / `App.tsx` / `safeArea.tsx` / `ThemeProvider.tsx`)**：启用 Metro `inlineRequires: true`；为 `SafeAreaProvider` 注入 `initialWindowMetrics` 并在根组件挂载首刻启动本地库初始化；7 个非首屏页面改为带引用缓存的按需加载；主题偏好等待存储适配器就绪后读取，消除冷启动抢跑旧 AsyncStorage 的冗余桥接 I/O。
- **核心风味抽取与品牌种子加载优化 (`packages/core/src/flavor/extractTags.ts` / `brandEntries.ts` / `brands.ts`)**：默认词典的英文短语索引、中文词条表与未覆盖词列表改为懒初始化复用（420 次调用耗时降低 ~90%）；拆分轻量 `getBrandSeedIds()`，常规冷启动仅比对 ID 差集，无新增内置品牌时跳过 420 条品牌对象构建与中文排序。
- **SQLite 启动快路径、分块批量写入与轻量快照摘要 (`packages/state/src/persistence/sqlite/` / `database.ts` / `liquidStore.ts`)**：
  - 按连接去重 schema 初始化并基于 `PRAGMA user_version` 跳过重复 DDL；
  - 常规冷启动 `seed()` 合并元信息查询、`schema_version >= 3` 时零扫描短路跳过全表迁移；
  - `snapshots` 表新增轻量 `summary_json` 列与 `listSnapshotSummaries()`（兼容老行自动回退 JSON1），冷启动不再跨桥读取并反序列化数 MB 全库快照载荷；
  - 首次安装与全量提交改为分块多行 `INSERT`（跨桥写入调用减少 98%）；
  - `useLiquidStore.bootstrap()` 合并为单次 `Promise.all` 并行拉取与单次原子 `set()` 提交，消除启动期级联重渲染。

### Release Artifact
- 文件名：`LiquidEngine-0.4.1.apk`
- 大小：39.39 MB
- SHA256：`D7CA8B40B6434595A3A0F21821C8A3D81AE7B2D11B5C39B11F543AD2969761A7`
- 签名：APK Signature Scheme v2 验签通过（证书 SHA-256 与 `v0.4.0` 一致，支持无损覆盖升级）

## [v0.4.0] - 2026-12-13

Android APK (`versionCode 14`, `versionName 0.4.0`)

### Added
- **SQLite FTS5 本地持久化与事务型启动迁移 (`SqliteDocumentRepositoryAdapter` / `SqliteKeyValueAdapter` / `bootstrapMigrator`)**：引入 `expo-sqlite@~15.1.4`，构建基于 SQLite FTS5 全文检索的原料/配方仓储与 KV 适配器，支持从历史 AsyncStorage 数据幂等、原子化迁移至 SQLite（附可选 `MmkvKeyValueAdapter` 壳与存储适配器 DI 抽象）。
- **本地滚动快照与外部备份提醒 (`snapshots` / `LibraryTransfer`)**：在 SQLite 与 KV 双端支持最多 7 份滚动本地快照（自动/手动/导入前/回滚前触发）与原子回滚；新增外部备份提醒横幅（按未备份变更次数与天数触发，支持 3 天延后静默）。
- **非理想溶液物理边界诊断与误差带披露 (`solutionBoundary` / `PhysicsAccuracyBanner`)**：针对乙醇-蔗糖-水三元体系、极端高酒精度/高糖度、非均相乳化/蛋白体系及密度异常场景输出分级误差带（ABV / Brix / 体积 / 质量）与工程校准建议，并在配方详情页与 Pre-batch 备料单中明确披露。
- **可配置化识酒 LLM 引擎与连通性自测 (`aiConfig` / `bottleLookup` / `BottleScanModal`)**：新增 9 个模型服务商预设（含 Gemini、OpenRouter 与免 Key 本地 Ollama），支持自定义端点 URL 安全校验、温度/清晰度/附加提示词等高级推理参数及结构化连通性探针（`200` / `401` / `404` 诊断且绝不泄漏密钥）。
- **API Key 安全隔离与 Transfer 防泄密白名单 (`secretStorage` / `transfer`)**：使用 `expo-secure-store@~14.0.1` 将 LLM API Key 移出明文 AsyncStorage 并完成旧 Key 幂等迁移；导入导出强制执行字段白名单与敏感键清洗，新增 `pnpm verify:transfer` 安全门禁。
- **Transfer 版本迁移管道与安全原料降级 (`migrate` / `resolveIngredient`)**：支持跨版本 Transfer JSON 幂等迁移，以及废弃原料自动重定向、缺失原料安全占位降级与环路保护。
- **种子 ID 不可变契约与 Android Debug 冒烟 CI (`seedContract` / `verify:seed-immutability` / `android-smoke.yml`)**：在 Schema 与校验脚本中强制种子 ID 不可变与废弃图谱完整性检验，并新增 GitHub Actions Android Debug APK（SDK 35 / NDK 26）冒烟构建工作流。

### Changed
- **锁定 Expo Bare 原生工作流 (`docs/NATIVE-CHANGES.md` / `AGENTS.md`)**：正式登记全部 `apps/mobile/android/` 手工原生改动并在 `apps/mobile/package.json` 拦截误执行 `expo prebuild`。
- **Release 签名硬防呆守卫 (`app/build.gradle` / `scripts/build-apk.ps1` / `docs/BUILD-APK.md`)**：移除 Release 构建静默回退 `debug.keystore` 行为，缺失发布签名配置直接中止构建；构建脚本新增 `apksigner` 验签、证书 SHA-256 指纹打印与预期指纹强校验。
- **存储抽象与依赖注入重构 (`packages/state/src/persistence/adapters.ts`)**：将主题、草稿与非敏感配置统一经由 `KeyValueStorageAdapter` / `DocumentRepositoryAdapter` 注入，彻底解耦底层存储实现。

### Release Artifact
- 文件名：`LiquidEngine-0.4.0.apk`
- 大小：38.41 MB
- SHA256：`4A32A5A5FBF68ED6045B24F2034DB5B654D97238827ED239B46A82324AF5FFBF`
- 签名：APK Signature Scheme v2 验签通过（证书 SHA-256 与 `v0.3.0` 一致，支持无损覆盖升级）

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
