/**
 * `[Renderer]` 按会话帧事件类型（`SessionServerFrame.event`）分派的纯状态归并分支模块。
 *
 * @remarks
 * 本模块仅作为 `reducer` 模块的内部拆分单元，逐分支处理对话回合、流式思考/正文增量、
 * 工具调用生命周期（委托 `reducer-tools`）、First-Decision-Wins 审批与用量统计等事件帧。
 */

import {
  normalizePendingApproval,
  normalizeQuickShellContentBlock,
  type PendingApproval__Output,
  type QuickShellUpdatedEvent__Output,
  type SessionServerFrame__Output,
} from '@shared/types/index';
import {
  buildContextWindow,
  buildUsage,
  compareSeq,
  ensureActiveTurn,
  hasResolvedApproval,
  mapProtoTurnStatus,
  mergeAllowedApprovalIntoTurnItems,
  settleRunningItemsForTerminalTurn,
  withUpdatedActiveTurn,
} from './reducer-helpers';
import { completedSubSessionId } from './subsession-notice';
import { applyDeliveryQueue, commitDeliveries } from './session-delivery';
import { readRequestedModel, sessionModelPatch } from './requested-model';
import { storedMessagesToTurns } from './stored-messages';
import {
  applyBackgroundTaskUpdatedToTimeline,
  applyNativeToolUpdated,
  applySessionTasksToTimeline,
  applyToolCallCompleted,
  applyToolCallDelta,
  applyToolCallStarted,
} from './reducer-tools';
import { syncWatchAttachedPlans } from './reducer-plans';
import {
  applySubagentMessage,
  applySubagentStreamDelta,
  applySubagentUpdated,
  mergeExternalSubagentSnapshots,
} from './reducer-subagents';
import {
  isOptimisticTurnId,
  tChat,
  toTimelineAttachments,
  type ApprovalResolvedBannerItem,
  type MessageTimelineItem,
  type QuickShellTimelineItem,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
} from './types';

// ==============================
// 内部帧事件分支分派入口（@internal）
// ==============================

/**
 * 配置同步、权限与思考深度切换过渡态及底层引擎调试日志类 `systemNotice` code 集合。
 * 该类事件保持后台静默收敛，绝不写入聊天时间线也不弹 Toast。
 */
