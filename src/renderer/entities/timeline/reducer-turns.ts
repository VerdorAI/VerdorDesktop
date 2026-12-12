/**
 * `[Renderer]` 按会话帧事件类型（`SessionServerFrame.event`）分派的纯状态归并分支模块。
 *
 * @remarks
 * 本模块仅作为 `reducer` 模块的内部拆分单元，逐分支处理对话回合、流式思考/正文增量、
 * 工具调用生命周期（委托 `reducer-tools`）、First-Decision-Wins 审批与用量统计等事件帧。
 */

import {
  normalizePendingApproval,
  type PendingApproval__Output,
  type SessionServerFrame__Output,
  type StoredMessage__Output,
} from '@shared/types/index';
import {
  buildContextWindow,
  buildUsage,
  compareSeq,
  ensureActiveTurn,
  hasResolvedApproval,
  mapProtoTurnStatus,
  parseTimestamp,
  withUpdatedActiveTurn,
} from './reducer-helpers';
import { completedSubSessionId } from './subsession-notice';
import { classifyActivityStep } from './classifier';
import { readRequestedModel, sessionModelPatch } from './requested-model';
import {
  applyToolCallCompleted,
  applyToolCallDelta,
  applyToolCallStarted,
} from './reducer-tools';
import {
  applySubagentMessage,
  applySubagentStreamDelta,
  applySubagentUpdated,
  mergeExternalSubagentSnapshots,
} from './reducer-subagents';
import {
  toTimelineAttachments,
  type ApprovalResolvedBannerItem,
  type MessageTimelineItem,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from './types';

// ==============================
// 内部帧事件分支分派入口（@internal）
// ==============================

/**
 * 配置同步、权限切换过渡态与底层引擎调试日志类 `systemNotice` code 集合。
 * 该类事件仅用于后端状态同步或前端轻提示（Toast），绝不写入聊天时间线。
 */
const SUPPRESSED_TIMELINE_NOTICE_CODES = new Set<string>([
  'mode_changed',
  'permission_mode_switched',
  'permission_mode_pending',
  'permission_mode_resuming',
  'acp_set_mode_skipped',
  'acp_set_model_skipped',
  'acp_set_effort_skipped',
  'stream_json_init',
]);

/**
 * 依据 `frame.event` 类型将单条通过序号校验的 {@link SessionServerFrame__Output} 归并到状态中。
 *
 * @remarks
 * 未知未来扩展 `oneof` 分支遵循 `design/0001` 协议演进规则安全忽略，仅推进 `latestSeq`。
 *
 * @internal
 * @param prev - 归并前的会话视图状态
 * @param frame - 原始服务端会话帧
 * @param seq - 已规整的当前帧序号字符串
 * @param nextLatestSeq - 经单调比较后应更新的目标 `latestSeq`
 * @param ts - 已解析的 Unix 毫秒时间戳
 * @param turnId - 解析得到的关联回合 ID
 * @returns 不可变迁移后的新 {@link SessionViewState}
 */
export function dispatchSessionFrameEvent(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  seq: string,
  nextLatestSeq: string,
  ts: number,
  turnId: string,
): SessionViewState {
  switch (frame.event) {
    case 'watchAttached': {
      const ev = frame.watchAttached;
      if (!ev) return prev;
      const incomingApprovals = (ev.pendingApprovals ?? []).map((item) =>
        normalizePendingApproval(item),
      );
      const nextConfigOptions =
        ev.configOptions && ev.configOptions.length > 0 ? ev.configOptions : prev.configOptions;
      const modelOption = nextConfigOptions.find(
        (opt) => opt.category === 'model' || opt.id === 'model',
      );
      const nextSession =
        prev.session && ev.configOptions && ev.configOptions.length > 0
          ? {
              ...prev.session,
              configOptions: [...nextConfigOptions],
              ...(modelOption?.currentValue
                ? sessionModelPatch(prev.session.providerId, modelOption.currentValue)
                : {}),
            }
          : prev.session;
      const nextExternalSubagents = mergeExternalSubagentSnapshots(
        prev.externalSubagents,
        ev.externalSubagents,
        ts,
      );
      return {
        ...prev,
        session: nextSession,
        latestSeq:
          compareSeq(ev.latestSeq || '0', nextLatestSeq) > 0 ? ev.latestSeq : nextLatestSeq,
        activeTurnId: ev.activeTurnId || prev.activeTurnId,
        turnStatus: ev.turnStatus || prev.turnStatus,
        capabilities: ev.harnessCapabilities ?? prev.capabilities,
        pendingApprovals: mergePendingApprovals(prev.pendingApprovals, incomingApprovals, prev),
        configOptions: nextConfigOptions,
        externalSubagents: nextExternalSubagents,
      };
    }

    case 'heartbeat':
    case 'streamGap':
      return { ...prev, latestSeq: nextLatestSeq };

    case 'userTurnCommitted': {
      const ev = frame.userTurnCommitted;
      if (!ev) return prev;
      const targetTurnId = frame.turnId || `turn-${seq}`;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, targetTurnId, ts);
      const attachments = toTimelineAttachments(ev.attachments);
      const nextActive: TimelineTurn = {
        ...activeTurn,
        requestedModel: readRequestedModel(ev) ?? activeTurn.requestedModel,
        status: 'running',
        items: [
          ...activeTurn.items,
          {
            id: ev.messageId || `user-${seq}`,
            kind: 'user',
            turnId: targetTurnId,
            text: ev.prompt,
            clientId: ev.clientId,
            mentions: ev.mentions,
            ...(attachments.length > 0 ? { attachments } : {}),
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
        activeTurnId: targetTurnId,
        turnStatus: 'TURN_STATUS_RUNNING',
        lastError: null,
      });
    }

    case 'steerCommitted': {
      const ev = frame.steerCommitted;
      if (!ev) return prev;
      return appendActiveTurnItem(prev, turnId, ts, nextLatestSeq, (resolvedTurnId) => ({
        id: `steer-${seq}`,
        kind: 'steer',
        turnId: resolvedTurnId,
        text: ev.text,
        clientId: ev.clientId,
        timestampUnixMs: ts,
      }));
    }

    case 'followUpCommitted': {
      const ev = frame.followUpCommitted;
      if (!ev) return prev;
      return appendActiveTurnItem(prev, turnId, ts, nextLatestSeq, (resolvedTurnId) => ({
        id: `followup-${seq}`,
        kind: 'follow_up',
        turnId: resolvedTurnId,
        text: ev.text,
        clientId: ev.clientId,
        timestampUnixMs: ts,
      }));
    }

    case 'turnAborted': {
      const ev = frame.turnAborted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const abortedTurn: TimelineTurn = {
        ...activeTurn,
        status: 'aborted',
        settledUnixMs: ts,
        items: [
          ...activeTurn.items,
          {
            id: `aborted-${seq}`,
            kind: 'system',
            turnId: activeTurn.turnId,
            text: `轮次已中断${ev.reason ? ` (${ev.reason})` : ''}`,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, [...committedTurns, abortedTurn], null, {
        latestSeq: nextLatestSeq,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_ABORTED',
      });
    }

    case 'thinkingDelta': {
      const ev = frame.thinkingDelta;
      if (!ev) return { ...prev, latestSeq: nextLatestSeq };
      if (ev.subagentId) {
        return applySubagentStreamDelta(
          prev,
          ev.subagentId,
          'thinking',
          ev.itemId || 'default',
          ev.delta,
          nextLatestSeq,
          ts,
        );
      }
      return appendStreamDeltaItem(
        prev,
        turnId,
        ts,
        nextLatestSeq,
        'thinking',
        'thinking',
        ev.itemId || 'default',
        ev.delta,
      );
    }

    case 'textDelta': {
      const ev = frame.textDelta;
      if (!ev) return { ...prev, latestSeq: nextLatestSeq };
      if (ev.subagentId) {
        return applySubagentStreamDelta(
          prev,
          ev.subagentId,
          'text',
          ev.itemId || 'default',
          ev.delta,
          nextLatestSeq,
          ts,
        );
      }
      return appendStreamDeltaItem(
        prev,
        turnId,
        ts,
        nextLatestSeq,
        'assistant',
        'assistant',
        ev.itemId || 'default',
        ev.delta,
      );
    }

    case 'toolCallStarted':
      return applyToolCallStarted(prev, frame, nextLatestSeq, ts, turnId);

    case 'toolCallDelta':
      return applyToolCallDelta(prev, frame, nextLatestSeq, ts, turnId);

    case 'toolCallCompleted':
      return applyToolCallCompleted(prev, frame, nextLatestSeq, ts, turnId);

    case 'approvalRequested': {
      const rawApproval = frame.approvalRequested?.approval;
      if (!rawApproval) return prev;
      const approval = normalizePendingApproval(rawApproval);
      if (hasResolvedApproval(prev, approval.approvalId)) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        pendingApprovals: mergePendingApprovals(prev.pendingApprovals, [approval], prev),
      };
    }

    case 'approvalResolved': {
      const ev = frame.approvalResolved;
      if (!ev) return prev;
      const remaining = prev.pendingApprovals.filter(
        (item) => item.approvalId !== ev.approvalId,
      );
      // First-Decision-Wins：若该审批早前已收敛过，仅幂等移除待审项而不重复插入横幅
      if (hasResolvedApproval(prev, ev.approvalId)) {
        return {
          ...prev,
          latestSeq: nextLatestSeq,
          pendingApprovals: remaining,
        };
      }
      const pending = ev.approvalId
        ? prev.pendingApprovals.find((item) => item.approvalId === ev.approvalId)
        : undefined;
      const toolCallId = ev.toolCallId?.trim() || pending?.toolCallId?.trim() || '';
      // 部分历史裁决帧没有 turnId。只有唯一命中工具 ID 才能跨轮归属。
      const matches = !frame.turnId && toolCallId
        ? prev.items.filter((item) => item.kind === 'tool_call' && item.toolCallId === toolCallId)
        : [];
      const targetTurnId = matches.length === 1 ? matches[0]!.turnId : turnId;
      const historical = prev.committedTurns.find((turn) => turn.turnId === targetTurnId);
      const banner: ApprovalResolvedBannerItem = {
        id: `approval-res-${ev.approvalId}-${seq}`,
        kind: 'approval_resolved',
        turnId: targetTurnId,
        approvalId: ev.approvalId,
        toolCallId: matches.length > 1 ? '' : toolCallId,
        decision: ev.decision,
        resolvedByClientId: ev.resolvedByClientId,
        reason: ev.reason,
        timestampUnixMs: ts,
      };
      const extra = { latestSeq: nextLatestSeq, pendingApprovals: remaining };
      if (historical) {
        const turns = prev.committedTurns.map((turn) =>
          turn === historical ? { ...turn, items: [...turn.items, banner] } : turn,
        );
        return withUpdatedActiveTurn(prev, turns, prev.activeTurn, extra);
      }
      if (!targetTurnId && !prev.activeTurn) {
        const auditTurnId = `approval-turn-${ev.approvalId}-${seq}`;
        const auditTurn: TimelineTurn = {
          turnId: auditTurnId,
          status: 'completed',
          items: [{ ...banner, turnId: auditTurnId }],
          startedUnixMs: ts,
          settledUnixMs: ts,
        };
        return withUpdatedActiveTurn(prev, [...prev.committedTurns, auditTurn], null, extra);
      }
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: [...activeTurn.items, { ...banner, turnId: activeTurn.turnId }] },
        extra,
      );
    }

    case 'usageUpdated': {
      const sessionTotal = buildUsage(frame.usageUpdated?.sessionTotal);
      // 严格只取显式 turnUsage，绝不把全会话累计 sessionTotal 回退充当单轮 latestTurnUsage。
      const turnOnly = buildUsage(frame.usageUpdated?.turnUsage);
      const nextContextWindow = buildContextWindow(frame.usageUpdated?.contextWindow);
      if (!sessionTotal && !turnOnly && !nextContextWindow) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        sessionUsage: sessionTotal ?? prev.sessionUsage ?? turnOnly,
        latestTurnUsage: turnOnly ?? prev.latestTurnUsage,
        contextWindow: nextContextWindow ?? prev.contextWindow,
      };
    }

    case 'turnSettled': {
      const ev = frame.turnSettled;
      if (!ev) return prev;
      const nextSession = prev.session
        ? {
            ...prev.session,
            turnStatus: ev.status,
            undoCount: ev.undoCount,
            activeTurnId: '',
          }
        : null;

      let committedTurns = prev.committedTurns;
      if (prev.activeTurn) {
        const settledTurn: TimelineTurn = {
          ...prev.activeTurn,
          status: mapProtoTurnStatus(ev.status),
          settledUnixMs: ts,
        };
        committedTurns = [...prev.committedTurns, settledTurn];
      }

      const settledTurnUsage = buildUsage(ev.turnUsage);
      const settledContextWindow = buildContextWindow(ev.contextWindow);
      return withUpdatedActiveTurn(prev, committedTurns, null, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        activeTurnId: '',
        turnStatus: ev.status,
        lastError: ev.errorMessage || null,
        sessionUsage: prev.sessionUsage ?? settledTurnUsage,
        latestTurnUsage: settledTurnUsage ?? prev.latestTurnUsage,
        contextWindow: settledContextWindow ?? prev.contextWindow,
      });
    }

    case 'slashCommandOutput': {
      const ev = frame.slashCommandOutput;
      if (!ev) return prev;
      const isCompactSucceeded =
        !ev.isError && (ev.command || '').trim().toLowerCase() === '/compact';
      const nextBase =
        isCompactSucceeded && !prev.contextWindow?.compacted
          ? {
              ...prev,
              contextWindow: {
                usedTokens: 0,
                maxTokens: prev.contextWindow?.maxTokens ?? 0,
                inputTokens: 0,
                outputTokens: 0,
                thoughtTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                compacted: true,
              },
            }
          : prev;
      return appendActiveTurnItem(nextBase, turnId, ts, nextLatestSeq, (resolvedTurnId) => ({
        id: `slash-${seq}`,
        kind: 'slash',
        turnId: resolvedTurnId,
        command: ev.command,
        text: ev.output,
        isError: ev.isError,
        timestampUnixMs: ts,
      }));
    }

    case 'systemNotice': {
      const ev = frame.systemNotice;
      if (!ev) return prev;
      const code = (ev.code || '').trim();
      const childId =
        (!ev.level || ev.level === 'info') &&
        (!code || code === 'subsession_completed') &&
        completedSubSessionId(ev.message);
      if (childId) {
        return {
          ...prev,
          latestSeq: nextLatestSeq,
          subSessionCompletions: new Map(prev.subSessionCompletions).set(childId, ev.message),
        };
      }
      const isCompactionCompletedNotice =
        ev.level !== 'error' &&
        ev.level !== 'warning' &&
        (code === 'pi_compaction_end' || code === 'context_compacted');
      const baseState =
        isCompactionCompletedNotice && !prev.contextWindow?.compacted
          ? {
              ...prev,
              contextWindow: {
                usedTokens: 0,
                maxTokens: prev.contextWindow?.maxTokens ?? 0,
                inputTokens: 0,
                outputTokens: 0,
                thoughtTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                compacted: true,
              },
            }
          : prev;
      if (SUPPRESSED_TIMELINE_NOTICE_CODES.has(code)) {
        return { ...baseState, latestSeq: nextLatestSeq };
      }

      const noticeItem: MessageTimelineItem = {
        id: `notice-${seq}`,
        kind: 'system',
        turnId: turnId || baseState.activeTurn?.turnId || `notice-turn-${seq}`,
        text: `[${ev.level || 'info'}] ${ev.message}`,
        isError: ev.level === 'error',
        timestampUnixMs: ts,
      };

      // 正在进行中的活跃轮次：直接挂载到当前 activeTurn，不改变轮次状态。
      if (baseState.activeTurn && (!turnId || baseState.activeTurn.turnId === turnId)) {
        return withUpdatedActiveTurn(
          baseState,
          baseState.committedTurns,
          { ...baseState.activeTurn, items: [...baseState.activeTurn.items, noticeItem] },
          { latestSeq: nextLatestSeq },
        );
      }

      // 空闲态（prev.activeTurn === null 且 turnId 为空）：严禁调用 ensureActiveTurn 伪造 status: 'running' 幽灵轮次。
      if (!turnId && !baseState.activeTurn) {
        const settledNoticeTurn: TimelineTurn = {
          turnId: noticeItem.turnId,
          status: 'completed',
          items: [noticeItem],
          startedUnixMs: ts,
          settledUnixMs: ts,
        };
        return withUpdatedActiveTurn(
          baseState,
          [...baseState.committedTurns, settledNoticeTurn],
          null,
          {
            latestSeq: nextLatestSeq,
          },
        );
      }

      // 已结算的历史回合补录通知：直接归入对应历史回合，绝不重新拉起运行态。
      if (
        turnId &&
        baseState.committedTurns.some((t) => t.turnId === turnId)
      ) {
        const nextCommitted = baseState.committedTurns.map((t) =>
          t.turnId === turnId ? { ...t, items: [...t.items, noticeItem] } : t,
        );
        return withUpdatedActiveTurn(baseState, nextCommitted, baseState.activeTurn, {
          latestSeq: nextLatestSeq,
        });
      }

      return appendActiveTurnItem(baseState, turnId, ts, nextLatestSeq, () => noticeItem);
    }

    case 'configOptionsUpdated': {
      const ev = frame.configOptionsUpdated;
      const nextConfigOptions = ev?.configOptions ?? [];
      const modelOption = nextConfigOptions.find(
        (opt) => opt.category === 'model' || opt.id === 'model',
      );
      const nextSession = prev.session
        ? {
            ...prev.session,
            configOptions: [...nextConfigOptions],
            ...(modelOption?.currentValue
              ? sessionModelPatch(prev.session.providerId, modelOption.currentValue)
              : {}),
          }
        : null;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        session: nextSession,
        configOptions: nextConfigOptions,
      };
    }

    case 'queueUpdated': {
      const ev = frame.queueUpdated;
      const steering = Array.isArray(ev?.steering) ? [...ev.steering] : [];
      const followUp = Array.isArray(ev?.followUp) ? [...ev.followUp] : [];
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        remoteQueue: { steering, followUp },
      };
    }

    case 'sessionRolledBack': {
      const ev = frame.sessionRolledBack;
      const isFilesOnly =
        ev?.mode === 'ROLLBACK_MODE_FILES_ONLY' || (ev?.mode as unknown) === 3;
      const removedIds = new Set(ev?.rolledBackTurnIds ?? []);
      const nextCommitted = isFilesOnly
        ? prev.committedTurns
        : prev.committedTurns.filter((t) => !removedIds.has(t.turnId));
      const nextActive =
        !isFilesOnly && prev.activeTurn && removedIds.has(prev.activeTurn.turnId)
          ? null
          : prev.activeTurn;
      const nextSession = prev.session
        ? {
            ...prev.session,
            latestSeq: nextLatestSeq,
            undoCount: ev?.undoCount ?? prev.session.undoCount,
            redoCount: ev?.redoCount ?? prev.session.redoCount,
          }
        : null;
      return withUpdatedActiveTurn(prev, nextCommitted, nextActive, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        lastError: null,
      });
    }

    case 'sessionRedone': {
      const ev = frame.sessionRedone;
      const restoredMsgs = ev?.restoredMessages ?? [];
      const restoredTurns = buildRestoredTimelineTurns(restoredMsgs);
      const existingIds = new Set(prev.committedTurns.map((t) => t.turnId));
      const mergedCommitted = [
        ...prev.committedTurns,
        ...restoredTurns.filter((t) => !existingIds.has(t.turnId)),
      ];
      const nextSession = prev.session
        ? {
            ...prev.session,
            latestSeq: nextLatestSeq,
            undoCount: ev?.undoCount ?? prev.session.undoCount,
            redoCount: ev?.redoCount ?? prev.session.redoCount,
          }
        : null;
      return withUpdatedActiveTurn(prev, mergedCommitted, prev.activeTurn, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        lastError: null,
      });
    }

    case 'subagentUpdated':
      return applySubagentUpdated(prev, frame, nextLatestSeq, ts);

    case 'subagentMessage':
      return applySubagentMessage(prev, frame, nextLatestSeq, ts);

    default:
      // 安全忽略未来扩展的未知 oneof 事件分支（遵守 design/0001 演进规范）
      return { ...prev, latestSeq: nextLatestSeq };
  }
}

