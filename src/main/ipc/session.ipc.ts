import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  CreateSessionInput,
  ListSessionsInput,
  SendSessionCommandInput,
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

  ipcMain.handle(IPC_INVOKE.sessionCreate, (_evt, req: CreateSessionInput) =>
    bridge.createSession(req),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionList,
    (_evt, workspaceRootOrInput?: string | ListSessionsInput, projectId?: string) =>
      bridge.listSessions(workspaceRootOrInput ?? '', undefined, projectId ?? ''),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionGetSnapshot,
    (_evt, sessionId: string, recentEventLimit?: number) =>
      bridge.getSessionSnapshot(sessionId, recentEventLimit ?? 200),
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

  return [
    IPC_INVOKE.sessionCreate,
    IPC_INVOKE.sessionList,
    IPC_INVOKE.sessionGetSnapshot,
    IPC_INVOKE.sessionDelete,
    IPC_INVOKE.sessionWatch,
    IPC_INVOKE.sessionUnwatch,
    IPC_INVOKE.sessionSendCommand,
  ];
}
