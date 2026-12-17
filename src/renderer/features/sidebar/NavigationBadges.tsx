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

export function MarketBadge() {
  const untrusted = usePluginStore((s) =>
    s.plugins.some((plugin) => !plugin.trusted || plugin.state === 'untrusted'),
  );
  const updates = useMarketStore((s) => s.updates.some((u) => u.updateAvailable || u.yanked));
  if (untrusted) {
    return <Dot slot="sidebar-market-dot-untrusted" label="存在待确认信任的插件" color="bg-[var(--verdor-amber)]" />;
  }
  return updates ? <Dot slot="sidebar-market-dot-update" label="有可用的扩展更新" color="bg-primary" /> : null;
}

export function UsageBadge() {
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
      label={`${highest.displayName || highest.providerId} 额度已用 ${Math.round(highest.usedPercent)}%`}
      color={critical ? 'bg-destructive' : 'bg-[var(--verdor-amber)]'}
    />
  );
}