// ==============================
// 私有单条目与流式文本增量合并辅助
// ==============================

/**
 * 按 `approvalId` 幂等合并既有与新到达的待审批列表，过滤已收敛审批并保留完整元数据。
 *
 * @internal
 */
export function mergePendingApprovals(
  existing: readonly PendingApproval__Output[],
  incoming: readonly PendingApproval__Output[],
  state: Pick<SessionViewState, 'activeTurn' | 'committedTurns'>,
): PendingApproval__Output[] {
  const merged = new Map<string, PendingApproval__Output>();
  const put = (item: PendingApproval__Output) => {
    const id = item.approvalId?.trim();
    if (!id || hasResolvedApproval(state as SessionViewState, id)) {
      return;
    }
    const prev = merged.get(id);
    if (!prev) {
      merged.set(id, item);
      return;
    }
    merged.set(id, {
      ...prev,
      ...item,
      turnId: item.turnId || prev.turnId,
      toolCallId: item.toolCallId || prev.toolCallId,
      toolName: item.toolName || prev.toolName,
      inputJson: item.inputJson || prev.inputJson,
      reason: item.reason || prev.reason,
      createdUnixMs: item.createdUnixMs || prev.createdUnixMs,
      originSessionId: item.originSessionId || prev.originSessionId,
      syncProjectIds:
        item.syncProjectIds.length > 0 ? item.syncProjectIds : prev.syncProjectIds,
      expandsParentScope: item.expandsParentScope || prev.expandsParentScope,
      interactionKind: item.interactionKind || prev.interactionKind,
      options: item.options && item.options.length > 0 ? item.options : prev.options,
      placeholder: item.placeholder || prev.placeholder,
      prefill: item.prefill || prev.prefill,
    });
  };

  for (const item of existing) {
    put(item);
  }
  for (const item of incoming) {
    put(item);
  }
  return Array.from(merged.values());
}

