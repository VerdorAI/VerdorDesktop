/**
 * `[Main]` Electron 应用单实例锁、跨平台窗口关闭行为与优雅异步退出回收链路（`design/0091`、`incidents/0015`）。
 *
 * @remarks
 * 负责管理 `app` 级退出状态标记、更新自替换退出放行钩子、`second-instance` 深链转发、
 * 辅助透明窗口随最后主窗自动回收以及 `before-quit` 阶段按序释放插件窗口、IPC、通知与连接池。
 */

import { app, BrowserWindow } from 'electron';
import {
  isAuxiliaryWindow,
  isAuxiliaryWindowOfKind,
} from './auxiliary-window';
import type { ConnectionManager } from '../connection-manager';
import type { TrayManager } from './tray';
import type { WindowManager } from './window-manager';

// ==============================
// 导出生命周期依赖类型、更新退出放行钩子与注册接口
// ==============================

let preparedForUpdateQuit = false;
let appQuitting = false;

/**
 * `[Main]` 查询应用是否已进入显式退出阶段（如托盘右键「退出幽篁」、QuitGuard 或更新重启）。
 */
export function isAppQuitting(): boolean {
  return appQuitting || preparedForUpdateQuit;
}

/**
 * `[Main]` 标记应用进入显式退出阶段，放行主窗口关闭不再拦截为隐藏到托盘。
 */
export function markAppQuitting(): void {
  appQuitting = true;
}

/**
 * `[Main]` 重置退出态标记（仅用于单元测试隔离）。
 */
export function resetAppQuittingForTest(): void {
  appQuitting = false;
}

/**
 * `[Main]` 标记主进程已完成更新退出前的边车停机与资源清理，让 `before-quit` 直接放行
 * （不调用 `event.preventDefault()`），供轨道 A `electron-updater.quitAndInstall()` 与轨道 B 受控退出协作。
 */
export function markPreparedForUpdateQuit(): void {
  preparedForUpdateQuit = true;
}

/**
 * `[Main]` 查询是否已由更新器标记准备直接退出（供 `before-quit` 与单元测试核验）。
 */
export function isPreparedForUpdateQuit(): boolean {
  return preparedForUpdateQuit;
}

/**
 * `[Main]` 重置更新退出放行标记（仅用于单元测试隔离）。
 */
export function resetPreparedForUpdateQuitForTest(): void {
  preparedForUpdateQuit = false;
}

/**
 * `[Main]` 应用级生命周期管理所需的主进程核心依赖集合。
 */
export interface AppLifecycleDependencies {
  /** 主进程核心连接管理器，用于在应用退出时断开 gRPC 并回收边车/SSH 隧道。 */
  connectionManager: ConnectionManager;

  /** 窗口管理器，用于响应 macOS `activate` 及二次拉起窗口激活请求。 */
  windowManager: WindowManager;

  /** 可选的系统托盘管理器，在 `before-quit` 阶段执行资源释放。 */
  trayManager?: TrayManager;

  /** 可选的 IPC 与自定义协议注销回调，在 `before-quit` 阶段幂等执行。 */
  unregisterIpc?: () => void;

  /** 可选的电脑控制辅助进程与窗口协调器销毁钩子，在退出与更新重启时调用。 */
  disposeComputerUse?: () => Promise<void> | void;

  /** 可选的通知编排中枢与 macOS 灵动岛辅助程序销毁钩子，在退出与更新重启时调用。 */
  disposeNotifications?: () => Promise<void> | void;

  /** 可选的插件独立多窗口管理器落盘与销毁钩子，在真实退出或无托盘关最后主窗时调用（`design/0091`）。 */
  disposePluginWindows?: () => Promise<void> | void;
}

