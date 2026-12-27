/**
 * `[Renderer]` 活跃回合实况工作态、心跳活跃度与 30 秒停滞检测纯函数推导模块。
 *
 * @remarks
 * 严格遵循 `design/0019` 与 `design/0052`（ADR）实时运行反馈语义：
 * - 状态优先级固定为：`approval` > `stalled`（`>= 30s` 无新帧） > 运行中工具细化态（`reading` / `editing` / `running`） > 正文流式输出（`writing`） > 思考规划（`thinking`） > `idle`；
 * - **人工审批豁免误报**：当存在挂起审批（`pendingApprovals.length > 0`）时，恒返回 `'approval'`，绝不误判为停滞；
 * - **本轮累计 Token 真实透传**：仅消费 `latestTurnUsage`（来自 `usageUpdated.turnUsage`）并做正值合计，缺失时省略不伪造估算值；
 * - 纯函数零副作用，由局部 1 秒时钟 Hook 驱动，不向全局 Store 写入高频心跳状态。
 */

import {
  inferTaskCategory,
  type BackgroundTaskSummary__Output,
  type HarnessRuntimeState,
  type PendingApproval__Output,
} from '@shared/types/index';
import {
  resolveLocalizedVerbLabel,
  tChat,
  type ActivityVerbKind,
  type SessionUsageSummary,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from './types';

// ==============================
// 导出心跳阈值与实况状态模型
// ==============================

/**
 * 连续未收到新事件帧触发「响应偏慢 / 停滞提醒」的阈值（30 秒）。
 */
export const LIVE_STALL_THRESHOLD_MS = 30_000;

/**
 * 正文已输出且无运行中同步工具、仅剩活跃后台命令时，从「正在生成回复」平稳过渡为
 * 「后台运行中」的保守静默延迟阈值（3 秒，design/0081）。
 */
export const LIVE_BACKGROUND_SETTLE_DELAY_MS = 3_000;

/**
 * 活跃回合的核心实时工作阶段枚举（同时驱动 {@link LiveActivitySvg} 与 `SemanticTailOrb` 动画形态）。
 *
 * @remarks
 * - `design/0052` 细化为 `thinking` / `reading` / `editing` / `running` / `writing` / `approval` / `stalled` / `idle`；
 * - 保留 `'tool'` 作为向后兼容别名，渲染层自动按 `'running'` 形态呈现。
 */
export type LiveActivityPhase =
  | 'thinking'
  | 'reading'
  | 'editing'
  | 'running'
  | 'writing'
  | 'tool'
  | 'approval'
  | 'stalled'
  | 'idle';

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
  /** 当前回合最近上报的真实 Token 用量（消费 `view.latestTurnUsage`，无数据时省略）。 */
  readonly latestTurnUsage?: SessionUsageSummary | null;
  /** 可选当前会话引擎实时运行态（用于乐观发送后后台唤醒期间展示「正在连接智能体」）。 */
  readonly harnessState?: HarnessRuntimeState | null;
  /** 可选当前会话合并后的后台任务列表（用于识别「正文已出且仅剩后台任务」保守态与直停入口，见 `design/0081`）。 */
  readonly activeBackgroundTasks?: readonly BackgroundTaskSummary__Output[];
  /** 当前时钟时间戳（Unix 毫秒），默认取 `Date.now()`。 */
  readonly nowMs?: number;
}

/**
 * 供活跃轮次实时状态行与输入舱顶沿脉搏条共享的实时工作态快照。
 */
export interface LiveActivitySnapshot {
  /** 当前主工作阶段（驱动矢量状态动画与语义色调）。 */
  readonly phase: LiveActivityPhase;
  /** 面向人类阅读的简洁阶段标签（如「正在思考」「正在读取」「正在编辑」「正在执行」「正在生成回复」「后台运行中」「等待确认」「响应偏慢」「已就绪」）。 */
  readonly stageLabel: string;
  /** 当前正在推进的动作摘要（如正在执行的工具目标、审批提示、后台运行摘要或停滞提醒）。 */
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
    latestTurnUsage,
    harnessState,
    activeBackgroundTasks,
  } = input;
  const turnTotalTokens = resolveTurnTotalTokens(latestTurnUsage);
  const runningBgCmds = filterActiveBackgroundCommands(activeBackgroundTasks);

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
  const usageField = turnTotalTokens !== undefined ? { turnTotalTokens } : {};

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

  const latestItem = activeTurn.items[activeTurn.items.length - 1];
  const isActivelyWriting =
    hasAssistantText && (!latestItem || latestItem.kind === 'assistant');

  // 1.5 保守安全态（design/0081）：正文已出 + 无同步运行中工具 + 末尾为正文 + 存在活跃后台命令且静默 >= 3s。
  // 绝不伪造 TurnSettled，仅向用户诚实呈现「后台运行中」并提供直停/查看日志脱困入口，同时抑制 30s 红色停滞误报。
  if (
    isActivelyWriting &&
    !runningTool &&
    runningBgCmds.length > 0 &&
    lastFrameAgeMs >= LIVE_BACKGROUND_SETTLE_DELAY_MS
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

  // 2. 超过 30 秒未收到任何事件或心跳帧 -> 诚实提醒响应偏慢（长耗时后台命令明确存活时不误报红警）
  const hasRunningToolBackedByBg = Boolean(runningTool && runningBgCmds.length > 0);
  if (lastFrameAgeMs >= LIVE_STALL_THRESHOLD_MS && !hasRunningToolBackedByBg) {
    return {
      phase: 'stalled',
      stageLabel: tChat('heartbeat.stalled'),
      detail: tChat('heartbeat.stalledDetail', { seconds: lastFrameAgeSec }),
      elapsedSec,
      lastFrameAgeSec,
      completedSteps,
      totalSteps,
      ...usageField,
      isRunning: true,
      isStalled: true,
      ...(runningBgCmds.length > 0 ? { activeBackgroundTasks: runningBgCmds } : {}),
    };
  }

  // 3. 正在执行具体工具调用（按动词细化 reading / editing / running）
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

  // 4. 正在流式输出正文或推理思考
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
