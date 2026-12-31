/**
 * `[Renderer]` 主项目新建独立工作目录发现通知轻条与顶栏紧凑提示（`design/0105`）。
 *
 * @remarks
 * - 仅在当前会话项目存在未挂载且未被忽略的新发现候选时呈现；
 * - 支持 `'compact'`（顶栏挂载胶囊旁紧凑提示，多条时经 `@base-ui/react/popover` 展开列表）与
 *   `'inline'`（浮层内或独立列表条）两种布局形态；
 * - 提供「一键挂入」原子挂载入口与「忽略」隐藏操作，严守语义 Token 与零 `transition-all`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { ChevronDown, GitBranch, Loader2, Plus, X } from 'lucide-react';
import type { DiscoveredWorktreeItem__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { formatShortDisplayPath } from './ProjectCommandPopoverBody';

// ==============================
// 导出属性契约
// ==============================

/**
 * {@link WorktreeDiscoveredBanner} 组件输入属性。
 */
export interface WorktreeDiscoveredBannerProps {
  /** 当前虚拟项目 ID。 */
  readonly projectId: string;
  /** 待展示的新发现独立工作目录候选列表。 */
  readonly candidates: readonly DiscoveredWorktreeItem__Output[];
  /** 当前正在执行一键挂入的候选工作目录路径（防重入）。 */
  readonly attachingPath?: string | null;
  /** 点击「一键挂入」回调。 */
  readonly onAttach: (item: DiscoveredWorktreeItem__Output) => Promise<void> | void;
  /** 点击「忽略」回调。 */
  readonly onDismiss: (item: DiscoveredWorktreeItem__Output) => void;
  /** 呈现形态：`'inline'`（列表卡片，默认）或 `'compact'`（顶栏单行紧凑微条）。 */
  readonly variant?: 'inline' | 'compact';
  /** 可选附加根容器类名。 */
  readonly className?: string;
}

// ==============================
// 私有候选列表渲染辅助
// ==============================

interface CandidateListProps {
  readonly candidates: readonly DiscoveredWorktreeItem__Output[];
  readonly attachingPath?: string | null;
  readonly onAttach: (item: DiscoveredWorktreeItem__Output) => Promise<void> | void;
  readonly onDismiss: (item: DiscoveredWorktreeItem__Output) => void;
}

