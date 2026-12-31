/**
 * `[Shared]` 后台任务、只读终端与调度历史领域共享类型。
 *
 * @remarks
 * 本模块仅包含 TypeScript 类型声明、Proto 输出类型重导出与纯数据归一化辅助，
 * 运行于 `[Shared]` 层，不引入 Node、Electron 或 DOM 运行时依赖。
 * 对应设计见 `design/0012` 与 `design/0081`。
 */

import type { BackgroundHeartbeatEvent__Output } from '../gen/verdor/core/v1/BackgroundHeartbeatEvent';
import type { BackgroundTaskSummary__Output } from '../gen/verdor/core/v1/BackgroundTaskSummary';
import type { ControlBackgroundResponse__Output } from '../gen/verdor/core/v1/ControlBackgroundResponse';
import type { DeleteBackgroundTaskHistoryResponse__Output } from '../gen/verdor/core/v1/DeleteBackgroundTaskHistoryResponse';
import type { GetBackgroundTaskHistoryResponse__Output } from '../gen/verdor/core/v1/GetBackgroundTaskHistoryResponse';
import type {
  GetQuickShellTranscriptRequest,
  GetQuickShellTranscriptRequest__Output,
} from '../gen/verdor/core/v1/GetQuickShellTranscriptRequest';
import type {
  GetQuickShellTranscriptResponse,
  GetQuickShellTranscriptResponse__Output,
} from '../gen/verdor/core/v1/GetQuickShellTranscriptResponse';
import type { PtyResizedEvent__Output } from '../gen/verdor/core/v1/PtyResizedEvent';
import type {
  QuickShellSource,
  QuickShellSource__Output,
} from '../gen/verdor/core/v1/QuickShellSource';
import type {
  RunQuickShellRequest,
  RunQuickShellRequest__Output,
} from '../gen/verdor/core/v1/RunQuickShellRequest';
import type {
  RunQuickShellResponse,
  RunQuickShellResponse__Output,
} from '../gen/verdor/core/v1/RunQuickShellResponse';
import type { TaskCapabilities__Output } from '../gen/verdor/core/v1/TaskCapabilities';
import type { TaskCategory, TaskCategory__Output } from '../gen/verdor/core/v1/TaskCategory';
import type { TaskLogFormat, TaskLogFormat__Output } from '../gen/verdor/core/v1/TaskLogFormat';
import type { TaskScheduleMeta__Output } from '../gen/verdor/core/v1/TaskScheduleMeta';
import type { TaskScope, TaskScope__Output } from '../gen/verdor/core/v1/TaskScope';
import type { TaskStateChangedEvent__Output } from '../gen/verdor/core/v1/TaskStateChangedEvent';
import type { TaskStatus, TaskStatus__Output } from '../gen/verdor/core/v1/TaskStatus';
import type { TaskTimelineEvent__Output } from '../gen/verdor/core/v1/TaskTimelineEvent';
import type { ViewportOwnerChangedEvent__Output } from '../gen/verdor/core/v1/ViewportOwnerChangedEvent';

// ==============================
// Proto 线缆类型重导出
// ==============================

export type {
  BackgroundHeartbeatEvent__Output,
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  DeleteBackgroundTaskHistoryResponse__Output,
  GetBackgroundTaskHistoryResponse__Output,
  GetQuickShellTranscriptRequest,
  GetQuickShellTranscriptRequest__Output,
  GetQuickShellTranscriptResponse,
  GetQuickShellTranscriptResponse__Output,
  PtyResizedEvent__Output,
  QuickShellSource,
  QuickShellSource__Output,
  RunQuickShellRequest,
  RunQuickShellRequest__Output,
  RunQuickShellResponse,
  RunQuickShellResponse__Output,
  TaskCapabilities__Output,
  TaskCategory,
  TaskCategory__Output,
  TaskLogFormat,
  TaskLogFormat__Output,
  TaskScheduleMeta__Output,
  TaskScope,
  TaskScope__Output,
  TaskStateChangedEvent__Output,
  TaskStatus,
  TaskStatus__Output,
  TaskTimelineEvent__Output,
  ViewportOwnerChangedEvent__Output,
};

