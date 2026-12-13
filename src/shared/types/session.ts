/**
 * `[Shared]` Agent 会话生命周期、指令载荷与流式快照同步事件类型。
 *
 * @remarks
 * 本模块仅包含 TypeScript 类型定义与 Proto 类型重导出，运行于 `[Shared]` 共享层，
 * 不依赖 Node、Electron 或 DOM 运行时。
 * 对应设计与故障复盘见 `spec/0002`、`design/0001`、`design/0020`、`design/0038` 与 `incidents/0011`。
 */

import type { ApprovalDecisionKind } from '../gen/verdor/core/v1/ApprovalDecisionKind';
import type { ApprovalPendingNotice, ApprovalPendingNotice__Output } from '../gen/verdor/core/v1/ApprovalPendingNotice';
import type { AttachmentContentBlock, AttachmentContentBlock__Output } from '../gen/verdor/core/v1/AttachmentContentBlock';
import type { AttachmentKind, AttachmentKind__Output } from '../gen/verdor/core/v1/AttachmentKind';
import type { BootstrapAuthRequiredEvent, BootstrapAuthRequiredEvent__Output } from '../gen/verdor/core/v1/BootstrapAuthRequiredEvent';
import type { BootstrapReadyEvent, BootstrapReadyEvent__Output } from '../gen/verdor/core/v1/BootstrapReadyEvent';
import type { BootstrapStepEvent, BootstrapStepEvent__Output } from '../gen/verdor/core/v1/BootstrapStepEvent';
import type { BootstrapStepStatus, BootstrapStepStatus__Output } from '../gen/verdor/core/v1/BootstrapStepStatus';
import type { ConfigOptionsUpdatedEvent, ConfigOptionsUpdatedEvent__Output } from '../gen/verdor/core/v1/ConfigOptionsUpdatedEvent';
import type { CheckpointFileChange, CheckpointFileChange__Output } from '../gen/verdor/core/v1/CheckpointFileChange';
import type { CreateSessionStreamFrame, CreateSessionStreamFrame__Output } from '../gen/verdor/core/v1/CreateSessionStreamFrame';
import type { DeleteSessionResponse__Output } from '../gen/verdor/core/v1/DeleteSessionResponse';
import type { ExternalSubagentSnapshot, ExternalSubagentSnapshot__Output } from '../gen/verdor/core/v1/ExternalSubagentSnapshot';
import type { ForkSessionRequest } from '../gen/verdor/core/v1/ForkSessionRequest';
import type { ForkSessionResponse, ForkSessionResponse__Output } from '../gen/verdor/core/v1/ForkSessionResponse';
import type { GetSessionSnapshotResponse__Output } from '../gen/verdor/core/v1/GetSessionSnapshotResponse';
import type { GetTurnCheckpointDiffRequest } from '../gen/verdor/core/v1/GetTurnCheckpointDiffRequest';
import type { GetTurnCheckpointDiffResponse, GetTurnCheckpointDiffResponse__Output } from '../gen/verdor/core/v1/GetTurnCheckpointDiffResponse';
import type { HarnessCapabilities, HarnessCapabilities__Output } from '../gen/verdor/core/v1/HarnessCapabilities';
import type { HarnessKind } from '../gen/verdor/core/v1/HarnessKind';
import type { ListSessionForkPointsResponse, ListSessionForkPointsResponse__Output } from '../gen/verdor/core/v1/ListSessionForkPointsResponse';
import type { ListSessionMessagesResponse__Output } from '../gen/verdor/core/v1/ListSessionMessagesResponse';
import type { ListTurnCheckpointsRequest } from '../gen/verdor/core/v1/ListTurnCheckpointsRequest';
import type { ListTurnCheckpointsResponse, ListTurnCheckpointsResponse__Output } from '../gen/verdor/core/v1/ListTurnCheckpointsResponse';
import type { PendingApproval, PendingApproval__Output } from '../gen/verdor/core/v1/PendingApproval';
import type { QueueUpdatedEvent, QueueUpdatedEvent__Output } from '../gen/verdor/core/v1/QueueUpdatedEvent';
import type { RedoSessionRequest } from '../gen/verdor/core/v1/RedoSessionRequest';
import type { RedoSessionResponse, RedoSessionResponse__Output } from '../gen/verdor/core/v1/RedoSessionResponse';
import type { RollbackMode } from '../gen/verdor/core/v1/RollbackMode';
import type { RollbackSessionRequest } from '../gen/verdor/core/v1/RollbackSessionRequest';
import type { RollbackSessionResponse, RollbackSessionResponse__Output } from '../gen/verdor/core/v1/RollbackSessionResponse';
import type { SendSessionCommandRequest } from '../gen/verdor/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse, SendSessionCommandResponse__Output } from '../gen/verdor/core/v1/SendSessionCommandResponse';
import type { SessionConfigChoice, SessionConfigChoice__Output } from '../gen/verdor/core/v1/SessionConfigChoice';
import type { SessionConfigOption, SessionConfigOption__Output } from '../gen/verdor/core/v1/SessionConfigOption';
import type { SessionForkPoint, SessionForkPoint__Output } from '../gen/verdor/core/v1/SessionForkPoint';
import type { SessionRedoneEvent, SessionRedoneEvent__Output } from '../gen/verdor/core/v1/SessionRedoneEvent';
import type { SessionRolledBackEvent, SessionRolledBackEvent__Output } from '../gen/verdor/core/v1/SessionRolledBackEvent';
import type { SessionServerFrame__Output } from '../gen/verdor/core/v1/SessionServerFrame';
import type { SessionSummary, SessionSummary__Output } from '../gen/verdor/core/v1/SessionSummary';
import type { SessionTagBinding, SessionTagBinding__Output } from '../gen/verdor/core/v1/SessionTagBinding';
import type { SessionTagDefinition, SessionTagDefinition__Output } from '../gen/verdor/core/v1/SessionTagDefinition';
import type { SetSessionConfigOptionCommand, SetSessionConfigOptionCommand__Output } from '../gen/verdor/core/v1/SetSessionConfigOptionCommand';
import type { SlashCommandInfo__Output } from '../gen/verdor/core/v1/SlashCommandInfo';
import type { StoredMessage__Output } from '../gen/verdor/core/v1/StoredMessage';
import type { SubSessionChangedNotice, SubSessionChangedNotice__Output } from '../gen/verdor/core/v1/SubSessionChangedNotice';
import type { TagOrigin, TagOrigin__Output } from '../gen/verdor/core/v1/TagOrigin';
import type { TurnCheckpointSummary, TurnCheckpointSummary__Output } from '../gen/verdor/core/v1/TurnCheckpointSummary';
import type { WorktreeMode } from '../gen/verdor/core/v1/WorktreeMode';

