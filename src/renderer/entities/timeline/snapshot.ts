/**
 * `[Renderer]` 会话全量快照水合器（Snapshot Hydrator）模块。
 *
 * @remarks
 * 将守护进程 `GetSessionSnapshot` 返回的持久化消息块、挂起审批列表与近期增量帧
 * 还原为结构化的 {@link SessionViewState}，物理隔离已提交历史回合 `committedTurns` 与
 * 当前活跃回合 `activeTurn`。
 */

import {
  normalizePendingApproval,
  type GetSessionSnapshotResponse__Output,
  type ListSessionMessagesResponse__Output,
} from '@shared/types/index';
import { applyDeliveryQueue } from './session-delivery';
import { classifyActivityStep } from './classifier';
import { completedSubSessionId } from './subsession-notice';
import { applySessionFrame, compareSeq, flattenTurns, parseTimestamp } from './reducer';
import { buildContextWindow, buildUsage, settleRunningItemsForTerminalTurn } from './reducer-helpers';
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

function enrichCommittedTurnToolLink(
  state: SessionViewState,
  toolCallId: string,
  linkedSubagentId: string,
  recognitionTier: string,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const cleanTcId = toolCallId.trim();
  const cleanLinked = linkedSubagentId.trim();
  if (!cleanTcId || !cleanLinked) {
    return compareSeq(nextLatestSeq, state.latestSeq) > 0
      ? { ...state, latestSeq: nextLatestSeq }
      : state;
  }
  let changed = false;
  const nextCommitted = state.committedTurns.map((turn) => {
    let turnChanged = false;
    const nextItems = turn.items.map((item) => {
      if (item.kind !== 'tool_call' || item.toolCallId !== cleanTcId) {
        return item;
      }
      if (item.linkedSubagentId === cleanLinked && (!recognitionTier || item.recognitionTier === recognitionTier)) {
        return item;
      }
      turnChanged = true;
      changed = true;
      const nextTier = recognitionTier || item.recognitionTier || '';
      const activity = classifyActivityStep(
        item.toolName,
        item.inputJson,
        item.output,
        state.currentRepoContext,
        {
          linkedSubagentId: cleanLinked,
          ...(nextTier ? { recognitionTier: nextTier } : {}),
        },
      );
      return {
        ...item,
        linkedSubagentId: cleanLinked,
        ...(nextTier ? { recognitionTier: nextTier } : {}),
        activity,
      };
    });
    return turnChanged ? { ...turn, items: nextItems } : turn;
  });

  const nextSubagents = linkSubagentToParentTool(
    state.externalSubagents,
    cleanLinked,
    cleanTcId,
    ts,
  );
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
    items: changed ? flattenTurns(nextCommitted, state.activeTurn) : state.items,
    externalSubagents: nextSubagents,
  };
}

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

  const committedTurns: TimelineTurn[] = [];
  let activeTurn: TimelineTurn | null = null;

  for (const turn of turns) {
    if (isLiveRunning && turn.turnId === sessionActiveTurnId) {
      activeTurn = {
        ...turn,
        status: 'running',
        settledUnixMs: undefined,
      };
    } else {
      const terminalStatus =
        turn.status === 'aborted' || turn.status === 'failed' ? turn.status : 'completed';
      const settledItems = settleRunningItemsForTerminalTurn(turn.items, terminalStatus);
      committedTurns.push(
        settledItems === turn.items && turn.status !== 'running'
          ? turn
          : {
              ...turn,
              status: turn.status === 'running' ? 'completed' : turn.status,
              items: settledItems,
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
    sessionUsage: null,
    latestTurnUsage: null,
    contextWindow: null,
    subSessionCompletions,
    currentRepoContext: repoContext,
    configOptions: snapshot.session?.configOptions ?? [],
    deliveryDrafts,
    remoteQueue: { steering: [], followUp: [] },
    lastFrameReceivedUnixMs: isLiveRunning ? Date.now() : undefined,
    hasMoreMessages: Boolean(snapshot.hasMoreMessages),
    oldestMessageSeq,
    externalSubagents: mergeExternalSubagentSnapshots([], snapshot.externalSubagents, Date.now()),
    continuationMarkers: initialMarkers,
    activeContinuation: initialActiveContinuation,
    approvalExecutions: initialApprovalExecutions,
    runtimeState: snapshot.runtimeState ?? null,
  };

  // 若存在 recentEvents，按 BigInt seq 升序排序后幂等重放，还原尚未固化到 assistant 消息中的活跃轮工具与流式进度。
  if (snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    const authoritativeSnapshotSeq = snapshot.latestSeq || snapshot.session?.latestSeq || '0';
    const persistedTurnIds = new Set(committedTurns.map((turn) => turn.turnId));
    const persistedMessageIds = new Set<string>();
    const persistedUserTurnIds = new Set<string>();
    for (const msg of snapshot.messages ?? []) {
      if (msg.messageId) {
        persistedMessageIds.add(msg.messageId);
      }
      if (msg.role === 'MESSAGE_ROLE_USER' && msg.turnId) {
        persistedUserTurnIds.add(msg.turnId);
      }
    }

    const sortedEvents = [...snapshot.recentEvents].sort((a, b) =>
      compareSeq(a.seq || '0', b.seq || '0'),
    );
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

      if (flatItems.length > 0) {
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
            frame.event === 'configOptionsUpdated' ||
            frame.event === 'continuationUpdated' ||
            frame.event === 'continuationCommitted' ||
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
            !frame.toolCallStarted.subagentId &&
            frame.toolCallStarted.linkedSubagentId
          ) {
            state = enrichCommittedTurnToolLink(
              state,
              frame.toolCallStarted.toolCallId,
              frame.toolCallStarted.linkedSubagentId,
              frame.toolCallStarted.recognitionTier || '',
              frameSeq,
              parseTimestamp(frame.timestampUnixMs),
            );
          } else if (
            frame.event === 'toolCallCompleted' &&
            frame.toolCallCompleted &&
            !frame.toolCallCompleted.subagentId &&
            frame.toolCallCompleted.linkedSubagentId
          ) {
            state = enrichCommittedTurnToolLink(
              state,
              frame.toolCallCompleted.toolCallId,
              frame.toolCallCompleted.linkedSubagentId,
              '',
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
    }
    if (state.activeTurn?.status === 'running' && state.lastFrameReceivedUnixMs === undefined) {
      state = {
        ...state,
        lastFrameReceivedUnixMs: Date.now(),
      };
    }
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

  // 最新队列快照优先于 recentEvents 中较早的增量帧（包括显式空队列）。
  return snapshot.deliveryQueue
    ? { ...state, ...applyDeliveryQueue(state, snapshot.deliveryQueue) }
    : state;
}

/**
 * 将 `ListSessionMessages` 分页拉取到的更早期历史消息无损前插合并至既有 {@link SessionViewState}。
 *
 * @remarks
 * - 若分页边界恰好将同一 `turnId` 拆在两页（例如上页是用户消息、本页是助手回复），
 *   按 `turnId` 合并条目并按 `item.id` 去重，绝不产生重复轮次卡片；
 * - 若正在流式运行的 `activeTurn` 尚未包含在当前窗口且命中同 `turnId`，合并至 `activeTurn`。
 */
export function prependOlderSessionMessages(
  prevView: SessionViewState,
  page: ListSessionMessagesResponse__Output,
): SessionViewState {
  const incoming = page.messages ?? [];
  const nextHasMore = Boolean(page.hasMore);
  const nextOldestSeq =
    page.oldestSeq && page.oldestSeq !== '0' ? page.oldestSeq : prevView.oldestMessageSeq;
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
      const seen = new Set(nextActiveTurn.items.map((item) => item.id));
      const mergedItems = [
        ...older.items.filter((item) => !seen.has(item.id)),
        ...nextActiveTurn.items,
      ];
      nextActiveTurn = {
        ...nextActiveTurn,
        requestedModel: nextActiveTurn.requestedModel ?? older.requestedModel,
        segmentId: nextActiveTurn.segmentId ?? older.segmentId,
        segmentProviderId: nextActiveTurn.segmentProviderId ?? older.segmentProviderId,
        segmentHarnessKind: nextActiveTurn.segmentHarnessKind ?? older.segmentHarnessKind,
        items: mergedItems,
        startedUnixMs: Math.min(older.startedUnixMs, nextActiveTurn.startedUnixMs),
      };
      continue;
    }

    const existingIdx = existingCommittedById.get(older.turnId);
    if (existingIdx !== undefined) {
      const target = nextCommitted[existingIdx];
      if (target) {
        const seen = new Set(target.items.map((item) => item.id));
        const mergedItems = [
          ...older.items.filter((item) => !seen.has(item.id)),
          ...target.items,
        ];
        nextCommitted[existingIdx] = {
          ...target,
          requestedModel: target.requestedModel ?? older.requestedModel,
          segmentId: target.segmentId ?? older.segmentId,
          segmentProviderId: target.segmentProviderId ?? older.segmentProviderId,
          segmentHarnessKind: target.segmentHarnessKind ?? older.segmentHarnessKind,
          items: mergedItems,
          startedUnixMs: Math.min(older.startedUnixMs, target.startedUnixMs),
        };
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
