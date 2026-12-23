/**
 * `[Preload]` 后台任务与交互式 PTY 终端控制桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层：
 * - `invoke` 方向：通过白名单 {@link IPC_INVOKE} 通道调用主进程 `background.ipc.ts` 处理器；
 * - `on` 方向：通过 {@link subscribeIpcEvent} 监听 {@link IPC_EVENTS.backgroundFrame} 推送，
 *   返回的 `Unsubscribe` (`() => void`) 清理函数保证幂等性，支持安全多次调用。
 */

import { ipcRenderer } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';
import type {
  BackgroundTaskHistoryQuery,
  SerializedBackgroundFrame,
  TaskScope,
} from '../../shared/types';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 后台任务与 PTY 命名空间类型与实现
// ==============================

/**
 * `[Preload]` 后台任务列表、历史日志与时间线查询、PTY 终端创建/读写/缩放及输出流订阅接口子集。
 */
export type BackgroundPreloadApi = Pick<
  VerdorDesktopApi,
  | 'createUserTerminal'
  | 'listBackgroundTasks'
  | 'getBackgroundTaskHistory'
  | 'deleteBackgroundTaskHistory'
  | 'watchBackground'
  | 'unwatchBackground'
  | 'writePtyInput'
  | 'resizePty'
  | 'claimViewport'
  | 'killBackgroundTask'
  | 'onBackgroundFrame'
>;

/**
 * `[Preload]` 挂载到 `window.verdor` 的后台任务与交互式 PTY 终端桥接实现。
 *
 * @remarks
 * `onBackgroundFrame` 返回的清理函数为幂等函数；停止接收特定任务输出流时，请同时配合调用
 * {@link BackgroundPreloadApi.unwatchBackground} 释放主进程侧的 gRPC 服务端流句柄。
 */
export const backgroundApi: BackgroundPreloadApi = {
  createUserTerminal: (req) => ipcRenderer.invoke(IPC_INVOKE.backgroundCreateTerminal, req),
  listBackgroundTasks: (req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
    includeHistorical?: boolean;
    includeAutomations?: boolean;
  }) => ipcRenderer.invoke(IPC_INVOKE.backgroundList, req),
  getBackgroundTaskHistory: (req: BackgroundTaskHistoryQuery) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundGetHistory, req),
  deleteBackgroundTaskHistory: (taskId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundDeleteHistory, taskId),
  watchBackground: (taskId: string, afterOffset?: string | number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundWatch, taskId, afterOffset),
  unwatchBackground: (taskId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundUnwatch, taskId),
  writePtyInput: (taskId: string, data: string | Uint8Array) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundWriteInput, taskId, data),
  resizePty: (taskId: string, cols: number, rows: number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundResize, taskId, cols, rows),
  claimViewport: (taskId: string, cols: number, rows: number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundClaimViewport, taskId, cols, rows),
  killBackgroundTask: (taskId: string, force?: boolean) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundKill, taskId, force),

  onBackgroundFrame: (cb) =>
    subscribeIpcEvent<SerializedBackgroundFrame>(IPC_EVENTS.backgroundFrame, cb),
};
