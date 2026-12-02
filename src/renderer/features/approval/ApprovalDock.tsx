import * as React from 'react';
import { AlertCircle, Check, ShieldAlert, X } from 'lucide-react';
import type { ApprovalDecisionKind, PendingApproval__Output } from '@shared/types/index';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { ShortcutBadge } from '@/components/common/ShortcutBadge';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ApprovalResolvedBanner } from './ApprovalResolvedBanner';

export interface ApprovalDockProps {
  /** Approvals to display. Defaults to active session's pendingApprovals from store. */
  approvals?: readonly PendingApproval__Output[];
  /**
   * 'timeline': renders directly as terminal ActivityTimeline nodes (design/0006 §3.5).
   * 'dock': renders as a clean fallback dock above ComposerBar when outside a turn.
   */
  variant?: 'timeline' | 'dock';
  /** Enable keyboard shortcuts (Mod+Enter allow, Escape deny) for the topmost pending approval. */
  enableShortcuts?: boolean;
  /** Optional override resolver; defaults to `useSessionStore.getState().resolveApproval`. */
  onResolve?: (
    approvalId: string,
    decision: ApprovalDecisionKind,
    options?: { reason?: string },
  ) => Promise<unknown>;
  className?: string;
}

interface ConvergingApprovalState {
  readonly approval: PendingApproval__Output;
  readonly decision: ApprovalDecisionKind | string;
  readonly resolvedByClientId: string;
  readonly reason?: string;
  readonly phase: 'collapsing' | 'converged';
}

export function extractApprovalPreview(approval: PendingApproval__Output): {
  commandOrTarget: string;
  prettyInput: string | null;
} {
  const raw = (approval.inputJson || '').trim();
  if (!raw) {
    return { commandOrTarget: approval.toolName || '敏感操作', prettyInput: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const direct =
        (typeof rec.command === 'string' && rec.command) ||
        (typeof rec.cmd === 'string' && rec.cmd) ||
        (typeof rec.CommandLine === 'string' && rec.CommandLine) ||
        (typeof rec.file_path === 'string' && rec.file_path) ||
        (typeof rec.filePath === 'string' && rec.filePath) ||
        (typeof rec.path === 'string' && rec.path) ||
        (typeof rec.url === 'string' && rec.url) ||
        '';
      const pretty = JSON.stringify(rec, null, 2);
      return {
        commandOrTarget: direct.trim() || approval.toolName || '敏感操作',
        prettyInput: pretty.length <= 600 ? pretty : `${pretty.slice(0, 600)}\n…`,
      };
    }
  } catch {
    // Non-JSON payload; show concise raw text.
  }
  const singleLine = raw.replace(/\s+/g, ' ');
  return {
    commandOrTarget:
      singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
    prettyInput: raw.length > 96 ? raw.slice(0, 600) : null,
  };
}

interface SingleApprovalItemProps {
  approval: PendingApproval__Output;
  variant: 'timeline' | 'dock';
  showConnector: boolean;
  isPrimaryShortcutTarget: boolean;
  converging?: ConvergingApprovalState;
  onDecide: (approval: PendingApproval__Output, decision: ApprovalDecisionKind) => Promise<void>;
}

