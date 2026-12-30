/**
 * `[Main]` 统一注册 Electron 主进程全部领域 IPC 处理器，并将连接与流式事件广播至渲染窗口。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，负责连接 `ipcMain.handle` 与 `webContents.send`
 * 双通道通信，严禁在 `preload` 或 `renderer` 进程导入。
 * 对应架构见 `design/0001`、`design/0013`、`design/0016`、`design/0030`、`design/0036` 与 `spec/0004`。
 *
 * ## 核心能力分组
 *
 * - **统一注册与广播入口**：{@link registerVerdorIpc}、{@link broadcastToWindows}；
 * - **分域处理器注册器**：
 *   - {@link registerConnectionIpc}：节点连接、本机探测、非密配置/档案及目录选择框；
 *   - {@link registerSessionIpc}：会话创建、列表、快照、删除、流式订阅与指令下发；
 *   - {@link registerBackgroundIpc}：用户 PTY 终端、后台任务列表、输入输出流、视口与终止；
 *   - {@link registerWorkspaceIpc}：`@` 引用补全、Git 状态、Worktree、Skills 与斜杠命令；
 *   - {@link registerProjectIpc}：全局项目库列表、注册、移除与挂载校验（`design/0016`）；
 *   - {@link registerConfigIpc}：严格脱敏后的配置摘要、Write-Only 凭据更新与诊断信息（`design/0030`）；
 *   - {@link registerPluginIpc}：链接预览、插件列表/授权、资产读取与 SDUI 视图动作；
 *   - {@link registerBrowserIpc}：内置原生浏览器标签、导航与视口裁切桥接（`design/0013`）；
 *   - {@link registerUpdaterIpc}：联合检查更新、频道持久化与受控升级调度（`design/0036`）；
 *   - {@link registerHubIpc}：`verdor.hub.v1` 账号认证、MFA、中继令牌、设备目录与 E2EE 节点建连通道。
 *
 * ## 安全、校验与错误透传边界
 *
 * 1. **Preload 最小授权桥接**：渲染进程仅通过 `contextBridge` 暴露的白名单接口
 *    `window.verdor` 访问对应通道，严禁向渲染进程暴露裸 `ipcRenderer`；
 * 2. **来源与载荷守卫**：本层处理来自受管沙盒窗口（`contextIsolation: true`、`sandbox: true`）
 *    的调用；敏感存储（如偏好、档案）由存储层白名单过滤，插件资产及配置读取由远端 Daemon
 *    与脱敏接口兜底校验；
 * 3. **Electron 错误序列化限制**：`ipcMain.handle` 抛出的 `Error` 经过结构化克隆后仅保留
 *    `message` 字段（自定义属性会丢失），因此需由渲染端识别的可区分错误采用稳定前缀标记
 *    （如 `[gRPC ...]`、`[HUB_E2EE_NOT_IMPLEMENTED]`）或结构化返回结果（如 `PreviewLinkResult`）。
 *
 * ## 生命周期与幂等清理
 *
 * 应在 `app.whenReady()` 之后调用 {@link registerVerdorIpc} 一次，并在退出清理阶段调用返回的
 * 幂等卸载函数移除全部通道与事件监听，防止热重载或重复初始化触发 `Attempted to register a second handler`。
 *
 * @packageDocumentation
 */

import { BrowserWindow, ipcMain } from 'electron';
import { IPC_EVENTS } from '../../shared/contracts/channels';
import { normalizePluginWindowCommandNotice } from '../../shared/types/plugin';
import { isAuxiliaryWindow, type WindowManager } from '../app';
import type { BrowserAutomationController, BrowserSurfaceManager } from '../browser';
import type { ComputerController } from '../computer';
import type { LocalClientMetricsCollector } from '../monitor/client-metrics';
import type { PluginWindowManager } from '../plugin-window';
import { registerBrowserIpc } from './browser.ipc';
import { registerComputerIpc } from './computer.ipc';
import type { ConnectionManager } from '../connection-manager';
import { registerArtifactIpc, type RegisterArtifactIpcDeps } from './artifact.ipc';
import { registerAutomationIpc } from './automation.ipc';
import { registerBackgroundIpc } from './background.ipc';
import { registerConfigIpc } from './config.ipc';
import { registerConnectionIpc } from './connection.ipc';
import { registerDeepLinkIpc } from './deep-link.ipc';
import { registerDevicesIpc } from './devices.ipc';
import { registerDiagnosticsIpc } from './diagnostics.ipc';
import { registerHubIpc } from './hub.ipc';
import { registerNotificationsIpc } from './notifications.ipc';
import { registerPluginIpc } from './plugin.ipc';
import { registerProjectIpc } from './project.ipc';
import { registerProxyIpc } from './proxy.ipc';
import { registerSessionIpc } from './session.ipc';
import { registerShellIpc } from './shell.ipc';
import { registerTaskManagerIpc } from './task-manager.ipc';
import { registerUpdaterIpc } from './updater.ipc';
import { registerUsageIpc } from './usage.ipc';
import { registerWorkspaceIpc } from './workspace.ipc';
import type { DeepLinkController } from '../protocol/deep-link';
import type { NotificationOrchestrator } from '../notifications';
import type { DesktopUpdaterService } from '../updater';

