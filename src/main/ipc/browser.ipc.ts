import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { BrowserSurfaceKey, BrowserViewportBounds } from '../../shared/types/browser';
import type { WindowManager } from '../app';
import type { BrowserSurfaceManager } from '../browser';

// ==============================
// 导出浏览器 IPC 注册函数
// ==============================

/**
 * [Main] 注册原生浏览器白名单通道，只接受受管主窗口主帧的请求。
 *
 * @returns 供统一 IPC 清理入口注销的已注册通道列表。
 */
export function registerBrowserIpc(
  manager: BrowserSurfaceManager,
  windows: WindowManager,
): string[] {
  const handlers = {
    [IPC_INVOKE.browserNavigate]: (paneKey: BrowserSurfaceKey, url: string, bounds: BrowserViewportBounds) =>
      manager.navigate(paneKey, url, bounds),
    [IPC_INVOKE.browserGoBack]: (paneKey: BrowserSurfaceKey) => manager.goBack(paneKey),
    [IPC_INVOKE.browserGoForward]: (paneKey: BrowserSurfaceKey) => manager.goForward(paneKey),
    [IPC_INVOKE.browserReload]: (paneKey: BrowserSurfaceKey) => manager.reload(paneKey),
    [IPC_INVOKE.browserOpenDevTools]: (paneKey: BrowserSurfaceKey) => manager.openDevTools(paneKey),
    [IPC_INVOKE.browserSyncBounds]: (paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds) =>
      manager.syncBounds(paneKey, bounds),
    [IPC_INVOKE.browserSetOccluded]: (paneKey: BrowserSurfaceKey, occluded: boolean) =>
      manager.setOccluded(paneKey, occluded),
    [IPC_INVOKE.browserDisposeView]: (paneKey: BrowserSurfaceKey) => manager.disposeView(paneKey),
    [IPC_INVOKE.browserExportLegacyCookies]: () => manager.exportLegacyCookies(),
    [IPC_INVOKE.browserClearLegacyCookies]: () => manager.clearLegacyCookies(),
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: Parameters<typeof handler>) => {
      const contents = windows.getMainWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
        throw new Error('仅主窗口主帧可调用浏览器预览');
      }
      return Reflect.apply(handler, undefined, args);
    });
  }

  return Object.keys(handlers);
}
