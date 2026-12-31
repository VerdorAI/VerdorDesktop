/**
 * `[Preload]` 后台任务与交互式 PTY 终端控制桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层：
 * - `invoke` 方向：通过白名单 {@link IPC_INVOKE} 通道调用主进程 `background.ipc.ts` 处理器；
 * - `on` 方向：通过 {@link subscribeIpcEvent} 监听 {@link IPC_EVENTS.backgroundFrame} 推送，
 *   返回的 `Unsubscribe` (`() => void`) 清理函数保证幂等性，支持安全多次调用。
 */

import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';
import type {
  BackgroundTaskHistoryQuery,
  GetQuickShellTranscriptInput,
  RunQuickShellInput,
  SerializedBackgroundFrame,
  TaskScope,
  WithNodeId,
} from '../../shared/types';
import {
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type PreloadInvokeFn,
} from './connection.api';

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
  | 'runQuickShell'
  | 'getQuickShellTranscript'
  | 'onBackgroundFrame'
>;

/**
 * `[Preload]` 构造后台任务与交互式 PTY 终端白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createBackgroundApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): BackgroundPreloadApi {
  return {
    createUserTerminal: (req) => invoke(IPC_INVOKE.backgroundCreateTerminal, req),
    listBackgroundTasks: (req?: {
      sessionId?: string;
      workspaceRoot?: string;
      scope?: TaskScope;
      includeHistorical?: boolean;
      includeAutomations?: boolean;
    }) => invoke(IPC_INVOKE.backgroundList, req),
    getBackgroundTaskHistory: (req: BackgroundTaskHistoryQuery) =>
      invoke(IPC_INVOKE.backgroundGetHistory, req),
    deleteBackgroundTaskHistory: (taskId: string) =>
      invoke(IPC_INVOKE.backgroundDeleteHistory, taskId),
    watchBackground: (taskId: string, afterOffset?: string | number) =>
      invoke(IPC_INVOKE.backgroundWatch, taskId, afterOffset),
    unwatchBackground: (taskId: string) => invoke(IPC_INVOKE.backgroundUnwatch, taskId),
    writePtyInput: (taskId: string, data: string | Uint8Array) =>
      invoke(IPC_INVOKE.backgroundWriteInput, taskId, data),
    resizePty: (taskId: string, cols: number, rows: number) =>
      invoke(IPC_INVOKE.backgroundResize, taskId, cols, rows),
    claimViewport: (taskId: string, cols: number, rows: number) =>
      invoke(IPC_INVOKE.backgroundClaimViewport, taskId, cols, rows),
    killBackgroundTask: (taskId: string, force?: boolean) =>
      invoke(IPC_INVOKE.backgroundKill, taskId, force),
    runQuickShell: (req: RunQuickShellInput) => invoke(IPC_INVOKE.backgroundRunQuickShell, req),
    getQuickShellTranscript: (req: GetQuickShellTranscriptInput) =>
      invoke(IPC_INVOKE.backgroundGetQuickShellTranscript, req),

    onBackgroundFrame: (cb) =>
      subscribeIpcEvent<WithNodeId<SerializedBackgroundFrame>>(IPC_EVENTS.backgroundFrame, cb),
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的后台任务与交互式 PTY 终端桥接实现。
 */
export const backgroundApi: BackgroundPreloadApi = createBackgroundApi();
