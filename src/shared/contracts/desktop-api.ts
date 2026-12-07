/**
 * `[Shared]` VerdorDesktop 跨进程桥接 API 与同构客户端抽象接口聚合入口。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口聚合与重导出，不依赖 Node、Electron 或 DOM 运行时。
 * Electron 预加载脚本通过 `contextBridge.exposeInMainWorld('verdor', ...)` 暴露实现
 * {@link VerdorDesktopApi} 的白名单对象；渲染层平台适配（Electron IPC 与纯 Web
 * Connect-Web 适配器）共同实现 {@link VerdorClient}。
 */

import type { DesktopBrowserBridge } from './apis/browser';
import type { ConnectionDesktopApi } from './apis/connection';
import type {
  DesktopHubBridge,
  HubApi,
  HubAuthStatus,
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubCreateRelayTokenResult,
  HubDaemonTrustStatus,
  HubLoginResult,
  HubMfaMethod,
  HubMfaPolicy,
  HubMfaStatus,
  HubNodeInfo,
  HubPasskeyChallenge,
  HubPasskeyInfo,
  HubPasskeyRegisterResult,
  HubPubKeyMismatchDetail,
  HubRegistrationMode,
  HubRelayTokenInfo,
  HubRuntimeConfig,
  HubServerPolicy,
  HubSessionSummary,
  HubTotpEnrollConfirmed,
  HubTotpEnrollInfo,
  HubUserProfile,
} from './apis/hub';
import type { PluginPreviewBridge } from './apis/plugin';
import type { DesktopProjectBridge } from './apis/project.api';
import type {
  DesktopQuitGuardBridge,
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
} from './apis/quit-guard';
import type {
  DesktopPackageUpdateStatus,
  DesktopSelfUpdateInfo,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  LinkedServiceUpdateInfo,
} from './apis/updater';
import type {
  BackgroundDesktopApi,
  SessionBootstrapBridge,
  SessionDesktopApi,
  SessionForkBridge,
} from './apis/session-background';
import type {
  ConfigDesktopApi,
  ConfigWriteBridge,
  DesktopEventSubscriptions,
  DesktopWorkspaceBridge,
  WorkspaceDesktopApi,
  WorkspaceDirectBridge,
} from './apis/workspace-config';

// ==============================
// 分域契约子接口重导出
// ==============================

export type {
  BackgroundDesktopApi,
  ConfigDesktopApi,
  ConfigWriteBridge,
  ConnectionDesktopApi,
  DesktopBrowserBridge,
  DesktopEventSubscriptions,
  DesktopHubBridge,
  DesktopPackageUpdateStatus,
  DesktopProjectBridge,
  DesktopQuitGuardBridge,
  DesktopSelfUpdateInfo,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  DesktopWorkspaceBridge,
  HubApi,
  HubAuthStatus,
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubCreateRelayTokenResult,
  HubDaemonTrustStatus,
  HubLoginResult,
  HubMfaMethod,
  HubMfaPolicy,
  HubMfaStatus,
  HubNodeInfo,
  HubPasskeyChallenge,
  HubPasskeyInfo,
  HubPasskeyRegisterResult,
  HubPubKeyMismatchDetail,
  HubRegistrationMode,
  HubRelayTokenInfo,
  HubRuntimeConfig,
  HubServerPolicy,
  HubSessionSummary,
  HubTotpEnrollConfirmed,
  HubTotpEnrollInfo,
  HubUserProfile,
  LinkedServiceUpdateInfo,
  PluginPreviewBridge,
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
  SessionBootstrapBridge,
  SessionDesktopApi,
  SessionForkBridge,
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
  /** 虚拟项目空间与项目库桥接（Wave 2 接入前或连接旧版守护进程时可缺省）。 */
  readonly project?: DesktopProjectBridge;
  /** 桌面端与外部/远端服务联合检查更新及安装包增量升级桥接（纯静态 Web 运行时缺省）。 */
  readonly updater?: DesktopUpdaterBridge;
  /** VerdorHub 账号认证、强制二次验证、中继令牌、设备目录与 E2EE 连接双栖桥接。 */
  readonly hub?: HubApi;
}

/**
 * 渲染层平台无关的统一客户端契约类型别名。
 *
 * @remarks
 * Electron 运行时由 `ElectronIpcAdapter` 委托给 `window.verdor` 实现，纯 Web 静态部署时由
 * `WebConnectAdapter` 通过 Connect-Web 协议实现；上层 Store 与 Feature 统一依赖此契约。
 */
export type VerdorClient =
  VerdorDesktopApi &
    WorkspaceDirectBridge &
    ConfigWriteBridge &
    SessionBootstrapBridge &
    SessionForkBridge & {
      /** VerdorHub 账号认证、MFA、中继令牌与零知识中继节点连接双栖接口。 */
      readonly hub: HubApi;
    };
