/**
 * `[Main]` 会话生命周期、实时对话命令、归档/回退、跨渠道接续与统一标签（`SessionService`）主进程 IPC 注册模块（`design/0019`、`design/0040`、`design/0042`、`design/0050`、`design/0082`、`design/0085`）。
 *
 * @remarks
 * 同时负责转发 `CreateSessionStream` 与 `GenerateContinuationSummary` 等一次性动作流事件至渲染进程。
 */

import crypto from 'node:crypto';
import { ipcMain } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import {
  type BatchDeleteTagDefinitionsInput,
  type BatchUpdateSessionTagsInput,
  type CancelContinuationInput,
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
  ArchiveRequest,
  ListSessionsInput,
  ListTurnCheckpointsInput,
  type MergeTagDefinitionsInput,
  PrepareContinuationInput,
  ReadContinuationPreviewInput,
  RedoSessionInput,
  RollbackSessionInput,
  SendSessionCommandInput,
  UpdateSessionMetadataInput,
  UpsertSessionRightSideStateInput,
  UpsertTagDefinitionInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出会话服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `SessionService` 相关的全部主进程 IPC 处理器（支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerSessionIpc(manager: ConnectionManager): string[] {
  const activeBootstrapStreams = new Map<string, () => void>();
  const activeContinuationSummaryStreams = new Map<string, () => void>();

  const handleScoped = <R>(
    channel: string,
    fn: (
      bridge: ReturnType<ConnectionManager['getBridge']>,
      args: unknown[],
      nodeId?: string,
    ) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args, nodeId);
    });
  };

  handleScoped(IPC_INVOKE.sessionCreate, (bridge, [req]) =>
    bridge.createSession(req as CreateSessionInput),
  );
  ipcMain.handle(IPC_INVOKE.sessionCreateStreamStart, (evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const req = args[0] as CreateSessionInput;
    const clientRequestId = args[1] as string | undefined;
    const requestId = clientRequestId?.trim() || crypto.randomUUID();
    const prevCancel = activeBootstrapStreams.get(requestId);
    if (prevCancel) {
      activeBootstrapStreams.delete(requestId);
      prevCancel();
    }

    const sender = evt.sender;
    let handle: { cancel: () => void } | null = null;
    const cleanup = () => {
      activeBootstrapStreams.delete(requestId);
      sender.off('destroyed', onSenderDestroyed);
    };
    const onSenderDestroyed = () => {
      cleanup();
      handle?.cancel();
    };

    const bridge = resolveScopedBridge(manager, nodeId);
    handle = bridge.createSessionStream(
      req,
      (partial) => {
        const envelope: CreateSessionStreamEnvelope = {
          requestId,
          ...partial,
        };
        if (partial.done) {
          cleanup();
        }
        if (!sender.isDestroyed()) {
          sender.send(IPC_EVENTS.sessionBootstrapFrame, envelope);
        }
      },
      nodeId,
    );

    sender.once('destroyed', onSenderDestroyed);
    activeBootstrapStreams.set(requestId, () => {
      cleanup();
      handle?.cancel();
    });
    return { requestId };
  });
  ipcMain.handle(IPC_INVOKE.sessionCreateStreamCancel, (_evt, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const id = (args[0] as string | undefined)?.trim();
    if (!id) return;
    const cancel = activeBootstrapStreams.get(id);
    if (cancel) {
      activeBootstrapStreams.delete(id);
      cancel();
    }
  });
  handleScoped(IPC_INVOKE.sessionListPage, (bridge, [req]) =>
    bridge.listSessionsPage(req as ListSessionsInput),
  );
  handleScoped(IPC_INVOKE.sessionPreviewArchive, (bridge, [req]) =>
    bridge.previewArchiveSession(req as ArchiveRequest['preview']),
  );
  handleScoped(IPC_INVOKE.sessionArchive, (bridge, [req]) =>
    bridge.archiveSession(req as ArchiveRequest['archive']),
  );
  handleScoped(IPC_INVOKE.sessionUnarchive, (bridge, [req]) =>
    bridge.unarchiveSession(req as ArchiveRequest['unarchive']),
  );
  handleScoped(IPC_INVOKE.sessionArchiveSnapshot, (bridge, [req]) =>
    bridge.getSessionArchiveSnapshot(req as ArchiveRequest['snapshot']),
  );
  handleScoped(IPC_INVOKE.sessionReclaimWorktree, (bridge, [req]) =>
    bridge.reclaimArchivedWorktree(req as ArchiveRequest['reclaim']),
  );
  handleScoped(IPC_INVOKE.sessionList, (bridge, [workspaceRootOrInput, projectId], nodeId) =>
    bridge.listSessions(
      (workspaceRootOrInput as string | ListSessionsInput | undefined) ?? '',
      nodeId,
      (projectId as string | undefined) ?? '',
    ),
  );
  handleScoped(IPC_INVOKE.sessionClearRecap, (bridge, [sessionId]) =>
    bridge.clearSessionRecap(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionRefreshRecap, (bridge, [sessionId]) =>
    bridge.refreshSessionRecap(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionRegenerateTitle, (bridge, [sessionId]) =>
    bridge.regenerateSessionTitle(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionSuggestTags, (bridge, [sessionId]) =>
    bridge.suggestSessionTags(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionGetComposerDraft, (bridge, [draftKey]) =>
    bridge.getComposerDraft(draftKey as string),
  );
  handleScoped(IPC_INVOKE.sessionUpsertComposerDraft, (bridge, [draft]) =>
    bridge.upsertComposerDraft(draft as ComposerDraftInput),
  );
  handleScoped(IPC_INVOKE.sessionDeleteComposerDraft, (bridge, [draftKey]) =>
    bridge.deleteComposerDraft(draftKey as string),
  );
  handleScoped(IPC_INVOKE.sessionGetRightSideState, (bridge, [sessionId]) =>
    bridge.getSessionRightSideState(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionUpsertRightSideState, (bridge, [input]) =>
    bridge.upsertSessionRightSideState(input as UpsertSessionRightSideStateInput),
  );
  handleScoped(IPC_INVOKE.sessionDeleteRightSideState, (bridge, [sessionId]) =>
    bridge.deleteSessionRightSideState(sessionId as string),
  );
  handleScoped(
    IPC_INVOKE.sessionGetSnapshot,
    (bridge, [sessionId, recentEventLimit, recentMessageLimit], nodeId) =>
      bridge.getSessionSnapshot(
        sessionId as string,
        (recentEventLimit as number | undefined) ?? 200,
        nodeId,
        (recentMessageLimit as number | undefined) ?? 0,
      ),
  );
  handleScoped(
    IPC_INVOKE.sessionListMessages,
    (bridge, [sessionId, beforeSeq, limit], nodeId) =>
      bridge.listSessionMessages(
        sessionId as string,
        (beforeSeq as string | number | undefined) ?? 0,
        (limit as number | undefined) ?? 20,
        nodeId,
      ),
  );
  handleScoped(IPC_INVOKE.sessionDelete, (bridge, [req]) =>
    bridge.deleteSession(
      req as { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
    ),
  );
  handleScoped(IPC_INVOKE.sessionWatch, (bridge, [sessionId, afterSeq], nodeId) => {
    bridge.watchSession(
      sessionId as string,
      (afterSeq as string | number | undefined) ?? 0,
      nodeId,
    );
    return { watching: true };
  });
  handleScoped(IPC_INVOKE.sessionUnwatch, (bridge, [sessionId], nodeId) => {
    bridge.unwatchSession(sessionId as string, nodeId);
  });
  handleScoped(IPC_INVOKE.sessionSendCommand, (bridge, [req]) =>
    bridge.sendSessionCommand(req as SendSessionCommandInput),
  );
  handleScoped(IPC_INVOKE.sessionGetCommandResult, (bridge, [req]) =>
    bridge.getSessionCommandResult(req as GetSessionCommandResultInput),
  );
  handleScoped(IPC_INVOKE.sessionUpdateMetadata, (bridge, [req]) =>
    bridge.updateSessionMetadata(req as UpdateSessionMetadataInput),
  );
  handleScoped(IPC_INVOKE.sessionListTagDefinitions, (bridge) => bridge.listTagDefinitions());
  handleScoped(IPC_INVOKE.sessionUpsertTagDefinition, (bridge, [req]) =>
    bridge.upsertTagDefinition(req as UpsertTagDefinitionInput),
  );
  handleScoped(IPC_INVOKE.sessionDeleteTagDefinition, (bridge, [tagId]) =>
    bridge.deleteTagDefinition(tagId as string),
  );
  handleScoped(IPC_INVOKE.sessionBatchDeleteTagDefinitions, (bridge, [req]) =>
    bridge.batchDeleteTagDefinitions(req as BatchDeleteTagDefinitionsInput),
  );
  handleScoped(IPC_INVOKE.sessionMergeTagDefinitions, (bridge, [req]) =>
    bridge.mergeTagDefinitions(req as MergeTagDefinitionsInput),
  );
  handleScoped(IPC_INVOKE.sessionBatchUpdateSessionTags, (bridge, [req]) =>
    bridge.batchUpdateSessionTags(req as BatchUpdateSessionTagsInput),
  );
  handleScoped(IPC_INVOKE.sessionListForkPoints, (bridge, [sessionId]) =>
    bridge.listSessionForkPoints(sessionId as string),
  );
  handleScoped(IPC_INVOKE.sessionFork, (bridge, [req]) =>
    bridge.forkSession(req as ForkSessionInput),
  );
  handleScoped(IPC_INVOKE.sessionRollback, (bridge, [req]) =>
    bridge.rollbackSession(req as RollbackSessionInput),
  );
  handleScoped(IPC_INVOKE.sessionRedo, (bridge, [req]) =>
    bridge.redoSession(req as RedoSessionInput),
  );
  handleScoped(IPC_INVOKE.sessionListTurnCheckpoints, (bridge, [req]) =>
    bridge.listTurnCheckpoints(req as ListTurnCheckpointsInput),
  );
  handleScoped(IPC_INVOKE.sessionGetTurnCheckpointDetail, (bridge, [req]) =>
    bridge.getTurnCheckpointDetail(req as GetTurnCheckpointDetailInput),
  );
  handleScoped(IPC_INVOKE.sessionGetTurnCheckpointDiff, (bridge, [req]) =>
    bridge.getTurnCheckpointDiff(req as GetTurnCheckpointDiffInput),
  );
  handleScoped(IPC_INVOKE.sessionPrepareContinuation, (bridge, [req]) =>
    bridge.prepareContinuation(req as PrepareContinuationInput),
  );
  handleScoped(IPC_INVOKE.sessionReadContinuationPreview, (bridge, [req]) =>
    bridge.readContinuationPreview(req as ReadContinuationPreviewInput),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionGenerateContinuationSummaryStart,
    (evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      const req = args[0] as GenerateContinuationSummaryInput;
      const clientRequestId = args[1] as string | undefined;
      const requestId = clientRequestId?.trim() || crypto.randomUUID();
      const prevCancel = activeContinuationSummaryStreams.get(requestId);
      if (prevCancel) {
        activeContinuationSummaryStreams.delete(requestId);
        prevCancel();
      }

      const sender = evt.sender;
      let handle: { cancel: () => void } | null = null;
      const cleanup = () => {
        activeContinuationSummaryStreams.delete(requestId);
        sender.off('destroyed', onSenderDestroyed);
      };
      const onSenderDestroyed = () => {
        cleanup();
        handle?.cancel();
      };

      const bridge = resolveScopedBridge(manager, nodeId);
      handle = bridge.generateContinuationSummaryStream(
        req,
        (partial) => {
          const envelope: ContinuationSummaryStreamEnvelope = {
            requestId,
            ...partial,
          };
          if (partial.done) {
            cleanup();
          }
          if (!sender.isDestroyed()) {
            sender.send(IPC_EVENTS.sessionContinuationSummaryFrame, envelope);
          }
        },
        nodeId,
      );

      sender.once('destroyed', onSenderDestroyed);
      activeContinuationSummaryStreams.set(requestId, () => {
        cleanup();
        handle?.cancel();
      });
      return { requestId };
    },
  );
  ipcMain.handle(
    IPC_INVOKE.sessionGenerateContinuationSummaryCancel,
    (_evt, ...rawArgs: unknown[]) => {
      const { args } = extractScopedIpcArgs(rawArgs);
      const id = (args[0] as string | undefined)?.trim();
      if (!id) return;
      const cancel = activeContinuationSummaryStreams.get(id);
      if (cancel) {
        activeContinuationSummaryStreams.delete(id);
        cancel();
      }
    },
  );
  handleScoped(IPC_INVOKE.sessionCommitContinuation, (bridge, [req]) =>
    bridge.commitContinuation(req as CommitContinuationInput),
  );
  handleScoped(IPC_INVOKE.sessionGetContinuation, (bridge, [req]) =>
    bridge.getContinuation(req as GetContinuationInput),
  );
  handleScoped(IPC_INVOKE.sessionCancelContinuation, (bridge, [req]) =>
    bridge.cancelContinuation(req as CancelContinuationInput),
  );

  return [
    IPC_INVOKE.sessionCreate,
    IPC_INVOKE.sessionCreateStreamStart,
    IPC_INVOKE.sessionCreateStreamCancel,
    IPC_INVOKE.sessionList,
    IPC_INVOKE.sessionListPage,
    IPC_INVOKE.sessionPreviewArchive,
    IPC_INVOKE.sessionArchive,
    IPC_INVOKE.sessionUnarchive,
    IPC_INVOKE.sessionArchiveSnapshot,
    IPC_INVOKE.sessionReclaimWorktree,
    IPC_INVOKE.sessionGetSnapshot,
    IPC_INVOKE.sessionClearRecap,
    IPC_INVOKE.sessionRefreshRecap,
    IPC_INVOKE.sessionRegenerateTitle,
    IPC_INVOKE.sessionSuggestTags,
    IPC_INVOKE.sessionGetComposerDraft,
    IPC_INVOKE.sessionUpsertComposerDraft,
    IPC_INVOKE.sessionDeleteComposerDraft,
    IPC_INVOKE.sessionGetRightSideState,
    IPC_INVOKE.sessionUpsertRightSideState,
    IPC_INVOKE.sessionDeleteRightSideState,
    IPC_INVOKE.sessionListMessages,
    IPC_INVOKE.sessionDelete,
    IPC_INVOKE.sessionWatch,
    IPC_INVOKE.sessionUnwatch,
    IPC_INVOKE.sessionSendCommand,
    IPC_INVOKE.sessionGetCommandResult,
    IPC_INVOKE.sessionUpdateMetadata,
    IPC_INVOKE.sessionListTagDefinitions,
    IPC_INVOKE.sessionUpsertTagDefinition,
    IPC_INVOKE.sessionDeleteTagDefinition,
    IPC_INVOKE.sessionBatchDeleteTagDefinitions,
    IPC_INVOKE.sessionMergeTagDefinitions,
    IPC_INVOKE.sessionBatchUpdateSessionTags,
    IPC_INVOKE.sessionListForkPoints,
    IPC_INVOKE.sessionFork,
    IPC_INVOKE.sessionRollback,
    IPC_INVOKE.sessionRedo,
    IPC_INVOKE.sessionListTurnCheckpoints,
    IPC_INVOKE.sessionGetTurnCheckpointDetail,
    IPC_INVOKE.sessionGetTurnCheckpointDiff,
    IPC_INVOKE.sessionPrepareContinuation,
    IPC_INVOKE.sessionReadContinuationPreview,
    IPC_INVOKE.sessionGenerateContinuationSummaryStart,
    IPC_INVOKE.sessionGenerateContinuationSummaryCancel,
    IPC_INVOKE.sessionCommitContinuation,
    IPC_INVOKE.sessionGetContinuation,
    IPC_INVOKE.sessionCancelContinuation,
  ];
}
