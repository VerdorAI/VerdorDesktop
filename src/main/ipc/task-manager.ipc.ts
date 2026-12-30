/**
 * `[Main]` Verdor 内部原生任务管理器物理强只读 IPC 注册与双源合并快照编排模块（`design/0101`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，严守以下四条安全与稳定性红线：
 * 1. **发送方窗口类型硬守卫**：全部 `IPC_TASK_MANAGER.*` 处理器逐调用核验
 *    `getAuxiliaryWindowKind(BrowserWindow.fromWebContents(event.sender)) === 'native-panel'`，
 *    任何第三方插件窗口或未授权窗口调用均立即拒绝 `PERMISSION_DENIED`；
 * 2. **三层物理强只读**：仅注册只读设备列举、只读快照拉取、只读实时流订阅、只读目标节点切换与
 *    主窗口只读会话定位跳转，绝不提供任何终止进程、关闭协程或写状态入口；
 * 3. **多机拓扑感知合并**：仅当观测目标为本机节点时经 {@link LocalClientMetricsCollector} 合并
 *    桌面端 Electron + 原生辅助进程树，切至远端设备时强制返回 `desktopProcesses: []`；
 * 4. **macOS 冷重建跳转防丢失（`Carbon P1-5`）**：若主工作台窗口已关闭（驻留 Dock）或仍在加载主帧，
 *    `focusSession` 将 `{ nodeId, sessionId }` 写入单槽 `pendingNavigation` 缓冲队列，待新主窗
 *    `did-finish-load` 触发后一次性冲刷 `IPC_EVENTS.notificationsNavigate`。
 *
 * @packageDocumentation
 */

import { BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import {
  IPC_EVENTS,
  IPC_INVOKE,
  IPC_TASK_MANAGER,
} from '../../shared/contracts/channels';
import type {
  DeviceActiveLinkKind,
  DevicesStateSnapshot,
  RemoteTransportKind,
} from '../../shared/types/connection';
import type { NotificationNavigateEvent } from '../../shared/types/notifications';
import {
  DEFAULT_TASK_MANAGER_INTERVAL_MS,
  type CombinedRuntimeSnapshotDto,
  type ObservableDeviceSummaryDto,
  type RuntimeMonitorSnapshotDto,
  type TaskManagerStreamStatusDto,
} from '../../shared/types/task-manager';
import { getAuxiliaryWindowKind } from '../app/auxiliary-window';
import type { WindowManager } from '../app/window-manager';
import type { ConnectionManager } from '../connection-manager';
import type { LocalClientMetricsCollector } from '../monitor/client-metrics';
import type { PluginWindowManager } from '../plugin-window';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出注册依赖、返回句柄与纯判断辅助
// ==============================

/** `[Main]` {@link registerTaskManagerIpc} 所需主进程依赖集合。 */
export interface RegisterTaskManagerIpcDeps {
  readonly manager: ConnectionManager;
  readonly windows: WindowManager;
  readonly pluginWindows?: PluginWindowManager;
  readonly clientMetrics: LocalClientMetricsCollector;
}

/** `[Main]` {@link registerTaskManagerIpc} 注册句柄（含全部已注册通道、主窗就绪回执与幂等清理函数）。 */
export interface RegisteredTaskManagerIpc {
  readonly channels: readonly string[];
  /**
   * 通知主进程某个 `webContents` 的渲染层 `<NotificationsCoordinator />` 已挂载并开始监听
   * `IPC_EVENTS.notificationsNavigate`，触发冷重建单槽 `pendingNavigation` 精准冲刷（Carbon P0-1）。
   */
  readonly notifyMainWindowRendererReady: (webContentsId: number) => void;
  readonly dispose: () => void;
}

const MIN_MONITOR_INTERVAL_MS = 1_000;
const MAX_MONITOR_INTERVAL_MS = 10_000;

/**
 * 判断错误是否为旧版守护服务尚未实现监控 RPC 导致的 `UNIMPLEMENTED`（gRPC code `12` / HTTP `501`）。
 */
export function isMonitorUnimplementedError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const code = (err as { grpcCode?: unknown; code?: unknown }).grpcCode ??
      (err as { code?: unknown }).code;
    if (code === 12 || code === 'UNIMPLEMENTED' || code === 'unimplemented') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\bunimplemented\b|\[gRPC\s+(?:UNIMPLEMENTED|12)\]/i.test(msg);
}

