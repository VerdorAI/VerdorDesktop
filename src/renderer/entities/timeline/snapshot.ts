/**
 * `[Renderer]` 会话全量快照水合器（Snapshot Hydrator）模块。
 *
 * @remarks
 * 将守护进程 `GetSessionSnapshot` 返回的持久化消息块、挂起审批列表与近期增量帧
 * 还原为结构化的 {@link SessionViewState}，物理隔离已提交历史回合 `committedTurns` 与
 * 当前活跃回合 `activeTurn`。
 */

import {
  mergeToolInvocationMeta,
  normalizePendingApproval,
  normalizeToolInvocationMeta,
  type GetSessionSnapshotResponse__Output,
  type ListSessionMessagesResponse__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { applyDeliveryQueue } from './session-delivery';
import { classifyActivityStep } from './classifier';
import { completedSubSessionId } from './subsession-notice';
import { applySessionFrame, compareSeq, flattenTurns, parseTimestamp } from './reducer';
import { buildContextWindow, buildUsage, settleRunningItemsForTerminalTurn } from './reducer-helpers';
import { hydrateSessionPlans } from './reducer-plans';
import {
  applySessionTasksToTimeline,
  mergeToolInputJson,
  resolveEnrichedToolName,
} from './reducer-tools';
import {
  isExternalSubagentFrame,
  linkSubagentToParentTool,
  mergeExternalSubagentSnapshots,
} from './reducer-subagents';
import { storedMessagesToTurns } from './stored-messages';
import {
  mergeContinuationMarkers,
  normalizeContinuationOperation,
  type RepoContext,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
} from './types';

// ==============================
// 兼容重导出序号比较与回合扁平化工具
// ==============================

export { compareSeq, flattenTurns };

// ==============================
// 私有初始仓库上下文提取辅助
// ==============================

function extractInitialRepoContext(
  snapshot: GetSessionSnapshotResponse__Output,
): RepoContext | null {
  const rawRoot = snapshot.session?.effectiveCwd || snapshot.session?.workspaceRoot || '';
  if (!rawRoot) return null;
  const normalized = rawRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalized.split('/').filter(Boolean);
  const repo = segments[segments.length - 1] || normalized;
  return {
    repo,
    ...(snapshot.session?.worktreeBranch ? { branch: snapshot.session.worktreeBranch } : {}),
    ...(snapshot.session?.worktreePath ? { worktreePath: snapshot.session.worktreePath } : {}),
  };
}

/**
 * 为跨页合并与快照刷新边界去重生成规范条目键。
 *
 * @remarks
 * - 实时流式帧（`userTurnCommitted` / `steerCommitted`）生成的用户条目 ID 为裸 `messageId`，
 *   而 SQLite 水合（`storedMessagesToTurns`）生成的用户条目 ID 为 `${messageId}-text-0` 或
 *   `${messageId}-attachment-0`。统一归一化后可彻底消除同一消息跨页/刷新时产生双气泡，
 *   同时确保不同 `messageId` 即使文本完全相同也绝不会被误去重。
 */
function canonicalTurnItemDedupKey(item: TimelineItem): string {
  if (item.kind === 'user') {
    const baseId = item.id.replace(/-(?:text|attachment)-0$/, '');
    return `user:${baseId}`;
  }
  if (item.kind === 'tool_call') {
    return `tool:${item.toolCallId}`;
  }
  if (item.kind === 'quick_shell') {
    return `quick_shell:${item.block.taskId || item.messageId || item.id}`;
  }
  return `${item.kind}:${item.id}`;
}

/**
 * 将同 `turnId` 的较早条目无损前插合并到目标回合中，并按规范键去重。
 */
function mergeOlderItemsIntoTurn(older: TimelineTurn, target: TimelineTurn): TimelineTurn {
  const seen = new Set(target.items.map(canonicalTurnItemDedupKey));
  const prepended = older.items.filter((item) => {
    const key = canonicalTurnItemDedupKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (
    prepended.length === 0 &&
    target.requestedModel !== undefined &&
    target.segmentId !== undefined &&
    older.startedUnixMs >= target.startedUnixMs
  ) {
    return target;
  }
  return {
    ...target,
    requestedModel: target.requestedModel ?? older.requestedModel,
    segmentId: target.segmentId ?? older.segmentId,
    segmentProviderId: target.segmentProviderId ?? older.segmentProviderId,
    segmentHarnessKind: target.segmentHarnessKind ?? older.segmentHarnessKind,
    items: prepended.length > 0 ? [...prepended, ...target.items] : target.items,
    startedUnixMs: Math.min(older.startedUnixMs, target.startedUnixMs),
  };
}

function isHistoricalTurnContentEvent(event: string | undefined): boolean {
  return (
    event === 'userTurnCommitted' ||
    event === 'steerCommitted' ||
    event === 'followUpCommitted' ||
    event === 'textDelta' ||
    event === 'thinkingDelta' ||
    event === 'toolCallStarted' ||
    event === 'toolCallDelta' ||
    event === 'toolCallCompleted' ||
    event === 'nativeToolUpdated' ||
    event === 'turnSettled' ||
    event === 'turnAborted' ||
    event === 'turnFailed' ||
    event === 'turnError' ||
    event === 'slashCommandOutput'
  );
}

// ==============================
// 公开会话快照水合函数
// ==============================

/**
 * 从 `GetSessionSnapshotResponse` 响应中水合构建结构化的 {@link SessionViewState}。
 *
 * @remarks
 * 水合策略与边界契约：
 * - **物理回合隔离**：按 `turnId` 顺序归组全部持久化消息块；仅当 `session.turnStatus` 为
 *   `'TURN_STATUS_RUNNING'` 且匹配 `session.activeTurnId` 时将该轮置入 `activeTurn`，
 *   其余轮次全部冻结为不可变 `committedTurns`；
 * - **工具配对与活动分类**：将 `toolUse` 与后续匹配的 `toolResult` 配对合并为单个
 *   {@link ToolCallTimelineItem}，沿时间轴追踪仓库切换上下文（`git_switch_repo`）；
 * - **无持久化消息与活跃轮增量回放**：当存在 `snapshot.recentEvents` 时按 `BigInt` 序号升序排序后
 *   启用 `allowReplay = true` 重放；已从 `snapshot.messages` 完整水合的历史已提交轮次与已落盘用户消息
 *   自动去重跳过，从而在运行中切换会话后完整保留活跃轮次已执行/执行中的工具调用与流式输出。
 *
 * @param snapshot - 守护进程返回的会话全量快照响应对象
 * @returns 初始化完成的不可变 {@link SessionViewState}
 *
 * @example
 * ```ts
 * const viewState = hydrateSessionSnapshot(snapshotResponse);
 * ```
 */
// 将有序持久化消息切片转换为按 turnId 归组的 TimelineTurn 列表已收口至 `./stored-messages.ts`。

function enrichCommittedTurnToolMetadata(
  state: SessionViewState,
  params: {
    readonly toolCallId: string;
    readonly toolName?: string;
    readonly inputJson?: string;
    readonly linkedSubagentId?: string;
    readonly recognitionTier?: string;
    readonly toolMeta?: ToolInvocationMeta__Output | null;
  },
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const cleanTcId = params.toolCallId.trim();
  const cleanLinked = (params.linkedSubagentId ?? '').trim();
  const incomingName = (params.toolName ?? '').trim();
  const incomingInput = params.inputJson ?? '';
  const recognitionTier = (params.recognitionTier ?? '').trim();
  const incomingMeta = normalizeToolInvocationMeta(params.toolMeta) ?? null;
  if (!cleanTcId || (!cleanLinked && !incomingName && !incomingInput && !incomingMeta)) {
    return compareSeq(nextLatestSeq, state.latestSeq) > 0
      ? { ...state, latestSeq: nextLatestSeq }
      : state;
  }
  let changed = false;
  const enrichTurn = (turn: TimelineTurn): TimelineTurn => {
    let turnChanged = false;
    const nextItems = turn.items.map((item) => {
      if (item.kind !== 'tool_call' || item.toolCallId !== cleanTcId) {
        return item;
      }
      const nextToolName = incomingName
        ? resolveEnrichedToolName(item.toolName, incomingName)
        : item.toolName;
      const nextInputJson = incomingInput
        ? mergeToolInputJson(item.inputJson, incomingInput)
        : item.inputJson;
      const nextLinked = cleanLinked || item.linkedSubagentId || '';
      const nextTier = recognitionTier || item.recognitionTier || '';
      const nextMeta = mergeToolInvocationMeta(item.toolMeta, incomingMeta);
      if (
        nextToolName === item.toolName &&
        nextInputJson === item.inputJson &&
        nextLinked === (item.linkedSubagentId || '') &&
        nextTier === (item.recognitionTier || '') &&
        nextMeta === item.toolMeta
      ) {
        return item;
      }
      turnChanged = true;
      changed = true;
      const activity = classifyActivityStep(
        nextToolName,
        nextInputJson,
        item.output,
        state.currentRepoContext,
        {
          previousFilePath: item.activity.filePath,
          ...(nextLinked ? { linkedSubagentId: nextLinked } : {}),
          ...(nextTier ? { recognitionTier: nextTier } : {}),
        },
      );
      return {
        ...item,
        toolName: nextToolName,
        inputJson: nextInputJson,
        ...(nextLinked ? { linkedSubagentId: nextLinked } : {}),
        ...(nextTier ? { recognitionTier: nextTier } : {}),
        ...(nextMeta ? { toolMeta: nextMeta } : {}),
        activity,
        ...(activity.diffStats
          ? { diffStats: activity.diffStats }
          : item.diffStats
            ? { diffStats: item.diffStats }
            : {}),
        ...(activity.git ? { gitEvent: activity.git } : {}),
      };
    });
    return turnChanged ? { ...turn, items: nextItems } : turn;
  };
  const nextCommitted = state.committedTurns.map(enrichTurn);
  const nextActive = state.activeTurn ? enrichTurn(state.activeTurn) : state.activeTurn;

  const nextSubagents = cleanLinked
    ? linkSubagentToParentTool(state.externalSubagents, cleanLinked, cleanTcId, ts)
    : state.externalSubagents;
  const subagentsChanged =
    nextSubagents.length !== state.externalSubagents.length ||
    nextSubagents.some((s, idx) => s !== state.externalSubagents[idx]);

  if (!changed && !subagentsChanged) {
    return compareSeq(nextLatestSeq, state.latestSeq) > 0
      ? { ...state, latestSeq: nextLatestSeq }
      : state;
  }
  return {
    ...state,
    latestSeq: compareSeq(nextLatestSeq, state.latestSeq) > 0 ? nextLatestSeq : state.latestSeq,
    committedTurns: changed ? nextCommitted : state.committedTurns,
    activeTurn: changed ? nextActive : state.activeTurn,
    items: changed ? flattenTurns(nextCommitted, nextActive) : state.items,
    externalSubagents: nextSubagents,
  };
}

function enrichCommittedTurnToolLink(
  state: SessionViewState,
  toolCallId: string,
  linkedSubagentId: string,
  recognitionTier: string,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  return enrichCommittedTurnToolMetadata(
    state,
    { toolCallId, linkedSubagentId, recognitionTier },
    nextLatestSeq,
    ts,
  );
}

/**
 * 将 `GetSessionSnapshot` 全量响应水合为不可变 {@link SessionViewState}（`design/0019`、`incidents/0016`）。
 *
 * @param snapshot - 服务端返回的会话快照响应
 * @param deliveryDrafts - 可选需保留的本窗口运行中投递草稿映射
 * @returns 初始化完成的会话视图状态对象
 */
export function hydrateSessionSnapshot(
  snapshot: GetSessionSnapshotResponse__Output,
  deliveryDrafts?: SessionViewState['deliveryDrafts'],
): SessionViewState {
  const initialRepoContext = extractInitialRepoContext(snapshot);
  const { turns, flatItems, repoContext, subSessionCompletions } = storedMessagesToTurns(
    snapshot.messages ?? [],
    initialRepoContext,
  );

  const sessionActiveTurnId = snapshot.session?.activeTurnId ?? '';
  const turnStatus = snapshot.session?.turnStatus ?? 'TURN_STATUS_UNSPECIFIED';
  const isLiveRunning = turnStatus === 'TURN_STATUS_RUNNING' && Boolean(sessionActiveTurnId);

  // 从快照自带的 recentEvents 中按 seq 升序提取各轮次终态结算信息（状态与失败原因），
  // 确保失败/未送达轮次在刷新或切回会话后仍保留 failed 状态与错误说明，不被静默抹平为 completed（BUG 0159）。
  const settledMetaByTurnId = new Map<
    string,
    {
      status: TimelineTurn['status'];
      errorMessage?: string;
      errorReason?: string;
      errorMetadata?: Readonly<Record<string, string>>;
      settledUnixMs?: number;
    }
  >();
  if (snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    const orderedSettlements = [...snapshot.recentEvents]
      .filter((frame) => frame.event === 'turnSettled' && Boolean(frame.turnId) && Boolean(frame.turnSettled))
      .sort((a, b) => compareSeq(a.seq || '0', b.seq || '0'));
    for (const frame of orderedSettlements) {
      const ev = frame.turnSettled!;
      const mappedStatus: TimelineTurn['status'] =
        ev.status === 'TURN_STATUS_FAILED'
          ? 'failed'
          : ev.status === 'TURN_STATUS_ABORTED'
            ? 'aborted'
            : ev.status === 'TURN_STATUS_RUNNING'
              ? 'running'
              : 'completed';
      const errMsg = ev.errorMessage?.trim();
      const errReason = ev.errorReason?.trim();
      const errMeta =
        ev.errorMetadata && Object.keys(ev.errorMetadata).length > 0
          ? { ...ev.errorMetadata }
          : undefined;
      const ts = Number(frame.timestampUnixMs) || undefined;
      settledMetaByTurnId.set(frame.turnId, {
        status: mappedStatus,
        ...(mappedStatus === 'failed' && errMsg ? { errorMessage: errMsg } : {}),
        ...(mappedStatus === 'failed' && errReason ? { errorReason: errReason } : {}),
        ...(mappedStatus === 'failed' && errMeta ? { errorMetadata: errMeta } : {}),
        ...(ts ? { settledUnixMs: ts } : {}),
      });
    }
  }

  const committedTurns: TimelineTurn[] = [];
  let activeTurn: TimelineTurn | null = null;

  for (let idx = 0; idx < turns.length; idx += 1) {
    const turn = turns[idx]!;
    if (isLiveRunning && turn.turnId === sessionActiveTurnId) {
      activeTurn = {
        ...turn,
        status: 'running',
        settledUnixMs: undefined,
      };
    } else {
      const settledMeta = settledMetaByTurnId.get(turn.turnId);
      const isTrailingTurnWithoutAssistant =
        idx === turns.length - 1 &&
        !isLiveRunning &&
        turnStatus === 'TURN_STATUS_FAILED' &&
        !turn.items.some(
          (item) =>
            item.kind === 'assistant' ||
            item.kind === 'thinking' ||
            item.kind === 'tool_call' ||
            item.kind === 'approval_resolved' ||
            item.kind === 'quick_shell',
        );
      const resolvedStatus: TimelineTurn['status'] =
        settledMeta && settledMeta.status !== 'running'
          ? settledMeta.status
          : turn.status === 'aborted' || turn.status === 'failed'
            ? turn.status
            : isTrailingTurnWithoutAssistant
              ? 'failed'
              : 'completed';
      const terminalStatus =
        resolvedStatus === 'aborted' || resolvedStatus === 'failed' ? resolvedStatus : 'completed';
      const settledItems = settleRunningItemsForTerminalTurn(turn.items, terminalStatus);
      const resolvedErrorMessage = settledMeta?.errorMessage ?? turn.errorMessage;
      const resolvedErrorReason = settledMeta?.errorReason ?? turn.errorReason;
      const resolvedErrorMetadata = settledMeta?.errorMetadata ?? turn.errorMetadata;
      const resolvedSettledUnixMs = settledMeta?.settledUnixMs ?? turn.settledUnixMs;
      committedTurns.push(
        settledItems === turn.items &&
          resolvedStatus === turn.status &&
          resolvedErrorMessage === turn.errorMessage &&
          resolvedErrorReason === turn.errorReason &&
          resolvedErrorMetadata === turn.errorMetadata &&
          resolvedSettledUnixMs === turn.settledUnixMs
          ? turn
          : {
              ...turn,
              status: resolvedStatus,
              items: settledItems,
              ...(resolvedErrorMessage ? { errorMessage: resolvedErrorMessage } : {}),
              ...(resolvedErrorReason ? { errorReason: resolvedErrorReason } : {}),
              ...(resolvedErrorMetadata ? { errorMetadata: resolvedErrorMetadata } : {}),
              ...(resolvedSettledUnixMs !== undefined ? { settledUnixMs: resolvedSettledUnixMs } : {}),
            },
      );
    }
  }

  const fallbackOldestSeq = snapshot.messages?.[0]?.seq || '0';
  const oldestMessageSeq =
    snapshot.oldestMessageSeq && snapshot.oldestMessageSeq !== '0'
      ? snapshot.oldestMessageSeq
      : fallbackOldestSeq;

  const rawSnapshot = snapshot as unknown as Record<string, unknown>;
  const snapshotLatestContextWindow = buildContextWindow(
    snapshot.latestContextWindow ??
      (rawSnapshot.latest_context_window as Parameters<typeof buildContextWindow>[0]),
  );
  const initialMarkers = mergeContinuationMarkers(
    [],
    (snapshot.continuationMarkers ?? rawSnapshot.continuation_markers) as readonly unknown[] | undefined,
  );
  const initialActiveContinuation = normalizeContinuationOperation(
    snapshot.activeContinuation ?? rawSnapshot.active_continuation,
  );

  const initialApprovalExecutions: Record<string, NonNullable<GetSessionSnapshotResponse__Output['approvalExecutions']>[number]> = {};
  for (const exec of snapshot.approvalExecutions ?? []) {
    if (exec?.approvalId) {
      initialApprovalExecutions[exec.approvalId] = exec;
    }
  }
  const initialPlans = hydrateSessionPlans(snapshot.plans);

  const initialExternalSubagents = mergeExternalSubagentSnapshots(
    [],
    snapshot.externalSubagents,
    Date.now(),
  );

  // 为运行中快照精确水合最近一次父主线活动时间，严禁以快照到达时刻冲掉真实静默基线（BUG 0195）。
  let initialMainActivityMs: number | undefined;
  let initialMainActivityKind: SessionViewState['lastMainActivityKind'];
  if (isLiveRunning) {
    const serverMainMs = parseTimestamp(snapshot.runtimeState?.lastMainActivityUnixMs);
    if (serverMainMs > 0) {
      initialMainActivityMs = serverMainMs;
    } else if (snapshot.recentEvents && snapshot.recentEvents.length > 0) {
      const orderedDesc = [...snapshot.recentEvents].sort((a, b) =>
        compareSeq(b.seq || '0', a.seq || '0'),
      );
      for (const ev of orderedDesc) {
        if (ev.turnId && ev.turnId !== sessionActiveTurnId) continue;
        if (isExternalSubagentFrame(ev)) continue;
        if (
          ev.event === 'textDelta' ||
          ev.event === 'thinkingDelta' ||
          ev.event === 'toolCallStarted' ||
          ev.event === 'toolCallDelta' ||
          ev.event === 'toolCallCompleted' ||
          ev.event === 'userTurnCommitted'
        ) {
          const evTs = parseTimestamp(ev.timestampUnixMs);
          if (evTs > 0) {
            initialMainActivityMs = evTs;
            initialMainActivityKind =
              ev.event === 'textDelta'
                ? 'text'
                : ev.event === 'thinkingDelta'
                  ? 'thinking'
                  : ev.event === 'toolCallCompleted'
                    ? 'tool_completed'
                    : ev.event === 'toolCallStarted' || ev.event === 'toolCallDelta'
                      ? 'tool_running'
                      : 'other';
            break;
          }
        }
      }
    }
    if (initialMainActivityMs === undefined && activeTurn?.startedUnixMs) {
      initialMainActivityMs = activeTurn.startedUnixMs;
    }
  }
  const initialDispatchedAsync = isLiveRunning
    ? snapshot.runtimeState?.foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      initialExternalSubagents.some((s) => {
        const st = (s.state || '').trim().toLowerCase();
        return st === 'running' || st === 'requires_action';
      }) ||
      (snapshot.sessionTasks ?? []).some(
        (task) =>
          task.category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER' &&
          !task.scheduleMeta?.durable &&
          (task.status === 'TASK_STATUS_SCHEDULED' || task.status === 'TASK_STATUS_RUNNING'),
      )
    : undefined;

  let state: SessionViewState = {
    session: snapshot.session ?? null,
    latestSeq: snapshot.latestSeq || snapshot.session?.latestSeq || '0',
    committedTurns,
    activeTurn,
    items: flattenTurns(committedTurns, activeTurn),
    pendingApprovals: (snapshot.pendingApprovals ?? []).map((item) =>
      normalizePendingApproval(item),
    ),
    activeTurnId: sessionActiveTurnId,
    turnStatus,
    capabilities: snapshot.session?.harnessCapabilities ?? null,
    lastError: null,
    lastErrorReason: null,
    lastErrorMetadata: null,
    lastErrorSource: null,
    lastErrorTurnId: null,
    sessionUsage: null,
    latestTurnUsage: null,
    contextWindow: snapshotLatestContextWindow,
    subSessionCompletions,
    currentRepoContext: repoContext,
    configOptions: snapshot.session?.configOptions ?? [],
    availableCommands: snapshot.availableCommands ?? [],
    deliveryDrafts,
    remoteQueue: { steering: [], followUp: [] },
    lastFrameReceivedUnixMs: isLiveRunning ? Date.now() : undefined,
    ...(initialMainActivityMs !== undefined
      ? { lastMainActivityUnixMs: initialMainActivityMs }
      : {}),
    ...(initialMainActivityKind !== undefined
      ? { lastMainActivityKind: initialMainActivityKind }
      : {}),
    ...(initialDispatchedAsync ? { turnDispatchedAsyncWaiter: true } : {}),
    hasMoreMessages: Boolean(snapshot.hasMoreMessages),
    oldestMessageSeq,
    externalSubagents: initialExternalSubagents,
    continuationMarkers: initialMarkers,
    activeContinuation: initialActiveContinuation,
    approvalExecutions: initialApprovalExecutions,
    runtimeState: snapshot.runtimeState ?? null,
    plans: initialPlans,
    hasServerPlans: initialPlans.length > 0,
  };

  // 若存在 recentEvents，按 BigInt seq 升序排序后幂等重放，还原尚未固化到 assistant 消息中的活跃轮工具与流式进度。
  if (snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    const authoritativeSnapshotSeq = snapshot.latestSeq || snapshot.session?.latestSeq || '0';
    // BUG 0181：若某条中断/失败轮次在崩溃前已将工具调用、思考或流式正文写入 events 表，
    // 但尚未固化 assistant 消息到 messages 表，允许从 recentEvents 重放还原该轮的完整内容，
    // 防止被 persistedTurnIds 吞掉后反向误报「消息未能送达」。
    const streamContentTurnIds = new Set<string>();
    for (const ev of snapshot.recentEvents) {
      if (
        ev.turnId &&
        !isExternalSubagentFrame(ev) &&
        (ev.event === 'thinkingDelta' ||
          ev.event === 'textDelta' ||
          ev.event === 'toolCallStarted' ||
          ev.event === 'toolCallDelta' ||
          ev.event === 'toolCallCompleted' ||
          ev.event === 'nativeToolUpdated' ||
          ev.event === 'approvalRequested')
      ) {
        streamContentTurnIds.add(ev.turnId);
      }
    }
    const rehydrateInterruptedTurnMeta = new Map<string, TimelineTurn>();
    const persistedTurnIds = new Set<string>();
    for (const turn of committedTurns) {
      const hasNonUserContent = turn.items.some(
        (item) =>
          item.kind === 'assistant' ||
          item.kind === 'thinking' ||
          item.kind === 'tool_call' ||
          item.kind === 'approval_resolved' ||
          item.kind === 'quick_shell',
      );
      if (
        !hasNonUserContent &&
        (turn.status === 'failed' || turn.status === 'aborted') &&
        streamContentTurnIds.has(turn.turnId)
      ) {
        rehydrateInterruptedTurnMeta.set(turn.turnId, turn);
      } else {
        persistedTurnIds.add(turn.turnId);
      }
    }
    let activeRehydrateTurnId: string | null = null;
    const persistedMessageIds = new Set<string>();
    const persistedUserTurnIds = new Set<string>();
    let maxPersistedActiveTurnSeq = '0';
    for (const msg of snapshot.messages ?? []) {
      if (msg.messageId) {
        persistedMessageIds.add(msg.messageId);
      }
      if (msg.role === 'MESSAGE_ROLE_USER' && msg.turnId) {
        persistedUserTurnIds.add(msg.turnId);
      }
      if (
        isLiveRunning &&
        msg.turnId === sessionActiveTurnId &&
        msg.seq &&
        msg.seq !== '0' &&
        compareSeq(msg.seq, maxPersistedActiveTurnSeq) > 0
      ) {
        maxPersistedActiveTurnSeq = msg.seq;
      }
    }

    const sortedEvents = [...snapshot.recentEvents].sort((a, b) =>
      compareSeq(a.seq || '0', b.seq || '0'),
    );
    // 当会话全部轮次已被 /undo 撤回（flatItems.length === 0）时，snapshot.messages 为空但
    // recentEvents 仍可能包含被撤回轮次的内容帧与 usageUpdated；预收集权威快照窗口内处于
    // 已回退态的 turnId，确保其仍命中 isExcludedHistoricalTurn 拦截，绝不倒灌复活。
    const rolledBackTurnIdsInSnapshot = new Set<string>();
    for (const frame of sortedEvents) {
      const seq = frame.seq || '0';
      if (
        authoritativeSnapshotSeq === '0' ||
        seq === '0' ||
        compareSeq(seq, authoritativeSnapshotSeq) > 0
      ) {
        continue;
      }
      if (frame.event === 'sessionRolledBack' && frame.sessionRolledBack) {
        const rbMode = frame.sessionRolledBack.mode;
        const isFilesOnly =
          rbMode === 'ROLLBACK_MODE_FILES_ONLY' || (rbMode as unknown) === 3;
        if (!isFilesOnly) {
          for (const tid of frame.sessionRolledBack.rolledBackTurnIds ?? []) {
            if (tid && !persistedTurnIds.has(tid)) {
              rolledBackTurnIdsInSnapshot.add(tid);
            }
          }
        }
      } else if (frame.event === 'sessionRedone' && frame.sessionRedone) {
        for (const msg of frame.sessionRedone.restoredMessages ?? []) {
          if (msg.turnId) {
            rolledBackTurnIdsInSnapshot.delete(msg.turnId);
          }
        }
      }
    }
    let replayedRollbackInSnapshot = false;
    for (const frame of sortedEvents) {
      const frameTurnId = frame.turnId || '';
      const frameSeq = frame.seq || '0';
      const isWithinAuthoritativeSnapshot =
        authoritativeSnapshotSeq !== '0' &&
        frameSeq !== '0' &&
        compareSeq(frameSeq, authoritativeSnapshotSeq) <= 0;

      // snapshot.session 与 snapshot.messages 已经是截至 authoritativeSnapshotSeq 的单事务权威持久化终态，
      // 已完整反映此前全部回退/重做结果（undoCount、redoCount 与活跃消息集合）；
      // 重放已包含于快照内的历史 sessionRolledBack / sessionRedone 会倒灌覆盖已被新分支清零的 redoCount，
      // 或在回退/重做交错历史下误删/误复活已结算轮次（BUG 0134）。
      if (
        (frame.event === 'sessionRolledBack' || frame.event === 'sessionRedone') &&
        isWithinAuthoritativeSnapshot
      ) {
        continue;
      }

      // snapshot.plans 与 snapshot.messages / snapshot.session 取自同一只读事务的权威计划终态；
      // 跳过权威快照窗口内的历史 planUpdated 事件，防止已回退轮次或已清空槽位的旧事件倒灌覆盖权威快照（design/0075）。
      if (frame.event === 'planUpdated' && isWithinAuthoritativeSnapshot) {
        continue;
      }

      if (
        flatItems.length > 0 ||
        (Boolean(frameTurnId) && rolledBackTurnIdsInSnapshot.has(frameTurnId))
      ) {
        // 外部子代理隔离流（subagentUpdated / subagentMessage 及带 subagentId 的思考/文本/工具帧）
        // 仅写入 externalSubagents，严禁触碰父会话 activeTurn 或 turnStatus；
        // 必须先于窗口外历史过滤与无 turnId 孤立帧过滤放行，确保后端 loadHistoricalSubagentEventsTx
        // 回补的早期子代理时间线（seq < oldestMessageSeq）及跨回合异步子代理事件完整还原。
        if (isExternalSubagentFrame(frame)) {
          state = applySessionFrame(state, frame, true);
          continue;
        }
        if (frame.event === 'quickShellUpdated') {
          const isBeforeWindow =
            oldestMessageSeq !== '0' &&
            frameSeq !== '0' &&
            compareSeq(frameSeq, oldestMessageSeq) < 0;
          if (!isBeforeWindow) {
            state = applySessionFrame(state, frame, true);
          }
          continue;
        }

        const isBeforePersistedWindow =
          oldestMessageSeq !== '0' &&
          frameSeq !== '0' &&
          compareSeq(frameSeq, oldestMessageSeq) < 0;
        const isExcludedHistoricalTurn =
          isWithinAuthoritativeSnapshot &&
          Boolean(frameTurnId) &&
          !persistedTurnIds.has(frameTurnId) &&
          !rehydrateInterruptedTurnMeta.has(frameTurnId) &&
          !(isLiveRunning && frameTurnId === sessionActiveTurnId);

        // 严格隔离早于当前持久化消息窗口（seq < oldestMessageSeq）或已在快照内被软归档的非活跃轮次事件：
        // 严禁将其对话内容帧或窗口外审批/压缩/子会话通知重放成新的活跃回合，避免切入空闲会话时侧栏闪现「进行中」。
        if (isBeforePersistedWindow || isExcludedHistoricalTurn) {
          if (frame.event === 'compactionUpdated' && frame.compactionUpdated) {
            const status = (frame.compactionUpdated.status || '').trim().toLowerCase();
            if (status === 'completed' || status === 'done') {
              state = {
                ...state,
                latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
                contextWindow: state.contextWindow?.compacted
                  ? state.contextWindow
                  : {
                      usedTokens: 0,
                      maxTokens: state.contextWindow?.maxTokens ?? 0,
                      inputTokens: 0,
                      outputTokens: 0,
                      thoughtTokens: 0,
                      cacheReadTokens: 0,
                      cacheWriteTokens: 0,
                      compacted: true,
                    },
              };
              continue;
            }
          }
          if (
            frame.event === 'systemNotice' &&
            frame.systemNotice &&
            frame.systemNotice.level !== 'error' &&
            frame.systemNotice.level !== 'warning' &&
            (frame.systemNotice.code === 'pi_compaction_end' ||
              frame.systemNotice.code === 'context_compacted')
          ) {
            state = {
              ...state,
              latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
              contextWindow: state.contextWindow?.compacted
                ? state.contextWindow
                : {
                    usedTokens: 0,
                    maxTokens: state.contextWindow?.maxTokens ?? 0,
                    inputTokens: 0,
                    outputTokens: 0,
                    thoughtTokens: 0,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    compacted: true,
                  },
            };
            continue;
          }
          if (frame.event === 'systemNotice' && frame.systemNotice) {
            const code = (frame.systemNotice.code || '').trim();
            const childId =
              (!frame.systemNotice.level || frame.systemNotice.level === 'info') &&
              (!code || code === 'subsession_completed') &&
              completedSubSessionId(frame.systemNotice.message);
            if (childId) {
              state = {
                ...state,
                latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
                subSessionCompletions: new Map(state.subSessionCompletions).set(
                  childId,
                  frame.systemNotice.message,
                ),
              };
            } else if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
          if (frame.event === 'approvalResolved' && frame.approvalResolved) {
            const approvalId = frame.approvalResolved.approvalId;
            const remaining = approvalId
              ? state.pendingApprovals.filter((item) => item.approvalId !== approvalId)
              : state.pendingApprovals;
            state = {
              ...state,
              latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
              ...(remaining.length !== state.pendingApprovals.length
                ? { pendingApprovals: remaining }
                : {}),
            };
            continue;
          }
          if (
            frame.event === 'approvalRequested' ||
            isHistoricalTurnContentEvent(frame.event) ||
            (isExcludedHistoricalTurn && frame.event === 'usageUpdated')
          ) {
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
        }

        // 非运行态快照中若存在无 turnId 的孤立历史流式/工具帧，优先按 toolCallId 富化既有历史回合，
        // 绝不放任其落入 ensureActiveTurn 伪造运行中幽灵轮次。
        if (!isLiveRunning && turnStatus !== 'TURN_STATUS_RUNNING' && !frameTurnId) {
          if (
            frame.event === 'toolCallStarted' &&
            frame.toolCallStarted &&
            !frame.toolCallStarted.subagentId
          ) {
            state = enrichCommittedTurnToolMetadata(
              state,
              {
                toolCallId: frame.toolCallStarted.toolCallId,
                toolName: frame.toolCallStarted.toolName,
                inputJson: frame.toolCallStarted.inputJson,
                linkedSubagentId: frame.toolCallStarted.linkedSubagentId,
                recognitionTier: frame.toolCallStarted.recognitionTier || '',
                toolMeta: frame.toolCallStarted.toolMeta,
              },
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
            continue;
          }
          if (
            frame.event === 'toolCallCompleted' &&
            frame.toolCallCompleted &&
            !frame.toolCallCompleted.subagentId
          ) {
            state = enrichCommittedTurnToolMetadata(
              state,
              {
                toolCallId: frame.toolCallCompleted.toolCallId,
                toolName: frame.toolCallCompleted.toolName,
                linkedSubagentId: frame.toolCallCompleted.linkedSubagentId,
                toolMeta: frame.toolCallCompleted.toolMeta,
              },
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
            continue;
          }
          if (
            isHistoricalTurnContentEvent(frame.event) &&
            frame.event !== 'slashCommandOutput' &&
            frame.event !== 'turnSettled' &&
            frame.event !== 'turnAborted'
          ) {
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
        }

        // 已从持久化 messages 水合完成的历史轮次（committedTurns）禁止再次按流式帧展开，以免重复造轮；
        // 仅允许会话级元信息同步帧更新状态，并单调推进 latestSeq。
        if (frameTurnId && persistedTurnIds.has(frameTurnId)) {
          if (
            // 队列属于会话，即使发出快照的回合已持久化，后续入队或清空也不能跳过。
            frame.event === 'queueUpdated' ||
            frame.event === 'approvalResolved' ||
            (frame.event === 'systemNotice' &&
              (frame.systemNotice?.code?.startsWith('subsession_') ||
                (!frame.systemNotice?.code && completedSubSessionId(frame.systemNotice?.message ?? '')))) ||
            frame.event === 'usageUpdated' ||
            frame.event === 'compactionUpdated' ||
            frame.event === 'configOptionsUpdated' ||
            frame.event === 'availableCommandsUpdated' ||
            frame.event === 'continuationUpdated' ||
            frame.event === 'continuationCommitted' ||
            frame.event === 'planUpdated' ||
            isExternalSubagentFrame(frame)
          ) {
            const prevSession = state.session;
            state = applySessionFrame(state, frame, true);
            // 快照内历史 continuationCommitted 仅用于兼容补全 continuationMarkers，绝不以旧 updatedSession 覆盖权威 snapshot.session。
            if (
              frame.event === 'continuationCommitted' &&
              isWithinAuthoritativeSnapshot &&
              prevSession
            ) {
              state = { ...state, session: prevSession };
            }
          } else if (
            frame.event === 'toolCallStarted' &&
            frame.toolCallStarted &&
            !frame.toolCallStarted.subagentId
          ) {
            state = enrichCommittedTurnToolMetadata(
              state,
              {
                toolCallId: frame.toolCallStarted.toolCallId,
                toolName: frame.toolCallStarted.toolName,
                inputJson: frame.toolCallStarted.inputJson,
                linkedSubagentId: frame.toolCallStarted.linkedSubagentId,
                recognitionTier: frame.toolCallStarted.recognitionTier || '',
                toolMeta: frame.toolCallStarted.toolMeta,
              },
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
          } else if (
            frame.event === 'toolCallCompleted' &&
            frame.toolCallCompleted &&
            !frame.toolCallCompleted.subagentId
          ) {
            state = enrichCommittedTurnToolMetadata(
              state,
              {
                toolCallId: frame.toolCallCompleted.toolCallId,
                toolName: frame.toolCallCompleted.toolName,
                linkedSubagentId: frame.toolCallCompleted.linkedSubagentId,
                toolMeta: frame.toolCallCompleted.toolMeta,
              },
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
          } else if (frame.event === 'turnSettled' && frame.turnSettled) {
            const settledCW = buildContextWindow(frame.turnSettled.contextWindow);
            const settledTurnUsage = buildUsage(frame.turnSettled.turnUsage);
            const clearStaleRedo =
              replayedRollbackInSnapshot && state.session && state.session.redoCount !== 0;
            if (clearStaleRedo) {
              replayedRollbackInSnapshot = false;
            }
            state = {
              ...state,
              latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
              ...(clearStaleRedo && state.session
                ? { session: { ...state.session, redoCount: 0 } }
                : {}),
              latestTurnUsage: settledTurnUsage ?? state.latestTurnUsage,
              contextWindow: settledCW ?? state.contextWindow,
            };
          } else if (
            frame.event === 'systemNotice' &&
            frame.systemNotice &&
            frame.systemNotice.level !== 'error' &&
            frame.systemNotice.level !== 'warning' &&
            (frame.systemNotice.code === 'pi_compaction_end' ||
              frame.systemNotice.code === 'context_compacted')
          ) {
            state = {
              ...state,
              latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
              contextWindow: state.contextWindow?.compacted
                ? state.contextWindow
                : {
                    usedTokens: 0,
                    maxTokens: state.contextWindow?.maxTokens ?? 0,
                    inputTokens: 0,
                    outputTokens: 0,
                    thoughtTokens: 0,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    compacted: true,
                  },
            };
          } else {
            if (frame.event === 'userTurnCommitted' && replayedRollbackInSnapshot) {
              replayedRollbackInSnapshot = false;
              if (state.session && state.session.redoCount !== 0) {
                state = {
                  ...state,
                  session: { ...state.session, redoCount: 0 },
                };
              }
            }
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
          }
          continue;
        }

        // 若活跃轮次的用户提示词已通过 CommitTurnTx 落盘到 messages，则跳过重复 userTurnCommitted 追加，
        // 保留 activeTurn 内后续 toolCallStarted / toolCallDelta / toolCallCompleted / thinkingDelta 重放。
        if (frame.event === 'userTurnCommitted' && frame.userTurnCommitted) {
          const msgId = frame.userTurnCommitted.messageId;
          if (
            (msgId && persistedMessageIds.has(msgId)) ||
            (frameTurnId && persistedUserTurnIds.has(frameTurnId))
          ) {
            if (replayedRollbackInSnapshot) {
              replayedRollbackInSnapshot = false;
              if (state.session && state.session.redoCount !== 0) {
                state = {
                  ...state,
                  session: { ...state.session, redoCount: 0 },
                };
              }
            }
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
        }

        // 同轮插入在确认受理后会先将插入前的助手进度固化为先序 Assistant 消息，再落盘插入用户消息；
        // 活跃轮快照恢复时，早于或等于 maxPersistedActiveTurnSeq 的已固化主线内容帧严禁重复重放，
        // 以避免刷新/切换会话后插入前输出被二次追加到插入气泡之后导致乱序或双气泡。
        if (
          frame.event === 'steerCommitted' &&
          frame.steerCommitted?.messageId &&
          persistedMessageIds.has(frame.steerCommitted.messageId)
        ) {
          if (compareSeq(frameSeq, state.latestSeq) > 0) {
            state = { ...state, latestSeq: frameSeq };
          }
          continue;
        }
        if (
          isLiveRunning &&
          frameTurnId === sessionActiveTurnId &&
          maxPersistedActiveTurnSeq !== '0' &&
          frameSeq !== '0' &&
          compareSeq(frameSeq, maxPersistedActiveTurnSeq) <= 0
        ) {
          if (
            (frame.event === 'thinkingDelta' && !frame.thinkingDelta?.subagentId) ||
            (frame.event === 'textDelta' && !frame.textDelta?.subagentId)
          ) {
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
          if (frame.event === 'toolCallStarted' && frame.toolCallStarted && !frame.toolCallStarted.subagentId) {
            state = enrichCommittedTurnToolMetadata(
              state,
              {
                toolCallId: frame.toolCallStarted.toolCallId,
                toolName: frame.toolCallStarted.toolName,
                inputJson: frame.toolCallStarted.inputJson,
                linkedSubagentId: frame.toolCallStarted.linkedSubagentId,
                recognitionTier: frame.toolCallStarted.recognitionTier || '',
                toolMeta: frame.toolCallStarted.toolMeta,
              },
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
            continue;
          }
          if (frame.event === 'toolCallCompleted' && frame.toolCallCompleted && !frame.toolCallCompleted.subagentId) {
            const existingTool = state.activeTurn?.items.find(
              (item) =>
                item.kind === 'tool_call' &&
                item.toolCallId === frame.toolCallCompleted?.toolCallId,
            );
            if (existingTool && existingTool.kind === 'tool_call' && existingTool.status === 'completed') {
              state = enrichCommittedTurnToolMetadata(
                state,
                {
                  toolCallId: frame.toolCallCompleted.toolCallId,
                  toolName: frame.toolCallCompleted.toolName,
                  linkedSubagentId: frame.toolCallCompleted.linkedSubagentId,
                },
                frameSeq,
                parseTimestamp(frame.timestampUnixMs),
              );
              continue;
            }
          }
          if (frame.event === 'toolCallDelta' && frame.toolCallDelta && !frame.toolCallDelta.subagentId) {
            const existingTool = state.activeTurn?.items.find(
              (item) =>
                item.kind === 'tool_call' &&
                item.toolCallId === frame.toolCallDelta?.toolCallId,
            );
            if (existingTool && existingTool.kind === 'tool_call' && existingTool.status === 'completed') {
              if (compareSeq(frameSeq, state.latestSeq) > 0) {
                state = { ...state, latestSeq: frameSeq };
              }
              continue;
            }
          }
        }
      }

      if (
        frameTurnId &&
        rehydrateInterruptedTurnMeta.has(frameTurnId) &&
        frame.event !== 'userTurnCommitted' &&
        state.activeTurn?.turnId !== frameTurnId
      ) {
        const placeholderIdx = state.committedTurns.findIndex((t) => t.turnId === frameTurnId);
        if (placeholderIdx >= 0) {
          const placeholder = state.committedTurns[placeholderIdx]!;
          state = {
            ...state,
            committedTurns: state.committedTurns.filter((_, idx) => idx !== placeholderIdx),
            activeTurn: {
              ...placeholder,
              status: 'running',
              settledUnixMs: undefined,
            },
          };
          activeRehydrateTurnId = frameTurnId;
        }
      }

      if (frame.event === 'sessionRolledBack') {
        replayedRollbackInSnapshot = true;
      } else if (
        frame.event === 'userTurnCommitted' ||
        frame.event === 'continuationCommitted' ||
        frame.event === 'sessionRedone'
      ) {
        replayedRollbackInSnapshot = false;
      }
      state = applySessionFrame(state, frame, true);
      if (frame.event === 'turnSettled' && frameTurnId && frameTurnId === activeRehydrateTurnId) {
        activeRehydrateTurnId = null;
      }
    }
    if (activeRehydrateTurnId && state.activeTurn?.turnId === activeRehydrateTurnId) {
      const meta = rehydrateInterruptedTurnMeta.get(activeRehydrateTurnId);
      const terminalStatus: 'failed' | 'aborted' = meta?.status === 'aborted' ? 'aborted' : 'failed';
      const settledTurn: TimelineTurn = {
        ...state.activeTurn,
        status: terminalStatus,
        items: settleRunningItemsForTerminalTurn(state.activeTurn.items, terminalStatus),
        settledUnixMs: meta?.settledUnixMs ?? state.activeTurn.settledUnixMs,
        ...(meta?.errorMessage ? { errorMessage: meta.errorMessage } : {}),
      };
      state = {
        ...state,
        committedTurns: [...state.committedTurns, settledTurn],
        activeTurn: null,
      };
    }

    // 权威快照终态守卫：snapshot.session 与 snapshot.recentEvents 取自同一只读事务，
    // 当服务端权威宣告会话非运行态（turnStatus !== TURN_STATUS_RUNNING 且无 activeTurnId）时，
    // 严禁 recentEvents 重放遗留合成的 running activeTurn 或把 turnStatus 倒写为 RUNNING，
    // 彻底杜绝点击空闲会话激活瞬间在 Sidebar 闪现「进行中」又随 watchAttached 立刻恢复的闪烁。
    const snapshotAuthoritativelyNotRunning =
      Boolean(snapshot.session) && turnStatus !== 'TURN_STATUS_RUNNING' && !sessionActiveTurnId;
    if (snapshotAuthoritativelyNotRunning) {
      const isAuthoritativeActiveState = (raw?: string | null): boolean => {
        const st = (raw || '').trim().toLowerCase();
        return (
          st === 'running' ||
          st === 'in_progress' ||
          st === 'pending' ||
          st === 'active' ||
          st === 'starting' ||
          st === 'requires_action'
        );
      };
      // 收集服务端快照权威上报仍处于后台活跃态的外部子代理白名单，杜绝误杀跨回合后台子代理（WIP-08）。
      const authoritativeActiveSubagentIds = new Set<string>();
      for (const snap of snapshot.externalSubagents ?? []) {
        const id = (snap?.subagentId || '').trim();
        if (id && isAuthoritativeActiveState(snap?.state)) {
          authoritativeActiveSubagentIds.add(id);
        }
      }
      // 重放历史 subagentUpdated(running) 后以权威 snapshot.externalSubagents 回合终态覆写状态字段
      // （同时无损保留刚重放完成的 items / activities / latestText），防止僵尸 running 卡片残留。
      if (snapshot.externalSubagents && snapshot.externalSubagents.length > 0) {
        state = {
          ...state,
          externalSubagents: mergeExternalSubagentSnapshots(
            state.externalSubagents,
            snapshot.externalSubagents,
            Date.now(),
          ),
        };
      }
      if (
        state.externalSubagents.some(
          (sub) =>
            isAuthoritativeActiveState(sub.state) &&
            !authoritativeActiveSubagentIds.has(sub.subagentId.trim()),
        )
      ) {
        state = {
          ...state,
          externalSubagents: state.externalSubagents.map((sub) => {
            if (
              isAuthoritativeActiveState(sub.state) &&
              !authoritativeActiveSubagentIds.has(sub.subagentId.trim())
            ) {
              return { ...sub, state: 'unknown', canCancel: false };
            }
            return sub;
          }),
        };
      }
      let nextCommitted = state.committedTurns;
      let nextActiveTurn = state.activeTurn;
      if (nextActiveTurn) {
        const terminalStatus: 'failed' | 'aborted' | 'completed' =
          turnStatus === 'TURN_STATUS_FAILED'
            ? 'failed'
            : turnStatus === 'TURN_STATUS_ABORTED'
              ? 'aborted'
              : 'completed';
        if (nextActiveTurn.items.length > 0) {
          const settledTurn: TimelineTurn = {
            ...nextActiveTurn,
            status: terminalStatus,
            items: settleRunningItemsForTerminalTurn(nextActiveTurn.items, terminalStatus),
            settledUnixMs: nextActiveTurn.settledUnixMs ?? nextActiveTurn.startedUnixMs,
          };
          nextCommitted = [...nextCommitted, settledTurn];
        }
        nextActiveTurn = null;
      }
      const needsStatusRestore =
        state.turnStatus === 'TURN_STATUS_RUNNING' ||
        Boolean(state.activeTurnId) ||
        state.session?.turnStatus === 'TURN_STATUS_RUNNING' ||
        Boolean(state.session?.activeTurnId) ||
        nextActiveTurn !== state.activeTurn;
      if (needsStatusRestore) {
        const restoredSession = state.session
          ? {
              ...state.session,
              turnStatus,
              activeTurnId: '',
            }
          : state.session;
        state = {
          ...state,
          session: restoredSession,
          committedTurns: nextCommitted,
          activeTurn: null,
          items: flattenTurns(nextCommitted, null),
          activeTurnId: '',
          turnStatus,
          lastFrameReceivedUnixMs: undefined,
        };
      }
    }

    if (state.activeTurn?.status === 'running' && state.lastFrameReceivedUnixMs === undefined) {
      state = {
        ...state,
        lastFrameReceivedUnixMs: Date.now(),
      };
    }
  }

  // `GetSessionSnapshotResponse.latestContextWindow`（design/0095）作为快照水位单一权威源优先保留，
  // 防止 recentEvents 中较早的旧帧覆盖回退/休眠/新会话 ESTIMATED_ONLY 水位。
  if (snapshotLatestContextWindow && state.contextWindow !== snapshotLatestContextWindow) {
    state = {
      ...state,
      contextWindow: snapshotLatestContextWindow,
    };
  }

  // 利用已水合的 externalSubagents[].parentToolCallId 反向回填已提交历史轮次中缺失 linkedSubagentId 的父工具卡片，
  // 保障重启或切换会话后点击历史委派卡片可直接定位到对应子代理完整时间线。
  for (const sub of state.externalSubagents) {
    if (sub.subagentId && sub.parentToolCallId) {
      state = enrichCommittedTurnToolLink(
        state,
        sub.parentToolCallId,
        sub.subagentId,
        sub.recognitionTier || '',
        state.latestSeq,
        sub.updatedUnixMs || Date.now(),
      );
    }
  }

  // 利用持久化 sessionTasks 将用户手动直停的后台任务状态原位水合至对应 Timeline 段落，
  // 确保刷新或切回会话后仍呈现中性「已手动终止」而不退化为普通中断或失败。
  if (snapshot.sessionTasks && snapshot.sessionTasks.length > 0) {
    state = applySessionTasksToTimeline(state, snapshot.sessionTasks);
  }

  // 最新队列快照优先于 recentEvents 中较早的增量帧（包括显式空队列）；
  // 同时并回初始传入的会话级 deliveryDrafts（如本窗口附件与 markup），避免 recentEvents 中较早的 issuesComplete 帧在回放中途将其抹除。
  if (!snapshot.deliveryQueue) {
    return state;
  }
  let mergedDrafts = state.deliveryDrafts;
  if (deliveryDrafts && deliveryDrafts.size > 0) {
    const combined = new Map(deliveryDrafts);
    if (state.deliveryDrafts) {
      for (const [id, cur] of state.deliveryDrafts) {
        const seeded = combined.get(id);
        if (!seeded) {
          combined.set(id, cur);
        } else {
          const markup = cur.markup ?? seeded.markup;
          const attachments = cur.attachments?.length ? cur.attachments : seeded.attachments;
          combined.set(id, {
            ...cur,
            ...(markup !== undefined ? { markup } : {}),
            ...(attachments?.length ? { attachments } : {}),
            ...(cur.inFlightLocal ? { inFlightLocal: true } : {}),
          });
        }
      }
    }
    mergedDrafts = combined;
  }
  return {
    ...state,
    ...applyDeliveryQueue(
      { remoteQueue: state.remoteQueue, deliveryDrafts: mergedDrafts },
      snapshot.deliveryQueue,
    ),
  };
}

/**
 * 将 `ListSessionMessages` 分页拉取到的更早期历史消息无损前插合并至既有 {@link SessionViewState}。
 *
 * @remarks
 * - **游标连续性硬守卫（BUG 0148）**：若调用方传入 `requestedBeforeSeq`，而当前视图的
 *   `prevView.oldestMessageSeq` 已在请求在途期间被快照刷新或回退改写，直接丢弃该过期页并返回 `prevView`，
 *   杜绝把过期分页误拼到新窗口前造成整段历史跳段；若返回非空页的 `oldestSeq` 未严格早于当前游标亦拒绝覆写；
 * - 若分页边界恰好将同一 `turnId` 拆在两页（例如上页是用户消息、本页是助手回复），
 *   按 `turnId` 合并条目并按规范条目键去重，绝不产生重复轮次卡片或重复用户气泡；
 * - 若正在流式运行的 `activeTurn` 尚未包含在当前窗口且命中同 `turnId`，合并至 `activeTurn`。
 */
export function prependOlderSessionMessages(
  prevView: SessionViewState,
  page: ListSessionMessagesResponse__Output,
  requestedBeforeSeq?: string,
): SessionViewState {
  if (
    requestedBeforeSeq &&
    requestedBeforeSeq !== '0' &&
    prevView.oldestMessageSeq !== requestedBeforeSeq
  ) {
    return prevView;
  }

  const incoming = page.messages ?? [];
  const nextHasMore = Boolean(page.hasMore);
  const pageOldestSeq =
    page.oldestSeq && page.oldestSeq !== '0'
      ? page.oldestSeq
      : incoming[0]?.seq && incoming[0].seq !== '0'
        ? incoming[0].seq
        : '';

  // 非空分页返回的游标必须严格早于当前窗口起点，避免乱序或重复旧页污染 oldestMessageSeq。
  if (
    incoming.length > 0 &&
    prevView.oldestMessageSeq !== '0' &&
    pageOldestSeq &&
    compareSeq(pageOldestSeq, prevView.oldestMessageSeq) >= 0
  ) {
    return prevView;
  }

  const nextOldestSeq = pageOldestSeq || prevView.oldestMessageSeq;
  const rawPage = page as unknown as Record<string, unknown>;
  const mergedMarkers = mergeContinuationMarkers(
    prevView.continuationMarkers,
    (page.continuationMarkers ?? rawPage.continuation_markers) as readonly unknown[] | undefined,
  );

  if (incoming.length === 0) {
    return {
      ...prevView,
      continuationMarkers: mergedMarkers,
      hasMoreMessages: nextHasMore,
      oldestMessageSeq: nextOldestSeq,
    };
  }

  const { turns: olderTurns, subSessionCompletions } = storedMessagesToTurns(incoming, null);
  for (const [id, message] of prevView.subSessionCompletions ?? []) {
    subSessionCompletions.set(id, message);
  }
  const existingCommittedById = new Map<string, number>();
  const nextCommitted = [...prevView.committedTurns];
  nextCommitted.forEach((turn, idx) => {
    existingCommittedById.set(turn.turnId, idx);
  });

  let nextActiveTurn = prevView.activeTurn;
  const prependedTurns: TimelineTurn[] = [];

  for (const older of olderTurns) {
    if (nextActiveTurn && older.turnId === nextActiveTurn.turnId) {
      nextActiveTurn = mergeOlderItemsIntoTurn(older, nextActiveTurn);
      continue;
    }

    const existingIdx = existingCommittedById.get(older.turnId);
    if (existingIdx !== undefined) {
      const target = nextCommitted[existingIdx];
      if (target) {
        nextCommitted[existingIdx] = mergeOlderItemsIntoTurn(older, target);
      }
      continue;
    }

    prependedTurns.push(older);
  }

  const finalCommitted = [...prependedTurns, ...nextCommitted];
  return {
    ...prevView,
    subSessionCompletions,
    committedTurns: finalCommitted,
    activeTurn: nextActiveTurn,
    items: flattenTurns(finalCommitted, nextActiveTurn),
    continuationMarkers: mergedMarkers,
    hasMoreMessages: nextHasMore,
    oldestMessageSeq: nextOldestSeq,
  };
}

/**
 * 在同会话发生断流/重连快照刷新（`applySnapshotRefresh`）时，安全保留已向上翻页加载的更早历史窗口（BUG 0148）。
 *
 * @remarks
 * 合并契约与安全红线：
 * 1. **仅同会话且存在更早游标才尝试保留**：`prevView.oldestMessageSeq < refreshedView.oldestMessageSeq`；
 * 2. **连续重叠锚点硬校验**：取 `refreshedView` 最早的权威回合（`committedTurns[0] ?? activeTurn`）作为锚点，
 *    仅当该 `turnId` 仍存在于 `prevView` 中时，才保留 `prevView` 中严格早于锚点的已加载历史前缀，
 *    并在锚点轮被窗口截断拆分时无损补回该轮的前置消息；
 * 3. **绝不复活已回退轮次，绝不制造断档**：
 *    - 锚点及之后的所有轮次一律以 `refreshedView` 为唯一权威（尾部回退自动裁除，绝不复活）；
 *    - 若因深回退越过锚点或离线新增超出一整页导致 `refreshedView` 与 `prevView` 无重叠锚点，
 *      直接采用干净的 `refreshedView`，禁止盲目拼接造成中间跳段或复活废弃轮次。
 */
function parseSnapshotRuntimeRevision(raw: string | number | null | undefined): bigint {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

/**
 * 在同会话、同 daemon 世代、同回合语义下保护 `runtimeState.revision` 单调不回退（Q-08）：
 * 仅当 `prevView` 与 `candidateView` 属于同一 daemon 世代（或未提供新 epoch）、同一活跃回合态且
 * `prevView` 持有严格更高的 `runtimeState.revision` 与不低于快照的 `latestSeq` 时，保留实时 `runtimeState` 与前景相位；
 * daemon 重启（`daemonEpoch` 变更）或回合已结算/换轮时一律信任新快照重建基线。
 */
function reconcileSnapshotRuntimeState(
  prevView: SessionViewState,
  candidateView: SessionViewState,
): SessionViewState {
  const prevRt = prevView.runtimeState;
  const nextRt = candidateView.runtimeState;
  if (!prevRt || !nextRt) return candidateView;

  const prevEpoch = (prevView.daemonEpoch || '').trim();
  const nextEpoch = (candidateView.daemonEpoch || '').trim();
  if (prevEpoch && nextEpoch && prevEpoch !== nextEpoch) {
    return candidateView;
  }

  const prevRev = parseSnapshotRuntimeRevision(prevRt.revision);
  const nextRev = parseSnapshotRuntimeRevision(nextRt.revision);
  if (prevRev <= 0n || prevRev <= nextRev) {
    return candidateView;
  }

  if (compareSeq(prevView.latestSeq, candidateView.latestSeq) < 0) {
    return candidateView;
  }

  const prevTurnId = (prevRt.activeTurnId || prevView.activeTurnId || '').trim();
  const nextTurnId = (nextRt.activeTurnId || candidateView.activeTurnId || '').trim();
  if (prevTurnId !== nextTurnId || prevRt.turnStatus !== nextRt.turnStatus) {
    return candidateView;
  }

  const prevFg = prevRt.foregroundPhase;
  const hasPrevFg = Boolean(prevFg && prevFg !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED');
  const nextSession =
    candidateView.session &&
    (candidateView.session.waitingForDecision !== prevRt.waitingForDecision ||
      (hasPrevFg && candidateView.session.foregroundPhase !== prevFg))
      ? {
          ...candidateView.session,
          waitingForDecision: prevRt.waitingForDecision,
          ...(hasPrevFg ? { foregroundPhase: prevFg } : {}),
        }
      : candidateView.session;

  return {
    ...candidateView,
    runtimeState: prevRt,
    ...(prevEpoch && !nextEpoch ? { daemonEpoch: prevEpoch } : {}),
    ...(nextSession !== candidateView.session ? { session: nextSession } : {}),
  };
}

export function mergeRefreshedSessionSnapshot(
  prevView: SessionViewState,
  refreshedView: SessionViewState,
): SessionViewState {
  const prevSessionId = prevView.session?.sessionId?.trim() ?? '';
  const nextSessionId = refreshedView.session?.sessionId?.trim() ?? '';
  if (!prevSessionId || prevSessionId !== nextSessionId) {
    return refreshedView;
  }

  if (
    prevView.oldestMessageSeq === '0' ||
    refreshedView.oldestMessageSeq === '0' ||
    compareSeq(prevView.oldestMessageSeq, refreshedView.oldestMessageSeq) >= 0
  ) {
    return reconcileSnapshotRuntimeState(prevView, refreshedView);
  }

  const anchorIsCommitted = refreshedView.committedTurns.length > 0;
  const anchorTurn = anchorIsCommitted
    ? refreshedView.committedTurns[0]
    : refreshedView.activeTurn;
  if (!anchorTurn) {
    return reconcileSnapshotRuntimeState(prevView, refreshedView);
  }

  const prevCommittedAnchorIdx = prevView.committedTurns.findIndex(
    (turn) => turn.turnId === anchorTurn.turnId,
  );
  const matchedPrevActive =
    prevCommittedAnchorIdx === -1 && prevView.activeTurn?.turnId === anchorTurn.turnId;

  if (prevCommittedAnchorIdx === -1 && !matchedPrevActive) {
    return reconcileSnapshotRuntimeState(prevView, refreshedView);
  }

  const preservedPrefix = matchedPrevActive
    ? prevView.committedTurns
    : prevView.committedTurns.slice(0, prevCommittedAnchorIdx);
  const prevAnchorTurn = matchedPrevActive
    ? prevView.activeTurn!
    : prevView.committedTurns[prevCommittedAnchorIdx]!;

  const mergedAnchorTurn = mergeOlderItemsIntoTurn(prevAnchorTurn, anchorTurn);

  const nextCommitted = anchorIsCommitted
    ? [
        ...preservedPrefix,
        mergedAnchorTurn,
        ...refreshedView.committedTurns.slice(1),
      ]
    : [...preservedPrefix];
  const nextActiveTurn = anchorIsCommitted ? refreshedView.activeTurn : mergedAnchorTurn;

  const mergedSubSessionCompletions = new Map(prevView.subSessionCompletions);
  for (const [id, message] of refreshedView.subSessionCompletions ?? []) {
    mergedSubSessionCompletions.set(id, message);
  }

  const mergedMarkers = mergeContinuationMarkers(
    prevView.continuationMarkers,
    refreshedView.continuationMarkers,
  );

  return reconcileSnapshotRuntimeState(prevView, {
    ...refreshedView,
    committedTurns: nextCommitted,
    activeTurn: nextActiveTurn,
    items: flattenTurns(nextCommitted, nextActiveTurn),
    subSessionCompletions: mergedSubSessionCompletions,
    continuationMarkers: mergedMarkers,
    oldestMessageSeq: prevView.oldestMessageSeq,
    hasMoreMessages: prevView.hasMoreMessages,
  });
}