// ==============================
// 跨进程序列化帧与历史响应模型
// ==============================

/**
 * 经主进程安全序列化后通过 IPC 推送至渲染进程的后台任务与 PTY 事件帧。
 *
 * @remarks
 * 由主进程 `serializeBackgroundFrame` 从 gRPC `BackgroundServerFrame__Output` 转换而来，
 * 确保 `ptyOutput.data` 为独立切片副本且各可空事件负荷显式归一为 `null`，以通过
 * Electron 结构化克隆（Structured Clone）边界。通过 `event` 字段进行穷尽分支分发。
 */
export interface SerializedBackgroundFrame {
  /** 可选归属节点 ID（多设备并行池下由流控制器统一注入）。 */
  nodeId?: string;
  /** 关联后台任务或交互式 PTY 终端的唯一标识。 */
  taskId: string;
  /** 本帧在任务输出流中的单调递增字节偏移量（`uint64` 十进制字符串）。 */
  offset: string;
  /** 事件产生时的 Unix 毫秒时间戳（`int64` 十进制字符串）。 */
  timestampUnixMs: string;
  /** 标识当前帧携带的事件负荷分支名称。 */
  event?:
    | 'ptyOutput'
    | 'ptyResized'
    | 'taskStateChanged'
    | 'viewportOwnerChanged'
    | 'heartbeat'
    | 'taskTimelineEvent';
  /** PTY 终端原始输出字节分片；非 `ptyOutput` 帧时为 `null`。 */
  ptyOutput?: {
    /** 经拷贝隔离后的终端标准输出/错误字节缓冲区。 */
    data: Uint8Array;
  } | null;
  /** PTY 终端尺寸变更事件载荷；非 `ptyResized` 帧时为 `null`。 */
  ptyResized?: PtyResizedEvent__Output | null;
  /** 后台任务生命周期状态迁移事件载荷；非 `taskStateChanged` 帧时为 `null`。 */
  taskStateChanged?: TaskStateChangedEvent__Output | null;
  /** PTY 终端视口控制权变更事件载荷；非 `viewportOwnerChanged` 帧时为 `null`。 */
  viewportOwnerChanged?: ViewportOwnerChangedEvent__Output | null;
  /** 流保活心跳事件载荷；非 `heartbeat` 帧时为 `null`。 */
  heartbeat?: BackgroundHeartbeatEvent__Output | null;
  /** 结构化任务生命周期或定时触发事件载荷；非 `taskTimelineEvent` 帧时为 `null`。 */
  taskTimelineEvent?: TaskTimelineEvent__Output | null;
}

/**
 * 跨进程与 Web 适配层共享的历史日志与时间线查询请求。
 */
export interface BackgroundTaskHistoryQuery {
  taskId: string;
  tailBytes?: number | string;
  beforeOffset?: number | string;
  afterOffset?: number | string;
  eventLimit?: number;
}

/**
 * 守护进程在 `HandshakeResponse.capabilities` 中宣告支持快捷终端执行契约的能力标识（`design/0104`）。
 */
export const CAPABILITY_QUICK_SHELL_V1 = 'quick_shell.v1';

/**
 * 判断目标节点握手返回的能力集合是否支持快捷终端执行（`quick_shell.v1`）。
 */
export function supportsQuickShellCapability(
  capabilities: readonly string[] | null | undefined,
): boolean {
  return Array.isArray(capabilities) && capabilities.includes(CAPABILITY_QUICK_SHELL_V1);
}

/**
 * 发起单命令 PTY 快捷终端执行的跨进程请求载荷（`BackgroundService.RunQuickShell`）。
 */
export interface RunQuickShellInput {
  sessionId?: string;
  workspaceRoot?: string;
  workingDir?: string;
  command: string;
  shellHint?: string;
  source?: QuickShellSource;
  sourceMessageId?: string;
  sourceBlockIndex?: number;
  cols?: number;
  rows?: number;
}

/**
 * 分页或按关键字检索快捷终端洁净输出的请求载荷（`BackgroundService.GetQuickShellTranscript`）。
 */
export interface GetQuickShellTranscriptInput {
  taskId: string;
  startLine?: number;
  lineCount?: number;
  grep?: string;
  maxBytes?: number;
}

