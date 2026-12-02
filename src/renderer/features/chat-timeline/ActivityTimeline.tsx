import * as React from 'react';
import type { PendingApproval__Output } from '@shared/types/index';
import type {
  ApprovalResolvedBannerItem,
  MessageTimelineItem,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalDock, ApprovalResolvedBanner } from '@/features/approval/index';
import { cn } from '@/lib/utils';
import { GitTimelineItem } from './GitTimelineItem';
import { TIMELINE_MAX_DELAY_MS, TimelineStep } from './TimelineStep';

export type ThinkingTimelineItem = MessageTimelineItem & { readonly kind: 'thinking' };

export type ActivityTimelineNode =
  | ThinkingTimelineItem
  | ToolCallTimelineItem
  | ApprovalResolvedBannerItem;

export const MAX_ANIMATED_STEPS_PER_BATCH = 10;
export const TIMELINE_STAGGER_STEP_MS = 55;

export interface ActivityTimelineProps {
  nodes: readonly ActivityTimelineNode[];
  /** Pending approvals anchored at the tail of this activity timeline. */
  pendingApprovals?: readonly PendingApproval__Output[];
  /** True while the owning Turn is actively streaming. */
  isTurnActive?: boolean;
  /**
   * True for snapshot-hydrated historical turns or virtualized scroll items.
   * Strictly suppresses re-playing progressive blur entrance (`design/0006 §5.2`).
   */
  isHydrated?: boolean;
  /**
   * Shared per-session Set tracking step IDs that have already been presented/animated,
   * preventing replay across virtual-list unmount/remount cycles.
   */
  animatedStepIds?: Set<string>;
  onOpenDiff?: (filePath?: string) => void;
  className?: string;
}

/**
 * Unified card-less vertical ActivityTimeline (`design/0006 §3.2 & §5.2`):
 * - Connects thinking steps, tool calls, dedicated Git events, resolved approvals,
 *   and pending terminal approvals with a single `1px bg-border` hairline.
 * - Schedules progressive Gaussian-blur entrance capped at `<= 10` items per batch,
 *   staggered by `55ms` (max `385ms`), and never replays hydrated/scrolled history.
 */
export const ActivityTimeline = React.memo(function ActivityTimeline({
  nodes,
  pendingApprovals,
  isTurnActive = false,
  isHydrated = false,
  animatedStepIds,
  onOpenDiff,
  className,
}: ActivityTimelineProps) {
  const localAnimatedRef = React.useRef<Set<string>>(new Set());
  const seenSet = animatedStepIds ?? localAnimatedRef.current;

  // Deterministic per-batch entrance delay assignment computed once per newly observed node ID.
  // Hydrated history or previously seen IDs (virtual scroll reuse) always receive `null`.
  const delayMapRef = React.useRef<Map<string, number | null>>(new Map());

  const stepDelays = React.useMemo(() => {
    const delays = new Map<string, number | null>();
    let batchAnimatedCount = 0;

    for (const node of nodes) {
      if (seenSet.has(node.id)) {
        // Already observed in an earlier render or virtual mount — never replay.
        delays.set(node.id, delayMapRef.current.get(node.id) ?? null);
        continue;
      }

      seenSet.add(node.id);

      if (isHydrated) {
        delayMapRef.current.set(node.id, null);
        delays.set(node.id, null);
        continue;
      }

      if (batchAnimatedCount < MAX_ANIMATED_STEPS_PER_BATCH) {
        const delayMs = Math.min(
          batchAnimatedCount * TIMELINE_STAGGER_STEP_MS,
          TIMELINE_MAX_DELAY_MS,
        );
        batchAnimatedCount += 1;
        delayMapRef.current.set(node.id, delayMs);
        delays.set(node.id, delayMs);
      } else {
        delayMapRef.current.set(node.id, null);
        delays.set(node.id, null);
      }
    }

    return delays;
  }, [nodes, isHydrated, seenSet]);

  // Clear stored initial delays after mount so future re-renders of the same step never re-animate.
  React.useEffect(() => {
    for (const node of nodes) {
      delayMapRef.current.set(node.id, null);
    }
  }, [nodes]);

  const hasPendingApprovals = Boolean(pendingApprovals && pendingApprovals.length > 0);
  if (nodes.length === 0 && !hasPendingApprovals) return null;

  return (
    <div
      role="list"
      aria-label="执行时间轴"
      data-slot="activity-timeline"
      className={cn('flex flex-col', className)}
    >
      {nodes.map((node, idx) => {
        const isLastNode = idx === nodes.length - 1;
        const showConnector = !isLastNode || hasPendingApprovals;
        const enterDelayMs = stepDelays.get(node.id) ?? null;

        if (node.kind === 'approval_resolved') {
          return (
            <ApprovalResolvedBanner
              key={node.id}
              item={node}
              variant="timeline"
              showConnector={showConnector}
            />
          );
        }

        if (node.kind === 'tool_call') {
          if (node.gitEvent) {
            return (
              <GitTimelineItem
                key={node.id}
                item={node}
                gitEvent={node.gitEvent}
                showConnector={showConnector}
                enterDelayMs={enterDelayMs}
              />
            );
          }

          return (
            <TimelineStep
              key={node.id}
              step={{ kind: 'tool_call', item: node }}
              showConnector={showConnector}
              enterDelayMs={enterDelayMs}
              onOpenDiff={onOpenDiff}
            />
          );
        }

        if (node.kind === 'thinking') {
          const isThinkingActive = isTurnActive && isLastNode && !hasPendingApprovals;
          return (
            <TimelineStep
              key={node.id}
              step={{ kind: 'thinking', item: node, isActive: isThinkingActive }}
              showConnector={showConnector}
              enterDelayMs={enterDelayMs}
              onOpenDiff={onOpenDiff}
            />
          );
        }

        return null;
      })}

      {hasPendingApprovals && pendingApprovals ? (
        <ApprovalDock approvals={pendingApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});
