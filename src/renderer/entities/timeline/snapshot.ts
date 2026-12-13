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
  type StoredMessage__Output,
} from '@shared/types/index';
import { completedSubSessionId } from './subsession-notice';
import { classifyActivityStep } from './classifier';
import { applyDeliveryQueue } from './session-delivery';
import { readRequestedModel } from './requested-model';
import { applySessionFrame, compareSeq, flattenTurns, parseTimestamp } from './reducer';
import { buildContextWindow, buildUsage } from './reducer-helpers';
import {
  isExternalSubagentFrame,
  linkSubagentToParentTool,
  mergeExternalSubagentSnapshots,
} from './reducer-subagents';
import {
  toTimelineAttachments,
  type RepoContext,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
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
// 将有序持久化消息切片转换为按 turnId 归组的 TimelineTurn 列表（共享于首屏快照与历史懒加载分页）。
function storedMessagesToTurns(
  messages: readonly StoredMessage__Output[],
  initialRepoContext: RepoContext | null,
): {
  turns: TimelineTurn[];
  flatItems: TimelineItem[];
  subSessionCompletions: Map<string, string>;
  repoContext: RepoContext | null;
} {
  const subSessionCompletions = new Map<string, string>();
  const requestedModels = new Map<string, TimelineTurn['requestedModel']>();
  const flatItems: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  let repoContext = initialRepoContext;

  for (const msg of messages) {
    const ts = parseTimestamp(msg.createdUnixMs);
    const role = msg.role;
    const msgTurnId = msg.turnId || `snapshot-msg-${msg.messageId}`;
    const requestedModel = readRequestedModel(msg);
    if (requestedModel) requestedModels.set(msgTurnId, requestedModel);

    // 用户消息可能同时包含文本块与多个附件块（或纯附件无文本块），归并进同一条用户消息气泡中展示。
    if (role === 'MESSAGE_ROLE_USER') {
      const textParts: string[] = [];
      const attachmentBlocks = [];
      for (const block of msg.blocks ?? []) {
        if (!block) continue;
        if (block.block === 'text' && block.text) {
          textParts.push(block.text.text);
        } else if (block.block === 'attachment' && block.attachment) {
          attachmentBlocks.push(block.attachment);
        }
      }
      const attachments = toTimelineAttachments(attachmentBlocks);
      if (textParts.length > 0 || attachments.length > 0) {
        flatItems.push({
          id: textParts.length > 0 ? `${msg.messageId}-text-0` : `${msg.messageId}-attachment-0`,
          kind: 'user',
          turnId: msgTurnId,
          text: textParts.join('\n'),
          ...(attachments.length > 0 ? { attachments } : {}),
          timestampUnixMs: ts,
        });
      }
      continue;
    }

    for (let idx = 0; idx < (msg.blocks ?? []).length; idx++) {
      const block = msg.blocks[idx];
      if (!block) continue;

      if (block.block === 'text' && block.text) {
        const childId = role === 'MESSAGE_ROLE_SYSTEM' && completedSubSessionId(block.text.text);
        if (childId) {
          subSessionCompletions.set(childId, block.text.text);
          continue;
        }
        flatItems.push({
          id: `${msg.messageId}-text-${idx}`,
          kind: role === 'MESSAGE_ROLE_SYSTEM' ? 'system' : 'assistant',
          turnId: msgTurnId,
          text: block.text.text,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'thinking' && block.thinking) {
        flatItems.push({
          id: `${msg.messageId}-thinking-${idx}`,
          kind: 'thinking',
          turnId: msgTurnId,
          text: block.thinking.thinking,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'toolUse' && block.toolUse) {
        const activity = classifyActivityStep(
          block.toolUse.toolName,
          block.toolUse.inputJson,
          '',
          repoContext,
        );
        const toolItem: ToolCallTimelineItem = {
          id: `tool-${block.toolUse.toolCallId}`,
          kind: 'tool_call',
          turnId: msgTurnId,
          toolCallId: block.toolUse.toolCallId,
          toolName: block.toolUse.toolName,
          inputJson: block.toolUse.inputJson,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        if (activity.git?.kind === 'git_switch_repo') {
          repoContext = {
            repo: activity.git.switchRepo.toRepo,
            branch: activity.git.switchRepo.toBranch,
            worktreePath: activity.git.switchRepo.worktreePath,
          };
        }
        toolIndex.set(block.toolUse.toolCallId, flatItems.length);
        flatItems.push(toolItem);
      } else if (block.block === 'toolResult' && block.toolResult) {
        const existingIdx = toolIndex.get(block.toolResult.toolCallId);
        if (existingIdx !== undefined) {
          const prev = flatItems[existingIdx] as ToolCallTimelineItem;
          const activity = classifyActivityStep(
            prev.toolName,
            prev.inputJson,
            block.toolResult.output,
            repoContext,
          );
          flatItems[existingIdx] = {
            ...prev,
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          };
        } else {
          const activity = classifyActivityStep(
            block.toolResult.toolName,
            '',
            block.toolResult.output,
            repoContext,
          );
          flatItems.push({
            id: `tool-res-${block.toolResult.toolCallId}-${idx}`,
            kind: 'tool_call',
            turnId: msgTurnId,
            toolCallId: block.toolResult.toolCallId,
            toolName: block.toolResult.toolName,
            inputJson: '',
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            timestampUnixMs: ts,
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          });
        }
      }
    }
  }

  const turnOrder: string[] = [];
  const turnItemsMap = new Map<string, TimelineItem[]>();
  for (const item of flatItems) {
    const key = item.turnId || '__snapshot__';
    let list = turnItemsMap.get(key);
    if (!list) {
      list = [];
      turnItemsMap.set(key, list);
      turnOrder.push(key);
    }
    list.push(item);
  }

  const turns: TimelineTurn[] = turnOrder.map((tId) => {
    const tItems = turnItemsMap.get(tId) ?? [];
    const startedUnixMs = tItems[0]?.timestampUnixMs ?? Date.now();
    const lastTs = tItems[tItems.length - 1]?.timestampUnixMs ?? startedUnixMs;
    return {
      turnId: tId,
      requestedModel: requestedModels.get(tId),
      status: 'completed',
      items: tItems,
      startedUnixMs,
      settledUnixMs: lastTs,
    };
  });

  return { turns, flatItems, repoContext, subSessionCompletions };
}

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
      committedTurns.push(turn);
    }
  }

  const fallbackOldestSeq = snapshot.messages?.[0]?.seq || '0';
  const oldestMessageSeq =
    snapshot.oldestMessageSeq && snapshot.oldestMessageSeq !== '0'
      ? snapshot.oldestMessageSeq
      : fallbackOldestSeq;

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
  };

  // 若存在 recentEvents，按 BigInt seq 升序排序后幂等重放，还原尚未固化到 assistant 消息中的活跃轮工具与流式进度。
  if (snapshot.recentEvents && snapshot.recentEvents.length > 0) {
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
    for (const frame of sortedEvents) {
      const frameTurnId = frame.turnId || '';
      const frameSeq = frame.seq || '0';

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
            isExternalSubagentFrame(frame)
          ) {
            state = applySessionFrame(state, frame, true);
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
            state = {
              ...state,
              latestSeq: compareSeq(frameSeq, state.latestSeq) > 0 ? frameSeq : state.latestSeq,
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
          } else if (compareSeq(frameSeq, state.latestSeq) > 0) {
            state = { ...state, latestSeq: frameSeq };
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
            if (compareSeq(frameSeq, state.latestSeq) > 0) {
              state = { ...state, latestSeq: frameSeq };
            }
            continue;
          }
        }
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

  if (incoming.length === 0) {
    return {
      ...prevView,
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
    hasMoreMessages: nextHasMore,
    oldestMessageSeq: nextOldestSeq,
  };
}
