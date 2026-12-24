import { ipcRenderer } from 'electron';
import type { DesktopProjectBridge } from '../../shared/contracts/apis/project.api';
import { IPC_INVOKE } from '../../shared/contracts/channels';

// ==============================
// 导出虚拟项目与项目库 Preload 桥接
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.project` 的虚拟项目空间与项目库白名单桥接。
 */
export const projectApi: DesktopProjectBridge = {
  registerRepo: (req) => ipcRenderer.invoke(IPC_INVOKE.projectRegisterRepo, req),
  listRegisteredRepos: (query) => ipcRenderer.invoke(IPC_INVOKE.projectListRegisteredRepos, query),
  suggestRepoName: (repoId) => ipcRenderer.invoke(IPC_INVOKE.projectSuggestRepoName, repoId),
  suggestRepoDescription: (repoId) =>
    ipcRenderer.invoke(IPC_INVOKE.projectSuggestRepoDescription, repoId),
  inspectRegisteredRepo: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.projectInspectRegisteredRepo, req),
  applyRepoName: (req) => ipcRenderer.invoke(IPC_INVOKE.projectApplyRepoName, req),
  updateRegisteredRepo: (req) => ipcRenderer.invoke(IPC_INVOKE.projectUpdateRegisteredRepo, req),
  batchUpdateRepoTags: (req) => ipcRenderer.invoke(IPC_INVOKE.projectBatchUpdateRepoTags, req),
  unregisterRepo: (repoId) => ipcRenderer.invoke(IPC_INVOKE.projectUnregisterRepo, repoId),

  listWorkspacePresets: () => ipcRenderer.invoke(IPC_INVOKE.projectListWorkspacePresets),
  saveWorkspacePreset: (req) => ipcRenderer.invoke(IPC_INVOKE.projectSaveWorkspacePreset, req),
  deleteWorkspacePreset: (req) => ipcRenderer.invoke(IPC_INVOKE.projectDeleteWorkspacePreset, req),
  addWorkspaceToSession: (req) => ipcRenderer.invoke(IPC_INVOKE.projectAddWorkspaceToSession, req),

  createProject: (req) => ipcRenderer.invoke(IPC_INVOKE.projectCreate, req),
  listProjects: (req) => ipcRenderer.invoke(IPC_INVOKE.projectList, req),
  unarchiveProject: (projectId) => ipcRenderer.invoke(IPC_INVOKE.projectUnarchive, projectId),
  getProject: (projectId) => ipcRenderer.invoke(IPC_INVOKE.projectGet, projectId),
  deleteProject: (req) => ipcRenderer.invoke(IPC_INVOKE.projectDelete, req),

  attachProjectMount: (req) => ipcRenderer.invoke(IPC_INVOKE.projectAttachMount, req),
  detachProjectMount: (req) => ipcRenderer.invoke(IPC_INVOKE.projectDetachMount, req),
  switchMountWorktree: (req) => ipcRenderer.invoke(IPC_INVOKE.projectSwitchWorktree, req),
  translateProjectPaths: (req) => ipcRenderer.invoke(IPC_INVOKE.projectTranslatePaths, req),
};