// ==============================
// 导出广播与全量 IPC 注册入口
// ==============================

/**
 * `[Main]` 向所有未销毁的 `BrowserWindow` 广播主进程到渲染进程的推送事件。
 *
 * @remarks
 * 发送前同时检查窗口实例及其 `webContents` 是否处于已销毁状态，避免在窗口关闭竞态期间抛出异常。
 *
 * @param channel - 推送事件通道名（通常取自 `IPC_EVENTS`）
 * @param payload - 可通过 Electron 结构化克隆传递的事件载荷
 */
export function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (
      !isAuxiliaryWindow(win) &&
      !win.isDestroyed() &&
      !win.webContents.isDestroyed()
    ) {
      win.webContents.send(channel, payload);
    }
  }
}

/**
 * `[Main]` 注册全部业务域 `ipcMain.handle` 处理器，并将连接状态与流式事件转发给所有活跃窗口。
 *
 * @remarks
 * 订阅 {@link ConnectionManager} 发出的 `stateChanged`、`notice`、`sessionFrame`、
 * `sessionSnapshotRefresh` 与 `backgroundFrame` 事件并广播至渲染层。
 * 返回的注销函数是幂等的，重复调用安全，会解绑全部监听器并执行 `ipcMain.removeHandler`。
 *
 * @param manager - 主进程 {@link ConnectionManager} 单例
 * @param browserSurfaces - 主窗口原生浏览器视图管理器
 * @param windows - 用于校验浏览器 IPC 来源的窗口管理器
 * @returns 幂等的 IPC 与事件监听注销函数
 */
