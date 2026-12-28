import * as React from 'react';
import { Bot, CircleStop, Clock, Terminal } from 'lucide-react';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import type { SemanticRailTone } from '@/components/ui/semantic-timeline-rail';
import {
  deriveLiveActivitySnapshot,
  formatCompactTurnTokens,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { isAskUserQuestionToolName } from '@/features/approval/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSessionStore } from '@/stores/session.store';
import {
  resolveTaskCapabilities,
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { LiveActivitySvg } from './LiveActivitySvg';
import { MessageTurn } from './MessageTurn';
import { useLiveTurnClock } from './useLiveTurnClock';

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
}

// ==============================
// 导出活跃轮次流式尾部容器
// ==============================

/**
 * `[Renderer]` 隔离高频流式增量订阅的活跃轮次尾部容器（`design/0052` ADR、`design/0081`）。
 *
 * @remarks
 * - 独占订阅 `useSessionStore` 中的 `activeTurn`、`view.pendingApprovals`、`view.capabilities`、`view.latestTurnUsage`
 *   及本会话后台任务分桶，将高频流式更新物理隔离在尾部，保证历史已提交块与外层 `ChatTimeline` 保持 **0 次重渲染**（守住 `BUG 0100`）；
 * - 底部实时状态行保持轻量无圆框独立展示，**不与上方语义时间线竖线强行相连**，上方时间线在最后一个活动节点处干净收口；
 * - 全部阻塞式权限审批严格收口至输入舱顶沿 `DockedRim` 托盘，绝不在时间线内联插入审批按钮卡；
 * - 当正文已输出且仅剩活跃后台命令时，诚实提示「后台运行中」并提供查看日志与不中断对话的协议原生直停入口。
 */
export const ActiveTurnTail = React.memo(function ActiveTurnTail({
  animatedStepIds,
  onTailUpdate,
  onOpenDiff,
  onOpenCheckpoints,
  leadingChainTone = null,
}: ActiveTurnTailProps) {
  const { t, locale } = useAppTranslation('chat');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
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
  const [stoppingTaskId, setStoppingTaskId] = React.useState<string | null>(null);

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
  const { nowMs } = useLiveTurnClock(isRunning, lastFrameReceivedUnixMs);

  // 切入一个正在运行中的会话时，将首帧快照中已存在的活跃轮次条目 ID 锁存为「已水合」并同步预填至 animatedStepIds，
  // 防止切会话入场时正文先出、前面工具/思考步骤却额外延迟 460ms 播因果动画或被预算 Hook 晚一帧拉黑；
  // 之后实时流式新到达的条目 ID 不在此集合中，仍完整保留原有因果入链与滑入动效。
  const hydratedSnapshotRef = React.useRef<{
    sessionId: string | null;
    captured: boolean;
    ids: Set<string>;
  }>({
    sessionId: activeSessionId,
    captured: false,
    ids: new Set(),
  });
  if (hydratedSnapshotRef.current.sessionId !== activeSessionId) {
    hydratedSnapshotRef.current = {
      sessionId: activeSessionId,
      captured: false,
      ids: new Set(),
    };
  }
  if (!loadingSnapshot && !hydratedSnapshotRef.current.captured) {
    hydratedSnapshotRef.current.captured = true;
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
  const hydratedItemIds = hydratedSnapshotRef.current.ids;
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
      nowMs,
      pendingApprovals,
      sessionBackgroundTasks,
      turnDispatchedAsyncWaiter,
    ],
  );

  React.useEffect(() => {
    if (!isRunning) {
      setStoppingTaskId(null);
    }
  }, [isRunning]);

  const primaryBgTask = liveSnapshot.activeBackgroundTasks?.[0] ?? null;
  const stoppableBgTask = React.useMemo(() => {
    const list = liveSnapshot.activeBackgroundTasks;
    if (!list || list.length === 0) return null;
    return list.find((task) => resolveTaskCapabilities(task).canStopDirectly) ?? null;
  }, [liveSnapshot.activeBackgroundTasks]);

  const handleViewBackgroundLog = React.useCallback(() => {
    if (!primaryBgTask) return;
    useTerminalStore.getState().setActiveTask(primaryBgTask.taskId);
    useUiStore.getState().openModuleInPane(0, 'terminal');
  }, [primaryBgTask]);

  const handleOpenWaitingTarget = React.useCallback(() => {
    const info = liveSnapshot.asyncWaitInfo;
    if (!info) return;
    if (info.primarySubagentId) {
      useSessionStore.getState().focusExternalSubagent(info.primarySubagentId);
      return;
    }
    if (info.primaryTaskId) {
      useTerminalStore.getState().setActiveTask(info.primaryTaskId);
      useUiStore.getState().openModuleInPane(0, 'terminal');
    }
  }, [liveSnapshot.asyncWaitInfo]);

  const handleStopBackgroundTask = React.useCallback(async () => {
    if (!stoppableBgTask || stoppingTaskId) return;
    setStoppingTaskId(stoppableBgTask.taskId);
    try {
      await useTerminalStore.getState().killTask(stoppableBgTask.taskId, false);
    } catch {
      // 交由后台状态与实时帧收敛
    } finally {
      setStoppingTaskId(null);
    }
  }, [stoppableBgTask, stoppingTaskId]);

  // 追踪最近一次观测到的活跃轮次稳定身份（乐观发送 → ACK 真实 turnId 升级沿用同一 clientCmdId，不重复触发强制置底）与轮次内用户消息数。
  const prevTurnIdentityRef = React.useRef<string | null>(null);
  const prevUserItemCountRef = React.useRef(0);

  React.useEffect(() => {
    if (!activeTurn) {
      prevTurnIdentityRef.current = null;
      prevUserItemCountRef.current = 0;
      return;
    }
    let userItemCount = 0;
    let firstUserCmdId = '';
    for (const item of activeTurn.items) {
      if (item.kind === 'user') {
        userItemCount += 1;
        if (!firstUserCmdId && item.clientCmdId?.trim()) {
          firstUserCmdId = item.clientCmdId.trim();
        }
      }
    }
    const turnIdentity = firstUserCmdId ? `cmd:${firstUserCmdId}` : activeTurn.turnId;
    const isNewTurn = prevTurnIdentityRef.current !== turnIdentity;
    const hasNewUserEntry = !isNewTurn && userItemCount > prevUserItemCountRef.current;
    prevTurnIdentityRef.current = turnIdentity;
    prevUserItemCountRef.current = userItemCount;
    onTailUpdate?.(isNewTurn || hasNewUserEntry ? { force: true } : undefined);
  }, [activeTurn, onTailUpdate]);

  if (!activeTurn) {
    return null;
  }

  const tokenText =
    liveSnapshot.turnTotalTokens !== undefined
      ? formatCompactTurnTokens(liveSnapshot.turnTotalTokens)
      : undefined;
  const primaryBgTitle =
    primaryBgTask?.title?.trim() || primaryBgTask?.command?.trim() || t('heartbeat.running');
  const stoppableBgTitle =
    stoppableBgTask?.title?.trim() || stoppableBgTask?.command?.trim() || t('heartbeat.running');

  return (
    <div data-slot="active-turn-tail" className="flex flex-col">
      <MessageTurn
        turn={activeTurn}
        isActiveTurn
        isLatestTurn
        isHydrated={false}
        hydratedItemIds={hydratedItemIds}
        leadingChainTone={leadingChainTone}
        animatedStepIds={animatedStepIds}
        blockedQuestionToolIds={blockedQuestionToolIds}
        capabilities={capabilities}
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

      {isRunning ? (
        <div
          role="status"
          aria-live="polite"
          data-slot="active-turn-live-indicator"
          data-detached="true"
          data-phase={liveSnapshot.phase}
          data-waiting-async={liveSnapshot.isWaitingAsync ? 'true' : undefined}
          data-background-running={liveSnapshot.isBackgroundRunning ? 'true' : undefined}
          className="pt-2.5"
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
            {liveSnapshot.isWaitingAsync ? (
              <>
                <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
                  ·
                </span>
                <span className="text-[12px] text-muted-foreground">{liveSnapshot.detail}</span>
                {liveSnapshot.asyncWaitInfo?.primarySubagentId ? (
                  <button
                    type="button"
                    onClick={handleOpenWaitingTarget}
                    aria-label={t('heartbeat.viewSubagentAria', {
                      title: liveSnapshot.asyncWaitInfo.primaryTitle || t('subagent.defaultRole'),
                    })}
                    data-slot="active-turn-view-subagent-btn"
                    className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <Bot className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('heartbeat.viewSubagent')}</span>
                  </button>
                ) : liveSnapshot.asyncWaitInfo?.primaryTaskId ? (
                  <button
                    type="button"
                    onClick={handleOpenWaitingTarget}
                    aria-label={t('heartbeat.viewScheduleAria', {
                      title:
                        liveSnapshot.asyncWaitInfo.primaryTitle ||
                        t('heartbeat.waitingScheduleFallbackTitle'),
                    })}
                    data-slot="active-turn-view-async-task-btn"
                    className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <Clock className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('heartbeat.viewAsyncTask')}</span>
                  </button>
                ) : null}
              </>
            ) : null}
            {liveSnapshot.isBackgroundRunning ? (
              <>
                <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
                  ·
                </span>
                <span className="text-[12px] text-muted-foreground">{liveSnapshot.detail}</span>
                {primaryBgTask ? (
                  <button
                    type="button"
                    onClick={handleViewBackgroundLog}
                    aria-label={t('heartbeat.viewBackgroundLogAria', { title: primaryBgTitle })}
                    data-slot="active-turn-view-bg-btn"
                    className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <Terminal className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('heartbeat.viewBackgroundLog')}</span>
                  </button>
                ) : null}
                {stoppableBgTask ? (
                  <button
                    type="button"
                    disabled={stoppingTaskId !== null}
                    onClick={() => void handleStopBackgroundTask()}
                    aria-label={t('heartbeat.stopBackgroundTaskAria', { title: stoppableBgTitle })}
                    data-slot="active-turn-stop-bg-btn"
                    className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-foreground tx-fast cursor-pointer hover:border-destructive/35 hover:text-destructive disabled:opacity-50"
                  >
                    <CircleStop className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('heartbeat.stopBackgroundTask')}</span>
                  </button>
                ) : null}
              </>
            ) : null}
            {liveSnapshot.phase === 'stalled' ? (
              <span className="text-destructive">{liveSnapshot.detail}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});
