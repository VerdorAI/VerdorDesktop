import { app } from 'electron';
import { acquireSingleInstanceLock, registerAppLifecycle } from './app/lifecycle';
import { setupApplicationMenu } from './app/menu';
import { TrayManager } from './app/tray';
import { WindowManager } from './app/window-manager';
import { ConnectionManager } from './connection-manager';
import { registerZephyrIpc } from './ipc';
import {
  registerPluginProtocolHandler,
  registerPluginProtocolScheme,
} from './protocol/plugin-protocol';

registerPluginProtocolScheme();

let windowManager: WindowManager | null = null;

process.on('uncaughtException', (err) => {
  console.error('[zephyr-desktop] Uncaught exception in main process:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[zephyr-desktop] Unhandled promise rejection in main process:', reason);
});

const hasSingleInstanceLock = acquireSingleInstanceLock(() => windowManager);

if (hasSingleInstanceLock) {
  void app.whenReady().then(() => {
    const connectionManager = new ConnectionManager();
    const unregisterIpc = registerZephyrIpc(connectionManager);
    const unregisterPluginProtocol = registerPluginProtocolHandler(connectionManager);

    windowManager = new WindowManager({
      store: connectionManager.getStore(),
    });

    const trayManager = new TrayManager({
      onActivateMainWindow: () => windowManager?.focusOrCreateMainWindow(),
      onQuitRequested: () => app.quit(),
    });
    trayManager.init();
    connectionManager.on('stateChanged', (state) => {
      trayManager.setStatus(state.status);
    });

    setupApplicationMenu({ windowManager });
    registerAppLifecycle({
      connectionManager,
      windowManager,
      trayManager,
      unregisterIpc: () => {
        unregisterPluginProtocol();
        unregisterIpc();
      },
    });

    windowManager.createMainWindow();
  });
}