// ==============================
// Proto 会话领域类型重导出
// ==============================

export type {
  ApprovalDecisionKind,
  ApprovalPendingNotice,
  ApprovalPendingNotice__Output,
  AttachmentContentBlock,
  AttachmentContentBlock__Output,
  AttachmentKind,
  AttachmentKind__Output,
  BootstrapAuthRequiredEvent,
  BootstrapAuthRequiredEvent__Output,
  BootstrapReadyEvent,
  BootstrapReadyEvent__Output,
  BootstrapStepEvent,
  BootstrapStepEvent__Output,
  BootstrapStepStatus,
  BootstrapStepStatus__Output,
  ConfigOptionsUpdatedEvent,
  ConfigOptionsUpdatedEvent__Output,
  CheckpointFileChange,
  CheckpointFileChange__Output,
  CreateSessionStreamFrame,
  CreateSessionStreamFrame__Output,
  GetTurnCheckpointDiffRequest,
  GetTurnCheckpointDiffResponse,
  GetTurnCheckpointDiffResponse__Output,
  ListTurnCheckpointsRequest,
  ListTurnCheckpointsResponse,
  ListTurnCheckpointsResponse__Output,
  TurnCheckpointSummary,
  TurnCheckpointSummary__Output,
  SetSessionConfigOptionCommand,
  SetSessionConfigOptionCommand__Output,
  SessionConfigChoice,
  SessionConfigChoice__Output,
  SessionConfigOption,
  SessionConfigOption__Output,
  DeleteSessionResponse__Output,
  ExternalSubagentSnapshot,
  ExternalSubagentSnapshot__Output,
  ForkSessionRequest,
  RedoSessionRequest,
  RedoSessionResponse,
  RedoSessionResponse__Output,
  RollbackMode,
  RollbackSessionRequest,
  RollbackSessionResponse,
  RollbackSessionResponse__Output,
  SessionRedoneEvent,
  SessionRedoneEvent__Output,
  SessionRolledBackEvent,
  SessionRolledBackEvent__Output,
  ForkSessionResponse,
  ForkSessionResponse__Output,
  GetSessionSnapshotResponse__Output,
  HarnessCapabilities,
  HarnessCapabilities__Output,
  ListSessionForkPointsResponse,
  ListSessionForkPointsResponse__Output,
  ListSessionMessagesResponse__Output,
  PendingApproval,
  PendingApproval__Output,
  QueueUpdatedEvent,
  QueueUpdatedEvent__Output,
  SendSessionCommandRequest,
  SendSessionCommandResponse,
  SendSessionCommandResponse__Output,
  SessionForkPoint,
  SessionForkPoint__Output,
  SessionServerFrame__Output,
  SessionSummary,
  SessionSummary__Output,
  SessionTagBinding,
  SessionTagBinding__Output,
  SessionTagDefinition,
  SessionTagDefinition__Output,
  StoredMessage__Output,
  SubSessionChangedNotice,
  SubSessionChangedNotice__Output,
  TagOrigin,
  TagOrigin__Output,
};

/**
 * 统一更新会话元数据（标题、多选关联项目、标签集合、置顶态与已读位点）的请求载荷。
 */
export interface UpdateSessionMetadataInput {
  sessionId: string;
  title?: string;
  updateMountedRepos?: boolean;
  repoIds?: string[];
  updateTags?: boolean;
  tagIds?: string[];
  pinned?: boolean;
  lastReadSeq?: string | number;
}

/**
 * 新建或更新全局可复用标签定义的请求载荷。
 */
export interface UpsertTagDefinitionInput {
  tagId?: string;
  name: string;
  icon?: string;
  colorToken?: string;
}

/**
 * 从指定历史锚点或分支末梢分叉出平行顶层会话的请求载荷。
 */
export interface ForkSessionInput {
  readonly sessionId: string;
  readonly entryId?: string;
  readonly title?: string;
}

// ==============================
// 会话输入载荷与快照刷新事件
// ==============================

/**
 * 创建新 Agent 会话的请求参数。
 */
