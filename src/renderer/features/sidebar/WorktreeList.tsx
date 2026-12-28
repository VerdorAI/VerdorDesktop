/**
 * `[Renderer]` 侧边栏紧凑型 Git Worktree 预览列表（同步 `useWorkspaceStore`，对应 `design/0016`）。
 */

import * as React from 'react';
import { GitBranch } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link WorktreeList} 组件属性。
 */
export interface WorktreeListProps {
  /** 用户点击某个 Worktree 条目时的回调，传入该工作树路径（常用于打开检查器 Worktree 标签）。 */
  onSelectWorktree?: (worktreePath: string) => void;

  /**
   * 列表内联展示的最大条目数，超出部分以汇总文案提示。
   *
   * @defaultValue 4
   */
  maxItems?: number;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 与 `workspaceStore` 同步的紧凑型侧边栏 Git Worktree 预览列表。
 *
 * @remarks
 * 当当前工作区不存在任何 Worktree 信息时返回 `null`；列表使用 `role="list"` / `role="listitem"` 语义，
 * 并在存在未提交修改的条目前附加琥珀色状态圆点提示。
 *
 * @param props - 组件属性 {@link WorktreeListProps}
 * @returns Worktree 列表容器；为空时返回 `null`
 */
export const WorktreeList: React.FC<WorktreeListProps> = ({
  onSelectWorktree,
  maxItems = 4,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const worktrees = useWorkspaceStore((s) => s.worktrees);

  if (worktrees.length === 0) {
    return null;
  }

  const visible = worktrees.slice(0, maxItems);
  const remaining = worktrees.length - visible.length;

  return (
    <div
      className={cn('space-y-0.5', className)}
      role="list"
      aria-label={t('sidebar.worktree.listAria')}
    >
      {visible.map((wt) => {
        const label = wt.branch || extractProjectName(wt.path);
        return (
          <button
            key={wt.path}
            type="button"
            role="listitem"
            onClick={() => onSelectWorktree?.(wt.path)}
            title={`${wt.path}${wt.dirty ? t('sidebar.worktree.dirtySuffix') : t('sidebar.worktree.cleanSuffix')}`}
            className="flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12.5px] text-sidebar-foreground tx-fast cursor-pointer hover:bg-sidebar-accent/70 hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <GitBranch className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="truncate font-mono text-[12px]">{label}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {wt.isMain ? (
                <span className="text-[11px] text-muted-foreground">
                  {t('sidebar.worktree.mainDir')}
                </span>
              ) : null}
              {wt.dirty ? (
                <span
                  className="size-1.5 rounded-full bg-amber"
                  title={t('sidebar.worktree.hasUncommittedChanges')}
                  aria-label={t('sidebar.worktree.hasUncommittedChanges')}
                />
              ) : null}
            </span>
          </button>
        );
      })}
      {remaining > 0 ? (
        <div className="px-2 py-0.5 text-[11px] text-muted-foreground tabular">
          {t('sidebar.worktree.moreCount', { count: remaining })}
        </div>
      ) : null}
    </div>
  );
};
WorktreeList.displayName = 'WorktreeList';
