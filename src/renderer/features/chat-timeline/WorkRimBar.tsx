/**
 * `[Renderer]` 风格 A「静谧裱框」输入舱顶沿实时工作脉搏条组件模块（对应 `design/0019`、`design/0081` 与 `design/0094`）。
 */

import * as React from 'react';
import { Square } from 'lucide-react';
import { DockedRim, DockedRimRow } from '@/components/ui/docked-rim';
import {
  deriveLiveActivitySnapshot,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSessionStore } from '@/stores/session.store';
import {
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { LiveActivitySvg } from './LiveActivitySvg';
import { useLiveTurnClock } from './useLiveTurnClock';
import { useSessionNodeLiveness } from './useSessionNodeLiveness';

// ==============================
// 导出静谧裱框输入舱顶沿脉搏条属性
// ==============================

/**
 * {@link WorkRimBar} 组件属性。
 */
export interface WorkRimBarProps {
  /** 附加到顶沿脉搏条容器的类名。 */
  readonly className?: string;
}

// ==============================
// 导出风格 A「静谧裱框」输入舱顶沿脉搏条
// ==============================

/**
 * `[Renderer]` 风格 A（静谧裱框）附着于输入卡片顶沿的轻盈实时工作脉搏条（`design/0019`、`design/0081`、`design/0094`）。
 *
 * @remarks
 * 独立订阅当前会话的 `activeTurn`、`pendingApprovals`、`lastFrameReceivedUnixMs` 与本会话后台任务分桶，
 * 并以 {@link useLiveTurnClock} 局部 1 秒驱动计时，空闲态自动收起为零高度，绝不触发历史回合重渲染。
 * 存在支持协议原生直停的活跃后台命令时，额外提供不中断对话的单独停止入口与查看日志入口。
 */
export const WorkRimBar: React.FC<WorkRimBarProps> = React.memo(function WorkRimBar({
  className,
}) {
  const { t, locale } = useAppTranslation('chat');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const lastMainActivityUnixMs = useSessionStore((s) => s.view.lastMainActivityUnixMs);
  const lastMainActivityKind = useSessionStore((s) => s.view.lastMainActivityKind);
  const turnDispatchedAsyncWaiter = useSessionStore((s) => s.view.turnDispatchedAsyncWaiter);
  const externalSubagents = useSessionStore((s) => s.view.externalSubagents);
  const foregroundPhase = useSessionStore(
    (s) => s.view.runtimeState?.foregroundPhase ?? s.view.session?.foregroundPhase ?? null,
  );
  const asyncWait = useSessionStore((s) => s.view.runtimeState?.asyncWait ?? null);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const workspaceTasks = useTerminalStore((s) => s.tasks);
  const sessionBucket = useTerminalStore((s) =>
    activeSessionId ? s.sessionTasksBySessionId[activeSessionId] : undefined,
  );
  const [aborting, setAborting] = React.useState(false);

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

  const isRunning = activeTurn?.status === 'running';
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
  // 待审批已由输入舱顶沿融合式 ApprovalDock(variant="rim") 接管，此处主动让位避免重复堆叠；
  // 权威 WAITING_ASYNC 态下主对话已收束，无需底部/顶沿脉搏提示（统一交由右侧看板展示）；
  // 但若所属节点保活进入 reconnecting / disconnected，必须无条件显式呈现连接态提醒（design/0094）。
  const hasPendingApproval = pendingApprovals.length > 0;
  const visible = isNodeAlert || (isRunning && !hasPendingApproval && !isAuthoritativeWaitingAsync);
  const { nowMs } = useLiveTurnClock(visible && isRunning, lastFrameReceivedUnixMs, !isNodeAlert);

  const snapshot = React.useMemo(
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
      lastFrameReceivedUnixMs,
      lastMainActivityKind,
      lastMainActivityUnixMs,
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

  React.useEffect(() => {
    if (!isRunning) {
      setAborting(false);
    }
  }, [isRunning]);

  const handleAbort = React.useCallback(async () => {
    if (!activeSessionId || aborting) return;
    setAborting(true);
    try {
      await sendCommand({
        sessionId: activeSessionId,
        interrupt: {
          ...(activeTurn?.turnId ? { turnId: activeTurn.turnId } : {}),
          reason: 'user_requested',
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (/\bTURN_CHANGED\b|interrupt target changed/i.test(msg)) {
        const refreshSession = useSessionStore.getState().selectSession;
        if (typeof refreshSession === 'function') {
          void Promise.resolve(refreshSession(activeSessionId)).catch(() => {});
        }
      }
    } finally {
      setAborting(false);
    }
  }, [aborting, activeSessionId, activeTurn?.turnId, sendCommand]);

  const isNodeConnectionPhase =
    snapshot.phase === 'reconnecting' || snapshot.phase === 'disconnected';
  if (
    !visible ||
    (!isNodeConnectionPhase &&
      (snapshot.phase === 'approval' || snapshot.isWaitingAsync || snapshot.isBackgroundRunning))
  ) {
    return null;
  }

  return (
    <DockedRim
      role="status"
      aria-live="polite"
      data-slot="work-rim-bar"
      data-phase={snapshot.phase}
      tone={
        snapshot.phase === 'reconnecting'
          ? 'amber'
          : snapshot.phase === 'disconnected' || snapshot.phase === 'stalled'
            ? 'destructive'
            : 'default'
      }
      className={className}
    >
      <DockedRimRow>
        <div className="flex min-w-0 items-center gap-2">
          <LiveActivitySvg phase={snapshot.phase} size={15} />
          <span className="shrink-0 font-medium">{snapshot.stageLabel}</span>
          <span className="text-muted-foreground/55" aria-hidden="true">
            ·
          </span>
          <span className="min-w-0 truncate text-muted-foreground">{snapshot.detail}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {snapshot.totalSteps > 0 ? (
            <span className="hidden font-mono text-[11px] text-muted-foreground tabular sm:inline">
              {t('heartbeat.stepsProgress', {
                completed: snapshot.completedSteps,
                total: snapshot.totalSteps,
              })}
            </span>
          ) : null}
          {snapshot.isRunning ? (
            <span className="font-mono text-[11px] text-muted-foreground tabular">
              {formatElapsedClock(snapshot.elapsedSec)}
            </span>
          ) : null}
          {snapshot.isRunning && activeSessionId && !isNodeConnectionPhase ? (
            <button
              type="button"
              disabled={aborting}
              onClick={() => void handleAbort()}
              aria-label={t('heartbeat.abortTurnAria')}
              data-slot="work-rim-abort-btn"
              className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:border-destructive/35 hover:text-destructive disabled:opacity-50"
            >
              <Square className="size-2.5 fill-current" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('heartbeat.abort')}</span>
            </button>
          ) : null}
        </div>
      </DockedRimRow>
    </DockedRim>
  );
});
