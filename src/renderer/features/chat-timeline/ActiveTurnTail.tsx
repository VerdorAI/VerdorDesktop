/**
 * `[Renderer]` 活跃轮次高频流式尾部容器组件模块（对应 `design/0052`、`design/0081`、`design/0094` 与 `incidents/0015`）。
 *
 * @remarks
 * 独占订阅高频流式活跃轮次与当前会话所属节点的实时保活态，确保外层历史时间轴零重渲染，
 * 并在节点进入 `reconnecting` / `disconnected` 异常态时高优先级透出连接告警。
 */

import * as React from 'react';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { useHasBlockingMagicSendGenie } from '@/components/ui/magic-send-genie';
import type { SemanticRailTone } from '@/components/ui/semantic-timeline-rail';
import {
  deriveLiveActivitySnapshot,
  formatCompactTurnTokens,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { isAskUserQuestionToolName } from '@/features/approval/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import {
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { LiveActivitySvg } from './LiveActivitySvg';
import { MessageTurn } from './MessageTurn';
import { useLiveTurnClock } from './useLiveTurnClock';
import { useSessionNodeLiveness } from './useSessionNodeLiveness';

// ==============================
// 导出属性契约与流式尾部订阅器
// ==============================

/**
 * {@link ActiveTurnTail} 组件的输入属性。
 */
export interface ActiveTurnTailProps {
  /** 会话级共享已动画步骤 ID 集合，确保新追加的流式活动步骤仅播放一次入场动效。 */
  animatedStepIds: Set<string>;
  /** 当流式输出、新轮次启动或用户新发言追加时触发的稳定回调，供外层滚动容器保持吸底；`force: true` 表示强制恢复吸底并置底。 */
  onTailUpdate?: (options?: { force?: boolean }) => void;
  /** 点击 Diff 计数时的自定义跳转回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击轮次检查点操作时的自定义回调。 */
  onOpenCheckpoints?: () => void;
  /** 上一已提交轮次末尾链内节点向下接力给当前活跃轮次首节点（如跨轮 `ask_reply`）的语义轨色。 */
  leadingChainTone?: SemanticRailTone | null;
  /** 上一已提交轮次末尾是否以 AI 结项正文收尾（为 `true` 时活跃轮首条 `ask_reply` 独立脱轨展示）。 */
  precededByAssistantProse?: boolean;
}

// ==============================
// 导出活跃轮次流式尾部容器
// ==============================

/**
 * `[Renderer]` 隔离高频流式增量订阅的活跃轮次尾部容器（`design/0052` ADR、`design/0081`、`design/0094`）。
 *
 * @remarks
 * - 独占订阅 `useSessionStore` 中的 `activeTurn`、`view.pendingApprovals`、`view.capabilities`、`view.latestTurnUsage`
 *   及本会话后台任务分桶，将高频流式更新物理隔离在尾部，保证历史已提交块与外层 `ChatTimeline` 保持 **0 次重渲染**（守住 `BUG 0100`）；
 * - 底部实时状态行保持轻量无圆框独立展示，**不与上方语义时间线竖线强行相连**，上方时间线在最后一个活动节点处干净收口；
 * - 全部阻塞式权限审批严格收口至输入舱顶沿 `DockedRim` 托盘，绝不在时间线内联插入审批按钮卡；
 * - 当主对话已收束并仅剩后台 SubAgent / 定时任务 / 异步命令运行时（`waiting_async` / `isBackgroundRunning`），
 *   主对话底部彻底静默不渲染多余的后台/子代理提示（统一由右侧实况看板提示），且自然结束流式态并允许直接乐观发送新消息。
 */
export const ActiveTurnTail = React.memo(function ActiveTurnTail({
  animatedStepIds,
  onTailUpdate,
  onOpenDiff,
  onOpenCheckpoints,
  leadingChainTone = null,
  precededByAssistantProse = false,
}: ActiveTurnTailProps) {
  const { locale } = useAppTranslation('chat');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const snapshotHydrationEpoch = useSessionStore((s) => s.snapshotHydrationEpoch);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const capabilities = useSessionStore((s) => s.view.capabilities);
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const lastMainActivityUnixMs = useSessionStore((s) => s.view.lastMainActivityUnixMs);
  const lastMainActivityKind = useSessionStore((s) => s.view.lastMainActivityKind);
  const turnDispatchedAsyncWaiter = useSessionStore((s) => s.view.turnDispatchedAsyncWaiter);
  const externalSubagents = useSessionStore((s) => s.view.externalSubagents);
  const latestTurnUsage = useSessionStore((s) => s.view.latestTurnUsage);
  const harnessState = useSessionStore((s) => s.view.runtimeState?.harnessState ?? null);
  const foregroundPhase = useSessionStore(
    (s) => s.view.runtimeState?.foregroundPhase ?? s.view.session?.foregroundPhase ?? null,
  );
  const asyncWait = useSessionStore((s) => s.view.runtimeState?.asyncWait ?? null);
  const workspaceTasks = useTerminalStore((s) => s.tasks);
  const sessionBucket = useTerminalStore((s) =>
    activeSessionId ? s.sessionTasksBySessionId[activeSessionId] : undefined,
  );

  const sessionBackgroundTasks = React.useMemo(() => {
    if (!activeSessionId) return [];
    return selectMergedTasksForContext(
      {
        tasks: workspaceTasks,
        sessionTasksBySessionId: sessionBucket ? { [activeSessionId]: sessionBucket } : {},
      },
      activeSessionId,
      null,
    ).filter((task) => task.scope === 'TASK_SCOPE_SESSION' && task.sessionId === activeSessionId);
  }, [activeSessionId, sessionBucket, workspaceTasks]);

  const blockedQuestionToolIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const approval of pendingApprovals) {
      if (approval.toolCallId) {
        ids.add(approval.toolCallId);
      }
      if (isAskUserQuestionToolName(approval.toolName)) {
        ids.add('__ask_question_pending__');
      }
    }
    return ids;
  }, [pendingApprovals]);

  const isRunning = activeTurn?.status === 'running';
  const isMagicSendAnimating = useHasBlockingMagicSendGenie(activeSessionId);
  const isAuthoritativeWaitingAsync =
    isRunning &&
    (foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      String(foregroundPhase ?? '') === '4');
  const {
    nodeConnectionStatus,
    nodeReconnecting,
    nodeReconnectAttempt,
    isNodeAlert,
  } = useSessionNodeLiveness(activeSessionId);
  const { nowMs } = useLiveTurnClock(
    isRunning && !isAuthoritativeWaitingAsync,
    lastFrameReceivedUnixMs,
    !isNodeAlert,
  );

  const liveSnapshot = React.useMemo(
    () =>
      deriveLiveActivitySnapshot({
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
        activeBackgroundTasks: sessionBackgroundTasks,
        nodeConnectionStatus,
        nodeReconnecting,
        nodeReconnectAttempt,
        nowMs,
      }),
    [
      activeTurn,
      asyncWait,
      externalSubagents,
      foregroundPhase,
      harnessState,
      lastFrameReceivedUnixMs,
      lastMainActivityKind,
      lastMainActivityUnixMs,
      latestTurnUsage,
      locale,
      nodeConnectionStatus,
      nodeReconnectAttempt,
      nodeReconnecting,
      nowMs,
      pendingApprovals,
      sessionBackgroundTasks,
      turnDispatchedAsyncWaiter,
    ],
  );

  // 节点保活异常态（reconnecting / disconnected）最高优先无条件放行展示，绝不被 isQuietAsyncBackground 或发送动画门控吞掉（design/0094）；
  // 新轮次发送时等待魔术发送（Genie）飞行播送完毕再浮现底部实时状态行，避免消息尚在飞行中途底栏提前抢跑；
  // 节点在线且主对话已收束、仅剩后台 SubAgent / 定时任务 / 异步命令时仍按原静默收口规则处理。
  const isNodeConnectionPhase =
    liveSnapshot.phase === 'reconnecting' || liveSnapshot.phase === 'disconnected';
  const isQuietAsyncBackground =
    !isNodeConnectionPhase &&
    Boolean(liveSnapshot.isWaitingAsync || liveSnapshot.isBackgroundRunning);

  // 基于权威 snapshotHydrationEpoch（与后台静默恢复）追踪所有源自快照或早已静态上屏的活跃轮次条目 ID：
  // 1) 冷加载切会话、热缓存命中后远端快照回填、断流重连 applySnapshotRefresh 均会推进 snapshotHydrationEpoch，
  //    彻底杜绝“首帧命中空热缓存提前锁死 captured=true 导致后续快照已有条目全量误播高斯模糊”的竞态；
  // 2) 当 isQuietAsyncBackground 由 true 恢复为 false 时，同样将已静态显示的条目纳入水合集，防整轮旧文字/旧步骤重播模糊；
  // 3) 切入后实时流式新到达的条目 ID 不在此集合中，仍完整保留实时因果入链与流式高斯模糊输出。
  const hydratedSnapshotRef = React.useRef<{
    sessionId: string | null;
    capturedInitial: boolean;
    lastCapturedEpoch: number;
    wasQuietAsync: boolean;
    ids: Set<string>;
  }>({
    sessionId: activeSessionId,
    capturedInitial: false,
    lastCapturedEpoch: -1,
    wasQuietAsync: false,
    ids: new Set(),
  });
  if (hydratedSnapshotRef.current.sessionId !== activeSessionId) {
    hydratedSnapshotRef.current = {
      sessionId: activeSessionId,
      capturedInitial: false,
      lastCapturedEpoch: -1,
      wasQuietAsync: isQuietAsyncBackground,
      ids: new Set(),
    };
  }
  const shouldCaptureHydratedSnapshot =
    !loadingSnapshot &&
    (!hydratedSnapshotRef.current.capturedInitial ||
      hydratedSnapshotRef.current.lastCapturedEpoch !== snapshotHydrationEpoch);
  const resumedFromQuietAsync =
    hydratedSnapshotRef.current.wasQuietAsync && !isQuietAsyncBackground;
  if (shouldCaptureHydratedSnapshot || resumedFromQuietAsync) {
    if (shouldCaptureHydratedSnapshot) {
      hydratedSnapshotRef.current.capturedInitial = true;
      hydratedSnapshotRef.current.lastCapturedEpoch = snapshotHydrationEpoch;
    }
    if (activeTurn && activeTurn.items.length > 0) {
      for (const item of activeTurn.items) {
        if (!item.id) continue;
        hydratedSnapshotRef.current.ids.add(item.id);
        if (item.kind === 'user' && item.clientCmdId?.trim()) {
          hydratedSnapshotRef.current.ids.add(`cmd:${item.clientCmdId.trim()}`);
        }
        if (item.kind === 'thinking' || item.kind === 'tool_call') {
          animatedStepIds.add(item.id);
        }
      }
    }
  }
  hydratedSnapshotRef.current.wasQuietAsync = isQuietAsyncBackground;
  const hydratedItemIds = hydratedSnapshotRef.current.ids;

  // 追踪最近一次观测到的活跃轮次稳定身份（乐观发送 → ACK 真实 turnId 升级沿用同一 clientCmdId，不重复触发强制置底）与轮次内用户消息数。
  const prevTurnIdentityRef = React.useRef<string | null>(null);
  const prevUserItemCountRef = React.useRef(0);
  const prevActiveTurnRef = React.useRef<typeof activeTurn>(null);
  const gatedTurnIdentityRef = React.useRef<string | null>(null);
  const prevShowLiveIndicatorRef = React.useRef(false);

  let currentUserItemCount = 0;
  let currentFirstUserCmdId = '';
  if (activeTurn) {
    for (const item of activeTurn.items) {
      if (item.kind === 'user') {
        currentUserItemCount += 1;
        if (!currentFirstUserCmdId && item.clientCmdId?.trim()) {
          currentFirstUserCmdId = item.clientCmdId.trim();
        }
      }
    }
  }
  const currentTurnIdentity = activeTurn
    ? currentFirstUserCmdId
      ? `cmd:${currentFirstUserCmdId}`
      : activeTurn.turnId
    : null;
  if (isMagicSendAnimating && currentTurnIdentity) {
    gatedTurnIdentityRef.current = currentTurnIdentity;
  }

  const showLiveIndicator = Boolean(
    activeTurn &&
      (isNodeConnectionPhase || (isRunning && !isQuietAsyncBackground && !isMagicSendAnimating)),
  );

  React.useEffect(() => {
    const prevActiveTurn = prevActiveTurnRef.current;
    const wasShowing = prevShowLiveIndicatorRef.current;
    prevActiveTurnRef.current = activeTurn;
    prevShowLiveIndicatorRef.current = showLiveIndicator;
    if (!activeTurn || !currentTurnIdentity) {
      prevTurnIdentityRef.current = null;
      prevUserItemCountRef.current = 0;
      return;
    }
    const isNewTurn = prevTurnIdentityRef.current !== currentTurnIdentity;
    const hasNewUserEntry = !isNewTurn && currentUserItemCount > prevUserItemCountRef.current;
    const turnChanged = prevActiveTurn !== activeTurn;
    const liveIndicatorRevealed = !wasShowing && showLiveIndicator;
    prevTurnIdentityRef.current = currentTurnIdentity;
    prevUserItemCountRef.current = currentUserItemCount;
    if (isNewTurn || hasNewUserEntry) {
      onTailUpdate?.({ force: true });
    } else if (turnChanged || liveIndicatorRevealed) {
      onTailUpdate?.(undefined);
    }
  }, [activeTurn, currentTurnIdentity, currentUserItemCount, onTailUpdate, showLiveIndicator]);

  if (!activeTurn) {
    return null;
  }

  const shouldAnimateLiveIndicatorReveal = Boolean(
    currentTurnIdentity && gatedTurnIdentityRef.current === currentTurnIdentity,
  );
  const tokenText =
    liveSnapshot.turnTotalTokens !== undefined
      ? formatCompactTurnTokens(liveSnapshot.turnTotalTokens)
      : undefined;

  return (
    <div data-slot="active-turn-tail" className="flex flex-col">
      <MessageTurn
        turn={activeTurn}
        isActiveTurn={!isQuietAsyncBackground}
        isLatestTurn
        isHydrated={false}
        hydratedItemIds={hydratedItemIds}
        hydratedSyncEpoch={snapshotHydrationEpoch}
        leadingChainTone={leadingChainTone}
        precededByAssistantProse={precededByAssistantProse}
        animatedStepIds={animatedStepIds}
        blockedQuestionToolIds={blockedQuestionToolIds}
        capabilities={capabilities}
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

      {showLiveIndicator ? (
        <div
          role="status"
          aria-live="polite"
          data-slot="active-turn-live-indicator"
          data-detached="true"
          data-phase={liveSnapshot.phase}
          className={cn('pt-2.5', shouldAnimateLiveIndicatorReveal && 'verdor-live-indicator-enter')}
        >
          <div className="inline-flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            <LiveActivitySvg phase={liveSnapshot.phase} size={15} />
            <BlurSwapText
              text={liveSnapshot.stageLabel}
              className="font-medium text-foreground/85"
            />
            <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
              ·
            </span>
            <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85">
              {formatElapsedClock(liveSnapshot.elapsedSec)}
            </span>
            {tokenText ? (
              <>
                <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
                  ·
                </span>
                <span
                  data-slot="active-turn-live-tokens"
                  className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85"
                >
                  {tokenText}
                </span>
              </>
            ) : null}
            {liveSnapshot.phase === 'reconnecting' ? (
              <span className="text-amber">{liveSnapshot.detail}</span>
            ) : liveSnapshot.phase === 'disconnected' || liveSnapshot.phase === 'stalled' ? (
              <span className="text-destructive">{liveSnapshot.detail}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});
