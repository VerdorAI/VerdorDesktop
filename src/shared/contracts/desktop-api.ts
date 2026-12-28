/**
 * `[Shared]` VerdorDesktop 跨进程桥接 API 与同构客户端抽象接口聚合入口。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口聚合与重导出，不依赖 Node、Electron 或 DOM 运行时。
 * 对应设计与规范见 `spec/0004`、`design/0001`、`design/0013`、`design/0016`、`design/0030`、
 * `design/0033` 与 `design/0036`。
 * Electron 预加载脚本通过 `contextBridge.exposeInMainWorld('verdor', ...)` 暴露实现
 * {@link VerdorDesktopApi} 的白名单对象；渲染层平台适配（Electron IPC 与纯 Web
 * Connect-Web 适配器）共同实现 {@link VerdorClient}。
 */

import type { ArtifactAPI, DesktopArtifactBridge } from './apis/artifact';
import type { AutomationAPI, DesktopAutomationBridge } from './apis/automation';
import type { DesktopBrowserBridge } from './apis/browser';
import type { DesktopComputerBridge } from './apis/computer';
import type {
  DesktopDiagnosticsBridge,
  DiagnosticSourceSummary,
  DiagnosticTimeRange,
  ExportDiagnosticLogsOptions,
  ExportDiagnosticLogsResult,
  RendererLogEntry,
  RendererLogLevel,
} from './apis/diagnostics';
import type { DesktopNotificationsBridge } from './apis/notifications';
import type {
  ConnectionDesktopApi,
  HarnessLifecycleBridge,
  HostPlatform,
  RuntimeProfile,
} from './apis/connection';
import type { DesktopDeepLinkBridge, VerdorDeepLinkEvent } from './apis/deep-link';
import type { DesktopDevicesBridge, DevicesApi } from './apis/devices';
import type {
  DesktopHubBridge,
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
} from './apis/hub';
import type { PluginPreviewBridge } from './apis/plugin';
import type { DesktopProxyBridge } from './apis/proxy';
import type { DesktopProjectBridge } from './apis/project.api';
import type {
  DesktopQuitGuardBridge,
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
} from './apis/quit-guard';
import type {
  BootstrapLocalDaemonRequest,
  BundledDaemonInfo,
  BundledDaemonSyncStatus,
  DaemonBootstrapState,
  DaemonBootstrapStatus,
  DaemonInstallKind,
  DesktopPackageUpdateStatus,
  DesktopSelfUpdateInfo,
  DesktopUpdateTrack,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  LinkedServiceUpdateInfo,
  LinkedServiceUpdateStatus,
  LinkedServiceUpdateStrategy,
  SelectLocalDaemonBinaryResult,
  UpdateChannel,
} from './apis/updater';
import type {
  BackgroundDesktopApi,
  SessionBootstrapBridge,
  SessionContinuationBridge,
  SessionDesktopApi,
  SessionForkBridge,
} from './apis/session-background';
import type { DesktopUsageBridge, UsageDesktopApi } from './apis/usage';
import type {
  ConfigDesktopApi,
  ConfigWriteBridge,
  DesktopEventSubscriptions,
  DesktopWorkspaceBridge,
  WindowFullscreenEvent,
  WindowMaximizedEvent,
  WindowVisibilityEvent,
  WorkspaceDesktopApi,
  WorkspaceDirectBridge,
} from './apis/workspace-config';

// ==============================
// 分域契约子接口重导出
// ==============================

export type {
  ArtifactAPI,
  AutomationAPI,
  BackgroundDesktopApi,
  BootstrapLocalDaemonRequest,
  BundledDaemonInfo,
  BundledDaemonSyncStatus,
  ConfigDesktopApi,
  ConfigWriteBridge,
  ConnectionDesktopApi,
  DaemonBootstrapState,
  DaemonBootstrapStatus,
  DaemonInstallKind,
  DesktopArtifactBridge,
  DesktopAutomationBridge,
  DesktopBrowserBridge,
  DesktopComputerBridge,
  DesktopDeepLinkBridge,
  DesktopDevicesBridge,
  DesktopDiagnosticsBridge,
  DesktopEventSubscriptions,
  DesktopHubBridge,
  DesktopNotificationsBridge,
  DesktopPackageUpdateStatus,
  DesktopProjectBridge,
  DesktopProxyBridge,
  DesktopQuitGuardBridge,
  DesktopSelfUpdateInfo,
  DesktopUpdateTrack,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  DesktopUsageBridge,
  DesktopWorkspaceBridge,
  DevicesApi,
  DiagnosticSourceSummary,
  DiagnosticTimeRange,
  ExportDiagnosticLogsOptions,
  ExportDiagnosticLogsResult,
  HarnessLifecycleBridge,
  RendererLogEntry,
  RendererLogLevel,
  HostPlatform,
  RuntimeProfile,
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
  LinkedServiceUpdateInfo,
  LinkedServiceUpdateStatus,
  LinkedServiceUpdateStrategy,
  PluginPreviewBridge,
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
  SelectLocalDaemonBinaryResult,
  SessionBootstrapBridge,
  SessionContinuationBridge,
  SessionDesktopApi,
  SessionForkBridge,
  UpdateChannel,
  UsageDesktopApi,
  VerdorDeepLinkEvent,
  WindowFullscreenEvent,
  WindowMaximizedEvent,
  WindowVisibilityEvent,
  WorkspaceDesktopApi,
  WorkspaceDirectBridge,
};

