# 架构风险治理 · 基线快照

> 对应《Liquid Engine 架构风险治理与实施计划书（Antigravity 执行版）》Day 0。
> 后续每个治理任务（T0-1 … T3-3）合并前的门禁结果应与本基线对比，确保零回归。

- **基线提交**：`57c4628`（v0.3.0 / versionCode 13），Git 标签 `governance-baseline`
- **工具链**：Node v22.24.0 · pnpm 11.28.5 · JDK 17
- **记录日期**：2026-12-13

## 门禁结果（8/8 通过）

| # | 门禁 | 结果 | 关键输出 |
|---|---|---|---|
| 1 | `pnpm verify:engine` | ✅ | 29/29 个 `packages/core/src` 文件为纯 TS |
| 2 | `pnpm typecheck` | ✅ | 全工作区严格模式零错误 |
| 3 | `pnpm lint` | ✅ | — |
| 4 | `pnpm test` | ✅ | 25 套件 / 502 用例；9 套件 / 108 用例 |
| 5 | `pnpm verify:ui` | ✅ | — |
| 6 | `pnpm validate:data` | ✅ | Data validation PASSED |
| 7 | `pnpm verify:hygiene` | ✅ | 0 处敏感路径 / 密码 / Token |
| + | `pnpm exec tsx scripts/verify-transfer-safety.ts` | ✅ | 8/8 transfer 探针 |

## 治理任务看板

| 任务 | 状态 | 分支 | PR |
|---|---|---|---|
| T0-1a transfer 白名单与防泄密测试 | ✅ 已合入集成分支（`1fee9f5`、`276e254`） | `feat/t0-1a-transfer-secret-guard` | — |
| T0-1b SecretStorage 与旧 Key 迁移 | ✅ 已合入集成分支（`eefc6ef`） | `feat/t0-1b-secure-api-key` | — |
| T0-3 锁定 Bare 原生工作流 | ✅ 已合入集成分支（`b138049`） | `docs/t0-3-lock-bare-workflow` | — |
| T0-2 Release Keystore 防呆 | ✅ 已合入集成分支（`a3c4a04`） | `fix/t0-2-release-keystore-guard` | — |
| T1-1 Android 冒烟 CI | ✅ 已合入集成分支（`13d3e6e`） | `ci/t1-1-android-smoke-and-deps` | — |
| T1-2 种子 ID 不可变契约 | ✅ 已合入集成分支（`e4a64fd`） | `feat/t1-2-seed-id-contract` | — |
| T1-3 transfer 迁移管道 | ✅ 已合入集成分支（`3d72925`） | `feat/t1-3-transfer-migration-pipeline` | — |
| T2-1 Storage Adapter | ✅ 已合入集成分支（`af86e2d`） | `refactor/t2-1-storage-adapter` | — |
| T2-2 MMKV + SQLite | ✅ 已合入集成分支（`9e3400f`，方案 A：`expo-sqlite@~15.1.4` FTS5 + SQLite KV + 可选 MMKV 壳） | `feat/t2-2-mmkv-sqlite-migration` | — |
| T3-1 非理想溶液边界 | 未排期 | — | — |
| T3-2 滚动快照与备份提醒 | 未排期 | — | — |
| T3-3 识酒 LLM 配置化 | 未排期 | — | — |
