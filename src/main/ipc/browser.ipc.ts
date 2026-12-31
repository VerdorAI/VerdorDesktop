/**
 * `[Main]` 内嵌原生浏览器（`WebContentsView`）控制与 Browser Use 自动化主进程 IPC 注册模块（`design/0013`、`design/0061`、`design/0090`、`incidents/0018`）。
 *
 * @remarks
 * 仅放行来自受管主窗口主帧的请求，协调视口绑定、遮挡/保活、导航与人工接管协作动作。
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import {
  isWelcomeBrowserSessionId,
  type BrowserOccludedOptions,
  type BrowserSessionTabSummary,
  type BrowserSurfaceKey,
  type BrowserTabControlAction,
  type BrowserViewportBounds,
  type OverlayPortalBounds,
} from '../../shared/types/browser';
import type { WindowManager } from '../app';
import type { BrowserAutomationController, BrowserSurfaceManager } from '../browser';
import type { ConnectionManager } from '../connection-manager';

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
  automation?: BrowserAutomationController,
  connections?: ConnectionManager,
): string[] {
  const applyActiveSession = (rawSessionId: string | null | undefined): void => {
    const normalized = typeof rawSessionId === 'string' ? rawSessionId.trim() : '';
    const nextSessionId = normalized || null;
    const isWelcome = isWelcomeBrowserSessionId(nextSessionId);
    manager.setActiveSession(nextSessionId);
    automation?.setActiveSession(isWelcome ? null : nextSessionId);
    connections?.reportActiveBrowserSession(isWelcome ? '' : normalized);
  };

  const handlers: Record<string, (...args: never[]) => unknown> = {
    [IPC_INVOKE.browserNavigate]: ((
      paneKey: BrowserSurfaceKey,
      url: string,
      bounds: BrowserViewportBounds,
    ) => manager.navigate(paneKey, url, bounds)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserGoBack]: ((paneKey: BrowserSurfaceKey) =>
      manager.goBack(paneKey)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserGoForward]: ((paneKey: BrowserSurfaceKey) =>
      manager.goForward(paneKey)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserReload]: ((paneKey: BrowserSurfaceKey) =>
      manager.reload(paneKey)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserOpenDevTools]: ((paneKey: BrowserSurfaceKey) =>
      manager.openDevTools(paneKey)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSyncBounds]: ((
      paneKey: BrowserSurfaceKey,
      bounds: BrowserViewportBounds,
    ) => manager.syncBounds(paneKey, bounds)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSetOccluded]: ((
      paneKey: BrowserSurfaceKey,
      occluded: boolean,
      options?: BrowserOccludedOptions,
    ) => manager.setOccluded(paneKey, occluded, options)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserCommitOccludedHidden]: ((
      paneKey: BrowserSurfaceKey,
      freezeToken: number,
    ) => manager.commitOccludedHidden(paneKey, freezeToken)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserRevealSurface]: ((
      paneKey: BrowserSurfaceKey,
      bounds: BrowserViewportBounds,
    ) => manager.revealSurface(paneKey, bounds)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserOverlayPortalSync]: ((bounds: OverlayPortalBounds) =>
      windows.getOverlayPortalManager().syncBounds(bounds)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserOverlayPortalHide]: (() => {
      windows.getOverlayPortalManager().hide();
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserPillPortalSync]: ((bounds: OverlayPortalBounds) =>
      windows.getBrowserPillPortalManager().syncBounds(bounds)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserPillPortalHide]: (() => {
      windows.getBrowserPillPortalManager().hide();
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSyncSessionTabs]: ((
      sessionId: string,
      tabs: readonly BrowserSessionTabSummary[],
    ) => {
      if (
        typeof sessionId === 'string' &&
        !isWelcomeBrowserSessionId(sessionId.trim()) &&
        Array.isArray(tabs)
      ) {
        automation?.syncSessionTabs(sessionId, tabs);
      }
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserDisposeView]: ((paneKey: BrowserSurfaceKey) =>
      manager.disposeView(paneKey)) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserExportLegacyCookies]: (() => manager.exportLegacyCookies()) as (
      ...args: never[]
    ) => unknown,
    [IPC_INVOKE.browserClearLegacyCookies]: (() => manager.clearLegacyCookies()) as (
      ...args: never[]
    ) => unknown,
    [IPC_INVOKE.browserSetTabControlState]: ((
      surfaceKey: BrowserSurfaceKey,
      action: BrowserTabControlAction,
      sessionId?: string,
    ) => {
      if (!automation) throw new Error('浏览器控制模块未就绪');
      return automation.setTabControlState(surfaceKey, action, sessionId);
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSetAnnotationMode]: ((
      surfaceKey: BrowserSurfaceKey,
      enabled: boolean,
    ) => {
      if (!automation) throw new Error('浏览器元素标注模块未就绪');
      return automation.setAnnotationMode(surfaceKey, enabled);
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserAckTabMaterialized]: ((
      requestId: string,
      surfaceKey: BrowserSurfaceKey,
      bounds: BrowserViewportBounds,
    ) => {
      automation?.ackTabMaterialized(requestId, surfaceKey, bounds);
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserReportActiveSession]: ((sessionId: string) => {
      applyActiveSession(sessionId);
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSetActiveSession]: ((sessionId: string | null) => {
      applyActiveSession(sessionId);
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserSuspendSessionSurfaces]: ((sessionId: string) => {
      if (typeof sessionId === 'string' && sessionId.trim()) {
        manager.suspendSessionSurfaces(sessionId.trim());
      }
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserDisposeSessionSurfaces]: ((sessionId: string) => {
      if (typeof sessionId === 'string' && sessionId.trim()) {
        const sid = sessionId.trim();
        if (!isWelcomeBrowserSessionId(sid)) {
          automation?.revokeSession(sid, 'session_disposed');
        }
        manager.disposeSessionSurfaces(sid);
      }
    }) as (...args: never[]) => unknown,
    [IPC_INVOKE.browserRebindSessionSurfaces]: ((
      fromSessionKey: string,
      toSessionId: string,
    ) => {
      if (
        !manager ||
        typeof manager.rebindSessionSurfaces !== 'function' ||
        typeof fromSessionKey !== 'string' ||
        typeof toSessionId !== 'string'
      ) {
        return { reboundCount: 0 };
      }
      return manager.rebindSessionSurfaces(fromSessionKey, toSessionId);
    }) as (...args: never[]) => unknown,
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const contents = windows.getMainWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
        throw new Error('仅主窗口主帧可调用浏览器预览');
      }
      return Reflect.apply(handler, undefined, args);
    });
  }

  return Object.keys(handlers);
}
