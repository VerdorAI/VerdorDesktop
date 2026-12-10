import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { ChevronDown, Square } from 'lucide-react';
import {
  deriveLiveActivitySnapshot,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { FloatingPlanListContent, type FloatingPlanEntry } from './FloatingPlanPill';
import { LiveActivitySvg } from './LiveActivitySvg';
import { useLiveTurnClock } from './useLiveTurnClock';

// ==============================
// 导出精密手账顶部遥测仪属性
// ==============================

/**
 * {@link TelemetryCapsule} 组件属性。
 */
export interface TelemetryCapsuleProps {
  /** 可选会话执行计划列表；存在时整合展示于展开面板中，与悬浮计划胶囊共享单一顶槽。 */
  readonly planEntries?: readonly FloatingPlanEntry[];
  /** 附加到最外层定位容器的类名。 */
  readonly className?: string;
  /** 附加到最外层定位容器的内联样式（如悬浮看板独立占列时的右侧居中避让）。 */
  readonly style?: React.CSSProperties;
}

// ==============================
// 导出风格 C「精密手账」顶部居中悬浮遥测仪
// ==============================

/**
 * `[Renderer]` 风格 C（精密手账）顶部居中悬浮遥测胶囊与点击展开详情面板（`@base-ui/react/popover`）。
 *
 * @remarks
 * - 常驻显示实时矢量状态图标、当前阶段、步骤进度、累计时钟与最近同步间隔；
 * - 点击后以玻璃态弹层展示实时运行细节与当前执行计划清单，同时通知 `useUiStore` 遮挡计数保护原生内嵌视图。
 */
export const TelemetryCapsule: React.FC<TelemetryCapsuleProps> = React.memo(
  function TelemetryCapsule({ planEntries = [], className, style }) {
    const [open, setOpen] = React.useState(false);
    const [aborting, setAborting] = React.useState(false);

    const activeSessionId = useSessionStore((s) => s.activeSessionId);
    const activeTurn = useSessionStore((s) => s.activeTurn);
    const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
    const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
    const sendCommand = useSessionStore((s) => s.sendCommand);

    const isRunning = activeTurn?.status === 'running';
    const { nowMs } = useLiveTurnClock(isRunning, lastFrameReceivedUnixMs);

    React.useEffect(() => {
      if (!open) return;
      useUiStore.getState().setPopoverOpen(true);
      return () => {
        useUiStore.getState().setPopoverOpen(false);
      };
    }, [open]);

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

    const completedPlans = React.useMemo(
      () => planEntries.filter((e) => e.status === 'completed').length,
      [planEntries],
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
        // 交由状态流收敛
      } finally {
        setAborting(false);
      }
    }, [aborting, activeSessionId, activeTurn?.turnId, sendCommand]);

    return (
      <div
        data-slot="telemetry-capsule-anchor"
        style={style}
        className={cn(
          'pointer-events-none absolute inset-x-0 top-2.5 z-[var(--z-local-float)] flex justify-center px-4',
          className,
        )}
      >
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger
            type="button"
            data-slot="telemetry-capsule"
            data-phase={snapshot.phase}
            aria-label={`对话实况遥测：${snapshot.stageLabel}`}
            className={cn(
              'pointer-events-auto inline-flex h-8 max-w-[min(520px,calc(100vw-32px))] items-center gap-2 rounded-full border px-3 text-[11.5px] shadow-xs backdrop-blur-md tx-fast cursor-pointer',
              snapshot.phase === 'stalled'
                ? 'border-destructive/40 bg-card/95 text-destructive'
                : snapshot.phase === 'approval'
                  ? 'border-amber/40 bg-card/95 text-foreground'
                  : 'border-border/85 bg-card/90 text-foreground hover:border-primary/40',
            )}
          >
            <LiveActivitySvg phase={snapshot.phase} size={15} />
            <span className="shrink-0 font-medium">{snapshot.stageLabel}</span>
            <span className="hidden min-w-0 truncate text-muted-foreground sm:inline">
              {snapshot.detail}
            </span>
            {planEntries.length > 0 ? (
              <span className="shrink-0 font-mono text-[10.5px] text-primary tabular">
                计划 {completedPlans}/{planEntries.length}
              </span>
            ) : snapshot.totalSteps > 0 ? (
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                {snapshot.completedSteps}/{snapshot.totalSteps} 步
              </span>
            ) : null}
            {snapshot.isRunning ? (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                {formatElapsedClock(snapshot.elapsedSec)}
              </span>
            ) : null}
            <ChevronDown
              className={cn(
                'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-180',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="center"
              sideOffset={8}
              collisionPadding={12}
              className="z-[var(--z-popover)]"
            >
              <Popover.Popup
                data-slot="telemetry-capsule-popover"
                className="composer-baseui-popup popover-glass w-[min(380px,calc(100vw-24px))] rounded-xl border p-3.5 text-[12px] text-popover-foreground outline-none"
              >
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--popover-hairline)]">
                  <div className="flex items-center gap-2">
                    <LiveActivitySvg phase={snapshot.phase} size={16} />
                    <span className="font-semibold text-foreground">{snapshot.stageLabel}</span>
                  </div>
                  {snapshot.isRunning && activeSessionId ? (
                    <button
                      type="button"
                      disabled={aborting}
                      onClick={() => void handleAbort()}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background/75 px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:border-destructive/40 hover:text-destructive disabled:opacity-50"
                    >
                      <Square className="size-2.5 fill-current" strokeWidth={1.75} aria-hidden="true" />
                      <span>中止本轮</span>
                    </button>
                  ) : null}
                </div>

                <p className="mt-2.5 text-[12px] leading-relaxed text-muted-foreground">
                  {snapshot.detail}
                </p>

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-2.5 py-2 font-mono text-[11px] tabular">
                  <div>
                    <div className="font-sans text-[10px] text-muted-foreground">本轮耗时</div>
                    <div className="mt-0.5 text-foreground">
                      {snapshot.isRunning ? formatElapsedClock(snapshot.elapsedSec) : '00:00'}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-muted-foreground">最近同步</div>
                    <div className="mt-0.5 text-foreground">
                      {!snapshot.isRunning
                        ? '已静止'
                        : snapshot.lastFrameAgeSec <= 1
                          ? '刚刚'
                          : `${snapshot.lastFrameAgeSec}s 前`}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-muted-foreground">工具步骤</div>
                    <div className="mt-0.5 text-foreground">
                      {snapshot.completedSteps}/{snapshot.totalSteps}
                    </div>
                  </div>
                </div>

                {planEntries.length > 0 ? (
                  <div className="mt-3 border-t border-[var(--popover-hairline)] pt-2.5">
                    <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                      当前执行计划 ({completedPlans}/{planEntries.length})
                    </div>
                    <FloatingPlanListContent
                      entries={planEntries}
                      doneCount={completedPlans}
                      totalCount={planEntries.length}
                      allDone={planEntries.length > 0 && completedPlans >= planEntries.length}
                    />
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    );
  },
);
