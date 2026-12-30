/**
 * `[Main]` VerdorDesktop Electron 主进程应用启动入口与核心服务装配管线。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程（构建产物 `dist/main/index.cjs`），负责编排从协议注册、
 * 单实例锁定到窗口与后端连接建立的完整初始化链路，严禁在 `preload` 或 `renderer` 进程引入。
 * 架构与安全基线见 `design/0001`、`design/0007`、`design/0013`、`design/0034`、`design/0036`、
 * `design/0071`、`design/0085`、`design/0089`、`design/0091`、`design/0094`、`spec/0004` 与 `incidents/0018`。
 *
 * ## 启动与初始化顺序
 *
 * 1. 在 `app.whenReady()` 之前同步调用 `registerVerdorPrivilegedSchemes`，单次合并注册
 *    `verdor-plugin://` 与 `verdor-artifact://` 标准安全特权协议（不追加进程级全局禁节流开关，
 *    改按各 `WebContents` 粒度精准控制，遵循 `incidents/0018`）；
 * 2. 注册进程级 `uncaughtException` 与 `unhandledRejection` 兜底日志监听；
 * 3. 调用 {@link acquireSingleInstanceLock} 抢占系统级单实例锁（失败时立即退出）；
 * 4. 在 `app.whenReady()` 回调内依次装配：
 *    - {@link ConnectionManager}（管理本地/远端 gRPC 通道与临时边车）；
 *    - {@link BrowserSurfaceManager}（管理主窗口内嵌原生 `WebContentsView` 浏览器实例）；
 *    - {@link DesktopUpdaterService}（管理桌面端联合检查更新与受控升级协调）；
 *    - {@link registerVerdorIpc}（挂载全部领域 `ipcMain.handle` 与向渲染层广播的事件总线）；
 *    - {@link registerPluginProtocolHandler}（挂载代理 `verdor-plugin://` 资产读取处理器）；
 *    - {@link WindowManager}、{@link TrayManager}、{@link setupApplicationMenu}、
 *      {@link installAppSessionPermissions} 与 {@link installQuitGuardHandlers}；
 *    - {@link registerAppLifecycle} 挂载跨平台窗口激活与 `before-quit` 优雅退出链；
 *    - 拉起首个主工作台窗口。
 *
 * ## 安全与资源释放边界
 *
 * - 全部受管窗口在 {@link WindowManager} 中强制启用 `contextIsolation: true`、
 *   `nodeIntegration: false` 与 `sandbox: true`；
 * - 退出时通过 {@link registerAppLifecycle} 异步逆序释放协议处理器、IPC 通道、托盘实例、
 *   原生浏览器视图、更新定时器、gRPC 通道、受管 SSH 隧道与临时边车进程。
 *
 * @packageDocumentation
 */

import path from 'node:path';
import { app, nativeImage, nativeTheme, powerMonitor, safeStorage, shell } from 'electron';
import {
  acquireSingleInstanceLock,
  hasFocusedAuxiliaryPanelWindow,
  initDesktopMainLogger,
  installAppSessionPermissions,
  installMainNetworkGuard,
  installQuitGuardHandlers,
  isAppQuitting,
  logMainError,
  logMainInfo,
  markAppQuitting,
  QuitGuardController,
  registerAppLifecycle,
  resolveAppResourceIconPath,
  resolveDesktopRuntimeContext,
  setupApplicationMenu,
  TrayManager,
  WindowManager,
  type DesktopRuntimeContext,
} from './app';
import { PluginWindowManager } from './plugin-window';
import {
  LocalClientMetricsCollector,
  type ExternalHelperDescriptor,
} from './monitor/client-metrics';
import { ConnectionManager } from './connection-manager';
import { resolveVerdorPaths } from './daemon/paths';
import {
  BrowserAutomationController,
  BrowserSurfaceManager,
  ExternalWindowDofOverlayManager,
} from './browser';
import {
  ComputerControlWindowManager,
  ComputerController,
  ComputerHelperClient,
} from './computer';
import { broadcastToWindows, registerVerdorIpc } from './ipc';
import {
  isNotchHelperAvailable,
  NotchHelperClient,
  NotchIslandChannel,
  NotificationOrchestrator,
  SystemNotificationChannel,
} from './notifications';
import { IPC_EVENTS } from '../shared/contracts/channels';
import type { DevicesStateSnapshot } from '../shared/types/connection';
import {
  normalizeUiLanguagePreference,
  resolveEffectiveLocale,
} from '../shared/i18n/index';
import { setMainLocale } from './i18n';
import { setMainRuntimeProfile } from './rpc/client-pool';
import {
  ArtifactDiskCache,
  clearAllPluginOriginBindings,
  clearPluginOriginBindingsForNode,
  DeepLinkController,
  PluginAssetDiskCache,
  registerArtifactProtocolHandler,
  registerDeepLinkProtocolClient,
  registerPluginProtocolHandler,
  registerVerdorPrivilegedSchemes,
} from './protocol';
import { cleanupStaleRelaySockets } from './transport';
import { DesktopUpdaterService } from './updater';