/**
 * 经拷贝隔离后的后台任务历史日志与结构化事件响应。
 */
export interface SerializedBackgroundTaskHistory {
  task: BackgroundTaskSummary__Output | null;
  logChunk: Uint8Array;
  startOffset: string;
  endOffset: string;
  earliestAvailableOffset: string;
  hasMoreBefore: boolean;
  events: TaskTimelineEvent__Output[];
}

const TASK_SCOPE_BY_NUM: Record<number, TaskScope__Output> = {
  0: 'TASK_SCOPE_UNSPECIFIED',
  1: 'TASK_SCOPE_SESSION',
  2: 'TASK_SCOPE_WORKSPACE',
};

const TASK_STATUS_BY_NUM: Record<number, TaskStatus__Output> = {
  0: 'TASK_STATUS_UNSPECIFIED',
  1: 'TASK_STATUS_RUNNING',
  2: 'TASK_STATUS_EXITED',
  3: 'TASK_STATUS_KILLED',
  4: 'TASK_STATUS_FAILED',
  5: 'TASK_STATUS_SCHEDULED',
  6: 'TASK_STATUS_CANCELLED',
  7: 'TASK_STATUS_UNKNOWN',
};

const TASK_CATEGORY_BY_NUM: Record<number, TaskCategory__Output> = {
  0: 'TASK_CATEGORY_UNSPECIFIED',
  1: 'TASK_CATEGORY_USER_PTY',
  2: 'TASK_CATEGORY_AGENT_PTY',
  3: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL',
  4: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
  5: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
  6: 'TASK_CATEGORY_USER_QUICK_SHELL',
};

const QUICK_SHELL_SOURCE_BY_NUM: Record<number, QuickShellSource__Output> = {
  0: 'QUICK_SHELL_SOURCE_UNSPECIFIED',
  1: 'QUICK_SHELL_SOURCE_CODE_BLOCK',
  2: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
  3: 'QUICK_SHELL_SOURCE_CLI',
  4: 'QUICK_SHELL_SOURCE_MOBILE',
};

const TASK_LOG_FORMAT_BY_NUM: Record<number, TaskLogFormat__Output> = {
  0: 'TASK_LOG_FORMAT_UNSPECIFIED',
  1: 'TASK_LOG_FORMAT_ANSI_STREAM',
  2: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
};

/**
 * 将 Proto 线缆字符串或数值枚举归一化为规范 {@link TaskScope__Output}。
 */
export function normalizeTaskScope(raw: unknown): TaskScope__Output {
  if (typeof raw === 'string' && raw.startsWith('TASK_SCOPE_')) {
    return raw as TaskScope__Output;
  }
  if (typeof raw === 'number' && TASK_SCOPE_BY_NUM[raw]) {
    return TASK_SCOPE_BY_NUM[raw];
  }
  return 'TASK_SCOPE_UNSPECIFIED';
}

/**
 * 将 Proto 线缆字符串或数值枚举归一化为规范 {@link TaskStatus__Output}。
 */
export function normalizeTaskStatus(raw: unknown): TaskStatus__Output {
  if (typeof raw === 'string' && raw.startsWith('TASK_STATUS_')) {
    return raw as TaskStatus__Output;
  }
  if (typeof raw === 'number' && TASK_STATUS_BY_NUM[raw]) {
    return TASK_STATUS_BY_NUM[raw];
  }
  return 'TASK_STATUS_UNSPECIFIED';
}

/**
 * 将 Proto 线缆字符串或数值枚举归一化为规范 {@link TaskCategory__Output}。
 */
export function normalizeTaskCategory(raw: unknown): TaskCategory__Output {
  if (typeof raw === 'string' && raw.startsWith('TASK_CATEGORY_')) {
    return raw as TaskCategory__Output;
  }
  if (typeof raw === 'number' && TASK_CATEGORY_BY_NUM[raw]) {
    return TASK_CATEGORY_BY_NUM[raw];
  }
  return 'TASK_CATEGORY_UNSPECIFIED';
}

/**
 * 将 Proto 线缆字符串或数值枚举归一化为规范 {@link QuickShellSource__Output}。
 */
