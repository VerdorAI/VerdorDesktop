/**
 * `[Renderer]` 幽篁桌面端节点接入向导、本机探活与远端节点配置管理模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，面向 Electron 桌面端与纯静态 Web 降级端提供统一的
 * 多模式节点接入界面。对应设计与规范见 `design/0001`、`design/0004`、`design/0007`、
 * `design/0033`、`design/0034`、`spec/0002` 与 `spec/0007`。
 * 通过 `getPlatformCapabilities` 按当前运行态诚实裁切可用通道：纯静态 Web 运行态隐藏本机 UDS、
 * 临时 `--ephemeral` 边车与系统 SSH 隧道，仅开放 Connect HTTPS 与 VerdorHub 零知识中继。
 * 状态与连接动作依赖 `useConnectionStore` 与 `@tanstack/react-router` 路由上下文。
 *
 * ## 核心导出分组
 *
 * - 连接向导主页面：{@link ConnectionPage}、{@link ConnectionPageProps}
 * - 首次启动欢迎手卷：{@link WelcomeOnboardingSplit}、{@link WelcomeOnboardingSplitProps}
 * - 本机守护与临时边车：{@link LocalDaemonCard}、{@link LocalDaemonCardProps}
 * - 远端直连（HTTPS / Direct TLS / SSH）：{@link RemoteNodeCard}、{@link RemoteNodeCardProps}
 * - VerdorHub 零知识中继：{@link HubAccountCard}、{@link HubAccountCardProps}
 *
 * ## 安全与凭据边界
 *
 * - Direct TLS 强制要求填写服务端叶子证书 SHA-256 指纹，并在本地保存档案时剥离全部瞬态凭据；
 * - Bearer Token 与 Relay Token 仅于内存会话期持有，绝不落盘存储；
 * - 内部拆分文件（`remoteNodeConfig`、`RemoteNodeForms`、`SavedProfilesSection`）不直接对外
 *   暴露，上层页面与路由应统一从本入口导入。
 *
 * @packageDocumentation
 */

export { ConnectionPage, type ConnectionPageProps } from './ConnectionPage';
export { LaunchSplash, type LaunchSplashProps } from './LaunchSplash';
export {
  WelcomeOnboardingSplit,
  type WelcomeOnboardingSplitProps,
} from './WelcomeOnboardingSplit';
export { LocalDaemonCard, type LocalDaemonCardProps } from './LocalDaemonCard';
export { RemoteNodeCard, type RemoteNodeCardProps } from './RemoteNodeCard';
export { HubAccountCard, type HubAccountCardProps } from './HubAccountCard';
export {
  DeepLinkConfirmDialog,
  type ConfirmableDeepLinkEvent,
  type DeepLinkConfirmDialogProps,
} from './DeepLinkConfirmDialog';
export {
  DeepLinkCoordinator,
  PENDING_DEEP_LINK_NAV_TTL_MS,
  type DeepLinkCoordinatorProps,
} from './DeepLinkCoordinator';
