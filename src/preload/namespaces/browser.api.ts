import { ipcRenderer } from 'electron';
import type { DesktopBrowserBridge } from '../../shared/contracts/apis/browser';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出原生浏览器 Preload 桥接
// ==============================

/** [Preload] 挂载至 `window.verdor.browser` 的白名单请求与导航状态订阅。 */
export const browserApi: DesktopBrowserBridge = {
  navigate: (paneKey, url, bounds) => ipcRenderer.invoke(IPC_INVOKE.browserNavigate, paneKey, url, bounds),
  goBack: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserGoBack, paneKey),
  goForward: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserGoForward, paneKey),
  reload: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserReload, paneKey),
  openDevTools: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserOpenDevTools, paneKey),
  syncBounds: (paneKey, bounds) => ipcRenderer.invoke(IPC_INVOKE.browserSyncBounds, paneKey, bounds),
  setOccluded: (paneKey, occluded) => ipcRenderer.invoke(IPC_INVOKE.browserSetOccluded, paneKey, occluded),
  disposeView: (paneKey) => ipcRenderer.invoke(IPC_INVOKE.browserDisposeView, paneKey),
  onNavigationState: (cb) => subscribeIpcEvent(IPC_EVENTS.browserNavigationState, cb),
  exportLegacyCookies: () => ipcRenderer.invoke(IPC_INVOKE.browserExportLegacyCookies),
  clearLegacyCookies: () => ipcRenderer.invoke(IPC_INVOKE.browserClearLegacyCookies),
  onCookiesChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.browserCookiesChanged, () => cb()),
};
