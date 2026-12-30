/**
 * `[Preload]` 连接管理、本机守护进程探活、非敏感桌面配置与全局通知订阅桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层：
 * - 请求-响应方法均通过白名单 {@link IPC_INVOKE} 通道调用 `ipcRenderer.invoke`；
 * - 推送订阅方法（{@link connectionApi.onConnectionState}、{@link connectionApi.onNotice}）
 *   基于 {@link subscribeIpcEvent} 监听 {@link IPC_EVENTS} 通道，不透传裸 `IpcRendererEvent`，
 *   并返回幂等清理函数 `() => void`。
 */

import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  HostPlatform,
  QuitGuardState,
  RuntimeProfile,
  VerdorDesktopApi,
  WindowFullscreenEvent,
  WindowMaximizedEvent,
  WindowVisibilityEvent,
} from '../../shared/contracts/desktop-api';
import type {
  CallbackFrame__Output,
  CheckHarnessCatalogUpdatesInput,
  ConnectionConfig,
  ConnectionState,
  DesktopPreferences,
  InstallHarnessInput,
  InstallHarnessStreamEnvelope,
  LogoutHarnessInput,
  NoticeFrame__Output,
  RemoteNodeProfile,
  StartHarnessAuthInput,
  StartHarnessAuthStreamEnvelope,
  StreamErrorEvent,
  UninstallHarnessInput,
  WarmupHarnessInput,
  WithNodeId,
} from '../../shared/types';

// ==============================
// IPC 推送事件订阅与内部白名单调用辅助
// ==============================

/**
 * `[Preload]` 仅限 Preload 命名空间工厂内部使用的受控 IPC 调用函数类型（严禁暴露至渲染层）。
 */
export type PreloadInvokeFn = <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>;

/** `[Preload]` 默认无节点作用域哨兵的内部 IPC 调用器。 */
export const defaultPreloadInvoke: PreloadInvokeFn = <T = unknown>(
  channel: string,
  ...args: unknown[]
): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;

/**
 * `[Preload]` 订阅主进程通过 `webContents.send` 推送到渲染窗口的单向 IPC 事件。
 *
 * @remarks
 * 内部监听器会剥离底层 Electron `_event: IpcRendererEvent` 引用，仅向渲染层回调透传
 * 序列化载荷；严禁向渲染层暴露裸 `ipcRenderer`。返回的 `Unsubscribe` 函数通过
 * `ipcRenderer.removeListener` 解绑原始包装监听器，支持重复调用且不会抛出异常。
 *
 * @typeParam T - 事件载荷数据类型
 * @param channel - 允许订阅的白名单 {@link IPC_EVENTS} 通道名
 * @param cb - 主进程推送新载荷时触发的渲染层回调函数
 * @returns 幂等的取消订阅（`Unsubscribe`）清理函数；在 React `useEffect` 清理阶段务必调用以防监听泄漏
 */
export function subscribeIpcEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

// ==============================
// 连接、配置档案与节点发现 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 连接管理、本地非敏感偏好/节点档案与全局通知能力接口子集。
 */
export type ConnectionPreloadApi = Pick<
  VerdorDesktopApi,
  | 'getConnectionState'
  | 'probeLocalDaemon'
  | 'connect'
  | 'disconnect'
  | 'listProfiles'
  | 'saveProfile'
  | 'deleteProfile'
  | 'getPreferences'
  | 'updatePreferences'
  | 'selectDirectory'
  | 'selectFile'
  | 'hostPlatform'
  | 'runtimeProfile'
  | 'setAppLocale'
  | 'getSystemLocale'
  | 'openPath'
  | 'showItemInFolder'
  | 'listHarnesses'
  | 'warmupHarness'
  | 'installHarnessStreamStart'
  | 'installHarnessStreamCancel'
  | 'onHarnessInstallFrame'
  | 'uninstallHarness'
  | 'checkHarnessCatalogUpdates'
  | 'startHarnessAuthStreamStart'
  | 'startHarnessAuthStreamCancel'
  | 'onHarnessAuthFrame'
  | 'logoutHarness'
  | 'openTaskManager'
  | 'getRuntimeMonitorSnapshot'
  | 'onConnectionState'
  | 'onNotice'
  | 'onCallbackFrame'
  | 'onStreamError'
  | 'onQuitGuardState'
  | 'onWindowVisibility'
  | 'getWindowFullscreen'
  | 'onWindowFullscreen'
  | 'getWindowMaximized'
  | 'onWindowMaximized'
  | 'minimizeWindow'
  | 'toggleMaximizeWindow'
  | 'closeWindow'
>;

function detectPreloadHostPlatform(): HostPlatform {
  const raw = typeof process !== 'undefined' ? process.platform : '';
  if (raw === 'darwin' || raw === 'win32' || raw === 'linux') {
    return raw;
  }
  return 'unknown';
}

function detectPreloadRuntimeProfile(): RuntimeProfile {
  const argv = typeof process !== 'undefined' && Array.isArray(process.argv) ? process.argv : [];
  for (const arg of argv) {
    if (arg === '--verdor-runtime-profile=isolated') {
      return 'isolated';
    }
  }
  return 'production';
}

/**
 * `[Preload]` 按给定内部 `invoke`（默认走聚焦节点，定向视图走 `{ __verdorNodeId }`）构造连接与节点能力桥接。
 */
