import { hasArtifactsV1Capability } from '@shared/types/artifact';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArtifactStore } from '@/stores/artifact.store';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUsageStore } from '@/stores/usage.store';
import { cn } from '@/lib/utils';

function Dot({ slot, label, color }: { slot: string; label: string; color: string }) {
  return (
    <span
      data-slot={slot}
      aria-label={label}
      title={label}
      className={cn('size-[7px] shrink-0 rounded-full', color)}
    />
  );
}

export function ArtifactsBadge() {
  const { t } = useAppTranslation('nav');
  const supported = useConnectionStore((s) =>
    hasArtifactsV1Capability(s.connection.handshake?.capabilities),
  );
  const hasUnread = useArtifactStore((s) =>
    !s.unimplemented &&
    s.artifacts.some((item) => item.deletedUnixMs <= 0 && item.headVersion > item.seenVersion),
  );
  if (!supported || !hasUnread) return null;
  return (
    <Dot
      slot="sidebar-artifacts-dot-unread"
      label={t('sidebar.badges.unreadArtifacts')}
      color="bg-primary"
    />
  );
}

export function MarketBadge() {
  const { t } = useAppTranslation('nav');
  const pluginsEnabled = usePluginStore((s) => s.pluginsEnabled);
  const untrusted = usePluginStore((s) =>
    s.plugins.some(
      (plugin) =>
        !plugin.trusted ||
        plugin.state === 'untrusted' ||
        plugin.discoveryApprovalState === 'needs_approval',
    ),
  );
  const marketplaceSummary = useConnectionStore((s) => {
    const targetId =
      resolvePreferredTargetNodeId(s) || s.focusedNodeId || s.activeNodeId || '';
    const summary =
      (targetId ? s.configSummaryByNode[targetId] : null) ?? s.configSummary;
    return summary?.marketplace ?? null;
  });
  const updates = useMarketStore((s) => s.updates.some((u) => u.updateAvailable || u.yanked));

  const effectiveEnabled = marketplaceSummary?.pluginsEnabled ?? pluginsEnabled;
  if (!effectiveEnabled) {
    return null;
  }

  const hasPendingApprovals =
    untrusted || (marketplaceSummary?.liveMetrics.pendingApprovals ?? 0) > 0;
  if (hasPendingApprovals) {
    return (
      <Dot
        slot="sidebar-market-dot-untrusted"
        label={t('sidebar.badges.untrustedPlugins')}
        color="bg-[var(--verdor-amber)]"
      />
    );
  }
  return updates ? (
    <Dot
      slot="sidebar-market-dot-update"
      label={t('sidebar.badges.extensionUpdates')}
      color="bg-primary"
    />
  ) : null;
}

export function UsageBadge() {
  const { t } = useAppTranslation('nav');
  const highest = useUsageStore(({ unsupportedByOldDaemon, quotaAlertsByProvider }) => {
    if (unsupportedByOldDaemon) return null;
    let result: (typeof quotaAlertsByProvider)[string] | null = null;
    for (const alert of Object.values(quotaAlertsByProvider)) {
      if (alert.level !== 'warning' && alert.level !== 'critical') continue;
      if (
        !result ||
        (alert.level === 'critical' && result.level !== 'critical') ||
        (alert.level === result.level && alert.usedPercent > result.usedPercent)
      ) result = alert;
    }
    return result;
  });
  if (!highest) return null;
  const critical = highest.level === 'critical';
  return (
    <Dot
      slot={critical ? 'sidebar-usage-dot-critical' : 'sidebar-usage-dot-warning'}
      label={t('sidebar.badges.quotaUsed', {
        name: highest.displayName || highest.providerId,
        percent: Math.round(highest.usedPercent),
      })}
      color={critical ? 'bg-destructive' : 'bg-[var(--verdor-amber)]'}
    />
  );
}