function appendActiveTurnItem(
  prev: SessionViewState,
  turnId: string,
  ts: number,
  nextLatestSeq: string,
  buildItem: (resolvedTurnId: string) => TimelineItem,
): SessionViewState {
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    { ...activeTurn, items: [...activeTurn.items, buildItem(activeTurn.turnId)] },
    { latestSeq: nextLatestSeq },
  );
}

function appendStreamDeltaItem(
  prev: SessionViewState,
  turnId: string,
  ts: number,
  nextLatestSeq: string,
  kind: 'thinking' | 'assistant',
  idPrefix: 'thinking' | 'assistant',
  rawItemId: string,
  delta: string,
): SessionViewState {
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const itemId = `${idPrefix}-${activeTurn.turnId}-${rawItemId}`;
  const last = nextItems[nextItems.length - 1];
  if (last && last.kind === kind && (last.streamItemId ?? last.id) === itemId) {
    nextItems[nextItems.length - 1] = { ...last, text: last.text + delta };
  } else {
    // 部分引擎对每段思考都返回 default。保留首段 ID，后续段以首帧序号区分。
    const reused = nextItems.some((item) => item.id === itemId);
    nextItems.push({
      id: reused ? `${itemId}:${nextLatestSeq}` : itemId,
      ...(reused ? { streamItemId: itemId } : {}),
      kind,
      turnId: activeTurn.turnId,
      text: delta,
      timestampUnixMs: ts,
    });
  }
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    { ...activeTurn, items: nextItems },
    { latestSeq: nextLatestSeq },
  );
}

