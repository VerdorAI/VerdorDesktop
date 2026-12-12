import crypto from 'node:crypto';
import { ipcMain } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  ForkSessionInput,
  GetTurnCheckpointDiffInput,
  ArchiveRequest,
  ListSessionsInput,
  ListTurnCheckpointsInput,
  RedoSessionInput,
  RollbackSessionInput,
  SendSessionCommandInput,
  UpdateSessionMetadataInput,
  UpsertTagDefinitionInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出会话服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `SessionService` 相关的全部主进程 IPC 处理器。
 *
 * @remarks
 * 包含会话创建、列表查询（`workspaceRoot` 缺省回退为 `''`）、历史快照拉取（`recentEventLimit`
 * 缺省回退为 `200`）、会话删除、流式监听启停（`afterSeq` 缺省回退为 `0`，订阅成功后返回
 * `{ watching: true }`）及会话指令下发（提交回合、插话、打断、审批裁决、斜杠命令）。
 * 未连接 Daemon 时相关 RPC 会 reject 携带节点不可达信息的 `Error`。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerSessionIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();
  const activeBootstrapStreams = new Map<string, () => void>();

  ipcMain.handle(IPC_INVOKE.sessionCreate, (_evt, req: CreateSessionInput) =>
    bridge.createSession(req),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionCreateStreamStart,
    (evt, req: CreateSessionInput, clientRequestId?: string) => {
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

      handle = bridge.createSessionStream(req, (partial) => {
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
      });

      sender.once('destroyed', onSenderDestroyed);
      activeBootstrapStreams.set(requestId, () => {
        cleanup();
        handle?.cancel();
      });
      return { requestId };
    },
  );
  ipcMain.handle(
    IPC_INVOKE.sessionCreateStreamCancel,
    (_evt, requestId: string) => {
      const id = requestId?.trim();
      if (!id) return;
      const cancel = activeBootstrapStreams.get(id);
      if (cancel) {
        activeBootstrapStreams.delete(id);
        cancel();
      }
    },
  );
  ipcMain.handle(IPC_INVOKE.sessionListPage, (_evt, req: ListSessionsInput) => bridge.listSessionsPage(req));
  ipcMain.handle(IPC_INVOKE.sessionArchive, (_evt, req: ArchiveRequest['archive']) => bridge.archiveSession(req));
  ipcMain.handle(IPC_INVOKE.sessionUnarchive, (_evt, req: ArchiveRequest['unarchive']) => bridge.unarchiveSession(req));
  ipcMain.handle(IPC_INVOKE.sessionArchiveSnapshot, (_evt, req: ArchiveRequest['snapshot']) => bridge.getSessionArchiveSnapshot(req));
  ipcMain.handle(IPC_INVOKE.sessionReclaimWorktree, (_evt, req: ArchiveRequest['reclaim']) => bridge.reclaimArchivedWorktree(req));
  ipcMain.handle(
    IPC_INVOKE.sessionList,
    (_evt, workspaceRootOrInput?: string | ListSessionsInput, projectId?: string) =>
      bridge.listSessions(workspaceRootOrInput ?? '', undefined, projectId ?? ''),
  );
  ipcMain.handle(IPC_INVOKE.sessionClearRecap, (_evt, sessionId: string) =>
    bridge.clearSessionRecap(sessionId),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionGetSnapshot,
    (_evt, sessionId: string, recentEventLimit?: number, recentMessageLimit?: number) =>
      bridge.getSessionSnapshot(sessionId, recentEventLimit ?? 200, undefined, recentMessageLimit ?? 0),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionListMessages,
    (_evt, sessionId: string, beforeSeq?: string | number, limit?: number) =>
      bridge.listSessionMessages(sessionId, beforeSeq ?? 0, limit ?? 20),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionDelete,
    (
      _evt,
      req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
    ) => bridge.deleteSession(req),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionWatch,
    (_evt, sessionId: string, afterSeq?: string | number) => {
      bridge.watchSession(sessionId, afterSeq ?? 0);
      return { watching: true };
    },
  );
  ipcMain.handle(IPC_INVOKE.sessionUnwatch, (_evt, sessionId: string) => {
    bridge.unwatchSession(sessionId);
  });
  ipcMain.handle(IPC_INVOKE.sessionSendCommand, (_evt, req: SendSessionCommandInput) =>
    bridge.sendSessionCommand(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionUpdateMetadata, (_evt, req: UpdateSessionMetadataInput) =>
    bridge.updateSessionMetadata(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionListTagDefinitions, () => bridge.listTagDefinitions());
  ipcMain.handle(IPC_INVOKE.sessionUpsertTagDefinition, (_evt, req: UpsertTagDefinitionInput) =>
    bridge.upsertTagDefinition(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionDeleteTagDefinition, (_evt, tagId: string) =>
    bridge.deleteTagDefinition(tagId),
  );
  ipcMain.handle(IPC_INVOKE.sessionListForkPoints, (_evt, sessionId: string) =>
    bridge.listSessionForkPoints(sessionId),
  );
  ipcMain.handle(IPC_INVOKE.sessionFork, (_evt, req: ForkSessionInput) =>
    bridge.forkSession(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionRollback, (_evt, req: RollbackSessionInput) =>
    bridge.rollbackSession(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionRedo, (_evt, req: RedoSessionInput) =>
    bridge.redoSession(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionListTurnCheckpoints, (_evt, req: ListTurnCheckpointsInput) =>
    bridge.listTurnCheckpoints(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionGetTurnCheckpointDiff, (_evt, req: GetTurnCheckpointDiffInput) =>
    bridge.getTurnCheckpointDiff(req),
  );

  return [
    IPC_INVOKE.sessionCreate,
    IPC_INVOKE.sessionCreateStreamStart,
    IPC_INVOKE.sessionCreateStreamCancel,
    IPC_INVOKE.sessionList,
    IPC_INVOKE.sessionListPage,
    IPC_INVOKE.sessionArchive,
    IPC_INVOKE.sessionUnarchive,
    IPC_INVOKE.sessionArchiveSnapshot,
    IPC_INVOKE.sessionReclaimWorktree,
    IPC_INVOKE.sessionGetSnapshot,
    IPC_INVOKE.sessionClearRecap,
    IPC_INVOKE.sessionDelete,
    IPC_INVOKE.sessionWatch,
    IPC_INVOKE.sessionUnwatch,
    IPC_INVOKE.sessionSendCommand,
    IPC_INVOKE.sessionUpdateMetadata,
    IPC_INVOKE.sessionListTagDefinitions,
    IPC_INVOKE.sessionUpsertTagDefinition,
    IPC_INVOKE.sessionDeleteTagDefinition,
    IPC_INVOKE.sessionListForkPoints,
    IPC_INVOKE.sessionFork,
    IPC_INVOKE.sessionRollback,
    IPC_INVOKE.sessionRedo,
    IPC_INVOKE.sessionListTurnCheckpoints,
    IPC_INVOKE.sessionGetTurnCheckpointDiff,
  ];
}
