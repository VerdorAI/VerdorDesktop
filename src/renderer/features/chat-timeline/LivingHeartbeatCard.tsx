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
// 导出书斋宣纸正文尾标 12 格心跳卡属性
// ==============================

/**
 * {@link LivingHeartbeatCard} 组件属性。
 */
export interface LivingHeartbeatCardProps {
  /** 附加到心跳卡片根容器的类名。 */
  readonly className?: string;
}

const HEARTBEAT_HEIGHT_CLASS: readonly string[] = [
  'h-1.5 opacity-35',
  'h-2.5 opacity-60',
  'h-3.5 opacity-85',
  'h-4.5 opacity-100',
];

// ==============================
// 导出风格 B「书斋宣纸」正文尾标 12 格心跳卡
// ==============================

/**
 * `[Renderer]` 风格 B（书斋宣纸）附着于活跃助手正文尾部的 12 格实况心跳卡（`design/0019`）。
 *
 * @remarks
 * 以 12 格实时脉搏条直观呈现最近 12 秒内的帧到达活跃度、当前动作与累计耗时，
 * 支持一键中止本轮执行，并在 >30s 无新帧时切换为朱砂停滞提醒（等待人工审批时自动豁免）。
 */
export const LivingHeartbeatCard: React.FC<LivingHeartbeatCardProps> = React.memo(
  function LivingHeartbeatCard({ className }) {
    const activeSessionId = useSessionStore((s) => s.activeSessionId);
    const activeTurn = useSessionStore((s) => s.activeTurn);
    const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
    const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
    const sendCommand = useSessionStore((s) => s.sendCommand);
    const [aborting, setAborting] = React.useState(false);

    const isRunning = activeTurn?.status === 'running';
    const visible = isRunning || pendingApprovals.length > 0;
    const { nowMs, recentTicks } = useLiveTurnClock(isRunning, lastFrameReceivedUnixMs);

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
        // 忽略，由状态流统一收敛
      } finally {
        setAborting(false);
      }
    }, [aborting, activeSessionId, activeTurn?.turnId, sendCommand]);

    if (!visible) return null;

    const barToneClass =
      snapshot.phase === 'stalled'
        ? 'bg-destructive'
        : snapshot.phase === 'approval'
          ? 'bg-amber'
          : 'bg-primary';

    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="living-heartbeat-card"
        data-phase={snapshot.phase}
        className={cn(
          'rounded-2xl border px-4 py-3 text-[12.5px] transition-colors',
          snapshot.phase === 'stalled'
            ? 'border-destructive/35 bg-destructive/8'
            : snapshot.phase === 'approval'
              ? 'border-amber/35 bg-amber/8'
              : 'border-border/80 bg-card/75',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <LiveActivitySvg phase={snapshot.phase} size={17} />
            <span className="shrink-0 font-medium text-foreground">{snapshot.stageLabel}</span>
            <span className="min-w-0 truncate text-muted-foreground">{snapshot.detail}</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {snapshot.isRunning ? (
              <span className="font-mono text-[11.5px] text-muted-foreground tabular">
                {formatElapsedClock(snapshot.elapsedSec)}
              </span>
            ) : null}
            {snapshot.isRunning && activeSessionId ? (
              <button
                type="button"
                disabled={aborting}
                onClick={() => void handleAbort()}
                data-slot="heartbeat-abort-btn"
                className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-background/80 px-2 text-[11px] font-medium text-foreground/85 tx-fast cursor-pointer hover:border-destructive/40 hover:text-destructive disabled:opacity-50"
              >
                <Square className="size-2.5 fill-current" strokeWidth={1.75} aria-hidden="true" />
                <span>中止</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-3">
          <div
            data-slot="living-heartbeat-strip"
            aria-label="最近 12 秒活跃脉搏"
            className="flex h-5 items-end gap-1"
          >
            {recentTicks.map((level, idx) => (
              <span
                key={idx}
                className={cn(
                  'w-1.5 rounded-full transition-[height,opacity] duration-200',
                  barToneClass,
                  HEARTBEAT_HEIGHT_CLASS[Math.max(0, Math.min(3, level))] ??
                    HEARTBEAT_HEIGHT_CLASS[0],
                )}
              />
            ))}
          </div>

          <div className="flex items-center gap-2.5 font-mono text-[11px] text-muted-foreground tabular">
            {snapshot.totalSteps > 0 ? (
              <span>
                步骤 {snapshot.completedSteps}/{snapshot.totalSteps}
              </span>
            ) : null}
            <span>
              {snapshot.lastFrameAgeSec <= 1
                ? '刚刚同步'
                : `${snapshot.lastFrameAgeSec}s 前同步`}
            </span>
          </div>
        </div>
      </div>
    );
  },
);
