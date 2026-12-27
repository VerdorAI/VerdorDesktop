/**
 * `[Preload]` Electron 桌面端本机网络代理离线/在线一体化白名单桥接命名空间（`design/0089`）。
 *
 * @remarks
 * 严格遵循 `spec/0004` 预加载隔离红线：仅通过白名单通道 {@link IPC_INVOKE} 与
 * {@link IPC_EVENTS.proxyLocalStateChanged} 与主进程通信，绝不向渲染层暴露裸 `ipcRenderer`。
 */

import type { DesktopProxyBridge } from '../../shared/contracts/apis/proxy';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { defaultPreloadInvoke, subscribeIpcEvent } from './connection.api';

// ==============================
// 本机网络代理命名空间实现
// ==============================

/**
 * `[Preload]` 挂载到 `window.verdor.proxy` 的本机网络代理白名单桥接实现。
 */
export const proxyApi: DesktopProxyBridge = {
  getLocalConfig: () => defaultPreloadInvoke(IPC_INVOKE.proxyGetLocalConfig),
  updateLocalConfig: (req) => defaultPreloadInvoke(IPC_INVOKE.proxyUpdateLocalConfig, req),
  detectLocalSystem: (req) => defaultPreloadInvoke(IPC_INVOKE.proxyDetectLocalSystem, req),
  testLocal: (req) => defaultPreloadInvoke(IPC_INVOKE.proxyTestLocal, req),
  onLocalStateChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.proxyLocalStateChanged, cb),
};
