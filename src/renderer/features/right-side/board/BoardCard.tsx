import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export const boardActionClass = 'inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';
export const boardRowClass = 'flex min-w-0 items-center gap-2 border-t border-border/60 py-1.5 first:border-t-0';
export const boardBadgeClass = 'shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px]';

export function BoardCard({ icon: Icon, title, aside, children }: {
  icon: LucideIcon;
  title: string;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="min-w-0 self-start rounded-xl [--radius:8px] border border-border bg-card p-2.5 text-card-foreground shadow-sm">
      <div className="mb-1.5 flex min-w-0 items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function BoardEmpty({ children }: { children: ReactNode }) {
  return <p className="py-1 text-xs text-muted-foreground">{children}</p>;
}
