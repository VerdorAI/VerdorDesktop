/**
 * `[Renderer]` 纯 Web 适配器的核心守护进程服务（Node / Session / Background / Workspace / Config）RPC 封装模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部一元 RPC 辅助层（`@internal`），
 * 供 `WebConnectAdapter` 委托调用各核心 Protobuf 服务，确保适配器主类聚焦于
 * 状态管理与跨平台契约编排。
 */

import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  DeleteSessionResponse__Output,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetSessionSnapshotResponse__Output,
  HarnessInfo__Output,
  MentionCandidate__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionSummary__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  TaskScope,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { invokeConnectUnary, type ConnectEndpointConfig } from './rpc';

// ==============================
// NodeService 与 SessionService 一元 RPC（@internal）
// ==============================

/** 查询远端节点的可用 Harness 列表。 @internal */
export async function listHarnessesViaConnect(
  endpoint: ConnectEndpointConfig,
  forceProbe = false,
): Promise<HarnessInfo__Output[]> {
  const res = await invokeConnectUnary<
    { forceProbe: boolean },
    { harnesses?: HarnessInfo__Output[] }
  >(endpoint, 'zephyr.core.v1.NodeService', 'ListHarnesses', { forceProbe });
  return res.harnesses ?? [];
}

/** 在远端工作区创建新会话。 @internal */
export async function createSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateSessionInput,
): Promise<SessionSummary__Output> {
  const res = await invokeConnectUnary<CreateSessionInput, { session: SessionSummary__Output }>(
    endpoint,
    'zephyr.core.v1.SessionService',
    'CreateSession',
    req,
  );
  return res.session;
}

/** 列出远端节点的会话摘要列表。 @internal */
export async function listSessionsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot = '',
): Promise<SessionSummary__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string },
    { sessions?: SessionSummary__Output[] }
  >(endpoint, 'zephyr.core.v1.SessionService', 'ListSessions', { workspaceRoot });
  return res.sessions ?? [];
}

/** 拉取指定会话的消息历史与近期流事件快照。 @internal */
export async function getSessionSnapshotViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
  recentEventLimit = 200,
): Promise<GetSessionSnapshotResponse__Output> {
  return invokeConnectUnary<
    { sessionId: string; recentEventLimit: number },
    GetSessionSnapshotResponse__Output
  >(endpoint, 'zephyr.core.v1.SessionService', 'GetSessionSnapshot', {
    sessionId,
    recentEventLimit,
  });
}

/** 删除指定会话及可选 Worktree 清理。 @internal */
export async function deleteSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
): Promise<DeleteSessionResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.SessionService', 'DeleteSession', req);
}

/** 向远端会话发送控制或对话指令。 @internal */
export async function sendSessionCommandViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SendSessionCommandInput,
): Promise<SendSessionCommandResponse__Output> {
  return invokeConnectUnary(
    endpoint,
    'zephyr.core.v1.SessionService',
    'SendSessionCommand',
    req,
  );
}

// ==============================
// BackgroundService 一元 RPC（@internal）
// ==============================

/** 在远端工作区创建交互式 PTY 终端任务。 @internal */
export async function createUserTerminalViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { workspaceRoot: string; shell?: string; cols: number; rows: number; title?: string },
): Promise<BackgroundTaskSummary__Output> {
  const res = await invokeConnectUnary<typeof req, { task: BackgroundTaskSummary__Output }>(
    endpoint,
    'zephyr.core.v1.BackgroundService',
    'CreateUserTerminal',
    req,
  );
  return res.task;
}

/** 列出符合条件的受管后台任务与 PTY 终端。 @internal */
export async function listBackgroundTasksViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: { sessionId?: string; workspaceRoot?: string; scope?: TaskScope },
): Promise<BackgroundTaskSummary__Output[]> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { tasks?: BackgroundTaskSummary__Output[] }
  >(endpoint, 'zephyr.core.v1.BackgroundService', 'ListBackgroundTasks', req ?? {});
  return res.tasks ?? [];
}

/** 向远端 PTY 终端写入标准输入数据（自动解码二进制字节为 UTF-8）。 @internal */
export async function writePtyInputViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  data: string | Uint8Array,
): Promise<ControlBackgroundResponse__Output> {
  const encoded = typeof data === 'string' ? data : new TextDecoder().decode(data);
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    writeInput: { data: encoded },
  });
}

/** 调整远端 PTY 终端行列尺寸。 @internal */
export async function resizePtyViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  cols: number,
  rows: number,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    resize: { cols, rows },
  });
}

/** 声明接管远端 PTY 视口所有权并同步视口尺寸。 @internal */
export async function claimViewportViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  cols: number,
  rows: number,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    claimViewport: { cols, rows },
  });
}

/** 终止指定的远端后台任务或 PTY 终端进程。 @internal */
export async function killBackgroundTaskViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  force = false,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    kill: { force },
  });
}

// ==============================
// WorkspaceService 与 ConfigService 一元 RPC（@internal）
// ==============================

/** 检索远端工作区中的 `@` 引用候选文件列表。 @internal */
export async function completeMentionViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
  query: string,
  limit = 20,
): Promise<MentionCandidate__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string; query: string; limit: number },
    { candidates?: MentionCandidate__Output[] }
  >(endpoint, 'zephyr.core.v1.WorkspaceService', 'CompleteMention', {
    workspaceRoot,
    query,
    limit,
  });
  return res.candidates ?? [];
}

/** 查询远端工作区的 Git 状态摘要。 @internal */
export async function getGitStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<GetGitStatusResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.WorkspaceService', 'GetGitStatus', {
    workspaceRoot,
  });
}

/** 列出远端工作区所属仓库的全部 Git Worktree。 @internal */
export async function listWorktreesViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<WorktreeInfo__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string },
    { worktrees?: WorktreeInfo__Output[] }
  >(endpoint, 'zephyr.core.v1.WorkspaceService', 'ListWorktrees', { workspaceRoot });
  return res.worktrees ?? [];
}

/** 列出远端工作区可用的 Agent 技能清单。 @internal */
export async function listSkillsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<SkillInfo__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string },
    { skills?: SkillInfo__Output[] }
  >(endpoint, 'zephyr.core.v1.WorkspaceService', 'ListSkills', { workspaceRoot });
  return res.skills ?? [];
}

/** 列出指定会话上下文内可用的斜杠命令清单。 @internal */
export async function listCommandsViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<SlashCommandInfo__Output[]> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    { commands?: SlashCommandInfo__Output[] }
  >(endpoint, 'zephyr.core.v1.WorkspaceService', 'ListCommands', { sessionId });
  return res.commands ?? [];
}

/** 获取脱敏后的远端守护进程配置摘要。 @internal */
export async function getConfigSummaryViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetConfigSummaryResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.ConfigService', 'GetConfigSummary', {});
}

/** 获取远端节点身份与公钥指纹摘要。 @internal */
export async function getIdentityViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetIdentityResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.ConfigService', 'GetIdentity', {});
}

/** 获取远端节点诊断自检结果。 @internal */
export async function getDiagnosticsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetDiagnosticsResponse__Output> {
  return invokeConnectUnary(endpoint, 'zephyr.core.v1.ConfigService', 'GetDiagnostics', {});
}
