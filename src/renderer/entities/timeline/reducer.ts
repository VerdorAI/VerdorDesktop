/**
 * `[Renderer]` 会话流式事件不可变归约器（Reducer）主入口模块。
 *
 * @remarks
 * 负责维护单调 `seq` 去重、跨会话帧隔离、历史 `committedTurns` 引用稳定性、
 * 跨端 First-Decision-Wins 审批幂等收敛与流式活动步骤分类，同时兼容重导出
 * {@link parseTimestamp}、{@link compareSeq} 与 {@link flattenTurns}。
 */

import {
  inferTaskCategory,
  type SessionServerFrame__Output,
} from '@shared/types/index';
import { compareSeq, flattenTurns, parseTimestamp } from './reducer-helpers';
import { applyPlanUpdatedToPlans } from './reducer-plans';
import { isExternalSubagentFrame } from './reducer-subagents';
import { applyNativeToolUpdated, applyToolEditProgressCallback } from './reducer-tools';
import { dispatchSessionFrameEvent, mergePendingApprovals } from './reducer-turns';
import {
  hasOptimisticUserItem,
  isOptimisticTurnId,
  mergeContinuationMarkers,
  normalizeContinuationMarker,
  normalizeContinuationOperation,
  type SessionViewState,
} from './types';

// ==============================
// 兼容重导出基础序号与回合工具
// ==============================

export {
  applyToolEditProgressCallback,
  compareSeq,
  flattenTurns,
  mergePendingApprovals,
  parseTimestamp,
};

// ==============================
// 公开单帧与微批会话帧归约入口
// ==============================