const DiscoveredCandidateRows: React.FC<CandidateListProps> = ({
  candidates,
  attachingPath,
  onAttach,
  onDismiss,
}) => {
  const { t } = useAppTranslation('projects');

  return (
    <ul className="space-y-1">
      {candidates.map((item) => {
        const isAttaching = Boolean(attachingPath && attachingPath === item.worktreePath);
        const anyBusy = Boolean(attachingPath);
        const branchLabel = item.branch || formatShortDisplayPath(item.worktreePath);
        const shortPath = formatShortDisplayPath(item.worktreePath);

        return (
          <li
            key={item.worktreePath}
            data-slot="worktree-discovered-item"
            className="flex items-center justify-between gap-2 rounded-md bg-background/75 px-2 py-1.5"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <GitBranch
                  className="size-3 shrink-0 text-emphasis"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
                  {branchLabel}
                </span>
                {item.repoDisplayName ? (
                  <span className="truncate text-[10.5px] text-muted-foreground">
                    · {item.repoDisplayName}
                  </span>
                ) : null}
              </div>
              <div
                title={item.worktreePath}
                className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground"
              >
                {shortPath}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-slot="worktree-discovered-attach-btn"
                disabled={anyBusy}
                onClick={() => void onAttach(item)}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-sm bg-emphasis/14 px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/22 disabled:pointer-events-none disabled:opacity-50"
              >
                {isAttaching ? (
                  <Loader2 className="size-3 spin-slow" strokeWidth={1.8} />
                ) : (
                  <Plus className="size-3" strokeWidth={2} />
                )}
                <span>
                  {isAttaching
                    ? t('worktreeDiscovery.attaching')
                    : t('worktreeDiscovery.attachOneClick')}
                </span>
              </button>
              <button
                type="button"
                data-slot="worktree-discovered-dismiss-btn"
                disabled={isAttaching}
                onClick={() => onDismiss(item)}
                className="inline-flex h-6 shrink-0 items-center rounded-sm px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
              >
                {t('worktreeDiscovery.dismiss')}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 克制展示主项目新发现独立工作目录并支持一键挂入或忽略的轻提示条。
 */
export const WorktreeDiscoveredBanner: React.FC<WorktreeDiscoveredBannerProps> = ({
  projectId,
  candidates,
  attachingPath = null,
  onAttach,
  onDismiss,
  variant = 'inline',
  className,
}) => {
  const { t } = useAppTranslation('projects');
  const [popoverOpen, setPopoverOpen] = React.useState(false);

  if (!projectId || candidates.length === 0) {
    return null;
  }

  const first = candidates[0]!;
  const headerTitle =
    candidates.length === 1
      ? t('worktreeDiscovery.bannerTitle', {
          repo: first.repoDisplayName || formatShortDisplayPath(first.worktreePath),
        })
      : t('worktreeDiscovery.bannerMultiTitle', { count: candidates.length });

  if (variant === 'compact') {
    if (candidates.length === 1) {
      const isAttaching = Boolean(attachingPath && attachingPath === first.worktreePath);
      const branchLabel = first.branch || formatShortDisplayPath(first.worktreePath);
      return (
        <div
          role="status"
          data-slot="worktree-discovered-banner"
          data-variant="compact"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className={cn(
            'inline-flex h-7 max-w-[300px] shrink-0 items-center gap-1.5 rounded-full border border-emphasis/30 bg-emphasis/8 pl-2 pr-1 text-[11.5px] text-foreground select-none',
            className,
          )}
        >
          <GitBranch className="size-3 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
          <span
            title={`${headerTitle}\n${first.worktreePath}`}
            className="min-w-0 truncate font-mono text-[11px] font-medium"
          >
            {branchLabel}
          </span>
          <button
            type="button"
            data-slot="worktree-discovered-attach-btn"
            disabled={Boolean(attachingPath)}
            onClick={() => void onAttach(first)}
            className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full bg-emphasis/16 px-2 text-[10.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/24 disabled:pointer-events-none disabled:opacity-50"
          >
            {isAttaching ? (
              <Loader2 className="size-2.5 spin-slow" strokeWidth={2} />
            ) : (
              <Plus className="size-2.5" strokeWidth={2.2} />
            )}
            <span>
              {isAttaching
                ? t('worktreeDiscovery.attaching')
                : t('worktreeDiscovery.attachOneClick')}
            </span>
          </button>
          <button
            type="button"
            data-slot="worktree-discovered-dismiss-btn"
            disabled={isAttaching}
            aria-label={t('worktreeDiscovery.dismiss')}
            title={t('worktreeDiscovery.dismiss')}
            onClick={() => onDismiss(first)}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="size-3" strokeWidth={1.85} />
          </button>
        </div>
      );
    }

    return (
      <div
        data-slot="worktree-discovered-banner"
        data-variant="compact"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        className={cn('relative inline-flex shrink-0 items-center select-none', className)}
      >
        <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
          <Popover.Trigger
            type="button"
            data-slot="worktree-discovered-multi-trigger"
            className="inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-full border border-emphasis/30 bg-emphasis/8 px-2.5 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/15"
          >
            <GitBranch className="size-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span className="truncate">{headerTitle}</span>
            <ChevronDown
              className={cn(
                'size-3 shrink-0 transition-transform duration-150',
                popoverOpen && 'rotate-180',
              )}
              strokeWidth={1.8}
            />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="start"
              sideOffset={6}
              collisionPadding={12}
              className="z-[var(--z-popover)]"
            >
              <Popover.Popup
                data-slot="worktree-discovered-popover"
                className="popover-glass w-[min(360px,calc(100vw-24px))] space-y-2 rounded-xl border border-[var(--popover-border)] p-2.5 text-[12px] text-popover-foreground outline-none select-none"
              >
                <div className="flex items-center gap-1.5 px-0.5 text-[11.5px] font-medium text-foreground">
                  <GitBranch className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} />
                  <span className="truncate">{headerTitle}</span>
                </div>
                <DiscoveredCandidateRows
                  candidates={candidates}
                  attachingPath={attachingPath}
                  onAttach={onAttach}
                  onDismiss={onDismiss}
                />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-slot="worktree-discovered-banner"
      data-variant="inline"
      className={cn(
        'space-y-2 rounded-lg border border-emphasis/25 bg-emphasis/6 p-2.5 text-[12px] text-foreground select-none',
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-foreground">
        <GitBranch className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate">{headerTitle}</span>
      </div>
      <DiscoveredCandidateRows
        candidates={candidates}
        attachingPath={attachingPath}
        onAttach={onAttach}
        onDismiss={onDismiss}
      />
    </div>
  );
};
WorktreeDiscoveredBanner.displayName = 'WorktreeDiscoveredBanner';
