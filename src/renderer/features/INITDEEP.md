<!-- init-deep:synced@0315bd3 -->

# features · 知识索引

## 概述

`VerdorDesktop` 渲染进程的 14 个垂直业务特性模块层（FSD `features` 边界），按垂直领域组织界面交互：连接引导与 Hub 防篡改弹窗、对话时间线、行内富文本编辑器与模型选型、HITL 审批与队列、虚拟项目库、右侧双全高/分屏工作台、终端、链接预览、插件沙盒、工作区检查器、全 8 域设置中心与 Harness 配置。

## 目录结构

```text
src/renderer/features/
├── approval/             # 工具权限审批、AskUserQuestionCard、AuthGuideCard、ElicitationDock 与 LocalQueueBar
├── chat-timeline/        # 无气泡对话时间轴、流式正文、工具折叠、实时状态条与计划托盘
├── composer/             # 行内 contentEditable 编辑器（@/#// 三路触发器）、附件、模型/Provider/权限浮层
├── connection/           # 节点连接向导、LocalDaemonCard、RemoteNodeCard、HubAccountCard 与 WelcomeOnboardingSplit
├── harness-config/       # SettingsPage（旧路由兼容页）、HarnessIsolationPanel、HarnessMatrixDrawer 与 L3 DiagnosticsModal
├── hub/                  # VerdorHub 公钥防篡改对比弹窗（PubKeyMismatchDialog）与展示辅助
├── link-preview/         # 会话链接五路路由、三段式行内 Label（绛梅紫棠插件胶囊 + 0ms 直开插件 Sheet）、FileHoverCard/ImageHoverCard 与 LRU 缓存
├── plugins/              # 插件面板承载（PluginIframeHost / sdui/ 五段式视图与切片缓存 + 10 项开放代码审阅与无框原语）、PluginTrustCard 与外部插件导入
├── project-library/      # 已登记仓库管理、ProjectMountCapsule 与分支/工作区命令弹窗
├── right-side/           # 右侧悬浮协作栈（board/ 实况看板含拖拽双向状态登记、browser/ 浏览、files/ 文件树、git/ 变更、terminal、keepAlive 插件槽位与 :rail 两栏语境轨）
├── settings/             # 居中悬浮设置大卡片 V2（SettingsModal）、4 组 10 域配置分段（sections/）、可视化预览组件与上下文设备胶囊
├── sidebar/              # 悬浮侧栏、SidebarHoverPeek、ProjectTree、EditSessionModal、标签体系与节点切换器
├── terminal/             # xterm.js + WebGL 保活交互终端面板与多端视口接管栏
└── workspace-inspector/  # 全屏工作区检查器（GitChangesTab / WorktreesTab / CheckpointsTab）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改冷启动引导或节点连接向导 | `connection/` | `ConnectionPage.tsx`、`WelcomeOnboardingSplit.tsx`、`HubAccountCard.tsx` |
| 调整输入框、行内芯片或模型/Provider 选型 | `composer/` | `InlineRichEditor.tsx`、`ProviderSelectorPopover.tsx`、`ModelConfigPopover.tsx`、`PermissionModePopover.tsx` |
| 修改时间线渲染或计划托盘 | `chat-timeline/` | `ChatTimeline.tsx`、`ActivityTimeline.tsx`、`FlowTimelineBlockView.tsx`、`FloatingPlanPill.tsx` |
| 调整工具审批、问卷卡片或本地待发队列 | `approval/` | `ApprovalDock.tsx`、`AskUserQuestionCard.tsx`、`ElicitationDock.tsx`、`LocalQueueBar.tsx` |
| 调整右侧工作台多页签、Sheet 或悬浮看板 | `right-side/` | 含 `board/`、`browser/`、`files/`、`git/` 子目录，对接 `../stores/INITDEEP.md` |
| 修改居中设置大卡片或全 10 域配置项 | `settings/` | `SettingsModal.tsx`、`searchIndex.ts`、`sections/*.tsx` 与 `components/*.tsx` |
| 调整侧栏置顶、标签编辑或 HoverCard | `sidebar/` | `ProjectTree.tsx`、`EditSessionModal.tsx`、`tagRegistry.ts`、`SessionDetailHoverCard.tsx` |
| 调整插件沙盒、开放 SDUI 原语或外部导入 | `plugins/` | `PluginIframeHost.tsx`、`PluginPaneContent.tsx`、`sdui/primitives/`（`file_tree` / `diff_viewer` / `git_graph` / `file_preview` 等 10 项原语）、`ExternalPluginImportDialog.tsx` |

## 约定

- **单入口导出与垂直隔离**：跨模块引用必须走对应 Feature 的 `index.ts` 统一出口，禁止穿透内部辅助文件；跨 Feature 共享状态统一通过 `../stores/` 与 `../entities/` 协调，避免 Feature 间网状互引；
- **宿主能力门控**：桌面专属功能（本地探活、临时边车、目录选择、原生浏览器槽位、`local-fonts` 静默枚举）必须先查询 `../platform/INITDEEP.md` 的 `getPlatformCapabilities()`，再渲染交互或降级提示；
- **L0–L2 文案与视觉门禁**：用户可见界面严禁出现工程黑话或 Spec-Speak（底层排障信息统一下沉至 `harness-config/DiagnosticsModal.tsx` 等 L3 诊断视图），严格遵守 `scripts/check-ui-sop.mjs`；
- **高频订阅原子化**：订阅流式消息输出、时间钟与侧栏拖拽几何时，须精确选择 Zustand 原子字段，避免整棵时间线无效重渲染。

## 反模式

- 在 `features/` 内直接访问 `window.verdor` 或引入 Electron / Node 模块；
- 绕过 Feature `index.ts` 直接导入内部子文件（如 `RightSideCardHeader.tsx`、`projectTreeHelpers.ts`）；
- 把全局持久状态硬塞进局部 React `useState` 导致路由或会话切换后状态丢失。

## 调试路径

1. **某面板在纯 Web 下报错** → 检查是否遗漏 `getPlatformCapabilities()` 条件门控；
2. **UI 规范门禁失败** → 运行 `pnpm run check:ui-sop` 检查禁用工程词、硬编码 Hex、Z-index 与圆角阶梯；
3. **界面交互回归验证** → 在 `VerdorDesktop` 根目录运行 `pnpm test` 对应 `tests/unit/renderer/*.test.{ts,tsx}`。
