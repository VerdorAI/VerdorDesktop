import * as React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { useConnectionStore } from '@/stores/connection.store';
import { cn } from '@/lib/utils';

export interface ApprovalResolvedBannerProps {
  item: ApprovalResolvedBannerItem;
  /** Optional command / tool summary shown alongside the verdict. */
  targetLabel?: string;
  /**
   * 'timeline' renders as an inline ActivityTimeline row with the left 1px hairline;
   * 'banner' renders as a standalone restrained single-line convergence strip.
   */
  variant?: 'timeline' | 'banner';
  /** Whether to draw the vertical 1px connector below the icon (timeline variant only). */
  showConnector?: boolean;
  className?: string;
}

export function isApprovalAllowed(decision: string | number | undefined): boolean {
  return (
    decision === 'APPROVAL_DECISION_KIND_ALLOW' ||
    decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS' ||
    decision === 1 ||
    decision === 2
  );
}

export function isApprovalAlwaysAllowed(decision: string | number | undefined): boolean {
  return decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS' || decision === 2;
}

export function formatClientLabel(clientId: string, localClientId?: string): {
  label: string;
  isLocal: boolean;
} {
  const trimmed = (clientId || '').trim();
  if (!trimmed || (localClientId && trimmed === localClientId)) {
    return { label: '本端', isLocal: true };
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('cli')) {
    return { label: 'ZephyrCLI', isLocal: false };
  }
  if (lower.includes('mobile') || lower.includes('ios') || lower.includes('android') || lower.includes('ohos')) {
    return { label: 'ZephyrMobile', isLocal: false };
  }
  if (lower.includes('web')) {
    return { label: 'ZephyrWeb', isLocal: false };
  }
  if (lower.includes('desktop')) {
    return { label: '其他桌面端', isLocal: false };
  }
  return { label: trimmed, isLocal: false };
}

export function buildApprovalVerdictLabel(
  decision: string | number | undefined,
  resolvedByClientId: string,
  localClientId?: string,
): {
  verb: string;
  allowed: boolean;
  isRemote: boolean;
  clientTag: string | null;
} {
  const allowed = isApprovalAllowed(decision);
  const always = isApprovalAlwaysAllowed(decision);
  const { label, isLocal } = formatClientLabel(resolvedByClientId, localClientId);

  if (!isLocal) {
    return {
      verb: allowed ? `已由 ${label} 批准` : `已由 ${label} 拒绝`,
      allowed,
      isRemote: true,
      clientTag: resolvedByClientId || null,
    };
  }

  return {
    verb: allowed ? (always ? '已始终允许' : '已允许') : '已拒绝',
    allowed,
    isRemote: false,
    clientTag: null,
  };
}

/**
 * Restrained single-line converged node for First-Decision-Wins approval outcomes
 * (both local verdicts and remote arbitrations from CLI / Mobile / Web).
 */
export const ApprovalResolvedBanner = React.memo(function ApprovalResolvedBanner({
  item,
  targetLabel,
  variant = 'timeline',
  showConnector = false,
  className,
}: ApprovalResolvedBannerProps) {
  const localClientId = useConnectionStore((s) => s.connection.clientId);
  const verdict = buildApprovalVerdictLabel(
    item.decision,
    item.resolvedByClientId,
    localClientId,
  );

  const iconNode = verdict.allowed ? (
    verdict.isRemote ? (
      <ShieldCheck className="size-3.5 text-primary" strokeWidth={1.75} />
    ) : (
      <Check className="size-3.5 text-primary" strokeWidth={1.75} />
    )
  ) : (
    <X className="size-3.5 text-destructive" strokeWidth={1.75} />
  );

  const detailText =
    targetLabel ||
    item.reason ||
    (verdict.clientTag ? `仲裁端 ${verdict.clientTag}` : item.toolCallId);

  if (variant === 'banner') {
    return (
      <div
        role="status"
        data-slot="approval-resolved-banner"
        data-approval-id={item.approvalId}
        className={cn(
          'flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-[12.5px] text-muted-foreground',
          className,
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {iconNode}
        </span>
        <span className="shrink-0 font-medium text-foreground">{verdict.verb}</span>
        {detailText ? (
          <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">
            {detailText}
          </span>
        ) : null}
        {verdict.isRemote && verdict.clientTag && detailText !== `仲裁端 ${verdict.clientTag}` ? (
          <span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground/80">
            ({verdict.clientTag})
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="listitem"
      data-slot="approval-resolved-node"
      data-approval-id={item.approvalId}
      className={cn('flex gap-3', className)}
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div
          className="mt-[3px] flex size-5 items-center justify-center"
          aria-hidden="true"
        >
          {iconNode}
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>

      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px]">
          <span className="font-medium text-foreground">{verdict.verb}</span>
          {detailText ? (
            <span className="truncate font-mono text-[12.5px] text-muted-foreground">
              {detailText}
            </span>
          ) : null}
          {verdict.isRemote && verdict.clientTag && detailText !== `仲裁端 ${verdict.clientTag}` ? (
            <span className="font-mono text-[11.5px] text-muted-foreground/75">
              ({verdict.clientTag})
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
});
