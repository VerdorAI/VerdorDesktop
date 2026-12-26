<!-- init-deep:synced@f703a5ea -->

# features · 知识索引

## 概述

`VerdorDesktop` 渲染进程的 20 个垂直业务特性模块层（FSD `features` 边界），按垂直业务域组织桌面与 Web 工作台交互：连接引导与深链协调、Hub 公钥防篡改、对话时间线与子代理视图、富文本输入舱与电脑/浏览器控制檐栏、审批与队列、归档箱、产物画布、自动化管理、插件市场、项目板块与项目库、右侧五大协作面板与产物查看器、全局设置大卡片、悬浮侧栏、保活终端、用量画布、链接预览及工作区检查器。

## 目录结构

```text
src/renderer/features/
├── approval/             # 工具权限审批、AskUserQuestionCard、AuthGuideCard、ElicitationDock、LocalQueueBar 与 PendingFirstTurnDock
├── archive/              # 归档箱列表、确认弹窗与只读快照横幅（无 index.ts，按具体组件/辅助模块导入）
├── artifacts/            # 全局「产物」画布（ArtifactsCanvas）与侧栏目录（ArtifactsSidebarPanel）
├── automation/           # 常驻自动化计划画布（AutomationCanvas）、侧栏、新建/编辑表单、运行历史与 Webhook 密钥弹窗
├── chat-timeline/        # 无气泡对话时间轴（SessionChatPage / ChatTimeline / ActivityTimeline / FlowTimelineViewport / SubagentConversationView / FloatingPlanPill / WorkRimBar / SessionRecapBar / RepoRenameProposal）
├── composer/             # 行内 contentEditable 编辑器（@/#// 触发器）、附件、模型/服务商/权限浮层、会话上下文卡片与 Browser/Computer/ModelSwitch DockedRim
├── connection/           # 节点连接向导（ConnectionPage / WelcomeOnboardingSplit / LaunchSplash / DaemonBootstrapBanner / DeepLinkCoordinator / LocalDaemonCard / RemoteNodeCard / HubAccountCard）
├── harness-config/       # SettingsPage 兼容入口、HarnessIsolationPanel、HarnessMatrixDrawer、ModelSummaryView 与 L3 DiagnosticsModal / DiagnosticsView
├── hub/                  # VerdorHub 公钥防篡改对比弹窗（PubKeyMismatchDialog）与展示辅助
├── link-preview/         # 会话链接路由、三段式行内 Label（InlineLabel）、UniversalLinkCard、LinkHoverCard、FileHoverCard、ImageHoverCard 与 LRU 缓存
├── market/               # 统一市场画布（MarketCanvas / Discover / Installed / Sources / AddWizard / MarketRSide / PluginSecretsSection）
├── plugins/              # 插件沙盒宿主（PluginIframeHost / PluginPaneContent / PluginTrustCard / PluginActionApprovalBanner + sdui/ 含 primitives/ 开放原语）
├── project-library/      # 欢迎页项目卡片（WelcomeProjectCard）、ProjectMountCapsule 与工作区选择 Hook
├── projects/             # 「项目」独立板块（ProjectsCanvas / ProjectsLibraryView / ProjectDetailView / TagsSplitView / WorkspaceOverviewView / WorkspaceChangesView / WorkspaceRelationBoard / WorkspaceInlineChatPane）
├── right-side/           # 右侧双全高/一分二协作栈与悬浮看板（RightSideStack / FloatingBoardOverlay + artifacts/、board/、browser/、files/、git/ 与插件保活槽位）
├── settings/             # 居中悬浮设置大卡片（SettingsModal / SettingsNav / LiveAtelierDeskPreview / searchIndex + sections/ 17 项设置面板 + components/ + hooks/）
├── sidebar/              # 悬浮侧栏与活动栏（SidebarPanel / ActivityBar / SidebarHoverPeek / ProjectTree / NodeSwitcher / EditSessionModal / SessionRecapCard / tagRegistry）
├── terminal/             # @xterm/xterm v6 + WebGL 保活终端（XtermViewport / useKeepAliveXterm / ViewportClaimBar / ReadOnlyScheduleViewport / xtermThemes）
├── usage/                # 用量与订阅额度画布（UsageCanvas / UsageSidebarPanel / UsageRSide / QuotaRingCard / DailyTrendChart / UsageRankings）
└── workspace-inspector/  # 全屏工作区检查器（InspectorPanel / GitChangesTab / WorktreesTab / CheckpointsTab）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改冷启动、深链确认或节点连接向导 | `connection/` | `ConnectionPage.tsx`、`WelcomeOnboardingSplit.tsx`、`LaunchSplash.tsx`、`DeepLinkCoordinator.tsx`、`HubAccountCard.tsx` |
| 修改输入框、模型切换或浏览器/电脑控制檐栏 | `composer/` | `InlineRichEditor.tsx`、`ComposerDockedRim.tsx`、`BrowserUseRimContent.tsx`、`ComputerUseRimContent.tsx`、`ProviderSelectorPopover.tsx`、`ModelConfigPopover.tsx` |
| 修改对话时间线、子代理视图、续话或回顾栏 | `chat-timeline/` | `SessionChatPage.tsx`、`ChatTimeline.tsx`、`ActivityTimeline.tsx`、`SubagentConversationView.tsx`、`SessionRecapBar.tsx` |
| 修改工具审批、问答卡片或本地待发队列 | `approval/` | `ApprovalDock.tsx`、`AskUserQuestionCard.tsx`、`ElicitationDock.tsx`、`LocalQueueBar.tsx` |
| 修改右侧五大协作面板与产物查看器 | `right-side/` | 含 `artifacts/`（含 `WebArtifactViewer.tsx` 双运行时沙箱）、`board/`、`browser/`、`files/`、`git/`（含 `PendingReview.tsx`） |
| 修改全局「项目」/「产物」/「自动化」/「市场」/「用量」板块 | `projects/` · `artifacts/` · `automation/` · `market/` · `usage/` | 分别对应 `/nodes/$nodeId/{projects,artifacts,automations,market,usage}` 一级路由 |
| 修改居中悬浮设置中心或设备级设置面板 | `settings/` | `SettingsModal.tsx`、`SettingsNav.tsx`（含「设置对象」作用域分水岭）、`searchIndex.ts` 与 `sections/*.tsx` |
| 修改插件沙盒、开放 SDUI 原语或外部导入 | `plugins/` | `PluginIframeHost.tsx`、`sdui/primitives/`（`file_tree`/`diff_viewer`/`git_graph`/`file_preview`/`comment_thread`/`entity_sidebar` 等） |
| 修改侧栏、多设备节点切换或标签管理 | `sidebar/` | `ActivityBar.tsx`、`SidebarPanel.tsx`、`ProjectTree.tsx`、`NodeSwitcher.tsx`、`EditSessionModal.tsx`、`tagRegistry.ts` |

## 约定

- **单入口导出与垂直隔离**：除 `archive/`（未设聚合 `index.ts`）外，跨模块引用须经对应 Feature 的 `index.ts` 出口，避免穿透内部私有文件；跨 Feature 状态统一经 [`../stores/INITDEEP.md`](../stores/INITDEEP.md) 与 `../entities/` 协调；
- **宿主能力门控与双语覆盖**：桌面独占能力（本地探活、边车、SSH 隧道、目录选择、原生浏览器、电脑控制、系统通知与 macOS 灵动岛）须先查询 [`../platform/INITDEEP.md`](../platform/INITDEEP.md) 的 `getPlatformCapabilities()`；所有面向用户的文案均通过 `@/i18n/useAppTranslation` 从双语词典读取；
- **L0–L2 文案与视觉红线**：用户可见界面严禁出现工程黑话或 Spec-Speak（底层排障信息统一下沉至 `harness-config/DiagnosticsModal.tsx` 与 `DiagnosticsView.tsx` 等 L3 诊断视图），严格遵守 `scripts/check-ui-sop.mjs` 规则 A–I；
- **高频订阅原子化与多设备隔离**：订阅流式回复、时钟与多设备状态时须选取 Zustand 原子切片，并通过 `client.forNode(nodeId)` 固定目标设备，防止焦点切换导致异步闭包错打节点。

## 反模式

- 在 `features/` 内直接访问 `window.verdor` 或引入 Node / Electron 模块；
- 绕过 `index.ts` 跨 Feature 引用内部辅助文件，或在业务组件中直接硬编码中文/英文文案而不写入双语词典；
- 在业务组件中私写 `stiffness:`/`damping:` 弹簧常量，或把本应归属全局持久 Store 的多设备状态塞进局部 `useState`。

## 调试路径

1. **纯 Web 模式下某功能面板报错** → 检查是否遗漏 `getPlatformCapabilities()` 门控或未在 `../platform/web/` 补齐对应 RPC/降级逻辑；
2. **UI 文案、双语或动效门禁失败** → 运行 `pnpm run check:i18n && pnpm run check:ui-sop` 精准定位违例文件与行号；
3. **交互回归验证** → 运行 `pnpm exec vitest run tests/unit/renderer` 与 `tests/unit/i18n` 对应单测。
