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

import { ipcRenderer } from 'electron';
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
} from '../../shared/types';
import { subscribeIpcEvent } from './connection.api';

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
 * `[Preload]` 挂载到 `window.verdor` 的会话管理与流式事件桥接实现。
 *
 * @remarks
 * `onSessionFrame`、`onSessionBootstrapFrame` 与 `onSessionSnapshotRefresh` 返回的取消订阅函数均具备幂等性，
 * 并在清理后立即解除底层 `ipcRenderer` 监听；注意如需停止服务端 gRPC 流推送，仍需配合
 * 调用 {@link SessionPreloadApi.unwatchSession}。
 */
export const sessionApi: SessionPreloadApi = {
  createSession: (req: CreateSessionInput) => ipcRenderer.invoke(IPC_INVOKE.sessionCreate, req),
  createSessionStreamStart: (req: CreateSessionInput, requestId?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionCreateStreamStart, req, requestId),
  createSessionStreamCancel: (requestId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionCreateStreamCancel, requestId),
  listSessionsPage: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionListPage, req),
  previewArchiveSession: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionPreviewArchive, req),
  archiveSession: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionArchive, req),
  unarchiveSession: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionUnarchive, req),
  getSessionArchiveSnapshot: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionArchiveSnapshot, req),
  reclaimArchivedWorktree: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionReclaimWorktree, req),
  listSessions: (workspaceRootOrInput?: string | ListSessionsInput, projectId?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionList, workspaceRootOrInput, projectId),
  getSessionSnapshot: (sessionId: string, recentEventLimit?: number, recentMessageLimit?: number) =>
    ipcRenderer.invoke(
      IPC_INVOKE.sessionGetSnapshot,
      sessionId,
      recentEventLimit,
      recentMessageLimit,
    ),
  listSessionMessages: (sessionId: string, beforeSeq?: string | number, limit?: number) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionListMessages, sessionId, beforeSeq, limit),
  clearSessionRecap: (sessionId) => ipcRenderer.invoke(IPC_INVOKE.sessionClearRecap, sessionId),
  refreshSessionRecap: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionRefreshRecap, sessionId),
  regenerateSessionTitle: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionRegenerateTitle, sessionId),
  suggestSessionTags: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionSuggestTags, sessionId),
  getComposerDraft: (draftKey: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetComposerDraft, draftKey),
  upsertComposerDraft: (draft: ComposerDraftInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionUpsertComposerDraft, draft),
  deleteComposerDraft: (draftKey: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionDeleteComposerDraft, draftKey),
  getSessionRightSideState: (sessionId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetRightSideState, sessionId),
  upsertSessionRightSideState: (input: UpsertSessionRightSideStateInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionUpsertRightSideState, input),
  deleteSessionRightSideState: (sessionId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionDeleteRightSideState, sessionId),
  deleteSession: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionDelete, req),
  watchSession: (sessionId: string, afterSeq?: string | number) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionWatch, sessionId, afterSeq),
  unwatchSession: (sessionId: string) => ipcRenderer.invoke(IPC_INVOKE.sessionUnwatch, sessionId),
  sendSessionCommand: (req: SendSessionCommandInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionSendCommand, req),
  getSessionCommandResult: (req: GetSessionCommandResultInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetCommandResult, req),
  updateSessionMetadata: (req: UpdateSessionMetadataInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionUpdateMetadata, req),
  listTagDefinitions: () => ipcRenderer.invoke(IPC_INVOKE.sessionListTagDefinitions),
  upsertTagDefinition: (req: UpsertTagDefinitionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionUpsertTagDefinition, req),
  deleteTagDefinition: (tagId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionDeleteTagDefinition, tagId),
  batchDeleteTagDefinitions: (req: BatchDeleteTagDefinitionsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionBatchDeleteTagDefinitions, req),
  mergeTagDefinitions: (req: MergeTagDefinitionsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionMergeTagDefinitions, req),
  batchUpdateSessionTags: (req: BatchUpdateSessionTagsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionBatchUpdateSessionTags, req),
  listSessionForkPoints: (sessionId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionListForkPoints, sessionId),
  forkSession: (req: ForkSessionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionFork, req),
  rollbackSession: (req: RollbackSessionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionRollback, req),
  redoSession: (req: RedoSessionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionRedo, req),
  listTurnCheckpoints: (req: ListTurnCheckpointsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionListTurnCheckpoints, req),
  getTurnCheckpointDiff: (req: GetTurnCheckpointDiffInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetTurnCheckpointDiff, req),
  prepareContinuation: (req: PrepareContinuationInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionPrepareContinuation, req),
  readContinuationPreview: (req: ReadContinuationPreviewInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionReadContinuationPreview, req),
  generateContinuationSummaryStart: (req: GenerateContinuationSummaryInput, requestId?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGenerateContinuationSummaryStart, req, requestId),
  generateContinuationSummaryCancel: (requestId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGenerateContinuationSummaryCancel, requestId),
  commitContinuation: (req: CommitContinuationInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionCommitContinuation, req),
  getContinuation: (req: GetContinuationInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetContinuation, req),
  cancelContinuation: (req: CancelContinuationInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionCancelContinuation, req),

  onSessionFrame: (cb) =>
    subscribeIpcEvent<SessionServerFrame__Output>(IPC_EVENTS.sessionFrame, cb),
  onSessionBootstrapFrame: (cb) =>
    subscribeIpcEvent<CreateSessionStreamEnvelope>(IPC_EVENTS.sessionBootstrapFrame, cb),
  onContinuationSummaryFrame: (cb) =>
    subscribeIpcEvent<ContinuationSummaryStreamEnvelope>(
      IPC_EVENTS.sessionContinuationSummaryFrame,
      cb,
    ),
  onSessionSnapshotRefresh: (cb) =>
    subscribeIpcEvent<SessionSnapshotRefreshEvent>(IPC_EVENTS.sessionSnapshotRefresh, cb),
};