// ==============================
// 冻结 7 步主进程引导启动序（design/0058 §二.2）
// ==============================

// 1. 解析并校验运行时隔离上下文（非打包态默认落盘 <userData>/verdor-runtime，严禁触碰线上 ~/.verdor；失败零落盘退出码 2）
let runtimeCtx: DesktopRuntimeContext;
try {
  runtimeCtx = resolveDesktopRuntimeContext({
    isPackaged: app.isPackaged,
    argv: process.argv,
    env: process.env,
    currentUserDataDir: app.getPath('userData'),
    cwd: process.cwd(),
  });
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[verdor-desktop] ${message}\n`);
  app.exit(2);
  throw err;
}

// 2. 在申请单实例锁前按需对齐 Electron userData，维持 project/custom 作用域下 1:1 单实例锁隔离
setMainRuntimeProfile(runtimeCtx.profile);
if (runtimeCtx.electronUserDataOverride) {
  app.setPath('userData', runtimeCtx.electronUserDataOverride);
}

// 3. 在 app.whenReady() 之前单次合并注册进程内特权协议（verdor-plugin:// + verdor-artifact://）与 Windows AUMID
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('dev.verdor.desktop');
}
registerVerdorPrivilegedSchemes();

// BUG 0201: 不再在进程级全局禁用 Chromium 后台节流（原开关会穿透覆盖所有隐藏的内置浏览器页签、
// 插件 OOPIF 与浮层窗口，导致后台网页 100% 空转）；改为仅在主窗口（WindowManager）与活跃 AI 受控表面
// （BrowserSurfaceManager）按 WebContents 粒度显式设置 backgroundThrottling=false，严守 BUG 0025。

// 保留主窗口管理器引用，供单实例二次拉起（second-instance）与 macOS open-url 回调聚焦窗口
let windowManager: WindowManager | null = null;
const deepLinkController = new DeepLinkController();

// 4. 先抢占系统级单实例锁，失锁直接退出（零文件日志污染）
const hasSingleInstanceLock = acquireSingleInstanceLock(
  () => windowManager,
  (argv) => {
    deepLinkController.handleArgv(argv);
  },
);

if (hasSingleInstanceLock) {
  // 5. 获锁后再初始化主进程持久化文件日志与进程级异常兜底监听
  const verdorPaths = resolveVerdorPaths({
    verdorRootDir: runtimeCtx.verdorRootDir,
    isolated: runtimeCtx.profile === 'isolated',
  });
  initDesktopMainLogger(verdorPaths.desktopLogFile);
  logMainInfo('app', 'Starting VerdorDesktop main process', {
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    runtimeProfile: runtimeCtx.profile,
    runtimeScope: runtimeCtx.scope,
    verdorRootDir: runtimeCtx.verdorRootDir,
  });

  process.on('uncaughtException', (err) => {
    logMainError('process', 'Uncaught exception in main process', {
      message: err.message,
      stack: err.stack,
    });
    console.error('[verdor-desktop] Uncaught exception in main process:', err);
  });

  process.on('unhandledRejection', (reason) => {
    logMainError('process', 'Unhandled promise rejection in main process', {
      reason: reason instanceof Error ? reason.stack || reason.message : String(reason),
    });
    console.error('[verdor-desktop] Unhandled promise rejection in main process:', reason);
  });

  // 6. 仅在允许注册系统 verdor:// 协议时调用 OS 注册（非打包隔离态默认跳过，避免劫持正式版深链）
  if (runtimeCtx.allowDeepLinkProtocolRegistration) {
    registerDeepLinkProtocolClient(app);
  }

  // 必须在 app.whenReady() 之前挂载 macOS open-url 监听，防止冷启动阶段丢失操作系统下发的首条 verdor:// 事件
  app.on('open-url', (event, rawUrl) => {
    event.preventDefault();
    deepLinkController.handleRawUrl(rawUrl);
  });

  // 捕获 Windows / Linux 冷启动经命令行传入的 verdor:// 魔术地址参数
  deepLinkController.handleArgv(process.argv);

  // 7. app.whenReady() 装配主进程服务
  void app.whenReady().then(async () => {
    // 非打包开发运行态下为 macOS Dock 注入带 Apple 安全边距的原生风格图标
    if (process.platform === 'darwin' && !app.isPackaged && app.dock) {
      const dockIconPath =
        resolveAppResourceIconPath('macos-dock.png') ?? resolveAppResourceIconPath('icon.png');
      if (dockIconPath) {
        const dockImage = nativeImage.createFromPath(dockIconPath);
        if (!dockImage.isEmpty()) {
          app.dock.setIcon(dockImage);
        }
      }
    }

    // 清扫上次异常退出可能残留的孤儿 Hub 中继本地桥接套接字
    cleanupStaleRelaySockets();

    const connectionManager = new ConnectionManager({
      verdorRootDir: runtimeCtx.verdorRootDir,
      isolated: runtimeCtx.profile === 'isolated',
      forbiddenLiveVerdorRoots: runtimeCtx.forbiddenLiveVerdorRoots,
      hubSafeStorage: safeStorage,
      hubOpenExternalUrl: (url) => shell.openExternal(url),
    });
    // 启动即初始化本机代理管理器：挂载 app.on('login') 407 双次熔断并同步三路 Electron Session（design/0089）
    try {
      await connectionManager.getProxyManager().initialize();
    } catch (err) {
      logMainError('proxy', 'Failed to initialize desktop ProxyManager', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const initialPrefs = connectionManager.getStore().loadPreferences();
    const initialLocale = resolveEffectiveLocale(
      normalizeUiLanguagePreference(initialPrefs.uiLanguage),
      typeof app.getLocale === 'function' ? app.getLocale() : '',
    );
    setMainLocale(initialLocale);
    connectionManager.setClientLocale(initialLocale);
    const updaterService = new DesktopUpdaterService(connectionManager);
    connectionManager
      .getProxyManager()
      .setActiveDownloadChecker(() => updaterService.hasActiveDownloads());
    // 将随包基线守护服务同步门控注入连接管理器：冷启动需硬性更新时在广播 connected 前原子完成，停留在启卷加载屏提示用户
    connectionManager.attachLocalDaemonSyncGate(updaterService.createConnectionSyncGate());
    // 阶段 A（启动前，仅打包态生效）：清扫陈旧更新残留并在缺失/损坏时从随包 verdor.gz 零网提取基线服务（await 防首连竞态）
    try {
      await updaterService.runBundledDaemonPreStartSync();
    } catch (err) {
      logMainError('updater', 'Pre-start bundled daemon sync failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const browserSurfaces = new BrowserSurfaceManager(
      () => windowManager?.getMainWindow() ?? null,
      (state) => broadcastToWindows(IPC_EVENTS.browserNavigationState, state),
      undefined,
      () => broadcastToWindows(IPC_EVENTS.browserCookiesChanged, undefined),
      undefined,
      (event) => broadcastToWindows(IPC_EVENTS.browserOpenLinkInTab, event),
      (event) => broadcastToWindows(IPC_EVENTS.browserSurfaceDisposed, event),
    );
    browserSurfaces.attachProxyManager(connectionManager.getProxyManager());
    const browserAutomation = new BrowserAutomationController({
      surfaces: browserSurfaces,
      isMainWindowVisible: () => {
        const win = windowManager?.getMainWindow();
        return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
      },
      onControlStateChanged: (event) => {
        connectionManager.publishBrowserTabState(event);
        broadcastToWindows(IPC_EVENTS.browserControlStateChanged, event);
      },
      onTabListChanged: () => {
        connectionManager.notifyBrowserTabsChanged();
      },
      onTabMaterializeRequest: (event) => {
        broadcastToWindows(IPC_EVENTS.browserTabMaterialize, event);
      },
      onElementAnnotated: (annotation) => {
        broadcastToWindows(IPC_EVENTS.browserElementAnnotated, annotation);
      },
    });
    connectionManager.attachBrowserAutomation(browserAutomation);

    let trayManager: TrayManager | null = null;
    let notificationOrchestrator: NotificationOrchestrator | null = null;
    let pluginWindowManager: PluginWindowManager | null = null;
    const computerOverlay = new ExternalWindowDofOverlayManager();
    let computerController: ComputerController;
    const computerControlWindow = new ComputerControlWindowManager({
      onIntent: (intent) => {
        computerController?.handleControlWindowIntent(intent);
      },
      onConfirmDecision: (confirmId, decision) => {
        computerController?.handleControlWindowConfirmDecision(confirmId, decision);
      },
    });
    const computerHelperClient = new ComputerHelperClient();
    computerController = new ComputerController({
      overlayManager: computerOverlay,
      controlWindow: computerControlWindow,
      helperClient: computerHelperClient,
      bridge: connectionManager.getBridge().computerBridgeService,
      desktopVersion: app.getVersion(),
      isMainWindowForeground: () => windowManager?.isMainWindowForeground() ?? false,
      onStateChanged: (snapshot) => {
        broadcastToWindows(IPC_EVENTS.computerStateChanged, snapshot);
        const isActive = Boolean(
          snapshot?.activeLease &&
            snapshot.activeLease.state !== 'idle' &&
            snapshot.activeLease.state !== 'stopped',
        );
        pluginWindowManager?.setComputerUseActive(isActive);
      },
      onHandbackHintChanged: (hint) => {
        broadcastToWindows(IPC_EVENTS.computerHandbackHintChanged, hint);
      },
      onTrayStatusChanged: (trayStatus) => {
        trayManager?.setComputerUseStatus(trayStatus);
      },
    });
    connectionManager.attachComputerController(computerController);

    windowManager = new WindowManager({
      store: connectionManager.getStore(),
      browserSurfaces,
      runtimeProfile: runtimeCtx.profile,
      onMainWindowDetached: () => {
        deepLinkController.markRendererDetached();
      },
      onMainWindowForegroundChanged: (foreground) => {
        computerController.setMainWindowForeground(foreground);
        notificationOrchestrator?.handleMainWindowForegroundChanged(foreground);
      },
      resolveCloseBehavior: () => {
        if (process.platform === 'darwin' || isAppQuitting()) {
          return 'close';
        }
        return trayManager?.hasNativeTray() ? 'hide' : 'minimize';
      },
    });
    deepLinkController.setFocusWindowHandler(() => {
      windowManager?.focusOrCreateMainWindow();
    });
    deepLinkController.setRendererReadyCheck(() => {
      const win = windowManager?.getMainWindow();
      return Boolean(
        win &&
          !win.isDestroyed() &&
          !win.webContents.isDestroyed() &&
          !win.webContents.isLoadingMainFrame(),
      );
    });
    deepLinkController.setBroadcastHandler((event) => {
      broadcastToWindows(IPC_EVENTS.deepLinkReceived, event);
    });
    deepLinkController.setOAuthCallbackHandler((payload) =>
      connectionManager.getHubService().handleOAuthDeepLinkCallback(payload),
    );
    deepLinkController.setHubPairHandler((hubUrl, pairingCode, clientName) =>
      connectionManager.getHubService().pairWithLink(pairingCode, clientName, hubUrl),
    );
    deepLinkController.setDirectPairHandler((pairUri, alias) =>
      connectionManager.consumeDirectPairLink(pairUri, alias),
    );
    const systemNotificationChannel = new SystemNotificationChannel({
      getMainWindow: () => windowManager?.getMainWindow() ?? null,
      onInteraction: (event) => {
        void notificationOrchestrator?.handleInteraction(event);
      },
      onFailure: () => {
        if (notificationOrchestrator) {
          broadcastToWindows(
            IPC_EVENTS.notificationsStatusChanged,
            notificationOrchestrator.getStatus(),
          );
        }
      },
    });
    const notchIslandChannel =
      process.platform === 'darwin'
        ? new NotchIslandChannel({
            desktopVersion: app.getVersion(),
            transport: new NotchHelperClient(),
            isAvailable: () => isNotchHelperAvailable(),
            onAction: (event) => {
              void notificationOrchestrator?.handleInteraction({
                actionId: event.actionId,
                notificationKey: event.notificationKey,
                nodeId: event.nodeId,
                sessionId: event.sessionId,
                approvalId: event.approvalId,
              });
            },
            onStateChanged: () => {
              if (notificationOrchestrator) {
                broadcastToWindows(
                  IPC_EVENTS.notificationsStatusChanged,
                  notificationOrchestrator.getStatus(),
                );
              }
            },
            onReservedBottomChanged: (reservedBottomPt) => {
              computerControlWindow.setTopInsetOffset(reservedBottomPt);
            },
          })
        : null;
    notificationOrchestrator = new NotificationOrchestrator({
      loadPreferences: () => connectionManager.getStore().loadPreferences(),
      isMainWindowForeground: () => windowManager?.isMainWindowForeground() ?? false,
      focusMainWindow: () => {
        windowManager?.focusOrCreateMainWindow();
      },
      getActiveNodeId: () =>
        connectionManager.getFocusedNodeId() ??
        connectionManager.getState().handshake?.daemonId ??
        null,
      getDeviceAlias: (nodeId) => {
        const dev = connectionManager
          .listDevices()
          .find((d) => d.deviceId === nodeId || d.daemonId === nodeId);
        return dev ? dev.alias || dev.hostname || undefined : undefined;
      },
      getConnectedDeviceCount: () => connectionManager.getDevicesState().activeDeviceIds.length,
      systemChannel: systemNotificationChannel,
      notchChannel: notchIslandChannel,
      submitQuickApproval: async ({ sessionId, approvalId, allowOnce, nodeId }) => {
        const targetBridge = nodeId
          ? connectionManager.getBridge().forNode(nodeId)
          : connectionManager.getBridge();
        await targetBridge.sendSessionCommand({
          sessionId,
          resolveApproval: {
            approvalId,
            decision: allowOnce
              ? 'APPROVAL_DECISION_KIND_ALLOW'
              : 'APPROVAL_DECISION_KIND_DENY',
          },
        });
      },
      onNavigate: (event) => {
        broadcastToWindows(IPC_EVENTS.notificationsNavigate, event);
      },
      onStatusChanged: (status) => {
        broadcastToWindows(IPC_EVENTS.notificationsStatusChanged, status);
      },
      onMuteStateChanged: (mutedUntil) => {
        trayManager?.setNotificationsMuted(mutedUntil);
      },
    });

    pluginWindowManager = new PluginWindowManager({
      connectionManager,
      store: connectionManager.getStore(),
      focusMainWindow: () => windowManager?.focusOrCreateMainWindow(),
      onListChanged: (event) => {
        broadcastToWindows(IPC_EVENTS.pluginWindowListChanged, event);
        trayManager?.setPluginWindowsSnapshot(pluginWindowManager?.getTraySnapshot() ?? null);
      },
      onDocked: (event) => {
        broadcastToWindows(IPC_EVENTS.pluginWindowDocked, event);
      },
    });

    const onNoticeForNotifications = (frame: unknown) => {
      void notificationOrchestrator?.handleNoticeFrame(frame as never);
      pluginWindowManager?.handleNoticeFrame(frame as never);
    };
    const onConnStateForNotifications = (state: { status?: string }) => {
      if (state?.status) {
        notificationOrchestrator?.handleConnectionStatusChanged(state.status);
      }
    };
    const onUpdaterForNotifications = (snapshot: unknown) => {
      void notificationOrchestrator?.handleUpdaterSnapshot(snapshot as never);
    };
    const onPowerLock = () => {
      notificationOrchestrator?.handleScreenLockChanged(true);
      pluginWindowManager?.handleScreenLockChanged(true);
    };
    const onPowerUnlock = () => {
      notificationOrchestrator?.handleScreenLockChanged(false);
      pluginWindowManager?.handleScreenLockChanged(false);
    };
    const onPowerResume = () => {
      connectionManager.getRouteOrchestrator().onPowerResume();
      updaterService.onPowerResume();
    };
    const onNativeThemeUpdated = () => {
      void notificationOrchestrator?.handlePreferencesUpdated();
      pluginWindowManager?.broadcastContextRefresh();
    };

    connectionManager.on('notice', onNoticeForNotifications);
    connectionManager.on('stateChanged', onConnStateForNotifications);
    updaterService.on('stateChanged', onUpdaterForNotifications);
    updaterService.startPeriodicChecks();
    powerMonitor?.on?.('lock-screen', onPowerLock);
    powerMonitor?.on?.('unlock-screen', onPowerUnlock);
    powerMonitor?.on?.('resume', onPowerResume);
    nativeTheme?.on?.('updated', onNativeThemeUpdated);
    void notificationOrchestrator.init();

    const quitGuard = new QuitGuardController({
      hasVisibleWindow: () => {
        const win = windowManager?.getMainWindow();
        const mainVisible = Boolean(
          win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
        );
        return mainVisible || hasFocusedAuxiliaryPanelWindow();
      },
      onStateChange: (state) => {
        broadcastToWindows(IPC_EVENTS.quitGuardState, state);
        pluginWindowManager?.broadcastQuitGuardStateToFocusedPanel(state);
      },
      onConfirmQuit: () => {
        markAppQuitting();
        app.quit();
      },
    });
    const uninstallQuitGuard = installQuitGuardHandlers(quitGuard);

    const clientMetrics = new LocalClientMetricsCollector({
      getBrowserViewPids: () => browserSurfaces.getActiveWebContentsPids(),
      getExternalHelpers: () => {
        const helpers: ExternalHelperDescriptor[] = [];
        const notchPid = notificationOrchestrator?.getHelperPid() ?? null;
        if (notchPid) {
          helpers.push({ pid: notchPid, role: 'helper-notch', label: 'verdor-notch-helper' });
        }
        const computerPid = computerController.getHelperPid();
        if (computerPid) {
          helpers.push({
            pid: computerPid,
            role: 'helper-computer',
            label: 'verdor-computer-helper',
          });
        }
        return helpers;
      },
      getSidecarDaemonPid: () => connectionManager.getEphemeralSidecarPid(),
      sampleNativeProcesses: (pids) => connectionManager.sampleLocalClientProcesses(pids),
    });

    let lastTaskManagerShortcut = initialPrefs.taskManagerShortcut ?? '';
    const rebuildApplicationMenu = () => {
      if (!windowManager) return;
      const latestPrefs = connectionManager.getStore().loadPreferences();
      lastTaskManagerShortcut = latestPrefs.taskManagerShortcut ?? '';
      setupApplicationMenu({
        windowManager,
        onQuitAccelerator: () => quitGuard.handleMenuAccelerator(),
        onDirectQuit: () => app.quit(),
        onOpenTaskManager: () => {
          void pluginWindowManager?.openNativePanel('task-manager');
        },
        taskManagerShortcut: latestPrefs.taskManagerShortcut,
      });
    };

    const uninstallSessionPermissions = installAppSessionPermissions({
      getMainWebContents: () => windowManager?.getMainWindow()?.webContents ?? null,
    });
    const artifactCache = new ArtifactDiskCache({
      cacheDir: path.join(app.getPath('userData'), 'artifact-cache'),
    });
    const pluginAssetCache = new PluginAssetDiskCache({
      cacheDir: path.join(app.getPath('userData'), 'plugin-asset-cache'),
    });
    const isArtifactOfflineOnly = () =>
      Boolean(connectionManager.getStore().loadPreferences().artifactWebOfflineOnly);
    const {
      controller: artifactProtocolController,
      unregister: unregisterArtifactProtocol,
    } = registerArtifactProtocolHandler(connectionManager, artifactCache, {
      isOfflineOnly: isArtifactOfflineOnly,
    });
    const { guard: networkGuard, dispose: disposeNetworkGuard } = installMainNetworkGuard({
      isArtifactOfflineOnly,
      resolveArtifactId: (originHash) =>
        artifactProtocolController.resolveOriginBinding(originHash)?.artifactId,
      onBlockedRequest: (report) => {
        broadcastToWindows(IPC_EVENTS.artifactNetworkBlocked, report);
      },
    });
    const unregisterIpc = registerVerdorIpc(
      connectionManager,
      browserSurfaces,
      windowManager,
      updaterService,
      deepLinkController,
      browserAutomation,
      computerController,
      notificationOrchestrator,
      {
        onLocaleChanged: () => {
          rebuildApplicationMenu();
          windowManager?.refreshLocale();
          browserSurfaces.refreshLocale();
          computerController.refreshLocale();
          trayManager?.refreshLocale();
          pluginWindowManager?.broadcastContextRefresh();
        },
        onPreferencesUpdated: () => {
          pluginWindowManager?.broadcastContextRefresh();
          const nextShortcut =
            connectionManager.getStore().loadPreferences().taskManagerShortcut ?? '';
          if (nextShortcut !== lastTaskManagerShortcut) {
            rebuildApplicationMenu();
          }
        },
        artifactDeps: {
          cache: artifactCache,
          protocolController: artifactProtocolController,
          networkGuard,
        },
        pluginWindows: pluginWindowManager,
        clientMetrics,
      },
    );
    const unregisterPluginProtocol = registerPluginProtocolHandler(connectionManager, {
      cache: pluginAssetCache,
    });

    const prevConnectedNodeIds = new Set<string>(
      connectionManager.getDevicesState().activeDeviceIds,
    );
    const onDevicesStateForCleanup = (snapshot: DevicesStateSnapshot) => {
      const nextConnected = new Set<string>(snapshot?.activeDeviceIds ?? []);
      for (const disconnectedNodeId of prevConnectedNodeIds) {
        if (!nextConnected.has(disconnectedNodeId)) {
          clearPluginOriginBindingsForNode(disconnectedNodeId);
          artifactProtocolController.clearBindingsForNode(disconnectedNodeId);
          notificationOrchestrator?.handleNodeDisconnected(disconnectedNodeId);
          pluginWindowManager?.handleNodeDisconnected(disconnectedNodeId);
        }
      }
      prevConnectedNodeIds.clear();
      for (const activeNodeId of nextConnected) {
        prevConnectedNodeIds.add(activeNodeId);
      }
      trayManager?.setPluginWindowsSnapshot(pluginWindowManager?.getTraySnapshot() ?? null);
      pluginWindowManager?.broadcastContextRefresh();
    };
    connectionManager.on('devicesStateChanged', onDevicesStateForCleanup);

    trayManager = new TrayManager({
      environmentLabel:
        runtimeCtx.profile === 'isolated'
          ? runtimeCtx.scope === 'project'
            ? 'Dev Project'
            : 'Dev Isolated'
          : undefined,
      onActivateMainWindow: () => windowManager?.focusOrCreateMainWindow(),
      onQuitRequested: () => {
        markAppQuitting();
        app.quit();
      },
      onComputerTakeover: () => {
        void computerController.takeover();
      },
      onComputerStop: () => {
        void computerController.stop();
      },
      onToggleNotificationMute: () => {
        if (!notificationOrchestrator) return;
        const currentMuted = notificationOrchestrator.getStatus().mutedUntilUnixMs;
        notificationOrchestrator.setMuteUntil(currentMuted ? null : Date.now() + 60 * 60 * 1000);
      },
      onToggleAllPluginOverlays: () => {
        pluginWindowManager?.toggleAllOverlays();
      },
      onFocusPluginWindow: (item) => {
        pluginWindowManager?.focusWindowByKey(item.nodeId, item.pluginId, item.windowKey);
      },
      onClosePluginWindow: (item) => {
        pluginWindowManager?.closeWindow({
          nodeId: item.nodeId,
          pluginId: item.pluginId,
          windowKey: item.windowKey,
        });
      },
      onCloseAllPluginWindows: () => {
        pluginWindowManager?.closeWindow();
      },
    });
    trayManager.init();
    trayManager.setPluginWindowsSnapshot(pluginWindowManager.getTraySnapshot());
    connectionManager.on('stateChanged', (state) => {
      trayManager.setStatus(state.status);
    });

    rebuildApplicationMenu();
    registerAppLifecycle({
      connectionManager,
      windowManager,
      trayManager,
      disposeComputerUse: () => computerController.dispose('app_shutdown'),
      disposeNotifications: () => notificationOrchestrator?.dispose(),
      disposePluginWindows: () => pluginWindowManager?.dispose(),
      unregisterIpc: () => {
        connectionManager.off('notice', onNoticeForNotifications);
        connectionManager.off('stateChanged', onConnStateForNotifications);
        connectionManager.off('devicesStateChanged', onDevicesStateForCleanup);
        updaterService.off('stateChanged', onUpdaterForNotifications);
        updaterService.dispose();
        powerMonitor?.off?.('lock-screen', onPowerLock);
        powerMonitor?.off?.('unlock-screen', onPowerUnlock);
        powerMonitor?.off?.('resume', onPowerResume);
        nativeTheme?.off?.('updated', onNativeThemeUpdated);
        browserAutomation.revokeAll('app_shutdown');
        deepLinkController.dispose();
        clearAllPluginOriginBindings();
        uninstallQuitGuard();
        uninstallSessionPermissions();
        unregisterPluginProtocol();
        unregisterIpc();
        disposeNetworkGuard();
        unregisterArtifactProtocol();
      },
    });

    windowManager.createMainWindow();
  });
}
