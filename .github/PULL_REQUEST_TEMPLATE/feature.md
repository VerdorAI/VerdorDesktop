**简体中文** · [English](./feature.en.md)

> **PR 协作政策提示**：当前阶段暂不接受外部 Pull Request；未来开放 PR 后亦**不接受直接提交外部 Feature PR**（请先提交 Feature Issue 经审定决策后再立项开发）。本模板供核心维护团队及经审定立项的特性分支使用（详见 [CONTRIBUTING.md](../../CONTRIBUTING.md)）。

<!-- PR 标题请遵循：feat(<模块>): <特性一句话描述>；标题与正文严禁包含任何 emoji -->

| 属性 | 说明 |
| ---- | ---- |
| 发布类型 | 特性发布 (feature) |
| 影响范围 | <!-- 涉及的核心模块、组件或服务接口 --> |
| 兼容性 | <!-- 向后兼容 / 破坏性变更 (BREAKING CHANGE 说明) --> |
| 上线影响 | <!-- 纯代码合入 / 平滑发布 / 需停服更新与环境迁移 --> |
| 简要描述 | <!-- 一两句话概括交付的核心能力与业务价值 --> |

## 为什么改

<!-- 说明当前业务或架构缺口、已审定的 Issue 决策背景，以及本特性交付带来的核心收益与权衡（Trade-off，如过渡实现或新增前置依赖） -->

## 改动内容

- <!-- 按模块或职责归纳具体交付的功能、接口契约与关键实现边界，避免文件级流水账 -->

## 验证与边界

- 自动化与本地核验：`pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm run build && pnpm exec vitest run tests/unit`（<!-- 补充实际通过证据或联调断言 -->）
- 部署与依赖：<!-- 新增环境变量、依赖版本变化或迁移前置条件；严格区分「代码合入基线」与「环境已部署生效」 -->
- 请重点确认（可选）：<!-- 1-2 个需评审者把关的接口边界、状态迁移或合入顺序问题 -->

## 关联项

- 关联计划：part of #<!-- Plan Issue 编号；跨仓写 VerdorAI/<repo>#编号，如不适用可删除 -->
- 关联 Issue：Closes #<!-- 已审定的 Feature Issue 编号；跨仓写 VerdorAI/<repo>#编号 -->
- 评审与决策依据：<!-- 附已审定的公开 Issue / 讨论链接；若涉及架构边界、协议契约、新增依赖或交互规范调整，关联团队决策，须经核心维护团队评审 -->

## 提交前核查清单

- [ ] 特性代码、配套自动化测试与相关文档/索引变更齐全，无关闭态或过度 Mock 冒充真实回归验收
- [ ] 如涉及破坏性契约变更，已明确标注 `BREAKING CHANGE` 与迁移路径
- [ ] 严格保持 `main`/`preload`/`shared`/`renderer` 四层隔离：`renderer` 走 `@/platform`，禁裸 `ipcRenderer`，`shared` 零 Node/Electron/DOM，禁手改 `src/shared/gen/`
- [ ] 通过 `pnpm run check:ui-sop`（UI/UX 文案、Token、层级与动效规则 A-I 零违规）与 `pnpm run check:i18n`（`zh-CN`/`en-US` 双语对称）
- [ ] Headless UI 统一 `@base-ui/react`（零 `@radix-ui/*`），动效统一 `motion/react` `m.*`，未擅自改动 `package.json` 引入未经评审的依赖（增改依赖、UI 规范或架构边界关联团队决策，须经维护团队评审）
- [ ] UI 改动已在明暗/双配色下复核；正文与提交零 emoji、无密钥或本机绝对路径
