import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ZephyrDesktopApi } from '../../shared/contracts/desktop-api';

export type WorkspacePreloadApi = Pick<
  ZephyrDesktopApi,
  'completeMention' | 'getGitStatus' | 'listWorktrees' | 'listSkills' | 'listCommands'
>;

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
