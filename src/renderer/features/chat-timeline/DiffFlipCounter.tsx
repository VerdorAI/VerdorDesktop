import * as React from 'react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface DiffFlipCounterProps {
  added: number;
  removed: number;
  filePath?: string;
  /** Optional custom handler when clicked; defaults to opening Inspector `diff` tab at `filePath`. */
  onOpenDiff?: (filePath?: string) => void;
  className?: string;
}

interface FlipSlotProps {
  text: string;
  direction: 'up' | 'down';
  animateEnabled: boolean;
  colorClassName: string;
}

interface FlipState {
  prev: string | null;
  curr: string;
  seq: number;
}

const FLIP_FALLBACK_CLEANUP_MS = 300;

/**
 * Single directional numeric flip slot:
 * - Idle state renders a single plain `<span className="flip-num">` with zero `will-change`
 *   and zero `filter`, staying 100% crisp.
 * - During the 240ms transition window when `text` changes, mounts outgoing + incoming spans
 *   with `.anim-up-*` (green `+N`, bottom-to-top) or `.anim-down-*` (red `-M`, top-to-bottom),
 *   and unmounts the outgoing node immediately on `animationend`.
 */
const FlipNumberSlot = React.memo(function FlipNumberSlot({
  text,
  direction,
  animateEnabled,
  colorClassName,
}: FlipSlotProps) {
  const [state, setState] = React.useState<FlipState>(() => ({
    prev: null,
    curr: text,
    seq: 0,
  }));

  React.useEffect(() => {
    setState((current) => {
      if (current.curr === text) return current;
      if (!animateEnabled) {
        return { prev: null, curr: text, seq: current.seq };
      }
      return {
        prev: current.curr,
        curr: text,
        seq: current.seq + 1,
      };
    });
  }, [text, animateEnabled]);

  // Immediately clear any in-flight animation if motion is turned off or window becomes hidden.
  React.useEffect(() => {
    if (!animateEnabled) {
      setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
    }
  }, [animateEnabled]);

  // Safety cleanup in case `animationend` is skipped (e.g. tab backgrounded mid-flip).
  React.useEffect(() => {
    if (state.prev === null) return;
    const timer = window.setTimeout(() => {
      setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
    }, FLIP_FALLBACK_CLEANUP_MS);
    return () => window.clearTimeout(timer);
  }, [state.prev, state.seq]);

  const handleAnimationEnd = React.useCallback((e: React.AnimationEvent<HTMLSpanElement>) => {
    if (e.target !== e.currentTarget) return;
    setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
  }, []);

  const isFlipping = state.prev !== null && animateEnabled;
  const outClass = direction === 'up' ? 'anim-up-out' : 'anim-down-out';
  const inClass = direction === 'up' ? 'anim-up-in' : 'anim-down-in';

  return (
    <span className={cn('flip-slot tabular', colorClassName)}>
      {isFlipping ? (
        <>
          <span
            key={`out-${state.seq}`}
            aria-hidden="true"
            className={cn('flip-num', outClass)}
          >
            {state.prev}
          </span>
          <span
            key={`in-${state.seq}`}
            onAnimationEnd={handleAnimationEnd}
            className={cn('flip-num', inClass)}
          >
            {state.curr}
          </span>
        </>
      ) : (
        <span className="flip-num">{state.curr}</span>
      )}
    </span>
  );
});

/**
 * Streaming diff line counter (`+N` green upward flip, `-M` red downward flip).
 * Clicking opens the right Inspector on the `diff` tab focused on `filePath`.
 */
export const DiffFlipCounter = React.memo(function DiffFlipCounter({
  added,
  removed,
  filePath,
  onOpenDiff,
  className,
}: DiffFlipCounterProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const animateEnabled = resolvedMotionMode !== 'off' && isWindowVisible;
  const safeAdded = Math.max(0, Math.round(added));
  const safeRemoved = Math.max(0, Math.round(removed));

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (onOpenDiff) {
        onOpenDiff(filePath);
        return;
      }
      const ws = useWorkspaceStore.getState();
      ws.selectFile(filePath ?? null);
      ws.setInspectorTab('diff');
      useUiStore.getState().setInspectorOpen(true);
    },
    [filePath, onOpenDiff],
  );

  return (
    <button
      type="button"
      data-slot="diff-flip-counter"
      onClick={handleClick}
      title={filePath ? `点击查看 ${filePath} 完整 Diff` : '点击打开右侧完整 Diff'}
      aria-label={`新增 ${safeAdded} 行，删除 ${safeRemoved} 行，点击查看差异`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[12px] font-medium tabular tx-fast cursor-pointer hover:bg-accent',
        className,
      )}
    >
      <FlipNumberSlot
        text={`+${safeAdded}`}
        direction="up"
        animateEnabled={animateEnabled}
        colorClassName="text-primary"
      />
      <FlipNumberSlot
        text={`-${safeRemoved}`}
        direction="down"
        animateEnabled={animateEnabled}
        colorClassName="text-destructive"
      />
    </button>
  );
});
