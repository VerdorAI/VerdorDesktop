import * as React from 'react';
import { ApprovalDock } from '@/features/approval/index';
import { useSessionStore } from '@/stores/session.store';
import { MessageTurn } from './MessageTurn';

export interface ActiveTurnTailProps {
  /** Shared per-session Set so newly appended live steps animate once and never replay. */
  animatedStepIds: Set<string>;
  /** Stable callback invoked whenever the live streaming tail updates (used for auto-scroll). */
  onTailUpdate?: () => void;
  onOpenDiff?: (filePath?: string) => void;
  onOpenCheckpoints?: () => void;
}

/**
 * Isolated streaming tail subscriber (`design/0006 §5.1`).
 * Subscribes exclusively to `activeTurn` & `pendingApprovals` so high-frequency
 * text/thinking/tool deltas cause **0 re-renders** on frozen historical `MessageTurn`s
 * or the parent `ChatTimeline` container.
 */
export const ActiveTurnTail = React.memo(function ActiveTurnTail({
  animatedStepIds,
  onTailUpdate,
  onOpenDiff,
  onOpenCheckpoints,
}: ActiveTurnTailProps) {
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const capabilities = useSessionStore((s) => s.view.capabilities);

  // Notify scroll container when streaming output grows so pinned-at-bottom view follows smoothly.
  React.useEffect(() => {
    if (!activeTurn && pendingApprovals.length === 0) return;
    onTailUpdate?.();
  }, [activeTurn, pendingApprovals.length, onTailUpdate]);

  const { attachedApprovals, orphanApprovals } = React.useMemo(() => {
    if (!activeTurn) {
      return { attachedApprovals: [], orphanApprovals: pendingApprovals };
    }
    const attached = pendingApprovals.filter(
      (a) => !a.turnId || a.turnId === activeTurn.turnId,
    );
    const orphan = pendingApprovals.filter(
      (a) => Boolean(a.turnId) && a.turnId !== activeTurn.turnId,
    );
    return { attachedApprovals: attached, orphanApprovals: orphan };
  }, [activeTurn, pendingApprovals]);

  if (!activeTurn && orphanApprovals.length === 0) {
    return null;
  }

  return (
    <div data-slot="active-turn-tail" className="flex flex-col gap-6">
      {activeTurn ? (
        <MessageTurn
          turn={activeTurn}
          isActiveTurn
          isHydrated={false}
          animatedStepIds={animatedStepIds}
          pendingApprovals={attachedApprovals}
          capabilities={capabilities}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
        />
      ) : null}

      {orphanApprovals.length > 0 ? (
        <ApprovalDock approvals={orphanApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});
