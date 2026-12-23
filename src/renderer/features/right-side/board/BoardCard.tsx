import { useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, GripVertical, type LucideIcon } from 'lucide-react';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

export const boardActionClass =
  'inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-45';

export const boardRowClass = 'flex min-w-0 items-center gap-2 py-2 first:pt-1.5 last:pb-1.5';
export const boardBadgeClass =
  'shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground';

interface BoardCardProps {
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
}

/** 看板活动分区（design/0011）：折叠触发器与可点击的端口、操作徽标互为兄弟节点。 */
export function BoardCard({
  icon: Icon, title, aside, badge, liveTone, embedded, overlay, collapsible,
  open = true, onToggle, ariaLabel, dataSlot, children,
}: BoardCardProps) {
  const { t } = useAppTranslation('rightSide');
  const expanded = !collapsible || open;
  return (
    <section
      data-slot={dataSlot}
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      className={cn(
        '@container relative min-w-0 text-card-foreground',
        embedded ? 'px-2 py-1' : 'rounded-lg border border-border p-[3px]',
        !embedded && (overlay ? 'bg-card/98 shadow-[var(--shadow-float-panel)]' : 'bg-card shadow-sm'),
      )}
    >
      <div
        data-board-header=""
        className={cn(
          'group/header relative flex h-10 min-w-0 items-center gap-2 transition-colors duration-150 hover:bg-accent/55 focus-within:bg-accent/55',
          embedded ? 'rounded-md px-2' : 'rounded-sm px-3',
        )}
      >
        {collapsible && (
          <button
            type="button"
            data-board-toggle=""
            aria-expanded={expanded}
            aria-label={ariaLabel ?? (open ? t('board.collapseCard', { title }) : t('board.expandCard', { title }))}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            onClick={onToggle}
            className="absolute inset-0 touch-none cursor-grab rounded-[inherit] focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
          />
        )}
        {Icon && <Icon className="pointer-events-none size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <h3 className="pointer-events-none shrink-0 text-[13px] font-medium text-foreground">{title}</h3>
        {collapsible && <ChevronDown className={cn('pointer-events-none size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none', expanded && 'rotate-180')} aria-hidden />}
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{aside}</span>
        <span className="ml-auto inline-flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
          {liveTone && <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', liveTone === 'amber' ? 'bg-amber' : 'bg-primary')} />}
          {badge && <span className="relative inline-flex min-w-0 items-center">{badge}</span>}
        </span>
        {collapsible && <GripVertical aria-hidden className="pointer-events-none size-4 shrink-0 text-muted-foreground/55 group-hover/header:text-foreground" />}
      </div>
      <VelvetCollapse open={expanded} lazyMount>
        <div inert={!expanded} className="min-w-0 px-1 pb-1">{children}</div>
      </VelvetCollapse>
    </section>
  );
}

/** 智能体、终端与状态共用的二级折叠区。首次展开前不挂载历史行及其预览组件。 */
export function BoardCompleted({ count, children }: { count: number; children: ReactNode }) {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = useState(false);
  if (!count) return null;
  return (
    <div data-slot="board-completed">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <CheckCircle2 className="size-3.5" aria-hidden />{t('board.completedSection')}
        <span className="font-mono text-[11px] tabular-nums">{count}</span>
        <ChevronDown className={cn('ml-auto size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
      </button>
      <VelvetCollapse open={open} lazyMount>
        <div inert={!open}>{children}</div>
      </VelvetCollapse>
    </div>
  );
}

/** 独立展示时使用的空态；看板聚合层不挂载空分区。 */
export function BoardEmpty({ children }: { children: ReactNode }) {
  return <p className="px-1 py-1.5 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}
