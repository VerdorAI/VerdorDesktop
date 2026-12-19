import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  CommitWorkspaceChangesInput,
  CreateWorktreeInput,
  DiscardWorkspaceFilesInput,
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

// ==============================
// 导出工作区服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `WorkspaceService` 相关的全部主进程 IPC 处理器。
 *
 * @remarks
 * 包含文件/符号 `@` 引用自动补全（`limit` 缺省回退为 `20`）、Git 工作区变更状态查询、
 * Worktree 列表读取、Skills 列表获取与当前会话斜杠命令查询。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerWorkspaceIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(
    IPC_INVOKE.workspaceCompleteMention,
    (_evt, workspaceRoot: string, query: string, limit?: number) =>
      bridge.completeMention(workspaceRoot, query, limit ?? 20),
  );
  ipcMain.handle(IPC_INVOKE.workspaceGetGitStatus, (_evt, workspaceRoot: string) =>
    bridge.getGitStatus(workspaceRoot),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListWorktrees, (_evt, workspaceRoot: string) =>
    bridge.listWorktrees(workspaceRoot),
  );
  ipcMain.handle(
    IPC_INVOKE.workspaceListSkills,
    (_evt, workspaceRootOrInput: string | ListSkillsInput) =>
      bridge.listSkills(workspaceRootOrInput),
  );
  ipcMain.handle(
    IPC_INVOKE.workspaceUpdateSessionSkills,
    (_evt, req: UpdateSessionSkillsInput) => bridge.updateSessionSkills(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceReadSkillContent, (_evt, req: ReadSkillContentInput) =>
    bridge.readSkillContent(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceScanLocalSkills, (_evt, req?: ScanLocalSkillsInput) =>
    bridge.scanLocalSkills(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceImportSkill, (_evt, req: ImportSkillInput) =>
    bridge.importSkill(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListCommands, (_evt, sessionId: string) =>
    bridge.listCommands(sessionId),
  );

  ipcMain.handle(IPC_INVOKE.workspaceCreateWorktree, (_evt, req: CreateWorktreeInput) =>
    bridge.createWorktree(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceRemoveWorktree, (_evt, req: RemoveWorktreeInput) =>
    bridge.removeWorktree(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceGetFileDiff, (_evt, req: GetFileDiffInput) =>
    bridge.getFileDiff(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListGitCommits, (_evt, req: ListGitCommitsInput) =>
    bridge.listGitCommits(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceGetGitCommitDetail, (_evt, req: GetGitCommitDetailInput) =>
    bridge.getGitCommitDetail(req),
  );
  ipcMain.handle(
    IPC_INVOKE.workspaceGetGitCommitFileDiff,
    (_evt, req: GetGitCommitFileDiffInput) => bridge.getGitCommitFileDiff(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceStageFiles, (_evt, req: StageWorkspaceFilesInput) =>
    bridge.stageWorkspaceFiles(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceDiscardFiles, (_evt, req: DiscardWorkspaceFilesInput) =>
    bridge.discardWorkspaceFiles(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceCommitChanges, (_evt, req: CommitWorkspaceChangesInput) =>
    bridge.commitWorkspaceChanges(req),
  );
  ipcMain.handle(
    IPC_INVOKE.workspaceSuggestCommitMessage,
    (_evt, req: SuggestCommitMessageInput) => bridge.suggestCommitMessage(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListDirectory, (_evt, req: ListDirectoryInput) =>
    bridge.listDirectory(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceReadFile, (_evt, req: ReadWorkspaceFileInput) =>
    bridge.readWorkspaceFile(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceWriteFile, (_evt, req: WriteWorkspaceFileInput) =>
    bridge.writeWorkspaceFile(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceReadExternalFile, (_evt, req: ReadExternalFileInput) =>
    bridge.readExternalFile(req),
  );
  ipcMain.handle(IPC_INVOKE.workspaceWatchDirs, (_evt, req: WatchWorkspaceDirsInput) =>
    bridge.watchWorkspaceDirs(req),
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