export function normalizeQuickShellSource(raw: unknown): QuickShellSource__Output {
  if (typeof raw === 'string' && raw.startsWith('QUICK_SHELL_SOURCE_')) {
    return raw as QuickShellSource__Output;
  }
  if (typeof raw === 'number' && QUICK_SHELL_SOURCE_BY_NUM[raw]) {
    return QUICK_SHELL_SOURCE_BY_NUM[raw];
  }
  return 'QUICK_SHELL_SOURCE_UNSPECIFIED';
}

/**
 * 将 Proto 线缆字符串或数值枚举归一化为规范 {@link TaskLogFormat__Output}。
 */
export function normalizeTaskLogFormat(raw: unknown): TaskLogFormat__Output {
  if (typeof raw === 'string' && raw.startsWith('TASK_LOG_FORMAT_')) {
    return raw as TaskLogFormat__Output;
  }
  if (typeof raw === 'number' && TASK_LOG_FORMAT_BY_NUM[raw]) {
    return TASK_LOG_FORMAT_BY_NUM[raw];
  }
  return 'TASK_LOG_FORMAT_UNSPECIFIED';
}

/**
 * 归一化后台任务结构化时间线事件，确保字段类型一致且兼容 snake_case 线缆形态。
 */
export function normalizeTaskTimelineEvent(input: unknown): TaskTimelineEvent__Output {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    eventId: String(raw.eventId ?? raw.event_id ?? ''),
    kind: String(raw.kind ?? ''),
    summary: String(raw.summary ?? ''),
    detail: String(raw.detail ?? ''),
    linkedSessionId: String(raw.linkedSessionId ?? raw.linked_session_id ?? ''),
    timestampUnixMs: String(raw.timestampUnixMs ?? raw.timestamp_unix_ms ?? '0'),
  };
}

// ==============================
// 任务状态与能力推断辅助
// ==============================

/**
 * 判断后台任务状态是否仍处于活跃态（仅 `RUNNING` 与 `SCHEDULED`）。
 */
export function isTaskStatusActive(
  status: TaskStatus__Output | string | undefined | null,
): boolean {
  return status === 'TASK_STATUS_RUNNING' || status === 'TASK_STATUS_SCHEDULED';
}

/**
 * 判断后台任务状态是否已进入不可逆终态或未知结束态。
 */
export function isTaskStatusTerminal(
  status: TaskStatus__Output | string | undefined | null,
): boolean {
  return (
    status === 'TASK_STATUS_EXITED' ||
    status === 'TASK_STATUS_KILLED' ||
    status === 'TASK_STATUS_FAILED' ||
    status === 'TASK_STATUS_CANCELLED' ||
    status === 'TASK_STATUS_UNKNOWN'
  );
}

/**
 * 推断后台任务的规范分类；对旧版未填写 `category` 的摘要按 `kind` / `scope` 回退。
 */
export function inferTaskCategory(
  task: BackgroundTaskSummary__Output,
): TaskCategory__Output {
  if (task.category && task.category !== 'TASK_CATEGORY_UNSPECIFIED') {
    return task.category;
  }
  if (task.kind === 'user_quick_shell') {
    return 'TASK_CATEGORY_USER_QUICK_SHELL';
  }
  if (task.kind === 'user_pty') {
    return 'TASK_CATEGORY_USER_PTY';
  }
  if (task.kind === 'agent_pty') {
    return 'TASK_CATEGORY_AGENT_PTY';
  }
  if (task.kind === 'acp_terminal') {
    return 'TASK_CATEGORY_ACP_HOSTED_TERMINAL';
  }
  if (task.scope === 'TASK_SCOPE_WORKSPACE') {
    return 'TASK_CATEGORY_USER_PTY';
  }
  if (task.scope === 'TASK_SCOPE_SESSION' || Boolean(task.sessionId)) {
    return 'TASK_CATEGORY_AGENT_PTY';
  }
  return 'TASK_CATEGORY_USER_PTY';
}

