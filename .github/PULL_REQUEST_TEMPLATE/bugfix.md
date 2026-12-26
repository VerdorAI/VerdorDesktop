**简体中文** · [English](./bugfix.en.md)

> **PR 协作政策提示**：当前阶段暂不接受外部 Pull Request；待软件主体完善开放 PR 后，外部贡献**仅接受 `Fix` 类型快速补丁 PR**（严禁夹带未经审定的新特性，详见 [CONTRIBUTING.md](../../CONTRIBUTING.md)）。

<!-- PR 标题请遵循：fix(<模块>): <缺陷修复简要描述>；标题与正文严禁包含任何 emoji -->

| 属性 | 说明 |
| ---- | ---- |
| 发布类型 | 缺陷修复 (fixbug) |
| 影响范围 | <!-- 缺陷波及的模块、接口或业务场景 --> |
| 兼容性 | 向后兼容 |
| 上线影响 | <!-- 紧急补丁 (Hotfix) / 常规合入随版发布 --> |
| 简要描述 | <!-- 一两句话概括修复的核心问题与根因 --> |

## 缺陷与根因（为什么改）

- 错误表现：<!-- 故障现象、报错日志或异常状态触发条件 -->
- 根本原因：<!-- 深入代码链路说明发生缺陷的真实根因，拒绝表面症状补丁 -->

## 修复实现

- <!-- 说明最小修复改动点、为什么该修法安全收敛且未引入额外副作用 -->

## 验证与边界

- 复现与回归测试：`pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm run build && pnpm exec vitest run tests/unit`（<!-- 补充复现步骤、新增自动化回归单测与通过证据 -->）
- 影响与部署边界：<!-- 对周边模块的影响评估；严格区分「代码合入基线」与「线上已生效」 -->

## 关联项

- 关联计划：part of #<!-- Plan Issue 编号；跨仓写 VerdorAI/<repo>#编号，如不适用可删除 -->
- 关联 Issue：Closes #<!-- 缺陷 Issue 编号；跨仓写 VerdorAI/<repo>#编号 -->
- 来源参考：<!-- 相关排查记录、报错来源或关联 commit permalink -->

## 提交前核查清单

- [ ] 严格遵守最小修复原则，未夹带无关重构、格式化噪音或未经审定的新特性
- [ ] 已从源头收敛根因（非表面症状补丁），并补充真实可靠的自动化回归验证
- [ ] 严格保持 `main`/`preload`/`shared`/`renderer` 四层隔离：`renderer` 走 `@/platform`，禁裸 `ipcRenderer`，`shared` 零 Node/Electron/DOM，禁手改 `src/shared/gen/`
- [ ] 通过 `pnpm run check:ui-sop`（UI/UX 文案、Token、层级与动效规则 A-I 零违规）与 `pnpm run check:i18n`（`zh-CN`/`en-US` 双语对称）
- [ ] Headless UI 统一 `@base-ui/react`（零 `@radix-ui/*`），动效统一 `motion/react` `m.*`，未擅自改动 `package.json` 引入未经评审的依赖（增改依赖、UI 规范或架构边界关联团队决策，须经维护团队评审）
- [ ] UI 改动已在明暗/双配色下复核；正文与提交零 emoji、无密钥或本机绝对路径