const SUPPRESSED_TIMELINE_NOTICE_CODES = new Set<string>([
  'mode_changed',
  'permission_mode_switched',
  'permission_mode_pending',
  'permission_mode_resuming',
  'model_switched',
  'model_switch_pending',
  'model_switch_resuming',
  'model_switch_failed',
  'effort_switched',
  'effort_switch_pending',
  'effort_switch_resuming',
  'effort_switch_failed',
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
      const hasControlMode =
        ev.controlMode && ev.controlMode !== 'SESSION_CONTROL_MODE_UNSPECIFIED';
      const preserveLocalOptimisticTurn =
        Boolean(prev.activeTurn && isOptimisticTurnId(prev.activeTurn.turnId)) &&
        !ev.activeTurnId &&
        ev.turnStatus !== 'TURN_STATUS_RUNNING';

      // 当服务端紧随 watchAttached 补发 replayFromSeq..latestSeq 缺失重放帧时，严禁提前把 latestSeq
      // 拉高到 ev.latestSeq，否则随后的重放帧（含新建会话 seq=1 首段重放或重启收敛补发的 turnSettled）会被单调去重全部丢弃（BUG 0204 #6a）。
      const hasIncomingReplay =
        Boolean(ev.replayFromSeq && ev.latestSeq) &&
        /^\d+$/.test(ev.replayFromSeq) &&
        compareSeq(ev.replayFromSeq, '0') > 0 &&
        compareSeq(ev.latestSeq, ev.replayFromSeq) >= 0 &&
        ((compareSeq(nextLatestSeq, '0') > 0 && compareSeq(nextLatestSeq, ev.replayFromSeq) < 0) ||
          (compareSeq(nextLatestSeq, '0') === 0 && ev.replayFromSeq === '1'));
      let watchLatestSeq = nextLatestSeq;
      if (hasIncomingReplay) {
        const replayFloor = (BigInt(ev.replayFromSeq) - 1n).toString();
        if (compareSeq(replayFloor, watchLatestSeq) > 0) {
          watchLatestSeq = replayFloor;
        }
      } else if (ev.latestSeq && compareSeq(ev.latestSeq, watchLatestSeq) > 0) {
        watchLatestSeq = ev.latestSeq;
      }

      const authoritativeTurnStatus =
        ev.turnStatus && ev.turnStatus !== 'TURN_STATUS_UNSPECIFIED'
          ? ev.turnStatus
          : ev.runtimeState?.turnStatus &&
              ev.runtimeState.turnStatus !== 'TURN_STATUS_UNSPECIFIED'
            ? ev.runtimeState.turnStatus
            : undefined;
      const authoritativeActiveTurnId =
        ev.activeTurnId || ev.runtimeState?.activeTurnId || '';
      const serverReportsTerminalWithoutActiveTurn =
        !preserveLocalOptimisticTurn &&
        !authoritativeActiveTurnId &&
        Boolean(authoritativeTurnStatus) &&
        authoritativeTurnStatus !== 'TURN_STATUS_RUNNING';
      // 若后续仍有重放帧待归并，保留现有 activeTurn 供紧随抵达的增量与 turnSettled 帧原位完整结算；
      // 仅在无后续重放帧时由 watchAttached 直接收敛，杜绝重复建轮与 UI 永久假死。
      const shouldSettleStaleActiveTurnNow =
        serverReportsTerminalWithoutActiveTurn && !hasIncomingReplay;

      const nextActiveTurnId = preserveLocalOptimisticTurn
        ? prev.activeTurnId
        : shouldSettleStaleActiveTurnNow
          ? ''
          : authoritativeActiveTurnId || prev.activeTurnId;
      const nextTurnStatus = preserveLocalOptimisticTurn
        ? prev.turnStatus
        : shouldSettleStaleActiveTurnNow
          ? authoritativeTurnStatus!
          : hasIncomingReplay && prev.activeTurn
            ? prev.turnStatus
            : authoritativeTurnStatus ?? prev.turnStatus;

      const nextSession = prev.session
        ? {
            ...prev.session,
            ...(ev.configOptions && ev.configOptions.length > 0
              ? {
                  configOptions: [...nextConfigOptions],
                  ...(modelOption?.currentValue
                    ? sessionModelPatch(prev.session.providerId, modelOption.currentValue)
                    : {}),
                }
              : {}),
            ...(hasControlMode ? { controlMode: ev.controlMode } : {}),
            ...(shouldSettleStaleActiveTurnNow
              ? {
                  activeTurnId: '',
                  turnStatus: authoritativeTurnStatus,
                  foregroundPhase: (ev.runtimeState?.waitingForDecision ??
                  prev.session.waitingForDecision)
                    ? ('SESSION_FOREGROUND_PHASE_WAITING_DECISION' as const)
                    : ('SESSION_FOREGROUND_PHASE_IDLE' as const),
                }
              : {}),
          }
        : prev.session;
      const nextExternalSubagents = mergeExternalSubagentSnapshots(
        prev.externalSubagents,
        ev.externalSubagents,
        ts,
      );
      const hasIncomingPlans = Boolean(ev.plans && ev.plans.length > 0);
      const nextHasServerPlans = prev.hasServerPlans || hasIncomingPlans;
      const nextPlans = syncWatchAttachedPlans(prev.plans, ev.plans, {
        hasServerPlans: prev.hasServerPlans,
        hasIncomingReplay,
        watchLatestSeq,
      });
      const syncedWatchSession = nextSession
        ? preserveLocalOptimisticTurn
          ? nextSession.waitingForDecision
            ? { ...nextSession, waitingForDecision: false }
            : nextSession
          : ev.runtimeState &&
              nextSession.waitingForDecision !== Boolean(ev.runtimeState.waitingForDecision)
            ? { ...nextSession, waitingForDecision: Boolean(ev.runtimeState.waitingForDecision) }
            : nextSession
        : nextSession;
      const nextRuntimeState = ev.runtimeState
        ? preserveLocalOptimisticTurn &&
          (ev.runtimeState.waitingForDecision || ev.runtimeState.waitingDecisionTurnId)
          ? {
              ...ev.runtimeState,
              waitingForDecision: false,
              waitingDecisionTurnId: '',
              // 严守：前端因乐观发送暂压 waitingForDecision 时绝不拉高 revision，
              // 确保异步发送失败回滚时仍能识别为未收到新版服务端收敛并完整恢复 AskQuestion 卡片。
              revision: prev.runtimeState?.revision ?? '0',
            }
          : ev.runtimeState
        : shouldSettleStaleActiveTurnNow && prev.runtimeState
          ? {
              ...prev.runtimeState,
              turnStatus: authoritativeTurnStatus ?? prev.runtimeState.turnStatus,
              foregroundPhase: prev.runtimeState.waitingForDecision
                ? ('SESSION_FOREGROUND_PHASE_WAITING_DECISION' as const)
                : ('SESSION_FOREGROUND_PHASE_IDLE' as const),
              asyncWait: null,
            }
          : prev.runtimeState;

      let settledCommittedTurns = prev.committedTurns;
      let nextActiveTurn = prev.activeTurn;
      if (shouldSettleStaleActiveTurnNow && prev.activeTurn && authoritativeTurnStatus) {
        const mappedStatus = mapProtoTurnStatus(authoritativeTurnStatus);
        const terminalStatus =
          mappedStatus === 'aborted' || mappedStatus === 'failed' ? mappedStatus : 'completed';
        const settledTurn: TimelineTurn = {
          ...prev.activeTurn,
          status: mappedStatus,
          items: settleRunningItemsForTerminalTurn(prev.activeTurn.items, terminalStatus),
          settledUnixMs: prev.activeTurn.settledUnixMs ?? ts,
        };
        settledCommittedTurns = [...prev.committedTurns, settledTurn];
        nextActiveTurn = null;
      }

      const serverWatchMainActivityMs = Number(ev.runtimeState?.lastMainActivityUnixMs || 0);
      const nextWatchMainActivityMs =
        shouldSettleStaleActiveTurnNow
          ? undefined
          : Number.isFinite(serverWatchMainActivityMs) && serverWatchMainActivityMs > 0
            ? serverWatchMainActivityMs
            : prev.lastMainActivityUnixMs;
      const nextWatchDispatchedAsync = shouldSettleStaleActiveTurnNow
        ? undefined
        : ev.runtimeState?.foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
            nextExternalSubagents.some((s) => {
              const st = (s.state || '').trim().toLowerCase();
              return st === 'running' || st === 'requires_action';
            })
          ? true
          : prev.turnDispatchedAsyncWaiter;

      const watchLatestContextWindow = buildContextWindow(
        ev.latestContextWindow ??
          ((ev as unknown as Record<string, unknown>).latest_context_window as Parameters<
            typeof buildContextWindow
          >[0]),
      );

      const prevWatchWasReopening =
        prev.runtimeState?.harnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
      const nextWatchIsReopening =
        nextRuntimeState?.harnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
      const nextWatchReopenCompletedSeq =
        prevWatchWasReopening && !nextWatchIsReopening
          ? (prev.reopenCompletedSeq ?? 0) + 1
          : prev.reopenCompletedSeq;

      const incomingDaemonEpoch = (ev.daemonEpoch ?? '').trim();
      const patch: Partial<SessionViewState> = {
        session: syncedWatchSession,
        latestSeq: watchLatestSeq,
        activeTurnId: nextActiveTurnId,
        turnStatus: nextTurnStatus,
        ...(incomingDaemonEpoch ? { daemonEpoch: incomingDaemonEpoch } : {}),
        ...(nextWatchReopenCompletedSeq !== prev.reopenCompletedSeq
          ? { reopenCompletedSeq: nextWatchReopenCompletedSeq }
          : {}),
        ...(ev.deliveryQueue ? applyDeliveryQueue(prev, ev.deliveryQueue) : {}),
        capabilities: ev.harnessCapabilities ?? prev.capabilities,
        pendingApprovals: mergePendingApprovals(prev.pendingApprovals, incomingApprovals, prev),
        configOptions: nextConfigOptions,
        ...(ev.availableCommands && ev.availableCommands.length > 0
          ? { availableCommands: [...ev.availableCommands] }
          : {}),
        externalSubagents: nextExternalSubagents,
        ...(nextRuntimeState !== undefined ? { runtimeState: nextRuntimeState } : {}),
        ...(watchLatestContextWindow ? { contextWindow: watchLatestContextWindow } : {}),
        ...(nextPlans !== prev.plans ? { plans: nextPlans } : {}),
        ...(nextHasServerPlans !== prev.hasServerPlans
          ? { hasServerPlans: nextHasServerPlans }
          : {}),
        ...(nextWatchMainActivityMs !== prev.lastMainActivityUnixMs
          ? { lastMainActivityUnixMs: nextWatchMainActivityMs }
          : {}),
        ...(nextWatchDispatchedAsync !== prev.turnDispatchedAsyncWaiter
          ? { turnDispatchedAsyncWaiter: nextWatchDispatchedAsync }
          : {}),
      };
      const nextState: SessionViewState =
        settledCommittedTurns !== prev.committedTurns || nextActiveTurn !== prev.activeTurn
          ? withUpdatedActiveTurn(prev, settledCommittedTurns, nextActiveTurn, patch)
          : { ...prev, ...patch };
      return ev.sessionTasks && ev.sessionTasks.length > 0
        ? applySessionTasksToTimeline(nextState, ev.sessionTasks)
        : nextState;
    }

    case 'heartbeat':
    case 'streamGap':
      return { ...prev, latestSeq: nextLatestSeq };

    case 'controlChanged': {
      const ev = frame.controlChanged;
      if (!ev || !prev.session) return { ...prev, latestSeq: nextLatestSeq };
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        session: {
          ...prev.session,
          controlMode: ev.currentMode || prev.session.controlMode,
          controlUpdatedUnixMs: String(ts),
        },
      };
    }

    case 'userTurnCommitted': {
      const ev = frame.userTurnCommitted;
      if (!ev) return prev;
      const targetTurnId = frame.turnId || `turn-${seq}`;
      const attachments = toTimelineAttachments(ev.attachments);

      // 若此前因前端立即乐观发送渲染了本地临时占位轮（turnId 可能仍为 optimistic-turn-*，尚未拿到 ACK 的真实 turnId），
      // 优先按 clientCmdId / turnId / 临时占位原文原位升级并替换，绝不把临时乐观轮冻结进 committedTurns 造成双气泡！
      const existingOptimisticIdx = prev.activeTurn
        ? prev.activeTurn.items.findIndex(
            (item) =>
              item.kind === 'user' &&
              item.optimistic === true &&
              ((ev.clientCmdId && item.clientCmdId === ev.clientCmdId) ||
                item.turnId === targetTurnId ||
                (isOptimisticTurnId(prev.activeTurn?.turnId) &&
                  !ev.clientCmdId &&
                  item.text.trim() === ev.prompt.trim())),
          )
        : -1;

      const { committedTurns, activeTurn } =
        existingOptimisticIdx >= 0 && prev.activeTurn
          ? {
              committedTurns: prev.committedTurns,
              activeTurn: {
                ...prev.activeTurn,
                turnId: targetTurnId,
              },
            }
          : ensureActiveTurn(prev, targetTurnId, ts);

      const optimisticIdx =
        existingOptimisticIdx >= 0
          ? existingOptimisticIdx
          : activeTurn.items.findIndex(
              (item) =>
                item.kind === 'user' &&
                item.optimistic === true &&
                ((ev.clientCmdId && item.clientCmdId === ev.clientCmdId) ||
                  item.turnId === targetTurnId),
            );
      const existingOptimistic =
        optimisticIdx >= 0 ? activeTurn.items[optimisticIdx] : undefined;
      // 保留乐观占位上的 clientCmdId（即使旧版引擎或重放帧未回传 ev.clientCmdId），
      // 确保前端时间线块渲染 key 从乐观发送 → ACK 升级 → 服务端落盘全程恒定、零卸载重挂载与零二次动画。
      const resolvedClientCmdId =
        (ev.clientCmdId || '').trim() ||
        (existingOptimistic?.kind === 'user' ? (existingOptimistic.clientCmdId || '').trim() : '');
      const committedItem: MessageTimelineItem = {
        id: ev.messageId || `user-${seq}`,
        kind: 'user',
        turnId: targetTurnId,
        text: ev.prompt,
        clientId: ev.clientId,
        ...(resolvedClientCmdId ? { clientCmdId: resolvedClientCmdId } : {}),
        mentions: ev.mentions,
        ...(attachments.length > 0 ? { attachments } : {}),
        timestampUnixMs: ts,
      };
      const nextItems =
        optimisticIdx >= 0
          ? activeTurn.items.map((item, idx) => (idx === optimisticIdx ? committedItem : item))
          : [...activeTurn.items, committedItem];
      const nextActive: TimelineTurn = {
        ...activeTurn,
        requestedModel: readRequestedModel(ev) ?? activeTurn.requestedModel,
        status: 'running',
        items: nextItems,
      };
      // 新用户回合一旦落盘即形成全新时间线分支，立即作废此前挂起的 Redo 状态（BUG 0124）并同步清除旧决策等待态。
      const nextSession = prev.session
        ? {
            ...prev.session,
            latestSeq: nextLatestSeq,
            activeTurnId: targetTurnId,
            turnStatus: 'TURN_STATUS_RUNNING' as const,
            redoCount: 0,
            waitingForDecision: false,
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
            updatedUnixMs: String(ts),
          }
        : prev.session;
      const nextRuntimeState = prev.runtimeState
        ? {
            ...prev.runtimeState,
            waitingForDecision: false,
            waitingDecisionTurnId: '',
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
            asyncWait: null,
          }
        : prev.runtimeState;
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
        ...commitDeliveries(prev, ev.sourceDeliveryIds),
        activeTurnId: targetTurnId,
        turnStatus: 'TURN_STATUS_RUNNING',
        ...(nextSession !== prev.session ? { session: nextSession } : {}),
        ...(nextRuntimeState !== prev.runtimeState ? { runtimeState: nextRuntimeState } : {}),
        lastError: null,
        lastErrorReason: null,
        lastErrorMetadata: null,
        lastErrorSource: null,
        lastErrorTurnId: null,
      });
    }

    case 'steerCommitted': {
      const ev = frame.steerCommitted;
      // 仅当服务端已确认落库并下发稳定 messageId 时才在时间线中渲染小轮插入消息；
      // 旧引擎无 messageId 的纯命令回执继续保持 no-op，兼容 BUG 0075 约定。
      const messageId = (ev?.messageId || '').trim();
      if (!ev || !messageId) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      const targetTurnId = frame.turnId || prev.activeTurnId || `turn-${seq}`;
      const attachments = toTimelineAttachments(ev.attachments);
      const committedUserItem: TimelineItem = {
        id: messageId,
        kind: 'user',
        turnId: targetTurnId,
        text: ev.text,
        clientId: ev.clientId,
        ...(ev.clientCmdId ? { clientCmdId: ev.clientCmdId } : {}),
        mentions: ev.mentions,
        ...(attachments.length > 0 ? { attachments } : {}),
        timestampUnixMs: ts,
      };
      const nextSession = prev.session
        ? {
            ...prev.session,
            latestSeq: nextLatestSeq,
            updatedUnixMs: String(ts),
          }
        : prev.session;

      // Q-08 / Q-10：当 WAITING_ASYNC 下 0ms 乐观发送由 Tier 2 原生 Steer 承接时，
      // 旧轮被临时冻结在 committedTurns 中且 prev.activeTurn 仅持有对应 clientCmdId 的本地乐观气泡。
      // 收到指向旧轮的 steerCommitted 时，无痕把旧轮恢复为 activeTurn 并把该乐观气泡原位升级，零闪跳零重复！
      if (
        ev.clientCmdId &&
        prev.activeTurn &&
        prev.activeTurn.turnId !== targetTurnId &&
        prev.activeTurn.items.some(
          (item) =>
            item.kind === 'user' &&
            item.optimistic === true &&
            item.clientCmdId === ev.clientCmdId,
        )
      ) {
        const frozenIdx = prev.committedTurns.findIndex((turn) => turn.turnId === targetTurnId);
        if (frozenIdx >= 0) {
          const targetTurn = prev.committedTurns[frozenIdx]!;
          const remainingCommitted = prev.committedTurns.filter((_, idx) => idx !== frozenIdx);
          const { optimisticallyFrozenFromWaitingAsync: _clearedFlag, ...restTurn } = targetTurn;
          const alreadyInTarget = targetTurn.items.some(
            (item) =>
              item.kind === 'user' &&
              (item.id === messageId ||
                item.id === `${messageId}-text-0` ||
                item.id === `${messageId}-attachment-0`),
          );
          const restoredActive: TimelineTurn = {
            ...restTurn,
            status: 'running',
            items: alreadyInTarget ? targetTurn.items : [...targetTurn.items, committedUserItem],
          };
          const mergedSession = nextSession
            ? {
                ...nextSession,
                activeTurnId: targetTurnId,
                turnStatus: 'TURN_STATUS_RUNNING' as const,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
              }
            : nextSession;
          const mergedRuntimeState = prev.runtimeState
            ? {
                ...prev.runtimeState,
                activeTurnId: targetTurnId,
                turnStatus: 'TURN_STATUS_RUNNING' as const,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
                asyncWait: null,
              }
            : prev.runtimeState;
          return withUpdatedActiveTurn(prev, remainingCommitted, restoredActive, {
            latestSeq: nextLatestSeq,
            activeTurnId: targetTurnId,
            turnStatus: 'TURN_STATUS_RUNNING',
            ...(mergedSession !== prev.session ? { session: mergedSession } : {}),
            ...(mergedRuntimeState !== prev.runtimeState
              ? { runtimeState: mergedRuntimeState }
              : {}),
            ...commitDeliveries(prev, [ev.clientCmdId]),
          });
        }
      }

      const { committedTurns, activeTurn } = ensureActiveTurn(prev, targetTurnId, ts);
      const alreadyPresent = activeTurn.items.some(
        (item) =>
          item.kind === 'user' &&
          (item.id === messageId ||
            item.id === `${messageId}-text-0` ||
            item.id === `${messageId}-attachment-0`),
      );
      if (alreadyPresent) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      const optimisticIdx = ev.clientCmdId
        ? activeTurn.items.findIndex(
            (item) =>
              item.kind === 'user' &&
              item.optimistic === true &&
              item.clientCmdId === ev.clientCmdId,
          )
        : -1;
      const nextItems =
        optimisticIdx >= 0
          ? activeTurn.items.map((item, idx) => (idx === optimisticIdx ? committedUserItem : item))
          : [...activeTurn.items, committedUserItem];
      const nextActive: TimelineTurn = {
        ...activeTurn,
        items: nextItems,
      };
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
        ...(nextSession !== prev.session ? { session: nextSession } : {}),
        ...(ev.clientCmdId ? commitDeliveries(prev, [ev.clientCmdId]) : {}),
      });
    }

    case 'followUpCommitted':
      // 旧引擎在实际投递前也会广播命令回执。不能据此创建用户消息或开启回合。
      // 等待区只消费 queueUpdated，正文由 userTurnCommitted / 持久化用户消息接管。
      return { ...prev, latestSeq: nextLatestSeq };

    case 'turnAborted': {
      const ev = frame.turnAborted;
      if (!ev) return prev;
      // Q-07：若当前已切入不同 turnId 的活跃新轮（含本地乐观轮或 ACK 已升级的真实新轮），
      // 迟到的旧轮 turnAborted 只原位修补 committedTurns 中对应的旧轮，绝不误杀新轮。
      if (
        prev.activeTurn &&
        frame.turnId &&
        frame.turnId !== prev.activeTurn.turnId &&
        prev.committedTurns.some((turn) => turn.turnId === frame.turnId)
      ) {
        const updatedCommitted = prev.committedTurns.map((turn) => {
          if (turn.turnId !== frame.turnId) return turn;
          const { optimisticallyFrozenFromWaitingAsync: _clearedFlag, ...restTurn } = turn;
          return {
            ...restTurn,
            status: 'aborted' as const,
            settledUnixMs: turn.settledUnixMs ?? ts,
            items: [
              ...settleRunningItemsForTerminalTurn(turn.items, 'aborted'),
              {
                id: `aborted-${seq}`,
                kind: 'system' as const,
                turnId: turn.turnId,
                text: ev.reason
                  ? tChat('errors.turnInterruptedWithReason', { reason: ev.reason })
                  : tChat('errors.turnInterrupted'),
                noticeCode: 'turn_aborted',
                ...(ev.reason ? { noticeParams: { reason: ev.reason } } : {}),
                clientId: ev.clientId,
                timestampUnixMs: ts,
              },
            ],
          };
        });
        return withUpdatedActiveTurn(prev, updatedCommitted, prev.activeTurn, {
          latestSeq: nextLatestSeq,
        });
      }
      const clearedSession = prev.session
        ? {
            ...prev.session,
            activeTurnId: '',
            turnStatus: 'TURN_STATUS_ABORTED' as const,
            waitingForDecision: false,
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE' as const,
          }
        : prev.session;
      const clearedRuntimeState = prev.runtimeState
        ? {
            ...prev.runtimeState,
            turnStatus: 'TURN_STATUS_ABORTED' as const,
            waitingForDecision: false,
            waitingDecisionTurnId: '',
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE' as const,
            asyncWait: null,
          }
        : prev.runtimeState;
      // 空闲态且无 turnId 的孤立 turnAborted：仅推进序号与收敛状态，绝不伪造或污染既有独立回合（BUG 0182）。
      if (!turnId && !prev.activeTurn) {
        return {
          ...prev,
          latestSeq: nextLatestSeq,
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_ABORTED',
          ...(clearedSession !== prev.session ? { session: clearedSession } : {}),
          ...(clearedRuntimeState !== prev.runtimeState
            ? { runtimeState: clearedRuntimeState }
            : {}),
        };
      }
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const settledItems = settleRunningItemsForTerminalTurn(activeTurn.items, 'aborted');
      const abortedTurn: TimelineTurn = {
        ...activeTurn,
        status: 'aborted',
        settledUnixMs: ts,
        items: [
          ...settledItems,
          {
            id: `aborted-${seq}`,
            kind: 'system',
            turnId: activeTurn.turnId,
            text: ev.reason
              ? tChat('errors.turnInterruptedWithReason', { reason: ev.reason })
              : tChat('errors.turnInterrupted'),
            noticeCode: 'turn_aborted',
            ...(ev.reason ? { noticeParams: { reason: ev.reason } } : {}),
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, [...committedTurns, abortedTurn], null, {
        latestSeq: nextLatestSeq,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_ABORTED',
        ...(clearedSession !== prev.session ? { session: clearedSession } : {}),
        ...(clearedRuntimeState !== prev.runtimeState
          ? { runtimeState: clearedRuntimeState }
          : {}),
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

    case 'nativeToolUpdated':
      return applyNativeToolUpdated(prev, frame, nextLatestSeq, ts, turnId);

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
      const toolName = ev.toolName?.trim() || pending?.toolName?.trim() || '';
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
        ...(toolName ? { toolName } : {}),
        decision: ev.decision,
        resolvedByClientId: ev.resolvedByClientId,
        reason: ev.reason,
        timestampUnixMs: ts,
      };
      const extra = { latestSeq: nextLatestSeq, pendingApprovals: remaining };
      if (historical) {
        const mergedItems = mergeAllowedApprovalIntoTurnItems(historical.items, banner);
        const turns = prev.committedTurns.map((turn) =>
          turn === historical
            ? { ...turn, items: mergedItems ?? [...turn.items, banner] }
            : turn,
        );
        return withUpdatedActiveTurn(prev, turns, prev.activeTurn, extra);
      }
      if (!prev.activeTurn && (!targetTurnId || prev.turnStatus !== 'TURN_STATUS_RUNNING')) {
        const auditTurnId = targetTurnId || `approval-turn-${ev.approvalId}-${seq}`;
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
      const mergedActive = mergeAllowedApprovalIntoTurnItems(activeTurn.items, banner);
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        {
          ...activeTurn,
          items: mergedActive ?? [...activeTurn.items, { ...banner, turnId: activeTurn.turnId }],
        },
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
      const settledErrorReason = ev.errorReason?.trim() || undefined;
      const settledErrorMetadata =
        ev.errorMetadata && Object.keys(ev.errorMetadata).length > 0
          ? { ...ev.errorMetadata }
          : undefined;
      // Q-07 / Q-09：只要当前存在活跃新轮（无论仍是 optimistic-turn-* 还是已被 RPC ACK 升级为真实 turn-2）
      // 且收到的 turnSettled 明确指向 committedTurns 中不同 turnId 的历史旧轮（乱序迟到帧），
      // 仅原位修补该旧轮并清除其临时冻结标记，绝不误把当前新活跃轮提前终结。
      if (
        prev.activeTurn &&
        frame.turnId &&
        frame.turnId !== prev.activeTurn.turnId &&
        prev.committedTurns.some((turn) => turn.turnId === frame.turnId)
      ) {
        const mappedHistoricalStatus = mapProtoTurnStatus(ev.status);
        const failureMessage =
          mappedHistoricalStatus === 'failed' && ev.errorMessage?.trim()
            ? ev.errorMessage.trim()
            : undefined;
        const updatedCommitted = prev.committedTurns.map((turn) => {
          if (turn.turnId !== frame.turnId) return turn;
          const { optimisticallyFrozenFromWaitingAsync: _clearedFlag, ...restTurn } = turn;
          return {
            ...restTurn,
            status: mappedHistoricalStatus,
            items: settleRunningItemsForTerminalTurn(
              turn.items,
              mappedHistoricalStatus === 'aborted' || mappedHistoricalStatus === 'failed'
                ? mappedHistoricalStatus
                : 'completed',
            ),
            settledUnixMs: turn.settledUnixMs ?? ts,
            ...(failureMessage ? { errorMessage: failureMessage } : {}),
            ...(mappedHistoricalStatus === 'failed' && settledErrorReason
              ? { errorReason: settledErrorReason }
              : {}),
            ...(mappedHistoricalStatus === 'failed' && settledErrorMetadata
              ? { errorMetadata: settledErrorMetadata }
              : {}),
          };
        });
        return withUpdatedActiveTurn(prev, updatedCommitted, prev.activeTurn, {
          latestSeq: nextLatestSeq,
          session: prev.session ? { ...prev.session, undoCount: ev.undoCount } : null,
        });
      }
      // 任何已完成结算的新回合必然位于当前新分支终态，绝不可能同时挂着旧分支未作废的 redoCount（BUG 0134）。
      const shouldClearRedo = Boolean(prev.activeTurn || prev.activeTurnId || frame.turnId);
      const hasSurvivingCrossTurnSubagent =
        ev.status === 'TURN_STATUS_COMPLETED' &&
        prev.externalSubagents.some((sub) => {
          const st = (sub.state || '').trim().toLowerCase();
          if (st !== 'running' && st !== 'requires_action') return false;
          const id = (sub.subagentId || '').trim();
          return (
            id.startsWith('claude-task:') ||
            id.startsWith('codex-thread:') ||
            id.startsWith('codex-collab:') ||
            (sub.recognitionTier || '').trim().toLowerCase() === 'acp_native'
          );
        });
      const settledFgPhase =
        prev.runtimeState?.waitingForDecision || prev.session?.waitingForDecision
          ? ('SESSION_FOREGROUND_PHASE_WAITING_DECISION' as const)
          : hasSurvivingCrossTurnSubagent
            ? ('SESSION_FOREGROUND_PHASE_WAITING_ASYNC' as const)
            : ('SESSION_FOREGROUND_PHASE_IDLE' as const);
      const nextSession = prev.session
        ? {
            ...prev.session,
            turnStatus: ev.status,
            undoCount: ev.undoCount,
            activeTurnId: '',
            foregroundPhase: settledFgPhase,
            ...(shouldClearRedo ? { redoCount: 0 } : {}),
          }
        : null;
      const nextRuntimeState = prev.runtimeState
        ? {
            ...prev.runtimeState,
            turnStatus: ev.status,
            foregroundPhase: settledFgPhase,
            asyncWait: hasSurvivingCrossTurnSubagent ? prev.runtimeState.asyncWait : null,
          }
        : prev.runtimeState;

      let committedTurns = prev.committedTurns;
      const mappedStatus = mapProtoTurnStatus(ev.status);
      const failureMessage =
        mappedStatus === 'failed' && ev.errorMessage?.trim() ? ev.errorMessage.trim() : undefined;
      let settledTurnId = frame.turnId || prev.activeTurn?.turnId || '';
      if (prev.activeTurn) {
        settledTurnId = prev.activeTurn.turnId || settledTurnId;
        const terminalStatus =
          mappedStatus === 'aborted' || mappedStatus === 'failed' ? mappedStatus : 'completed';
        const settledTurn: TimelineTurn = {
          ...prev.activeTurn,
          status: mappedStatus,
          items: settleRunningItemsForTerminalTurn(prev.activeTurn.items, terminalStatus),
          settledUnixMs: ts,
          ...(failureMessage ? { errorMessage: failureMessage } : {}),
          ...(mappedStatus === 'failed' && settledErrorReason
            ? { errorReason: settledErrorReason }
            : {}),
          ...(mappedStatus === 'failed' && settledErrorMetadata
            ? { errorMetadata: settledErrorMetadata }
            : {}),
        };
        committedTurns = [...prev.committedTurns, settledTurn];
      } else if (
        frame.turnId &&
        (mappedStatus === 'failed' || mappedStatus === 'aborted') &&
        committedTurns.length > 0
      ) {
        let matchIdx = -1;
        for (let i = committedTurns.length - 1; i >= 0; i -= 1) {
          if (committedTurns[i]?.turnId === frame.turnId) {
            matchIdx = i;
            break;
          }
        }
        if (matchIdx >= 0) {
          const target = committedTurns[matchIdx]!;
          settledTurnId = target.turnId || settledTurnId;
          committedTurns = committedTurns.map((turn, idx) =>
            idx === matchIdx
              ? {
                  ...target,
                  status: mappedStatus,
                  items: settleRunningItemsForTerminalTurn(target.items, mappedStatus),
                  settledUnixMs: target.settledUnixMs ?? ts,
                  ...(failureMessage ? { errorMessage: failureMessage } : {}),
                  ...(mappedStatus === 'failed' && settledErrorReason
                    ? { errorReason: settledErrorReason }
                    : {}),
                  ...(mappedStatus === 'failed' && settledErrorMetadata
                    ? { errorMetadata: settledErrorMetadata }
                    : {}),
                }
              : turn,
          );
        }
      }

      const settledTurnUsage = buildUsage(ev.turnUsage);
      const settledContextWindow = buildContextWindow(ev.contextWindow);
      const hasLastError = Boolean(ev.errorMessage || settledErrorReason);
      return withUpdatedActiveTurn(prev, committedTurns, null, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        ...(nextRuntimeState !== prev.runtimeState ? { runtimeState: nextRuntimeState } : {}),
        activeTurnId: '',
        turnStatus: ev.status,
        lastError: ev.errorMessage || (settledErrorReason ? settledErrorReason : null),
        lastErrorReason: hasLastError ? (settledErrorReason ?? null) : null,
        lastErrorMetadata: hasLastError ? (settledErrorMetadata ?? null) : null,
        lastErrorSource: hasLastError ? 'turn_settled' : null,
        lastErrorTurnId: hasLastError ? (settledTurnId || null) : null,
        sessionUsage: prev.sessionUsage ?? settledTurnUsage,
        latestTurnUsage: settledTurnUsage ?? prev.latestTurnUsage,
        contextWindow: settledContextWindow ?? prev.contextWindow,
      });
    }

    case 'slashCommandOutput': {
      const ev = frame.slashCommandOutput;
      if (!ev) return prev;
      const normalizedCmd = (ev.command || '').trim().replace(/^\/+/, '').toLowerCase();
      const isCompactSucceeded = !ev.isError && normalizedCmd === 'compact';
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
      const buildSlashItem = (resolvedTurnId: string): MessageTimelineItem => ({
        id: `slash-${seq}`,
        kind: 'slash',
        turnId: resolvedTurnId,
        command: ev.command,
        text: ev.output,
        isError: ev.isError,
        timestampUnixMs: ts,
      });

      // 1. 活跃回合运行中且归属匹配：挂载至当前 activeTurn，不改变其运行态。
      if (nextBase.activeTurn && (!turnId || nextBase.activeTurn.turnId === turnId)) {
        const item = buildSlashItem(nextBase.activeTurn.turnId);
        return withUpdatedActiveTurn(
          nextBase,
          nextBase.committedTurns,
          { ...nextBase.activeTurn, items: [...nextBase.activeTurn.items, item] },
          { latestSeq: nextLatestSeq },
        );
      }

      // 2. 空闲态（无 turnId 且无 activeTurn）：严禁调用 ensureActiveTurn 伪造 status: 'running' 活跃回合（BUG 0182），
      //    直接作为独立已终结条目落入 committedTurns 并保持 activeTurn === null。
      if (!turnId && !nextBase.activeTurn) {
        const settledTurnId = `slash-turn-${seq}`;
        const settledTurn: TimelineTurn = {
          turnId: settledTurnId,
          status: ev.isError ? 'failed' : 'completed',
          items: [buildSlashItem(settledTurnId)],
          startedUnixMs: ts,
          settledUnixMs: ts,
        };
        return withUpdatedActiveTurn(
          nextBase,
          [...nextBase.committedTurns, settledTurn],
          null,
          { latestSeq: nextLatestSeq },
        );
      }

      // 3. 命中已提交的历史回合：直接原地追加到该历史回合，绝不重新拉起运行态。
      if (turnId && nextBase.committedTurns.some((t) => t.turnId === turnId)) {
        const item = buildSlashItem(turnId);
        const nextCommitted = nextBase.committedTurns.map((t) =>
          t.turnId === turnId ? { ...t, items: [...t.items, item] } : t,
        );
        return withUpdatedActiveTurn(nextBase, nextCommitted, nextBase.activeTurn, {
          latestSeq: nextLatestSeq,
        });
      }

      // 4. 空闲态收到指向窗口外历史回合的斜杠输出：直接作为已终结回合归入 committedTurns，绝不凭空拉起 running 态。
      if (!nextBase.activeTurn && nextBase.turnStatus !== 'TURN_STATUS_RUNNING') {
        const settledTurnId = turnId || `slash-turn-${seq}`;
        const settledTurn: TimelineTurn = {
          turnId: settledTurnId,
          status: ev.isError ? 'failed' : 'completed',
          items: [buildSlashItem(settledTurnId)],
          startedUnixMs: ts,
          settledUnixMs: ts,
        };
        return withUpdatedActiveTurn(
          nextBase,
          [...nextBase.committedTurns, settledTurn],
          null,
          { latestSeq: nextLatestSeq },
        );
      }

      return appendActiveTurnItem(nextBase, turnId, ts, nextLatestSeq, buildSlashItem);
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

      const noticeParams =
        ev.params && Object.keys(ev.params).length > 0 ? { ...ev.params } : undefined;
      const noticeLevel = ev.level || 'info';
      const noticeItem: MessageTimelineItem = {
        id: `notice-${seq}`,
        kind: 'system',
        turnId: turnId || baseState.activeTurn?.turnId || `notice-turn-${seq}`,
        text: `[${noticeLevel}] ${ev.message}`,
        isError: ev.level === 'error',
        ...(code ? { noticeCode: code } : {}),
        noticeLevel,
        ...(noticeParams ? { noticeParams } : {}),
        ...(ev.message ? { noticeFallbackMessage: ev.message } : {}),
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

      // 空闲态收到窗口外历史回合的系统通知（如早于 20 条消息窗口的压缩/子会话通知）：
      // 作为独立已终结条目归入 committedTurns，绝不调用 ensureActiveTurn 伪造 status: 'running' 活跃回合。
      if (!baseState.activeTurn && baseState.turnStatus !== 'TURN_STATUS_RUNNING') {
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

    case 'availableCommandsUpdated': {
      const ev = frame.availableCommandsUpdated;
      if (!ev) return { ...prev, latestSeq: nextLatestSeq };
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        availableCommands: [...(ev.commands ?? [])],
      };
    }

    case 'queueUpdated': {
      const ev = frame.queueUpdated;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        ...applyDeliveryQueue(prev, ev),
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
      const waitingTurnWasRolledBack =
        !isFilesOnly &&
        Boolean(prev.runtimeState?.waitingDecisionTurnId) &&
        removedIds.has(prev.runtimeState!.waitingDecisionTurnId);
      const nextRuntimeState =
        waitingTurnWasRolledBack && prev.runtimeState
          ? {
              ...prev.runtimeState,
              waitingForDecision: false,
              waitingDecisionTurnId: '',
            }
          : prev.runtimeState;
      const nextSession = prev.session
        ? {
            ...prev.session,
            latestSeq: nextLatestSeq,
            undoCount: ev?.undoCount ?? prev.session.undoCount,
            redoCount: ev?.redoCount ?? prev.session.redoCount,
            ...(waitingTurnWasRolledBack ? { waitingForDecision: false } : {}),
          }
        : null;
      return withUpdatedActiveTurn(prev, nextCommitted, nextActive, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        ...(!isFilesOnly && removedIds.size > 0 ? { latestTurnUsage: null } : {}),
        ...(nextRuntimeState !== prev.runtimeState ? { runtimeState: nextRuntimeState } : {}),
        lastError: null,
        lastErrorReason: null,
        lastErrorMetadata: null,
        lastErrorSource: null,
        lastErrorTurnId: null,
      });
    }

    case 'sessionRedone': {
      const ev = frame.sessionRedone;
      const restoredMsgs = ev?.restoredMessages ?? [];
      const restoredTurns = storedMessagesToTurns(restoredMsgs, prev.currentRepoContext).turns;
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
        lastErrorReason: null,
        lastErrorMetadata: null,
        lastErrorSource: null,
        lastErrorTurnId: null,
      });
    }

    case 'compactionUpdated': {
      const ev = frame.compactionUpdated;
      if (!ev) return { ...prev, latestSeq: nextLatestSeq };
      const status = (ev.status || '').trim().toLowerCase();
      if (status === 'completed' || status === 'done') {
        return {
          ...prev,
          latestSeq: nextLatestSeq,
          contextWindow: prev.contextWindow?.compacted
            ? prev.contextWindow
            : {
                usedTokens: 0,
                maxTokens: prev.contextWindow?.maxTokens ?? 0,
                inputTokens: 0,
                outputTokens: 0,
                thoughtTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                compacted: true,
              },
        };
      }
      if (status === 'failed' || status === 'error') {
        const errorReason = ev.errorReason?.trim() || undefined;
        const errorMetadata =
          ev.errorMetadata && Object.keys(ev.errorMetadata).length > 0
            ? { ...ev.errorMetadata }
            : undefined;
        const fallbackMsg = ev.errorMessage?.trim() || '';
        if (!errorReason && !fallbackMsg) {
          return { ...prev, latestSeq: nextLatestSeq };
        }
        const compactionNoticeItem: MessageTimelineItem = {
          id: `compaction-err-${seq}`,
          kind: 'system',
          turnId: turnId || prev.activeTurn?.turnId || `compaction-turn-${seq}`,
          text: `[error] ${fallbackMsg || errorReason || ''}`,
          isError: true,
          ...(errorReason ? { noticeCode: errorReason } : {}),
          noticeLevel: 'error',
          ...(errorMetadata ? { noticeParams: errorMetadata } : {}),
          ...(fallbackMsg ? { noticeFallbackMessage: fallbackMsg } : {}),
          timestampUnixMs: ts,
        };
        if (prev.activeTurn && (!turnId || prev.activeTurn.turnId === turnId)) {
          return withUpdatedActiveTurn(
            prev,
            prev.committedTurns,
            { ...prev.activeTurn, items: [...prev.activeTurn.items, compactionNoticeItem] },
            { latestSeq: nextLatestSeq },
          );
        }
        const settledTurn: TimelineTurn = {
          turnId: compactionNoticeItem.turnId,
          status: 'completed',
          items: [compactionNoticeItem],
          startedUnixMs: ts,
          settledUnixMs: ts,
        };
        return withUpdatedActiveTurn(
          prev,
          [...prev.committedTurns, settledTurn],
          prev.activeTurn,
          { latestSeq: nextLatestSeq },
        );
      }
      return { ...prev, latestSeq: nextLatestSeq };
    }

    case 'subagentUpdated':
      return applySubagentUpdated(prev, frame, nextLatestSeq, ts);

    case 'subagentMessage':
      return applySubagentMessage(prev, frame, nextLatestSeq, ts);

    case 'backgroundTaskUpdated':
      return applyBackgroundTaskUpdatedToTimeline(prev, frame.backgroundTaskUpdated, ts);

    case 'quickShellUpdated':
      return applyQuickShellUpdatedToTimeline(prev, frame.quickShellUpdated, nextLatestSeq, ts);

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
  // Q-08：若当前存在本地乐观发送新轮，且收到的流式增量属于因 WAITING_ASYNC 临时移入 committedTurns 的旧轮，
  // 直接在旧轮原位追加，绝不调用 ensureActiveTurn 把新乐观气泡错误冻结进 committedTurns 或复制旧轮。
  if (
    prev.activeTurn &&
    prev.activeTurn.items.some((item) => item.kind === 'user' && item.optimistic === true) &&
    turnId &&
    turnId !== prev.activeTurn.turnId
  ) {
    const frozenIdx = prev.committedTurns.findIndex(
      (turn) => turn.turnId === turnId && turn.optimisticallyFrozenFromWaitingAsync === true,
    );
    if (frozenIdx >= 0) {
      const targetTurn = prev.committedTurns[frozenIdx]!;
      const nextItems = [...targetTurn.items];
      const itemId = `${idPrefix}-${targetTurn.turnId}-${rawItemId}`;
      const last = nextItems[nextItems.length - 1];
      const inPlaceAppend = Boolean(
        last && last.kind === kind && (last.streamItemId ?? last.id) === itemId,
      );
      if (inPlaceAppend && last && last.kind === kind) {
        nextItems[nextItems.length - 1] = { ...last, text: last.text + delta };
      } else {
        const reused = nextItems.some((item) => item.id === itemId);
        nextItems.push({
          id: reused ? `${itemId}:${nextLatestSeq}` : itemId,
          ...(reused ? { streamItemId: itemId } : {}),
          kind,
          turnId: targetTurn.turnId,
          text: delta,
          timestampUnixMs: ts,
        });
      }
      const nextCommitted = prev.committedTurns.map((turn, idx) =>
        idx === frozenIdx ? { ...turn, items: nextItems } : turn,
      );
      return withUpdatedActiveTurn(prev, nextCommitted, prev.activeTurn, {
        latestSeq: nextLatestSeq,
      });
    }
  }

  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const itemId = `${idPrefix}-${activeTurn.turnId}-${rawItemId}`;
  const last = nextItems[nextItems.length - 1];
  const inPlaceAppend = Boolean(last && last.kind === kind && (last.streamItemId ?? last.id) === itemId);
  if (inPlaceAppend && last && last.kind === kind) {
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
    inPlaceAppend ? { preserveItems: true } : undefined,
  );
}

/**
 * 不可变归约 `quickShellUpdated` 实时状态更新帧（`design/0104`）。
 *
 * @remarks
 * 严格独立于 AI 对话活跃回合：仅在 `committedTurns` 中按 `taskId` / `messageId` 原位更新或追加，
 * 绝不触碰 `prev.activeTurn`、`prev.activeTurnId` 或 `prev.turnStatus`（即使 AI 回合正在进行中也保持引用隔离）。
 */
function applyQuickShellUpdatedToTimeline(
  prev: SessionViewState,
  ev: QuickShellUpdatedEvent__Output | null | undefined,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  if (!ev?.block) {
    return nextLatestSeq === prev.latestSeq ? prev : { ...prev, latestSeq: nextLatestSeq };
  }
  const block = normalizeQuickShellContentBlock(ev.block);
  const taskId = block.taskId.trim();
  const messageId = (ev.messageId ?? '').trim();
  if (!taskId && !messageId) {
    return nextLatestSeq === prev.latestSeq ? prev : { ...prev, latestSeq: nextLatestSeq };
  }
  const resolvedTs = ts;

  const matchesItem = (item: TimelineItem): item is QuickShellTimelineItem =>
    item.kind === 'quick_shell' &&
    ((Boolean(taskId) && item.block.taskId === taskId) ||
      (Boolean(messageId) && item.messageId === messageId));

  // 1. 优先在 committedTurns 中按 taskId / messageId 原位替换，严格不触碰 prev.activeTurn 与 turnStatus。
  for (let tIdx = 0; tIdx < prev.committedTurns.length; tIdx += 1) {
    const turn = prev.committedTurns[tIdx]!;
    const itemIdx = turn.items.findIndex(matchesItem);
    if (itemIdx >= 0) {
      const existing = turn.items[itemIdx] as QuickShellTimelineItem;
      const updatedItem: QuickShellTimelineItem = {
        ...existing,
        messageId: messageId || existing.messageId,
        block,
      };
      const nextItems = turn.items.slice();
      nextItems[itemIdx] = updatedItem;
      const nextTurns = prev.committedTurns.slice();
      nextTurns[tIdx] = {
        ...turn,
        items: nextItems,
      };
      return withUpdatedActiveTurn(prev, nextTurns, prev.activeTurn, {
        latestSeq: nextLatestSeq,
      });
    }
  }

  // 2. 尚未出现过该快捷终端条目：作为独立已提交回合追加到 committedTurns，绝不新建或修改 activeTurn。
  const qsTurnId = block.continuationTurnId.trim() || `qs-turn-${taskId || messageId}`;
  const newItem: QuickShellTimelineItem = {
    id: messageId ? `qs-${messageId}` : `qs-${taskId}`,
    kind: 'quick_shell',
    turnId: qsTurnId,
    messageId,
    block,
    timestampUnixMs: resolvedTs,
  };
  const newTurn: TimelineTurn = {
    turnId: qsTurnId,
    status: 'completed',
    items: [newItem],
    startedUnixMs: resolvedTs,
    settledUnixMs: resolvedTs,
  };
  return withUpdatedActiveTurn(prev, [...prev.committedTurns, newTurn], prev.activeTurn, {
    latestSeq: nextLatestSeq,
  });
}
