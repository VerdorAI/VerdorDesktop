/**
 * `[Renderer]` 活跃回合实况工作态与节点保活状态解耦推导模块（`design/0094`）。
 *
 * @remarks
 * 严格遵循 `design/0019`、`design/0052`（ADR）与 `design/0094` 实时运行反馈语义：
 * - **节点保活与会话活跃态彻底正交解耦**：节点是否断连完全由所属 `nodeId` 的独立保活状态
 *   （`nodeReconnecting` / `nodeConnectionStatus`）权威驱动，会话层彻底移除 30 秒静默误报 `stalled`；
 * - 状态优先级固定为：节点连接异常（`reconnecting` / `disconnected`） > `approval` > 运行中工具细化态（`reading` / `editing` / `running`） > `waiting_async` / `isBackgroundRunning` > 正文流式输出（`writing`） > 思考规划（`thinking`） > `idle`；
 * - **本轮累计 Token 真实透传**：仅消费 `latestTurnUsage`（来自 `usageUpdated.turnUsage`）并做正值合计，缺失时省略不伪造估算值；
 * - 纯函数零副作用，由局部 1 秒时钟 Hook 驱动，不向全局 Store 写入高频心跳状态。
 */

import {
  inferTaskCategory,
  type BackgroundTaskSummary__Output,
  type ConnectionStatus,
  type HarnessRuntimeState,
  type PendingApproval__Output,
  type SessionAsyncWaitSummary__Output,
  type SessionForegroundPhase__Output,
} from '@shared/types/index';
import { isAsyncSubagentSpawnTool } from './classifier';
import {
  resolveLocalizedVerbLabel,
  tChat,
  type ActivityVerbKind,
  type ExternalSubagentState,
  type SessionUsageSummary,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from './types';

// ==============================
// 导出心跳阈值与实况状态模型
// ==============================

/**
 * 历史兼容保留常量（30 秒）；`design/0094` 起会话在线态不再据此触发 `stalled` 红警。
 */
export const LIVE_STALL_THRESHOLD_MS = 30_000;

/**
 * 正文已输出且无运行中同步工具、仅剩活跃后台命令时，从「正在生成回复」平稳过渡为
 * 「后台运行中」的保守静默延迟阈值（3 秒，design/0081）。
 */
export const LIVE_BACKGROUND_SETTLE_DELAY_MS = 3_000;

/**
 * 本地兜底判定主会话正文静默后转入 `waiting_async` 的防抖阈值（2.5 秒，BUG 0195）。
 */
export const LIVE_ASYNC_WAIT_AFTER_TEXT_MS = 2_500;

/**
 * 本地兜底判定主会话异步工具完成后转入 `waiting_async` 的防抖阈值（4.0 秒，覆盖常规模型首字延迟，BUG 0195）。
 */
export const LIVE_ASYNC_WAIT_AFTER_TOOL_MS = 4_000;

/**
 * 本地兜底判定主会话思考或活跃工作间隙转入 `waiting_async` 的兜底静默阈值（15 秒），
 * 防止主对话思考停顿期间在运行态与等待态之间反复闪跳。
 */
export const LIVE_ASYNC_WAIT_AFTER_ACTIVE_WORK_MS = 15_000;

/**
 * 活跃回合的核心实时工作阶段枚举（同时驱动 {@link LiveActivitySvg} 与 `SemanticTailOrb` 动画形态）。
 *
 * @remarks
 * - `design/0052`、`design/0094` 与 `BUG 0195` 细化为 `thinking` / `reading` / `editing` / `running` / `writing` / `waiting_async` / `approval` / `reconnecting` / `disconnected` / `idle`；
 * - 保留 `'tool'`（渲染层按 `'running'` 呈现）与 `'stalled'` 作为向后兼容类型值，在线会话不再触发 30s `stalled`。
 */
export type LiveActivityPhase =
  | 'thinking'
  | 'reading'
  | 'editing'
  | 'running'
  | 'writing'
  | 'waiting_async'
  | 'tool'
  | 'approval'
  | 'reconnecting'
  | 'disconnected'
  | 'stalled'
  | 'idle';

/**
 * `waiting_async` 阶段下向 UI 暴露的精简等待物摘要与直达目标。
 */
export interface LiveAsyncWaitInfo {
  readonly subagentCount: number;
  readonly scheduleCount: number;
  readonly commandCount: number;
  readonly primarySubagentId?: string;
  readonly primaryTaskId?: string;
  readonly primaryTitle?: string;
}

/**
 * 推导 {@link LiveActivitySnapshot} 所需的只读输入上下文。
 */
export interface DeriveLiveActivityInput {
  /** 当前活跃回合；无运行回合时为 `null`。 */
  readonly activeTurn: TimelineTurn | null;
  /** 当前会话挂起等待人工确认的审批队列。 */
  readonly pendingApprovals: readonly PendingApproval__Output[];
  /** 最近一次收到实时帧或心跳的本地接收时间戳（Unix 毫秒）。 */
  readonly lastFrameReceivedUnixMs?: number;
  /** 最近一次父主线（非子代理/非心跳）活动时间戳（Unix 毫秒，BUG 0195）。 */
  readonly lastMainActivityUnixMs?: number;
  /** 最近一次父主线活动类别（BUG 0195）。 */
  readonly lastMainActivityKind?: 'thinking' | 'text' | 'tool_running' | 'tool_completed' | 'other';
  /** 本活跃回合是否已派发或观测到阻断型异步等待物（BUG 0195）。 */
  readonly turnDispatchedAsyncWaiter?: boolean;
  /** Daemon 权威前景静默阶段（优先采信，BUG 0195）。 */
  readonly foregroundPhase?: SessionForegroundPhase__Output | string | null;
  /** Daemon 权威异步等待物汇总（`foregroundPhase === WAITING_ASYNC` 时下发，BUG 0195）。 */
  readonly asyncWait?: SessionAsyncWaitSummary__Output | null;
  /** 当前会话外部子代理实况列表（供旧 Daemon 兼容兜底与快捷跳转，BUG 0195）。 */
  readonly externalSubagents?: readonly ExternalSubagentState[];
  /** 当前回合最近上报的真实 Token 用量（消费 `view.latestTurnUsage`，无数据时省略）。 */
  readonly latestTurnUsage?: SessionUsageSummary | null;
  /** 可选当前会话引擎实时运行态（用于乐观发送后后台唤醒期间展示「正在连接智能体」）。 */
  readonly harnessState?: HarnessRuntimeState | null;
  /** 可选当前会话合并后的后台任务列表（用于识别「正文已出且仅剩后台任务」保守态与直停入口，见 `design/0081`）。 */
  readonly activeBackgroundTasks?: readonly BackgroundTaskSummary__Output[];
  /** 当前会话归属节点的实时连接状态（取自 `useConnectionStore.devicesById[owningNodeId]`，`design/0094`）。 */
  readonly nodeConnectionStatus?: ConnectionStatus | null;
  /** 当前会话归属节点是否正处于节点级保活后台自动重连中（`design/0094`）。 */
  readonly nodeReconnecting?: boolean;
  /** 当前会话归属节点的后台重连尝试次数（`design/0094`）。 */
  readonly nodeReconnectAttempt?: number;
  /** 当前时钟时间戳（Unix 毫秒），默认取 `Date.now()`。 */
  readonly nowMs?: number;
}

/**
 * 供活跃轮次实时状态行与输入舱顶沿脉搏条共享的实时工作态快照。
 */
export interface LiveActivitySnapshot {
  /** 当前主工作阶段（驱动矢量状态动画与语义色调）。 */
  readonly phase: LiveActivityPhase;
  /** 面向人类阅读的简洁阶段标签（如「正在思考」「正在读取」「正在编辑」「正在执行」「正在生成回复」「等待后台完成」「后台运行中」「等待确认」「响应偏慢」「已就绪」）。 */
  readonly stageLabel: string;
  /** 当前正在推进的动作摘要（如正在执行的工具目标、审批提示、后台异步等待摘要或停滞提醒）。 */
  readonly detail: string;
  /** 本轮累计已用时间（非负整秒）。 */
  readonly elapsedSec: number;
  /** 距离上次收到事件帧的间隔秒数（非负整秒）。 */
  readonly lastFrameAgeSec: number;
  /** 本轮已完成工具步骤计数。 */
  readonly completedSteps: number;
  /** 本轮已出现的工具步骤总数。 */
  readonly totalSteps: number;
  /** 本轮次真实累计 Token 数（无真实上报时为 `undefined`，绝不伪造估算值）。 */
  readonly turnTotalTokens?: number;
  /** 当前回合是否仍处于运行中。 */
  readonly isRunning: boolean;
  /** 是否已达到或超过 30 秒无新帧的停滞阈值。 */
  readonly isStalled: boolean;
  /** 是否处于「主会话静默、等待子代理/定时任务/本轮异步命令」态（`BUG 0195`）。 */
  readonly isWaitingAsync?: boolean;
  /** `waiting_async` 态下的活跃异步等待物摘要与直达锚点。 */
  readonly asyncWaitInfo?: LiveAsyncWaitInfo;
  /** 是否命中「正文已输出 + 同步工具已清空 + 仅剩活跃后台命令」保守运行态（`design/0081`）。 */
  readonly isBackgroundRunning?: boolean;
  /** 当前回合关联的活跃后台命令任务集合（供输入舱顶沿与尾部状态行提供直停与查看日志入口）。 */
  readonly activeBackgroundTasks?: readonly BackgroundTaskSummary__Output[];
}

// ==============================
// 私有阶段映射与 Token 统计辅助
// ==============================

function deriveToolPhaseAndStage(verb: ActivityVerbKind): {
  readonly phase: LiveActivityPhase;
  readonly stageLabel: string;
} {
  switch (verb) {
    case 'read':
      return { phase: 'reading', stageLabel: tChat('heartbeat.reading') };
    case 'search':
      return { phase: 'reading', stageLabel: tChat('heartbeat.searching') };
    case 'edit':
      return { phase: 'editing', stageLabel: tChat('heartbeat.editing') };
    case 'approval':
    case 'question':
      return { phase: 'approval', stageLabel: tChat('heartbeat.waitingApproval') };
    case 'thinking':
      return { phase: 'thinking', stageLabel: tChat('heartbeat.thinking') };
    case 'plan':
      return { phase: 'thinking', stageLabel: tChat('activity.verbs.plan.active') };
    case 'exec':
    case 'git_commit':
    case 'git_push':
    case 'git_switch_repo':
    case 'subagent':
    case 'subsession':
    case 'tool':
    default:
      return { phase: 'running', stageLabel: tChat('heartbeat.running') };
  }
}

function resolveTurnTotalTokens(usage: SessionUsageSummary | null | undefined): number | undefined {
  if (!usage) return undefined;
  const direct =
    Math.max(0, usage.inputTokens || 0) +
    Math.max(0, usage.outputTokens || 0) +
    Math.max(0, usage.thoughtTokens || 0);
  if (direct > 0) return direct;
  const withCache =
    Math.max(0, usage.cacheReadTokens || 0) + Math.max(0, usage.cacheWriteTokens || 0);
  return withCache > 0 ? withCache : undefined;
}

function filterActiveBackgroundCommands(
  tasks: readonly BackgroundTaskSummary__Output[] | undefined,
): BackgroundTaskSummary__Output[] {
  if (!tasks || tasks.length === 0) return [];
  const out: BackgroundTaskSummary__Output[] = [];
  for (const task of tasks) {
    if (!task || task.status !== 'TASK_STATUS_RUNNING') continue;
    if ((task.kind || '').trim().toLowerCase() === 'daemon') continue;
    const category = inferTaskCategory(task);
    if (
      category === 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' ||
      category === 'TASK_CATEGORY_ACP_HOSTED_TERMINAL' ||
      category === 'TASK_CATEGORY_AGENT_PTY'
    ) {
      out.push(task);
    }
  }
  return out;
}

function filterActiveNonDurableSchedules(
  tasks: readonly BackgroundTaskSummary__Output[] | undefined,
): BackgroundTaskSummary__Output[] {
  if (!tasks || tasks.length === 0) return [];
  const out: BackgroundTaskSummary__Output[] = [];
  for (const task of tasks) {
    if (!task) continue;
    const category = inferTaskCategory(task);
    if (category !== 'TASK_CATEGORY_SCHEDULE_OR_TIMER') continue;
    if (task.scheduleMeta?.durable) continue;
    if (task.status === 'TASK_STATUS_SCHEDULED' || task.status === 'TASK_STATUS_RUNNING') {
      out.push(task);
    }
  }
  return out;
}

function filterRunningExternalSubagents(
  subagents: readonly ExternalSubagentState[] | undefined,
): ExternalSubagentState[] {
  if (!subagents || subagents.length === 0) return [];
  const out: ExternalSubagentState[] = [];
  for (const sub of subagents) {
    const st = (sub.state || '').trim().toLowerCase();
    if (st === 'running' || st === 'requires_action') {
      out.push(sub);
    }
  }
  return out;
}

function buildWaitingAsyncPresentation(info: LiveAsyncWaitInfo): {
  readonly stageLabel: string;
  readonly detail: string;
} {
  const title = info.primaryTitle?.trim() || '';
  if (info.subagentCount > 0) {
    return {
      stageLabel: tChat('heartbeat.waitingSubagent'),
      detail:
        info.subagentCount > 1
          ? tChat('heartbeat.waitingSubagentMultiple', {
              count: info.subagentCount,
              title: title || tChat('subagent.defaultRole'),
            })
          : title
            ? tChat('heartbeat.waitingSubagentSingle', { title })
            : tChat('heartbeat.waitingSubagentDefault'),
    };
  }
  if (info.scheduleCount > 0) {
    return {
      stageLabel: tChat('heartbeat.waitingSchedule'),
      detail:
        info.scheduleCount > 1
          ? tChat('heartbeat.waitingScheduleMultiple', {
              count: info.scheduleCount,
              title: title || tChat('heartbeat.waitingScheduleFallbackTitle'),
            })
          : title
            ? tChat('heartbeat.waitingScheduleSingle', { title })
            : tChat('heartbeat.waitingScheduleDefault'),
    };
  }
  return {
    stageLabel: tChat('heartbeat.waitingAsync'),
    detail:
      info.commandCount > 1
        ? tChat('heartbeat.waitingCommandMultiple', {
            count: info.commandCount,
            title: title || tChat('heartbeat.running'),
          })
        : title
          ? tChat('heartbeat.waitingCommandSingle', { title })
          : tChat('heartbeat.waitingAsyncDefault'),
  };
}

function isAsyncWaitDispatchTool(item: ToolCallTimelineItem | undefined): boolean {
  if (!item) return false;
  if (item.activity?.verb === 'subagent' || item.activity?.verb === 'subsession') return true;
  if (isAsyncSubagentSpawnTool(item.toolName, item.inputJson)) return true;
  const norm = item.toolName.trim().toLowerCase();
  return norm === 'schedule' || norm.endsWith('__schedule') || norm === 'manage_schedule';
}

function formatBackgroundRunningDetail(
  tasks: readonly BackgroundTaskSummary__Output[],
): string {
  const first = tasks[0];
  const title = first?.title?.trim() || first?.command?.trim() || tChat('heartbeat.running');
  if (tasks.length <= 1) {
    return tChat('heartbeat.backgroundRunningSingle', { title });
  }
  return tChat('heartbeat.backgroundRunningMultiple', { title, count: tasks.length });
}

// ==============================
// 导出纯推导函数与时钟格式化工具
// ==============================

/**
 * 根据活跃回合、待审批队列、本轮 Token 用量、活跃后台任务与最近帧接收时间戳推导统一的 {@link LiveActivitySnapshot}。
 *
 * @param input - 活跃回合与心跳时间输入快照
 * @returns 面向 UI 直接消费的不可变实况工作态快照
 */
export function deriveLiveActivitySnapshot(
  input: DeriveLiveActivityInput,
): LiveActivitySnapshot {
  const nowMs = input.nowMs ?? Date.now();
  const {
    activeTurn,
    pendingApprovals,
    lastFrameReceivedUnixMs,
    lastMainActivityUnixMs,
    lastMainActivityKind,
    turnDispatchedAsyncWaiter,
    foregroundPhase,
    asyncWait,
    externalSubagents,
    latestTurnUsage,
    harnessState,
    activeBackgroundTasks,
    nodeConnectionStatus,
    nodeReconnecting,
  } = input;
  const turnTotalTokens = resolveTurnTotalTokens(latestTurnUsage);
  const runningBgCmds = filterActiveBackgroundCommands(activeBackgroundTasks);
  const activeSchedules = filterActiveNonDurableSchedules(activeBackgroundTasks);
  const runningSubagents = filterRunningExternalSubagents(externalSubagents);
  const isTurnRunning = Boolean(activeTurn && activeTurn.status === 'running');
  const usageField = turnTotalTokens !== undefined ? { turnTotalTokens } : {};

  // 0. 节点级独立保活裁决置于最高优先级（design/0094）：
  // 无论会话处于运行态、等待审批、WAITING_ASYNC 或空闲态，只要所属节点报告重连中或已断开，
  // 立即诚实透传节点连接态并强制关闭静默隐藏门控（isWaitingAsync: false / isBackgroundRunning: false）。
  if (
    nodeReconnecting === true ||
    nodeConnectionStatus === 'disconnected' ||
    nodeConnectionStatus === 'error'
  ) {
    const startedAt =
      isTurnRunning &&
      activeTurn &&
      Number.isFinite(activeTurn.startedUnixMs) &&
      activeTurn.startedUnixMs > 0
        ? activeTurn.startedUnixMs
        : nowMs;
    const elapsedSec = isTurnRunning ? Math.floor(Math.max(0, nowMs - startedAt) / 1000) : 0;
    const baselineFrameMs =
      typeof lastFrameReceivedUnixMs === 'number' &&
      Number.isFinite(lastFrameReceivedUnixMs) &&
      lastFrameReceivedUnixMs > 0
        ? lastFrameReceivedUnixMs
        : startedAt;
    const lastFrameAgeSec = isTurnRunning
      ? Math.floor(Math.max(0, nowMs - baselineFrameMs) / 1000)
      : 0;
    const toolItems = activeTurn
      ? activeTurn.items.filter((item): item is ToolCallTimelineItem => item.kind === 'tool_call')
      : [];
    const completedSteps = toolItems.filter((item) => item.status === 'completed').length;
    const isReconnecting = nodeReconnecting === true;
    return {
      phase: isReconnecting ? 'reconnecting' : 'disconnected',
      stageLabel: isReconnecting
        ? tChat('heartbeat.nodeReconnecting')
        : tChat('heartbeat.nodeDisconnected'),
      detail: isReconnecting
        ? tChat('heartbeat.nodeReconnectingDetail')
        : tChat('heartbeat.nodeDisconnectedDetail'),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps: toolItems.length,
      ...usageField,
      isRunning: isTurnRunning,
      isStalled: false,
      isWaitingAsync: false,
      isBackgroundRunning: false,
    };
  }

  if (!activeTurn || activeTurn.status !== 'running') {
    if (pendingApprovals.length > 0) {
      const first = pendingApprovals[0];
      return {
        phase: 'approval',
        stageLabel: tChat('heartbeat.waitingApproval'),
        detail: first?.toolName
          ? tChat('heartbeat.waitingApprovalTarget', { target: first.toolName })
          : tChat('heartbeat.waitingApprovalDefault'),
        elapsedSec: 0,
        lastFrameAgeSec: 0,
        completedSteps: 0,
        totalSteps: 0,
        ...(turnTotalTokens !== undefined ? { turnTotalTokens } : {}),
        isRunning: false,
        isStalled: false,
      };
    }
    return {
      phase: 'idle',
      stageLabel: tChat('heartbeat.ready'),
      detail: tChat('heartbeat.readyDetail'),
      elapsedSec: 0,
      lastFrameAgeSec: 0,
      completedSteps: 0,
      totalSteps: 0,
      isRunning: false,
      isStalled: false,
    };
  }

  const startedAt =
    Number.isFinite(activeTurn.startedUnixMs) && activeTurn.startedUnixMs > 0
      ? activeTurn.startedUnixMs
      : nowMs;
  const elapsedMs = Math.max(0, nowMs - startedAt);
  const elapsedSec = Math.floor(elapsedMs / 1000);

  const baselineFrameMs =
    typeof lastFrameReceivedUnixMs === 'number' &&
    Number.isFinite(lastFrameReceivedUnixMs) &&
    lastFrameReceivedUnixMs > 0
      ? lastFrameReceivedUnixMs
      : startedAt;
  const lastFrameAgeMs = Math.max(0, nowMs - baselineFrameMs);
  const lastFrameAgeSec = Math.floor(lastFrameAgeMs / 1000);

  // 父主线独立静默时长：严禁被子代理输出、后台日志或心跳帧刷新（BUG 0195）。
  const baselineMainMs =
    typeof lastMainActivityUnixMs === 'number' &&
    Number.isFinite(lastMainActivityUnixMs) &&
    lastMainActivityUnixMs > 0
      ? lastMainActivityUnixMs
      : baselineFrameMs;
  const mainSilenceMs = Math.max(0, nowMs - baselineMainMs);

  const toolItems: ToolCallTimelineItem[] = [];
  let runningTool: ToolCallTimelineItem | null = null;
  let hasThinkingItem = false;
  let hasAssistantText = false;

  for (const item of activeTurn.items) {
    if (item.kind === 'tool_call') {
      toolItems.push(item);
      if (item.status === 'running') {
        runningTool = item;
      }
    } else if (item.kind === 'thinking') {
      hasThinkingItem = true;
    } else if (item.kind === 'assistant' && item.text.trim().length > 0) {
      hasAssistantText = true;
    }
  }

  const totalSteps = toolItems.length;
  const completedSteps = toolItems.filter((item) => item.status === 'completed').length;

  // 1. 人工审批永远具有最高优先级，且绝不误报为停滞
  if (pendingApprovals.length > 0) {
    const first = pendingApprovals[0];
    const target =
      first?.reason?.trim() || first?.toolName?.trim() || tChat('heartbeat.pendingOperation');
    return {
      phase: 'approval',
      stageLabel: tChat('heartbeat.waitingApproval'),
      detail:
        pendingApprovals.length > 1
          ? tChat('heartbeat.waitingApprovalMultiple', {
              target,
              count: pendingApprovals.length,
            })
          : tChat('heartbeat.waitingApprovalTarget', { target }),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
    };
  }

  // 1.5 权威非阻塞决策等待态（如活跃轮内 ask_question）：同样免疫 30s stalled 误判
  if (foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_DECISION') {
    return {
      phase: 'approval',
      stageLabel: tChat('heartbeat.waitingApproval'),
      detail: tChat('heartbeat.pendingOperation'),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
    };
  }

  const latestItem = activeTurn.items[activeTurn.items.length - 1];
  const isActivelyWriting =
    hasAssistantText && (!latestItem || latestItem.kind === 'assistant');

  // 2. 正在执行具体父主线同步工具调用（按动词细化 reading / editing / running；节点在线时永不因 30s 静默误报 stalled）
  if (runningTool) {
    const mapped = deriveToolPhaseAndStage(runningTool.activity.verb);
    const localizedVerb = resolveLocalizedVerbLabel(
      runningTool.activity.verb,
      runningTool.activity.verbLabel,
    );
    const verb = localizedVerb.active || mapped.stageLabel;
    const target = runningTool.activity.target || runningTool.toolName;
    const matchedBg = runningBgCmds.filter(
      (task) => task.toolCallId && task.toolCallId === runningTool.toolCallId,
    );
    const linkedBg = matchedBg.length > 0 ? matchedBg : runningBgCmds;
    return {
      phase: mapped.phase,
      stageLabel: mapped.stageLabel,
      detail: target ? `${verb} · ${target}` : verb,
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
      ...(linkedBg.length > 0 ? { activeBackgroundTasks: linkedBg } : {}),
    };
  }

  // 3. Daemon 权威前景静默态 WAITING_ASYNC（BUG 0195）：
  // 主会话已完成阶段性发言或派发且无挂起审批/同步工具，正等待子代理、非持久定时任务或本轮异步命令完成，
  // 免疫 30s 红色停滞误报，以沉静等待态呈现并暴露快捷定位入口。
  const normalizedFgPhase = String(foregroundPhase ?? '').trim();
  const isAuthoritativeWaitingAsync =
    normalizedFgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' || normalizedFgPhase === '4';
  if (isAuthoritativeWaitingAsync) {
    const info: LiveAsyncWaitInfo = {
      subagentCount: asyncWait?.activeSubagentCount ?? runningSubagents.length,
      scheduleCount: asyncWait?.activeScheduleCount ?? activeSchedules.length,
      commandCount: asyncWait?.activeCommandCount ?? runningBgCmds.length,
      ...(asyncWait?.primarySubagentId
        ? { primarySubagentId: asyncWait.primarySubagentId }
        : runningSubagents[0]?.subagentId
          ? { primarySubagentId: runningSubagents[0].subagentId }
          : {}),
      ...(asyncWait?.primaryTaskId
        ? { primaryTaskId: asyncWait.primaryTaskId }
        : activeSchedules[0]?.taskId
          ? { primaryTaskId: activeSchedules[0].taskId }
          : runningBgCmds[0]?.taskId
            ? { primaryTaskId: runningBgCmds[0].taskId }
            : {}),
      ...(asyncWait?.primaryTitle
        ? { primaryTitle: asyncWait.primaryTitle }
        : runningSubagents[0]?.title
          ? { primaryTitle: runningSubagents[0].title }
          : activeSchedules[0]?.title
            ? { primaryTitle: activeSchedules[0].title }
            : runningBgCmds[0]?.title
              ? { primaryTitle: runningBgCmds[0].title }
              : {}),
    };
    const presentation = buildWaitingAsyncPresentation(info);
    return {
      phase: 'waiting_async',
      stageLabel: presentation.stageLabel,
      detail: presentation.detail,
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
      isWaitingAsync: true,
      asyncWaitInfo: info,
      ...(runningBgCmds.length > 0 ? { activeBackgroundTasks: runningBgCmds } : {}),
    };
  }

  // 3.5 旧版 Daemon 兼容本地兜底 WAITING_ASYNC（仅在 foregroundPhase 缺省时生效）：
  // 存在运行中外部子代理或非持久定时任务，且主会话按 2.5s(正文/思考) / 4.0s(工具完成) 静默防抖已稳定。
  const hasServerForegroundPhase =
    normalizedFgPhase !== '' &&
    normalizedFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' &&
    normalizedFgPhase !== '0';
  const hasLocalSubOrScheduleWaiter =
    runningSubagents.length > 0 || activeSchedules.length > 0;
  if (!hasServerForegroundPhase && hasLocalSubOrScheduleWaiter && turnDispatchedAsyncWaiter !== false) {
    const latestCompletedTool =
      latestItem?.kind === 'tool_call' && latestItem.status === 'completed'
        ? latestItem
        : undefined;
    const afterText =
      lastMainActivityKind === 'text' ||
      (!lastMainActivityKind && isActivelyWriting);
    const completedOrdinarySyncTool =
      latestCompletedTool !== undefined && !isAsyncWaitDispatchTool(latestCompletedTool);
    const afterAsyncTool =
      (lastMainActivityKind === 'tool_completed' && !completedOrdinarySyncTool) ||
      (!lastMainActivityKind && isAsyncWaitDispatchTool(latestCompletedTool));
    const afterActiveWork =
      lastMainActivityKind === 'thinking' ||
      (lastMainActivityKind === 'tool_completed' && completedOrdinarySyncTool);
    const requiredQuiesceMs = afterText
      ? LIVE_ASYNC_WAIT_AFTER_TEXT_MS
      : afterAsyncTool
        ? LIVE_ASYNC_WAIT_AFTER_TOOL_MS
        : afterActiveWork
          ? LIVE_ASYNC_WAIT_AFTER_ACTIVE_WORK_MS
          : Number.POSITIVE_INFINITY;
    if (mainSilenceMs >= requiredQuiesceMs) {
      const info: LiveAsyncWaitInfo = {
        subagentCount: runningSubagents.length,
        scheduleCount: activeSchedules.length,
        commandCount: runningBgCmds.length,
        ...(runningSubagents[0]?.subagentId
          ? { primarySubagentId: runningSubagents[0].subagentId }
          : {}),
        ...(!runningSubagents[0] && activeSchedules[0]?.taskId
          ? { primaryTaskId: activeSchedules[0].taskId }
          : {}),
        ...(runningSubagents[0]?.title
          ? { primaryTitle: runningSubagents[0].title }
          : activeSchedules[0]?.title
            ? { primaryTitle: activeSchedules[0].title }
            : {}),
      };
      const presentation = buildWaitingAsyncPresentation(info);
      return {
        phase: 'waiting_async',
        stageLabel: presentation.stageLabel,
        detail: presentation.detail,
        elapsedSec,
        lastFrameAgeSec,
        completedSteps,
        totalSteps,
        ...usageField,
        isRunning: true,
        isStalled: false,
        isWaitingAsync: true,
        asyncWaitInfo: info,
        ...(runningBgCmds.length > 0 ? { activeBackgroundTasks: runningBgCmds } : {}),
      };
    }
  }

  // 4. 保守安全态（design/0081）：正文已出 + 无同步运行中工具 + 末尾为正文 + 存在活跃非守护后台命令且静默 >= 3s。
  // 绝不伪造 TurnSettled，仅向用户诚实呈现「后台运行中」并提供直停/查看日志脱困入口，同时抑制 30s 红色停滞误报。
  if (
    isActivelyWriting &&
    runningBgCmds.length > 0 &&
    mainSilenceMs >= LIVE_BACKGROUND_SETTLE_DELAY_MS
  ) {
    return {
      phase: 'running',
      stageLabel: tChat('heartbeat.backgroundRunning'),
      detail: formatBackgroundRunningDetail(runningBgCmds),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
      isBackgroundRunning: true,
      activeBackgroundTasks: runningBgCmds,
    };
  }

  // 5. 正在流式输出正文或推理思考（节点在线时永不因 30s 静默误报 stalled，由节点级保活权威裁决断连）
  if (isActivelyWriting) {
    return {
      phase: 'writing',
      stageLabel: tChat('heartbeat.writing'),
      detail: tChat('heartbeat.writingDetail'),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
      ...(runningBgCmds.length > 0 ? { activeBackgroundTasks: runningBgCmds } : {}),
    };
  }

  // 4.5 乐观发送后后台正在唤醒或重连智能体，且尚未产出任何工具/思考/正文进展
  const isWaitingForAgentWake =
    (harnessState === 'HARNESS_RUNTIME_STATE_WAKING' ||
      harnessState === 'HARNESS_RUNTIME_STATE_DORMANT' ||
      harnessState === 'HARNESS_RUNTIME_STATE_REOPENING') &&
    !hasThinkingItem &&
    !hasAssistantText &&
    toolItems.length === 0;

  if (isWaitingForAgentWake) {
    return {
      phase: 'thinking',
      stageLabel: tChat('heartbeat.connectingAgent'),
      detail: tChat('heartbeat.connectingAgentDetail'),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: false,
    };
  }

  const latestCompletedTool = toolItems.length > 0 ? toolItems[toolItems.length - 1] : null;
  const detail = hasThinkingItem
    ? tChat('heartbeat.planningNext')
    : latestCompletedTool
      ? tChat('heartbeat.completedSummarizing', {
          verb: resolveLocalizedVerbLabel(
            latestCompletedTool.activity.verb,
            latestCompletedTool.activity.verbLabel,
          ).done,
        })
      : tChat('heartbeat.understandingContext');

  return {
    phase: 'thinking',
    stageLabel: tChat('heartbeat.thinking'),
    detail,
    elapsedSec,
    lastFrameAgeSec,
    completedSteps,
    totalSteps,
    ...usageField,
    isRunning: true,
    isStalled: false,
  };
}

/**
 * 将累计秒数格式化为等宽时钟字符串（`MM:SS` 或 `HH:MM:SS`）。
 *
 * @param elapsedSec - 非负累计秒数
 * @returns 两位补零的时钟字符串
 */
export function formatElapsedClock(elapsedSec: number): string {
  const safe = Number.isFinite(elapsedSec) && elapsedSec > 0 ? Math.floor(elapsedSec) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * 将本轮累计 Token 数格式化为紧凑人类可读字符串（如 `640 tokens`、`6.8k tokens`）。
 *
 * @param totalTokens - 正整数 Token 数
 * @returns 紧凑 Token 摘要文本
 */
export function formatCompactTurnTokens(totalTokens: number): string {
  const safe = Number.isFinite(totalTokens) && totalTokens > 0 ? Math.round(totalTokens) : 0;
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(2)}M tokens`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(1)}k tokens`;
  }
  return `${safe} tokens`;
}