export interface CreateSessionInput {
  /** 会话绑定的工作区根目录绝对路径（0 挂载或使用 `projectId`/`repoIds` 时可省略或为空）。 */
  workspaceRoot?: string;
  /** 目标底层 Agent Harness 引擎类型。 */
  harnessKind: HarnessKind;
  /** 可选自定义会话初始标题；省略时由服务端或首轮输入推导。 */
  title?: string;
  /** 会话关联的 Git Worktree 隔离策略；省略时主进程默认传入 `'WORKTREE_MODE_NONE'`。 */
  worktreeMode?: WorktreeMode;
  /** 当使用或创建独立 Worktree 时指定的分支名。 */
  worktreeBranch?: string;
  /** 可选会话默认模型提供方 ID（覆盖守护进程全局默认值）。 */
  modelProvider?: string;
  /** 可选会话默认模型 ID（覆盖守护进程全局默认值）。 */
  modelId?: string;
  /** 可选 Harness 级扩展启动选项（如 `effort` / `mode` / ACP 初始配置键值）。 */
  harnessOptions?: Record<string, string>;
  /** 可选复用的虚拟项目 ID。 */
  projectId?: string;
  /** 可选初始挂载的已登记项目库 ID 列表（`projectId` 与 `repoIds` 均为空时开启 0 挂载直聊）。 */
  repoIds?: string[];
  /** 可选发起派生的父会话 ID（非空时创建严格单层 `SubSession`）。 */
  parentSessionId?: string;
  /** 可选派发该子会话时声明的任务目的摘要。 */
  spawnPurpose?: string;
  /** 可选目标规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  providerId?: string;
}

/**
 * 分页列举会话摘要的查询过滤条件。
 */
export interface ListSessionsInput {
  readonly archiveFilter?: import('../gen/verdor/core/v1/SessionArchiveFilter').SessionArchiveFilter;
  /** 可选工作区根路径过滤。 */
  workspaceRoot?: string;
  /** 可选虚拟项目 ID 过滤。 */
  projectId?: string;
  /** 非空时仅返回指定父会话派生的子会话。 */
  parentSessionId?: string;
  /** 是否在结果中包含子会话（默认 `false` 仅返回顶层会话）。 */
  includeSubsessions?: boolean;
  /** 分页返回条数上限。 */
  limit?: number;
  /** 分页偏移量。 */
  offset?: number;
}

/**
 * 随单轮用户提示词附带的外部多模态图片、本地文件路径链接或轻量暂存文档载荷。
 */
export interface TurnAttachmentInput {
  /** 原始文件名（如 `screenshot.png`、`archive.zip`）。 */
  readonly name: string;
  /** MIME 类型（如 `image/png`、`application/zip`）。 */
  readonly mimeType?: string;
  /** 载体分流类别（多模态图片 / 本机路径链接 / 轻量内联文档）。 */
  readonly kind: AttachmentKind;
  /** 内联二进制载荷（仅图片或轻量内联文档填充；本地文件链接必须省略）。 */
  readonly data?: Uint8Array;
  /** 本机磁盘绝对路径（本地文件链接或本地图片溯源时填充）。 */
  readonly localPath?: string;
  /** 原始文件体积（字节）。 */
  readonly sizeBytes?: number;
  /** 可选轻量缩略图二进制载荷（仅图片且 <= 256 KiB 时保留供历史消息气泡展示）。 */
  readonly thumbnailData?: Uint8Array;
}

/**
 * 向运行中或空闲会话投递控制/交互指令的请求载荷。
 *
 * @remarks
 * 调用方应在以下互斥动作分支中选择其一传入：`submitTurn`、`steer`、`followUp`、
 * `interrupt`、`resolveApproval` 或 `slashCommand`。
 */
export interface SendSessionCommandInput {
  /** 目标会话唯一标识。 */
  sessionId: string;
  /** 客户端生成的命令幂等去重键；省略时由主进程自动填充随机 UUID。 */
  clientCmdId?: string;
  /** 提交新的一轮用户对话提示词。 */
  submitTurn?: {
    /** 用户输入的提示词正文（附带外部附件时可为空串）。 */
    prompt: string;
    /** `@` 引用的工作区相对路径或实体标识列表。 */
    mentions?: string[];
    /** 覆盖本轮对话使用的模型提供方 ID。 */
    modelProvider?: string;
    /** 覆盖本轮对话使用的模型 ID。 */
    modelId?: string;
    /** 随本轮附带的外部多模态图片、本地文件链接或轻量暂存文件列表。 */
    attachments?: TurnAttachmentInput[];
  };
  /** 在当前轮次运行中注入纠偏引导文本（需 Harness 支持 `supportsSteer`）。 */
  steer?: {
    expectedTurnId?: string;
    /** 注入的引导指令文本。 */
    text: string;
  };
  /** 在当前轮次结束后追加跟进输入（需 Harness 支持 `supportsFollowUp`）。 */
  followUp?: {
    expectedTurnId?: string;
    /** 追加的后续输入文本。 */
    text: string;
  };
  /** 请求中断当前正在执行的 Agent 轮次。 */
  interrupt?: {
    /** 指定待中断的轮次 ID；省略时中断当前活跃轮次。 */
    turnId?: string;
    /** 中断原因说明；主进程默认回退为 `'user_interrupt'`。 */
    reason?: string;
  };
  /** 提交用户对挂起工具调用审批请求的处理决策。 */
  resolveApproval?: {
    /** 待处理的审批项唯一 ID。 */
    approvalId: string;
    /** 审批决策结果（允许、始终允许或拒绝）。 */
    decision: ApprovalDecisionKind;
    /** 可选改写后的工具输入 JSON 字符串（需 Harness 支持 `supportsApprovalRewrite`）。 */
    updatedInputJson?: string;
    /** 审批附带的说明或拒绝理由。 */
    reason?: string;
    /** 结构化交互 UI 精确回传值（如 `select` 选中项或 `input`/`editor` 输入文本）。 */
    selectedValue?: string;
  };
  /** 清空执行引擎远端待投递排队（`steering` / `followUp`）。 */
  clearQueue?: Record<string, never>;
  manageDelivery?: { acknowledgeDeliveryId: string; withdrawDeliveryId?: never }
    | { withdrawDeliveryId: string; acknowledgeDeliveryId?: never };
  /** 执行内置或 Harness 注册的斜杠命令。 */
  slashCommand?: {
    /** 斜杠命令名称（不含前导 `/` 或遵循服务端约定）。 */
    name: string;
    /** 命令参数列表。 */
    args?: string[];
    /** 原始完整斜杠命令行输入文本。 */
    rawInput?: string;
  };
  /** 动态调整活动会话的配置项（如 ACP `thought_level` / `model` / `mode` 等）。 */
  setConfigOption?: {
    /** 目标配置项 ID（如 `'thought_level'` / `'model'` / `'mode'`）。 */
    optionId: string;
    /** 枚举/文本选项的目标值（`isBool=false` 时使用）。 */
    value?: string;
    /** 布尔开关选项的目标值（`isBool=true` 时使用）。 */
    boolValue?: boolean;
    /** 是否为布尔类型配置项。 */
    isBool?: boolean;
  };
  /** 独立中断指定外部子代理的当前前台工作。 */
  cancelSubagent?: {
    /** 目标外部子代理标识（L1 `childSessionID` 或 L2 虚拟 ID）。 */
    subagentId: string;
  };
  /** 将处于 AI 托管态的会话临时切换为用户介入态（`USER_TAKEN_OVER`）。 */
  takeoverSession?: {
    /** 若当前存在活跃生成回合，是否同步原子中断后再接入控制权。 */
    interruptActiveTurn?: boolean;
    /** 可选人工接入原因说明。 */
    reason?: string;
  };
  /** 将处于用户临时介入态的会话控制权一键归还给主对话自动推进（`AI_MANAGED`）。 */
  releaseSessionControl?: {
    /** 若用户在介入态发起的回合仍在运行，是否先中止再归还控制权。 */
    interruptIfRunning?: boolean;
    /** 可选人工补充说明（将随增量摘要回传给主对话上下文）。 */
    handbackNote?: string;
  };
}

/**
 * 服务端流重同步通知事件载荷。
 *
 * @remarks
 * 当 `RpcStreamHub` 收到 `streamGap` 帧或完成断线重连拉取最新全量快照后触发，
 * 提示渲染层状态仓库以完整快照替换局部陈旧时间线并继续增量订阅。
 */
export interface SessionSnapshotRefreshEvent {
  /** 发生快照刷新的目标会话 ID。 */
  sessionId: string;
  /** 主进程重新拉取得到的完整会话快照。 */
  snapshot: GetSessionSnapshotResponse__Output;
  /** 触发快照刷新的原因：`'stream_gap'`（流序号缺口回放失败）或 `'reconnect'`（重连恢复）。 */
  reason: 'stream_gap' | 'reconnect';
}

/**
 * 流式建会通道向渲染层投递的事件信封（兼顾阶段帧、流结束与结构化错误）。
 */
export interface CreateSessionStreamEnvelope {
  /** 本次建会流的客户端请求标识。 */
  readonly requestId: string;
  /** 归一化后的服务端冷启动事件帧；流终结或报错帧时可为空。 */
  readonly frame?: CreateSessionStreamFrame__Output;
  /** 服务端流是否已正常或异常终结。 */
  readonly done?: boolean;
  /** 可选错误文案（`done: true` 且流异常终止时填充）。 */
  readonly error?: string;
  /** 可选结构化错误码（如 `'UNIMPLEMENTED'` / `'CANCELLED'`）。 */
  readonly errorCode?: string;
}

// ==============================
// 会话与审批协议归一化辅助（incidents/0004 防回归）
// ==============================

/**
 * 归一化单条 `PendingApproval`（同时兼容 gRPC-JS 与 Connect-Web Proto3 JSON 省略默认字段）。
 *
 * @remarks
 * 严格补齐 `originSessionId`、`syncProjectIds ?? []` 与 `expandsParentScope: Boolean(...)`，
 * 防止纯静态 Web 端消费空数组字段时出现 `undefined` 崩溃。
 */
export function normalizeHarnessCapabilities(
  raw: Partial<HarnessCapabilities> | Partial<HarnessCapabilities__Output> | null | undefined,
): HarnessCapabilities__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    daemonFollowUp: (rec.daemonFollowUp ?? rec.daemon_follow_up) === true,
    supportsSteer: Boolean(rec.supportsSteer ?? rec.supports_steer),
    supportsFollowUp: Boolean(rec.supportsFollowUp ?? rec.supports_follow_up),
    supportsApprovalRewrite: Boolean(rec.supportsApprovalRewrite ?? rec.supports_approval_rewrite),
    supportsCheckpointUndo: Boolean(rec.supportsCheckpointUndo ?? rec.supports_checkpoint_undo),
    usesCoreModelCatalog: Boolean(rec.usesCoreModelCatalog ?? rec.uses_core_model_catalog),
    supportsSessionResume: Boolean(rec.supportsSessionResume ?? rec.supports_session_resume),
    supportsStreaming: Boolean(rec.supportsStreaming ?? rec.supports_streaming),
    supportsToolApproval: Boolean(rec.supportsToolApproval ?? rec.supports_tool_approval),
    supportsSkillIsolation: Boolean(rec.supportsSkillIsolation ?? rec.supports_skill_isolation),
    supportsMcpOverride: Boolean(rec.supportsMcpOverride ?? rec.supports_mcp_override),
    supportsSessionFork: Boolean(rec.supportsSessionFork ?? rec.supports_session_fork),
    supportsQueueControl: Boolean(rec.supportsQueueControl ?? rec.supports_queue_control),
    supportsStructuredUiPrompt: Boolean(rec.supportsStructuredUiPrompt ?? rec.supports_structured_ui_prompt),
    supportsConversationRollback: Boolean(
      rec.supportsConversationRollback ?? rec.supports_conversation_rollback,
    ),
  };
}