// ==============================
// 桌面端主桥接接口与同构客户端契约
// ==============================

/**
 * Electron Preload 通过 `contextBridge.exposeInMainWorld('verdor', ...)` 向渲染层暴露的
 * 白名单桌面能力接口。
 *
 * @remarks
 * - **安全边界**：所有方法均对应白名单 IPC 通道（`IPC_INVOKE` 与 `IPC_EVENTS`），
 *   严禁在实现中暴露裸 `ipcRenderer`、任意通道转发或本地模型密钥；
 * - **插件与直接 FS 兼容性**：通过 `Partial<PluginPreviewBridge>`、`Partial<WorkspaceDirectBridge>`
 *   与可选 `browser` 属性向后兼容旧版预加载或守护进程；
 * - **订阅清理**：继承自 {@link DesktopEventSubscriptions} 的全部 `on*` 订阅方法均返回幂等
 *   注销函数 `() => void`，渲染层在 React `useEffect` 清理阶段必须调用以避免监听泄漏。
 */
export interface VerdorDesktopApi
  extends Partial<PluginPreviewBridge>,
    Partial<WorkspaceDirectBridge>,
    Partial<SessionBootstrapBridge>,
    Partial<SessionContinuationBridge>,
    Partial<SessionForkBridge>,
    Partial<DesktopQuitGuardBridge>,
    ConnectionDesktopApi,
    SessionDesktopApi,
    BackgroundDesktopApi,
    WorkspaceDesktopApi,
    ConfigDesktopApi,
    DesktopEventSubscriptions {
  /** Electron 桌面原生内嵌浏览器桥接（纯静态 Web 运行时缺省）。 */
  readonly browser?: DesktopBrowserBridge;
  /** Electron 桌面端单窗口本地电脑控制桥接（纯静态 Web 运行时缺省）。 */
  readonly computer?: DesktopComputerBridge;
  /** 虚拟项目空间与项目库桥接（Wave 2 接入前或连接旧版守护进程时可缺省）。 */
  readonly project?: DesktopProjectBridge;
  /** 桌面端与已连服务联合检查更新、频道持久化、升级与首次引导双栖桥接。 */
  readonly updater?: DesktopUpdaterBridge;
  /** VerdorHub 账号认证、强制二次验证、中继令牌、设备目录与 E2EE 连接双栖桥接。 */
  readonly hub?: HubApi;
  /** Electron 操作系统级 `verdor://` 魔术地址冷热唤醒与零明文确认桥接（纯 Web 运行时缺省）。 */
  readonly deepLink?: DesktopDeepLinkBridge;
  /** 智能体订阅配额与本地 SQLite 用量聚合双栖桥接（连接旧版守护进程或旧版 Preload 时可缺省）。 */
  readonly usage?: DesktopUsageBridge;
  /** 常驻后台自动化计划与运行记录管理双栖桥接（连接旧版守护进程或旧版 Preload 时可缺省）。 */
  readonly automation?: DesktopAutomationBridge;
  /** 产物版本库、跨机分块同步、统一评论线程与安全沙箱双栖桥接（连接旧版守护进程时可缺省，`design/0071`）。 */
  readonly artifact?: DesktopArtifactBridge;
  /** 跨平台系统通知与 macOS 刘海灵动岛双栖桥接（`design/0073`）。 */
  readonly notifications?: DesktopNotificationsBridge;
  /** 设置「关于与更新」诊断日志脱敏导出与本机日志目录定位双栖桥接（`design/0077`）。 */
  readonly diagnostics?: DesktopDiagnosticsBridge;
  /** 多设备并行连接池、智能选路策略与直连凭据管理双栖桥接（`design/0085`）。 */
  readonly devices?: DesktopDevicesBridge;
  /** Electron 桌面端本机网络代理离线/在线一体化桥接（纯 Web 运行时缺省，`design/0089`）。 */
  readonly proxy?: DesktopProxyBridge;
  /** 返回绑定至指定设备槽位 `nodeId` 的白名单定向桌面桥接视图（绝不暴露裸 `ipcRenderer`）。 */
  readonly forNode?: (nodeId: string) => VerdorDesktopApi;
}

/**
 * 绑定至特定设备槽位 `nodeId` 的零拷贝客户端视图契约（`design/0085`）。
 */
export type VerdorNodeScopedClient = VerdorClient;

/**
 * 渲染层平台无关的统一客户端契约类型别名。
 *
 * @remarks
 * Electron 运行时由 `ElectronIpcAdapter` 委托给 `window.verdor` 实现，纯 Web 静态部署时由
 * `WebConnectAdapter` 通过 Connect-Web 协议实现；上层 Store 与 Feature 统一依赖此契约。
 */
export type VerdorClient =
  VerdorDesktopApi &
    HarnessLifecycleBridge &
    WorkspaceDirectBridge &
    ConfigWriteBridge &
    SessionBootstrapBridge &
    SessionContinuationBridge &
    SessionForkBridge &
    UsageDesktopApi &
    AutomationAPI & {
      /** VerdorHub 账号认证、MFA、中继令牌与零知识中继节点连接双栖接口。 */
      readonly hub: HubApi;
      /** 多设备并行连接池、路由策略与直连凭据管理双栖接口（`design/0085`）。 */
      readonly devices: DesktopDevicesBridge;
      /** 返回绑定至目标设备 `nodeId` 的零拷贝定向客户端视图，确保异步闭包不会因切换焦点而错打其他节点。 */
      forNode(nodeId: string): VerdorNodeScopedClient;
    };
