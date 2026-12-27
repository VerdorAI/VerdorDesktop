/**
 * `[Main]` `VerdorDesktop` 主进程网络代理治理与隧道转发子系统入口（`design/0089`）。
 *
 * @packageDocumentation
 */

export {
  buildElectronProxyConfig,
  createMainFetch,
  DEFAULT_PROXY_TEST_TARGET_URL,
  ELECTRON_UPDATER_PARTITION,
  MAX_PROXY_AUTH_STRIKES,
  parseChromiumProxyString,
  PREVIEW_BROWSER_PARTITION,
  PROXY_LOGIN_BREAKER_WINDOW_MS,
  ProxyManager,
  readLocalDaemonProxyAuthSafely,
  type CreateMainFetchOptions,
  type ElectronAppLike,
  type ElectronAuthInfoLike,
  type ElectronClientRequestLike,
  type ElectronIncomingMessageLike,
  type ElectronNetModuleLike,
  type ElectronProxyConfigLike,
  type ElectronSessionLike,
  type ElectronSessionModuleLike,
  type ManagedSessionKind,
  type ProxyLoginOptions,
  type ProxyManagerOptions,
} from './proxy-manager';
export {
  createLocalProxyForwardBridge,
  openSocketViaProxy,
  ProxyTunnelError,
  type LocalProxyForwardBridge,
  type ResolvedProxyHop,
} from './proxy-tunnel';
