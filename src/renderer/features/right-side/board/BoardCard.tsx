import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

export const boardActionClass =
  'inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-45';

export const boardRowClass =
  'flex min-w-0 items-center gap-2 py-2 first:pt-1.5 last:pb-1.5';

export const boardBadgeClass =
  'shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground';

/** 实况看板单区块/单卡片外容器：内嵌态采用无边框内缩发丝分隔，悬浮态采用独立圆角裸浮卡片。 */
export function BoardCard({
  icon: Icon,
  title,
  aside,
  badge,
  liveTone,
  embedded = false,
  overlay = false,
  collapsible = false,
  open = true,
  onToggle,
  ariaLabel,
  overflowVisible = false,
  dataSlot,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  aside?: ReactNode;
  badge?: ReactNode;
  liveTone?: 'primary' | 'amber' | null;
  embedded?: boolean;
  overlay?: boolean;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  ariaLabel?: string;
  overflowVisible?: boolean;
  dataSlot?: string;
  children?: ReactNode;
}) {
  const surfaceClass = embedded
    ? [
        'relative min-w-0 bg-transparent text-card-foreground',
        'after:mx-4 after:my-1 after:block after:h-px after:bg-border/55 after:content-[""]',
      ].join(' ')
    : [
        'relative min-w-0 rounded-xl border border-border text-card-foreground',
        overlay
          ? 'bg-card/95 shadow-[var(--shadow-float-panel)] backdrop-blur-md'
          : 'bg-card shadow-sm',
        overflowVisible ? 'overflow-visible' : 'overflow-hidden',
      ].join(' ');

  const liveDot =
    liveTone === 'amber' ? (
      <span className="size-1.5 shrink-0 rounded-full bg-amber animate-pulse" aria-hidden="true" />
    ) : liveTone === 'primary' ? (
      <span className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse" aria-hidden="true" />
    ) : null;

  return (
    <section
      data-slot={dataSlot}
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      className={`@container ${surfaceClass}`}
    >
      <div className={overflowVisible && !embedded ? 'overflow-hidden rounded-[inherit]' : undefined}>
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={ariaLabel ?? (open ? `收起${title}` : `展开${title}`)}
            onClick={onToggle}
            className={
              embedded
                ? 'mx-2 my-0.5 flex w-[calc(100%-1rem)] items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 hover:bg-accent/55 focus-visible:outline-2 focus-visible:outline-primary'
                : 'flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-accent/45 focus-visible:outline-2 focus-visible:outline-primary'
            }
          >
            <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground">
              {Icon ? <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" /> : null}
              <span className="truncate">{title}</span>
              {liveDot}
              {badge}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
              {aside}
              <ChevronDown
                className={`size-3.5 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </span>
          </button>
        ) : (
          <div
            className={
              embedded
                ? 'flex min-w-0 items-center justify-between gap-2 px-4 pt-3 pb-1.5'
                : 'flex min-w-0 items-center justify-between gap-2 px-3.5 pt-3 pb-1.5'
            }
          >
            <div className="flex min-w-0 items-center gap-2">
              {Icon ? (
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
              ) : null}
              <h3 className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                {title}
              </h3>
              {liveDot}
              {badge}
            </div>
            {aside ? <div className="flex shrink-0 items-center gap-1">{aside}</div> : null}
          </div>
        )}

        {(!collapsible || open) && children ? (
          <div
            className={
              collapsible
                ? embedded
                  ? 'px-2 pb-1.5'
                  : 'border-t border-border/70 px-3.5 py-1.5'
                : embedded
                  ? 'px-4 pb-3'
                  : 'px-3.5 pb-3'
            }
          >
            {children}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** 实况看板温和空态提示行。 */
export function BoardEmpty({ children }: { children: ReactNode }) {
  return <p className="px-1 py-1.5 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}
