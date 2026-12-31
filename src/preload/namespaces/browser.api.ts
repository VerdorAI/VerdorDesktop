/**
 * `[Preload]` 内嵌原生浏览器与 Browser Use 协作（`window.verdor.browser`）白名单预加载桥接模块（`design/0013`、`design/0061`、`design/0090`、`incidents/0018`）。
 *
 * @remarks
 * 仅暴露受 `IPC_INVOKE` 与 `IPC_EVENTS` 约束的浏览器表面操作与事件订阅，绝不泄露裸 `ipcRenderer`。
 */

import { ipcRenderer } from 'electron';
import type { DesktopBrowserBridge } from '../../shared/contracts/apis/browser';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出原生浏览器 Preload 桥接
// ==============================

/** [Preload] 挂载至 `window.verdor.browser` 的白名单请求与导航/控制态订阅。 */
export const browserApi: DesktopBrowserBridge = {
  navigate: (paneKey, url, bounds) => ipcRenderer.invoke(IPC_INVOKE.browserNavigate, paneKey, url, bounds),
  goBack: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserGoBack, paneKey),
  goForward: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserGoForward, paneKey),
  reload: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserReload, paneKey),
  openDevTools: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserOpenDevTools, paneKey),
  syncBounds: (paneKey, bounds) => ipcRenderer.invoke(IPC_INVOKE.browserSyncBounds, paneKey, bounds),
  setOccluded: (paneKey, occluded, options) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSetOccluded, paneKey, occluded, options),
  commitOccludedHidden: (paneKey, freezeToken) =>
    ipcRenderer.invoke(IPC_INVOKE.browserCommitOccludedHidden, paneKey, freezeToken),
  revealSurface: (paneKey, bounds) =>
    ipcRenderer.invoke(IPC_INVOKE.browserRevealSurface, paneKey, bounds),
  syncOverlayPortal: (bounds) =>
    ipcRenderer.invoke(IPC_INVOKE.browserOverlayPortalSync, bounds),
  hideOverlayPortal: () =>
    ipcRenderer.invoke(IPC_INVOKE.browserOverlayPortalHide),
  syncBrowserPillPortal: (bounds) =>
    ipcRenderer.invoke(IPC_INVOKE.browserPillPortalSync, bounds),
  hideBrowserPillPortal: () =>
    ipcRenderer.invoke(IPC_INVOKE.browserPillPortalHide),
  syncSessionTabs: (sessionId, tabs) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSyncSessionTabs, sessionId, tabs),
  disposeView: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserDisposeView, paneKey),
  onNavigationState: (cb) => subscribeIpcEvent(IPC_EVENTS.browserNavigationState, cb),
  onSurfaceDisposed: (cb) => subscribeIpcEvent(IPC_EVENTS.browserSurfaceDisposed, cb),
  exportLegacyCookies: () => ipcRenderer.invoke(IPC_INVOKE.browserExportLegacyCookies),
  clearLegacyCookies: () => ipcRenderer.invoke(IPC_INVOKE.browserClearLegacyCookies),
  onCookiesChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.browserCookiesChanged, () => cb()),
  setTabControlState: (surfaceKey, action, sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSetTabControlState, surfaceKey, action, sessionId),
  setAnnotationMode: (surfaceKey, enabled) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSetAnnotationMode, surfaceKey, enabled),
  ackTabMaterialized: (requestId, surfaceKey, bounds) =>
    ipcRenderer.invoke(IPC_INVOKE.browserAckTabMaterialized, requestId, surfaceKey, bounds),
  reportActiveSession: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserReportActiveSession, sessionId),
  setActiveSession: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSetActiveSession, sessionId),
  suspendSessionSurfaces: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserSuspendSessionSurfaces, sessionId),
  disposeSessionSurfaces: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserDisposeSessionSurfaces, sessionId),
  rebindSessionSurfaces: (fromSessionKey, toSessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.browserRebindSessionSurfaces, fromSessionKey, toSessionId),
  onControlStateChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.browserControlStateChanged, cb),
  onTabMaterializeRequest: (cb) => subscribeIpcEvent(IPC_EVENTS.browserTabMaterialize, cb),
  onElementAnnotated: (cb) => subscribeIpcEvent(IPC_EVENTS.browserElementAnnotated, cb),
  onOpenLinkInTab: (cb) => subscribeIpcEvent(IPC_EVENTS.browserOpenLinkInTab, cb),
};
