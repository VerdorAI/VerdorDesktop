/**
 * `[Main]` `WorkspaceService` 工作区文件读写、Git 变更/提交树、Worktree 与 Skills gRPC 包装服务（`design/0009`、`design/0010`、`design/0017`、`design/0070`、`design/0085`）。
 */

import * as grpc from '@grpc/grpc-js';
import type { CallOptions, ClientUnaryCall, Metadata, requestCallback } from '@grpc/grpc-js';
import type { CreateWorktreeResponse__Output } from '../../../shared/gen/verdor/core/v1/CreateWorktreeResponse';
import type { ImportSkillRequest } from '../../../shared/gen/verdor/core/v1/ImportSkillRequest';
import type { ImportSkillResponse__Output } from '../../../shared/gen/verdor/core/v1/ImportSkillResponse';
import type { RemoveWorktreeResponse__Output } from '../../../shared/gen/verdor/core/v1/RemoveWorktreeResponse';
import type { ReadExternalFileResponse__Output } from '../../../shared/gen/verdor/core/v1/ReadExternalFileResponse';
import type { ReadSkillContentRequest } from '../../../shared/gen/verdor/core/v1/ReadSkillContentRequest';
import type { ReadSkillContentResponse__Output } from '../../../shared/gen/verdor/core/v1/ReadSkillContentResponse';
import type { ReadWorkspaceFileResponse__Output } from '../../../shared/gen/verdor/core/v1/ReadWorkspaceFileResponse';
import type { ScanLocalSkillsRequest } from '../../../shared/gen/verdor/core/v1/ScanLocalSkillsRequest';
import type { ScanLocalSkillsResponse__Output } from '../../../shared/gen/verdor/core/v1/ScanLocalSkillsResponse';
import type { WriteWorkspaceFileRequest } from '../../../shared/gen/verdor/core/v1/WriteWorkspaceFileRequest';
import type { WriteWorkspaceFileResponse__Output } from '../../../shared/gen/verdor/core/v1/WriteWorkspaceFileResponse';
import type { StageWorkspaceFilesRequest } from '../../../shared/gen/verdor/core/v1/StageWorkspaceFilesRequest';
import type { DiscardWorkspaceFilesRequest } from '../../../shared/gen/verdor/core/v1/DiscardWorkspaceFilesRequest';
import type { WatchWorkspaceDirsRequest } from '../../../shared/gen/verdor/core/v1/WatchWorkspaceDirsRequest';
import type { UpdateSessionSkillsRequest } from '../../../shared/gen/verdor/core/v1/UpdateSessionSkillsRequest';
import type { UpdateSessionSkillsResponse__Output } from '../../../shared/gen/verdor/core/v1/UpdateSessionSkillsResponse';
import type { WorkspaceServiceClient } from '../../../shared/gen/verdor/core/v1/WorkspaceService';
import type { GetFileDiffContentsRequest } from '../../../shared/gen/verdor/core/v1/GetFileDiffContentsRequest';
import type { GetFileDiffContentsResponse__Output } from '../../../shared/gen/verdor/core/v1/GetFileDiffContentsResponse';
import type { GetGitCommitDetailRequest } from '../../../shared/gen/verdor/core/v1/GetGitCommitDetailRequest';
import type { GetGitCommitDetailResponse__Output } from '../../../shared/gen/verdor/core/v1/GetGitCommitDetailResponse';
import type { GetGitCommitFileDiffRequest } from '../../../shared/gen/verdor/core/v1/GetGitCommitFileDiffRequest';
import type { ListGitCommitsRequest } from '../../../shared/gen/verdor/core/v1/ListGitCommitsRequest';
import type { ListGitCommitsResponse__Output } from '../../../shared/gen/verdor/core/v1/ListGitCommitsResponse';
import {
  normalizeGetFileDiffContentsResponse,
  normalizeGetFileDiffResponse,
  normalizeGetGitCommitDetailResponse,
  normalizeImportSkillResponse,
  normalizeListGitCommitsResponse,
  normalizeReadSkillContentResponse,
  normalizeScanLocalSkillsResponse,
  normalizeSkillList,
  toProtoGitCommitSortOrder,
  type CommitWorkspaceChangesInput,
  type CommitWorkspaceChangesResponse__Output,
  type CreateWorktreeInput,
  type DiscardWorkspaceFilesInput,
  type DiscardWorkspaceFilesResponse__Output,
  type GetFileDiffContentsInput,
  type GetFileDiffInput,
  type GetFileDiffResponse__Output,
  type GetGitCommitDetailInput,
  type GetGitCommitFileDiffInput,
  type ImportSkillInput,
  type ImportSkillResult,
  type ListDirectoryInput,
  type ListDirectoryResponse__Output,
  type ListGitCommitsInput,
  type ListSkillsInput,
  type ReadExternalFileInput,
  type ReadExternalFileResult,
  type ReadSkillContentInput,
  type ReadWorkspaceFileInput,
  type ReadWorkspaceFileResult,
  type ScanLocalSkillsInput,
  type ScanLocalSkillsResult,
  type WriteWorkspaceFileInput,
  type WriteWorkspaceFileResult,
  type RemoveWorktreeInput,
  type StageWorkspaceFilesInput,
  type StageWorkspaceFilesResponse__Output,
  type SuggestCommitMessageInput,
  type SuggestCommitMessageResponse__Output,
  type UpdateSessionSkillsInput,
  type UpdateSessionSkillsResult,
  type WatchWorkspaceDirsInput,
  type WatchWorkspaceDirsResponse__Output,
  type GetGitStatusResponse__Output,
  type MentionCandidate__Output,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
  type WorktreeInfo__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

function toReadWorkspaceFileResult(response: ReadWorkspaceFileResponse__Output): ReadWorkspaceFileResult {
  return {
    ...response,
    binaryData: new Uint8Array(response.binaryData),
    totalBytes: Number(response.totalBytes),
  };
}

/**
 * `[Main]` `verdor.core.v1.WorkspaceService` 主进程 RPC 包装器。
 *
 * @remarks
 * 提供工作区 `@` 引用补全、Git 仓库状态、Worktree 列表、可用 Skills 与会话斜杠命令查询。
 */
export class WorkspaceRpcService {
  /**
   * 构造工作区服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 根据前缀或关键词检索工作区内的 `@` 引用补全候选项（文件、符号等）。
   *
   * @param workspaceRoot - 工作区根路径
   * @param query - 补全过滤关键词
   * @param limit - 最大返回候选数量，默认 `20`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 匹配到的补全候选列表；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
    nodeId?: string,
  ): Promise<MentionCandidate__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.completeMention(
        { workspaceRoot, query, limit },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.candidates ?? []);
        },
      );
    });
  }

  /**
   * 查询指定工作区的 Git 分支、提交偏移与变更文件状态。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Git 状态响应；若响应为空则回退为非 Git 仓库默认结构（`isGitRepo: false`）
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public getGitStatus(
    workspaceRoot: string,
    nodeId?: string,
  ): Promise<GetGitStatusResponse__Output> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.getGitStatus(
        { workspaceRoot },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              isGitRepo: false,
              branch: '',
              headCommit: '',
              dirty: false,
              ahead: 0,
              behind: 0,
              changes: [],
              unpushedCommits: [],
            },
          );
        },
      );
    });
  }

  /**
   * 列出目标工作区所属 Git 仓库下的所有 Worktree。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Worktree 信息数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listWorktrees(
    workspaceRoot: string,
    nodeId?: string,
  ): Promise<WorktreeInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.listWorktrees(
        { workspaceRoot },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.worktrees ?? []);
        },
      );
    });
  }

  /**
   * 查询目标工作区可见的可用 Skill 列表。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Skill 描述数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listSkills(
    workspaceRootOrInput: string | ListSkillsInput,
    nodeId?: string,
  ): Promise<SkillInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    const reqPayload =
      typeof workspaceRootOrInput === 'string'
        ? { workspaceRoot: workspaceRootOrInput }
        : {
            workspaceRoot: workspaceRootOrInput.workspacePath ?? '',
            sessionId: workspaceRootOrInput.sessionId ?? '',
            projectId: workspaceRootOrInput.projectId ?? '',
          };
    return new Promise((resolve, reject) => {
      conn.workspace.listSkills(
        reqPayload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeSkillList(res?.skills));
        },
      );
    });
  }

  /**
   * 查询指定会话上下文中可触发的斜杠命令（Slash Commands）列表。
   *
   * @param sessionId - 目标会话 ID
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 斜杠命令元信息数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listCommands(sessionId: string, nodeId?: string): Promise<SlashCommandInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.listCommands(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.commands ?? []);
        },
      );
    });
  }

  // ==============================
  // 工作区直读与 Git 写操作
  // ==============================

  /** 创建隔离 Git Worktree。 */
  public async createWorktree(req: CreateWorktreeInput, nodeId?: string): Promise<WorktreeInfo__Output> {
    const response = await this.invoke<CreateWorktreeInput, CreateWorktreeResponse__Output>(
      (workspace) => workspace.createWorktree, req, nodeId,
    );
    if (!response.worktree) throw new Error('创建 Worktree 的响应缺少 worktree');
    return response.worktree;
  }

  /** 移除非主 Git Worktree。 */
  public async removeWorktree(req: RemoveWorktreeInput, nodeId?: string): Promise<boolean> {
    const response = await this.invoke<RemoveWorktreeInput, RemoveWorktreeResponse__Output>(
      (workspace) => workspace.removeWorktree, req, nodeId,
    );
    return response.removed;
  }

  /** 读取指定文件的 Unified Diff。 */
  public getFileDiff(req: GetFileDiffInput, nodeId?: string): Promise<GetFileDiffResponse__Output> {
    return this.invoke<GetFileDiffInput, GetFileDiffResponse__Output>(
      (workspace) => workspace.getFileDiff, req, nodeId,
    );
  }

  /** 读取单文件双侧（或未合并冲突三阶段）完整 UTF-8 原文与元信息（`design/0103`）。 */
  public async getFileDiffContents(
    req: GetFileDiffContentsInput,
    nodeId?: string,
  ): Promise<GetFileDiffContentsResponse__Output> {
    const response = await this.invoke<
      GetFileDiffContentsRequest,
      GetFileDiffContentsResponse__Output
    >(
      (workspace) => workspace.getFileDiffContents,
      {
        workspaceRoot: req.workspaceRoot,
        relativePath: req.relativePath,
        staged: Boolean(req.staged),
        commitHash: req.commitHash ?? '',
        maxSideBytes: req.maxSideBytes ?? 0,
        parentIndex: req.parentIndex ?? 0,
        oldRelativePath: req.oldRelativePath ?? '',
      },
      nodeId,
    );
    return normalizeGetFileDiffContentsResponse(response);
  }

  /** 分页查询指定工作区的 Git 只读提交历史与可选引用候选（`design/0070`）。 */
  public async listGitCommits(
    req: ListGitCommitsInput,
    nodeId?: string,
  ): Promise<ListGitCommitsResponse__Output> {
    const response = await this.invoke<ListGitCommitsRequest, ListGitCommitsResponse__Output>(
      (workspace) => workspace.listGitCommits,
      {
        workspaceRoot: req.workspaceRoot,
        refFilter: req.refFilter ?? '',
        searchQuery: req.searchQuery ?? '',
        pageSize: req.pageSize ?? 80,
        skip: req.skip ?? 0,
        sortOrder: toProtoGitCommitSortOrder(req.sortOrder),
      },
      nodeId,
    );
    return normalizeListGitCommitsResponse(response);
  }

  /** 查询指定提交的完整元信息与变更文件清单（`design/0070`）。 */
  public async getGitCommitDetail(
    req: GetGitCommitDetailInput,
    nodeId?: string,
  ): Promise<GetGitCommitDetailResponse__Output> {
    const response = await this.invoke<GetGitCommitDetailRequest, GetGitCommitDetailResponse__Output>(
      (workspace) => workspace.getGitCommitDetail,
      {
        workspaceRoot: req.workspaceRoot,
        commitHash: req.commitHash,
        parentIndex: req.parentIndex ?? 0,
      },
      nodeId,
    );
    return normalizeGetGitCommitDetailResponse(response);
  }

  /** 读取指定提交内单个文件的 Unified Diff（`design/0070`）。 */
  public async getGitCommitFileDiff(
    req: GetGitCommitFileDiffInput,
    nodeId?: string,
  ): Promise<GetFileDiffResponse__Output> {
    const response = await this.invoke<GetGitCommitFileDiffRequest, GetFileDiffResponse__Output>(
      (workspace) => workspace.getGitCommitFileDiff,
      {
        workspaceRoot: req.workspaceRoot,
        commitHash: req.commitHash,
        relativePath: req.relativePath,
        parentIndex: req.parentIndex ?? 0,
        contextLines: req.contextLines ?? 3,
        maxBytes: req.maxBytes ?? 0,
        oldRelativePath: req.oldRelativePath ?? '',
      },
      nodeId,
    );
    return normalizeGetFileDiffResponse(response);
  }

  /** 暂存或取消暂存工作区文件。 */
  public stageWorkspaceFiles(req: StageWorkspaceFilesInput, nodeId?: string): Promise<StageWorkspaceFilesResponse__Output> {
    return this.invoke<StageWorkspaceFilesRequest, StageWorkspaceFilesResponse__Output>(
      (workspace) => workspace.stageWorkspaceFiles,
      { ...req, paths: req.paths && [...req.paths] },
      nodeId,
    );
  }

  /** 丢弃指定工作区文件的改动。 */
  public discardWorkspaceFiles(req: DiscardWorkspaceFilesInput, nodeId?: string): Promise<DiscardWorkspaceFilesResponse__Output> {
    return this.invoke<DiscardWorkspaceFilesRequest, DiscardWorkspaceFilesResponse__Output>(
      (workspace) => workspace.discardWorkspaceFiles,
      { ...req, paths: req.paths && [...req.paths] },
      nodeId,
    );
  }

  /** 提交已暂存的工作区改动。 */
  public commitWorkspaceChanges(req: CommitWorkspaceChangesInput, nodeId?: string): Promise<CommitWorkspaceChangesResponse__Output> {
    return this.invoke<CommitWorkspaceChangesInput, CommitWorkspaceChangesResponse__Output>(
      (workspace) => workspace.commitWorkspaceChanges, req, nodeId,
    );
  }

  /** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 */
  public suggestCommitMessage(
    req: SuggestCommitMessageInput,
    nodeId?: string,
  ): Promise<SuggestCommitMessageResponse__Output> {
    return this.invoke<
      { workspaceRoot: string; projectId: string; mountId: string; locale: string; preferSource: string },
      SuggestCommitMessageResponse__Output
    >(
      (workspace) => workspace.suggestCommitMessage,
      {
        workspaceRoot: req.workspaceRoot,
        projectId: req.projectId ?? '',
        mountId: req.mountId ?? '',
        locale: req.locale ?? 'zh-CN',
        preferSource: req.preferSource ?? 'auto',
      },
      nodeId,
    );
  }

  /** 读取工作区目录内容。 */
  public listDirectory(req: ListDirectoryInput, nodeId?: string): Promise<ListDirectoryResponse__Output> {
    return this.invoke<ListDirectoryInput, ListDirectoryResponse__Output>(
      (workspace) => workspace.listDirectory, req, nodeId,
    );
  }

  /** 读取工作区文本或白名单图像。 */
  public async readWorkspaceFile(req: ReadWorkspaceFileInput, nodeId?: string): Promise<ReadWorkspaceFileResult> {
    const response = await this.invoke<ReadWorkspaceFileInput, ReadWorkspaceFileResponse__Output>(
      (workspace) => workspace.readWorkspaceFile, req, nodeId,
    );
    return toReadWorkspaceFileResult(response);
  }

  /** 在工作区边界内写回常规文本文件（支持乐观锁冲突检测、缺失创建与强制覆盖）。 */
  public async writeWorkspaceFile(req: WriteWorkspaceFileInput, nodeId?: string): Promise<WriteWorkspaceFileResult> {
    const response = await this.invoke<WriteWorkspaceFileRequest, WriteWorkspaceFileResponse__Output>(
      (workspace) => workspace.writeWorkspaceFile,
      {
        workspaceRoot: req.workspaceRoot,
        relativePath: req.relativePath,
        textContent: req.textContent,
        ...(req.expectedSha256 !== undefined ? { expectedSha256: req.expectedSha256 } : {}),
        ...(req.createIfMissing !== undefined ? { createIfMissing: Boolean(req.createIfMissing) } : {}),
        ...(req.forceOverwrite !== undefined ? { forceOverwrite: Boolean(req.forceOverwrite) } : {}),
      },
      nodeId,
    );
    return {
      totalBytes: Number(response.totalBytes ?? 0) || 0,
      sha256: response.sha256 ?? '',
      modTimeUnixMs: Number(response.modTimeUnixMs ?? 0) || 0,
      conflict: Boolean(response.conflict),
      latestTextContent: response.latestTextContent ?? '',
      latestSha256: response.latestSha256 ?? '',
    };
  }

  /** 在受控只读预览语义下读取工作区之外的常规外部文件。 */
  public async readExternalFile(req: ReadExternalFileInput, nodeId?: string): Promise<ReadExternalFileResult> {
    const response = await this.invoke<ReadExternalFileInput, ReadExternalFileResponse__Output>(
      (workspace) => workspace.readExternalFile, req, nodeId,
    );
    return {
      ...toReadWorkspaceFileResult(response),
      resolvedPath: response.resolvedPath ?? '',
    };
  }

  /** 注册工作区展开目录的变更监听。 */
  public watchWorkspaceDirs(req: WatchWorkspaceDirsInput, nodeId?: string): Promise<WatchWorkspaceDirsResponse__Output> {
    return this.invoke<WatchWorkspaceDirsRequest, WatchWorkspaceDirsResponse__Output>(
      (workspace) => workspace.watchWorkspaceDirs,
      { ...req, relativeDirs: req.relativeDirs && [...req.relativeDirs] },
      nodeId,
    );
  }

  /** 更新指定会话的动态技能启用/禁用名单并返回最新生效快照。 */
  public async updateSessionSkills(
    req: UpdateSessionSkillsInput,
    nodeId?: string,
  ): Promise<UpdateSessionSkillsResult> {
    const response = await this.invoke<UpdateSessionSkillsRequest, UpdateSessionSkillsResponse__Output>(
      (workspace) => workspace.updateSessionSkills,
      {
        sessionId: req.sessionId,
        enabledSkillNames: req.enabledSkillNames ? [...req.enabledSkillNames] : [],
        disabledSkillNames: req.disabledSkillNames ? [...req.disabledSkillNames] : [],
      },
      nodeId,
    );
    return {
      activeSkills: normalizeSkillList(response.activeSkills),
    };
  }

  /** 只读预览指定已发现技能的 `SKILL.md` 正文与参考文档列表（`design/0037`）。 */
  public async readSkillContent(
    req: ReadSkillContentInput,
    nodeId?: string,
  ): Promise<ReadSkillContentResponse__Output> {
    const response = await this.invoke<ReadSkillContentRequest, ReadSkillContentResponse__Output>(
      (workspace) => workspace.readSkillContent,
      {
        name: req.name,
        scope: req.scope ?? '',
        workspaceRoot: req.workspaceRoot ?? '',
        sessionId: req.sessionId ?? '',
        projectId: req.projectId ?? '',
        resourcePath: req.resourcePath ?? '',
      },
      nodeId,
    );
    return normalizeReadSkillContentResponse(response);
  }

  /** 只读扫描本机与工作区未托管的 `SKILL.md` 技能候选列表（`design/0037`）。 */
  public scanLocalSkills(
    req?: ScanLocalSkillsInput,
    nodeId?: string,
  ): Promise<ScanLocalSkillsResult> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    const payload: ScanLocalSkillsRequest = {
      workspaceRoot: req?.workspaceRoot ?? '',
    };
    return new Promise((resolve, reject) => {
      conn.workspace.scanLocalSkills(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ candidates: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeScanLocalSkillsResponse(res));
        },
      );
    });
  }

  /** 从 Git 仓库或本地目录安全导入托管技能（`design/0037`）。 */
  public importSkill(
    req: ImportSkillInput,
    nodeId?: string,
  ): Promise<ImportSkillResult> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    const payload: ImportSkillRequest = {
      sourceKind: req.sourceKind,
      sourceUri: req.sourceUri.trim(),
      targetScope: req.targetScope ?? '',
      workspaceRoot: req.workspaceRoot ?? '',
      overwrite: Boolean(req.overwrite),
      slug: req.slug?.trim() ?? '',
    };
    return new Promise((resolve, reject) => {
      conn.workspace.importSkill(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(60_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeImportSkillResponse(res));
        },
      );
    });
  }

  // ==============================
  // 私有一元调用封装
  // ==============================

  private invoke<TRequest, TResponse>(
    select: (workspace: WorkspaceServiceClient) => (
      req: TRequest, metadata: Metadata, options: CallOptions, callback: requestCallback<TResponse>,
    ) => ClientUnaryCall,
    req: TRequest,
    nodeId?: string,
  ): Promise<TResponse> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      select(conn.workspace).call(
        conn.workspace, req, conn.buildMetadata(), conn.buildCallOptions(),
        (err, res) => {
          if (err) reject(formatGrpcError(err));
          else if (res === undefined) reject(new Error('WorkspaceService 返回空响应'));
          else resolve(res);
        },
      );
    });
  }
}
