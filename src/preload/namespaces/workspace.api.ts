/**
 * `[Preload]` 工作区 `@` 引用补全、Git 状态、Worktree、技能与斜杠命令桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为单向请求-响应模式
 * （`invoke` 方向），通过白名单 {@link IPC_INVOKE} 通道委托主进程 `workspace.ipc.ts` 执行，
 * 不包含持久化事件订阅或裸 `ipcRenderer` 透传。
 */

import { webUtils } from 'electron';
import type { WorkspaceDirectBridge } from '../../shared/contracts/apis/workspace-config';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';
import type { ListSkillsInput } from '../../shared/types';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

// ==============================
// 工作区命名空间类型与 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 工作区检索、Git/Worktree 状态与技能/命令查询接口子集。
 */
export type WorkspacePreloadApi = Pick<
  VerdorDesktopApi,
  'completeMention' | 'getGitStatus' | 'listWorktrees' | 'listSkills' | 'listCommands'
> & WorkspaceDirectBridge;

/**
 * `[Preload]` 构造工作区服务白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createWorkspaceApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): WorkspacePreloadApi {
  return {
    completeMention: (workspaceRoot: string, query: string, limit?: number) =>
      invoke(IPC_INVOKE.workspaceCompleteMention, workspaceRoot, query, limit),
    getGitStatus: (workspaceRoot: string) => invoke(IPC_INVOKE.workspaceGetGitStatus, workspaceRoot),
    listWorktrees: (workspaceRoot: string) =>
      invoke(IPC_INVOKE.workspaceListWorktrees, workspaceRoot),
    listSkills: (workspaceRootOrInput: string | ListSkillsInput) =>
      invoke(IPC_INVOKE.workspaceListSkills, workspaceRootOrInput),
    listCommands: (sessionId: string) => invoke(IPC_INVOKE.workspaceListCommands, sessionId),
    createWorktree: (req) => invoke(IPC_INVOKE.workspaceCreateWorktree, req),
    removeWorktree: (req) => invoke(IPC_INVOKE.workspaceRemoveWorktree, req),
    getFileDiff: (req) => invoke(IPC_INVOKE.workspaceGetFileDiff, req),
    getFileDiffContents: (req) => invoke(IPC_INVOKE.workspaceGetFileDiffContents, req),
    listGitCommits: (req) => invoke(IPC_INVOKE.workspaceListGitCommits, req),
    getGitCommitDetail: (req) => invoke(IPC_INVOKE.workspaceGetGitCommitDetail, req),
    getGitCommitFileDiff: (req) => invoke(IPC_INVOKE.workspaceGetGitCommitFileDiff, req),
    stageWorkspaceFiles: (req) => invoke(IPC_INVOKE.workspaceStageFiles, req),
    discardWorkspaceFiles: (req) => invoke(IPC_INVOKE.workspaceDiscardFiles, req),
    commitWorkspaceChanges: (req) => invoke(IPC_INVOKE.workspaceCommitChanges, req),
    suggestCommitMessage: (req) => invoke(IPC_INVOKE.workspaceSuggestCommitMessage, req),
    listDirectory: (req) => invoke(IPC_INVOKE.workspaceListDirectory, req),
    readWorkspaceFile: (req) => invoke(IPC_INVOKE.workspaceReadFile, req),
    writeWorkspaceFile: (req) => invoke(IPC_INVOKE.workspaceWriteFile, req),
    readExternalFile: (req) => invoke(IPC_INVOKE.workspaceReadExternalFile, req),
    watchWorkspaceDirs: (req) => invoke(IPC_INVOKE.workspaceWatchDirs, req),
    updateSessionSkills: (req) => invoke(IPC_INVOKE.workspaceUpdateSessionSkills, req),
    readSkillContent: (req) => invoke(IPC_INVOKE.workspaceReadSkillContent, req),
    scanLocalSkills: (req) => invoke(IPC_INVOKE.workspaceScanLocalSkills, req),
    importSkill: (req) => invoke(IPC_INVOKE.workspaceImportSkill, req),
    getPathForFile: (file: unknown): string => {
      try {
        if (!file || typeof file !== 'object') return '';
        return webUtils.getPathForFile(file as File) || '';
      } catch {
        return '';
      }
    },
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的工作区服务桥接实现（纯 `invoke` 请求-响应）。
 */
export const workspaceApi: WorkspacePreloadApi = createWorkspaceApi();
