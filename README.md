# Liquid Engine

[![CI](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11-orange.svg)](https://pnpm.io/)

面向专业调酒师与酒吧研发实验室的 **离线优先（Offline-First）** 鸡尾酒研发引擎与 Android 吧台工作台 —— 集成**液态物理化学计算**、**商业级 Pre-batch 预调反推**、**78 芳香分子风味搭配图谱**与**现代调酒工艺 SOP 执行器**。

---

## 核心功能亮点

- **精确液态理化计算引擎（纯 TypeScript，黄金基准误差 ≤ ±0.1%）**
  - 按调制技法（Shake / Stir / Built / Carbonated / Blended / Custom）计入融水稀释率（Dilution Rate）；
  - 高酒精度配方自动应用**乙醇-水体积收缩修正**；
  - 严格基于各原料密度 $\rho$（g/ml）按**质量分数**加权计算糖度（°Bx）与可滴定酸度（TA % 柠檬酸当量），并输出糖酸比与苦度修正后的平衡诊断。
- **商业级 Pre-batch 预调与克重备料单**
  - 支持按**目标杯数**、**目标总产量（ml）**、**核心基酒整瓶数量（700ml / 750ml）**三种反推模式；
  - 显式拆出原液克重/体积、目标补水量与过滤挂壁损耗余量，支持一键导出 CSV 备料单。
- **78 分子风味图谱与感官冲突拦截**
  - 内置 **546 条公开原料**（39 基础原料 + 87 辅料/添加剂 + 420 商业品牌酒款）、78 个中英芳香分子标签与 126 条经典风味原型配对；
  - **强制絮凝安全预警**：高酸度原料（`pH < 3.8` 或 `TA > 1.5%`）与未澄清乳制品/高蛋白植物奶同杯时自动触发 `curdlingRisk` 警报，标注奶洗澄清（Milk Wash）后自动解除。
- **现代调酒工艺 SOP & 吧台暗光交互（Android）**
  - OLED 低眩光暗色主题（支持亮暗一键切换）、48dp+ 湿手盲操热区、`tabular-nums` 等宽数值；
  - 进入 SOP 执行与 Pre-batch 称重页自动激活安卓原生 `FLAG_KEEP_SCREEN_ON` 屏幕常亮与震动反馈；
  - 全部数据本地事务级持久化（AsyncStorage `multiSet`），支持一键导出标准 `liquid-engine.transfer` v1 JSON 至手机 `Downloads/LiquidEngine/`，并支持可选拍照识酒（支持零 Key 公开库兜底或自填大模型 API Key）。

---

## 技术栈与 Monorepo 目录结构

- **核心语言**：TypeScript（`strict` 全量严格模式）
- **移动端**：Expo React Native + NativeWind (Tailwind CSS) + Zustand
- **工程管理**：pnpm Workspace (`nodeLinker: hoisted`) + Jest (`ts-jest`) + ESLint + GitHub Actions CI

```text
liquid-engine/
├── packages/
│   ├── types/                  # @liquid/types — 共享领域模型（纯类型，零运行时依赖）
│   ├── core/                   # @liquid/core  — 纯 TS 计算引擎（零 React / DOM / 原生依赖）
│   │   ├── src/physics/        # ABV、稀释率、乙醇-水收缩、质量分数 Brix/TA、平衡与絮凝判定
│   │   ├── src/batch/          # Pre-batch 反推、整瓶反推、克重备料单与 CSV 导出
│   │   ├── src/flavor/         # 分子风味图谱、桥接推荐、词典抽取与模糊搜索
│   │   ├── src/transfer/       # liquid-engine.transfer v1 无损合并导入导出
│   │   ├── src/data/           # 静态 JSON 种子加载器、78 分子标签库与配对知识库
│   │   └── tests/              # 含黄金误差基准测试集（verifyEngine.test.ts）
│   └── state/                  # @liquid/state — Zustand 状态层与事务级离线持久化
├── apps/
│   └── mobile/                 # @liquid/app   — Expo React Native 吧台端 & Android 原生工程
├── data/
│   ├── schema/                 # JSON Schema (Draft 2020-12) 数据契约
│   └── seeds/                  # 公开标准化 2 空格 JSON 种子库（原料、辅料、品牌、配方、SOP）
├── docs/                       # 数据录入规范（DATA_SCHEMA.md）与构建手册（BUILD-APK.md）
├── scripts/                    # 纯度门禁、数据校验、隐私守门与 Android 打包脚本
├── .agent/                     # 多 Agent 协作规范与自动化验收工作流
└── .github/workflows/ci.yml    # GitHub Actions 自动化质量守门
```

> 依赖方向严格单向：`@liquid/types ← @liquid/core ← @liquid/state ← @liquid/app`。

---

## 快速开始（本地开发）

### 环境要求

- Node.js `>= 22.13`（推荐 Node 24 LTS，满足 `pnpm@11` 运行要求）
- pnpm `>= 10`（推荐使用 `corepack enable` 自动对齐 `packageManager` 版本）

### 安装与验证

```bash
# 1. 克隆仓库（Windows 建议放在纯 ASCII 路径下，避免 Android Gradle 插件中文路径报错）
git clone https://github.com/CacotopiaR/liquid-engine.git
cd liquid-engine

# 2. 安装依赖
pnpm install

# 3. 运行全套质量守门（与 GitHub Actions CI 一致）
pnpm verify:engine        # 计算引擎纯度检查（确认 @liquid/core 无 React/DOM/Native 依赖）
pnpm typecheck            # 4 个包全量 TypeScript 严格检查
pnpm lint                 # React Hooks 与代码规范检查
pnpm test                 # 引擎黄金基准误差测试集 + 全量单元测试
pnpm verify:ui            # UI 错误边界渲染验证
pnpm validate:data        # 校验 data/seeds/ JSON 格式、Schema 与外键完整性
pnpm verify:hygiene       # 检查无本机绝对路径、硬编码密码或真实 Token

# 4. 启动移动端 / Web 预览
cd apps/mobile
pnpm start                # 或 pnpm web 在浏览器预览
```

---

## Android 离线 APK 打包指南

1. **配置环境变量**：安装 JDK 17 与 Android SDK（API 35 / build-tools 35.0.0 / NDK 26.1.10909125），设置 `JAVA_HOME` 与 `ANDROID_HOME`。
2. **配置 Release 签名（可选）**：
   ```bash
   cp apps/mobile/android/keystore.properties.example apps/mobile/android/keystore.properties
   ```
   填入你本地的 `.keystore` 路径与密码（已被 `.gitignore` 忽略，**严禁提交仓库**）。未配置时自动回退使用 `debug.keystore` 方便贡献者本地试编。
3. **执行打包**：
   - Windows 一键脚本（自动镜像至纯 ASCII 临时目录并校验版本号与签名）：
     ```powershell
     .\scripts\build-apk.ps1
     ```
   - 详细步骤与踩坑记录见 **[docs/BUILD-APK.md](./docs/BUILD-APK.md)**。

---

## 贡献公开数据与隔离个人私有配方

### 1. 通过 GitHub PR 贡献原料 / 配方 / SOP

所有公开基础原料、辅料、商业品牌、配方与现代工艺 SOP 均以 **2 空格格式化 UTF-8 JSON** 存放在 [`data/seeds/`](./data/seeds)，修改时无需触碰任何 TypeScript 代码：

- 详细字段规范、物理口径与 78 风味标签速查表见 **[docs/DATA_SCHEMA.md](./docs/DATA_SCHEMA.md)**；
- 分支策略、Conventional Commits 与 PR 检查清单见 **[CONTRIBUTING.md](./CONTRIBUTING.md)**；
- 修改后运行 `pnpm validate:data`（或 `pnpm validate:data -- --format` 自动格式化）即可通过全部 Schema 与外键校验。

### 2. 隔离门店/个人私有配方

- 本仓库**不追踪任何二进制 `.sqlite` / `.db` 文件**；
- 个人或门店私有酒单建议通过 App 内置导出功能保存为 `*.transfer.json`（自动导出至 `Downloads/LiquidEngine/`），存入独立的**私有仓库**或个人加密备份；
- 本机调试用的私有数据请放在 `data/private/`（已由 `.gitignore` 屏蔽），确保永不误推至公共仓库。

---

## 开源协议（License）

本项目全部源代码及 [`data/seeds/`](./data/seeds) 下的公开种子数据集均采用 **[MIT License](./LICENSE)** 开源。