function parseRuntimeRevisionSafe(raw: string | number | null | undefined): bigint {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

/**
 * 将单条实时 `SessionServerFrame` 纯函数式归约至 {@link SessionViewState}。
 *
 * @remarks
 * 归约器严格保障以下四大不变量：
 * 1. **跨会话帧隔离**：若当前视图已绑定会话且入帧 `sessionId` 不一致，直接原样返回 `prev`；
 * 2. **单调 `seq` 去重**：`allowReplay === false` 时，所有非 `'0'` 且不大于 `prev.latestSeq`
 *    的常规帧将被直接丢弃（仅允许 `watchAttached`、`heartbeat`、`streamGap` 控制帧通过）；
 * 3. **历史引用零分配**：活跃回合流式推进期间，`prev.committedTurns` 保持严格引用相等（`===`）；
 * 4. **First-Decision-Wins 幂等性**：同一 `approvalId` 仅首次落盘收敛横幅，重复请求或决策帧自动去重。
 *
 * @param prev - 归约前的会话视图状态
 * @param frame - 接收到的服务端事件帧
 * @param allowReplay - 是否处于快照恢复期而允许重放非递增序号的历史近期事件
 * @defaultValue `allowReplay` 默认为 `false`
 * @returns 迁移后的不可变 {@link SessionViewState}；被过滤或忽略时原引用返回 `prev`
 *
 * @example
 * ```ts
 * const nextState = applySessionFrame(state, serverFrame);
 * ```
 */
export function applySessionFrame(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  allowReplay = false,
  receivedAtUnixMs = Date.now(),
): SessionViewState {
  if (prev.session && frame.sessionId && frame.sessionId !== prev.session.sessionId) {
    return prev;
  }

  const seq = frame.seq || '0';
  const isForwardedSubSessionApproval =
    (frame.event === 'approvalRequested' &&
      Boolean(frame.approvalRequested?.approval?.originSessionId?.trim())) ||
    (frame.event === 'approvalResolved' &&
      Boolean(frame.approvalResolved?.approvalId) &&
      prev.pendingApprovals.some(
        (item) => item.approvalId === frame.approvalResolved?.approvalId,
      ));
  const seqCmp = compareSeq(seq, prev.latestSeq);
  // 允许与 sessionRolledBack / sessionRedone 共用同一 out.EventSeq 的 planUpdated 或
  // 伴随 contextWindow 的 usageUpdated（design/0095）进入后续幂等刷新。
  const isSameSeqPlanUpdate = frame.event === 'planUpdated' && seqCmp === 0;
  const isSameSeqContextWindowUpdate =
    frame.event === 'usageUpdated' && seqCmp === 0 && Boolean(frame.usageUpdated?.contextWindow);
  if (!allowReplay && seq !== '0' && seqCmp <= 0) {
    if (
      frame.event !== 'watchAttached' &&
      frame.event !== 'heartbeat' &&
      frame.event !== 'streamGap' &&
      !isForwardedSubSessionApproval &&
      !isSameSeqPlanUpdate &&
      !isSameSeqContextWindowUpdate
    ) {
      return prev;
    }
  }

  const nextLatestSeq = compareSeq(seq, prev.latestSeq) > 0 ? seq : prev.latestSeq;
  const ts = parseTimestamp(frame.timestampUnixMs);
  const turnId = frame.turnId || prev.activeTurnId || prev.activeTurn?.turnId || '';

  let next: SessionViewState;
  if (frame.event === 'continuationUpdated') {
    const op = normalizeContinuationOperation(frame.continuationUpdated?.operation);
    const mergedMarkers =
      op?.phase === 'CONTINUATION_PHASE_COMMITTED' && op.marker
        ? mergeContinuationMarkers(prev.continuationMarkers, [op.marker])
        : prev.continuationMarkers;
    next = {
      ...prev,
      latestSeq: nextLatestSeq,
      continuationMarkers: mergedMarkers,
      activeContinuation:
        op?.phase === 'CONTINUATION_PHASE_COMMITTED' ? null : op,
    };
  } else if (frame.event === 'continuationCommitted') {
    const ev = frame.continuationCommitted;
    const marker = normalizeContinuationMarker(ev?.marker);
    const updatedSession = ev?.updatedSession ?? null;
    const nextConfigOptions =
      updatedSession?.configOptions && updatedSession.configOptions.length > 0
        ? updatedSession.configOptions
        : prev.configOptions;
    const baseSession = updatedSession ?? prev.session;
    const nextSession = baseSession ? { ...baseSession, redoCount: 0 } : null;
    next = {
      ...prev,
      latestSeq: nextLatestSeq,
      session: nextSession,
      capabilities: updatedSession?.harnessCapabilities ?? prev.capabilities,
      configOptions: nextConfigOptions,
      continuationMarkers: marker
        ? mergeContinuationMarkers(prev.continuationMarkers, [marker])
        : prev.continuationMarkers,
      activeContinuation: null,
    };
  } else if (frame.event === 'approvalExecutionChanged') {
    const exec = frame.approvalExecutionChanged?.execution;
    if (exec?.approvalId) {
      const prevExec = prev.approvalExecutions?.[exec.approvalId];
      const prevRev = parseRuntimeRevisionSafe(prevExec?.revision);
      const nextRev = parseRuntimeRevisionSafe(exec.revision);
      next = {
        ...prev,
        latestSeq: nextLatestSeq,
        approvalExecutions:
          !prevExec || nextRev >= prevRev
            ? { ...(prev.approvalExecutions ?? {}), [exec.approvalId]: exec }
            : prev.approvalExecutions,
      };
    } else {
      next = { ...prev, latestSeq: nextLatestSeq };
    }
  } else if (frame.event === 'runtimeStateChanged') {
    const incoming = frame.runtimeStateChanged?.runtimeState ?? null;
    if (incoming) {
      const prevRev = parseRuntimeRevisionSafe(prev.runtimeState?.revision);
      const nextRev = parseRuntimeRevisionSafe(incoming.revision);
      const shouldApply = !prev.runtimeState || nextRev >= prevRev;
      const isLocalOptimisticTurn = Boolean(
        prev.activeTurn &&
          (isOptimisticTurnId(prev.activeTurn.turnId) || hasOptimisticUserItem(prev.activeTurn)),
      );
      const incomingRefersToOlderCommittedTurn = Boolean(
        incoming.activeTurnId &&
          prev.activeTurn &&
          incoming.activeTurnId !== prev.activeTurn.turnId &&
          prev.committedTurns.some((turn) => turn.turnId === incoming.activeTurnId),
      );
      const preserveLocalOptimisticTurn =
        isLocalOptimisticTurn &&
        ((!incoming.activeTurnId &&
          incoming.turnStatus !== 'TURN_STATUS_RUNNING' &&
          isOptimisticTurnId(prev.activeTurn?.turnId)) ||
          incomingRefersToOlderCommittedTurn);
      const effectiveIncoming =
        shouldApply && preserveLocalOptimisticTurn
          ? {
              ...incoming,
              // BUG 0204 (#3): 乐观发送期间暂压 waitingForDecision 时严禁拉高 revision（对齐 watchAttached），
              // 确保若发送拒单/失败回滚，rollbackOptimisticUserTurn 不会误判已收到新版非等待态而永久丢失问答卡。
              revision: prev.runtimeState?.revision ?? '0',
              activeTurnId: prev.activeTurnId,
              turnStatus: 'TURN_STATUS_RUNNING' as const,
              waitingForDecision: false,
              waitingDecisionTurnId: '',
              foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
              asyncWait: null,
            }
          : incoming;
      const nextSession =
        shouldApply &&
        prev.session &&
        (prev.session.waitingForDecision !== effectiveIncoming.waitingForDecision ||
          (effectiveIncoming.foregroundPhase &&
            effectiveIncoming.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' &&
            prev.session.foregroundPhase !== effectiveIncoming.foregroundPhase))
          ? {
              ...prev.session,
              waitingForDecision: effectiveIncoming.waitingForDecision,
              ...(effectiveIncoming.foregroundPhase &&
              effectiveIncoming.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
                ? { foregroundPhase: effectiveIncoming.foregroundPhase }
                : {}),
            }
          : prev.session;
      const serverMainActivityMs = shouldApply
        ? parseTimestamp(effectiveIncoming.lastMainActivityUnixMs)
        : 0;
      const nextMainActivityMs =
        serverMainActivityMs > 0 &&
        (prev.lastMainActivityUnixMs === undefined ||
          serverMainActivityMs > prev.lastMainActivityUnixMs)
          ? serverMainActivityMs
          : prev.lastMainActivityUnixMs;
      const nextDispatchedAsync =
        shouldApply &&
        effectiveIncoming.foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC'
          ? true
          : prev.turnDispatchedAsyncWaiter;
      const prevWasReopening =
        prev.runtimeState?.harnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
      const nextIsReopening =
        effectiveIncoming.harnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
      const nextReopenCompletedSeq =
        shouldApply && prevWasReopening && !nextIsReopening
          ? (prev.reopenCompletedSeq ?? 0) + 1
          : prev.reopenCompletedSeq;
      next = {
        ...prev,
        latestSeq: nextLatestSeq,
        runtimeState: shouldApply ? effectiveIncoming : prev.runtimeState,
        ...(nextReopenCompletedSeq !== prev.reopenCompletedSeq
          ? { reopenCompletedSeq: nextReopenCompletedSeq }
          : {}),
        ...(nextSession !== prev.session ? { session: nextSession } : {}),
        ...(nextMainActivityMs !== prev.lastMainActivityUnixMs
          ? { lastMainActivityUnixMs: nextMainActivityMs }
          : {}),
        ...(nextDispatchedAsync !== prev.turnDispatchedAsyncWaiter
          ? { turnDispatchedAsyncWaiter: nextDispatchedAsync }
          : {}),
      };
    } else {
      next = { ...prev, latestSeq: nextLatestSeq };
    }
  } else if (frame.event === 'planUpdated') {
    const ev = frame.planUpdated;
    const nextPlans = applyPlanUpdatedToPlans(prev.plans, ev);
    const nextHasServerPlans = prev.hasServerPlans || Boolean(ev);
    if (
      nextPlans === prev.plans &&
      nextHasServerPlans === prev.hasServerPlans &&
      nextLatestSeq === prev.latestSeq
    ) {
      return prev;
    }
    next = {
      ...prev,
      latestSeq: nextLatestSeq,
      ...(nextPlans !== prev.plans ? { plans: nextPlans } : {}),
      ...(nextHasServerPlans !== prev.hasServerPlans
        ? { hasServerPlans: nextHasServerPlans }
        : {}),
    };
  } else if (frame.event === 'nativeToolUpdated') {
    next = applyNativeToolUpdated(prev, frame, nextLatestSeq, ts, turnId);
  } else {
    next = dispatchSessionFrameEvent(prev, frame, seq, nextLatestSeq, ts, turnId);
    // 换段后首个用户回合若尚未携带段署名，从最新会话投影或匹配标记补齐，确保新段实时署名准确且不覆写历史旧轮。
    if (frame.event === 'userTurnCommitted' && next.activeTurn) {
      const matchedMarker = next.continuationMarkers.find(
        (m) => m.firstTurnId && m.firstTurnId === next.activeTurn?.turnId,
      );
      const rawSegId = matchedMarker?.targetSegmentId ?? next.session?.activeSegmentId ?? '0';
      const parsedSegId = Number.parseInt(String(rawSegId || '0'), 10);
      const segId = Number.isFinite(parsedSegId) && parsedSegId > 0 ? parsedSegId : undefined;
      const segProviderId =
        matchedMarker?.targetProviderId ||
        (segId ? next.session?.providerId || undefined : undefined);
      const segHarnessKind =
        matchedMarker?.targetHarnessKind ||
        (segId &&
        next.session?.harnessKind &&
        next.session.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
          ? next.session.harnessKind
          : undefined);
      if (
        (segId !== undefined && next.activeTurn.segmentId === undefined) ||
        (segProviderId && !next.activeTurn.segmentProviderId) ||
        (segHarnessKind && !next.activeTurn.segmentHarnessKind)
      ) {
        next = {
          ...next,
          activeTurn: {
            ...next.activeTurn,
            ...(segId !== undefined ? { segmentId: next.activeTurn.segmentId ?? segId } : {}),
            ...(segProviderId
              ? { segmentProviderId: next.activeTurn.segmentProviderId ?? segProviderId }
              : {}),
            ...(segHarnessKind
              ? { segmentHarnessKind: next.activeTurn.segmentHarnessKind ?? segHarnessKind }
              : {}),
          },
        };
      }
    }
  }
  if (allowReplay) {
    return next;
  }
  const isSubFrame = isExternalSubagentFrame(frame);

  // seq=0 的后台任务旁路快照更新不属于对话输出进展：不刷新 lastFrameReceivedUnixMs 与 lastMainActivityUnixMs，
  // 仅在活跃回合下观测到非持久定时任务时标记本轮已派发异步等待物，其余情况零分配原引用返回（守住 design/0081 引用恒等契约）。
  if (frame.event === 'quickShellUpdated') {
    return next;
  }

  if (frame.event === 'backgroundTaskUpdated') {
    const task = frame.backgroundTaskUpdated;
    if (next.activeTurn?.status === 'running' && task && !next.turnDispatchedAsyncWaiter) {
      const category = inferTaskCategory(task);
      const isNonDurableSchedule =
        category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER' &&
        !task.scheduleMeta?.durable &&
        (task.status === 'TASK_STATUS_SCHEDULED' || task.status === 'TASK_STATUS_RUNNING');
      if (isNonDurableSchedule) {
        return {
          ...next,
          turnDispatchedAsyncWaiter: true,
        };
      }
    }
    return next;
  }

  if (next.activeTurn?.status === 'running') {
    let nextMainActivityMs = next.lastMainActivityUnixMs;
    let nextMainActivityKind = next.lastMainActivityKind;
    let nextTurnDispatchedAsync = next.turnDispatchedAsyncWaiter;

    if (frame.event === 'userTurnCommitted') {
      nextMainActivityMs = receivedAtUnixMs;
      nextMainActivityKind = 'other';
      nextTurnDispatchedAsync = false;
    } else if (!isSubFrame) {
      if (frame.event === 'thinkingDelta') {
        nextMainActivityMs = receivedAtUnixMs;
        nextMainActivityKind = 'thinking';
      } else if (frame.event === 'textDelta') {
        nextMainActivityMs = receivedAtUnixMs;
        nextMainActivityKind = 'text';
      } else if (frame.event === 'toolCallStarted' || frame.event === 'toolCallDelta') {
        nextMainActivityMs = receivedAtUnixMs;
        nextMainActivityKind = 'tool_running';
      } else if (frame.event === 'toolCallCompleted') {
        nextMainActivityMs = receivedAtUnixMs;
        nextMainActivityKind = 'tool_completed';
      } else if (frame.event === 'nativeToolUpdated') {
        const phase = frame.nativeToolUpdated?.toolMeta?.phase;
        if (phase === 'NATIVE_TOOL_PHASE_PREPARING' || phase === 'NATIVE_TOOL_PHASE_RUNNING') {
          nextMainActivityMs = receivedAtUnixMs;
          nextMainActivityKind = 'tool_running';
        }
      }
    } else if (frame.event === 'subagentUpdated') {
      const subState = (frame.subagentUpdated?.subagent?.state || '').trim().toLowerCase();
      if (subState === 'running' || subState === 'requires_action') {
        nextTurnDispatchedAsync = true;
      }
    }

    if (
      next.lastFrameReceivedUnixMs === receivedAtUnixMs &&
      next.lastMainActivityUnixMs === nextMainActivityMs &&
      next.lastMainActivityKind === nextMainActivityKind &&
      next.turnDispatchedAsyncWaiter === nextTurnDispatchedAsync
    ) {
      return next;
    }
    return {
      ...next,
      lastFrameReceivedUnixMs: receivedAtUnixMs,
      ...(nextMainActivityMs !== undefined ? { lastMainActivityUnixMs: nextMainActivityMs } : {}),
      ...(nextMainActivityKind !== undefined
        ? { lastMainActivityKind: nextMainActivityKind }
        : {}),
      ...(nextTurnDispatchedAsync !== undefined
        ? { turnDispatchedAsyncWaiter: nextTurnDispatchedAsync }
        : {}),
    };
  }
  if (
    next.lastFrameReceivedUnixMs !== undefined ||
    next.lastMainActivityUnixMs !== undefined ||
    next.lastMainActivityKind !== undefined ||
    next.turnDispatchedAsyncWaiter !== undefined
  ) {
    return {
      ...next,
      lastFrameReceivedUnixMs: undefined,
      lastMainActivityUnixMs: undefined,
      lastMainActivityKind: undefined,
      turnDispatchedAsyncWaiter: undefined,
    };
  }
  return next;
}

/**
 * 按顺序将一批流式事件帧连续归约到同一初始状态上。
 *
 * @remarks
 * 常用于消费 `RendererStreamBatcher` 在 16–32ms 时间窗内合并刷新的帧数组，
 * 将多次帧更新收敛为单一的状态迁移提交给 Store。
 *
 * @param prev - 批量归约前的会话视图状态
 * @param frames - 按到达顺序排列的会话事件帧数组
 * @param allowReplay - 是否允许跳过单调序号过滤执行回放
 * @param receivedAtUnixMs - 客户端接收该批帧的本地时间戳（Unix 毫秒，默认 `Date.now()`）
 * @defaultValue `allowReplay` 默认为 `false`
 * @returns 全部事件帧顺次归约后的最终 {@link SessionViewState}
 */
export function applySessionFrames(
  prev: SessionViewState,
  frames: readonly SessionServerFrame__Output[],
  allowReplay = false,
  receivedAtUnixMs = Date.now(),
): SessionViewState {
  let state = prev;
  for (const frame of frames) {
    state = applySessionFrame(state, frame, allowReplay, receivedAtUnixMs);
  }
  return state;
}