// ==============================
// 导出主进程任务管理器 IPC 注册入口
// ==============================

/**
 * `[Main]` 注册主窗口唤出/快照通道与 `'native-panel'` 专属只读 `IPC_TASK_MANAGER.*` 处理器。
 */
export function registerTaskManagerIpc(
  deps: RegisterTaskManagerIpcDeps,
): RegisteredTaskManagerIpc {
  const { manager, windows, pluginWindows, clientMetrics } = deps;

  interface ActiveSubscription {
    readonly key: string;
    readonly subId: string;
    readonly sender: WebContents;
    readonly win: BrowserWindow;
    readonly targetNodeId: string;
    readonly isLocalNode: boolean;
    cancelStream: (() => void) | null;
    fallbackTimer: ReturnType<typeof setInterval> | null;
    disposed: boolean;
    lastState: TaskManagerStreamStatusDto['state'] | null;
    /** 有界单槽（1 in-flight + 1 latest pending drop-oldest）与流代际号，防慢帧堆积及覆盖断连状态。 */
    streamGeneration: number;
    inFlightEmit: boolean;
    pendingEmit: { readonly gen: number; readonly task: () => Promise<void> } | null;
    readonly cleanup: () => void;
  }

  const activeSubscriptions = new Map<string, ActiveSubscription>();

  // 单槽冷重建待跳转缓冲（最新一次点击生效，等待主窗 React <NotificationsCoordinator /> 就绪后冲刷，Carbon P0-1）
  let pendingNavigation: NotificationNavigateEvent | null = null;
  const readyRendererWcIds = new Set<number>();
  const attachedMainWindowResetCleanups = new Map<number, () => void>();

  const attachMainWindowResetHooks = (win: BrowserWindow): void => {
    const wc = win.webContents;
    if (!wc || typeof wc.id !== 'number') return;
    const wcId = wc.id;
    if (attachedMainWindowResetCleanups.has(wcId)) return;

    const onStartNav = (
      _event: unknown,
      _url: string,
      _isInPlace: boolean,
      isMainFrame: boolean,
    ) => {
      if (isMainFrame !== false) {
        readyRendererWcIds.delete(wcId);
      }
    };
    const onGone = () => {
      readyRendererWcIds.delete(wcId);
    };
    const onDestroyed = () => {
      readyRendererWcIds.delete(wcId);
      cleanup();
    };
    const cleanup = () => {
      attachedMainWindowResetCleanups.delete(wcId);
      wc.off?.('did-start-navigation', onStartNav);
      wc.off?.('render-process-gone', onGone);
      wc.off?.('destroyed', onDestroyed);
      win.off?.('closed', onDestroyed);
    };

    attachedMainWindowResetCleanups.set(wcId, cleanup);
    wc.on?.('did-start-navigation', onStartNav);
    wc.on?.('render-process-gone', onGone);
    wc.once?.('destroyed', onDestroyed);
    win.once?.('closed', onDestroyed);
  };

  const flushPendingNavigationForWindow = (win: BrowserWindow): void => {
    const nav = pendingNavigation;
    pendingNavigation = null;
    if (!nav || win.isDestroyed() || win.webContents.isDestroyed()) {
      return;
    }
    win.webContents.send(IPC_EVENTS.notificationsNavigate, nav);
  };

  const notifyMainWindowRendererReady = (webContentsId: number): void => {
    if (disposed || typeof webContentsId !== 'number') return;
    readyRendererWcIds.add(webContentsId);
    const mainWin = windows.getMainWindow();
    if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isDestroyed()) {
      return;
    }
    if (mainWin.webContents.id !== webContentsId) {
      return;
    }
    attachMainWindowResetHooks(mainWin);
    if (pendingNavigation) {
      flushPendingNavigationForWindow(mainWin);
    }
  };

  const onDevicesStateChanged = (snapshot: DevicesStateSnapshot) => {
    const activeIds = new Set<string>(snapshot?.activeDeviceIds ?? []);
    if (Array.isArray(snapshot?.devices)) {
      for (const dev of snapshot.devices) {
        if (dev.status === 'connected') {
          activeIds.add(dev.deviceId);
          if (dev.daemonId) activeIds.add(dev.daemonId);
        }
      }
    }
    for (const sub of Array.from(activeSubscriptions.values())) {
      if (sub.disposed) continue;
      if (!activeIds.has(sub.targetNodeId)) {
        if (sub.lastState !== 'disconnected') {
          sub.streamGeneration += 1;
          sub.pendingEmit = null;
          sub.lastState = 'disconnected';
          sendStatusSafe(sub.sender, sub.subId, {
            state: 'disconnected',
            nodeId: sub.targetNodeId,
          });
        }
      }
    }
  };
  manager.on?.('devicesStateChanged', onDevicesStateChanged);

  // 1. 主工作台入口：单实例唤出或聚焦原生任务管理器窗口
  ipcMain.handle(IPC_INVOKE.taskManagerOpen, async (_event, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    const explicitNodeId = typeof args[0] === 'string' && args[0].trim() ? args[0].trim() : undefined;
    const targetNodeId = explicitNodeId ?? scopedNodeId;
    await pluginWindows?.openNativePanel(
      'task-manager',
      targetNodeId ? { nodeId: targetNodeId } : undefined,
    );
  });

  // 2. 主工作台/定向只读 RPC：拉取目标守护节点单次运行时观测快照
  ipcMain.handle(IPC_INVOKE.nodeGetRuntimeMonitorSnapshot, (_event, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const opts =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as { readonly includeChildProcesses?: boolean })
        : undefined;
    return fetchDaemonSnapshot(manager, nodeId, opts);
  });

  // 3. 原生面板专属：列举全部可观测设备摘要（强校验 'native-panel'）
  ipcMain.handle(IPC_TASK_MANAGER.listDevices, (event): ObservableDeviceSummaryDto[] => {
    assertNativePanelSender(event);
    return collectObservableDevices(manager);
  });

  // 4. 原生面板专属：原地切换目标观测设备（强校验 'native-panel'）
  ipcMain.handle(IPC_TASK_MANAGER.switchTargetNode, (event, rawNodeId: unknown): void => {
    const win = assertNativePanelSender(event);
    const nodeId = typeof rawNodeId === 'string' ? rawNodeId.trim() : '';
    if (!nodeId) {
      throw new Error('INVALID_ARGUMENT: nodeId must be a non-empty string');
    }
    pluginWindows?.setNativePanelTargetNode(win, nodeId);
  });

  // 5. 原生面板专属：拉取一次合并快照（仅本机节点合并桌面端进程树）
  ipcMain.handle(
    IPC_TASK_MANAGER.getSnapshot,
    async (
      event,
      rawNodeId: unknown,
      rawOpts?: { readonly includeChildProcesses?: boolean },
    ): Promise<CombinedRuntimeSnapshotDto> => {
      assertNativePanelSender(event);
      const targetNodeId = resolveTargetNodeId(manager, rawNodeId);
      const isLocalNode = isLocalObservableNode(manager, targetNodeId);
      const opts =
        rawOpts && typeof rawOpts === 'object'
          ? { includeChildProcesses: rawOpts.includeChildProcesses }
          : undefined;

      try {
        const daemon = await fetchDaemonSnapshot(manager, targetNodeId, opts);
        return buildCombinedSnapshot(targetNodeId, isLocalNode, daemon, clientMetrics);
      } catch (err) {
        if (isMonitorUnimplementedError(err)) {
          return buildCombinedSnapshot(targetNodeId, isLocalNode, null, clientMetrics, {
            daemonUnimplemented: true,
          });
        }
        return buildCombinedSnapshot(targetNodeId, isLocalNode, null, clientMetrics, {
          daemonErrorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 6. 原生面板专属：订阅实时观测流（断连不毁窗，旧版 Daemon 本机降级保留桌面端定时采集）
  ipcMain.handle(
    IPC_TASK_MANAGER.subscribe,
    (
      event,
      rawReq: {
        readonly subId?: string;
        readonly nodeId?: string;
        readonly intervalMs?: number;
        readonly includeChildProcesses?: boolean;
      },
    ): { readonly ok: boolean; readonly subId: string } => {
      const win = assertNativePanelSender(event);
      const sender = event.sender;
      const subId =
        typeof rawReq?.subId === 'string' && rawReq.subId.trim()
          ? rawReq.subId.trim()
          : `tm-${Date.now().toString(36)}`;
      const key = `${sender.id}::${subId}`;

      // 同一窗口（含 ⌘R 重载或切设备重订）仅保留单一活跃观测流，防止旧流与降级定时器泄漏（Carbon P1-3）
      for (const existing of Array.from(activeSubscriptions.values())) {
        if (existing.sender.id === sender.id) {
          existing.cleanup();
        }
      }

      const targetNodeId = resolveTargetNodeId(manager, rawReq?.nodeId);
      const isLocalNode = isLocalObservableNode(manager, targetNodeId);
      const intervalMs = clampIntervalMs(rawReq?.intervalMs);
      const includeChildProcesses = rawReq?.includeChildProcesses ?? true;

      const sub: ActiveSubscription = {
        key,
        subId,
        sender,
        win,
        targetNodeId,
        isLocalNode,
        cancelStream: null,
        fallbackTimer: null,
        disposed: false,
        lastState: 'connecting',
        streamGeneration: 1,
        inFlightEmit: false,
        pendingEmit: null,
        cleanup: () => {
          if (sub.disposed) return;
          sub.disposed = true;
          sub.streamGeneration += 1;
          sub.pendingEmit = null;
          activeSubscriptions.delete(key);
          if (sub.fallbackTimer !== null) {
            clearInterval(sub.fallbackTimer);
            sub.fallbackTimer = null;
          }
          const cancel = sub.cancelStream;
          sub.cancelStream = null;
          if (cancel) {
            try {
              cancel();
            } catch {
              // 忽略取消流竞态异常
            }
          }
          sender.off?.('destroyed', onCleanup);
          sender.off?.('render-process-gone', onCleanup);
          sender.off?.('did-start-navigation', onDidStartNavigation);
          win.off?.('closed', onCleanup);
        },
      };

      const onCleanup = () => {
        sub.cleanup();
      };
      const onDidStartNavigation = (
        _navEvent: unknown,
        _url: string,
        _isInPlace: boolean,
        isMainFrame: boolean,
      ) => {
        if (isMainFrame !== false) {
          sub.cleanup();
        }
      };

      activeSubscriptions.set(key, sub);
      sender.once?.('destroyed', onCleanup);
      sender.once?.('render-process-gone', onCleanup);
      sender.on?.('did-start-navigation', onDidStartNavigation);
      win.once?.('closed', onCleanup);

      const drainEmit = () => {
        if (sub.inFlightEmit || sub.disposed || sender.isDestroyed()) return;
        const next = sub.pendingEmit;
        if (!next) return;
        sub.pendingEmit = null;
        if (next.gen !== sub.streamGeneration) {
          return;
        }
        sub.inFlightEmit = true;
        void Promise.resolve()
          .then(async () => {
            if (sub.disposed || sender.isDestroyed() || next.gen !== sub.streamGeneration) return;
            await next.task();
          })
          .catch(() => {
            // 单帧合并异常不影响后续帧
          })
          .finally(() => {
            sub.inFlightEmit = false;
            if (sub.pendingEmit && !sub.disposed && !sender.isDestroyed()) {
              drainEmit();
            }
          });
      };

      // 有界 1-in-flight + 1-latest-pending（drop-oldest）背压合并，杜绝慢采样堆积及过期帧覆写断连态。
      const enqueueEmit = (gen: number, task: () => Promise<void>) => {
        if (sub.disposed || sender.isDestroyed() || gen !== sub.streamGeneration) return;
        sub.pendingEmit = { gen, task };
        drainEmit();
      };

      const startDesktopOnlyUnimplementedFallback = () => {
        sub.streamGeneration += 1;
        sub.pendingEmit = null;
        const fallbackGen = sub.streamGeneration;
        sub.lastState = 'unimplemented';
        sendStatusSafe(sender, subId, {
          state: 'unimplemented',
          nodeId: targetNodeId,
        });
        if (!isLocalNode || sub.disposed) {
          return;
        }
        const emitDesktopOnly = () => {
          enqueueEmit(fallbackGen, async () => {
            const combined = await buildCombinedSnapshot(
              targetNodeId,
              true,
              null,
              clientMetrics,
              { daemonUnimplemented: true },
            );
            if (sub.disposed || sender.isDestroyed() || fallbackGen !== sub.streamGeneration) return;
            sendFrameSafe(sender, subId, combined);
          });
        };
        emitDesktopOnly();
        if (sub.fallbackTimer === null && !sub.disposed) {
          sub.fallbackTimer = setInterval(emitDesktopOnly, intervalMs);
        }
      };

      const handleStreamFailure = (err: unknown) => {
        if (sub.disposed || sender.isDestroyed()) return;
        if (isMonitorUnimplementedError(err)) {
          startDesktopOnlyUnimplementedFallback();
          return;
        }
        sub.streamGeneration += 1;
        sub.pendingEmit = null;
        const message = err instanceof Error ? err.message : String(err);
        const state: TaskManagerStreamStatusDto['state'] = isDisconnectedLikeError(err, message)
          ? 'disconnected'
          : 'error';
        sub.lastState = state;
        sendStatusSafe(sender, subId, {
          state,
          nodeId: targetNodeId,
          message,
        });
      };

      sendStatusSafe(sender, subId, {
        state: 'connecting',
        nodeId: targetNodeId,
      });

      const activeStreamGen = sub.streamGeneration;
      try {
        sub.cancelStream = startDaemonMonitorWatch(
          manager,
          targetNodeId,
          { intervalMs, includeChildProcesses },
          (daemonSnapshot) => {
            if (sub.disposed || sender.isDestroyed()) return;
            enqueueEmit(activeStreamGen, async () => {
              const combined = await buildCombinedSnapshot(
                targetNodeId,
                isLocalNode,
                daemonSnapshot,
                clientMetrics,
              );
              if (sub.disposed || sender.isDestroyed() || activeStreamGen !== sub.streamGeneration) {
                return;
              }
              if (sub.lastState !== 'streaming') {
                sub.lastState = 'streaming';
                sendStatusSafe(sender, subId, {
                  state: 'streaming',
                  nodeId: targetNodeId,
                });
              }
              sendFrameSafe(sender, subId, combined);
            });
          },
          (err) => {
            handleStreamFailure(err);
          },
        );
      } catch (err) {
        handleStreamFailure(err);
      }

      return { ok: true, subId };
    },
  );

  // 7. 原生面板专属：取消指定只读实时订阅流
  ipcMain.handle(
    IPC_TASK_MANAGER.unsubscribe,
    (event, rawReq: string | { readonly subId?: string }): void => {
      assertNativePanelSender(event);
      const subId =
        typeof rawReq === 'string'
          ? rawReq.trim()
          : typeof rawReq?.subId === 'string'
            ? rawReq.subId.trim()
            : '';
      if (!subId) return;
      const key = `${event.sender.id}::${subId}`;
      const existing = activeSubscriptions.get(key);
      if (existing) {
        existing.cleanup();
      }
    },
  );

  // 8. 原生面板专属：只读会话定位跳转（唤醒/冷重建主窗口并冲刷单槽 pendingNavigation）
  ipcMain.handle(
    IPC_TASK_MANAGER.focusSession,
    (
      event,
      rawReq: { readonly nodeId?: string; readonly sessionId?: string },
    ): boolean => {
      assertNativePanelSender(event);
      const cleanSessionId =
        typeof rawReq?.sessionId === 'string' ? rawReq.sessionId.trim() : '';
      if (!cleanSessionId) {
        return false;
      }
      const cleanNodeId = typeof rawReq?.nodeId === 'string' ? rawReq.nodeId.trim() : '';
      const navPayload: NotificationNavigateEvent = {
        ...(cleanNodeId ? { nodeId: cleanNodeId } : {}),
        sessionId: cleanSessionId,
      };

      const existingMain = windows.getMainWindow();
      const existingWcId =
        existingMain && !existingMain.isDestroyed() && !existingMain.webContents.isDestroyed()
          ? existingMain.webContents.id
          : null;
      const existingReady = Boolean(
        existingMain &&
          existingWcId !== null &&
          readyRendererWcIds.has(existingWcId) &&
          existingMain.webContents.isLoadingMainFrame?.() !== true,
      );

      if (existingMain && existingReady) {
        pendingNavigation = null;
        windows.focusOrCreateMainWindow();
        existingMain.webContents.send(IPC_EVENTS.notificationsNavigate, navPayload);
        return true;
      }

      // 主窗已关闭（如 macOS 常驻 Dock）或 React 监听尚未完成挂载：写入单槽 pendingNavigation，
      // 严禁在 did-finish-load 过早冲刷（此时异步 bootstrapRendererI18n + createRoot 尚未挂载 onNavigate），
      // 严格等待 <NotificationsCoordinator /> 上报上下文后经 notifyMainWindowRendererReady 精准冲刷（Carbon P0-1）。
      pendingNavigation = navPayload;
      const mainWin = windows.focusOrCreateMainWindow();
      if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isDestroyed()) {
        return false;
      }

      attachMainWindowResetHooks(mainWin);
      const wcId = mainWin.webContents.id;
      if (
        typeof wcId === 'number' &&
        readyRendererWcIds.has(wcId) &&
        mainWin.webContents.isLoadingMainFrame?.() !== true
      ) {
        flushPendingNavigationForWindow(mainWin);
      }

      return true;
    },
  );

  const channels = [
    IPC_INVOKE.taskManagerOpen,
    IPC_INVOKE.nodeGetRuntimeMonitorSnapshot,
    IPC_TASK_MANAGER.listDevices,
    IPC_TASK_MANAGER.switchTargetNode,
    IPC_TASK_MANAGER.getSnapshot,
    IPC_TASK_MANAGER.subscribe,
    IPC_TASK_MANAGER.unsubscribe,
    IPC_TASK_MANAGER.focusSession,
  ] as const;

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    pendingNavigation = null;
    readyRendererWcIds.clear();
    for (const cleanup of Array.from(attachedMainWindowResetCleanups.values())) {
      cleanup();
    }
    attachedMainWindowResetCleanups.clear();
    manager.off?.('devicesStateChanged', onDevicesStateChanged);
    for (const sub of Array.from(activeSubscriptions.values())) {
      sub.cleanup();
    }
    activeSubscriptions.clear();
  };

  return { channels, notifyMainWindowRendererReady, dispose };
}

// ==============================
// 私有安全守卫、设备归纳与双源合并辅助
// ==============================

function assertNativePanelSender(event: IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || getAuxiliaryWindowKind(win) !== 'native-panel') {
    throw new Error('PERMISSION_DENIED: Task Manager IPC is restricted to native-panel windows');
  }
  return win;
}

function clampIntervalMs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_TASK_MANAGER_INTERVAL_MS;
  }
  return Math.max(MIN_MONITOR_INTERVAL_MS, Math.min(MAX_MONITOR_INTERVAL_MS, Math.round(raw)));
}