/**
 * 判断后台任务分类是否源自非 PTY 管道或外部观测日志（无底层 `termios ONLCR` 换行转换）。
 *
 * @remarks
 * - `TASK_CATEGORY_ACP_HOSTED_TERMINAL` 通过非交互 `os.Pipe()` 合并采集 stdout/stderr；
 * - `TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND` 来自外部引擎工具输出（常含裸 `\n` 或 `\n`/`\r\n` 混用）；
 * - `TASK_CATEGORY_SCHEDULE_OR_TIMER` 同样不依托交互式伪终端。
 * 真实交互式伪终端（`TASK_CATEGORY_USER_PTY` / `TASK_CATEGORY_AGENT_PTY` / `TASK_CATEGORY_USER_QUICK_SHELL`）由底层 PTY 负责行尾语义，
 * 返回 `false` 以避免破坏全屏 TUI 应用与 `\r` 进度条的光标定位语义。
 */
export function isNonPtyTaskCategory(
  category: TaskCategory__Output | string | undefined | null,
): boolean {
  return (
    category === 'TASK_CATEGORY_ACP_HOSTED_TERMINAL' ||
    category === 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' ||
    category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER'
  );
}

/**
 * 推断后台任务日志展现格式；对旧版未填写 `logFormat` 的摘要按分类回退。
 */
export function inferTaskLogFormat(
  task: BackgroundTaskSummary__Output,
): TaskLogFormat__Output {
  if (task.logFormat && task.logFormat !== 'TASK_LOG_FORMAT_UNSPECIFIED') {
    return task.logFormat;
  }
  return inferTaskCategory(task) === 'TASK_CATEGORY_SCHEDULE_OR_TIMER'
    ? 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE'
    : 'TASK_LOG_FORMAT_ANSI_STREAM';
}

/**
 * 判断后台任务来源引擎是否为支持协议原生单任务直停（`stop_task`）的 Claude Code。
 */
function isClaudeCodeEngine(sourceEngine: string | undefined | null): boolean {
  const normalized = (sourceEngine || '').trim().toLowerCase();
  return normalized === 'claude-code' || normalized === 'claude_code' || normalized === 'claude';
}

/**
 * 解析后台任务的有效交互能力矩阵，兼顾终态清零、会话可写门控与旧版守护进程兼容回退。
 */
export function resolveTaskCapabilities(
  task: BackgroundTaskSummary__Output,
  sessionWritable = true,
): TaskCapabilities__Output {
  if (!isTaskStatusActive(task.status)) {
    return {
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: false,
      canRequestAgentStop: false,
    };
  }
  if (task.capabilities != null) {
    return {
      canWriteInput: Boolean(task.capabilities.canWriteInput),
      canResizeViewport: Boolean(task.capabilities.canResizeViewport),
      canStopDirectly: Boolean(task.capabilities.canStopDirectly),
      canRequestAgentStop: Boolean(sessionWritable) && Boolean(task.capabilities.canRequestAgentStop),
    };
  }
  const category = inferTaskCategory(task);
  if (category === 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND') {
    const supportsNativeDirectStop =
      task.status === 'TASK_STATUS_RUNNING' &&
      isClaudeCodeEngine(task.sourceEngine) &&
      Boolean(task.externalTaskId?.trim());
    return {
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: supportsNativeDirectStop,
      canRequestAgentStop: !supportsNativeDirectStop && Boolean(sessionWritable),
    };
  }
  if (category === 'TASK_CATEGORY_ACP_HOSTED_TERMINAL') {
    return {
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: true,
      canRequestAgentStop: false,
    };
  }
  if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
    const hasAutomationId = Boolean(task.scheduleMeta?.automationId?.trim());
    return {
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: false,
      canRequestAgentStop: Boolean(sessionWritable) && !hasAutomationId,
    };
  }
  return {
    canWriteInput: true,
    canResizeViewport: true,
    canStopDirectly: true,
    canRequestAgentStop: false,
  };
}

/**
 * 归一化旧版或精简字段的后台任务摘要，确保新增字段具备完整默认值。
 */
