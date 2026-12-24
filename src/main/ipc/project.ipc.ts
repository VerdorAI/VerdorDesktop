import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  AddWorkspaceToSessionInput,
  DeleteWorkspacePresetInput,
  SaveWorkspacePresetInput,
  AttachProjectMountInput,
  BatchUpdateRepoTagsInput,
  CreateProjectInput,
  DeleteProjectInput,
  DetachProjectMountInput,
  InspectRegisteredRepoInput,
  ListProjectsInput,
  RegisterRepoInput,
  SwitchMountWorktreeInput,
  TranslateProjectPathsInput,
  ApplyRepoNameInput,
  UpdateRegisteredRepoInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出虚拟项目与项目库 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `ProjectService` 相关的全部主进程 IPC 处理器。
 *
 * @remarks
 * 覆盖设置项目库白名单（`registered_repos`）管理、虚拟项目空间（`p/<hash>` 投影）CRUD、
 * 动态挂载/卸载、原子热切 Worktree 与双向路径转义。错误保持 `[gRPC <STATUS>]` 前缀透传给渲染层。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerProjectIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.projectRegisterRepo, (_evt, req: RegisterRepoInput) =>
    bridge.registerRepo(req),
  );
  ipcMain.handle(IPC_INVOKE.projectListRegisteredRepos, (_evt, query?: string) =>
    bridge.listRegisteredRepos(query ?? ''),
  );
  ipcMain.handle(IPC_INVOKE.projectSuggestRepoName, (_evt, repoId: string) =>
    bridge.suggestRepoName(repoId),
  );
  ipcMain.handle(IPC_INVOKE.projectSuggestRepoDescription, (_evt, repoId: string) =>
    bridge.suggestRepoDescription(repoId),
  );
  ipcMain.handle(IPC_INVOKE.projectInspectRegisteredRepo, (_evt, req: InspectRegisteredRepoInput) =>
    bridge.inspectRegisteredRepo(req),
  );
  ipcMain.handle(IPC_INVOKE.projectApplyRepoName, (_evt, req: ApplyRepoNameInput) =>
    bridge.applyRepoName(req),
  );
  ipcMain.handle(IPC_INVOKE.projectUpdateRegisteredRepo, (_evt, req: UpdateRegisteredRepoInput) =>
    bridge.updateRegisteredRepo(req),
  );
  ipcMain.handle(IPC_INVOKE.projectBatchUpdateRepoTags, (_evt, req: BatchUpdateRepoTagsInput) =>
    bridge.batchUpdateRepoTags(req),
  );
  ipcMain.handle(IPC_INVOKE.projectUnregisterRepo, (_evt, repoId: string) =>
    bridge.unregisterRepo(repoId),
  );

  ipcMain.handle(IPC_INVOKE.projectListWorkspacePresets, () => bridge.listWorkspacePresets());
  ipcMain.handle(IPC_INVOKE.projectSaveWorkspacePreset, (_evt, req: SaveWorkspacePresetInput) =>
    bridge.saveWorkspacePreset(req),
  );
  ipcMain.handle(IPC_INVOKE.projectDeleteWorkspacePreset, (_evt, req: DeleteWorkspacePresetInput) =>
    bridge.deleteWorkspacePreset(req),
  );
  ipcMain.handle(IPC_INVOKE.projectAddWorkspaceToSession, (_evt, req: AddWorkspaceToSessionInput) =>
    bridge.addWorkspaceToSession(req),
  );

  ipcMain.handle(IPC_INVOKE.projectCreate, (_evt, req?: CreateProjectInput) =>
    bridge.createProject(req),
  );
  ipcMain.handle(IPC_INVOKE.projectList, (_evt, req?: ListProjectsInput) =>
    bridge.listProjects(req),
  );
  ipcMain.handle(IPC_INVOKE.projectUnarchive, (_evt, projectId: string) =>
    bridge.unarchiveProject(projectId),
  );
  ipcMain.handle(IPC_INVOKE.projectGet, (_evt, projectId: string) =>
    bridge.getProject(projectId),
  );
  ipcMain.handle(IPC_INVOKE.projectDelete, (_evt, req: DeleteProjectInput) =>
    bridge.deleteProject(req),
  );

  ipcMain.handle(IPC_INVOKE.projectAttachMount, (_evt, req: AttachProjectMountInput) =>
    bridge.attachProjectMount(req),
  );
  ipcMain.handle(IPC_INVOKE.projectDetachMount, (_evt, req: DetachProjectMountInput) =>
    bridge.detachProjectMount(req),
  );
  ipcMain.handle(IPC_INVOKE.projectSwitchWorktree, (_evt, req: SwitchMountWorktreeInput) =>
    bridge.switchMountWorktree(req),
  );
  ipcMain.handle(IPC_INVOKE.projectTranslatePaths, (_evt, req: TranslateProjectPathsInput) =>
    bridge.translateProjectPaths(req),
  );

  return [
    IPC_INVOKE.projectRegisterRepo,
    IPC_INVOKE.projectListRegisteredRepos,
    IPC_INVOKE.projectSuggestRepoName,
    IPC_INVOKE.projectSuggestRepoDescription,
    IPC_INVOKE.projectInspectRegisteredRepo,
    IPC_INVOKE.projectApplyRepoName,
    IPC_INVOKE.projectUpdateRegisteredRepo,
    IPC_INVOKE.projectBatchUpdateRepoTags,
    IPC_INVOKE.projectUnregisterRepo,
    IPC_INVOKE.projectListWorkspacePresets,
    IPC_INVOKE.projectSaveWorkspacePreset,
    IPC_INVOKE.projectDeleteWorkspacePreset,
    IPC_INVOKE.projectAddWorkspaceToSession,
    IPC_INVOKE.projectCreate,
    IPC_INVOKE.projectList,
    IPC_INVOKE.projectGet,
    IPC_INVOKE.projectUnarchive,
    IPC_INVOKE.projectDelete,
    IPC_INVOKE.projectAttachMount,
    IPC_INVOKE.projectDetachMount,
    IPC_INVOKE.projectSwitchWorktree,
    IPC_INVOKE.projectTranslatePaths,
  ];
}
