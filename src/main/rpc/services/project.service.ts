/**
 * `[Main]` `ProjectService` 项目库管理、虚拟项目挂载、Worktree 切换、工作区预设与统一标签 gRPC 包装服务（`design/0016`、`design/0051`、`design/0076`、`design/0082`、`design/0085`）。
 */

import crypto from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import type { CallOptions, ClientUnaryCall, Metadata, requestCallback } from '@grpc/grpc-js';
import type { AttachProjectMountRequest } from '../../../shared/gen/verdor/core/v1/AttachProjectMountRequest';
import type { AttachProjectMountResponse__Output } from '../../../shared/gen/verdor/core/v1/AttachProjectMountResponse';
import type { AttachTempCloneMountRequest } from '../../../shared/gen/verdor/core/v1/AttachTempCloneMountRequest';
import type { AttachTempCloneMountResponse__Output } from '../../../shared/gen/verdor/core/v1/AttachTempCloneMountResponse';
import type { BatchUpdateRepoTagsRequest } from '../../../shared/gen/verdor/core/v1/BatchUpdateRepoTagsRequest';
import type { BatchUpdateRepoTagsResponse__Output } from '../../../shared/gen/verdor/core/v1/BatchUpdateRepoTagsResponse';
import type { CreateProjectRequest } from '../../../shared/gen/verdor/core/v1/CreateProjectRequest';
import type { CreateProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/CreateProjectResponse';
import type { DeleteProjectRequest } from '../../../shared/gen/verdor/core/v1/DeleteProjectRequest';
import type { DeleteProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/DeleteProjectResponse';
import type { DetachProjectMountRequest } from '../../../shared/gen/verdor/core/v1/DetachProjectMountRequest';
import type { DetachProjectMountResponse__Output } from '../../../shared/gen/verdor/core/v1/DetachProjectMountResponse';
import type { DiscoverProjectWorktreesRequest } from '../../../shared/gen/verdor/core/v1/DiscoverProjectWorktreesRequest';
import type { DiscoverProjectWorktreesResponse__Output } from '../../../shared/gen/verdor/core/v1/DiscoverProjectWorktreesResponse';
import type { InspectTempCloneMountRequest } from '../../../shared/gen/verdor/core/v1/InspectTempCloneMountRequest';
import type { InspectTempCloneMountResponse__Output } from '../../../shared/gen/verdor/core/v1/InspectTempCloneMountResponse';
import type { PromoteTempCloneMountRequest } from '../../../shared/gen/verdor/core/v1/PromoteTempCloneMountRequest';
import type { PromoteTempCloneMountResponse__Output } from '../../../shared/gen/verdor/core/v1/PromoteTempCloneMountResponse';
import type { UnarchiveProjectRequest } from '../../../shared/gen/verdor/core/v1/UnarchiveProjectRequest';
import type { UnarchiveProjectResponse__Output } from '../../../shared/gen/verdor/core/v1/UnarchiveProjectResponse';
import type { UpdateProjectMountOptionsRequest } from '../../../shared/gen/verdor/core/v1/UpdateProjectMountOptionsRequest';
import type { UpdateProjectMountOptionsResponse__Output } from '../../../shared/gen/verdor/core/v1/UpdateProjectMountOptionsResponse';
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
  PROJECT_LONG_RPC_TIMEOUT_MS,
  hasTempCloneMountSpec,
  normalizeBatchUpdateRepoTagsResult,
  normalizeDiscoveredWorktreeItem,
  normalizeInspectTempCloneMountResult,
  normalizeProjectMount,
  normalizeProjectSummary,
  normalizeRegisteredRepo,
  normalizeWorkspacePreset,
  toWireProjectMountSpec,
  type AttachProjectMountInput,
  type AttachProjectMountResult,
  type AttachTempCloneMountInput,
  type AttachTempCloneMountResult,
  type BatchUpdateRepoTagsInput,
  type BatchUpdateRepoTagsResult,
  type CreateProjectInput,
  type DeleteProjectInput,
  type DetachProjectMountInput,
  type DiscoverProjectWorktreesInput,
  type DiscoverProjectWorktreesResult,
  type InspectRegisteredRepoInput,
  type InspectRegisteredRepoResult,
  type InspectTempCloneMountInput,
  type InspectTempCloneMountResult,
  type ListProjectsInput,
  type ListProjectsResult,
  type ProjectSummary__Output,
  type PromoteTempCloneMountInput,
  type PromoteTempCloneMountResult,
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
  type UpdateProjectMountOptionsInput,
  type UpdateProjectMountOptionsResult,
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
  /** 在途临时克隆一元调用表（`nodeKey::clientOperationId -> ClientUnaryCall`），供取消信号按节点隔离穿透中止底层 gRPC 调用。 */
  private readonly activeTempCloneCalls = new Map<string, ClientUnaryCall>();
  /** 竞态取消保护集合（`nodeKey::clientOperationId -> Timer`）：若取消请求先于拨号抵达，立即拦阻并释放定时器。 */
  private readonly cancelledTempCloneOps = new Map<string, ReturnType<typeof setTimeout>>();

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
      project: normalizeProjectSummary(res.project),
      addedRepoIds: res.addedRepoIds ?? [],
      existingRepoIds: res.existingRepoIds ?? [],
    };
  }

  // ==============================
  // 虚拟项目空间生命周期与挂载控制
  // ==============================

  /** 创建虚拟项目空间（`initialRepoIds` / `initialMounts` 均为空时创建 0 挂载纯对话沙盒；含临时克隆时自动升至 210s 超时）。 */
  public async createProject(
    req: CreateProjectInput = {},
    nodeId?: string,
  ): Promise<ProjectSummary__Output> {
    const initialMounts =
      req.initialMounts && req.initialMounts.length > 0
        ? req.initialMounts.map(toWireProjectMountSpec)
        : [];
    const timeoutMs = hasTempCloneMountSpec(req.initialMounts)
      ? PROJECT_LONG_RPC_TIMEOUT_MS
      : undefined;
    const res = await this.invoke<CreateProjectRequest, CreateProjectResponse__Output>(
      (project) => project.createProject,
      {
        displayName: req.displayName ?? '',
        initialRepoIds: req.initialRepoIds ? [...req.initialRepoIds] : [],
        ...(initialMounts.length > 0 ? { initialMounts } : {}),
      },
      nodeId,
      { timeoutMs },
    );
    if (!res.project) {
      throw new Error('CreateProject returned empty project');
    }
    return normalizeProjectSummary(res.project);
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
      projects: (res.projects ?? []).map((item) => normalizeProjectSummary(item)),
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
    return normalizeProjectSummary(res.project);
  }

  /** 恢复已归档虚拟项目。 */
  public async unarchiveProject(projectId: string, nodeId?: string): Promise<ProjectSummary__Output> {
    const res = await this.invoke<UnarchiveProjectRequest, UnarchiveProjectResponse__Output>(
      (project) => project.unarchiveProject,
      { projectId },
      nodeId,
    );
    if (!res.project) throw new Error(`UnarchiveProject 返回空项目信息 (${projectId})`);
    return normalizeProjectSummary(res.project);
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

  /** 向虚拟项目动态挂载已登记项目库仓库（支持直选工作目录、新建分支与自动挂入新工作目录）。 */
  public async attachProjectMount(
    req: AttachProjectMountInput,
    nodeId?: string,
  ): Promise<AttachProjectMountResult> {
    const timeoutMs = req.createBranch?.trim() ? 60_000 : undefined;
    const res = await this.invoke<AttachProjectMountRequest, AttachProjectMountResponse__Output>(
      (project) => project.attachProjectMount,
      {
        projectId: req.projectId,
        repoId: req.repoId,
        mountAlias: req.mountAlias ?? '',
        worktreePath: req.worktreePath ?? '',
        worktreeBranch: req.worktreeBranch ?? '',
        ...(req.createBranch?.trim() ? { createBranch: req.createBranch.trim() } : {}),
        ...(req.baseRef?.trim() ? { baseRef: req.baseRef.trim() } : {}),
        ...(req.autoAttachNewWorktrees !== undefined
          ? { autoAttachNewWorktrees: Boolean(req.autoAttachNewWorktrees) }
          : {}),
        ...(req.parentMountId?.trim() ? { parentMountId: req.parentMountId.trim() } : {}),
      },
      nodeId,
      { timeoutMs },
    );
    if (!res.project) {
      throw new Error('AttachProjectMount returned empty project');
    }
    return {
      project: normalizeProjectSummary(res.project),
      mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
    };
  }

  /** 从虚拟项目安全卸载指定挂载点（移除脏临时克隆时透传 `confirmDiscardTempClone`）。 */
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
        ...(req.confirmDiscardTempClone ? { confirmDiscardTempClone: true } : {}),
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('DetachProjectMount returned empty project');
    }
    return normalizeProjectSummary(res.project);
  }

  /** 原子热切已挂载仓库的 Git Worktree 或回切主仓（含新建分支时自动升至 60s 超时）。 */
  public async switchMountWorktree(
    req: SwitchMountWorktreeInput,
    nodeId?: string,
  ): Promise<SwitchMountWorktreeResult> {
    const timeoutMs = req.createBranch?.trim() ? 60_000 : undefined;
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
      { timeoutMs },
    );
    if (!res.project) {
      throw new Error('SwitchMountWorktree returned empty project');
    }
    return {
      project: normalizeProjectSummary(res.project),
      mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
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
  // 临时克隆、转正与新工作目录发现（design/0105）
  // ==============================

  /** 向虚拟项目附加远端临时克隆挂载点（210s 长超时并登记在途调用句柄以支持取消穿透）。 */
  public async attachTempCloneMount(
    req: AttachTempCloneMountInput,
    nodeId?: string,
  ): Promise<AttachTempCloneMountResult> {
    const opId = req.clientOperationId?.trim() || crypto.randomUUID();
    const opKey = this.resolveTempCloneOpKey(opId, nodeId);
    const res = await this.invoke<
      AttachTempCloneMountRequest,
      AttachTempCloneMountResponse__Output
    >(
      (project) => project.attachTempCloneMount,
      {
        projectId: req.projectId,
        spec: {
          remoteUrl: req.spec.remoteUrl.trim(),
          cloneRef: req.spec.cloneRef?.trim() ?? '',
          depth: req.spec.depth !== undefined && req.spec.depth > 0 ? Math.trunc(req.spec.depth) : 0,
          fullClone: Boolean(req.spec.fullClone),
          mountAlias: req.spec.mountAlias?.trim() ?? '',
        },
        clientOperationId: opId,
      },
      nodeId,
      { timeoutMs: PROJECT_LONG_RPC_TIMEOUT_MS, operationTrackingKey: opKey },
    );
    if (!res.project) {
      throw new Error('AttachTempCloneMount returned empty project');
    }
    return {
      project: normalizeProjectSummary(res.project),
      mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
      headCommitSha: String(res.headCommitSha ?? ''),
      activeBranch: String(res.activeBranch ?? ''),
      insecureTransport: Boolean(res.insecureTransport),
    };
  }

  /** 按节点隔离的 `clientOperationId` 中止正在进行的临时克隆一元 gRPC 调用（穿透 `call.cancel()`）。 */
  public cancelTempCloneOperation(clientOperationId: string, nodeId?: string): boolean {
    const opKey = this.resolveTempCloneOpKey(clientOperationId, nodeId);
    if (!opKey) return false;
    const call = this.activeTempCloneCalls.get(opKey);
    if (call) {
      this.activeTempCloneCalls.delete(opKey);
      try {
        call.cancel();
      } catch {
        // 忽略竞态取消异常
      }
      return true;
    }
    const prevTimer = this.cancelledTempCloneOps.get(opKey);
    if (prevTimer) clearTimeout(prevTimer);
    const cleanupTimer = setTimeout(() => {
      this.cancelledTempCloneOps.delete(opKey);
    }, 30_000);
    cleanupTimer.unref?.();
    this.cancelledTempCloneOps.set(opKey, cleanupTimer);
    return false;
  }

  /** 只读探测指定临时克隆挂载点的未提交文件、未推送提交、储藏与磁盘占用。 */
  public async inspectTempCloneMount(
    req: InspectTempCloneMountInput,
    nodeId?: string,
  ): Promise<InspectTempCloneMountResult> {
    const res = await this.invoke<
      InspectTempCloneMountRequest,
      InspectTempCloneMountResponse__Output
    >(
      (project) => project.inspectTempCloneMount,
      {
        projectId: req.projectId,
        mountId: req.mountId,
      },
      nodeId,
    );
    return normalizeInspectTempCloneMountResult(res);
  }

  /** 将临时克隆挂载点一键转正迁移至目标本地目录并登记入项目库（210s 长超时）。 */
  public async promoteTempCloneMount(
    req: PromoteTempCloneMountInput,
    nodeId?: string,
  ): Promise<PromoteTempCloneMountResult> {
    const res = await this.invoke<
      PromoteTempCloneMountRequest,
      PromoteTempCloneMountResponse__Output
    >(
      (project) => project.promoteTempCloneMount,
      {
        projectId: req.projectId,
        mountId: req.mountId,
        targetRootPath: req.targetRootPath,
        displayName: req.displayName ?? '',
        description: req.description ?? '',
        tagIds: req.tagIds ? [...req.tagIds] : [],
        force: Boolean(req.force),
      },
      nodeId,
      { timeoutMs: PROJECT_LONG_RPC_TIMEOUT_MS },
    );
    if (!res.repo || !res.project) {
      throw new Error('PromoteTempCloneMount returned incomplete response');
    }
    return {
      repo: normalizeRegisteredRepo(res.repo),
      project: normalizeProjectSummary(res.project),
      mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
    };
  }

  /** 更新指定挂载点的运行时选项（如自动挂入后续新建独立工作目录）。 */
  public async updateProjectMountOptions(
    req: UpdateProjectMountOptionsInput,
    nodeId?: string,
  ): Promise<UpdateProjectMountOptionsResult> {
    const res = await this.invoke<
      UpdateProjectMountOptionsRequest,
      UpdateProjectMountOptionsResponse__Output
    >(
      (project) => project.updateProjectMountOptions,
      {
        projectId: req.projectId,
        mountId: req.mountId,
        autoAttachNewWorktrees: Boolean(req.autoAttachNewWorktrees),
      },
      nodeId,
    );
    if (!res.project) {
      throw new Error('UpdateProjectMountOptions returned empty project');
    }
    return {
      project: normalizeProjectSummary(res.project),
      mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
    };
  }

  /** 主动扫描虚拟项目已挂载主项目的新建独立工作目录候选。 */
  public async discoverProjectWorktrees(
    req: DiscoverProjectWorktreesInput,
    nodeId?: string,
  ): Promise<DiscoverProjectWorktreesResult> {
    const res = await this.invoke<
      DiscoverProjectWorktreesRequest,
      DiscoverProjectWorktreesResponse__Output
    >(
      (project) => project.discoverProjectWorktrees,
      {
        projectId: req.projectId,
      },
      nodeId,
    );
    return {
      candidates: (res.candidates ?? []).map((item) => normalizeDiscoveredWorktreeItem(item)),
    };
  }

  // ==============================
  // 私有一元调用封装
  // ==============================

  private resolveTempCloneOpKey(opId: string, nodeId?: string): string {
    const cleanOpId = (opId ?? '').trim();
    if (!cleanOpId) return '';
    const nodeKey =
      (nodeId ?? '').trim() ||
      (typeof this.pool.getActiveNodeId === 'function' ? this.pool.getActiveNodeId() : '') ||
      'default';
    return `${nodeKey}::${cleanOpId}`;
  }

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
    opts?: {
      readonly timeoutMs?: number;
      readonly operationTrackingKey?: string;
    },
  ): Promise<TResponse> {
    const opKey = opts?.operationTrackingKey?.trim() || '';
    if (opKey) {
      const pendingCancelTimer = this.cancelledTempCloneOps.get(opKey);
      if (pendingCancelTimer !== undefined) {
        clearTimeout(pendingCancelTimer);
        this.cancelledTempCloneOps.delete(opKey);
        const cancelledErr = Object.assign(new Error('临时克隆操作已取消'), {
          code: grpc.status.CANCELLED,
          details: 'cancelled by client',
        }) as grpc.ServiceError;
        return Promise.reject(formatGrpcError(cancelledErr));
      }
    }

    const conn = this.pool.require('ProjectService', nodeId);
    const releaseInFlight =
      opts?.timeoutMs && opts.timeoutMs > 30_000 && typeof this.pool.trackInFlight === 'function'
        ? this.pool.trackInFlight(conn)
        : () => {};

    return new Promise((resolve, reject) => {
      let settled = false;
      let call: ClientUnaryCall | undefined;
      call = select(conn.project).call(
        conn.project,
        req,
        conn.buildMetadata(),
        conn.buildCallOptions(opts?.timeoutMs),
        (err, res) => {
          settled = true;
          if (opKey && call && this.activeTempCloneCalls.get(opKey) === call) {
            this.activeTempCloneCalls.delete(opKey);
          }
          releaseInFlight();
          if (err) {
            reject(formatGrpcError(err));
          } else if (res === undefined) {
            reject(new Error('ProjectService 返回空响应'));
          } else {
            resolve(res);
          }
        },
      );
      if (opKey && !settled) {
        this.activeTempCloneCalls.set(opKey, call);
      }
    });
  }
}
