/**
 * `[Shared]` 跨进程 IPC 通道常量与桌面桥接 API 契约的统一入口。
 *
 * @remarks
 * 本目录运行于 `[Shared]` 共享层，仅包含纯常量与 TypeScript 接口契约，严禁引入 Node
 * 原生模块、Electron 主进程/预加载运行时 API 或浏览器 DOM 全局对象，以确保 `main`、
 * `preload` 与 `renderer` 均可安全引用并保持零循环依赖。
 * 对应设计与规范见 `spec/0004`、`design/0001`、`design/0013`、`design/0016`、`design/0030` 与 `design/0033`。
 *
 * ## 核心导出分组
 *
 * - IPC 通道映射：{@link IPC_INVOKE}（请求-响应）、{@link IPC_EVENTS}（主进程单向广播）；
 * - 桌面总桥接与客户端契约：{@link VerdorDesktopApi}、{@link PluginPreviewBridge}、{@link DesktopProjectBridge}、{@link DesktopHubBridge}、{@link DesktopQuitGuardBridge}、{@link VerdorClient}；
 * - 分域抽象接口：{@link ConnectionDesktopApi}、{@link SessionDesktopApi}、{@link BackgroundDesktopApi}、{@link WorkspaceDesktopApi}、{@link ConfigDesktopApi}、{@link DesktopEventSubscriptions}。
 *
 * ## 安全与边界约定
 *
 * - Preload 层仅允许依据 {@link VerdorDesktopApi} 白名单暴露方法，严禁透传裸 `ipcRenderer`；
 * - 渲染层订阅方法均返回幂等清理函数 `() => void`，需在组件卸载或 `useEffect` 清理阶段释放。
 *
 * @packageDocumentation
 */

export { IPC_COMPUTER_CONTROL, IPC_EVENTS, IPC_INVOKE, IPC_PLUGIN_WINDOW } from './channels';
export type {
  ArtifactAPI,
  AutomationAPI,
  BackgroundDesktopApi,
  ConfigDesktopApi,
  ConnectionDesktopApi,
  DesktopArtifactBridge,
  DesktopAutomationBridge,
  DesktopDeepLinkBridge,
  DesktopDevicesBridge,
  DesktopEventSubscriptions,
  DesktopHubBridge,
  DesktopProjectBridge,
  DesktopProxyBridge,
  DesktopQuitGuardBridge,
  DesktopUsageBridge,
  DesktopWorkspaceBridge,
  DevicesApi,
  HubApi,
  HubAuthMode,
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubDaemonRelayEntry,
  HubDaemonRelayState,
  HubDaemonTrustStatus,
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubSessionStatus,
  HubSessionSummary,
  HubUserProfile,
  PluginPreviewBridge,
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
  SessionContinuationBridge,
  SessionDesktopApi,
  UsageDesktopApi,
  WorkspaceDesktopApi,
  VerdorClient,
  VerdorDeepLinkEvent,
  VerdorDesktopApi,
  VerdorNodeScopedClient,
} from './desktop-api';
