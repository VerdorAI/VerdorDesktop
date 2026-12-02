import { app, BrowserWindow } from 'electron';
import type { ConnectionManager } from '../connection-manager';
import type { TrayManager } from './tray';
import type { WindowManager } from './window-manager';

export interface AppLifecycleDependencies {
  connectionManager: ConnectionManager;
  windowManager: WindowManager;
  trayManager?: TrayManager;
  unregisterIpc?: () => void;
}

/**
 * Acquires the OS single-instance lock before `app.whenReady()`.
 * Returns `false` if another ZephyrDesktop instance is already running (and quits immediately).
 */
export function acquireSingleInstanceLock(getWindowManager: () => WindowManager | null): boolean {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', () => {
    const wm = getWindowManager();
    wm?.focusOrCreateMainWindow();
  });

  return true;
}

/**
 * Binds `activate`, `window-all-closed`, and graceful async `before-quit` teardown
 * (disposing IPC handlers, tray, and ConnectionManager / ephemeral sidecar / SSH tunnels).
 */
export function registerAppLifecycle(deps: AppLifecycleDependencies): void {
  let isShuttingDown = false;

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      deps.windowManager.createMainWindow();
    } else {
      deps.windowManager.focusOrCreateMainWindow();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (isShuttingDown) {
      return;
    }
    event.preventDefault();
    isShuttingDown = true;

    try {
      deps.unregisterIpc?.();
    } catch {
      // ignore IPC teardown errors
    }

    try {
      deps.trayManager?.dispose();
    } catch {
      // ignore tray teardown errors
    }

    void deps.connectionManager
      .shutdown()
      .catch(() => {
        // ignore teardown errors on quit
      })
      .finally(() => {
        app.quit();
      });
  });
}
