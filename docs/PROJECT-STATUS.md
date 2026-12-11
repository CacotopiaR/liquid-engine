# LiquidEngine 工程结构与维护状态

> 本项目已完成开源标准化整理，采用 **pnpm Monorepo + 纯 TypeScript 引擎 + 公开标准化 JSON 种子库** 架构。构建指南详见 [BUILD-APK.md](./BUILD-APK.md)，数据录入规范详见 [DATA_SCHEMA.md](./DATA_SCHEMA.md)。

---

## 仓库目录总览

```text
liquid-engine/
├── .agent/                     # 多 Agent 协作规则与校验工作流
├── .github/workflows/          # GitHub Actions CI 自动质量守门
├── apps/
│   └── mobile/                 # Expo React Native 吧台端（OLED 暗光 UI + 原生防息屏/本地导出）
│       ├── android/            # 手工维护的 Android 原生工程（签名通过 keystore.properties 外置）
│       ├── assets/             # 应用图标与启动图
│       └── src/                # 页面、导航、主题、离线存储、识酒服务与 UI 组件
├── data/
│   ├── schema/                 # JSON Schema (2020-12) 数据契约定义
│   └── seeds/                  # 标准化 2 空格 JSON 公开种子库（原料、辅料、品牌、配方、SOP）
├── docs/                       # 构建手册、数据契约规范与项目状态文档
├── packages/
│   ├── types/                  # @liquid/types 共享领域模型（纯类型，零运行时依赖）
│   ├── core/                   # @liquid/core 纯 TS 调酒理化计算、Pre-batch、风味图谱与导入导出引擎
│   └── state/                  # @liquid/state Zustand 状态层与事务级离线持久化
└── scripts/                    # 校验脚本、APK 构建脚本与可选 LLM 辅助脚本
```

---

## 日常质量校验命令

```bash
pnpm typecheck          # 4 个 workspace 包严格 TypeScript 检查
pnpm verify:engine      # 计算引擎纯度门禁（禁止 React/DOM/Native 依赖）
pnpm test               # Core 黄金误差测试集 + State 持久化单测
pnpm lint               # React Hooks 与移动端代码规范检查
pnpm verify:ui          # 错误边界渲染验证
pnpm validate:data      # 公开 JSON 种子格式、Schema、标签与外键完整性校验
```