export function normalizePendingApproval(
  raw: Partial<PendingApproval> | Partial<PendingApproval__Output> | null | undefined,
): PendingApproval__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSyncIds = rec.syncProjectIds ?? rec.sync_project_ids;
  const rawOptions = rec.options;
  return {
    approvalId: String(rec.approvalId ?? rec.approval_id ?? ''),
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    toolCallId: String(rec.toolCallId ?? rec.tool_call_id ?? ''),
    toolName: String(rec.toolName ?? rec.tool_name ?? ''),
    inputJson: String(rec.inputJson ?? rec.input_json ?? ''),
    reason: String(rec.reason ?? ''),
    supportsRewrite: Boolean(rec.supportsRewrite ?? rec.supports_rewrite),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    originSessionId: String(rec.originSessionId ?? rec.origin_session_id ?? ''),
    syncProjectIds: Array.isArray(rawSyncIds)
      ? rawSyncIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
    expandsParentScope: Boolean(rec.expandsParentScope ?? rec.expands_parent_scope),
    interactionKind: String(rec.interactionKind ?? rec.interaction_kind ?? ''),
    options: Array.isArray(rawOptions)
      ? rawOptions.filter((opt): opt is string => typeof opt === 'string')
      : [],
    placeholder: String(rec.placeholder ?? ''),
    prefill: String(rec.prefill ?? ''),
    subagentId: String(rec.subagentId ?? rec.subagent_id ?? ''),
    subagentTitle: String(rec.subagentTitle ?? rec.subagent_title ?? ''),
    elicitationId: String(rec.elicitationId ?? rec.elicitation_id ?? ''),
    elicitationUrl: String(rec.elicitationUrl ?? rec.elicitation_url ?? ''),
    originHarnessKind: (rec.originHarnessKind ??
      rec.origin_harness_kind ??
      'HARNESS_KIND_UNSPECIFIED') as PendingApproval__Output['originHarnessKind'],
    originModelId: String(rec.originModelId ?? rec.origin_model_id ?? ''),
    originTitle: String(rec.originTitle ?? rec.origin_title ?? ''),
    decisionContext: String(rec.decisionContext ?? rec.decision_context ?? ''),
  };
}

