import * as React from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  GitCommitHorizontal,
  Loader2,
} from 'lucide-react';
import type { GitEventMetadata, ToolCallTimelineItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useTimelineEnterMotion } from './TimelineStep';

export interface GitTimelineItemProps {
  item: ToolCallTimelineItem;
  gitEvent: GitEventMetadata;
  showConnector: boolean;
  enterDelayMs: number | null;
  className?: string;
}

/**
 * Dedicated Git semantic Timeline node (`design/0006 §3.3` & v1 prototype L533–608):
 * - `git_commit`: `已提交` + summary + shortHash, expandable repo/branch/files/+N/-M details.
 * - `git_push`: `已推送` + `N 个提交至 remote/branch`, with a minimal hairline list of commits.
 * - `git_switch_repo`: `已切换仓库` + `from → to (branch)` milestone row.
 */
export const GitTimelineItem = React.memo(function GitTimelineItem({
  item,
  gitEvent,
  showConnector,
  enterDelayMs,
  className,
}: GitTimelineItemProps) {
  const isRunning = item.status === 'running';
  const motion = useTimelineEnterMotion(enterDelayMs);
  // Push commit summary list defaults to expanded per prototype L572–587; commit details default collapsed.
  const [expanded, setExpanded] = React.useState(
    gitEvent.kind === 'git_push' && gitEvent.push.commits.length > 0,
  );

  if (gitEvent.kind === 'git_commit') {
    const { commit } = gitEvent;
    const verbText = isRunning ? '提交中' : '已提交';
    const hasDetails = Boolean(
      commit.repo ||
        commit.branch ||
        commit.filesChanged !== undefined ||
        commit.insertions !== undefined ||
        commit.deletions !== undefined ||
        item.output.trim(),
    );

    return (
      <div
        role="listitem"
        data-slot="git-timeline-item"
        data-git-kind="git_commit"
        style={motion.style}
        onAnimationEnd={motion.onAnimationEnd}
        className={cn('flex gap-3', motion.className, className)}
      >
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {item.isError ? (
              <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />
            ) : isRunning ? (
              <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
            ) : (
              <GitCommitHorizontal className="size-3.5 text-primary" strokeWidth={1.75} />
            )}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>

        <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
          <button
            type="button"
            disabled={!hasDetails}
            onClick={() => hasDetails && setExpanded((prev) => !prev)}
            aria-expanded={hasDetails ? expanded : undefined}
            className={cn(
              'flex w-full items-center justify-between gap-2 text-left text-[13.5px]',
              hasDetails && 'cursor-pointer',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'shrink-0 font-medium',
                  item.isError ? 'text-destructive' : isRunning ? 'text-primary' : 'text-foreground',
                )}
              >
                {verbText}
              </span>
              <span className="truncate text-foreground/90">{commit.summary}</span>
              {commit.shortHash ? (
                <span className="shrink-0 font-mono text-[12px] text-muted-foreground">
                  {commit.shortHash}
                </span>
              ) : null}
            </span>
            {hasDetails ? (
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </button>

          {expanded && hasDetails ? (
            <div className="mt-2 space-y-1 pl-0.5 text-[12.5px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                {commit.repo ? (
                  <>
                    <span>仓库</span>
                    <span className="font-mono text-foreground">{commit.repo}</span>
                  </>
                ) : null}
                {commit.repo && commit.branch ? <span>·</span> : null}
                {commit.branch ? (
                  <>
                    <span>分支</span>
                    <span className="font-mono text-foreground">{commit.branch}</span>
                  </>
                ) : null}
                {commit.filesChanged !== undefined ? (
                  <>
                    <span>·</span>
                    <span className="tabular">{commit.filesChanged} 个文件</span>
                  </>
                ) : null}
                {commit.insertions !== undefined || commit.deletions !== undefined ? (
                  <span className="font-mono tabular">
                    (
                    <span className="text-primary">+{commit.insertions ?? 0}</span>
                    {' / '}
                    <span className="text-destructive">-{commit.deletions ?? 0}</span>)
                  </span>
                ) : null}
              </div>
              {item.output.trim() ? (
                <div className="whitespace-pre-wrap text-muted-foreground/90">
                  {item.output.trim()}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (gitEvent.kind === 'git_push') {
    const { push } = gitEvent;
    const verbText = isRunning ? '推送中' : '已推送';
    const hasCommits = push.commits.length > 0;

    return (
      <div
        role="listitem"
        data-slot="git-timeline-item"
        data-git-kind="git_push"
        style={motion.style}
        onAnimationEnd={motion.onAnimationEnd}
        className={cn('flex gap-3', motion.className, className)}
      >
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {item.isError ? (
              <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />
            ) : isRunning ? (
              <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
            ) : (
              <ArrowUp className="size-3.5 text-primary" strokeWidth={1.75} />
            )}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>

        <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
          <button
            type="button"
            disabled={!hasCommits}
            onClick={() => hasCommits && setExpanded((prev) => !prev)}
            aria-expanded={hasCommits ? expanded : undefined}
            className={cn(
              'flex w-full items-center justify-between gap-2 text-left text-[13.5px]',
              hasCommits && 'cursor-pointer',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'shrink-0 font-medium',
                  item.isError ? 'text-destructive' : isRunning ? 'text-primary' : 'text-foreground',
                )}
              >
                {verbText}
              </span>
              <span className="shrink-0 text-foreground/90 tabular">
                {push.commitCount} 个提交至
              </span>
              <span className="truncate font-mono text-[12.5px] text-muted-foreground">
                {push.remote}/{push.branch}
              </span>
            </span>
            {hasCommits ? (
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </button>

          {expanded && hasCommits ? (
            <div className="mt-2 space-y-1.5 border-l border-border pl-3 text-[12.5px]">
              {push.commits.map((entry, idx) => (
                <div
                  key={`${entry.shortHash}-${idx}`}
                  className="flex items-baseline justify-between gap-3"
                >
                  <span className="min-w-0 truncate text-foreground/90">
                    <span className="mr-2 font-mono text-[12px] text-muted-foreground">
                      {entry.shortHash}
                    </span>
                    {entry.summary}
                  </span>
                  {entry.filesChanged !== undefined ? (
                    <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular">
                      {entry.filesChanged} {entry.filesChanged === 1 ? 'file' : 'files'}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // `git_switch_repo` milestone node
  const { switchRepo } = gitEvent;
  const verbText = isRunning ? '切换仓库中' : '已切换仓库';
  const showArrow = Boolean(switchRepo.fromRepo && switchRepo.fromRepo !== switchRepo.toRepo);

  return (
    <div
      role="listitem"
      data-slot="git-timeline-item"
      data-git-kind="git_switch_repo"
      style={motion.style}
      onAnimationEnd={motion.onAnimationEnd}
      className={cn('flex gap-3', motion.className, className)}
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
          {isRunning ? (
            <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
          ) : (
            <ArrowLeftRight className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          )}
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>

      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px]">
          <span className="font-medium text-foreground/85">{verbText}</span>
          {showArrow ? (
            <>
              <span className="font-mono text-[12.5px] text-muted-foreground">
                {switchRepo.fromRepo}
              </span>
              <span className="text-muted-foreground/70" aria-hidden="true">
                →
              </span>
            </>
          ) : null}
          <span className="font-mono text-[12.5px] text-foreground">{switchRepo.toRepo}</span>
          {switchRepo.toBranch ? (
            <span className="font-mono text-[12px] text-muted-foreground">
              ({switchRepo.toBranch})
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
});
