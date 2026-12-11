## 变更概述

<!-- 请简述本次 PR 解决的问题、新增的功能或补充的原料/配方数据 -->

## 变更类型

- [ ] `feat`: 新功能
- [ ] `fix`: Bug 修复
- [ ] `data`: 原料 / 品牌 / 配方 / SOP 种子数据变更（`data/seeds/`）
- [ ] `docs`: 文档更新
- [ ] `refactor` / `chore`: 重构或工程配置

## 自检清单

- [ ] `pnpm verify:engine` 通过（未破坏 `@liquid/core` 纯 TypeScript 红线）
- [ ] `pnpm typecheck` 通过（4 个包零类型错误）
- [ ] `pnpm test` 通过（含黄金基准误差测试集）
- [ ] `pnpm validate:data` 通过（JSON 2 空格 UTF-8 无 BOM、Schema 与外键合法）
- [ ] `pnpm verify:hygiene` 通过（不含任何本机路径、密钥、密码或私人隐私）