/**
 * 原位三模态回退请求载荷（`SessionService.RollbackSession`，对应 `design/0040` 与 `design/0043`）。
 *
 * @remarks
 * 采用 Inclusive 锚点语义：指定 `targetTurnId` 时撤回该轮及之后全部轮次，或将工作区文件还原至该轮执行前检查点。
 */
export interface RollbackSessionInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 可选目标回合 ID（Inclusive 起点）；为空时按 `steps` 撤回末尾若干轮。 */
  readonly targetTurnId?: string;
  /** 未指定 `targetTurnId` 时撤回的末尾轮次数（默认 1）。 */
  readonly steps?: number;
  /** 回退模式（省略时由守护进程按当前会话能力协商最优模式）。 */
  readonly mode?: RollbackMode;
  /** 是否跳过对话结束后的外部手动修改保护，强制还原文件（覆盖前的磁盘状态仍会存入重做栈）。 */
  readonly force?: boolean;
}

/**
 * 原位对称重做请求载荷（`SessionService.RedoSession`，对应 `design/0040` 与 `design/0043`）。
 */
export interface RedoSessionInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 恢复最近回退的步数（0 或省略视为 1）。 */
  readonly steps?: number;
}

/**
 * 查询会话轮次检查点摘要请求载荷（`SessionService.ListTurnCheckpoints`，对应 `design/0043`）。
 */
export interface ListTurnCheckpointsInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 是否同时返回每轮检查点影响的明细文件列表。 */
  readonly includeFileList?: boolean;
}

/**
 * 查询轮次检查点相对当前实时工作区 Unified Diff 请求载荷（`SessionService.GetTurnCheckpointDiff`，对应 `design/0043`）。
 */
export interface GetTurnCheckpointDiffInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 目标轮次 ID。 */
  readonly turnId: string;
  /** 可选挂载标识（多挂载虚拟项目下过滤单仓）。 */
  readonly mountKey?: string;
  /** 可选单文件相对路径（省略时返回整轮合并 Diff）。 */
  readonly relativePath?: string;
  /** 上下文行数（默认 3）。 */
  readonly contextLines?: number;
  /** 最大字节上限（0 采用服务端默认）。 */
  readonly maxBytes?: number;
}

/**
 * 归一化单条检查点文件变更摘要（`CheckpointFileChange`）。
 */
export function normalizeCheckpointFileChange(raw: unknown): CheckpointFileChange__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    mountKey: String(rec.mountKey ?? rec.mount_key ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    path: String(rec.path ?? ''),
    oldPath: String(rec.oldPath ?? rec.old_path ?? ''),
    status: String(rec.status ?? ''),
    additions: Number(rec.additions ?? 0) || 0,
    deletions: Number(rec.deletions ?? 0) || 0,
    isBinary: Boolean(rec.isBinary ?? rec.is_binary ?? false),
  };
}

/**
 * 归一化单轮检查点汇总（`TurnCheckpointSummary`）。
 */
export function normalizeTurnCheckpointSummary(raw: unknown): TurnCheckpointSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSkipped = rec.skippedLargeFiles ?? rec.skipped_large_files;
  const rawFiles = rec.files;
  return {
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    turnSeq: String(rec.turnSeq ?? rec.turn_seq ?? '0'),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    canRollbackConversation: Boolean(
      rec.canRollbackConversation ?? rec.can_rollback_conversation ?? false,
    ),
    canRollbackFiles: Boolean(rec.canRollbackFiles ?? rec.can_rollback_files ?? false),
    cumulativeFilesChanged:
      Number(rec.cumulativeFilesChanged ?? rec.cumulative_files_changed ?? 0) || 0,
    cumulativeAdditions: Number(rec.cumulativeAdditions ?? rec.cumulative_additions ?? 0) || 0,
    cumulativeDeletions: Number(rec.cumulativeDeletions ?? rec.cumulative_deletions ?? 0) || 0,
    skippedLargeFiles: Array.isArray(rawSkipped)
      ? rawSkipped.filter((v): v is string => typeof v === 'string')
      : [],
    files: Array.isArray(rawFiles) ? rawFiles.map(normalizeCheckpointFileChange) : [],
  };
}

/**
 * 归一化单条 `SessionSummary`（补齐 `mountedRepos ?? []` 及单层 `SubSession` 谱系与 `forkedFromSessionId` 扩展字段）。
 */
