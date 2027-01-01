/**
 * `[Preload]` Agent 会话生命周期、指令发送与流式快照同步桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层：
 * - `invoke` 方向：通过白名单 {@link IPC_INVOKE} 通道调用主进程 `session.ipc.ts` 处理器；
 * - `on` 方向：通过 {@link subscribeIpcEvent} 订阅 {@link IPC_EVENTS.sessionFrame} 与
 *   {@link IPC_EVENTS.sessionSnapshotRefresh}，返回的 `Unsubscribe` (`() => void`) 清理函数
 *   严格幂等，重复注销不会报错，调用方应在视图卸载时执行清理。
 */

import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';
import type {
  BatchDeleteTagDefinitionsInput,
  BatchUpdateSessionTagsInput,
  CancelContinuationInput,
  CommitContinuationInput,
  ComposerDraftInput,
  ContinuationSummaryStreamEnvelope,
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  ForkSessionInput,
  GenerateContinuationSummaryInput,
  GetContinuationInput,
  GetSessionCommandResultInput,
  GetTurnCheckpointDetailInput,
  GetTurnCheckpointDiffInput,
  ListSessionsInput,
  ListTurnCheckpointsInput,
  MergeTagDefinitionsInput,
  PrepareContinuationInput,
  ReadContinuationPreviewInput,
  RedoSessionInput,
  RollbackSessionInput,
  SendSessionCommandInput,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  UpdateSessionMetadataInput,
  UpsertSessionRightSideStateInput,
  UpsertTagDefinitionInput,
  WithNodeId,
} from '../../shared/types';
import {
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type PreloadInvokeFn,
} from './connection.api';

// ==============================
// 会话命名空间类型与 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 会话创建、快照读取、指令投递与流式订阅接口子集。
 */
export type SessionPreloadApi = Pick<
  VerdorDesktopApi,
  | 'createSession'
  | 'createSessionStreamStart'
  | 'createSessionStreamCancel'
  | 'listSessions'
  | 'listSessionsPage'
  | 'previewArchiveSession'
  | 'archiveSession'
  | 'unarchiveSession'
  | 'getSessionArchiveSnapshot'
  | 'reclaimArchivedWorktree'
  | 'getSessionSnapshot'
  | 'clearSessionRecap'
  | 'refreshSessionRecap'
  | 'regenerateSessionTitle'
  | 'suggestSessionTags'
  | 'getComposerDraft'
  | 'upsertComposerDraft'
  | 'deleteComposerDraft'
  | 'getSessionRightSideState'
  | 'upsertSessionRightSideState'
  | 'deleteSessionRightSideState'
  | 'listSessionMessages'
  | 'deleteSession'
  | 'watchSession'
  | 'unwatchSession'
  | 'sendSessionCommand'
  | 'getSessionCommandResult'
  | 'updateSessionMetadata'
  | 'listTagDefinitions'
  | 'upsertTagDefinition'
  | 'deleteTagDefinition'
  | 'batchDeleteTagDefinitions'
  | 'mergeTagDefinitions'
  | 'batchUpdateSessionTags'
  | 'listSessionForkPoints'
  | 'forkSession'
  | 'rollbackSession'
  | 'redoSession'
  | 'listTurnCheckpoints'
  | 'getTurnCheckpointDetail'
  | 'getTurnCheckpointDiff'
  | 'prepareContinuation'
  | 'readContinuationPreview'
  | 'generateContinuationSummaryStart'
  | 'generateContinuationSummaryCancel'
  | 'onContinuationSummaryFrame'
  | 'commitContinuation'
  | 'getContinuation'
  | 'cancelContinuation'
  | 'onSessionFrame'
  | 'onSessionBootstrapFrame'
  | 'onSessionSnapshotRefresh'
>;

/**
 * `[Preload]` 按给定内部 `invoke`（支持节点作用域哨兵）构造会话管理与流式事件桥接实例。
 */
