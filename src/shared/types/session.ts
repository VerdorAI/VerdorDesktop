/**
 * `[Shared]` Agent 会话生命周期、指令载荷与流式快照同步事件类型。
 *
 * @remarks
 * 本模块仅包含 TypeScript 类型定义与 Proto 类型重导出，运行于 `[Shared]` 共享层，
 * 不依赖 Node、Electron 或 DOM 运行时。
 */

import type { ApprovalDecisionKind } from '../gen/verdor/core/v1/ApprovalDecisionKind';
import type { DeleteSessionResponse__Output } from '../gen/verdor/core/v1/DeleteSessionResponse';
import type { GetSessionSnapshotResponse__Output } from '../gen/verdor/core/v1/GetSessionSnapshotResponse';
import type { HarnessKind } from '../gen/verdor/core/v1/HarnessKind';
import type { PendingApproval__Output } from '../gen/verdor/core/v1/PendingApproval';
import type { SendSessionCommandRequest } from '../gen/verdor/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse__Output } from '../gen/verdor/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame__Output } from '../gen/verdor/core/v1/SessionServerFrame';
import type { SessionSummary__Output } from '../gen/verdor/core/v1/SessionSummary';
import type { StoredMessage__Output } from '../gen/verdor/core/v1/StoredMessage';
import type { WorktreeMode } from '../gen/verdor/core/v1/WorktreeMode';

// ==============================
// Proto 会话领域类型重导出
// ==============================

export type {
  ApprovalDecisionKind,
  DeleteSessionResponse__Output,
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
  SendSessionCommandRequest,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
  StoredMessage__Output,
};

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
  /** 可选复用的虚拟项目 ID。 */
  projectId?: string;
  /** 可选初始挂载的已登记项目库 ID 列表（`projectId` 与 `repoIds` 均为空时开启 0 挂载直聊）。 */
  repoIds?: string[];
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
    /** 用户输入的提示词正文。 */
    prompt: string;
    /** `@` 引用的工作区相对路径或实体标识列表。 */
    mentions?: string[];
    /** 覆盖本轮对话使用的模型提供方 ID。 */
    modelProvider?: string;
    /** 覆盖本轮对话使用的模型 ID。 */
    modelId?: string;
  };
  /** 在当前轮次运行中注入纠偏引导文本（需 Harness 支持 `supportsSteer`）。 */
  steer?: {
    /** 注入的引导指令文本。 */
    text: string;
  };
  /** 在当前轮次结束后追加跟进输入（需 Harness 支持 `supportsFollowUp`）。 */
  followUp?: {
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
  };
  /** 执行内置或 Harness 注册的斜杠命令。 */
  slashCommand?: {
    /** 斜杠命令名称（不含前导 `/` 或遵循服务端约定）。 */
    name: string;
    /** 命令参数列表。 */
    args?: string[];
    /** 原始完整斜杠命令行输入文本。 */
    rawInput?: string;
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