function resolveTargetNodeId(manager: ConnectionManager, rawNodeId: unknown): string {
  const explicit = typeof rawNodeId === 'string' ? rawNodeId.trim() : '';
  if (explicit) return explicit;
  const focused =
    typeof manager.getFocusedNodeId === 'function' ? manager.getFocusedNodeId() : null;
  if (focused) return focused;
  const local = typeof manager.getLocalNodeId === 'function' ? manager.getLocalNodeId() : null;
  if (local) return local;
  return manager.getState?.()?.handshake?.daemonId?.trim() || 'local';
}

function isLocalObservableNode(manager: ConnectionManager, nodeId: string): boolean {
  const clean = nodeId.trim();
  const localNodeId =
    typeof manager.getLocalNodeId === 'function' ? manager.getLocalNodeId() : null;
  if (localNodeId && (clean === localNodeId || clean === 'local')) {
    return true;
  }
  const devices = typeof manager.listDevices === 'function' ? manager.listDevices() : [];
  if (devices.length > 0) {
    const matched = devices.find((d) => d.deviceId === clean || d.daemonId === clean);
    if (matched) {
      return Boolean(matched.isLocal);
    }
    return false;
  }
  const state = manager.getState?.();
  if (!state?.isLocalTransport) return false;
  const hsDaemonId = state.handshake?.daemonId?.trim() || '';
  return !clean || clean === 'local' || clean === 'default' || (Boolean(hsDaemonId) && clean === hsDaemonId);
}

