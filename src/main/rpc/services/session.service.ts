/**
 * `[Main]` `SessionService` 会话生命周期、快照、回合回退/归档、跨渠道接续与统一标签 gRPC 包装服务（`design/0019`、`design/0040`、`design/0042`、`design/0050`、`design/0082`、`design/0085`）。
 */

import crypto from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import type { SessionRightSideState__Output } from '../../../shared/gen/verdor/core/v1/SessionRightSideState';
import type { SendSessionCommandRequest } from '../../../shared/proto-types';
import {
  PROJECT_LONG_RPC_TIMEOUT_MS,
  SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  hasTempCloneMountSpec,
  normalizeArchiveSnapshot,
  normalizeBatchDeleteTagDefinitionsResult,
  normalizeBatchUpdateSessionTagsResult,
  normalizeCancelContinuationResponse,
  normalizeCommitContinuationResponse,
  normalizeContinuationMarkerProto,
  normalizeContinuationOperationProto,
  normalizeContinuationSummaryFrame,
  normalizeCreateSessionStreamFrame,
  normalizeGetContinuationResponse,
  normalizeGetSessionCommandResultResponse,
  normalizeMergeTagDefinitionsResult,
  normalizePendingApproval,
  normalizePrepareContinuationResponse,
  normalizePreviewArchiveSessionResponse,
  normalizeReadContinuationPreviewResponse,
  normalizeSendSessionCommandResponse,
  normalizeSessionForkPoint,
  normalizeSessionPlanSnapshots,
  normalizeSessionRuntimeState,
  normalizeSessionSummary,
  normalizeSessionTagDefinition,
  normalizeStoredMessage,
  normalizeTurnCheckpointSummary,
  toWireProjectMountSpec,
  type CancelContinuationInput,
  type CancelContinuationResponse__Output,
  type CommitContinuationInput,
  type CommitContinuationResponse__Output,
  type ComposerDraftInput,
  type ComposerDraft__Output,
  type ContinuationSummaryStreamEnvelope,
  type CreateSessionInput,
  type CreateSessionStreamEnvelope,
  type DeleteSessionResponse__Output,
  type ForkSessionInput,
  type ForkSessionResponse__Output,
  type GenerateContinuationSummaryInput,
  type GetContinuationInput,
  type GetContinuationResponse__Output,
  type GetSessionCommandResultInput,
  type GetSessionCommandResultResponse__Output,
  type GetSessionSnapshotResponse__Output,
  type GetTurnCheckpointDetailInput,
  type GetTurnCheckpointDetailResponse__Output,
  type GetTurnCheckpointDiffInput,
  type TurnAttachmentInput,
  type GetTurnCheckpointDiffResponse__Output,
  type ListSessionForkPointsResponse__Output,
  type ListSessionMessagesResponse__Output,
  type ArchiveRequest,
  type ArchiveResponse,
  type BatchDeleteTagDefinitionsInput,
  type BatchDeleteTagDefinitionsResult,
  type BatchUpdateSessionTagsInput,
  type BatchUpdateSessionTagsResult,
  type ListSessionsInput,
  type ListTurnCheckpointsInput,
  type ListTurnCheckpointsResponse__Output,
  type MergeTagDefinitionsInput,
  type MergeTagDefinitionsResult,
  type PrepareContinuationInput,
  type PrepareContinuationResponse__Output,
  type ReadContinuationPreviewInput,
  type ReadContinuationPreviewResponse__Output,
  type RedoSessionInput,
  type RedoSessionResponse__Output,
  type RefreshSessionRecapResponse__Output,
  type RegenerateSessionTitleResponse__Output,
  type RollbackSessionInput,
  type RollbackSessionResponse__Output,
  type SendSessionCommandInput,
  type SendSessionCommandResponse__Output,
  type SessionRecapTagChange__Output,
  type SessionRightSideRecordDto,
  type SessionSummary__Output,
  type SessionTagDefinition__Output,
  type SuggestSessionTagsResponse__Output,
  type UpdateSessionMetadataInput,
  type ErrorWithStructuredInfo,
  serializeStructuredIpcError,
  type UpsertSessionRightSideStateInput,
  type UpsertSessionRightSideStateResult,
  type UpsertTagDefinitionInput,
} from '../../../shared/types';
import { logMainWarn } from '../../app/logger';
import { formatGrpcError, getMainRuntimeProfile, type GrpcClientPool } from '../client-pool';
import type { RpcStreamHub } from '../stream-hub';

function normalizeSessionRecap(
  raw?: GetSessionSnapshotResponse__Output['recap'] | null,
): GetSessionSnapshotResponse__Output['recap'] {
  if (!raw) return null;
  const rawChanges = Array.isArray(raw.appliedTagChanges) ? raw.appliedTagChanges : [];
  const appliedTagChanges: SessionRecapTagChange__Output[] = rawChanges.map((item) => ({
    tagId: String(item?.tagId ?? ''),
    name: String(item?.name ?? ''),
    icon: String(item?.icon ?? ''),
    colorToken: String(item?.colorToken ?? ''),
    action: String(item?.action ?? ''),
    reason: String(item?.reason ?? ''),
  }));
  return {
    throughTurnId: String(raw.throughTurnId ?? ''),
    throughSeq: String(raw.throughSeq ?? '0'),
    generatedUnixMs: String(raw.generatedUnixMs ?? '0'),
    partial: raw.partial === true,
    done: Array.isArray(raw.done) ? raw.done : [],
    next: Array.isArray(raw.next) ? raw.next : [],
    blockers: Array.isArray(raw.blockers) ? raw.blockers : [],
    nextActions: Array.isArray(raw.nextActions) ? raw.nextActions : [],
    appliedTagChanges,
  };
}

function normalizeSessionRightSideState(
  raw?: SessionRightSideState__Output | null,
): SessionRightSideRecordDto | null {
  if (!raw || !raw.sessionId) {
    return null;
  }
  const revisionNum = Number(raw.revision);
  const updatedMsNum = Number(raw.updatedUnixMs);
  return {
    sessionId: raw.sessionId,
    schemaVersion:
      typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)
        ? raw.schemaVersion
        : SESSION_RIGHT_SIDE_SCHEMA_VERSION,
    revision: Number.isFinite(revisionNum) ? revisionNum : 0,
    stateJson: typeof raw.stateJson === 'string' ? raw.stateJson : '{}',
    updatedByClientId: typeof raw.updatedByClientId === 'string' ? raw.updatedByClientId : '',
    updatedUnixMs: Number.isFinite(updatedMsNum) ? updatedMsNum : 0,
  };
}