export function createSessionApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): SessionPreloadApi {
  return {
    createSession: (req: CreateSessionInput) => invoke(IPC_INVOKE.sessionCreate, req),
    createSessionStreamStart: (req: CreateSessionInput, requestId?: string) =>
      invoke(IPC_INVOKE.sessionCreateStreamStart, req, requestId),
    createSessionStreamCancel: (requestId: string) =>
      invoke(IPC_INVOKE.sessionCreateStreamCancel, requestId),
    listSessionsPage: (req) => invoke(IPC_INVOKE.sessionListPage, req),
    previewArchiveSession: (req) => invoke(IPC_INVOKE.sessionPreviewArchive, req),
    archiveSession: (req) => invoke(IPC_INVOKE.sessionArchive, req),
    unarchiveSession: (req) => invoke(IPC_INVOKE.sessionUnarchive, req),
    getSessionArchiveSnapshot: (req) => invoke(IPC_INVOKE.sessionArchiveSnapshot, req),
    reclaimArchivedWorktree: (req) => invoke(IPC_INVOKE.sessionReclaimWorktree, req),
    listSessions: (workspaceRootOrInput?: string | ListSessionsInput, projectId?: string) =>
      invoke(IPC_INVOKE.sessionList, workspaceRootOrInput, projectId),
    getSessionSnapshot: (
      sessionId: string,
      recentEventLimit?: number,
      recentMessageLimit?: number,
    ) =>
      invoke(
        IPC_INVOKE.sessionGetSnapshot,
        sessionId,
        recentEventLimit,
        recentMessageLimit,
      ),
    listSessionMessages: (sessionId: string, beforeSeq?: string | number, limit?: number) =>
      invoke(IPC_INVOKE.sessionListMessages, sessionId, beforeSeq, limit),
    clearSessionRecap: (sessionId) => invoke(IPC_INVOKE.sessionClearRecap, sessionId),
    refreshSessionRecap: (sessionId) => invoke(IPC_INVOKE.sessionRefreshRecap, sessionId),
    regenerateSessionTitle: (sessionId) => invoke(IPC_INVOKE.sessionRegenerateTitle, sessionId),
    suggestSessionTags: (sessionId) => invoke(IPC_INVOKE.sessionSuggestTags, sessionId),
    getComposerDraft: (draftKey: string) => invoke(IPC_INVOKE.sessionGetComposerDraft, draftKey),
    upsertComposerDraft: (draft: ComposerDraftInput) =>
      invoke(IPC_INVOKE.sessionUpsertComposerDraft, draft),
    deleteComposerDraft: (draftKey: string) =>
      invoke(IPC_INVOKE.sessionDeleteComposerDraft, draftKey),
    getSessionRightSideState: (sessionId: string) =>
      invoke(IPC_INVOKE.sessionGetRightSideState, sessionId),
    upsertSessionRightSideState: (input: UpsertSessionRightSideStateInput) =>
      invoke(IPC_INVOKE.sessionUpsertRightSideState, input),
    deleteSessionRightSideState: (sessionId: string) =>
      invoke(IPC_INVOKE.sessionDeleteRightSideState, sessionId),
    deleteSession: (req) => invoke(IPC_INVOKE.sessionDelete, req),
    watchSession: (sessionId: string, afterSeq?: string | number) =>
      invoke(IPC_INVOKE.sessionWatch, sessionId, afterSeq),
    unwatchSession: (sessionId: string) => invoke(IPC_INVOKE.sessionUnwatch, sessionId),
    sendSessionCommand: (req: SendSessionCommandInput) =>
      invoke(IPC_INVOKE.sessionSendCommand, req),
    getSessionCommandResult: (req: GetSessionCommandResultInput) =>
      invoke(IPC_INVOKE.sessionGetCommandResult, req),
    updateSessionMetadata: (req: UpdateSessionMetadataInput) =>
      invoke(IPC_INVOKE.sessionUpdateMetadata, req),
    listTagDefinitions: () => invoke(IPC_INVOKE.sessionListTagDefinitions),
    upsertTagDefinition: (req: UpsertTagDefinitionInput) =>
      invoke(IPC_INVOKE.sessionUpsertTagDefinition, req),
    deleteTagDefinition: (tagId: string) => invoke(IPC_INVOKE.sessionDeleteTagDefinition, tagId),
    batchDeleteTagDefinitions: (req: BatchDeleteTagDefinitionsInput) =>
      invoke(IPC_INVOKE.sessionBatchDeleteTagDefinitions, req),
    mergeTagDefinitions: (req: MergeTagDefinitionsInput) =>
      invoke(IPC_INVOKE.sessionMergeTagDefinitions, req),
    batchUpdateSessionTags: (req: BatchUpdateSessionTagsInput) =>
      invoke(IPC_INVOKE.sessionBatchUpdateSessionTags, req),
    listSessionForkPoints: (sessionId: string) =>
      invoke(IPC_INVOKE.sessionListForkPoints, sessionId),
    forkSession: (req: ForkSessionInput) => invoke(IPC_INVOKE.sessionFork, req),
    rollbackSession: (req: RollbackSessionInput) => invoke(IPC_INVOKE.sessionRollback, req),
    redoSession: (req: RedoSessionInput) => invoke(IPC_INVOKE.sessionRedo, req),
    listTurnCheckpoints: (req: ListTurnCheckpointsInput) =>
      invoke(IPC_INVOKE.sessionListTurnCheckpoints, req),
    getTurnCheckpointDetail: (req: GetTurnCheckpointDetailInput) =>
      invoke(IPC_INVOKE.sessionGetTurnCheckpointDetail, req),
    getTurnCheckpointDiff: (req: GetTurnCheckpointDiffInput) =>
      invoke(IPC_INVOKE.sessionGetTurnCheckpointDiff, req),
    prepareContinuation: (req: PrepareContinuationInput) =>
      invoke(IPC_INVOKE.sessionPrepareContinuation, req),
    readContinuationPreview: (req: ReadContinuationPreviewInput) =>
      invoke(IPC_INVOKE.sessionReadContinuationPreview, req),
    generateContinuationSummaryStart: (req: GenerateContinuationSummaryInput, requestId?: string) =>
      invoke(IPC_INVOKE.sessionGenerateContinuationSummaryStart, req, requestId),
    generateContinuationSummaryCancel: (requestId: string) =>
      invoke(IPC_INVOKE.sessionGenerateContinuationSummaryCancel, requestId),
    commitContinuation: (req: CommitContinuationInput) =>
      invoke(IPC_INVOKE.sessionCommitContinuation, req),
    getContinuation: (req: GetContinuationInput) => invoke(IPC_INVOKE.sessionGetContinuation, req),
    cancelContinuation: (req: CancelContinuationInput) =>
      invoke(IPC_INVOKE.sessionCancelContinuation, req),

    onSessionFrame: (cb) =>
      subscribeIpcEvent<WithNodeId<SessionServerFrame__Output>>(IPC_EVENTS.sessionFrame, cb),
    onSessionBootstrapFrame: (cb) =>
      subscribeIpcEvent<CreateSessionStreamEnvelope>(IPC_EVENTS.sessionBootstrapFrame, cb),
    onContinuationSummaryFrame: (cb) =>
      subscribeIpcEvent<ContinuationSummaryStreamEnvelope>(
        IPC_EVENTS.sessionContinuationSummaryFrame,
        cb,
      ),
    onSessionSnapshotRefresh: (cb) =>
      subscribeIpcEvent<WithNodeId<SessionSnapshotRefreshEvent>>(
        IPC_EVENTS.sessionSnapshotRefresh,
        cb,
      ),
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的会话管理与流式事件桥接实现。
 */
export const sessionApi: SessionPreloadApi = createSessionApi();
