/**
 * `[Renderer]` 挂载目录面板内的独立工作目录发现清单（无框单表面轻分组，`design/0105` · `spec/0008`）。
 *
 * @remarks
 * - 仅在挂载目录弹出层中呈现，彻底去除冗余外框盒套娃与蓝底警示墙；
 * - 支持多候选默认折叠为单行克制摘要，点击展开扁平命令式列表，行内提供安静的「+ 挂入」与悬停浮现「×」忽略；
 * - 严守 100% 语义 Token、零 `transition-all` 与 `spec/0007` L0–L2 文案规范。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronRight, GitBranch, Loader2, Plus, X } from 'lucide-react';
import type { DiscoveredWorktreeItem__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  EASE_OUT_EXPO,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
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
  /** 是否允许折叠为单行摘要（默认 `false`）。 */
  readonly collapsible?: boolean;
  /** 当 `collapsible` 为真时的初始展开态（默认单条展开、多条折叠）。 */
  readonly defaultExpanded?: boolean;
  /** 可选附加根容器类名。 */
  readonly className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 挂载目录浮层内的无框独立工作目录发现分组组件。
 */
export const WorktreeDiscoveredBanner: React.FC<WorktreeDiscoveredBannerProps> = ({
  projectId,
  candidates,
  attachingPath = null,
  onAttach,
  onDismiss,
  collapsible = false,
  defaultExpanded,
  className,
}) => {
  const { t } = useAppTranslation('projects');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const [expanded, setExpanded] = React.useState(
    () => defaultExpanded ?? (!collapsible || candidates.length <= 1),
  );

  if (!projectId || candidates.length === 0) {
    return null;
  }

  const first = candidates[0]!;
  const distinctRepoCount = new Set(
    candidates.map((item) => (item.repoDisplayName || item.repoId || '').trim()).filter(Boolean),
  ).size;
  const headerTitle =
    candidates.length === 1
      ? t('worktreeDiscovery.bannerTitle', {
          repo: first.repoDisplayName || formatShortDisplayPath(first.worktreePath),
        })
      : t('worktreeDiscovery.bannerMultiTitle', { count: candidates.length });
  const isOpen = collapsible ? expanded : true;

  return (
    <section
      role="region"
      aria-label={headerTitle}
      data-slot="worktree-discovered-banner"
      data-expanded={isOpen ? 'true' : 'false'}
      className={cn('space-y-1 text-[12px] text-foreground select-none', className)}
    >
      {collapsible ? (
        <button
          type="button"
          data-slot="worktree-discovered-toggle"
          aria-expanded={isOpen}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] font-medium text-muted-foreground tx-fast hover:bg-accent/65 hover:text-foreground"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground/80 transition-transform duration-150 ease-out',
              isOpen && 'rotate-90',
            )}
            strokeWidth={1.85}
            aria-hidden="true"
          />
          <GitBranch className="size-3 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{headerTitle}</span>
          <span className="shrink-0 rounded-sm bg-muted/80 px-1.5 py-px font-mono text-[10px] font-medium text-muted-foreground tabular">
            {candidates.length}
          </span>
        </button>
      ) : (
        <div className="flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          <GitBranch className="size-3 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{headerTitle}</span>
          <span className="shrink-0 font-mono text-[10.5px] opacity-80 tabular">
            ({candidates.length})
          </span>
        </div>
      )}

      <AnimatePresence initial={false}>
        {isOpen ? (
          <m.ul
            key="worktree-discovered-list"
            initial={
              effectiveMotionMode === 'off'
                ? false
                : effectiveMotionMode === 'reduced'
                  ? { opacity: 0 }
                  : { opacity: 0, height: 0 }
            }
            animate={
              effectiveMotionMode === 'off'
                ? { opacity: 1 }
                : effectiveMotionMode === 'reduced'
                  ? { opacity: 1 }
                  : { opacity: 1, height: 'auto' }
            }
            exit={
              effectiveMotionMode === 'off'
                ? { opacity: 0 }
                : effectiveMotionMode === 'reduced'
                  ? { opacity: 0 }
                  : { opacity: 0, height: 0 }
            }
            transition={
              effectiveMotionMode === 'off'
                ? TRANSITION_INSTANT
                : effectiveMotionMode === 'reduced'
                  ? TRANSITION_REDUCED_FADE
                  : { duration: 0.18, ease: EASE_OUT_EXPO }
            }
            className="max-h-[176px] space-y-0.5 overflow-y-auto"
          >
            {candidates.map((item) => {
              const isAttaching = Boolean(attachingPath && attachingPath === item.worktreePath);
              const anyBusy = Boolean(attachingPath);
              const branchLabel = item.branch || formatShortDisplayPath(item.worktreePath);
              const shortPath = formatShortDisplayPath(item.worktreePath);

              return (
                <li
                  key={item.worktreePath}
                  data-slot="worktree-discovered-item"
                  className="group flex items-center gap-2 rounded-md px-2 py-1.5 tx-fast hover:bg-accent/70"
                >
                  <GitBranch
                    className="size-3.5 shrink-0 text-muted-foreground tx-fast group-hover:text-emphasis"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        title={branchLabel}
                        className="truncate font-mono text-[12px] font-medium text-foreground"
                      >
                        {branchLabel}
                      </span>
                      {distinctRepoCount > 1 && item.repoDisplayName ? (
                        <span className="shrink-0 truncate text-[10.5px] text-muted-foreground/75">
                          · {item.repoDisplayName}
                        </span>
                      ) : null}
                    </div>
                    <div
                      title={item.worktreePath}
                      className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/75"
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
                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border/80 bg-card/85 px-2 text-[11px] font-medium text-foreground/90 tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-emphasis/12 hover:text-emphasis disabled:pointer-events-none disabled:opacity-50"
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
                      aria-label={t('worktreeDiscovery.dismiss')}
                      title={t('worktreeDiscovery.dismiss')}
                      onClick={() => onDismiss(item)}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 opacity-60 tx-fast cursor-pointer group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-40"
                    >
                      <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </m.ul>
        ) : null}
      </AnimatePresence>
    </section>
  );
};
WorktreeDiscoveredBanner.displayName = 'WorktreeDiscoveredBanner';