function SingleApprovalItem({
  approval,
  variant,
  showConnector,
  isPrimaryShortcutTarget,
  converging,
  onDecide,
}: SingleApprovalItemProps) {
  const [showRawInput, setShowRawInput] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [submittingDecision, setSubmittingDecision] = React.useState<ApprovalDecisionKind | null>(
    null,
  );
  const preview = React.useMemo(() => extractApprovalPreview(approval), [approval]);

  const handleAction = React.useCallback(
    async (decision: ApprovalDecisionKind) => {
      if (submittingDecision) return;
      setErrorMsg(null);
      setSubmittingDecision(decision);
      try {
        await onDecide(approval, decision);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setSubmittingDecision(null);
      }
    },
    [approval, onDecide, submittingDecision],
  );

  // If already converged past the 150ms panel fade-out, render the single-line converged node.
  if (converging?.phase === 'converged') {
    const resolvedItem: ApprovalResolvedBannerItem = {
      id: `converged-${approval.approvalId}`,
      kind: 'approval_resolved',
      turnId: approval.turnId,
      approvalId: approval.approvalId,
      toolCallId: approval.toolCallId,
      decision: converging.decision,
      resolvedByClientId: converging.resolvedByClientId,
      reason: converging.reason,
      timestampUnixMs: Date.now(),
    };
    return (
      <ApprovalResolvedBanner
        item={resolvedItem}
        targetLabel={preview.commandOrTarget}
        variant={variant === 'timeline' ? 'timeline' : 'banner'}
        showConnector={showConnector}
      />
    );
  }

  const isCollapsing = converging?.phase === 'collapsing';

  const actionPanel = (
    <div
      data-slot="approval-panel"
      className={cn(
        'mt-2.5 rounded-xl border border-border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
        'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
        isCollapsing ? 'pointer-events-none scale-[0.985] opacity-0' : 'scale-100 opacity-100',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {approval.reason || `允许工具 ${approval.toolName} 执行此操作？（跨端 First-Decision-Wins 仲裁）`}
        </p>
        {preview.prettyInput ? (
          <button
            type="button"
            onClick={() => setShowRawInput((prev) => !prev)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {showRawInput ? '收起参数' : '查看参数'}
          </button>
        ) : null}
      </div>

      {showRawInput && preview.prettyInput ? (
        <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[11.5px] leading-[1.55] text-foreground">
          {preview.prettyInput}
        </pre>
      ) : null}

      {errorMsg ? (
        <p className="mt-2 text-[12px] text-destructive" role="alert">
          {errorMsg}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <AsyncActionButton
          size="sm"
          variant="default"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW')}
          className="h-8 px-3.5 text-[13px]"
        >
          <Check className="size-3.5" strokeWidth={1.75} />
          <span>允许执行</span>
          {isPrimaryShortcutTarget ? (
            <ShortcutBadge
              keys="Mod+Enter"
              className="ml-0.5 opacity-80 [&>kbd]:border-primary-foreground/25 [&>kbd]:bg-primary-foreground/15 [&>kbd]:text-primary-foreground"
            />
          ) : null}
        </AsyncActionButton>

        <AsyncActionButton
          size="sm"
          variant="outline"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
          className="h-8 px-3.5 text-[13px]"
        >
          <X className="size-3.5" strokeWidth={1.75} />
          <span>拒绝</span>
          {isPrimaryShortcutTarget ? <ShortcutBadge keys="Esc" className="ml-0.5" /> : null}
        </AsyncActionButton>

        <AsyncActionButton
          size="sm"
          variant="ghost"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW_ALWAYS')}
          className="ml-auto h-8 px-2.5 text-[12.5px] text-muted-foreground"
        >
          本会话始终允许
        </AsyncActionButton>
      </div>
    </div>
  );

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock-item"
        data-approval-id={approval.approvalId}
        className="w-full"
      >
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="flex size-5 shrink-0 items-center justify-center text-amber" aria-hidden="true">
            <ShieldAlert className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="shrink-0 font-medium text-foreground">等待审批</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {preview.commandOrTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    );
  }

  return (
    <div
      role="listitem"
      data-slot="approval-timeline-node"
      data-approval-id={approval.approvalId}
      className="flex gap-3"
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div
          className="mt-[3px] flex size-5 items-center justify-center text-amber"
          aria-hidden="true"
        >
          <AlertCircle className="size-3.5" strokeWidth={1.75} />
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>
      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="shrink-0 font-medium text-foreground">等待审批</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {preview.commandOrTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    </div>
  );
}

/**
 * ApprovalDock renders pending permission requests either inline as terminal
 * ActivityTimeline nodes (`variant="timeline"`) or as a fallback dock above the
 * Composer (`variant="dock"`).
 *
 * When decided locally or remotely (First-Decision-Wins), the action panel collapses
 * within 150ms and converges in-place into a single-line resolved node.
 */
export function ApprovalDock({
  approvals: propApprovals,
  variant = 'timeline',
  enableShortcuts = true,
  onResolve,
  className,
}: ApprovalDockProps) {
  const storeApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const storeItems = useSessionStore((s) => s.view.items);
  const storeResolveApproval = useSessionStore((s) => s.resolveApproval);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const activeApprovals = propApprovals ?? storeApprovals;

  // Track approvals currently undergoing the 150ms in-place convergence animation.
  const [convergingMap, setConvergingMap] = React.useState<
    Record<string, ConvergingApprovalState>
  >({});
  const prevApprovalsRef = React.useRef<readonly PendingApproval__Output[]>(activeApprovals);
  const timersRef = React.useRef<number[]>([]);

  React.useEffect(() => {
    return () => {
      for (const timer of timersRef.current) {
        window.clearTimeout(timer);
      }
      timersRef.current = [];
    };
  }, []);

  const scheduleConvergence = React.useCallback(
    (
      approval: PendingApproval__Output,
      decision: ApprovalDecisionKind | string,
      resolvedByClientId: string,
      reason?: string,
    ) => {
      const instant = resolvedMotionMode === 'off' || !isWindowVisible;
      const collapseMs = instant ? 0 : 150;

      setConvergingMap((prev) => ({
        ...prev,
        [approval.approvalId]: {
          approval,
          decision,
          resolvedByClientId,
          reason,
          phase: instant ? 'converged' : 'collapsing',
        },
      }));

      if (!instant) {
        const t1 = window.setTimeout(() => {
          setConvergingMap((prev) => {
            const existing = prev[approval.approvalId];
            if (!existing) return prev;
            return {
              ...prev,
              [approval.approvalId]: { ...existing, phase: 'converged' },
            };
          });
        }, collapseMs);
        timersRef.current.push(t1);
      }

      // If Timeline reducer already appended an authoritative ApprovalResolvedBannerItem,
      // prune our transient local convergence shell shortly after to avoid duplicate rows.
      const t2 = window.setTimeout(() => {
        setConvergingMap((prev) => {
          if (!prev[approval.approvalId]) return prev;
          const next = { ...prev };
          delete next[approval.approvalId];
          return next;
        });
      }, collapseMs + 420);
      timersRef.current.push(t2);
    },
    [resolvedMotionMode, isWindowVisible],
  );

  // Detect remote First-Decision-Wins disappearance from pendingApprovals.
  React.useEffect(() => {
    const prevList = prevApprovalsRef.current;
    prevApprovalsRef.current = activeApprovals;

    const activeIdSet = new Set(activeApprovals.map((a) => a.approvalId));
    for (const prevApproval of prevList) {
      if (activeIdSet.has(prevApproval.approvalId)) continue;
      if (convergingMap[prevApproval.approvalId]) continue;

      const resolvedBanner = [...storeItems]
        .reverse()
        .find(
          (item): item is ApprovalResolvedBannerItem =>
            item.kind === 'approval_resolved' && item.approvalId === prevApproval.approvalId,
        );

      if (resolvedBanner) {
        scheduleConvergence(
          prevApproval,
          resolvedBanner.decision,
          resolvedBanner.resolvedByClientId,
          resolvedBanner.reason,
        );
      }
    }
  }, [activeApprovals, convergingMap, scheduleConvergence, storeItems]);

  const handleDecide = React.useCallback(
    async (approval: PendingApproval__Output, decision: ApprovalDecisionKind) => {
      if (onResolve) {
        await onResolve(approval.approvalId, decision);
      } else {
        await storeResolveApproval(approval.approvalId, decision);
      }
      scheduleConvergence(approval, decision, '');
    },
    [onResolve, scheduleConvergence, storeResolveApproval],
  );

  // Keyboard shortcuts for the primary pending approval when focus is not inside a text input.
  React.useEffect(() => {
    if (!enableShortcuts || activeApprovals.length === 0) return;
    const primary = activeApprovals[0];
    if (!primary || convergingMap[primary.approvalId]) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.isContentEditable);
      if (isEditable) return;

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleDecide(primary, 'APPROVAL_DECISION_KIND_ALLOW');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void handleDecide(primary, 'APPROVAL_DECISION_KIND_DENY');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeApprovals, convergingMap, enableShortcuts, handleDecide]);

  // Merge active pending approvals + transient converging approvals without duplicates.
  const combinedList = React.useMemo(() => {
    const entries: Array<{
      approval: PendingApproval__Output;
      converging?: ConvergingApprovalState;
    }> = [];
    const seen = new Set<string>();

    for (const approval of activeApprovals) {
      seen.add(approval.approvalId);
      entries.push({
        approval,
        converging: convergingMap[approval.approvalId],
      });
    }

    for (const [approvalId, conv] of Object.entries(convergingMap)) {
      if (seen.has(approvalId)) continue;
      // If reducer already inserted the resolved item into the turn timeline and we're in timeline variant,
      // only keep the transient converging node while still collapsing (<= 150ms) so it never duplicates.
      const alreadyInTimeline = storeItems.some(
        (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
      );
      if (variant === 'timeline' && alreadyInTimeline && conv.phase === 'converged') {
        continue;
      }
      entries.push({ approval: conv.approval, converging: conv });
    }

    return entries;
  }, [activeApprovals, convergingMap, storeItems, variant]);

  if (combinedList.length === 0) return null;

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock"
        className={cn('mx-auto w-full max-w-[740px] space-y-2.5 px-6 pb-2', className)}
      >
        {combinedList.map((entry, idx) => (
          <SingleApprovalItem
            key={entry.approval.approvalId}
            approval={entry.approval}
            variant="dock"
            showConnector={false}
            isPrimaryShortcutTarget={enableShortcuts && idx === 0 && !entry.converging}
            converging={entry.converging}
            onDecide={handleDecide}
          />
        ))}
      </div>
    );
  }

  return (
    <div data-slot="approval-timeline-group" className={cn('flex flex-col', className)}>
      {combinedList.map((entry, idx) => (
        <SingleApprovalItem
          key={entry.approval.approvalId}
          approval={entry.approval}
          variant="timeline"
          showConnector={idx < combinedList.length - 1}
          isPrimaryShortcutTarget={enableShortcuts && idx === 0 && !entry.converging}
          converging={entry.converging}
          onDecide={handleDecide}
        />
      ))}
    </div>
  );
}
