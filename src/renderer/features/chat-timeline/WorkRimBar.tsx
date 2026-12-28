import * as React from 'react';
import { Bot, CircleStop, Clock, Square, Terminal } from 'lucide-react';
import { DockedRim, DockedRimRow } from '@/components/ui/docked-rim';
import {
  deriveLiveActivitySnapshot,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSessionStore } from '@/stores/session.store';
import {
  resolveTaskCapabilities,
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { LiveActivitySvg } from './LiveActivitySvg';
import { useLiveTurnClock } from './useLiveTurnClock';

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
 * `[Renderer]` 风格 A（静谧裱框）附着于输入卡片顶沿的轻盈实时工作脉搏条（`design/0019`、`design/0081`）。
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

  const isRunning = activeTurn?.status === 'running';
  // 待审批已由输入舱顶沿融合式 ApprovalDock(variant="rim") 接管，此处主动让位避免重复堆叠。
  const hasPendingApproval = pendingApprovals.length > 0;
  const visible = isRunning && !hasPendingApproval;
  const { nowMs } = useLiveTurnClock(visible, lastFrameReceivedUnixMs);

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
      nowMs,
      pendingApprovals,
      sessionBackgroundTasks,
      turnDispatchedAsyncWaiter,
    ],
  );

  React.useEffect(() => {
    if (!isRunning) {
      setAborting(false);
      setStoppingTaskId(null);
    }
  }, [isRunning]);

  const primaryBgTask = snapshot.activeBackgroundTasks?.[0] ?? null;
  const stoppableBgTask = React.useMemo(() => {
    const list = snapshot.activeBackgroundTasks;
    if (!list || list.length === 0) return null;
    return list.find((task) => resolveTaskCapabilities(task).canStopDirectly) ?? null;
  }, [snapshot.activeBackgroundTasks]);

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

  const handleStopBackgroundTask = React.useCallback(async () => {
    if (!stoppableBgTask || stoppingTaskId) return;
    setStoppingTaskId(stoppableBgTask.taskId);
    try {
      await useTerminalStore.getState().killTask(stoppableBgTask.taskId, false);
    } catch {
      // 交由终端状态与实时帧统一收敛
    } finally {
      setStoppingTaskId(null);
    }
  }, [stoppableBgTask, stoppingTaskId]);

  const handleViewBackgroundLog = React.useCallback(() => {
    if (!primaryBgTask) return;
    useTerminalStore.getState().setActiveTask(primaryBgTask.taskId);
    useUiStore.getState().openModuleInPane(0, 'terminal');
  }, [primaryBgTask]);

  const handleOpenWaitingTarget = React.useCallback(() => {
    const info = snapshot.asyncWaitInfo;
    if (!info) return;
    if (info.primarySubagentId) {
      useSessionStore.getState().focusExternalSubagent(info.primarySubagentId);
      return;
    }
    if (info.primaryTaskId) {
      useTerminalStore.getState().setActiveTask(info.primaryTaskId);
      useUiStore.getState().openModuleInPane(0, 'terminal');
    }
  }, [snapshot.asyncWaitInfo]);

  if (!visible || snapshot.phase === 'approval') return null;

  const primaryBgTitle =
    primaryBgTask?.title?.trim() || primaryBgTask?.command?.trim() || t('heartbeat.running');
  const stoppableBgTitle =
    stoppableBgTask?.title?.trim() || stoppableBgTask?.command?.trim() || t('heartbeat.running');

  return (
    <DockedRim
      role="status"
      aria-live="polite"
      data-slot="work-rim-bar"
      data-phase={snapshot.phase}
      data-waiting-async={snapshot.isWaitingAsync ? 'true' : undefined}
      data-background-running={snapshot.isBackgroundRunning ? 'true' : undefined}
      tone={snapshot.phase === 'stalled' ? 'destructive' : 'default'}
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
          {snapshot.isWaitingAsync && snapshot.asyncWaitInfo?.primarySubagentId ? (
            <button
              type="button"
              onClick={handleOpenWaitingTarget}
              aria-label={t('heartbeat.viewSubagentAria', {
                title: snapshot.asyncWaitInfo.primaryTitle || t('subagent.defaultRole'),
              })}
              data-slot="work-rim-view-subagent-btn"
              className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <Bot className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('heartbeat.viewSubagent')}</span>
            </button>
          ) : snapshot.isWaitingAsync && snapshot.asyncWaitInfo?.primaryTaskId ? (
            <button
              type="button"
              onClick={handleOpenWaitingTarget}
              aria-label={t('heartbeat.viewScheduleAria', {
                title:
                  snapshot.asyncWaitInfo.primaryTitle ||
                  t('heartbeat.waitingScheduleFallbackTitle'),
              })}
              data-slot="work-rim-view-async-task-btn"
              className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <Clock className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('heartbeat.viewAsyncTask')}</span>
            </button>
          ) : null}
          {snapshot.isBackgroundRunning && primaryBgTask ? (
            <button
              type="button"
              onClick={handleViewBackgroundLog}
              aria-label={t('heartbeat.viewBackgroundLogAria', { title: primaryBgTitle })}
              data-slot="work-rim-view-bg-btn"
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
              data-slot="work-rim-stop-bg-btn"
              className="inline-flex h-5 items-center gap-1 rounded-sm border border-border/80 bg-background/70 px-1.5 text-[11px] text-foreground tx-fast cursor-pointer hover:border-destructive/35 hover:text-destructive disabled:opacity-50"
            >
              <CircleStop className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('heartbeat.stopBackgroundTask')}</span>
            </button>
          ) : null}
          {snapshot.isRunning && activeSessionId ? (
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