export function normalizeSessionSummary(
  raw: Partial<SessionSummary> | Partial<SessionSummary__Output> | null | undefined,
): SessionSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawMounts = rec.mountedRepos ?? rec.mounted_repos;
  const rawDepth = rec.subsessionDepth ?? rec.subsession_depth ?? 0;
  const parsedDepth = typeof rawDepth === 'number' ? rawDepth : Number(rawDepth) || 0;
  const parentSessionId = String(rec.parentSessionId ?? rec.parent_session_id ?? '');

  return {
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    title: String(rec.title ?? ''),
    workspaceRoot: String(rec.workspaceRoot ?? rec.workspace_root ?? ''),
    effectiveCwd: String(rec.effectiveCwd ?? rec.effective_cwd ?? ''),
    worktreePath: String(rec.worktreePath ?? rec.worktree_path ?? ''),
    worktreeBranch: String(rec.worktreeBranch ?? rec.worktree_branch ?? ''),
    harnessKind: (rec.harnessKind ?? rec.harness_kind ?? 'HARNESS_KIND_UNSPECIFIED') as SessionSummary__Output['harnessKind'],
    harnessCapabilities: normalizeHarnessCapabilities(
      (rec.harnessCapabilities ?? rec.harness_capabilities ?? null) as Partial<HarnessCapabilities__Output> | null,
    ),
    externalSessionId: String(rec.externalSessionId ?? rec.external_session_id ?? ''),
    instructionMeta: (rec.instructionMeta ?? rec.instruction_meta ?? null) as SessionSummary__Output['instructionMeta'],
    latestSeq: String(rec.latestSeq ?? rec.latest_seq ?? '0'),
    activeTurnId: String(rec.activeTurnId ?? rec.active_turn_id ?? ''),
    turnStatus: (rec.turnStatus ?? rec.turn_status ?? 'TURN_STATUS_UNSPECIFIED') as SessionSummary__Output['turnStatus'],
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    modelProvider: String(rec.modelProvider ?? rec.model_provider ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    undoCount: typeof rec.undoCount === 'number' ? rec.undoCount : Number(rec.undo_count ?? 0) || 0,
    redoCount: typeof rec.redoCount === 'number' ? rec.redoCount : Number(rec.redo_count ?? 0) || 0,
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    projectHash: String(rec.projectHash ?? rec.project_hash ?? ''),
    mountedRepos: Array.isArray(rawMounts) ? (rawMounts as SessionSummary__Output['mountedRepos']) : [],
    parentSessionId,
    archivedUnixMs: String(rec.archivedUnixMs ?? rec.archived_unix_ms ?? '0'),
    hasArchiveSnapshot: Boolean(rec.hasArchiveSnapshot ?? rec.has_archive_snapshot),
    archiveWorktreeState: (rec.archiveWorktreeState ?? rec.archive_worktree_state ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED') as SessionSummary__Output['archiveWorktreeState'],
    forkedFromSessionId: String(rec.forkedFromSessionId ?? rec.forked_from_session_id ?? ''),
    subsessionDepth: parsedDepth > 0 ? parsedDepth : parentSessionId ? 1 : 0,
    subsessionState: String(rec.subsessionState ?? rec.subsession_state ?? ''),
    spawnPurpose: String(rec.spawnPurpose ?? rec.spawn_purpose ?? ''),
    configOptions: normalizeSessionConfigOptions(rec.configOptions ?? rec.config_options),
    tags: normalizeSessionTagBindings(rec.tags),
    lastReadSeq: String(rec.lastReadSeq ?? rec.last_read_seq ?? '0'),
    pendingContextDeltaCount:
      typeof rec.pendingContextDeltaCount === 'number'
        ? rec.pendingContextDeltaCount
        : Number(rec.pending_context_delta_count ?? 0) || 0,
    pinned: Boolean(rec.pinned),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    controlMode: (rec.controlMode ??
      rec.control_mode ??
      'SESSION_CONTROL_MODE_UNSPECIFIED') as SessionSummary__Output['controlMode'],
    spawnedBySessionId: String(rec.spawnedBySessionId ?? rec.spawned_by_session_id ?? ''),
    controlUpdatedUnixMs: String(rec.controlUpdatedUnixMs ?? rec.control_updated_unix_ms ?? '0'),
  };
}

/** 归一化可分叉历史消息锚点结构。 */
export function normalizeSessionForkPoint(
  raw: Partial<SessionForkPoint> | Partial<SessionForkPoint__Output> | Record<string, unknown> | null | undefined,
): SessionForkPoint__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    entryId: String(rec.entryId ?? rec.entry_id ?? ''),
    parentId: String(rec.parentId ?? rec.parent_id ?? ''),
    text: String(rec.text ?? ''),
    timestampUnixMs: String(rec.timestampUnixMs ?? rec.timestamp_unix_ms ?? '0'),
    isActiveLeaf: Boolean(rec.isActiveLeaf ?? rec.is_active_leaf),
  };
}

/** 统一 Watch、快照及增量帧的队列字段；不得按原文去重。 */
export function normalizeDeliveryQueue(raw: unknown): QueueUpdatedEvent__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string') : [];
  const issues = Array.isArray(q.issues) ? q.issues.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const issue = item as Record<string, unknown>;
    const deliveryId = issue.deliveryId ?? issue.delivery_id;
    const { state, text } = issue;
    return typeof deliveryId === 'string' && deliveryId.trim() && typeof text === 'string' &&
      (state === 'unknown' || state === 'rejected') ? [{ deliveryId, text, state }] : [];
  }) : [];
  return {
    issues,
    issuesComplete: (q.issuesComplete ?? q.issues_complete) === true,
    steeringIds: strings(q.steeringIds ?? q.steering_ids),
    steering: strings(q.steering),
    followUp: strings(q.followUp ?? q.follow_up),
    paused: q.paused === true,
    deliveryId: String(q.deliveryId ?? q.delivery_id ?? ''),
    deliveryState: String(q.deliveryState ?? q.delivery_state ?? ''),
    reason: String(q.reason ?? ''),
    followUpIds: strings(q.followUpIds ?? q.follow_up_ids),
  };
}

