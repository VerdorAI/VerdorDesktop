/**
 * `[Main]` 工作区文件系统读写、Git 变更/提交树、Worktree、Skills 与目录监听（`WorkspaceService`）主进程 IPC 注册模块（`design/0009`、`design/0010`、`design/0017`、`design/0070`、`design/0085`）。
 *
 * @remarks
 * 通过 `node-scope` 哨兵支持多设备工作区隔离访问，所有路径边界与写锁均由远端 Daemon 强校验。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  CommitWorkspaceChangesInput,
  CreateWorktreeInput,
  DiscardWorkspaceFilesInput,
  GetFileDiffContentsInput,
  GetFileDiffInput,
  GetGitCommitDetailInput,
  GetGitCommitFileDiffInput,
  ImportSkillInput,
  ListDirectoryInput,
  ListGitCommitsInput,
  ListSkillsInput,
  ReadExternalFileInput,
  ReadSkillContentInput,
  ReadWorkspaceFileInput,
  ScanLocalSkillsInput,
  WriteWorkspaceFileInput,
  RemoveWorktreeInput,
  StageWorkspaceFilesInput,
  SuggestCommitMessageInput,
  UpdateSessionSkillsInput,
  WatchWorkspaceDirsInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出工作区服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `WorkspaceService` 相关的全部主进程 IPC 处理器（支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerWorkspaceIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (
      bridge: ReturnType<ConnectionManager['getBridge']>,
      args: unknown[],
      nodeId?: string,
    ) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args, nodeId);
    });
  };

  handleScoped(IPC_INVOKE.workspaceCompleteMention, (bridge, [workspaceRoot, query, limit], nodeId) =>
    bridge.completeMention(
      workspaceRoot as string,
      query as string,
      (limit as number | undefined) ?? 20,
      nodeId,
    ),
  );
  handleScoped(IPC_INVOKE.workspaceGetGitStatus, (bridge, [workspaceRoot]) =>
    bridge.getGitStatus(workspaceRoot as string),
  );
  handleScoped(IPC_INVOKE.workspaceListWorktrees, (bridge, [workspaceRoot]) =>
    bridge.listWorktrees(workspaceRoot as string),
  );
  handleScoped(IPC_INVOKE.workspaceListSkills, (bridge, [workspaceRootOrInput]) =>
    bridge.listSkills(workspaceRootOrInput as string | ListSkillsInput),
  );
  handleScoped(IPC_INVOKE.workspaceUpdateSessionSkills, (bridge, [req]) =>
    bridge.updateSessionSkills(req as UpdateSessionSkillsInput),
  );
  handleScoped(IPC_INVOKE.workspaceReadSkillContent, (bridge, [req]) =>
    bridge.readSkillContent(req as ReadSkillContentInput),
  );
  handleScoped(IPC_INVOKE.workspaceScanLocalSkills, (bridge, [req]) =>
    bridge.scanLocalSkills(req as ScanLocalSkillsInput | undefined),
  );
  handleScoped(IPC_INVOKE.workspaceImportSkill, (bridge, [req]) =>
    bridge.importSkill(req as ImportSkillInput),
  );
  handleScoped(IPC_INVOKE.workspaceListCommands, (bridge, [sessionId]) =>
    bridge.listCommands(sessionId as string),
  );

  handleScoped(IPC_INVOKE.workspaceCreateWorktree, (bridge, [req]) =>
    bridge.createWorktree(req as CreateWorktreeInput),
  );
  handleScoped(IPC_INVOKE.workspaceRemoveWorktree, (bridge, [req]) =>
    bridge.removeWorktree(req as RemoveWorktreeInput),
  );
  handleScoped(IPC_INVOKE.workspaceGetFileDiff, (bridge, [req]) =>
    bridge.getFileDiff(req as GetFileDiffInput),
  );
  handleScoped(IPC_INVOKE.workspaceGetFileDiffContents, (bridge, [req]) =>
    bridge.getFileDiffContents(req as GetFileDiffContentsInput),
  );
  handleScoped(IPC_INVOKE.workspaceListGitCommits, (bridge, [req]) =>
    bridge.listGitCommits(req as ListGitCommitsInput),
  );
  handleScoped(IPC_INVOKE.workspaceGetGitCommitDetail, (bridge, [req]) =>
    bridge.getGitCommitDetail(req as GetGitCommitDetailInput),
  );
  handleScoped(IPC_INVOKE.workspaceGetGitCommitFileDiff, (bridge, [req]) =>
    bridge.getGitCommitFileDiff(req as GetGitCommitFileDiffInput),
  );
  handleScoped(IPC_INVOKE.workspaceStageFiles, (bridge, [req]) =>
    bridge.stageWorkspaceFiles(req as StageWorkspaceFilesInput),
  );
  handleScoped(IPC_INVOKE.workspaceDiscardFiles, (bridge, [req]) =>
    bridge.discardWorkspaceFiles(req as DiscardWorkspaceFilesInput),
  );
  handleScoped(IPC_INVOKE.workspaceCommitChanges, (bridge, [req]) =>
    bridge.commitWorkspaceChanges(req as CommitWorkspaceChangesInput),
  );
  handleScoped(IPC_INVOKE.workspaceSuggestCommitMessage, (bridge, [req]) =>
    bridge.suggestCommitMessage(req as SuggestCommitMessageInput),
  );
  handleScoped(IPC_INVOKE.workspaceListDirectory, (bridge, [req]) =>
    bridge.listDirectory(req as ListDirectoryInput),
  );
  handleScoped(IPC_INVOKE.workspaceReadFile, (bridge, [req]) =>
    bridge.readWorkspaceFile(req as ReadWorkspaceFileInput),
  );
  handleScoped(IPC_INVOKE.workspaceWriteFile, (bridge, [req]) =>
    bridge.writeWorkspaceFile(req as WriteWorkspaceFileInput),
  );
  handleScoped(IPC_INVOKE.workspaceReadExternalFile, (bridge, [req]) =>
    bridge.readExternalFile(req as ReadExternalFileInput),
  );
  handleScoped(IPC_INVOKE.workspaceWatchDirs, (bridge, [req]) =>
    bridge.watchWorkspaceDirs(req as WatchWorkspaceDirsInput),
  );

  return [
    IPC_INVOKE.workspaceCompleteMention,
    IPC_INVOKE.workspaceGetGitStatus,
    IPC_INVOKE.workspaceListWorktrees,
    IPC_INVOKE.workspaceListSkills,
    IPC_INVOKE.workspaceUpdateSessionSkills,
    IPC_INVOKE.workspaceReadSkillContent,
    IPC_INVOKE.workspaceScanLocalSkills,
    IPC_INVOKE.workspaceImportSkill,
    IPC_INVOKE.workspaceListCommands,
    IPC_INVOKE.workspaceCreateWorktree,
    IPC_INVOKE.workspaceRemoveWorktree,
    IPC_INVOKE.workspaceGetFileDiff,
    IPC_INVOKE.workspaceGetFileDiffContents,
    IPC_INVOKE.workspaceListGitCommits,
    IPC_INVOKE.workspaceGetGitCommitDetail,
    IPC_INVOKE.workspaceGetGitCommitFileDiff,
    IPC_INVOKE.workspaceStageFiles,
    IPC_INVOKE.workspaceDiscardFiles,
    IPC_INVOKE.workspaceCommitChanges,
    IPC_INVOKE.workspaceSuggestCommitMessage,
    IPC_INVOKE.workspaceListDirectory,
    IPC_INVOKE.workspaceReadFile,
    IPC_INVOKE.workspaceWriteFile,
    IPC_INVOKE.workspaceReadExternalFile,
    IPC_INVOKE.workspaceWatchDirs,
  ];
}
