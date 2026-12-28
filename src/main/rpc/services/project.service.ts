/**
 * `[Main]` `ProjectService` 项目库管理、虚拟项目挂载、Worktree 切换、工作区预设与统一标签 gRPC 包装服务（`design/0016`、`design/0051`、`design/0076`、`design/0082`、`design/0085`）。
 */

import type { CallOptions, ClientUnaryCall, Metadata, requestCallback } from '@grpc/grpc-js';
import type { AttachProjectMountRequest } from '../../../shared/gen/verdor/core/v1/AttachProjectMountRequest';
import type { AttachProjectMountResponse__Output } from '../../../shared/gen/verdor/core/v1/AttachProjectMountResponse';
import type { BatchUpdateRepoTagsRequest } from '../../../shared/gen/verdor/core/v1/BatchUpdateRepoTagsRequest';
import type { BatchUpdateRepoTagsResponse__Output } from '../../../shared/gen/verdor/core/v1/BatchUpdateRepoTagsResponse';
import type { CreateProjectRequest } from '../../../shared/gen/verdor/core/v1/CreateProjectRequest';
import type { CreateProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/CreateProjectResponse';
import type { DeleteProjectRequest } from '../../../shared/gen/verdor/core/v1/DeleteProjectRequest';
import type { DeleteProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/DeleteProjectResponse';
import type { DetachProjectMountRequest } from '../../../shared/gen/verdor/core/v1/DetachProjectMountRequest';
import type { DetachProjectMountResponse__Output } from '../../../shared/gen/verdor/core/v1/DetachProjectMountResponse';
import type { UnarchiveProjectRequest } from '../../../shared/gen/verdor/core/v1/UnarchiveProjectRequest';
import type { UnarchiveProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/UnarchiveProjectResponse';
import type { GetProjectRequest } from '../../../shared/gen/verdor/core/v1/GetProjectRequest';
import type { GetProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/GetProjectResponse';
import type { ListProjectsRequest } from '../../../shared/gen/verdor/core/v1/ListProjectsRequest';
import type { ListProjectsResponse__Output } from '../../../shared/gen/verdor/core/v1/ListProjectsResponse';
import type { ListRegisteredReposRequest } from '../../../shared/gen/verdor/core/v1/ListRegisteredReposRequest';
import type { ListRegisteredReposResponse__Output } from '../../../shared/gen/verdor/core/v1/ListRegisteredReposResponse';
import type { AddWorkspaceToSessionRequest } from '../../../shared/gen/verdor/core/v1/AddWorkspaceToSessionRequest';
import type { AddWorkspaceToSessionResponse__Output } from '../../../shared/gen/verdor/core/v1/AddWorkspaceToSessionResponse';
import type { DeleteWorkspacePresetRequest } from '../../../shared/gen/verdor/core/v1/DeleteWorkspacePresetRequest';
import type { DeleteWorkspacePresetResponse__Output } from '../../../shared/gen/verdor/core/v1/DeleteWorkspacePresetResponse';
import type { ListWorkspacePresetsRequest } from '../../../shared/gen/verdor/core/v1/ListWorkspacePresetsRequest';
import type { ListWorkspacePresetsResponse__Output } from '../../../shared/gen/verdor/core/v1/ListWorkspacePresetsResponse';
import type { SaveWorkspacePresetRequest } from '../../../shared/gen/verdor/core/v1/SaveWorkspacePresetRequest';
import type { SaveWorkspacePresetResponse__Output } from '../../../shared/gen/verdor/core/v1/SaveWorkspacePresetResponse';
import type { ProjectServiceClient } from '../../../shared/gen/verdor/core/v1/ProjectService';
import type { RegisterRepoRequest } from '../../../shared/gen/verdor/core/v1/RegisterRepoRequest';
import type { RegisterRepoResponse__Output } from '../../../shared/gen/verdor/core/v1/RegisterRepoResponse';
import type { SwitchMountWorktreeRequest } from '../../../shared/gen/verdor/core/v1/SwitchMountWorktreeRequest';
import type { SwitchMountWorktreeResponse__Output } from '../../../shared/gen/verdor/core/v1/SwitchMountWorktreeResponse';
import type { TranslateProjectPathsRequest } from '../../../shared/gen/verdor/core/v1/TranslateProjectPathsRequest';
import type { TranslateProjectPathsResponse__Output } from '../../../shared/gen/verdor/core/v1/TranslateProjectPathsResponse';
import type { UnregisterRepoRequest } from '../../../shared/gen/verdor/core/v1/UnregisterRepoRequest';
import type { UnregisterRepoResponse__Output } from '../../../shared/gen/verdor/core/v1/UnregisterRepoResponse';
import type { ApplyRepoNameRequest } from '../../../shared/gen/verdor/core/v1/ApplyRepoNameRequest';
import type { ApplyRepoNameResponse__Output } from '../../../shared/gen/verdor/core/v1/ApplyRepoNameResponse';
import type { InspectRegisteredRepoRequest } from '../../../shared/gen/verdor/core/v1/InspectRegisteredRepoRequest';
import type { InspectRegisteredRepoResponse__Output } from '../../../shared/gen/verdor/core/v1/InspectRegisteredRepoResponse';
import type { SuggestRepoDescriptionRequest } from '../../../shared/gen/verdor/core/v1/SuggestRepoDescriptionRequest';
import type { SuggestRepoNameRequest } from '../../../shared/gen/verdor/core/v1/SuggestRepoNameRequest';
import type { UpdateRegisteredRepoRequest } from '../../../shared/gen/verdor/core/v1/UpdateRegisteredRepoRequest';
import type { UpdateRegisteredRepoResponse__Output } from '../../../shared/gen/verdor/core/v1/UpdateRegisteredRepoResponse';
import {
  normalizeBatchUpdateRepoTagsResult,
  normalizeRegisteredRepo,
  normalizeWorkspacePreset,
  type AttachProjectMountInput,
  type AttachProjectMountResult,
  type BatchUpdateRepoTagsInput,
  type BatchUpdateRepoTagsResult,
  type CreateProjectInput,
  type DeleteProjectInput,
  type DetachProjectMountInput,
  type InspectRegisteredRepoInput,
  type InspectRegisteredRepoResult,
  type ListProjectsInput,
  type ListProjectsResult,
  type ProjectSummary__Output,
  type RegisteredRepo__Output,
  type ApplyRepoNameInput,
  type AddWorkspaceToSessionInput,
  type AddWorkspaceToSessionResult,
  type DeleteWorkspacePresetInput,
  type SaveWorkspacePresetInput,
  type WorkspacePreset__Output,
  type RegisterRepoInput,
  type RegisterRepoResult,
  type RepoDescriptionSuggestion,
  type RepoNameSuggestion,
  type SwitchMountWorktreeInput,
  type SwitchMountWorktreeResult,
  type TranslatedPathEntry__Output,
  type TranslateProjectPathsInput,
  type UpdateRegisteredRepoInput,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 导出虚拟项目与项目库 RPC 包装器
// ==============================

/**
 * `[Main]` `verdor.core.v1.ProjectService` 主进程 RPC 包装器。
 *
 * @remarks
 * 完整封装「设置 → 项目库（`registered_repos`）」、虚拟项目空间（`p/<hash>` 投影）、
 * 动态子挂载、原子热切 Worktree 与双向路径转义、工作区管理等一元 gRPC 调用。
 * 错误经 {@link formatGrpcError} 保留 `[gRPC <STATUS>]` 前缀，供渲染层精准识别旧版 Daemon `UNIMPLEMENTED` 降级。
 */
export class ProjectRpcService {
  /**
   * 构造虚拟项目服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  // ==============================
  // 设置 → 项目库（registered_repos）
  // ==============================

  /** 向「设置 → 项目库」登记本机授权目录白名单条目。 */
  public async registerRepo(
    req: RegisterRepoInput,
    nodeId?: string,
  ): Promise<RegisterRepoResult> {
    const res = await this.invoke<RegisterRepoRequest, RegisterRepoResponse__Output>(
      (project) => project.registerRepo,
      {
        originRootPath: req.originRootPath,
        generateDescription: req.generateDescription === true && !req.description?.trim(),
        displayName: req.displayName ?? '',
        description: req.description ?? '',
        tags: req.tags ? [...req.tags] : [],
        ...(req.tagIds ? { tagIds: [...req.tagIds] } : {}),
      },
      nodeId,
    );
    if (!res.repo) {
      throw new Error('RegisterRepo returned empty repo');
    }
    return { ...normalizeRegisteredRepo(res.repo), descriptionPending: res.descriptionPending };
  }

  /** 按已登记信息请求建议，不保存。 */
  public suggestRepoName(repoId: string, nodeId?: string): Promise<RepoNameSuggestion> {
    return this.invoke<SuggestRepoNameRequest, RepoNameSuggestion>(
      (project) => project.suggestRepoName,
      { repoId },
      nodeId,
    );
  }

  /** 按已登记仓库的脱敏 README/元数据生成简介建议，不保存（`design/0067`）。 */
  public suggestRepoDescription(
    repoId: string,
    nodeId?: string,
  ): Promise<RepoDescriptionSuggestion> {
    return this.invoke<SuggestRepoDescriptionRequest, RepoDescriptionSuggestion>(
      (project) => project.suggestRepoDescription,
      { repoId },
      nodeId,
    );
  }

  /** 实时探测单项目的 `.git` 元数据、路径可达性、规则文件与项目级技能（`design/0076`）。 */
  public async inspectRegisteredRepo(
    req: InspectRegisteredRepoInput,
    nodeId?: string,
  ): Promise<InspectRegisteredRepoResult> {
    const res = await this.invoke<
      InspectRegisteredRepoRequest,
      InspectRegisteredRepoResponse__Output
    >(
      (project) => project.inspectRegisteredRepo,
      {
        repoId: req.repoId,
        refreshIcon: Boolean(req.refreshIcon),
      },
      nodeId,
    );
    if (!res.repo) {
      throw new Error('InspectRegisteredRepo returned empty repo');
    }
    return {
      repo: normalizeRegisteredRepo(res.repo, req.repoId),
      pathExists: Boolean(res.pathExists),
      ruleFiles: res.ruleFiles ?? [],
      projectSkills: res.projectSkills ?? [],
    };
  }

  /** 仅应用经确认的显示名称。 */
  public async applyRepoName(req: ApplyRepoNameInput, nodeId?: string): Promise<RegisteredRepo__Output> {
    const res = await this.invoke<ApplyRepoNameRequest, ApplyRepoNameResponse__Output>(
      (project) => project.applyRepoName,
      req,
      nodeId,
    );
    if (!res.repo) throw new Error('ApplyRepoName returned empty repo');
    return normalizeRegisteredRepo(res.repo, req.repoId);
  }

  /** 按可选关键字过滤列举已登记项目库条目。 */
  public async listRegisteredRepos(
    query = '',
    nodeId?: string,
  ): Promise<RegisteredRepo__Output[]> {
    const res = await this.invoke<ListRegisteredReposRequest, ListRegisteredReposResponse__Output>(
      (project) => project.listRegisteredRepos,
      { query },
      nodeId,
    );
    return (res.repos ?? []).map((item) => normalizeRegisteredRepo(item));
  }

  /** 更新已登记项目库元信息或重定位物理目录路径。 */
  public async updateRegisteredRepo(
    req: UpdateRegisteredRepoInput,
    nodeId?: string,
  ): Promise<RegisteredRepo__Output> {
    const res = await this.invoke<UpdateRegisteredRepoRequest, UpdateRegisteredRepoResponse__Output>(
      (project) => project.updateRegisteredRepo,
      {
        repoId: req.repoId,
        displayName: req.displayName ?? '',
        originRootPath: req.originRootPath ?? '',
        description: req.description ?? '',
        tags: req.tags ? [...req.tags] : [],
        expectedRevision: req.expectedRevision,
        updateTags: Boolean(req.updateTags),
        ...(req.updateTagIds || req.tagIds !== undefined
          ? {
              tagIds: req.tagIds ? [...req.tagIds] : [],
              updateTagIds: Boolean(req.updateTagIds),
            }
          : {}),
      },
      nodeId,
    );
    if (!res.repo) {
      throw new Error('UpdateRegisteredRepo returned empty repo');
    }
    return normalizeRegisteredRepo(res.repo, req.repoId);
  }

  /** 批量为多个已登记项目追加或移除全局标签绑定（`design/0082`）。 */
  public async batchUpdateRepoTags(
    req: BatchUpdateRepoTagsInput,
    nodeId?: string,
  ): Promise<BatchUpdateRepoTagsResult> {
    const res = await this.invoke<BatchUpdateRepoTagsRequest, BatchUpdateRepoTagsResponse__Output>(
      (project) => project.batchUpdateRepoTags,
      {
        repoIds: req.repoIds ? [...req.repoIds] : [],
        addTagIds: req.addTagIds ? [...req.addTagIds] : [],
        removeTagIds: req.removeTagIds ? [...req.removeTagIds] : [],
      },
      nodeId,
    );
    return normalizeBatchUpdateRepoTagsResult(res);
  }

  /** 从项目库移除登记条目（不影响既有虚拟项目与历史路径回放）。 */
  public async unregisterRepo(repoId: string, nodeId?: string): Promise<boolean> {
    const res = await this.invoke<UnregisterRepoRequest, UnregisterRepoResponse__Output>(
      (project) => project.unregisterRepo,
      { repoId },
      nodeId,
    );
    return Boolean(res.removed);
  }

  // ==============================
  // 设备工作区（workspace_presets）
  // ==============================

  /** 保留节点返回的清单及成员顺序。 */
  public async listWorkspacePresets(nodeId?: string): Promise<WorkspacePreset__Output[]> {
    const res = await this.invoke<ListWorkspacePresetsRequest, ListWorkspacePresetsResponse__Output>(
      (project) => project.listWorkspacePresets,
      {},
      nodeId,
    );
    return (res.presets ?? []).map(normalizeWorkspacePreset);
  }

  /** 原样传递十进制版本、描述与置顶态，避免 uint64 精度丢失。 */
  public async saveWorkspacePreset(
    req: SaveWorkspacePresetInput,
    nodeId?: string,
  ): Promise<WorkspacePreset__Output> {
    const payload: SaveWorkspacePresetRequest = {
      workspaceId: req.workspaceId,
      expectedRevision: req.expectedRevision,
      name: req.name,
      repoIds: req.repoIds ? [...req.repoIds] : [],
      ...(req.description !== undefined ? { description: req.description } : {}),
      ...(req.pinned !== undefined ? { pinned: req.pinned } : {}),
    };
    const res = await this.invoke<SaveWorkspacePresetRequest, SaveWorkspacePresetResponse__Output>(
      (project) => project.saveWorkspacePreset,
      payload,
      nodeId,
    );
    if (!res.preset) throw new Error('SaveWorkspacePreset 返回空工作区');
    return normalizeWorkspacePreset(res.preset);
  }

  /** 已不存在的工作区返回 false。 */
  public async deleteWorkspacePreset(
    req: DeleteWorkspacePresetInput,
    nodeId?: string,
  ): Promise<boolean> {
    const res = await this.invoke<DeleteWorkspacePresetRequest, DeleteWorkspacePresetResponse__Output>(
      (project) => project.deleteWorkspacePreset,
      req,
      nodeId,
    );
    return Boolean(res.deleted);
  }

  /** 单次请求追加缺失成员，不逐项调用挂载接口。 */
  public async addWorkspaceToSession(
    req: AddWorkspaceToSessionInput,
    nodeId?: string,
  ): Promise<AddWorkspaceToSessionResult> {
    const res = await this.invoke<AddWorkspaceToSessionRequest, AddWorkspaceToSessionResponse__Output>(
      (project) => project.addWorkspaceToSession,
      req,
      nodeId,
    );
    if (!res.project) throw new Error('AddWorkspaceToSession 返回空项目信息');
    return {
      project: {
        ...res.project,
        archivedUnixMs: String(res.project.archivedUnixMs ?? 0),
        mounts: Array.isArray(res.project.mounts) ? res.project.mounts : [],
      },
      addedRepoIds: res.addedRepoIds ?? [],
      existingRepoIds: res.existingRepoIds ?? [],
    };
  }

  // ==============================
  // 虚拟项目空间生命周期与挂载控制
  // ==============================

  /** 创建虚拟项目空间（`initialRepoIds` 为空时创建 0 挂载纯对话沙盒）。 */
  public async createProject(
    req: CreateProjectInput = {},
    nodeId?: string,
  ): Promise<ProjectSummary__Output> {
    const res = await this.invoke<CreateProjectRequest, CreateProjectResponse__Output>(
      (project) => project.createProject,
      {
        displayName: req.displayName ?? '',
        initialRepoIds: req.initialRepoIds ? [...req.initialRepoIds] : [],
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('CreateProject returned empty project');
    }
    return res.project;
  }

  /** 分页列举受管虚拟项目摘要列表。 */
  public async listProjects(
    req: ListProjectsInput = {},
    nodeId?: string,
  ): Promise<ListProjectsResult> {
    const res = await this.invoke<ListProjectsRequest, ListProjectsResponse__Output>(
      (project) => project.listProjects,
      {
        includeArchived: Boolean(req.includeArchived),
        limit: req.limit ?? 200,
        offset: req.offset ?? 0,
      },
      nodeId,
    );
    return {
      projects: res.projects ?? [],
      total: res.total ?? 0,
    };
  }

  /** 获取指定虚拟项目的完整元数据与挂载详情。 */
  public async getProject(projectId: string, nodeId?: string): Promise<ProjectSummary__Output> {
    const res = await this.invoke<GetProjectRequest, GetProjectResponse__Output>(
      (project) => project.getProject,
      { projectId },
      nodeId,
    );
    if (!res.project) {
      throw new Error(`GetProject returned empty project for ${projectId}`);
    }
    return res.project;
  }

  /** 恢复已归档虚拟项目。 */
  public async unarchiveProject(projectId: string, nodeId?: string): Promise<ProjectSummary__Output> {
    const res = await this.invoke<UnarchiveProjectRequest, UnarchiveProjectResponse__Output>(
      (project) => project.unarchiveProject,
      { projectId },
      nodeId,
    );
    if (!res.project) throw new Error(`UnarchiveProject 返回空项目信息 (${projectId})`);
    return res.project;
  }

  /** 归档或删除指定虚拟项目（仅摘除投影目录，绝不删除用户原仓库）。 */
  public async deleteProject(req: DeleteProjectInput, nodeId?: string): Promise<boolean> {
    const res = await this.invoke<DeleteProjectRequest, DeleteProjectResponse__Output>(
      (project) => project.deleteProject,
      {
        projectId: req.projectId,
        archiveOnly: Boolean(req.archiveOnly),
      },
      nodeId,
    );
    return Boolean(res.deleted);
  }

  /** 向虚拟项目动态挂载已登记项目库仓库。 */
  public async attachProjectMount(
    req: AttachProjectMountInput,
    nodeId?: string,
  ): Promise<AttachProjectMountResult> {
    const res = await this.invoke<AttachProjectMountRequest, AttachProjectMountResponse__Output>(
      (project) => project.attachProjectMount,
      {
        projectId: req.projectId,
        repoId: req.repoId,
        mountAlias: req.mountAlias ?? '',
        worktreePath: req.worktreePath ?? '',
        worktreeBranch: req.worktreeBranch ?? '',
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('AttachProjectMount returned empty project');
    }
    return {
      project: res.project,
      mount: res.mount ?? undefined,
    };
  }

  /** 从虚拟项目安全卸载指定挂载点。 */
  public async detachProjectMount(
    req: DetachProjectMountInput,
    nodeId?: string,
  ): Promise<ProjectSummary__Output> {
    const res = await this.invoke<DetachProjectMountRequest, DetachProjectMountResponse__Output>(
      (project) => project.detachProjectMount,
      {
        projectId: req.projectId,
        mountId: req.mountId,
        force: Boolean(req.force),
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('DetachProjectMount returned empty project');
    }
    return res.project;
  }

  /** 原子热切已挂载仓库的 Git Worktree 或回切主仓。 */
  public async switchMountWorktree(
    req: SwitchMountWorktreeInput,
    nodeId?: string,
  ): Promise<SwitchMountWorktreeResult> {
    const res = await this.invoke<SwitchMountWorktreeRequest, SwitchMountWorktreeResponse__Output>(
      (project) => project.switchMountWorktree,
      {
        projectId: req.projectId,
        mountId: req.mountId,
        targetWorktreePath: req.targetWorktreePath ?? '',
        createBranch: req.createBranch ?? '',
        baseRef: req.baseRef ?? '',
        resetToOrigin: Boolean(req.resetToOrigin),
        force: Boolean(req.force),
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('SwitchMountWorktree returned empty project');
    }
    return {
      project: res.project,
      mount: res.mount ?? undefined,
    };
  }

  /** 批量执行虚拟投影路径与原始物理路径之间的双向转义（支持历史时间窗还原）。 */
  public async translateProjectPaths(
    req: TranslateProjectPathsInput,
    nodeId?: string,
  ): Promise<TranslatedPathEntry__Output[]> {
    const res = await this.invoke<
      TranslateProjectPathsRequest,
      TranslateProjectPathsResponse__Output
    >(
      (project) => project.translateProjectPaths,
      {
        projectId: req.projectId,
        direction: req.direction,
        paths: [...req.paths],
        atUnixMs: req.atUnixMs !== undefined ? String(req.atUnixMs) : '0',
      },
      nodeId,
    );
    return res.entries ?? [];
  }

  // ==============================
  // 私有一元调用封装
  // ==============================

  private invoke<TRequest, TResponse>(
    select: (
      project: ProjectServiceClient,
    ) => (
      req: TRequest,
      metadata: Metadata,
      options: CallOptions,
      callback: requestCallback<TResponse>,
    ) => ClientUnaryCall,
    req: TRequest,
    nodeId?: string,
  ): Promise<TResponse> {
    const conn = this.pool.require('ProjectService', nodeId);
    return new Promise((resolve, reject) => {
      select(conn.project).call(
        conn.project,
        req,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
          } else if (res === undefined) {
            reject(new Error('ProjectService 返回空响应'));
          } else {
            resolve(res);
          }
        },
      );
    });
  }
}