/**
 * `[Main]` 在 `app.whenReady()` 之前申请操作系统级单实例锁。
 *
 * @remarks
 * 当系统中已有另一个 VerdorDesktop 实例运行时，立即调用 `app.quit()` 并返回 `false`；
 * 获取锁成功后会监听 `second-instance` 事件，先向可选回调转发二次拉起参数（用于 Windows / Linux
 * 捕获操作系统分发的 `verdor://` 魔术地址），再唤起或重建主窗口。
 *
 * @param getWindowManager - 延迟解析 {@link WindowManager} 的读取函数（因在 `whenReady` 后才初始化）
 * @param onSecondInstanceArgv - 可选的 `second-instance` 命令行参数回调
 * @returns 成功取得单实例锁时返回 `true`，否则返回 `false`
 */
export function acquireSingleInstanceLock(
  getWindowManager: () => WindowManager | null,
  onSecondInstanceArgv?: (argv: readonly string[]) => void,
): boolean {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', (_event, argv) => {
    try {
      if (Array.isArray(argv)) {
        onSecondInstanceArgv?.(argv);
      }
    } catch {
      // 忽略二次拉起参数处理异常，确保窗口仍能正常聚焦
    }
    const wm = getWindowManager();
    wm?.focusOrCreateMainWindow();
  });

  return true;
}

// 销毁所有电脑控制辅助透明窗口（用于主窗全关或退出清理）。
function destroyAuxiliaryComputerWindows(): void {
  if (typeof BrowserWindow?.getAllWindows !== 'function') {
    return;
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (isAuxiliaryWindowOfKind(win, 'computer') && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // 忽略退出或主窗口关闭阶段电脑控制辅助窗口的销毁异常
      }
    }
  }
}

// 销毁全部标记为辅助类型的非主窗口。
function destroyAllAuxiliaryWindows(): void {
  if (typeof BrowserWindow?.getAllWindows !== 'function') {
    return;
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (isAuxiliaryWindow(win) && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // 忽略退出阶段辅助窗口的销毁异常
      }
    }
  }
}

// 判断当前进程中是否仍有未销毁的主工作台窗口。
function hasSurvivingMainAppWindows(): boolean {
  if (typeof BrowserWindow?.getAllWindows !== 'function') {
    return false;
  }
  return BrowserWindow.getAllWindows().some(
    (win) => !win.isDestroyed() && !isAuxiliaryWindow(win),
  );
}

/**
 * `[Main]` 绑定 Electron 主进程核心生命周期事件与优雅异步退出回收链路。
 *
 * @remarks
 * 跨平台与资源清理契约：
 * - **`activate`（主要针对 macOS Dock 点击）**：若当前无存活窗口则新建主窗口，否则聚焦现有主窗口；
 * - **`window-all-closed`**：在非 `darwin`（Windows/Linux）平台上关闭全部窗口即触发 `app.quit()`；
 *   而在 macOS 上遵循系统交互惯例保持应用进程常驻 Dock，等待重新激活或显式退出；
 * - **`before-quit`**：首次拦截默认同步退出（防止重入），依次清理插件独立窗口（确保退出前落盘几何位置，
 *   配合 `incidents/0015` 避免异步写盘竞态）、IPC/协议处理器、通知/电脑控制协调器与系统托盘，
 *   再异步等待 `connectionManager.shutdown()` 彻底关闭 gRPC 通道、临时边车及 SSH 隧道后
 *   重新调用 `app.quit()` 完成退出。
 *
 * @param deps - 包含连接管理器、窗口管理器及可选托盘与 IPC 卸载钩子的依赖对象
 */
