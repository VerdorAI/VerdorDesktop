/**
 * `[Renderer]` 纯浏览器静态 Web 平台适配器与零知识中继子系统入口。
 *
 * @remarks
 * 本模块汇集 `platform/web` 目录的全部纯浏览器实现（零 Node、零 Electron 依赖），
 * 对应设计与故障复盘见 `design/0001`、`design/0004`、`design/0006`（§5.1 帧合并）、
 * `design/0033`、`design/0036`、`design/0071`、`design/0073`、`design/0085`、`design/0094`、
 * `spec/0004`、`incidents/0004` 与 `incidents/0008`：
 * - {@link WebConnectAdapter} 与 {@link createWebAdapter}：完整 `VerdorClient` 适配器；
 * - {@link WebUpdaterBridge}：Web 运行时版本检查与手控降级/更新提示桥接；
 * - {@link WebHubClient}：实现精简 `HubApi` 的客户端配对与设备目录客户端；
 * - {@link createHubRelayFetch} 与 {@link openBrowserHubRelaySession}：浏览器端 `WSS → Noise NK → yamux → HTTP/1.1 fetch` 桥接；
 * - {@link IndexedDbTofuStore}、{@link createBrowserTofuStore}、{@link createMemoryTofuStore}：浏览器 TOFU 公钥信任库；
 * - 流式帧与一元 RPC 工具：{@link normalizeNoticeFrame}、{@link normalizeSessionServerFrame}、{@link invokeConnectUnary}。
 *
 * @packageDocumentation
 */

export { WebConnectAdapter, createWebAdapter, type WebAdapterOptions } from './adapter';
export { WebUpdaterBridge, type WebUpdaterBridgeDeps } from './updater';
export {
  WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS,
  WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS,
  WEB_HUB_OAUTH_PENDING_KEY,
  WEB_HUB_SESSION_STORAGE_KEY,
  WebHubClient,
  WebHubRpcError,
  type WebHubActiveTunnelEntry,
  type WebHubClientOptions,
  type WebHubOpenRelaySessionTicket,
} from './hub-client';
export {
  WEB_DEVICES_STORAGE_KEY,
  WEB_PREFERENCES_STORAGE_KEY,
} from './storage';
export {
  BrowserWebSocketBinaryTransport,
  DEFAULT_BROWSER_RELAY_CONNECT_TIMEOUT_MS,
  HUB_RELAY_VIRTUAL_BASE_URL,
  HUB_RELAY_VIRTUAL_HOST,
  buildBrowserRelayWsUrl,
  createHubRelayFetch,
  openBrowserHubRelaySession,
  type BrowserHubRelaySession,
  type BrowserWebSocketFactory,
  type BrowserWebSocketLike,
  type OpenBrowserHubRelaySessionOptions,
} from './hub-relay-fetch';
export {
  IndexedDbTofuStore,
  MemoryTofuStore,
  TOFU_IDB_NAME,
  TOFU_IDB_STORE_NAME,
  TOFU_IDB_VERSION,
  createBrowserTofuStore,
  createMemoryTofuStore,
  makeKnownDaemonKey,
  trustDaemonPubKeyInStore,
} from './hub-tofu-idb';
export {
  normalizeNoticeFrame,
  normalizeSessionServerFrame,
  parseConnectEndStreamError,
} from './streams';
export {
  getEndpointHostCacheKey,
  invokeConnectUnary,
  isVirtualRelayUrl,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';
