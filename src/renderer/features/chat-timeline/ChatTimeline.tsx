import * as React from 'react';
import { AlertTriangle, ArrowDown, Loader2, RefreshCw, X } from 'lucide-react';
import { VirtualList, type VirtualListHandle } from '@/components/common/VirtualList';
import { ZephyrBrandIcon } from '@/components/icons/index';
import type { TimelineTurn } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { ActiveTurnTail } from './ActiveTurnTail';
import { MessageTurn } from './MessageTurn';

export const VIRTUALIZATION_ITEM_THRESHOLD = 40;
const BOTTOM_THRESHOLD_PX = 48;

export interface ChatTimelineProps {
  onOpenDiff?: (filePath?: string) => void;
  onOpenCheckpoints?: () => void;
  className?: string;
}

/**
 * Main conversation scroll canvas (`max-w-[740px] mx-auto`):
 * - Subscribes ONLY to frozen `committedTurns` (never to `activeTurn`), keeping history at
 *   0 re-renders during live token streaming.
 * - Automatically switches to `@/components/common/VirtualList` when turns or total items > 40.
 * - Enforces GPU entrance rules: at most first-screen `<= 10` visible items animate once on
 *   initial open; snapshot history & virtualized scroll reuse strictly pass `isHydrated={true}`.
 * - Displays non-blocking `streamGapNotice` bar & restrained "scroll to bottom" floating button.
 */