function mapDeviceStatus(
  status: string | undefined,
  reconnecting?: boolean,
): ObservableDeviceSummaryDto['status'] {
  if (reconnecting) return 'reconnecting';
  switch (status) {
    case 'connected':
      return 'connected';
    case 'connecting':
      return 'connecting';
    case 'reconnecting':
      return 'reconnecting';
    case 'error':
      return 'error';
    default:
      return 'disconnected';
  }
}

function mapDeviceTransportKind(
  isLocal: boolean,
  activeLinkKind: DeviceActiveLinkKind | undefined,
): RemoteTransportKind | 'local' | undefined {
  if (isLocal || activeLinkKind === 'local_uds') return 'local';
  switch (activeLinkKind) {
    case 'lan':
    case 'tailscale':
    case 'custom_direct':
      return 'direct_tcp';
    case 'ssh_tunnel':
      return 'ssh_tunnel';
    case 'connect_https':
      return 'connect_https';
    case 'hub_zk_relay':
      return 'hub_zk_relay';
    default:
      return undefined;
  }
}

function collectObservableDevices(manager: ConnectionManager): ObservableDeviceSummaryDto[] {
  const devices = typeof manager.listDevices === 'function' ? manager.listDevices() : [];
  if (devices.length > 0) {
    return devices.map((d) => {
      const transportKind = mapDeviceTransportKind(Boolean(d.isLocal), d.activeLinkKind);
      return {
        nodeId: d.deviceId,
        daemonId: d.daemonId || d.deviceId,
        alias: (d.alias || d.hostname || d.deviceId).trim(),
        ...(d.colorToken ? { colorToken: d.colorToken } : {}),
        isLocal: Boolean(d.isLocal),
        status: mapDeviceStatus(d.status, d.reconnecting),
        ...(transportKind ? { transportKind } : {}),
        ...(d.hostname ? { hostname: d.hostname } : {}),
      };
    });
  }

  const state = manager.getState?.();
  if (state?.status === 'connected' && state.handshake) {
    const id = state.handshake.daemonId?.trim() || 'local';
    return [
      {
        nodeId: id,
        daemonId: id,
        alias: state.handshake.hostname?.trim() || id,
        isLocal: Boolean(state.isLocalTransport),
        status: mapDeviceStatus(state.status, state.reconnecting),
        ...(state.isLocalTransport ? { transportKind: 'local' as const } : {}),
        ...(state.handshake.hostname ? { hostname: state.handshake.hostname } : {}),
      },
    ];
  }

  return [];
}

