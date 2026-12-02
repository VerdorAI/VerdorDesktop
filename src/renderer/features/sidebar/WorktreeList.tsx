import * as React from 'react';
import { GitBranch } from 'lucide-react';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface WorktreeListProps {
  /** Called when the user selects a worktree item (typically opens Inspector Worktree tab). */
  onSelectWorktree?: (worktreePath: string) => void;
  /** Maximum items to show inline before truncating (default 4). */
  maxItems?: number;
  className?: string;
}

/**
 * Compact sidebar worktree preview list synced with `workspace.store`.
 */
export const WorktreeList: React.FC<WorktreeListProps> = ({
  onSelectWorktree,
  maxItems = 4,
  className,
}) => {
  const worktrees = useWorkspaceStore((s) => s.worktrees);

  if (worktrees.length === 0) {
    return null;
  }

  const visible = worktrees.slice(0, maxItems);
  const remaining = worktrees.length - visible.length;

  return (
    <div className={cn('space-y-0.5', className)} role="list" aria-label="工作区 Worktree 列表">
      {visible.map((wt) => {
        const label = wt.branch || extractProjectName(wt.path);
        return (
          <button
            key={wt.path}
            type="button"
            role="listitem"
            onClick={() => onSelectWorktree?.(wt.path)}
            title={`${wt.path}${wt.dirty ? ' · 有未提交改动' : ' · 洁净'}`}
            className="flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12.5px] text-sidebar-foreground tx-fast cursor-pointer hover:bg-sidebar-accent/70 hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <GitBranch className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="truncate font-mono text-[12px]">{label}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {wt.isMain ? (
                <span className="text-[11px] text-muted-foreground">主区</span>
              ) : null}
              {wt.dirty ? (
                <span
                  className="size-1.5 rounded-full bg-amber"
                  title="存在未提交改动"
                  aria-label="存在未提交改动"
                />
              ) : null}
            </span>
          </button>
        );
      })}
      {remaining > 0 ? (
        <div className="px-2 py-0.5 text-[11px] text-muted-foreground tabular">
          还有 {remaining} 个 Worktree…
        </div>
      ) : null}
    </div>
  );
};
WorktreeList.displayName = 'WorktreeList';
