/**
 * `[Preload]` 工作区 `@` 引用补全、Git 状态、Worktree、技能与斜杠命令桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为单向请求-响应模式
 * （`invoke` 方向），通过白名单 {@link IPC_INVOKE} 通道委托主进程 `workspace.ipc.ts` 执行，
 * 不包含持久化事件订阅或裸 `ipcRenderer` 透传。
 */

import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';

// ==============================
// 工作区命名空间类型与 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 工作区检索、Git/Worktree 状态与技能/命令查询接口子集。
 */
export type WorkspacePreloadApi = Pick<
  VerdorDesktopApi,
  'completeMention' | 'getGitStatus' | 'listWorktrees' | 'listSkills' | 'listCommands'
>;

/**
 * `[Preload]` 挂载到 `window.verdor` 的工作区服务桥接实现（纯 `invoke` 请求-响应）。
 */
export const workspaceApi: WorkspacePreloadApi = {
  completeMention: (workspaceRoot: string, query: string, limit?: number) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceCompleteMention, workspaceRoot, query, limit),
  getGitStatus: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceGetGitStatus, workspaceRoot),
  listWorktrees: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceListWorktrees, workspaceRoot),
  listSkills: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceListSkills, workspaceRoot),
  listCommands: (sessionId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceListCommands, sessionId),
};
