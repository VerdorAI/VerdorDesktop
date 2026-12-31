/**
 * `[Main]` 虚拟项目挂载、项目库管理、批量打标与虚拟工作区预设（`ProjectService`）主进程 IPC 注册模块（`design/0016`、`design/0051`、`design/0076`、`design/0082`、`design/0085`）。
 *
 * @remarks
 * 通过 `node-scope` 哨兵将渲染层项目域调用安全分发至对应在线设备槽位。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  AddWorkspaceToSessionInput,
  DeleteWorkspacePresetInput,
  SaveWorkspacePresetInput,
  AttachProjectMountInput,
  AttachTempCloneMountInput,
  BatchUpdateRepoTagsInput,
  CreateProjectInput,
  DeleteProjectInput,
  DetachProjectMountInput,
  DiscoverProjectWorktreesInput,
  InspectRegisteredRepoInput,
  InspectTempCloneMountInput,
  ListProjectsInput,
  PromoteTempCloneMountInput,
  RegisterRepoInput,
  SwitchMountWorktreeInput,
  TranslateProjectPathsInput,
  ApplyRepoNameInput,
  UpdateProjectMountOptionsInput,
  UpdateRegisteredRepoInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出虚拟项目与项目库 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `ProjectService` 相关的全部主进程 IPC 处理器（支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerProjectIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (bridge: ReturnType<ConnectionManager['getBridge']>, args: unknown[]) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args);
    });
  };

  handleScoped(IPC_INVOKE.projectRegisterRepo, (bridge, [req]) =>
    bridge.registerRepo(req as RegisterRepoInput),
  );
  handleScoped(IPC_INVOKE.projectListRegisteredRepos, (bridge, [query]) =>
    bridge.listRegisteredRepos((query as string | undefined) ?? ''),
  );
  handleScoped(IPC_INVOKE.projectSuggestRepoName, (bridge, [repoId]) =>
    bridge.suggestRepoName(repoId as string),
  );
  handleScoped(IPC_INVOKE.projectSuggestRepoDescription, (bridge, [repoId]) =>
    bridge.suggestRepoDescription(repoId as string),
  );
  handleScoped(IPC_INVOKE.projectInspectRegisteredRepo, (bridge, [req]) =>
    bridge.inspectRegisteredRepo(req as InspectRegisteredRepoInput),
  );
  handleScoped(IPC_INVOKE.projectApplyRepoName, (bridge, [req]) =>
    bridge.applyRepoName(req as ApplyRepoNameInput),
  );
  handleScoped(IPC_INVOKE.projectUpdateRegisteredRepo, (bridge, [req]) =>
    bridge.updateRegisteredRepo(req as UpdateRegisteredRepoInput),
  );
  handleScoped(IPC_INVOKE.projectBatchUpdateRepoTags, (bridge, [req]) =>
    bridge.batchUpdateRepoTags(req as BatchUpdateRepoTagsInput),
  );
  handleScoped(IPC_INVOKE.projectUnregisterRepo, (bridge, [repoId]) =>
    bridge.unregisterRepo(repoId as string),
  );

  handleScoped(IPC_INVOKE.projectListWorkspacePresets, (bridge) => bridge.listWorkspacePresets());
  handleScoped(IPC_INVOKE.projectSaveWorkspacePreset, (bridge, [req]) =>
    bridge.saveWorkspacePreset(req as SaveWorkspacePresetInput),
  );
  handleScoped(IPC_INVOKE.projectDeleteWorkspacePreset, (bridge, [req]) =>
    bridge.deleteWorkspacePreset(req as DeleteWorkspacePresetInput),
  );
  handleScoped(IPC_INVOKE.projectAddWorkspaceToSession, (bridge, [req]) =>
    bridge.addWorkspaceToSession(req as AddWorkspaceToSessionInput),
  );

  handleScoped(IPC_INVOKE.projectCreate, (bridge, [req]) =>
    bridge.createProject(req as CreateProjectInput | undefined),
  );
  handleScoped(IPC_INVOKE.projectList, (bridge, [req]) =>
    bridge.listProjects(req as ListProjectsInput | undefined),
  );
  handleScoped(IPC_INVOKE.projectUnarchive, (bridge, [projectId]) =>
    bridge.unarchiveProject(projectId as string),
  );
  handleScoped(IPC_INVOKE.projectGet, (bridge, [projectId]) =>
    bridge.getProject(projectId as string),
  );
  handleScoped(IPC_INVOKE.projectDelete, (bridge, [req]) =>
    bridge.deleteProject(req as DeleteProjectInput),
  );

  handleScoped(IPC_INVOKE.projectAttachMount, (bridge, [req]) =>
    bridge.attachProjectMount(req as AttachProjectMountInput),
  );
  handleScoped(IPC_INVOKE.projectDetachMount, (bridge, [req]) =>
    bridge.detachProjectMount(req as DetachProjectMountInput),
  );
  handleScoped(IPC_INVOKE.projectSwitchWorktree, (bridge, [req]) =>
    bridge.switchMountWorktree(req as SwitchMountWorktreeInput),
  );
  handleScoped(IPC_INVOKE.projectTranslatePaths, (bridge, [req]) =>
    bridge.translateProjectPaths(req as TranslateProjectPathsInput),
  );
  handleScoped(IPC_INVOKE.projectAttachTempCloneMount, (bridge, [req]) =>
    bridge.attachTempCloneMount(req as AttachTempCloneMountInput),
  );
  handleScoped(IPC_INVOKE.projectCancelTempCloneOperation, (bridge, [clientOperationId]) =>
    bridge.cancelTempCloneOperation(String(clientOperationId ?? '')),
  );
  handleScoped(IPC_INVOKE.projectInspectTempCloneMount, (bridge, [req]) =>
    bridge.inspectTempCloneMount(req as InspectTempCloneMountInput),
  );
  handleScoped(IPC_INVOKE.projectPromoteTempCloneMount, (bridge, [req]) =>
    bridge.promoteTempCloneMount(req as PromoteTempCloneMountInput),
  );
  handleScoped(IPC_INVOKE.projectUpdateMountOptions, (bridge, [req]) =>
    bridge.updateProjectMountOptions(req as UpdateProjectMountOptionsInput),
  );
  handleScoped(IPC_INVOKE.projectDiscoverWorktrees, (bridge, [req]) =>
    bridge.discoverProjectWorktrees(req as DiscoverProjectWorktreesInput),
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
    IPC_INVOKE.projectAttachTempCloneMount,
    IPC_INVOKE.projectCancelTempCloneOperation,
    IPC_INVOKE.projectInspectTempCloneMount,
    IPC_INVOKE.projectPromoteTempCloneMount,
    IPC_INVOKE.projectUpdateMountOptions,
    IPC_INVOKE.projectDiscoverWorktrees,
  ];
}