export function registerAppLifecycle(deps: AppLifecycleDependencies): void {
  let isShuttingDown = false;

  app.on('browser-window-created', (_event, win) => {
    if (isAuxiliaryWindow(win) || typeof win?.on !== 'function') {
      return;
    }
    win.on('closed', () => {
      // 主界面全部关闭后立即回收电脑控制透明景深光幕与控制浮窗
      if (!hasSurvivingMainAppWindows()) {
        destroyAuxiliaryComputerWindows();
        // macOS 关闭主窗驻留 Dock、或 Windows/Linux 有系统托盘后台常驻时，插件独立窗口保持存活；
        // 非 darwin 且无原生系统托盘时关闭最后一个主窗口意味着进程即将退出，须精确落盘并销毁插件独立窗口。
        if (process.platform !== 'darwin' && !deps.trayManager?.hasNativeTray()) {
          try {
            void deps.disposePluginWindows?.();
          } catch {
            // 忽略收尾异常，继续清理剩余辅助窗口
          }
          destroyAllAuxiliaryWindows();
        }
      }
    });
  });

  app.on('activate', () => {
    if (!deps.windowManager.getMainWindow()) {
      deps.windowManager.createMainWindow();
    } else {
      deps.windowManager.focusOrCreateMainWindow();
    }
  });

  app.on('window-all-closed', () => {
    destroyAuxiliaryComputerWindows();
    // macOS 惯例下关闭全部窗口后应用仍驻留 Dock，仅 Windows/Linux 直接退出进程
    if (process.platform !== 'darwin') {
      try {
        void deps.disposePluginWindows?.();
      } catch {
        // 忽略退出前插件窗口落盘异常
      }
      destroyAllAuxiliaryWindows();
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    appQuitting = true;
    if (isShuttingDown) {
      return;
    }
    if (preparedForUpdateQuit) {
      isShuttingDown = true;
      try {
        deps.windowManager.disposeBrowserSurfaces();
      } catch {
        // 忽略清理异常，保持同步放行
      }
      try {
        void deps.disposePluginWindows?.();
      } catch {
        // 忽略清理异常，保持同步放行
      }
      destroyAllAuxiliaryWindows();
      try {
        void deps.disposeComputerUse?.();
      } catch {
        // 忽略清理异常，保持同步放行
      }
      try {
        void deps.disposeNotifications?.();
      } catch {
        // 忽略清理异常，保持同步放行
      }
      try {
        deps.unregisterIpc?.();
      } catch {
        // 忽略注销异常
      }
      try {
        deps.connectionManager.getStore().flushPendingPreferencesSync();
      } catch {
        // 忽略偏好冲刷异常，保持同步放行
      }
      try {
        deps.trayManager?.dispose();
      } catch {
        // 忽略托盘释放异常
      }
      return;
    }
    event.preventDefault();
    isShuttingDown = true;

    const store = deps.connectionManager.getStore();
    try {
      // 异步退出入口先同步落盘当前全部待写偏好，防止异步收尾异常或外部强杀造成丢失。
      store.flushPendingPreferencesSync();
    } catch {
      // 退出期间忽略入口偏好冲刷异常，继续回收资源
    }

    try {
      deps.windowManager.disposeBrowserSurfaces();
    } catch {
      // 退出期间继续回收 IPC、托盘与连接资源。
    }
    let pluginWindowsDisposePromise: Promise<void> = Promise.resolve();
    try {
      pluginWindowsDisposePromise = Promise.resolve(deps.disposePluginWindows?.()).catch(() => {
        // 退出期间忽略插件独立窗口异步落盘的非致命异常
      });
    } catch {
      // 退出期间忽略插件独立窗口同步落盘的非致命异常
    }
    destroyAllAuxiliaryWindows();

    try {
      deps.unregisterIpc?.();
    } catch {
      // 退出期间忽略 IPC 注销的非致命异常，确保继续回收连接资源
    }

    try {
      deps.trayManager?.dispose();
    } catch {
      // 退出期间忽略托盘释放的非致命异常
    }

    void Promise.all([
      pluginWindowsDisposePromise.finally(async () => {
        try {
          store.flushPendingPreferencesSync();
        } catch {
          // 退出期间忽略偏好冲刷异常，确保继续回收连接资源
        }
        try {
          await store.waitForAsyncPreferencesWrite();
        } catch {
          // 忽略在途异步写盘异常
        }
      }),
      Promise.resolve(deps.disposeComputerUse?.()).catch(() => {}),
      Promise.resolve(deps.disposeNotifications?.()).catch(() => {}),
      deps.connectionManager.shutdown().catch(() => {
        // 忽略关机阶段的传输清理错误，避免阻塞应用退出
      }),
    ]).finally(() => {
      app.quit();
    });
  });
}
