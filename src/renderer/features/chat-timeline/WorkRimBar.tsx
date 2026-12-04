import * as React from 'react';
import { Square } from 'lucide-react';
import {
  deriveLiveActivitySnapshot,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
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
 * `[Renderer]` 风格 A（静谧裱框）附着于输入卡片顶沿的轻盈实时工作脉搏条（`design/0019`）。
 *
 * @remarks
 * 独立订阅当前会话的 `activeTurn`、`pendingApprovals` 与 `lastFrameReceivedUnixMs`，
 * 并以 {@link useLiveTurnClock} 局部 1 秒驱动计时，空闲态自动收起为零高度，绝不触发历史回合重渲染。
 */
export const WorkRimBar: React.FC<WorkRimBarProps> = React.memo(function WorkRimBar({
  className,
}) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const [aborting, setAborting] = React.useState(false);

  const isRunning = activeTurn?.status === 'running';
  const visible = isRunning || pendingApprovals.length > 0;
  const { nowMs } = useLiveTurnClock(isRunning, lastFrameReceivedUnixMs);

  const snapshot = React.useMemo(
    () =>
      deriveLiveActivitySnapshot({
        activeTurn,
        pendingApprovals,
        lastFrameReceivedUnixMs,
        nowMs,
      }),
    [activeTurn, lastFrameReceivedUnixMs, nowMs, pendingApprovals],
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
    } catch {
      // 交由外层通知与状态帧收敛
    } finally {
      setAborting(false);
    }
  }, [aborting, activeSessionId, activeTurn?.turnId, sendCommand]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="work-rim-bar"
      data-phase={snapshot.phase}
      className={cn(
        'mx-2 flex items-center justify-between gap-2.5 rounded-t-[14px] border border-b-0 px-3.5 py-2 text-[12px] transition-colors',
        snapshot.phase === 'stalled'
          ? 'border-destructive/35 bg-destructive/8 text-destructive'
          : snapshot.phase === 'approval'
            ? 'border-amber/35 bg-amber/10 text-foreground'
            : 'border-border/80 bg-muted/50 text-foreground/90',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <LiveActivitySvg phase={snapshot.phase} size={15} />
        <span className="shrink-0 font-medium">{snapshot.stageLabel}</span>
        <span className="text-muted-foreground/55" aria-hidden="true">
          ·
        </span>
        <span className="min-w-0 truncate text-muted-foreground">{snapshot.detail}</span>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {snapshot.totalSteps > 0 ? (
          <span className="hidden font-mono text-[11px] text-muted-foreground tabular sm:inline">
            {snapshot.completedSteps}/{snapshot.totalSteps} 步
          </span>
        ) : null}
        {snapshot.isRunning ? (
          <span className="font-mono text-[11px] text-muted-foreground tabular">
            {formatElapsedClock(snapshot.elapsedSec)}
          </span>
        ) : null}
        {snapshot.isRunning && activeSessionId ? (
          <button
            type="button"
            disabled={aborting}
            onClick={() => void handleAbort()}
            aria-label="中止本轮执行"
            data-slot="work-rim-abort-btn"
            className="inline-flex h-5 items-center gap-1 rounded-md border border-border/80 bg-background/70 px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:border-destructive/35 hover:text-destructive disabled:opacity-50"
          >
            <Square className="size-2.5 fill-current" strokeWidth={1.75} aria-hidden="true" />
            <span>中止</span>
          </button>
        ) : null}
      </div>
    </div>
  );
});