function buildCreateSessionPayload(req: CreateSessionInput) {
  return {
    workspaceRoot: req.workspaceRoot ?? '',
    harnessKind: req.harnessKind,
    title: req.title ?? '',
    ...(req.titleIsPreview ? { titleIsPreview: true } : {}),
    worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
    worktreeBranch: req.worktreeBranch ?? '',
    modelProvider: req.modelProvider ?? '',
    modelId: req.modelId ?? '',
    harnessOptions: req.harnessOptions ? { ...req.harnessOptions } : {},
    projectId: req.projectId ?? '',
    repoIds: req.repoIds ? [...req.repoIds] : [],
    parentSessionId: req.parentSessionId ?? '',
    spawnPurpose: req.spawnPurpose ?? '',
    ...(req.providerId ? { providerId: req.providerId } : {}),
    ...(req.accountId ? { accountId: req.accountId } : {}),
    ...(req.workspaceId ? { workspaceId: req.workspaceId } : {}),
    ...(req.deferHarnessOpen ? { deferHarnessOpen: true } : {}),
    ...(req.initialTagIds && req.initialTagIds.length > 0
      ? { initialTagIds: [...req.initialTagIds] }
      : {}),
    ...(req.initialMounts && req.initialMounts.length > 0
      ? { initialMounts: req.initialMounts.map(toWireProjectMountSpec) }
      : {}),
  };
}

/**
 * `[Main]` `verdor.core.v1.SessionService` 主进程 RPC 包装器。
 *
 * @remarks
 * 封装会话创建、查询、快照拉取、删除及交互命令下发。若构造时传入了 {@link RpcStreamHub}，
 * 则在调用 {@link deleteSession} 前会主动取消该会话的活跃流订阅，防止删除期间继续推送陈旧帧。
 */
export class SessionRpcService {
  /**
   * 构造会话服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   * @param streamHub - 可选流订阅中心，用于在删除会话时提前清理推送流
   */
  constructor(
    private readonly pool: GrpcClientPool,
    private readonly streamHub?: RpcStreamHub,
  ) {}

