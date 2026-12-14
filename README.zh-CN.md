# Liquid Engine

[![CI](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml)
[![Android Smoke](https://github.com/CacotopiaR/liquid-engine/actions/workflows/android-smoke.yml/badge.svg)](https://github.com/CacotopiaR/liquid-engine/actions/workflows/android-smoke.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11-orange.svg)](https://pnpm.io/)

[English](./README.md) | **简体中文**

面向专业调酒师与酒吧研发实验室的 **离线优先（Offline-First）** 鸡尾酒研发引擎与 Android 吧台工作台 —— 集成**液态物理化学计算**、**商业级 Pre-batch 预调反推**、**78 芳香分子风味搭配图谱**、**配方变体对比**与**现代调酒工艺 SOP 执行器**。

---

## 核心功能亮点

- **精确液态理化计算引擎（纯 TypeScript，黄金基准误差 ≤ ±0.1%）**
  - 按调制技法（`Shake` / `Stir` / `Built` / `Carbonated` / `Blended` / `Custom`）计入融水稀释率（Dilution Rate）；
  - 高酒精度配方自动应用**乙醇-水体积收缩修正**；
  - 严格基于各原料密度 `ρ`（g/ml）按**质量分数**加权计算糖度（°Bx）与可滴定酸度（TA % 柠檬酸当量），并输出糖酸比与苦度修正后的平衡诊断；
  - **非理想溶液物理边界诊断**：针对乙醇-蔗糖-水三元体系、极端高酒精度/高糖度、非均相乳化/蛋白体系及密度异常场景输出分级误差带（ABV / Brix / 体积 / 质量）与工程校准建议。
- **商业级 Pre-batch 预调与克重备料单**
  - 支持按**目标杯数**、**目标总产量（ml）**、**核心基酒整瓶数量（700ml / 750ml）**三种反推模式；
  - 显式拆出原液克重/体积、目标补水量与过滤挂壁损耗余量，支持一键导出 CSV 备料单。
- **78 分子风味图谱、专业原料分类与感官冲突拦截**
  - 内置 **546 条公开原料**（39 基础原料 + 87 辅料/添加剂 + 420 商业品牌酒款），按 **9 大专业一级类目 / 52 个细分子类**组织，并配套 **78 个中英芳香分子标签**与 **126 条经典风味原型配对**；
  - **强制絮凝安全预警**：高酸度原料（`pH < 3.8` 或 `TA > 1.5%`）与未澄清乳制品/高蛋白植物奶同杯时自动触发 `curdlingRisk` 警报，标注奶洗澄清（Milk Wash）后自动解除。
- **配方变体、视觉预览与现代工艺 SOP 吧台工作台（Android / Web）**
  - **一等配方变体与理化对比**：支持派生配方家族分支，逐项对比配料差异与 ABV / Brix / 酸度 / pH 差值；
  - **参数化 SVG 酒杯缩略图**：基于酒体颜色、浑浊度、冰块形态、杯型与装饰物本地实时生成矢量酒杯预览，零外部图片依赖；
  - **全量中英双语与吧台人机交互（HMI）**：内置简体中文与英文界面（默认跟随系统语言，可在「设置」中随时切换），提供 OLED 低眩光暗色模式与暖纸白护眼日间模式、`≥ 48dp` 湿手盲操热区、`tabular-nums` 等宽数值、可配置安卓原生 `FLAG_KEEP_SCREEN_ON` 屏幕常亮策略（`auto` / `always` / `off`）、触觉震动、显示密度与四档字号缩放；
  - **离线优先 SQLite FTS5 存储与安全导入导出**：支持本地全文检索与事务级持久化、最多 7 份滚动本地快照与原子回滚、`expo-secure-store` 密钥安全隔离，以及带跨版本迁移与敏感键清洗的标准 `liquid-engine.transfer` v3 JSON 导入导出（导出至 `Downloads/LiquidEngine/`）；
  - **可选拍照识酒引擎**：支持零 Key 公开库本地兜底，并内置 9 个可配置模型服务商预设（含 Gemini、OpenRouter 与免 Key 本地 Ollama）及连通性自测。

---

## 技术栈与 Monorepo 目录结构

- **核心语言**：TypeScript（`strict` 全量严格模式）
- **移动端与 Web**：Expo React Native（Bare Android 原生工作流 + Hermes 字节码预编译）+ NativeWind (Tailwind CSS) + Zustand + `expo-sqlite` (FTS5) + `expo-secure-store`
- **工程管理与 CI**：pnpm Workspace (`nodeLinker: hoisted`) + Jest (`ts-jest`) + ESLint + GitHub Actions CI（质量门禁 + Android Debug APK 冒烟构建）

```text
liquid-engine/
├── packages/
│   ├── types/                  # @liquid/types — 共享领域模型（纯类型，零运行时依赖）
│   ├── core/                   # @liquid/core  — 纯 TS 计算引擎（零 React / DOM / 原生依赖）
│   │   ├── src/physics/        # ABV、稀释率、乙醇-水收缩、质量分数 Brix/TA、非理想边界与絮凝判定
│   │   ├── src/batch/          # Pre-batch 反推、整瓶反推、克重备料单与 CSV 导出
│   │   ├── src/flavor/         # 分子风味图谱、桥接推荐、词典抽取与模糊搜索
│   │   ├── src/diff/           # 配方变体配料与理化差值对比
│   │   ├── src/variants/       # 一等配方分支派生与家族分组
│   │   ├── src/taxonomy/       # 9 大专业一级类目 / 52 个细分子类原料分类体系
│   │   ├── src/visual/         # 参数化 SVG 鸡尾酒杯缩略图模型
│   │   ├── src/transfer/       # liquid-engine.transfer v3 无损导入导出、跨版本迁移与防泄密清洗
│   │   ├── src/scan/           # 可配置拍照识酒与大模型服务商预设
│   │   ├── src/settings/       # 语言归一化、HMI 默认配置与 SemVer 版本比对
│   │   ├── src/data/           # 静态 JSON 种子加载器、78 分子标签库、126 配对库与种子不可变契约
│   │   └── tests/              # 单元测试与黄金误差基准测试集（verifyEngine.test.ts）
│   └── state/                  # @liquid/state — Zustand 状态层、DAL、SQLite FTS5 适配器与滚动快照
├── apps/
│   └── mobile/                 # @liquid/app   — Expo React Native 吧台工作台 & 手工维护的 Android 原生工程
├── data/
│   ├── schema/                 # JSON Schema (Draft 2020-12) 数据契约
│   └── seeds/                  # 公开标准化 2 空格 JSON 种子库（原料、辅料、品牌、配方、SOP）
├── docs/                       # 数据录入规范（DATA_SCHEMA.md）、构建手册（BUILD-APK.md）与原生改动登记（NATIVE-CHANGES.md）
├── scripts/                    # 纯度门禁、数据校验、不可变契约、安全与隐私守门、Android 打包脚本
├── .agent/                     # 多 Agent 协作规范与自动化验收工作流
└── .github/workflows/          # GitHub Actions 质量守门（ci.yml）与 Android Debug 冒烟构建（android-smoke.yml）
```

> 依赖方向严格单向：`@liquid/types ← @liquid/core ← @liquid/state ← @liquid/app`。

---

## 快速开始（本地开发）

### 环境要求

- Node.js `>= 22.13`（推荐 Node 22/24 LTS，满足 `pnpm@11` 运行要求）
- pnpm `>= 10`（推荐使用 `corepack enable` 自动对齐仓库 `packageManager` 版本）

### 安装与验证

```bash
# 1. 克隆仓库（Windows 建议放在纯 ASCII 路径下，避免 Android Gradle 插件中文路径报错）
git clone https://github.com/CacotopiaR/liquid-engine.git
cd liquid-engine

# 2. 安装依赖
pnpm install

# 3. 运行全套质量守门（与 GitHub Actions CI 一致）
pnpm verify:engine            # 计算引擎纯度检查（确认 @liquid/core 无 React/DOM/Native 依赖）
pnpm typecheck                # 全仓所有包 TypeScript 严格模式检查
pnpm lint                     # 移动端 ESLint 与 React Hooks 规范检查
pnpm test                     # 引擎黄金基准误差测试集（<= +-0.1%）+ 全量单元测试
pnpm verify:ui                # UI 错误边界渲染验证
pnpm verify:transfer          # Transfer JSON 防泄密清洗与往返完整性校验
pnpm validate:data            # 校验 data/seeds/ JSON 格式、Schema 与外键完整性
pnpm verify:seed-immutability # 校验公开种子 ID 不可变与废弃图谱完整性
pnpm verify:hygiene           # 检查无本机绝对路径、硬编码密码或真实 Token

# 4. 启动移动端 / Web 预览
cd apps/mobile
pnpm start                    # 或 pnpm web 在浏览器预览
```

---

## Android 离线 APK 打包指南

> **Expo Bare 原生工作流**：`apps/mobile/android/` 为手工维护的唯一真源，**严禁执行 `expo prebuild`（含 `--clean`）**；所有原生改动须同步登记至 **[docs/NATIVE-CHANGES.md](./docs/NATIVE-CHANGES.md)**。

1. **配置环境变量**：安装 JDK 17 与 Android SDK（`platforms;android-35`、`build-tools;35.0.0`、`ndk;26.1.10909125`、`cmake;3.22.1`），并设置 `JAVA_HOME` 与 `ANDROID_HOME`。
2. **配置 Release 签名（`-Mode Release` 必填）**：
   ```bash
   cp apps/mobile/android/keystore.properties.example apps/mobile/android/keystore.properties
   ```
   填入本地 `.keystore` 路径与密码（已被 `.gitignore` 忽略，**严禁提交仓库**）。正式发布构建缺失签名配置会直接中止报错；本地调试请使用 `-Mode Debug`，开源贡献者如需构建独立测试包可显式传入 `-Mode Release -AllowDebugSigning`（切勿覆盖安装至正式门店设备）。
3. **执行打包**（内置 Hermes 字节码预编译与 `apksigner` 证书 SHA-256 指纹验签）：
   ```powershell
   # 正式发布构建（需已配置 keystore.properties）
   .\scripts\build-apk.ps1

   # 本地调试构建（无需 Release Keystore）
   .\scripts\build-apk.ps1 -Mode Debug
   ```
   - 产物默认输出至 `dist/LiquidEngine-<version>.apk`（Debug 模式带 `-debug` 后缀）。
   - 完整步骤、命令行 SDK 安装与 Windows 踩坑记录见 **[docs/BUILD-APK.md](./docs/BUILD-APK.md)**。

---

## 贡献公开数据与隔离个人私有配方

### 1. 通过 GitHub PR 贡献原料 / 配方 / SOP

所有公开基础原料、辅料、商业品牌、配方与现代工艺 SOP 均以 **2 空格格式化 UTF-8 JSON** 存放在 [`data/seeds/`](./data/seeds)，修改时无需触碰任何 TypeScript 代码：

- 详细字段规范、物理口径与 78 风味标签速查表见 **[docs/DATA_SCHEMA.md](./docs/DATA_SCHEMA.md)**；
- 分支策略、Conventional Commits 与 PR 检查清单见 **[CONTRIBUTING.md](./CONTRIBUTING.md)**；
- 修改后运行 `pnpm validate:data -- --format` 与 `pnpm verify:seed-immutability`，即可完成自动格式化并验证 Schema、外键与种子 ID 不可变契约。

### 2. 隔离门店/个人私有配方

- 本仓库**不追踪任何二进制 `.sqlite` / `.db` 文件**；
- 个人或门店私有酒单建议通过 App 内置导出功能保存为 `*.transfer.json`（Android 端自动导出至 `Downloads/LiquidEngine/`），存入独立的**私有仓库**或个人加密备份；
- 本机调试用的私有数据请放在 `data/private/`（已由 `.gitignore` 屏蔽），确保永不误推至公共仓库。

---

## 开源协议（License）

本项目全部源代码及 [`data/seeds/`](./data/seeds) 下的公开种子数据集均采用 **[MIT License](./LICENSE)** 开源。
