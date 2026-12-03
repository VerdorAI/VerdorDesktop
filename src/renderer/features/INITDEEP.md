<!-- init-deep:synced@ba89e3b -->

# features · 知识索引

## 概述

`VerdorDesktop` 渲染进程的业务特性模块层（FSD `features` 边界），按垂直领域组织界面交互：连接引导、对话时间线、行内编辑器与模型选择、HITL 审批、虚拟项目库、右侧多模态工作台、终端、链接预览、插件、工作区检视器、设置与桌面宠物。

## 目录结构

```text
src/renderer/features/
├── connection/           # 节点连接向导、LocalDaemonCard 与 WelcomeOnboardingSplit
├── sidebar/              # 会话/项目导航侧栏与置顶规则
├── chat-timeline/        # 对话时间线消息流、工具调用卡片与子会话呈现
├── composer/             # 行内输入编辑器、@mention 补全、Model/Provider 弹窗
├── approval/             # 跨端 HITL 工具权限审批交互
├── project-library/      # 已登记仓库与虚拟项目挂载管理 UI
├── right-side/           # 右侧 Sheet/Tab 工作台（看板、浏览器、文件、Git、终端、插件）
├── terminal/             # xterm.js + WebGL 交互终端面板
├── link-preview/         # 链接悬停卡片（对齐 LinkCard 契约）
├── plugins/              # 插件视图（SDUI / Iframe）与授权管理 UI
├── workspace-inspector/  # 全屏工作区检查器（变更 diff / Worktree / 检查点）
├── harness-config/       # SettingsPage（项目、Harness 开关、模型与诊断）
└── pet/                  # 桌面宠物特性面板（受能力矩阵 canFloatPetWindow 门控）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改冷启动引导或节点连接页 | `connection/` | `ConnectionPage.tsx`、`WelcomeOnboardingSplit.tsx` |
| 调整输入框、模型或 Provider 选择 | `composer/` | `ComposerToolbar.tsx`、`ModelConfigPopover.tsx` |
| 修改时间线渲染或 Markdown/图表 | `chat-timeline/` | 依托 `streamdown` 与 `pele` |
| 调整右侧工作台多页签或浏览器槽 | `right-side/` | 对接 `../stores/INITDEEP.md` 的 `browser.store` 与 `workspace.store` |
| 修改 Harness 开关或系统设置页 | `harness-config/` | `SettingsPage.tsx` |

## 约定

- Feature 模块之间保持垂直内聚，跨 Feature 共享状态通过 `../stores/` 与 `../entities/` 协调，避免 Feature 间网状互引；
- 桌面专属功能（如原生浮窗宠物、目录选择、原生浏览器槽位）必须先查询 `../platform/INITDEEP.md` 提供的能力矩阵，再渲染交互或降级提示；
- 高频状态订阅（如流式消息输出、光标与滚动）应精确选择 Zustand 原子字段，避免整棵时间线无效重渲染。

## 反模式

- 在 `features/` 内直接调用 `window.verdor` 或引入 Electron/Node 模块；
- 把全局持久状态硬塞进局部 React `useState` 导致路由切换后状态丢失。

## 调试路径

1. **某面板在纯 Web 下报错** → 检查是否遗漏 `getPlatformCapabilities()` 条件门控；
2. **界面交互回归验证** → 在 `VerdorDesktop` 根目录运行 `pnpm test` 对应 `tests/unit/renderer/*.test.ts`。