  /**
   * 在指定节点创建新的 AI 会话实例。
   *
   * @param req - 会话创建参数（工作区路径、Harness 类型及可选模型/Worktree 配置；`title` 默认为空，`worktreeMode` 默认 `'WORKTREE_MODE_NONE'`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 新建会话的摘要信息
   * @throws Error 未连接节点同步抛错；gRPC 失败或服务端返回空 `session` 时异步拒绝
   */
  public createSession(
    req: CreateSessionInput,
    nodeId?: string,
  ): Promise<SessionSummary__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    const timeoutMs = hasTempCloneMountSpec(req.initialMounts)
      ? PROJECT_LONG_RPC_TIMEOUT_MS
      : undefined;
    return new Promise((resolve, reject) => {
      conn.session.createSession(
        buildCreateSessionPayload(req),
        conn.buildMetadata(),
        conn.buildCallOptions(timeoutMs),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('CreateSession returned empty session'));
            return;
          }
          resolve(normalizeSessionSummary(res.session));
        },
      );
    });
  }

  /**
   * 发起流式冷启动建会（`SessionService.CreateSessionStream`），实时回调阶段事件并在完成或异常时收口。
   *
   * @remarks
   * 不设置 15s 一元 RPC 超时，以支持耗时较长的 Worktree 创建与外部 ACP 进程冷启动握手；
   * 返回的 `cancel` 句柄幂等安全，调用后立即向守护进程发送 gRPC 取消信号以清理未就绪资源。
   */
  public createSessionStream(
    req: CreateSessionInput,
    onEnvelope: (envelope: Omit<CreateSessionStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    const conn = this.pool.require('SessionService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const stream = conn.session.createSessionStream(
      buildCreateSessionPayload(req),
      conn.buildMetadata(),
    );

    let finished = false;
    const finish = (envelope: Omit<CreateSessionStreamEnvelope, 'requestId'>) => {
      if (finished) return;
      finished = true;
      releaseInFlight();
      onEnvelope(envelope);
    };

    stream.on('data', (rawFrame) => {
      if (finished) return;
      onEnvelope({ frame: normalizeCreateSessionStreamFrame(rawFrame) });
    });

    stream.on('error', (err: grpc.ServiceError | Error) => {
      const wrapped = formatGrpcError(err);
      const grpcCode = (wrapped as Error & { grpcCode?: number }).grpcCode;
      const codeName =
        typeof grpcCode === 'number' ? String(grpc.status[grpcCode] ?? grpcCode) : undefined;
      finish({
        done: true,
        error: serializeStructuredIpcError(wrapped, {
          includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
        }).message,
        errorCode: codeName,
      });
    });

    stream.on('end', () => {
      finish({ done: true });
    });

    return {
      cancel: () => {
        if (finished) return;
        finish({
          done: true,
          error: 'cancelled by client',
          errorCode: 'CANCELLED',
        });
        try {
          stream.cancel();
        } catch {
          // 忽略主动取消流时可能出现的竞态异常
        }
      },
    };
  }

  /**
   * 列举指定工作区、虚拟项目或父会话下的会话摘要列表。
   *
   * @remarks
   * 默认 `includeSubsessions: false` 以保持左侧边栏不平铺 `SubSession`；
   * 兼容旧位置参数 `(workspaceRoot, nodeId, projectId)` 与对象参数 {@link ListSessionsInput}。
   *
   * @param workspaceRootOrInput - 工作区路径过滤或结构化查询条件
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @param projectId - 旧位置参数形式传入的虚拟项目 ID
   * @returns 会话摘要数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listSessions(
    workspaceRootOrInput: string | ListSessionsInput = '',
    nodeId?: string,
    projectId = '',
  ): Promise<SessionSummary__Output[]> {
    return this.listSessionsPage(workspaceRootOrInput, nodeId, projectId).then((page) => page.sessions);
  }

  public listSessionsPage(
    workspaceRootOrInput: string | ListSessionsInput,
    nodeId?: string,
    projectId = '',
  ): Promise<ArchiveResponse['list']> {
    const conn = this.pool.require('SessionService', nodeId);
    const req =
      typeof workspaceRootOrInput === 'string'
        ? {
            workspaceRoot: workspaceRootOrInput,
            projectId,
            parentSessionId: '',
            includeSubsessions: false,
            limit: 200,
            offset: 0,
          }
        : {
            workspaceRoot: workspaceRootOrInput.workspaceRoot ?? '',
            projectId: workspaceRootOrInput.projectId ?? projectId ?? '',
            parentSessionId: workspaceRootOrInput.parentSessionId ?? '',
            includeSubsessions: Boolean(workspaceRootOrInput.includeSubsessions),
            ...(workspaceRootOrInput.query ? { query: workspaceRootOrInput.query } : {}),
            limit: workspaceRootOrInput.limit ?? 200,
            offset: workspaceRootOrInput.offset ?? 0,
            archiveFilter: workspaceRootOrInput.archiveFilter,
          };
    return new Promise((resolve, reject) => {
      conn.session.listSessions(
        req,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            sessions: (res?.sessions ?? []).map(normalizeSessionSummary),
            total: res?.total ?? 0,
            archiveSupported: res?.archiveSupported === true,
          });
        },
      );
    });
  }

  private invokeArchive<T>(
    meta: { op: string; sessionId: string; force?: boolean },
    call: (done: grpc.requestCallback<T>) => void,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      call((err, res) => {
        if (err) {
          const formatted = formatGrpcError(err) as ErrorWithStructuredInfo;
          logMainWarn('archive', `${meta.op} failed`, {
            sessionId: meta.sessionId,
            ...(meta.force !== undefined ? { force: meta.force } : {}),
            grpcCode: formatted.grpcCode,
            errorReason: formatted.errorReason,
            error: formatted.message,
          });
          reject(formatted);
        } else if (!res) {
          logMainWarn('archive', `${meta.op} returned empty response`, {
            sessionId: meta.sessionId,
          });
          reject(new Error('会话归档服务返回空响应'));
        } else {
          resolve(res);
        }
      });
    });
  }

  /** 四阶段归档只读预检（支持单条与批量会话）RPC 超时预算（30s）。 */
  private static readonly ARCHIVE_PREVIEW_TIMEOUT_MS = 30_000;
  /** 归档、恢复与工作树回收等涉及多仓库 Git 快照的 RPC 超时预算（120s，BUG 0165）。 */
  private static readonly ARCHIVE_RPC_TIMEOUT_MS = 120_000;
  /** 读取归档快照元数据与补丁内容（上限 16 MiB）的 RPC 超时预算（60s，BUG 0165）。 */
  private static readonly ARCHIVE_SNAPSHOT_READ_TIMEOUT_MS = 60_000;

  public previewArchiveSession(
    req: ArchiveRequest['preview'],
    nodeId?: string,
  ): Promise<ArchiveResponse['preview']> {
    const conn = this.pool.require('SessionService', nodeId);
    const sessionIds = Array.isArray(req.sessionIds) ? [...req.sessionIds] : [];
    return this.invokeArchive<ArchiveResponse['preview']>(
      { op: 'previewArchiveSession', sessionId: sessionIds.join(',') },
      (done) =>
        conn.session.previewArchiveSession(
          { sessionIds },
          conn.buildMetadata(),
          conn.buildCallOptions(SessionRpcService.ARCHIVE_PREVIEW_TIMEOUT_MS),
          done,
        ),
    ).then((res) => normalizePreviewArchiveSessionResponse(res));
  }

  public archiveSession(req: ArchiveRequest['archive'], nodeId?: string) {
    const conn = this.pool.require('SessionService', nodeId);
    return this.invokeArchive<ArchiveResponse['archive']>(
      { op: 'archiveSession', sessionId: req.sessionId, force: req.force },
      (done) =>
        conn.session.archiveSession(
          req,
          conn.buildMetadata(),
          conn.buildCallOptions(SessionRpcService.ARCHIVE_RPC_TIMEOUT_MS),
          done,
        ),
    ).then((res) => ({
      ...res,
      session: res.session ? normalizeSessionSummary(res.session) : null,
      ...(res.snapshot ? { snapshot: normalizeArchiveSnapshot(res.snapshot) } : {}),
    }));
  }

  public unarchiveSession(req: ArchiveRequest['unarchive'], nodeId?: string) {
    const conn = this.pool.require('SessionService', nodeId);
    const timeoutMs = req.recloneTempClones
      ? PROJECT_LONG_RPC_TIMEOUT_MS
      : SessionRpcService.ARCHIVE_RPC_TIMEOUT_MS;
    return this.invokeArchive<ArchiveResponse['unarchive']>(
      { op: 'unarchiveSession', sessionId: req.sessionId },
      (done) =>
        conn.session.unarchiveSession(
          req,
          conn.buildMetadata(),
          conn.buildCallOptions(timeoutMs),
          done,
        ),
    ).then((res) => ({
      ...res,
      session: res.session ? normalizeSessionSummary(res.session) : null,
    }));
  }

  public getSessionArchiveSnapshot(req: ArchiveRequest['snapshot'], nodeId?: string) {
    const conn = this.pool.require('SessionService', nodeId);
    return this.invokeArchive<ArchiveResponse['snapshot']>(
      { op: 'getSessionArchiveSnapshot', sessionId: req.sessionId },
      (done) =>
        conn.session.getSessionArchiveSnapshot(
          req,
          conn.buildMetadata(),
          conn.buildCallOptions(SessionRpcService.ARCHIVE_SNAPSHOT_READ_TIMEOUT_MS),
          done,
        ),
    ).then((res) =>
      res.snapshot ? { ...res, snapshot: normalizeArchiveSnapshot(res.snapshot) } : res,
    );
  }

  public reclaimArchivedWorktree(req: ArchiveRequest['reclaim'], nodeId?: string) {
    const conn = this.pool.require('SessionService', nodeId);
    return this.invokeArchive<ArchiveResponse['reclaim']>(
      { op: 'reclaimArchivedWorktree', sessionId: req.sessionId },
      (done) =>
        conn.session.reclaimArchivedWorktree(
          req,
          conn.buildMetadata(),
          conn.buildCallOptions(SessionRpcService.ARCHIVE_RPC_TIMEOUT_MS),
          done,
        ),
    ).then((res) => ({
      ...res,
      session: res.session ? normalizeSessionSummary(res.session) : null,
    }));
  }

  /**
   * 获取指定会话的完整状态快照与最近事件序列。
   *
   * @remarks
   * 除页面初始化外，{@link RpcStreamHub} 在收到 `STREAM_GAP` 断流事件时也会调用本方法执行全量快照恢复。
   *
   * @param sessionId - 目标会话 ID
   * @param recentEventLimit - 期望返回的最近事件条数上限，默认 `200`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 包含消息历史、待审批请求与 `latestSeq` 的完整会话快照
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
  public getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
    nodeId?: string,
    recentMessageLimit = 0,
  ): Promise<GetSessionSnapshotResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getSessionSnapshot(
        { sessionId, recentEventLimit, recentMessageLimit },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error(`Empty snapshot for session ${sessionId}`));
            return;
          }
          resolve({
            ...res,
            session: res.session ? normalizeSessionSummary(res.session) : null,
            messages: (res.messages ?? []).map((msg) => normalizeStoredMessage(msg)),
            recentEvents: res.recentEvents ?? [],
            pendingApprovals: (res.pendingApprovals ?? []).map((item) =>
              normalizePendingApproval(item),
            ),
            hasMoreMessages: Boolean(res.hasMoreMessages),
            oldestMessageSeq: res.oldestMessageSeq || '0',
            externalSubagents: res.externalSubagents ?? [],
            availableCommands: res.availableCommands ?? [],
            recap: normalizeSessionRecap(res.recap),
            recapStatus: res.recapStatus ?? null,
            continuationMarkers: Array.isArray(res.continuationMarkers)
              ? res.continuationMarkers.map((item) => normalizeContinuationMarkerProto(item))
              : [],
            activeContinuation: res.activeContinuation
              ? normalizeContinuationOperationProto(res.activeContinuation)
              : null,
            runtimeState: res.runtimeState ? normalizeSessionRuntimeState(res.runtimeState) : null,
            composerDraft: res.composerDraft ?? null,
            rightSideState: res.rightSideState ?? null,
            plans: normalizeSessionPlanSnapshots(res.plans),
          });
        },
      );
    });
  }

  /** 仅清除指定节点上的会话回顾，不中断会话订阅。 */
  public clearSessionRecap(sessionId: string, nodeId?: string): Promise<void> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.clearSessionRecap(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err) => (err ? reject(formatGrpcError(err)) : resolve()),
      );
    });
  }

  /** 按需立即生成或刷新指定主对话的回顾（`design/0067`）。 */
  public refreshSessionRecap(
    sessionId: string,
    nodeId?: string,
  ): Promise<RefreshSessionRecapResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.refreshSessionRecap(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) =>
          err
            ? reject(formatGrpcError(err))
            : resolve({
                recap: normalizeSessionRecap(res?.recap),
                status: res?.status ?? null,
              }),
      );
    });
  }

  /** 按需重新生成指定主对话的候选标题，不直接写入（`design/0067`）。 */
  public regenerateSessionTitle(
    sessionId: string,
    nodeId?: string,
  ): Promise<RegenerateSessionTitleResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.regenerateSessionTitle(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) =>
          err
            ? reject(formatGrpcError(err))
            : resolve({
                suggestedTitle: res?.suggestedTitle ?? '',
              }),
      );
    });
  }

  /** 按需生成指定主对话的智能标签候选，不直接写入（`design/0067`）。 */
  public suggestSessionTags(
    sessionId: string,
    nodeId?: string,
  ): Promise<SuggestSessionTagsResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.suggestSessionTags(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) =>
          err
            ? reject(formatGrpcError(err))
            : resolve({
                suggestions: Array.isArray(res?.suggestions) ? res.suggestions : [],
              }),
      );
    });
  }

  /** 读取指定草稿键对应的持久化输入框草稿（BUG 0133）。 */
  public getComposerDraft(draftKey: string, nodeId?: string): Promise<ComposerDraft__Output | null> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getComposerDraft(
        { draftKey },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => (err ? reject(formatGrpcError(err)) : resolve(res?.draft ?? null)),
      );
    });
  }

  /** 幂等写入或更新持久化输入框草稿（BUG 0133）。 */
  public upsertComposerDraft(
    draft: ComposerDraftInput,
    nodeId?: string,
  ): Promise<ComposerDraft__Output | null> {
    const conn = this.pool.require('SessionService', nodeId);
    const attachments =
      draft.attachments && draft.attachments.length > 0
        ? draft.attachments.map((att) => ({
            name: att.name,
            mimeType: att.mimeType ?? '',
            kind: att.kind,
            ...(att.data && att.data.byteLength > 0 ? { data: Buffer.from(att.data) } : {}),
            localPath: att.localPath ?? '',
            sizeBytes: att.sizeBytes ?? att.data?.byteLength ?? 0,
            ...(att.thumbnailData && att.thumbnailData.byteLength > 0
              ? { thumbnailData: Buffer.from(att.thumbnailData) }
              : {}),
          }))
        : undefined;
    return new Promise((resolve, reject) => {
      conn.session.upsertComposerDraft(
        {
          draft: {
            draftKey: draft.draftKey,
            sessionId: draft.sessionId ?? '',
            markup: draft.markup,
            ...(attachments ? { attachments } : {}),
            payloadJson: draft.payloadJson ?? '',
            ...(draft.updatedUnixMs !== undefined ? { updatedUnixMs: draft.updatedUnixMs } : {}),
          },
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => (err ? reject(formatGrpcError(err)) : resolve(res?.draft ?? null)),
      );
    });
  }

  /** 幂等删除指定草稿键对应的持久化输入框草稿（BUG 0133）。 */
  public deleteComposerDraft(draftKey: string, nodeId?: string): Promise<void> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.deleteComposerDraft(
        { draftKey },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err) => (err ? reject(formatGrpcError(err)) : resolve()),
      );
    });
  }

  /** 读取指定会话持久化的 Right Side 协作布局状态（不存在时返回 `null`，`design/0063`）。 */
  public getSessionRightSideState(
    sessionId: string,
    nodeId?: string,
  ): Promise<SessionRightSideRecordDto | null> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getSessionRightSideState(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) =>
          err
            ? reject(formatGrpcError(err))
            : resolve(normalizeSessionRightSideState(res?.state)),
      );
    });
  }

  /** 幂等持久化指定会话的 Right Side 协作布局状态，支持可选乐观并发基线校验（`design/0063`）。 */
  public upsertSessionRightSideState(
    input: UpsertSessionRightSideStateInput,
    nodeId?: string,
  ): Promise<UpsertSessionRightSideStateResult> {
    const conn = this.pool.require('SessionService', nodeId);
    const defaultClientId =
      typeof this.pool.getClientId === 'function' ? this.pool.getClientId() : '';
    return new Promise((resolve, reject) => {
      conn.session.upsertSessionRightSideState(
        {
          sessionId: input.sessionId,
          schemaVersion: input.schemaVersion ?? SESSION_RIGHT_SIDE_SCHEMA_VERSION,
          expectedRevision:
            input.expectedRevision !== undefined ? String(input.expectedRevision) : '0',
          stateJson: input.stateJson,
          clientId: input.clientId ?? defaultClientId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            state: normalizeSessionRightSideState(res?.state),
            conflict: Boolean(res?.conflict),
          });
        },
      );
    });
  }

  /** 幂等删除指定会话持久化的 Right Side 协作布局状态（`design/0063`）。 */
  public deleteSessionRightSideState(sessionId: string, nodeId?: string): Promise<void> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.deleteSessionRightSideState(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err) => (err ? reject(formatGrpcError(err)) : resolve()),
      );
    });
  }

  /**
   * 按游标向前分页懒加载指定会话更早期的历史消息切片。
   *
   * @param sessionId - 目标会话 ID
   * @param beforeSeq - 仅拉取 `seq < beforeSeq` 的消息（`0` 表示从最新开始）
   * @param limit - 本页最大消息条数，默认 `20`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 按 `seq` 升序排列的消息分页结果
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listSessionMessages(
    sessionId: string,
    beforeSeq: string | number = 0,
    limit = 20,
    nodeId?: string,
  ): Promise<ListSessionMessagesResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listSessionMessages(
        { sessionId, beforeSeq: String(beforeSeq || 0), limit },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            messages: (res?.messages ?? []).map((msg) => normalizeStoredMessage(msg)),
            hasMore: Boolean(res?.hasMore),
            oldestSeq: res?.oldestSeq || '0',
            continuationMarkers: Array.isArray(res?.continuationMarkers)
              ? res.continuationMarkers.map((item) => normalizeContinuationMarkerProto(item))
              : [],
          });
        },
      );
    });
  }

  /**
   * 删除指定会话，并按需清理其关联的 Git Worktree。
   *
   * @remarks
   * 发起 RPC 前会同步调用 `streamHub?.unwatchSession(req.sessionId)` 终止对应会话流并清除合并缓存。
   *
   * @param req - 删除选项（含 `sessionId`、可选 `cleanupWorktree` 与 `forceDirtyWorktree`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 删除结果摘要；若响应为空则回退为 `{ deleted: false, worktreeRemoved: false, killedTaskCount: 0 }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public deleteSession(
    req: {
      sessionId: string;
      cleanupWorktree?: boolean;
      forceDirtyWorktree?: boolean;
    },
    nodeId?: string,
  ): Promise<DeleteSessionResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    this.streamHub?.unwatchSession(req.sessionId, conn.nodeId);
    return new Promise((resolve, reject) => {
      conn.session.deleteSession(
        {
          sessionId: req.sessionId,
          cleanupWorktree: Boolean(req.cleanupWorktree),
          forceDirtyWorktree: Boolean(req.forceDirtyWorktree),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              deleted: false,
              worktreeRemoved: false,
              killedTaskCount: 0,
              externalPurgeStatus: 'EXTERNAL_PURGE_STATUS_UNSPECIFIED',
              purgedExternalCount: 0,
              queuedExternalCount: 0,
            },
          );
        },
      );
    });
  }

  /**
   * 向会话派发控制或对话命令（提交轮次、引导、追问、中断、审批裁决或斜杠命令）。
   *
   * @remarks
   * 若 `req.clientCmdId` 缺省或为空串，会自动使用 `crypto.randomUUID()` 生成幂等请求 ID；
   * 仅填充最先匹配到的命令分支（按 `submitTurn` > `steer` > `followUp` > `interrupt` > `resolveApproval` > `slashCommand` 顺序），
   * 其中 `interrupt.reason` 默认 `'user_interrupt'`。
   *
   * @param req - 会话命令请求输入
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 守护进程返回的命令确认结果
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
  public sendSessionCommand(
    req: SendSessionCommandInput,
    nodeId?: string,
  ): Promise<SendSessionCommandResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    const payload: SendSessionCommandRequest = {
      sessionId: req.sessionId,
      clientCmdId: req.clientCmdId || crypto.randomUUID(),
      ...(req.expectedSegmentId !== undefined &&
      String(req.expectedSegmentId).trim() !== '' &&
      String(req.expectedSegmentId).trim() !== '0'
        ? { expectedSegmentId: String(req.expectedSegmentId).trim() }
        : {}),
    };
    const mapAttachments = (attachments?: readonly TurnAttachmentInput[]) =>
      attachments && attachments.length > 0
        ? attachments.map((att) => ({
            name: att.name,
            mimeType: att.mimeType ?? '',
            kind: att.kind,
            ...(att.data && att.data.byteLength > 0 ? { data: Buffer.from(att.data) } : {}),
            localPath: att.localPath ?? '',
            sizeBytes: att.sizeBytes ?? att.data?.byteLength ?? 0,
            ...(att.thumbnailData && att.thumbnailData.byteLength > 0
              ? { thumbnailData: Buffer.from(att.thumbnailData) }
              : {}),
          }))
        : undefined;

    if (req.deliverTurn) {
      const mapped = mapAttachments(req.deliverTurn.content.attachments);
      payload.deliverTurn = {
        content: {
          prompt: req.deliverTurn.content.prompt,
          mentions: req.deliverTurn.content.mentions ?? [],
          modelProvider: req.deliverTurn.content.modelProvider ?? '',
          modelId: req.deliverTurn.content.modelId ?? '',
          ...(mapped ? { attachments: mapped } : {}),
          ...(req.deliverTurn.content.isDecisionReply ? { isDecisionReply: true } : {}),
        },
        intent: req.deliverTurn.intent,
        replyToQuestionId: req.deliverTurn.replyToQuestionId ?? '',
        ...(req.deliverTurn.expectedTurnId !== undefined
          ? { expectedTurnId: req.deliverTurn.expectedTurnId }
          : {}),
      };
    } else if (req.submitTurn) {
      const mapped = mapAttachments(req.submitTurn.attachments);
      payload.submitTurn = {
        prompt: req.submitTurn.prompt,
        mentions: req.submitTurn.mentions ?? [],
        modelProvider: req.submitTurn.modelProvider ?? '',
        modelId: req.submitTurn.modelId ?? '',
        ...(mapped ? { attachments: mapped } : {}),
        ...(req.submitTurn.isDecisionReply ? { isDecisionReply: true } : {}),
      };
    } else if (req.steer) {
      const mapped = mapAttachments(req.steer.attachments);
      payload.steer = {
        text: req.steer.text,
        ...(req.steer.expectedTurnId ? { expectedTurnId: req.steer.expectedTurnId } : {}),
        ...(req.steer.mentions?.length ? { mentions: req.steer.mentions } : {}),
        ...(req.steer.modelProvider ? { modelProvider: req.steer.modelProvider } : {}),
        ...(req.steer.modelId ? { modelId: req.steer.modelId } : {}),
        ...(mapped ? { attachments: mapped } : {}),
      };
    } else if (req.followUp) {
      const mapped = mapAttachments(req.followUp.attachments);
      payload.followUp = {
        text: req.followUp.text,
        ...(req.followUp.expectedTurnId ? { expectedTurnId: req.followUp.expectedTurnId } : {}),
        ...(req.followUp.mentions?.length ? { mentions: req.followUp.mentions } : {}),
        ...(req.followUp.modelProvider ? { modelProvider: req.followUp.modelProvider } : {}),
        ...(req.followUp.modelId ? { modelId: req.followUp.modelId } : {}),
        ...(mapped ? { attachments: mapped } : {}),
        ...(req.followUp.isDecisionReply ? { isDecisionReply: true } : {}),
      };
    } else if (req.interrupt) {
      payload.interrupt = {
        turnId: req.interrupt.turnId ?? '',
        reason: req.interrupt.reason ?? 'user_interrupt',
      };
    } else if (req.resolveApproval) {
      payload.resolveApproval = {
        approvalId: req.resolveApproval.approvalId,
        decision: req.resolveApproval.decision,
        updatedInputJson: req.resolveApproval.updatedInputJson ?? '',
        reason: req.resolveApproval.reason ?? '',
        selectedValue: req.resolveApproval.selectedValue ?? '',
      };
    } else if (req.manageDelivery) {
      const md = req.manageDelivery as Record<string, unknown>;
      payload.manageDelivery = {
        ...md,
        ...(md.expectedQueueRevision !== undefined
          ? { expectedQueueRevision: String(md.expectedQueueRevision) }
          : {}),
      };
    } else if (req.clearQueue) {
      payload.clearQueue = {};
    } else if (req.slashCommand) {
      payload.slashCommand = {
        name: req.slashCommand.name,
        args: req.slashCommand.args ?? [],
        rawInput: req.slashCommand.rawInput ?? '',
      };
    } else if (req.setConfigOption) {
      payload.setConfigOption = {
        optionId: req.setConfigOption.optionId,
        value: req.setConfigOption.value ?? '',
        boolValue: Boolean(req.setConfigOption.boolValue),
        isBool: Boolean(req.setConfigOption.isBool),
      };
    } else if (req.cancelSubagent) {
      payload.cancelSubagent = {
        subagentId: req.cancelSubagent.subagentId,
      };
    } else if (req.takeoverSession) {
      payload.takeoverSession = {
        interruptActiveTurn: Boolean(req.takeoverSession.interruptActiveTurn),
        reason: req.takeoverSession.reason ?? '',
      };
    } else if (req.releaseSessionControl) {
      payload.releaseSessionControl = {
        interruptIfRunning: Boolean(req.releaseSessionControl.interruptIfRunning),
        handbackNote: req.releaseSessionControl.handbackNote ?? '',
      };
    } else if (req.cancelPendingArchive) {
      payload.cancelPendingArchive = {};
    } else if (req.runQuickShell) {
      payload.runQuickShell = {
        command: req.runQuickShell.command,
        ...(req.runQuickShell.workingDir ? { workingDir: req.runQuickShell.workingDir } : {}),
        ...(req.runQuickShell.shellHint ? { shellHint: req.runQuickShell.shellHint } : {}),
        ...(req.runQuickShell.source ? { source: req.runQuickShell.source } : {}),
        autoContinueAi: Boolean(req.runQuickShell.autoContinueAi),
        ...(req.runQuickShell.cols !== undefined ? { cols: req.runQuickShell.cols } : {}),
        ...(req.runQuickShell.rows !== undefined ? { rows: req.runQuickShell.rows } : {}),
        ...(req.runQuickShell.workspaceRoot
          ? { workspaceRoot: req.runQuickShell.workspaceRoot }
          : {}),
      };
    } else if (req.continueQuickShell) {
      payload.continueQuickShell = {
        taskId: req.continueQuickShell.taskId,
        ...(req.continueQuickShell.userNote ? { userNote: req.continueQuickShell.userNote } : {}),
        detachIfRunning: Boolean(req.continueQuickShell.detachIfRunning),
        ...(req.continueQuickShell.modelProvider
          ? { modelProvider: req.continueQuickShell.modelProvider }
          : {}),
        ...(req.continueQuickShell.modelId ? { modelId: req.continueQuickShell.modelId } : {}),
      };
    }

    return new Promise((resolve, reject) => {
      conn.session.sendSessionCommand(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty SendSessionCommandResponse'));
            return;
          }
          resolve(normalizeSendSessionCommandResponse(res));
        },
      );
    });
  }

  /** 按 clientCmdId 查询权威命令受理与执行状态（BUG 0106）。 */
  public getSessionCommandResult(
    req: GetSessionCommandResultInput,
    nodeId?: string,
  ): Promise<GetSessionCommandResultResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getSessionCommandResult(
        {
          sessionId: req.sessionId,
          clientCmdId: req.clientCmdId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeGetSessionCommandResultResponse(res));
        },
      );
    });
  }

  /**
   * 统一更新指定会话元数据（标题、多选关联项目、标签、置顶态或已读位点）。
   */
  public updateSessionMetadata(
    req: UpdateSessionMetadataInput,
    nodeId?: string,
  ): Promise<SessionSummary__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    const payload: Record<string, unknown> = {
      sessionId: req.sessionId,
      updateMountedRepos: Boolean(req.updateMountedRepos),
      repoIds: req.repoIds ? [...req.repoIds] : [],
      updateTags: Boolean(req.updateTags),
      tagIds: req.tagIds ? [...req.tagIds] : [],
    };
    if (req.title !== undefined) payload.title = req.title;
    if (req.pinned !== undefined) payload.pinned = req.pinned;
    if (req.lastReadSeq !== undefined) payload.lastReadSeq = String(req.lastReadSeq);

    return new Promise((resolve, reject) => {
      conn.session.updateSessionMetadata(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('Empty UpdateSessionMetadataResponse'));
            return;
          }
          resolve(normalizeSessionSummary(res.session));
        },
      );
    });
  }

  /**
   * 列举全局可复用的会话标签定义清单。
   */
  public listTagDefinitions(nodeId?: string): Promise<SessionTagDefinition__Output[]> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listTagDefinitions(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const tags = Array.isArray(res?.tags)
            ? res.tags.map((item) => normalizeSessionTagDefinition(item))
            : [];
          resolve(tags);
        },
      );
    });
  }

  /**
   * 新建或更新全局会话标签定义。
   */
  public upsertTagDefinition(
    req: UpsertTagDefinitionInput,
    nodeId?: string,
  ): Promise<SessionTagDefinition__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.upsertTagDefinition(
        {
          tagId: req.tagId ?? '',
          name: req.name,
          icon: req.icon ?? 'tag',
          colorToken: req.colorToken ?? 'neutral',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.tag) {
            reject(new Error('Empty UpsertTagDefinitionResponse'));
            return;
          }
          resolve(normalizeSessionTagDefinition(res.tag));
        },
      );
    });
  }

  /**
   * 删除一条全局会话标签定义。
   */
  public deleteTagDefinition(tagId: string, nodeId?: string): Promise<void> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.deleteTagDefinition(
        { tagId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve();
        },
      );
    });
  }

  /**
   * 单事务批量删除多条全局标签定义并级联解绑对话与项目（`design/0082`）。
   */
  public batchDeleteTagDefinitions(
    req: BatchDeleteTagDefinitionsInput,
    nodeId?: string,
  ): Promise<BatchDeleteTagDefinitionsResult> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.batchDeleteTagDefinitions(
        { tagIds: req.tagIds ? [...req.tagIds] : [] },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeBatchDeleteTagDefinitionsResult(res));
        },
      );
    });
  }

  /**
   * 将一个或多个源全局标签原子合并至目标保留标签（`design/0082`）。
   */
  public mergeTagDefinitions(
    req: MergeTagDefinitionsInput,
    nodeId?: string,
  ): Promise<MergeTagDefinitionsResult> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.mergeTagDefinitions(
        {
          sourceTagIds: req.sourceTagIds ? [...req.sourceTagIds] : [],
          targetTagId: req.targetTagId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMergeTagDefinitionsResult(res));
        },
      );
    });
  }

  /**
   * 批量为多个会话追加或移除全局标签绑定（`design/0082`）。
   */
  public batchUpdateSessionTags(
    req: BatchUpdateSessionTagsInput,
    nodeId?: string,
  ): Promise<BatchUpdateSessionTagsResult> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.batchUpdateSessionTags(
        {
          sessionIds: req.sessionIds ? [...req.sessionIds] : [],
          addTagIds: req.addTagIds ? [...req.addTagIds] : [],
          removeTagIds: req.removeTagIds ? [...req.removeTagIds] : [],
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeBatchUpdateSessionTagsResult(res));
        },
      );
    });
  }

  /**
   * 查询指定会话当前可分叉的历史消息锚点列表。
   */
  public listSessionForkPoints(
    sessionId: string,
    nodeId?: string,
  ): Promise<ListSessionForkPointsResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listSessionForkPoints(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            points: Array.isArray(res?.points)
              ? res.points.map((pt) => normalizeSessionForkPoint(pt))
              : [],
            activeLeafId: String(res?.activeLeafId ?? ''),
          });
        },
      );
    });
  }

  /**
   * 从指定历史锚点或分支末梢分叉出平行顶层新会话。
   */
  public forkSession(
    req: ForkSessionInput,
    nodeId?: string,
  ): Promise<ForkSessionResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.forkSession(
        {
          sessionId: req.sessionId,
          entryId: req.entryId ?? '',
          title: req.title ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('Empty ForkSessionResponse'));
            return;
          }
          resolve({
            session: normalizeSessionSummary(res.session),
            forkedPromptText: String(res.forkedPromptText ?? ''),
          });
        },
      );
    });
  }

  /**
   * 原位三模态回退指定会话轮次（对话 / 文件 / 对话与文件），并按需返回被撤回最早轮次的用户输入供前端预填编辑。
   */
  public rollbackSession(
    req: RollbackSessionInput,
    nodeId?: string,
  ): Promise<RollbackSessionResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.rollbackSession(
        {
          sessionId: req.sessionId,
          targetTurnId: req.targetTurnId ?? '',
          steps: req.steps ?? 0,
          mode: req.mode ?? 'ROLLBACK_MODE_UNSPECIFIED',
          force: Boolean(req.force),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('Empty RollbackSessionResponse'));
            return;
          }
          resolve({
            session: normalizeSessionSummary(res.session),
            seq: String(res.seq ?? '0'),
            rolledBackTurns: Number(res.rolledBackTurns ?? 0),
            restoredPrompt: String(res.restoredPrompt ?? ''),
            restoredMentions: Array.isArray(res.restoredMentions) ? res.restoredMentions : [],
            restoredAttachments: Array.isArray(res.restoredAttachments) ? res.restoredAttachments : [],
            restoredFilesCount: Number(res.restoredFilesCount ?? 0),
            skippedLargeFiles: Array.isArray(res.skippedLargeFiles) ? res.skippedLargeFiles : [],
          });
        },
      );
    });
  }

  /**
   * 对称恢复最近回退的会话轮次与/或工作区文件（原位重做）。
   */
  public redoSession(
    req: RedoSessionInput,
    nodeId?: string,
  ): Promise<RedoSessionResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.redoSession(
        {
          sessionId: req.sessionId,
          steps: req.steps ?? 1,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('Empty RedoSessionResponse'));
            return;
          }
          resolve({
            session: normalizeSessionSummary(res.session),
            seq: String(res.seq ?? '0'),
            redoneTurns: Number(res.redoneTurns ?? 0),
            restoredFilesCount: Number(res.restoredFilesCount ?? 0),
            redoneMode: res.redoneMode ?? 'ROLLBACK_MODE_UNSPECIFIED',
          });
        },
      );
    });
  }

  /**
   * 查询指定会话活跃时间轴上的检查点列表、累计变更文件统计与外部手改状态（零外部进程唤醒）。
   */
  public listTurnCheckpoints(
    req: ListTurnCheckpointsInput,
    nodeId?: string,
  ): Promise<ListTurnCheckpointsResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listTurnCheckpoints(
        {
          sessionId: req.sessionId,
          includeFileList: Boolean(req.includeFileList),
          summaryOnly: Boolean(req.summaryOnly),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            checkpoints: Array.isArray(res?.checkpoints)
              ? res.checkpoints.map(normalizeTurnCheckpointSummary)
              : [],
            hasExternalUncommittedDrift: Boolean(res?.hasExternalUncommittedDrift),
            externalDriftFiles: Array.isArray(res?.externalDriftFiles)
              ? res.externalDriftFiles
              : [],
          });
        },
      );
    });
  }

  /**
   * 按需查询单个指定轮次检查点的累计变更统计、文件明细清单与外部手改状态（零外部进程唤醒）。
   */
  public getTurnCheckpointDetail(
    req: GetTurnCheckpointDetailInput,
    nodeId?: string,
  ): Promise<GetTurnCheckpointDetailResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getTurnCheckpointDetail(
        {
          sessionId: req.sessionId,
          turnId: req.turnId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            checkpoint: res?.checkpoint ? normalizeTurnCheckpointSummary(res.checkpoint) : null,
            hasExternalUncommittedDrift: Boolean(res?.hasExternalUncommittedDrift),
            externalDriftFiles: Array.isArray(res?.externalDriftFiles)
              ? res.externalDriftFiles
              : [],
          });
        },
      );
    });
  }

  /**
   * 查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比（零外部进程唤醒）。
   */
  public getTurnCheckpointDiff(
    req: GetTurnCheckpointDiffInput,
    nodeId?: string,
  ): Promise<GetTurnCheckpointDiffResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getTurnCheckpointDiff(
        {
          sessionId: req.sessionId,
          turnId: req.turnId,
          mountKey: req.mountKey ?? '',
          relativePath: req.relativePath ?? '',
          contextLines: req.contextLines ?? 3,
          maxBytes: req.maxBytes ?? 0,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            unifiedDiff: String(res?.unifiedDiff ?? ''),
            truncated: Boolean(res?.truncated),
            isBinary: Boolean(res?.isBinary),
            oldContent: String(res?.oldContent ?? ''),
            newContent: String(res?.newContent ?? ''),
          });
        },
      );
    });
  }

  /**
   * 准备跨渠道对话接续预览、接收方披露与双侧上下文窗口预算评估（本机只读，无外发副作用）。
   */
  public prepareContinuation(
    req: PrepareContinuationInput,
    nodeId?: string,
  ): Promise<PrepareContinuationResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.prepareContinuation(
        {
          sessionId: req.sessionId,
          expectedSegmentId: String(req.expectedSegmentId ?? 0),
          target: {
            providerId: req.target.providerId ?? '',
            ...(req.target.accountId ? { accountId: req.target.accountId } : {}),
            harnessKind: req.target.harnessKind,
            modelProvider: req.target.modelProvider ?? '',
            modelId: req.target.modelId,
            harnessOptions: req.target.harnessOptions ? { ...req.target.harnessOptions } : {},
          },
          selectedHistoryAttachmentKeys: req.selectedHistoryAttachmentKeys
            ? [...req.selectedHistoryAttachmentKeys]
            : [],
          draftVersion: String(req.draftVersion ?? 0),
          draftCharCount: String(req.draftCharCount ?? 0),
          newAttachmentsBytes: String(req.newAttachmentsBytes ?? 0),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(60_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizePrepareContinuationResponse(res));
        },
      );
    });
  }

  /**
   * 分页读取跨渠道对话接续净化后待外发历史正文。
   */
  public readContinuationPreview(
    req: ReadContinuationPreviewInput,
    nodeId?: string,
  ): Promise<ReadContinuationPreviewResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.readContinuationPreview(
        {
          previewId: req.previewId,
          cursor: req.cursor ?? '',
          pageSize: req.pageSize ?? 20,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeReadContinuationPreviewResponse(res));
        },
      );
    });
  }

  /**
   * 启动服务端流式摘要生成（`SessionService.GenerateContinuationSummary`），不设短超时并支持幂等取消。
   */
  public generateContinuationSummaryStream(
    req: GenerateContinuationSummaryInput,
    onEnvelope: (envelope: Omit<ContinuationSummaryStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    const conn = this.pool.require('SessionService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const stream = conn.session.generateContinuationSummary(
      {
        previewId: req.previewId,
        summaryRequestId: req.summaryRequestId || crypto.randomUUID(),
        confirmedSummaryRecipientFingerprint: req.confirmedSummaryRecipientFingerprint ?? '',
      },
      conn.buildMetadata(),
    );

    let finished = false;
    const finish = (envelope: Omit<ContinuationSummaryStreamEnvelope, 'requestId'>) => {
      if (finished) return;
      finished = true;
      releaseInFlight();
      onEnvelope(envelope);
    };

    stream.on('data', (rawFrame) => {
      if (finished) return;
      onEnvelope({ frame: normalizeContinuationSummaryFrame(rawFrame) });
    });

    stream.on('error', (err: grpc.ServiceError | Error) => {
      const wrapped = formatGrpcError(err);
      const grpcCode = (wrapped as Error & { grpcCode?: number }).grpcCode;
      const codeName =
        typeof grpcCode === 'number' ? String(grpc.status[grpcCode] ?? grpcCode) : undefined;
      finish({
        done: true,
        error: serializeStructuredIpcError(wrapped, {
          includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
        }).message,
        errorCode: codeName,
      });
    });

    stream.on('end', () => {
      finish({ done: true });
    });

    return {
      cancel: () => {
        if (finished) return;
        finish({
          done: true,
          error: 'cancelled by client',
          errorCode: 'CANCELLED',
        });
        try {
          stream.cancel();
        } catch {
          // 忽略主动取消流时可能出现的竞态异常
        }
      },
    };
  }

  /**
   * 最终显式确认后提交跨渠道对话接续（全文或已审阅摘要 + 本轮新指令与新附件）。
   */
  public commitContinuation(
    req: CommitContinuationInput,
    nodeId?: string,
  ): Promise<CommitContinuationResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.commitContinuation(
        {
          sessionId: req.sessionId,
          previewId: req.previewId,
          operationId: req.operationId || crypto.randomUUID(),
          mode: req.mode,
          confirmedHistoryVersion: req.confirmedHistoryVersion,
          confirmedPurifiedContentSha256: req.confirmedPurifiedContentSha256,
          confirmedTargetRecipientFingerprint: req.confirmedTargetRecipientFingerprint,
          selectedHistoryAttachmentKeys: req.selectedHistoryAttachmentKeys
            ? [...req.selectedHistoryAttachmentKeys]
            : [],
          confirmedSummaryText: req.confirmedSummaryText ?? '',
          draftVersion: String(req.draftVersion ?? 0),
          prompt: req.prompt,
          mentions: req.mentions ? [...req.mentions] : [],
          attachments: (req.attachments ?? []).map((att) => ({
            name: att.name,
            mimeType: att.mimeType ?? '',
            kind: att.kind,
            ...(att.data && att.data.byteLength > 0 ? { data: Buffer.from(att.data) } : {}),
            localPath: att.localPath ?? '',
            sizeBytes: att.sizeBytes ?? att.data?.byteLength ?? 0,
            ...(att.thumbnailData && att.thumbnailData.byteLength > 0
              ? { thumbnailData: Buffer.from(att.thumbnailData) }
              : {}),
          })),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(120_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeCommitContinuationResponse(res));
        },
      );
    });
  }

  /**
   * 查询指定跨渠道接续操作实时状态。
   */
  public getContinuation(
    req: GetContinuationInput,
    nodeId?: string,
  ): Promise<GetContinuationResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getContinuation(
        {
          sessionId: req.sessionId,
          operationId: req.operationId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeGetContinuationResponse(res));
        },
      );
    });
  }

  /**
   * 取消未提交接续预览或由用户显式结束 `reconcile_required` 核对态释放发送权。
   */
  public cancelContinuation(
    req: CancelContinuationInput,
    nodeId?: string,
  ): Promise<CancelContinuationResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.cancelContinuation(
        {
          sessionId: req.sessionId,
          previewId: req.previewId ?? '',
          operationId: req.operationId ?? '',
          abandonReconcile: Boolean(req.abandonReconcile),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeCancelContinuationResponse(res));
        },
      );
    });
  }
}
