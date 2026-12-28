/**
 * `[Renderer]` 实况看板静音轴线双行条目原语（{@link BoardRecord}）与活动状态行组件（{@link BoardActivity}）。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`spec/0008` 与 `spec/0015`；
 * 统一承载子代理、后台监视器、定时任务与终端条目的双行布局、语义状态微标及左侧悬停详情卡。
 */

import type { ReactNode } from 'react';
import type { LiveSubAgentItem } from '@/entities/live-overview';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';

// ==============================
// 导出状态类型
// ==============================

/** 看板活动行支持的语义状态集合（兼容子代理状态、后台定时等待态与未知收敛态）。 */
export type BoardActivityStatus = LiveSubAgentItem['status'] | 'scheduled' | 'unknown';

// ==============================
// 私有语义色阶映射
// ==============================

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
  primary: 'bg-emphasis',
  lapis: 'bg-lapis',
  amber: 'bg-amber',
  destructive: 'bg-destructive',
  muted: 'bg-muted-foreground/75',
};

const tags = {
  primary: 'bg-emphasis/10 text-emphasis',
  lapis: 'bg-lapis/10 text-lapis',
  amber: 'bg-amber/10 text-amber',
  destructive: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
};

// ==============================
// 导出条目容器样式与行组件
// ==============================

/** 静音轴线双行条目容器样式（`design/0011 v2`：去 `24×24` 灰方框，线性图标直贴左轴）。 */
export const recordClass =
  'group/record relative flex w-full min-w-0 min-h-[48px] items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent/45 focus-within:bg-accent/45';

/**
 * `[Renderer]` 实况看板静音轴线双行条目布局原语（Linear Quiet Left-Axis）。
 */
export function BoardRecord({
  icon,
  title,
  badge,
  subtitle,
  tail,
}: {
  icon: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  subtitle: ReactNode;
  tail?: ReactNode;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className="mt-[2px] inline-flex size-[18px] shrink-0 items-center justify-center text-muted-foreground/85"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-[19px] text-foreground">
            {title}
          </span>
          {badge}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{subtitle}</span>
          {tail}
        </span>
      </span>
    </>
  );
}

/**
 * `[Renderer]` 带 `spec/0015` `4px` 方形微点状态标与 `0015 v2` 无头悬停详情卡的标准活动行。
 */
export function BoardActivity({
  session,
  status,
  label,
  title,
  subtitle,
  time,
  icon,
  detail,
  footer,
  actions,
  badge,
  onOpen,
  slot,
  openLabel,
}: {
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
      <BoardRecord
        icon={icon}
        title={
          onOpen ? (
            <button
              type="button"
              data-slot={slot}
              onClick={onOpen}
              className="block w-full cursor-pointer truncate text-left after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-primary"
            >
              {openLabel && <span className="sr-only">{openLabel} </span>}
              {title}
            </button>
          ) : (
            title
          )
        }
        subtitle={subtitle}
        badge={
          <>
            {badge}
            <span
              data-slot="subagent-status-badge"
              className={`inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-[1px] text-[10.5px] font-medium leading-[17px] ${tags[tone]}`}
            >
              <span aria-hidden="true" className={`size-[5px] shrink-0 rounded-full ${dots[tone]}`} />
              <span>{label}</span>
            </span>
          </>
        }
        tail={
          <>
            {actions && <span className="relative z-[1] flex shrink-0 items-center gap-1">{actions}</span>}
            {time && <span className="shrink-0 font-mono text-[11px] tabular-nums">{time}</span>}
          </>
        }
      />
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
    return (
      <SessionDetailHoverCard
        side="left"
        taskMeta={subtitle}
        session={session}
        displayTitle={session.title || title}
        indicator={indicator}
        statusOverride={statusMeta}
      >
        {row}
      </SessionDetailHoverCard>
    );
  }
  return (
    <SessionDetailHoverCard
      side="left"
      displayTitle={title}
      activity={{
        status: statusMeta,
        time,
        detail: detail || subtitle,
        footer,
      }}
    >
      {row}
    </SessionDetailHoverCard>
  );
}