export function registerVerdorIpc(
  manager: ConnectionManager,
  browserSurfaces: BrowserSurfaceManager,
  windows: WindowManager,
  updater?: DesktopUpdaterService,
  deepLinks?: DeepLinkController,
  browserAutomation?: BrowserAutomationController,
  computerController?: ComputerController,
  notifications?: NotificationOrchestrator,
  options?: {
    readonly onLocaleChanged?: (locale: string) => void;
    readonly onPreferencesUpdated?: () => void;
    readonly artifactDeps?: RegisterArtifactIpcDeps;
    readonly pluginWindows?: PluginWindowManager;
    readonly clientMetrics?: LocalClientMetricsCollector;
  },
): () => void {
  const onStateChanged = (state: unknown) => broadcastToWindows(IPC_EVENTS.connectionState, state);
  const onDevicesStateChanged = (snapshot: unknown) =>
    broadcastToWindows(IPC_EVENTS.devicesStateChanged, snapshot);
  const onNotice = (frame: unknown) => {
    broadcastToWindows(IPC_EVENTS.noticeFrame, frame);
    if (frame && typeof frame === 'object') {
      const f = frame as {
        readonly nodeId?: string;
        readonly payload?: string;
        readonly pluginWindowCommand?: unknown;
      };
      if (f.payload === 'pluginWindowCommand' && f.pluginWindowCommand) {
        const normalized = normalizePluginWindowCommandNotice(f.pluginWindowCommand, f.nodeId);
        broadcastToWindows(IPC_EVENTS.pluginWindowCommand, {
          ...normalized,
          ...(f.nodeId ? { nodeId: f.nodeId } : {}),
        });
      }
    }
  };
  const onCallbackFrame = (frame: unknown) => broadcastToWindows(IPC_EVENTS.callbackFrame, frame);
  const onSessionFrame = (frame: unknown) => broadcastToWindows(IPC_EVENTS.sessionFrame, frame);
  const onSessionSnapshotRefresh = (payload: unknown) =>
    broadcastToWindows(IPC_EVENTS.sessionSnapshotRefresh, payload);
  const onBackgroundFrame = (frame: unknown) =>
    broadcastToWindows(IPC_EVENTS.backgroundFrame, frame);
  const onArtifactEvent = (frame: unknown) =>
    broadcastToWindows(IPC_EVENTS.artifactEvent, frame);
  const onStreamError = (info: unknown) => broadcastToWindows(IPC_EVENTS.streamError, info);
  const onUpdaterStateChanged = (snapshot: unknown) =>
    broadcastToWindows(IPC_EVENTS.updaterStateChanged, snapshot);
  const onProxyLocalStateChanged = (state: unknown) =>
    broadcastToWindows(IPC_EVENTS.proxyLocalStateChanged, state);

  const proxyManager = manager.getProxyManager();
  manager.on('stateChanged', onStateChanged);
  manager.on('devicesStateChanged', onDevicesStateChanged);
  manager.on('notice', onNotice);
  manager.on('callbackFrame', onCallbackFrame);
  manager.on('sessionFrame', onSessionFrame);
  manager.on('sessionSnapshotRefresh', onSessionSnapshotRefresh);
  manager.on('backgroundFrame', onBackgroundFrame);
  manager.on('artifactEvent', onArtifactEvent);
  manager.on('streamError', onStreamError);
  updater?.on('stateChanged', onUpdaterStateChanged);
  proxyManager.on('stateChanged', onProxyLocalStateChanged);

  const taskManagerIpc = options?.clientMetrics
    ? registerTaskManagerIpc({
        manager,
        windows,
        pluginWindows: options.pluginWindows,
        clientMetrics: options.clientMetrics,
      })
    : null;

  const registeredChannels = [
    ...registerConnectionIpc(manager, {
      onPreferencesUpdated: () => {
        void notifications?.handlePreferencesUpdated();
        options?.onPreferencesUpdated?.();
      },
      onLocaleChanged: options?.onLocaleChanged,
    }),
    ...registerDevicesIpc(manager),
    ...registerShellIpc(manager, windows),
    ...registerSessionIpc(manager),
    ...registerBackgroundIpc(manager),
    ...registerBrowserIpc(browserSurfaces, windows, browserAutomation, manager),
    ...registerComputerIpc(windows, computerController),
    ...registerWorkspaceIpc(manager),
    ...registerConfigIpc(manager),
    ...registerProxyIpc(manager),
    ...registerHubIpc(manager),
    ...registerPluginIpc(manager, options?.pluginWindows),
    ...registerProjectIpc(manager),
    ...registerUsageIpc(manager),
    ...registerAutomationIpc(manager),
    ...registerArtifactIpc(manager, options?.artifactDeps),
    ...registerDiagnosticsIpc(manager, updater),
    ...(taskManagerIpc ? taskManagerIpc.channels : []),
    ...(updater ? registerUpdaterIpc(updater) : []),
    ...(deepLinks ? registerDeepLinkIpc(deepLinks) : []),
    ...(notifications
      ? registerNotificationsIpc(notifications, {
          onRendererContextReported: (wcId) => {
            taskManagerIpc?.notifyMainWindowRendererReady(wcId);
          },
        })
      : []),
  ];

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    taskManagerIpc?.dispose();
    manager.off('stateChanged', onStateChanged);
    manager.off('devicesStateChanged', onDevicesStateChanged);
    manager.off('notice', onNotice);
    manager.off('callbackFrame', onCallbackFrame);
    manager.off('sessionFrame', onSessionFrame);
    manager.off('sessionSnapshotRefresh', onSessionSnapshotRefresh);
    manager.off('backgroundFrame', onBackgroundFrame);
    manager.off('artifactEvent', onArtifactEvent);
    manager.off('streamError', onStreamError);
    updater?.off('stateChanged', onUpdaterStateChanged);
    proxyManager.off('stateChanged', onProxyLocalStateChanged);
    for (const channel of registeredChannels) {
      ipcMain.removeHandler(channel);
    }
  };
}