export function ChatTimeline({
  onOpenDiff,
  onOpenCheckpoints,
  className,
}: ChatTimelineProps) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const streamGapNotice = useSessionStore((s) => s.streamGapNotice);
  const dismissStreamGapNotice = useSessionStore((s) => s.dismissStreamGapNotice);
  const lastError = useSessionStore((s) => s.view.lastError);
  const capabilities = useSessionStore((s) => s.view.capabilities);

  // Per-session Set tracking animated ActivityTimeline node IDs to forbid replay on virtual remount.
  const sessionKeyRef = React.useRef<string | null>(activeSessionId);
  const animatedStepIdsRef = React.useRef<Set<string>>(new Set());
  if (sessionKeyRef.current !== activeSessionId) {
    sessionKeyRef.current = activeSessionId;
    animatedStepIdsRef.current = new Set();
  }

  const [atBottom, setAtBottom] = React.useState(true);
  const atBottomRef = React.useRef(true);
  const plainScrollRef = React.useRef<HTMLDivElement | null>(null);
  const virtualListRef = React.useRef<VirtualListHandle | null>(null);

  const totalCommittedItemCount = React.useMemo(() => {
    let count = 0;
    for (const turn of committedTurns) {
      count += turn.items.length;
    }
    return count;
  }, [committedTurns]);

  const useVirtual =
    committedTurns.length > VIRTUALIZATION_ITEM_THRESHOLD ||
    totalCommittedItemCount > VIRTUALIZATION_ITEM_THRESHOLD;

  // On initial non-virtual session open, allow at most the final turn to animate its visible
  // first-screen steps (ActivityTimeline caps <= 10 items, 55ms stagger); older turns stay hydrated.
  const firstScreenAnimatedTurnId = React.useMemo(() => {
    if (useVirtual || committedTurns.length === 0) return null;
    if (streamGapNotice) return null; // Snapshot refresh after stream_gap must not replay blur.
    return committedTurns[committedTurns.length - 1]?.turnId ?? null;
  }, [useVirtual, committedTurns, streamGapNotice]);

  const scrollToBottom = React.useCallback(
    (behavior: ScrollBehavior = 'auto') => {
      if (useVirtual) {
        virtualListRef.current?.scrollToBottom(behavior);
      } else {
        const el = plainScrollRef.current;
        if (el) {
          el.scrollTo({ top: el.scrollHeight, behavior });
        }
      }
      if (!atBottomRef.current) {
        atBottomRef.current = true;
        setAtBottom(true);
      }
    },
    [useVirtual],
  );

  // Reset scroll to bottom when switching sessions or finishing initial snapshot load.
  React.useEffect(() => {
    if (!activeSessionId || loadingSnapshot) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom('auto');
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeSessionId, loadingSnapshot, scrollToBottom]);

  // Follow newly committed turns if pinned near bottom.
  React.useEffect(() => {
    if (!atBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom('auto');
    });
    return () => window.cancelAnimationFrame(raf);
  }, [committedTurns.length, scrollToBottom]);

  // Stable callback passed to ActiveTurnTail so streaming deltas follow bottom without re-rendering ChatTimeline.
  const handleTailUpdate = React.useCallback(() => {
    if (!atBottomRef.current) return;
    window.requestAnimationFrame(() => {
      if (virtualListRef.current) {
        virtualListRef.current.scrollToBottom('auto');
      } else if (plainScrollRef.current) {
        plainScrollRef.current.scrollTop = plainScrollRef.current.scrollHeight;
      }
    });
  }, []);

  const handlePlainScroll = React.useCallback(() => {
    const el = plainScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nextAtBottom = distance <= BOTTOM_THRESHOLD_PX;
    if (nextAtBottom !== atBottomRef.current) {
      atBottomRef.current = nextAtBottom;
      setAtBottom(nextAtBottom);
    }
  }, []);

  const handleVirtualAtBottomChange = React.useCallback((nextAtBottom: boolean) => {
    atBottomRef.current = nextAtBottom;
    setAtBottom(nextAtBottom);
  }, []);

  const renderVirtualTurn = React.useCallback(
    (turn: TimelineTurn) => (
      <div className="pb-7">
        <MessageTurn
          turn={turn}
          isHydrated
          animatedStepIds={animatedStepIdsRef.current}
          capabilities={capabilities}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
        />
      </div>
    ),
    [capabilities, onOpenDiff, onOpenCheckpoints],
  );

  const getTurnKey = React.useCallback((turn: TimelineTurn) => turn.turnId, []);

  const estimateTurnSize = React.useCallback(
    (index: number) => {
      const turn = committedTurns[index];
      if (!turn) return 160;
      return Math.min(960, Math.max(110, turn.items.length * 64 + 60));
    },
    [committedTurns],
  );

  const gapBanner = streamGapNotice ? (
    <div
      role="status"
      data-slot="stream-gap-notice"
      className="mx-auto mb-3 flex w-full max-w-[740px] items-center justify-between gap-2 rounded-xl border border-amber/30 bg-card px-3.5 py-2 text-[12.5px] text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <RefreshCw className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
        <span className="truncate">{streamGapNotice.message}</span>
      </div>
      <button
        type="button"
        onClick={dismissStreamGapNotice}
        aria-label="关闭同步提示"
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  ) : null;

  const errorBanner = lastError ? (
    <div
      role="alert"
      data-slot="timeline-error-notice"
      className="mx-auto mb-3 flex w-full max-w-[740px] items-center gap-2 rounded-xl border border-destructive/30 bg-card px-3.5 py-2 text-[12.5px] text-destructive"
    >
      <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 break-words">{lastError}</span>
    </div>
  ) : null;

  const tailElement = (
    <ActiveTurnTail
      animatedStepIds={animatedStepIdsRef.current}
      onTailUpdate={handleTailUpdate}
      onOpenDiff={onOpenDiff}
      onOpenCheckpoints={onOpenCheckpoints}
    />
  );

  return (
    <div
      data-slot="chat-timeline"
      className={cn('contain-panel relative flex min-h-0 flex-1 flex-col', className)}
    >
      {loadingSnapshot ? (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="flex items-center gap-2.5 text-[13.5px] text-muted-foreground">
            <Loader2 className="size-4 spin-slow text-primary" strokeWidth={1.75} />
            <span>正在从节点同步会话快照…</span>
          </div>
        </div>
      ) : useVirtual ? (
        <VirtualList
          listRef={virtualListRef}
          items={committedTurns}
          renderItem={renderVirtualTurn}
          getItemKey={getTurnKey}
          estimateSize={estimateTurnSize}
          overscan={6}
          bottomThresholdPx={BOTTOM_THRESHOLD_PX}
          onAtBottomChange={handleVirtualAtBottomChange}
          aria-label="对话时间轴"
          className="flex-1 px-6 pt-4 pb-8"
          innerClassName="mx-auto w-full max-w-[740px]"
          header={
            gapBanner || errorBanner ? (
              <div className="pb-2">
                {gapBanner}
                {errorBanner}
              </div>
            ) : null
          }
          footer={<div className="pt-1 pb-2">{tailElement}</div>}
        />
      ) : (
        <div
          ref={plainScrollRef}
          onScroll={handlePlainScroll}
          className="flex-1 overflow-y-auto px-6 pt-4 pb-8"
        >
          {gapBanner}
          {errorBanner}
          <div className="mx-auto flex w-full max-w-[740px] flex-col gap-7">
            {committedTurns.map((turn) => (
              <MessageTurn
                key={turn.turnId}
                turn={turn}
                isHydrated={turn.turnId !== firstScreenAnimatedTurnId}
                animatedStepIds={animatedStepIdsRef.current}
                capabilities={capabilities}
                onOpenDiff={onOpenDiff}
                onOpenCheckpoints={onOpenCheckpoints}
              />
            ))}

            {tailElement}

            {committedTurns.length === 0 ? (
              <EmptySessionPlaceholder />
            ) : null}
          </div>
        </div>
      )}

      {/* Restrained scroll-to-bottom button (strictly opacity + transform, compositor-only) */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center',
          'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
          atBottom ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100',
        )}
      >
        <button
          type="button"
          tabIndex={atBottom ? -1 : 0}
          onClick={() => scrollToBottom('smooth')}
          aria-label="回到底部"
          data-slot="scroll-to-bottom-btn"
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[12.5px] font-medium text-foreground shadow-sm tx-fast hover:bg-accent',
            atBottom ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer',
          )}
        >
          <ArrowDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          <span>回到底部</span>
        </button>
      </div>
    </div>
  );
}

/** Shown only when a session has neither committed turns nor a live activeTurn yet. */
const EmptySessionPlaceholder = React.memo(function EmptySessionPlaceholder() {
  const hasActiveTurn = useSessionStore((s) => Boolean(s.activeTurn));
  const hasPendingApprovals = useSessionStore((s) => s.view.pendingApprovals.length > 0);
  const sessionTitle = useSessionStore((s) => s.view.session?.title ?? '');

  if (hasActiveTurn || hasPendingApprovals) return null;

  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <ZephyrBrandIcon size={34} className="mb-3" />
      <h2 className="font-serif text-[24px] font-medium tracking-[-0.01em] text-foreground">
        {sessionTitle || '新会话已就绪'}
      </h2>
      <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-muted-foreground">
        在下方输入任务指令，使用 <span className="font-mono text-foreground">@</span> 引用文件或{' '}
        <span className="font-mono text-foreground">/</span> 调用会话命令。
      </p>
    </div>
  );
});