/** 归一化 `SendSessionCommandResponse`（确保 `clearedSteering` 与 `clearedFollowUp` 始终为字符串数组）。 */
export function normalizeSendSessionCommandResponse(
  raw: Partial<SendSessionCommandResponse> | Partial<SendSessionCommandResponse__Output> | Record<string, unknown> | null | undefined,
): SendSessionCommandResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSteer = rec.clearedSteering ?? rec.cleared_steering;
  const rawFollow = rec.clearedFollowUp ?? rec.cleared_follow_up;
  return {
    status: (rec.status ?? 'COMMAND_ACK_STATUS_UNSPECIFIED') as SendSessionCommandResponse__Output['status'],
    seq: String(rec.seq ?? '0'),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    message: String(rec.message ?? ''),
    resolvedByClientId: String(rec.resolvedByClientId ?? rec.resolved_by_client_id ?? ''),
    clearedSteering: Array.isArray(rawSteer) ? rawSteer.filter((v): v is string => typeof v === 'string') : [],
    clearedFollowUp: Array.isArray(rawFollow) ? rawFollow.filter((v): v is string => typeof v === 'string') : [],
  };
}

const TAG_ORIGIN_MAP: Record<string, TagOrigin__Output> = {
  '0': 'TAG_ORIGIN_UNSPECIFIED',
  '1': 'TAG_ORIGIN_USER',
  '2': 'TAG_ORIGIN_AI',
  user: 'TAG_ORIGIN_USER',
  ai: 'TAG_ORIGIN_AI',
  TAG_ORIGIN_UNSPECIFIED: 'TAG_ORIGIN_UNSPECIFIED',
  TAG_ORIGIN_USER: 'TAG_ORIGIN_USER',
  TAG_ORIGIN_AI: 'TAG_ORIGIN_AI',
};

/**
 * 归一化单条全局标签定义（兼容 gRPC-JS 与 Connect-Web camelCase/snake_case）。
 */
export function normalizeSessionTagDefinition(
  raw: Partial<SessionTagDefinition> | Partial<SessionTagDefinition__Output> | Record<string, unknown> | null | undefined,
): SessionTagDefinition__Output {
  const item = (raw ?? {}) as Record<string, unknown>;
  return {
    tagId: String(item.tagId ?? item.tag_id ?? ''),
    name: String(item.name ?? ''),
    icon: String(item.icon ?? 'tag') || 'tag',
    colorToken: String(item.colorToken ?? item.color_token ?? 'neutral') || 'neutral',
    createdUnixMs: String(item.createdUnixMs ?? item.created_unix_ms ?? '0'),
    updatedUnixMs: String(item.updatedUnixMs ?? item.updated_unix_ms ?? '0'),
  };
}

/**
 * 归一化会话标签绑定列表（含独立 `origin` AI/User 来源字段）。
 */
export function normalizeSessionTagBindings(raw: unknown): SessionTagBinding__Output[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionTagBinding__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const rawOrigin = String(item.origin ?? 'TAG_ORIGIN_UNSPECIFIED');
    out.push({
      tagId: String(item.tagId ?? item.tag_id ?? ''),
      name: String(item.name ?? ''),
      icon: String(item.icon ?? 'tag') || 'tag',
      colorToken: String(item.colorToken ?? item.color_token ?? 'neutral') || 'neutral',
      origin: TAG_ORIGIN_MAP[rawOrigin] ?? TAG_ORIGIN_MAP[rawOrigin.toLowerCase()] ?? 'TAG_ORIGIN_UNSPECIFIED',
      taggedByModel: String(item.taggedByModel ?? item.tagged_by_model ?? ''),
      reason: String(item.reason ?? ''),
      createdUnixMs: String(item.createdUnixMs ?? item.created_unix_ms ?? '0'),
    });
  }
  return out;
}

/**
 * 归一化会话动态配置选项数组（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeSessionConfigOptions(
  raw: unknown,
): SessionConfigOption__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: SessionConfigOption__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const rawChoices = item.choices;
    const choices: SessionConfigChoice__Output[] = Array.isArray(rawChoices)
      ? rawChoices
          .filter((choice): choice is Record<string, unknown> => Boolean(choice && typeof choice === 'object'))
          .map((choice) => ({
            value: String(choice.value ?? ''),
            label: String(choice.label ?? choice.value ?? ''),
            description: String(choice.description ?? ''),
            group: String(choice.group ?? ''),
          }))
      : [];
    result.push({
      id: String(item.id ?? ''),
      name: String(item.name ?? item.id ?? ''),
      description: String(item.description ?? ''),
      category: String(item.category ?? ''),
      kind: String(item.kind ?? ''),
      currentValue: String(item.currentValue ?? item.current_value ?? ''),
      choices,
      currentBool: Boolean(item.currentBool ?? item.current_bool),
    });
  }
  return result;
}

/**
 * 归一化单条 `ExternalSubagentSnapshot`（兼容 camelCase 与 snake_case 载荷）。
 */
export function normalizeExternalSubagentSnapshot(
  raw: Partial<ExternalSubagentSnapshot> | Partial<ExternalSubagentSnapshot__Output> | null | undefined,
): ExternalSubagentSnapshot__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    subagentId: String(rec.subagentId ?? rec.subagent_id ?? ''),
    parentSubagentId: String(rec.parentSubagentId ?? rec.parent_subagent_id ?? ''),
    parentToolCallId: String(rec.parentToolCallId ?? rec.parent_tool_call_id ?? ''),
    recognitionTier: String(rec.recognitionTier ?? rec.recognition_tier ?? ''),
    title: String(rec.title ?? ''),
    description: String(rec.description ?? ''),
    state: String(rec.state ?? ''),
    canCancel: Boolean(rec.canCancel ?? rec.can_cancel),
    cwd: String(rec.cwd ?? ''),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