function fetchDaemonSnapshot(
  manager: ConnectionManager,
  nodeId: string | undefined,
  opts?: { readonly includeChildProcesses?: boolean },
): Promise<RuntimeMonitorSnapshotDto> {
  if (typeof manager.getRuntimeMonitorSnapshot === 'function') {
    return manager.getRuntimeMonitorSnapshot(opts, nodeId);
  }
  return resolveScopedBridge(manager, nodeId).getRuntimeMonitorSnapshot(opts);
}

function startDaemonMonitorWatch(
  manager: ConnectionManager,
  nodeId: string,
  opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
  onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
  onError: (err: Error) => void,
): () => void {
  if (typeof manager.watchRuntimeMonitor === 'function') {
    return manager.watchRuntimeMonitor(opts, onSnapshot, onError, nodeId);
  }
  return resolveScopedBridge(manager, nodeId).watchRuntimeMonitor(opts, onSnapshot, onError);
}

async function buildCombinedSnapshot(
  nodeId: string,
  isLocalNode: boolean,
  daemon: RuntimeMonitorSnapshotDto | null,
  clientMetrics: LocalClientMetricsCollector,
  extra?: { readonly daemonUnimplemented?: boolean; readonly daemonErrorMessage?: string },
): Promise<CombinedRuntimeSnapshotDto> {
  const daemonCpuReady = Boolean(daemon?.host.cpuSampleReady);
  const daemonCpu = daemonCpuReady ? daemon!.host.verdorTotalCpuPercent : 0;
  const daemonRss = daemon?.host.verdorTotalRssBytes ?? 0;

  if (!isLocalNode) {
    return {
      nodeId,
      isLocalNode: false,
      sampledUnixMs: daemon?.sampledUnixMs || Date.now(),
      daemon,
      desktopProcesses: [],
      desktopTotalCpuPercent: 0,
      desktopTotalRssBytes: 0,
      combinedCpuPercent: daemonCpuReady ? roundTenths(Math.min(100, daemonCpu)) : 0,
      combinedRssBytes: daemonRss,
      combinedCpuReady: daemonCpuReady,
      desktopCpuReady: false,
      samplePartial: Boolean(daemon?.host.samplePartial),
      ...(extra?.daemonUnimplemented ? { daemonUnimplemented: true } : {}),
      ...(extra?.daemonErrorMessage ? { daemonErrorMessage: extra.daemonErrorMessage } : {}),
    };
  }

  const local = await clientMetrics.collect();
  const hasDesktop = local.processes.length > 0;
  const desktopCpuReady = hasDesktop && local.cpuSampleReady;
  const desktopCpu = desktopCpuReady ? local.totalCpuPercent : 0;
  const combinedCpuReady = daemon
    ? daemonCpuReady && (!hasDesktop || desktopCpuReady)
    : desktopCpuReady;

  return {
    nodeId,
    isLocalNode: true,
    sampledUnixMs: daemon?.sampledUnixMs || local.sampledUnixMs,
    daemon,
    desktopProcesses: local.processes,
    desktopTotalCpuPercent: desktopCpu,
    desktopTotalRssBytes: local.totalRssBytes,
    combinedCpuPercent: combinedCpuReady ? roundTenths(Math.min(100, daemonCpu + desktopCpu)) : 0,
    combinedRssBytes: daemonRss + local.totalRssBytes,
    combinedCpuReady,
    desktopCpuReady,
    ...(local.memoryMetricKind ? { desktopMemoryMetricKind: local.memoryMetricKind } : {}),
    samplePartial: Boolean(daemon?.host.samplePartial || local.samplePartial),
    ...(extra?.daemonUnimplemented ? { daemonUnimplemented: true } : {}),
    ...(extra?.daemonErrorMessage ? { daemonErrorMessage: extra.daemonErrorMessage } : {}),
  };
}

function sendFrameSafe(
  sender: WebContents,
  subId: string,
  snapshot: CombinedRuntimeSnapshotDto,
): void {
  if (sender.isDestroyed()) return;
  sender.send(IPC_TASK_MANAGER.frame, { subId, snapshot });
}

function sendStatusSafe(
  sender: WebContents,
  subId: string,
  status: TaskManagerStreamStatusDto,
): void {
  if (sender.isDestroyed()) return;
  sender.send(IPC_TASK_MANAGER.status, { subId, status });
}

function isDisconnectedLikeError(err: unknown, message: string): boolean {
  if (err && typeof err === 'object') {
    const code = (err as { grpcCode?: unknown; code?: unknown }).grpcCode ??
      (err as { code?: unknown }).code;
    if (code === 14 || code === 'UNAVAILABLE') {
      return true;
    }
  }
  return /not connected|disconnected|unavailable|stream ended|ECONNREFUSED|ECONNRESET|channel closed/i.test(
    message,
  );
}

function roundTenths(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10) / 10;
}