export function normalizeBackgroundTaskSummary(
  input: unknown,
): BackgroundTaskSummary__Output {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const capsRaw = (raw.capabilities ?? null) as Record<string, unknown> | null;
  const schedRaw = (raw.scheduleMeta ?? raw.schedule_meta ?? null) as Record<string, unknown> | null;
  return {
    taskId: String(raw.taskId ?? raw.task_id ?? ''),
    sessionId: String(raw.sessionId ?? raw.session_id ?? ''),
    workspaceRoot: String(raw.workspaceRoot ?? raw.workspace_root ?? ''),
    scope: normalizeTaskScope(raw.scope),
    status: normalizeTaskStatus(raw.status),
    title: String(raw.title ?? ''),
    kind: String(raw.kind ?? ''),
    command: String(raw.command ?? ''),
    cols: Number(raw.cols ?? 0),
    rows: Number(raw.rows ?? 0),
    exitCode: Number(raw.exitCode ?? raw.exit_code ?? 0),
    viewportOwnerClientId: String(raw.viewportOwnerClientId ?? raw.viewport_owner_client_id ?? ''),
    createdUnixMs: String(raw.createdUnixMs ?? raw.created_unix_ms ?? '0'),
    updatedUnixMs: String(raw.updatedUnixMs ?? raw.updated_unix_ms ?? '0'),
    category: normalizeTaskCategory(raw.category),
    logFormat: normalizeTaskLogFormat(raw.logFormat ?? raw.log_format),
    capabilities: capsRaw
      ? {
          canWriteInput: Boolean(capsRaw.canWriteInput ?? capsRaw.can_write_input),
          canResizeViewport: Boolean(capsRaw.canResizeViewport ?? capsRaw.can_resize_viewport),
          canStopDirectly: Boolean(capsRaw.canStopDirectly ?? capsRaw.can_stop_directly),
          canRequestAgentStop: Boolean(capsRaw.canRequestAgentStop ?? capsRaw.can_request_agent_stop),
        }
      : null,
    sourceEngine: String(raw.sourceEngine ?? raw.source_engine ?? ''),
    externalTaskId: String(raw.externalTaskId ?? raw.external_task_id ?? ''),
    toolCallId: String(raw.toolCallId ?? raw.tool_call_id ?? ''),
    subagentId: String(raw.subagentId ?? raw.subagent_id ?? ''),
    detectedLocalUrl: String(raw.detectedLocalUrl ?? raw.detected_local_url ?? ''),
    scheduleMeta: schedRaw
      ? {
          kind: String(schedRaw.kind ?? ''),
          expression: String(schedRaw.expression ?? ''),
          timezone: String(schedRaw.timezone ?? ''),
          promptSummary: String(schedRaw.promptSummary ?? schedRaw.prompt_summary ?? ''),
          recurring: Boolean(schedRaw.recurring),
          durable: Boolean(schedRaw.durable),
          nextFireUnixMs: String(schedRaw.nextFireUnixMs ?? schedRaw.next_fire_unix_ms ?? '0'),
          fireCount: Number(schedRaw.fireCount ?? schedRaw.fire_count ?? 0),
          maxIterations: Number(schedRaw.maxIterations ?? schedRaw.max_iterations ?? 0),
          automationId: String(schedRaw.automationId ?? schedRaw.automation_id ?? ''),
        }
      : null,
    hasExitCode: Boolean(raw.hasExitCode ?? raw.has_exit_code),
    logTruncated: Boolean(raw.logTruncated ?? raw.log_truncated),
    logSizeBytes: String(raw.logSizeBytes ?? raw.log_size_bytes ?? '0'),
    finishedUnixMs: String(raw.finishedUnixMs ?? raw.finished_unix_ms ?? '0'),
    statusReason: String(raw.statusReason ?? raw.status_reason ?? ''),
    workingDir: String(raw.workingDir ?? raw.working_dir ?? ''),
    quickShellSource: normalizeQuickShellSource(raw.quickShellSource ?? raw.quick_shell_source),
    transcriptAvailable: Boolean(raw.transcriptAvailable ?? raw.transcript_available),
    transcriptSizeBytes: String(raw.transcriptSizeBytes ?? raw.transcript_size_bytes ?? '0'),
    transcriptTotalLines: Number(raw.transcriptTotalLines ?? raw.transcript_total_lines ?? 0) || 0,
    sourceMessageId: String(raw.sourceMessageId ?? raw.source_message_id ?? ''),
    sourceBlockIndex: Number(raw.sourceBlockIndex ?? raw.source_block_index ?? 0) || 0,
  };
}