/**
 * 归一化外部子代理快照数组（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeExternalSubagentSnapshots(
  raw: unknown,
): ExternalSubagentSnapshot__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => normalizeExternalSubagentSnapshot(entry));
}

/**
 * 归一化动态斜杠命令列表（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeSlashCommands(raw: unknown): SlashCommandInfo__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: SlashCommandInfo__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    result.push({
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      usage: String(item.usage ?? ''),
      available: Boolean(item.available),
      unavailableReason: String(item.unavailableReason ?? item.unavailable_reason ?? ''),
      source: String(item.source ?? ''),
    });
  }
  return result;
}

/**
 * 判断一条会话摘要是否为派生子会话（`parentSessionId` 非空或 `subsessionDepth > 0`）。
 */
export function isSubSessionSummary(
  session: Pick<SessionSummary__Output, 'parentSessionId' | 'subsessionDepth'> | null | undefined,
): boolean {
  if (!session) return false;
  return Boolean(session.parentSessionId?.trim()) || (session.subsessionDepth ?? 0) > 0;
}

/**
 * 解析会话当前生效的控制权归属状态（兼容尚未返回 `controlMode` 的旧版 Daemon）。
 */
export function resolveEffectiveSessionControlMode(
  session:
    | Pick<SessionSummary__Output, 'controlMode' | 'parentSessionId' | 'subsessionDepth'>
    | null
    | undefined,
): SessionSummary__Output['controlMode'] {
  if (!session) return 'SESSION_CONTROL_MODE_USER_STANDARD';
  if (
    session.controlMode === 'SESSION_CONTROL_MODE_USER_STANDARD' ||
    session.controlMode === 'SESSION_CONTROL_MODE_AI_MANAGED' ||
    session.controlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER'
  ) {
    return session.controlMode;
  }
  return isSubSessionSummary(session)
    ? 'SESSION_CONTROL_MODE_AI_MANAGED'
    : 'SESSION_CONTROL_MODE_USER_STANDARD';
}

/**
 * 判断一条 `SubSession` 是否处于活跃态（`running` 或 `waiting_approval`，或回退流式运行态）。
 */
export function isSubSessionActive(
  session: Pick<SessionSummary__Output, 'subsessionState' | 'turnStatus'> | null | undefined,
): boolean {
  if (!session) return false;
  const state = (session.subsessionState || '').trim().toLowerCase();
  if (state === 'running' || state === 'waiting_approval') {
    return true;
  }
  if (state === 'completed' || state === 'failed' || state === 'cancelled') {
    return false;
  }
  return session.turnStatus === 'TURN_STATUS_RUNNING';
}

const BOOTSTRAP_STEP_STATUS_MAP: Record<string, BootstrapStepStatus__Output> = {
  '0': 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
  '1': 'BOOTSTRAP_STEP_STATUS_RUNNING',
  '2': 'BOOTSTRAP_STEP_STATUS_COMPLETED',
  '3': 'BOOTSTRAP_STEP_STATUS_SKIPPED',
  '4': 'BOOTSTRAP_STEP_STATUS_FAILED',
  BOOTSTRAP_STEP_STATUS_UNSPECIFIED: 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
  BOOTSTRAP_STEP_STATUS_RUNNING: 'BOOTSTRAP_STEP_STATUS_RUNNING',
  BOOTSTRAP_STEP_STATUS_COMPLETED: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
  BOOTSTRAP_STEP_STATUS_SKIPPED: 'BOOTSTRAP_STEP_STATUS_SKIPPED',
  BOOTSTRAP_STEP_STATUS_FAILED: 'BOOTSTRAP_STEP_STATUS_FAILED',
};

/**
 * 归一化一条 `CreateSessionStreamFrame`（兼容 gRPC-JS 与 Connect-Web Proto3 JSON 枚举/camelCase/snake_case 差异）。
 */
export function normalizeCreateSessionStreamFrame(
  raw: CreateSessionStreamFrame | CreateSessionStreamFrame__Output | Record<string, unknown> | null | undefined,
): CreateSessionStreamFrame__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawStep = (rec.step ?? null) as Record<string, unknown> | null;
  const rawAuth = (rec.authRequired ?? rec.auth_required ?? null) as Record<string, unknown> | null;
  const rawReady = (rec.ready ?? null) as Record<string, unknown> | null;

  if (rawStep && typeof rawStep === 'object') {
    const rawStatus = String(rawStep.status ?? 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED');
    return {
      event: 'step',
      step: {
        phase: String(rawStep.phase ?? ''),
        status: BOOTSTRAP_STEP_STATUS_MAP[rawStatus] ?? 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
        target: String(rawStep.target ?? ''),
        detail: String(rawStep.detail ?? ''),
        durationMs: String(rawStep.durationMs ?? rawStep.duration_ms ?? '0'),
        errorMessage: String(rawStep.errorMessage ?? rawStep.error_message ?? ''),
      },
      authRequired: null,
      ready: null,
    };
  }

  if (rawAuth && typeof rawAuth === 'object') {
    const rawMethods = rawAuth.authMethods ?? rawAuth.auth_methods;
    return {
      event: 'authRequired',
      step: null,
      authRequired: {
        providerId: String(rawAuth.providerId ?? rawAuth.provider_id ?? ''),
        providerName: String(rawAuth.providerName ?? rawAuth.provider_name ?? ''),
        reason: String(rawAuth.reason ?? ''),
        authUrl: String(rawAuth.authUrl ?? rawAuth.auth_url ?? ''),
        failedPhase: String(rawAuth.failedPhase ?? rawAuth.failed_phase ?? ''),
        authMethods: Array.isArray(rawMethods)
          ? rawMethods
              .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
              .map((m) => ({
                id: String(m.id ?? ''),
                name: String(m.name ?? ''),
                description: String(m.description ?? ''),
                type: String(m.type ?? ''),
              }))
          : [],
      },
      ready: null,
    };
  }

  if (rawReady && typeof rawReady === 'object') {
    const session = normalizeSessionSummary(
      (rawReady.session ?? {}) as Partial<SessionSummary>,
    );
    return {
      event: 'ready',
      step: null,
      authRequired: null,
      ready: { session },
    };
  }

  return {
    step: null,
    authRequired: null,
    ready: null,
  };
}
