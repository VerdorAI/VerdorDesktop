/**
 * `[Preload]` 项目库、虚拟项目挂载与工作区预设（`window.verdor.project`）白名单预加载桥接模块（`design/0016`、`design/0076`、`design/0082`、`design/0085`）。
 *
 * @remarks
 * 支持经 `createProjectApi(scopedInvoke)` 绑定特定设备节点，严禁暴露裸 `ipcRenderer`。
 */

import type { DesktopProjectBridge } from '../../shared/contracts/apis/project.api';
import type { AttachTempCloneMountResult } from '../../shared/types/project';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

function createTempCloneOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `temp-clone-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ==============================
// 导出虚拟项目与项目库 Preload 桥接
// ==============================

/**
 * `[Preload]` 构造虚拟项目空间与项目库白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createProjectApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): DesktopProjectBridge {
  return {
    registerRepo: (req) => invoke(IPC_INVOKE.projectRegisterRepo, req),
    listRegisteredRepos: (query) => invoke(IPC_INVOKE.projectListRegisteredRepos, query),
    suggestRepoName: (repoId) => invoke(IPC_INVOKE.projectSuggestRepoName, repoId),
    suggestRepoDescription: (repoId) => invoke(IPC_INVOKE.projectSuggestRepoDescription, repoId),
    inspectRegisteredRepo: (req) => invoke(IPC_INVOKE.projectInspectRegisteredRepo, req),
    applyRepoName: (req) => invoke(IPC_INVOKE.projectApplyRepoName, req),
    updateRegisteredRepo: (req) => invoke(IPC_INVOKE.projectUpdateRegisteredRepo, req),
    batchUpdateRepoTags: (req) => invoke(IPC_INVOKE.projectBatchUpdateRepoTags, req),
    unregisterRepo: (repoId) => invoke(IPC_INVOKE.projectUnregisterRepo, repoId),

    listWorkspacePresets: () => invoke(IPC_INVOKE.projectListWorkspacePresets),
    saveWorkspacePreset: (req) => invoke(IPC_INVOKE.projectSaveWorkspacePreset, req),
    deleteWorkspacePreset: (req) => invoke(IPC_INVOKE.projectDeleteWorkspacePreset, req),
    addWorkspaceToSession: (req) => invoke(IPC_INVOKE.projectAddWorkspaceToSession, req),

    createProject: (req) => invoke(IPC_INVOKE.projectCreate, req),
    listProjects: (req) => invoke(IPC_INVOKE.projectList, req),
    unarchiveProject: (projectId) => invoke(IPC_INVOKE.projectUnarchive, projectId),
    getProject: (projectId) => invoke(IPC_INVOKE.projectGet, projectId),
    deleteProject: (req) => invoke(IPC_INVOKE.projectDelete, req),

    attachProjectMount: (req) => invoke(IPC_INVOKE.projectAttachMount, req),
    detachProjectMount: (req) => invoke(IPC_INVOKE.projectDetachMount, req),
    switchMountWorktree: (req) => invoke(IPC_INVOKE.projectSwitchWorktree, req),
    translateProjectPaths: (req) => invoke(IPC_INVOKE.projectTranslatePaths, req),

    attachTempCloneMount: (req, options) => {
      const clientOperationId = req.clientOperationId?.trim() || createTempCloneOperationId();
      const signal = options?.signal;
      if (signal?.aborted) {
        return Promise.reject(new Error('[gRPC CANCELLED] 临时克隆操作已取消'));
      }
      const onAbort = () => {
        void invoke(IPC_INVOKE.projectCancelTempCloneOperation, clientOperationId).catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      return invoke<AttachTempCloneMountResult>(IPC_INVOKE.projectAttachTempCloneMount, {
        projectId: req.projectId,
        spec: req.spec,
        clientOperationId,
      }).finally(() => {
        signal?.removeEventListener('abort', onAbort);
      });
    },
    cancelTempCloneOperation: (clientOperationId) =>
      invoke(IPC_INVOKE.projectCancelTempCloneOperation, clientOperationId),
    inspectTempCloneMount: (req) => invoke(IPC_INVOKE.projectInspectTempCloneMount, req),
    promoteTempCloneMount: (req) => invoke(IPC_INVOKE.projectPromoteTempCloneMount, req),
    updateProjectMountOptions: (req) => invoke(IPC_INVOKE.projectUpdateMountOptions, req),
    discoverProjectWorktrees: (req) => invoke(IPC_INVOKE.projectDiscoverWorktrees, req),
  };
}

/**
 * `[Preload]` 挂载至 `window.verdor.project` 的虚拟项目空间与项目库白名单桥接。
 */
export const projectApi: DesktopProjectBridge = createProjectApi();
