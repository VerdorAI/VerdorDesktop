import type { ReactNode } from 'react';
import type { LiveSubAgentItem } from '@/entities/live-overview';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';

/** 看板活动行支持的语义状态集合（兼容子代理状态、后台定时等待态与未知收敛态）。 */
export type BoardActivityStatus = LiveSubAgentItem['status'] | 'scheduled' | 'unknown';

const tones = {
  running: 'primary',
  scheduled: 'lapis',
  approval: 'amber',
  failed: 'destructive',
  done: 'muted',
  cancelled: 'muted',
  unknown: 'muted',
} as const;
const dots = {
  primary: 'bg-primary',
  lapis: 'bg-lapis',
  amber: 'bg-amber',
  destructive: 'bg-destructive',
  muted: 'bg-muted-foreground',
};
const tags = {
  primary: 'bg-emphasis/10 text-emphasis',
  lapis: 'bg-lapis/10 text-lapis',
  amber: 'bg-amber/10 text-amber',
  destructive: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
};

export const recordClass = 'relative flex w-full min-w-0 min-h-[52px] items-start gap-1.5 rounded-md px-1.5 py-[7px] text-left transition-colors duration-150 hover:bg-accent/45 focus-within:bg-accent/45 @[331px]:gap-[9px] @[331px]:px-[11px]';

export function BoardRecord({ icon, title, badge, subtitle, tail }: {
  icon: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  subtitle: ReactNode;
  tail?: ReactNode;
}) {
  return <>
    <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-muted/70 text-muted-foreground">{icon}</span>
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-[19px] text-foreground">{title}</span>
        {badge}
      </span>
      <span className="mt-1 flex items-center gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{subtitle}</span>
        {tail}
      </span>
    </span>
  </>;
}

export function BoardActivity({ session, status, label, title, subtitle, time, icon, detail, footer, actions, badge, onOpen, slot, openLabel }: {
  session?: LiveSubAgentItem['session'];
  status: BoardActivityStatus;
  label: string;
  title: string;
  subtitle: string;
  time?: string;
  icon: ReactNode;
  detail?: string;
  footer?: string;
  actions?: ReactNode;
  badge?: ReactNode;
  onOpen?: () => void;
  slot?: string;
  openLabel?: string;
}) {
  const tone = tones[status];
  const row = (
    <div className={recordClass}>
      <BoardRecord icon={icon} title={onOpen ? (
        <button type="button" data-slot={slot} onClick={onOpen}
          className="block w-full cursor-pointer truncate text-left after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-primary">
          {openLabel && <span className="sr-only">{openLabel} </span>}{title}
        </button>
      ) : title} subtitle={subtitle} badge={<>
        {badge}
        <span data-slot="subagent-status-badge" className={`shrink-0 rounded px-1.5 text-[11px] leading-[19px] ${tags[tone]}`}>{label}</span>
      </>} tail={<>
        {actions && <span className="relative flex shrink-0 items-center gap-1">{actions}</span>}
        {time && <span className="shrink-0 font-mono text-[11px] tabular-nums">{time}</span>}
      </>} />
    </div>
  );
  const statusMeta = { label, tone, dotClassName: dots[tone] };
  if (session) {
    const indicator =
      status === 'approval'
        ? 'approval_needed'
        : status === 'running' || status === 'failed'
          ? status
          : 'idle';
    return <SessionDetailHoverCard side="left" taskMeta={subtitle} session={session} displayTitle={session.title || title} indicator={indicator} statusOverride={statusMeta}>{row}</SessionDetailHoverCard>;
  }
  return <SessionDetailHoverCard side="left" displayTitle={title} activity={{
    status: statusMeta, time, detail: detail || subtitle, footer,
  }}>{row}</SessionDetailHoverCard>;
}
