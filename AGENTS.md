# Liquid Engine — Antigravity 全局工程总纲 (AGENTS.md)

## 1. 项目定位与技术栈

- **项目名称**：Liquid Engine（面向专业调酒师的安卓端配方库、原料库、风味搭配与现代工艺 SOP 研发工具）
- **核心技术栈**：TypeScript（严格模式）、Expo React Native + NativeWind (Tailwind CSS)、Zustand 状态层、本地持久化存储（Offline-First AsyncStorage / SQLite 事务提交）、Android 原生打包与 ADB 调试链路。
- **核心架构红线**：计算引擎层（`packages/core/src/**`）必须保持**纯 TypeScript 无 UI/DOM/原生 Bridge 依赖**，确保理化算法可独立进行单元测试与跨端复用。
- **Android 原生工程红线（Bare 模式）**：本仓库采用 Bare 原生工作流，`apps/mobile/android/` 为手工维护的唯一真源，**严禁执行 `expo prebuild`（含 `--clean`）**；所有原生改动必须同步登记到 [docs/NATIVE-CHANGES.md](./docs/NATIVE-CHANGES.md)。

## 2. 仓库目录与 Agent 写权限隔离边界

在多 Agent 并行开发时，严格遵守以下目录归属，严禁跨界修改文件：

| 目录路径 | 职责说明 | 归属 Agent 角色 | 触发规则文件 |
| --- | --- | --- | --- |
| `packages/types/src/**` `data/schema/**` `docs/` | 原料、配方、风味分子映射及 SOP 的类型契约与持久化结构 | **Contract Architect** (架构契约) | `.agent/rules/02-flavor-sop-schema.md` |
| `packages/core/src/**` `packages/state/src/**` `data/seeds/**` | ABV/Brix/酸度联动算法、乙醇-水收缩修正、Pre-batch 反推、风味搭配权重与絮凝拦截 | **Mixology Engine Dev** (调酒算法) | `.agent/rules/01-mixology-engine.md` |
| `apps/mobile/src/**` `apps/mobile/android/**` | 吧台 OLED 暗光交互界面、离线检索列表、SOP 分步执行器、原生屏幕常亮与震动反馈 | **Android UX Dev** (安卓吧台交互) | `.agent/rules/03-bar-ui-tailwind.md` `.agent/rules/04-android-native.md` |
| `packages/*/tests/**` `scripts/verify-*.{ts,cjs,py}` | 经典配方黄金误差测试集、纯度静态门禁、安全探针与 ADB 巡检脚本 | **QA & Verifier** (独立验收) | 独立会话执行，禁止修改业务源码 |

## 3. 多 Agent 协同标准流水线

1. **定契约（串行）**：新功能开发前，必须先由 `Contract Architect` 更新 `packages/types/src/` 中的接口类型并确保 TypeScript 编译通过。
2. **双线并行（并发）**：接口锁定后，`Mixology Engine Dev` 与 `Android UX Dev` 在各自目录边界内同步开发，UI 层仅消费 `@liquid/core` 与 `@liquid/state` 导出接口。
3. **独立验收（隔离上下文）**：开发完成后，开启**全新独立会话**调用验收工作流（`/verify-engine` 与 `/verify-android`），未通过数值精度或断网巡检不得合并。

## 4. 快捷工作流指令

- `/feature-split`：拆解新调酒功能需求并生成双线并行派单任务书
- `/verify-engine`：运行 ABV/Brix/Pre-batch 黄金测试集与算法边界校验
- `/verify-android`：执行构建检查、ADB 模拟器部署、断网模拟及暗光界面巡检

## 5. 质量门禁

合并与发布前必须全部通过以下 **8 道质量门禁**：

| 序号 | 命令 | 验收内容 |
| --- | --- | --- |
| 1 | `pnpm verify:engine` | 计算引擎纯度门禁（禁止 React/DOM/原生 Bridge 依赖） |
| 2 | `pnpm typecheck` | 全仓 TypeScript 严格模式类型检查 |
| 3 | `pnpm lint` | 移动端 ESLint 与 React Hooks 规范检查 |
| 4 | `pnpm test` | Core 黄金误差测试集与 State 离线持久化单测 |
| 5 | `pnpm verify:ui` | 移动端错误边界渲染验证 |
| 6 | `pnpm validate:data` | 公开 JSON 种子格式、Schema 与外键完整性校验 |
| 7 | `pnpm verify:hygiene` | 开源卫生门禁（拦截本机路径、硬编码密钥与敏感令牌） |
| 8 | `pnpm verify:transfer` | 导入导出（Transfer）数据安全与往返完整性校验 |