export function createConnectionApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): ConnectionPreloadApi {
  return {
    getConnectionState: () => ipcRenderer.invoke(IPC_INVOKE.connectionGetState),
    probeLocalDaemon: () => ipcRenderer.invoke(IPC_INVOKE.connectionProbeLocal),
    connect: (config: ConnectionConfig) => ipcRenderer.invoke(IPC_INVOKE.connectionConnect, config),
    disconnect: () => ipcRenderer.invoke(IPC_INVOKE.connectionDisconnect),

    listProfiles: () => ipcRenderer.invoke(IPC_INVOKE.profilesList),
    saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) =>
      ipcRenderer.invoke(IPC_INVOKE.profilesSave, profile),
    deleteProfile: (id: string) => ipcRenderer.invoke(IPC_INVOKE.profilesDelete, id),
    getPreferences: () => ipcRenderer.invoke(IPC_INVOKE.preferencesGet),
    updatePreferences: (patch: Partial<DesktopPreferences>) =>
      ipcRenderer.invoke(IPC_INVOKE.preferencesUpdate, patch),
    selectDirectory: () => ipcRenderer.invoke(IPC_INVOKE.dialogSelectDirectory),
    selectFile: () => ipcRenderer.invoke(IPC_INVOKE.dialogSelectFile),
    hostPlatform: detectPreloadHostPlatform(),
    runtimeProfile: detectPreloadRuntimeProfile(),
    setAppLocale: (locale: string) => ipcRenderer.invoke(IPC_INVOKE.appSetLocale, locale),
    getSystemLocale: () => ipcRenderer.invoke(IPC_INVOKE.appGetSystemLocale),
    openPath: (targetPath: string) => ipcRenderer.invoke(IPC_INVOKE.shellOpenPath, targetPath),
    showItemInFolder: (targetPath: string) =>
      ipcRenderer.invoke(IPC_INVOKE.shellShowItemInFolder, targetPath),

    listHarnesses: (forceProbe?: boolean) => invoke(IPC_INVOKE.nodeListHarnesses, forceProbe),
    warmupHarness: (req: WarmupHarnessInput) => invoke(IPC_INVOKE.nodeWarmupHarness, req),
    installHarnessStreamStart: (req: InstallHarnessInput, requestId?: string) =>
      invoke(IPC_INVOKE.nodeInstallHarnessStart, req, requestId),
    installHarnessStreamCancel: (requestId: string) =>
      invoke(IPC_INVOKE.nodeInstallHarnessCancel, requestId),
    onHarnessInstallFrame: (cb) =>
      subscribeIpcEvent<InstallHarnessStreamEnvelope>(IPC_EVENTS.harnessInstallFrame, cb),
    uninstallHarness: (req: UninstallHarnessInput) => invoke(IPC_INVOKE.nodeUninstallHarness, req),
    checkHarnessCatalogUpdates: (req?: CheckHarnessCatalogUpdatesInput) =>
      invoke(IPC_INVOKE.nodeCheckHarnessCatalogUpdates, req),
    startHarnessAuthStreamStart: (req: StartHarnessAuthInput, requestId?: string) =>
      invoke(IPC_INVOKE.nodeStartHarnessAuthStart, req, requestId),
    startHarnessAuthStreamCancel: (requestId: string) =>
      invoke(IPC_INVOKE.nodeStartHarnessAuthCancel, requestId),
    onHarnessAuthFrame: (cb) =>
      subscribeIpcEvent<StartHarnessAuthStreamEnvelope>(IPC_EVENTS.harnessAuthFrame, cb),
    logoutHarness: (req: LogoutHarnessInput) => invoke(IPC_INVOKE.nodeLogoutHarness, req),
    openTaskManager: (nodeId?: string) => invoke(IPC_INVOKE.taskManagerOpen, nodeId),
    getRuntimeMonitorSnapshot: (opts?: { readonly includeChildProcesses?: boolean }) =>
      invoke(IPC_INVOKE.nodeGetRuntimeMonitorSnapshot, opts),

    onConnectionState: (cb) => subscribeIpcEvent<ConnectionState>(IPC_EVENTS.connectionState, cb),
    onNotice: (cb) => subscribeIpcEvent<WithNodeId<NoticeFrame__Output>>(IPC_EVENTS.noticeFrame, cb),
    onCallbackFrame: (cb) =>
      subscribeIpcEvent<WithNodeId<CallbackFrame__Output>>(IPC_EVENTS.callbackFrame, cb),
    onStreamError: (cb) =>
      subscribeIpcEvent<WithNodeId<StreamErrorEvent>>(IPC_EVENTS.streamError, cb),
    onQuitGuardState: (cb) => subscribeIpcEvent<QuitGuardState>(IPC_EVENTS.quitGuardState, cb),
    onWindowVisibility: (cb) =>
      subscribeIpcEvent<WindowVisibilityEvent>(IPC_EVENTS.windowVisibility, cb),
    getWindowFullscreen: () => ipcRenderer.invoke(IPC_INVOKE.windowGetFullscreen),
    onWindowFullscreen: (cb) =>
      subscribeIpcEvent<WindowFullscreenEvent>(IPC_EVENTS.windowFullscreen, cb),
    getWindowMaximized: () => ipcRenderer.invoke(IPC_INVOKE.windowGetMaximized),
    onWindowMaximized: (cb) =>
      subscribeIpcEvent<WindowMaximizedEvent>(IPC_EVENTS.windowMaximized, cb),
    minimizeWindow: () => ipcRenderer.invoke(IPC_INVOKE.windowMinimize),
    toggleMaximizeWindow: () => ipcRenderer.invoke(IPC_INVOKE.windowToggleMaximize),
    closeWindow: () => ipcRenderer.invoke(IPC_INVOKE.windowClose),
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的连接管理、配置存储与全局通知桥接实现。
 */
export const connectionApi: ConnectionPreloadApi = createConnectionApi();