// 将 SessionRedoneEvent 携带的结构化 StoredMessage 列表轻量还原为可渲染的 TimelineTurn 列表（零循环依赖）。
function buildRestoredTimelineTurns(messages: readonly StoredMessage__Output[]): TimelineTurn[] {
  if (!messages.length) return [];
  const turnMap = new Map<string, {
    turnId: string;
    startedUnixMs: number;
    items: TimelineItem[];
    requestedModel?: TimelineTurn['requestedModel'];
  }>();
  const turnOrder: string[] = [];

  for (const msg of messages) {
    const tid = msg.turnId || `turn-restored-${msg.seq || msg.messageId}`;
    const msgTs = parseTimestamp(msg.createdUnixMs);
    let bucket = turnMap.get(tid);
    if (!bucket) {
      bucket = {
        turnId: tid,
        startedUnixMs: msgTs,
        items: [],
      };
      turnMap.set(tid, bucket);
      turnOrder.push(tid);
    }

    bucket.requestedModel ??= readRequestedModel(msg);
    const blocks = msg.blocks ?? [];
    if (msg.role === 'MESSAGE_ROLE_USER') {
      const textParts: string[] = [];
      const attachments: Array<{
        name: string;
        mimeType: string;
        kind: 'image' | 'file_link' | 'inline_file';
        localPath: string;
        sizeBytes: number;
      }> = [];
      for (const b of blocks) {
        if (b.block === 'text' && b.text?.text) {
          textParts.push(b.text.text);
        } else if (b.block === 'attachment' && b.attachment) {
          const k = b.attachment.kind;
          attachments.push({
            name: b.attachment.name || '',
            mimeType: b.attachment.mimeType || '',
            kind:
              k === 'ATTACHMENT_KIND_IMAGE'
                ? 'image'
                : k === 'ATTACHMENT_KIND_INLINE_FILE'
                  ? 'inline_file'
                  : 'file_link',
            localPath: b.attachment.localPath || '',
            sizeBytes: Number(b.attachment.sizeBytes ?? 0) || 0,
          });
        }
      }
      bucket.items.push({
        id: msg.messageId || `user-${tid}-${msg.seq}`,
        kind: 'user',
        turnId: tid,
        text: textParts.join('\n'),
        ...(attachments.length > 0 ? { attachments } : {}),
        timestampUnixMs: msgTs,
      });
    } else if (msg.role === 'MESSAGE_ROLE_ASSISTANT') {
      const toolIdxMap = new Map<string, number>();
      blocks.forEach((b, idx) => {
        if (b.block === 'thinking' && b.thinking?.thinking) {
          bucket!.items.push({
            id: `thinking-${msg.messageId || tid}-${idx}`,
            kind: 'thinking',
            turnId: tid,
            text: b.thinking.thinking,
            timestampUnixMs: msgTs,
          });
        } else if (b.block === 'text' && b.text?.text) {
          bucket!.items.push({
            id: `assistant-${msg.messageId || tid}-${idx}`,
            kind: 'assistant',
            turnId: tid,
            text: b.text.text,
            timestampUnixMs: msgTs,
          });
        } else if (b.block === 'toolUse' && b.toolUse) {
          const toolName = b.toolUse.toolName || 'tool';
          const inputJson = b.toolUse.inputJson || '{}';
          const callId = b.toolUse.toolCallId || `${tid}-${idx}`;
          const item: ToolCallTimelineItem = {
            id: `tool-${callId}`,
            kind: 'tool_call',
            turnId: tid,
            toolCallId: callId,
            toolName,
            inputJson,
            output: '',
            isError: false,
            status: 'completed',
            activity: classifyActivityStep(toolName, inputJson),
            timestampUnixMs: msgTs,
          };
          toolIdxMap.set(callId, bucket!.items.length);
          bucket!.items.push(item);
        } else if (b.block === 'toolResult' && b.toolResult) {
          const pos = toolIdxMap.get(b.toolResult.toolCallId);
          if (pos !== undefined) {
            const existing = bucket!.items[pos];
            if (existing && existing.kind === 'tool_call') {
              const isError = Boolean(b.toolResult.isError);
              bucket!.items[pos] = {
                ...existing,
                output: b.toolResult.output || '',
                isError,
                status: 'completed',
                activity: classifyActivityStep(existing.toolName, existing.inputJson, b.toolResult.output),
              };
            }
          }
        }
      });
    }
  }

  return turnOrder.map((id) => {
    const b = turnMap.get(id)!;
    return {
      turnId: b.turnId,
      requestedModel: b.requestedModel,
      status: 'completed',
      startedUnixMs: b.startedUnixMs,
      items: b.items,
    };
  });
}
