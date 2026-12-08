import * as React from 'react';
import { m } from 'motion/react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUp,
  GitCommitHorizontal,
  Loader2,
} from 'lucide-react';
import { TimelineRailLayout } from '@/components/ui/timeline-rail';
import type { GitEventMetadata, ToolCallTimelineItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { DiffFlipCounter } from './DiffFlipCounter';
import { useTimelineEnterMotion } from './TimelineStep';

// ==============================
// 导出属性契约与 Git 语义节点组件
// ==============================

/**
 * {@link GitTimelineItem} 组件的输入属性。
 */
export interface GitTimelineItemProps {
  /** 对应的原始工具调用时间轴条目，用于判断运行态、错误态及原始输出文本。 */
  item: ToolCallTimelineItem;
  /** 从工具调用中识别出的结构化 Git 事件元数据（提交、推送或切换仓库）。 */
  gitEvent: GitEventMetadata;
  /** 是否在左侧图标下方继续绘制垂直 1px 时间轴连接线。 */
  showConnector: boolean;
  /** 渐进模糊入场动画交错延迟（毫秒）；传入 `null` 表示跳过入场动画。 */
  enterDelayMs: number | null;
  /** 附加到最外层 `role="listitem"` 节点的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 专用 Git 语义化时间轴里程碑节点渲染组件（恒不可折叠）。
 *
 * @remarks
 * 根据 `gitEvent.kind` 分支呈现三类紧凑时间轴里程碑条目，并接入 {@link useTimelineEnterMotion}
 * 保证入场模糊后自动释放 GPU 合成层。三类 Git 里程碑均固定直显关键提交/推送/切仓元数据，
 * 严禁纳入常规工具折叠组或藏入二级折叠按钮：
 * - `git_commit`：展示「提交中 / 已提交」+ 提交摘要 + 短哈希，并常显仓库、分支、变更文件数与增删行数统计；
 * - `git_push`：展示「推送中 / 已推送」+ 推送提交数与目标分支，并常显细线提交列表；
 * - `git_switch_repo`：展示「切换仓库中 / 已切换仓库」与来源/目标仓库及分支里程碑行。
 */
export const GitTimelineItem = React.memo(function GitTimelineItem({
  item,
  gitEvent,
  showConnector,
  enterDelayMs,
  className,
}: GitTimelineItemProps) {
  const isRunning = item.status === 'running';
  const enterMotion = useTimelineEnterMotion(enterDelayMs);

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
      <m.div
        ref={enterMotion.ref}
        role="listitem"
        data-slot="git-timeline-item"
        data-git-kind="git_commit"
        data-collapsible="false"
        initial={enterMotion.initial}
        animate={enterMotion.animate}
        transition={enterMotion.transition}
        onAnimationComplete={enterMotion.onAnimationComplete}
        className={cn('flex gap-3', className)}
      >
        <TimelineRailLayout
          showConnector={showConnector}
          icon={
            item.isError ? (
              <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />
            ) : isRunning ? (
              <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
            ) : (
              <GitCommitHorizontal className="size-3.5 text-primary" strokeWidth={1.75} />
            )
          }
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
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
            </div>
            <OpenGitButton />
          </div>

          {hasDetails ? (
            <div className="mt-1.5 space-y-1 pl-0.5 text-[12px] text-muted-foreground">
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
                  <DiffFlipCounter
                    added={commit.insertions ?? 0}
                    removed={commit.deletions ?? 0}
                    className="text-[11.5px]"
                  />
                ) : null}
              </div>
              {item.output.trim() ? (
                <div className="whitespace-pre-wrap text-muted-foreground/90 select-text">
                  {item.output.trim()}
                </div>
              ) : null}
            </div>
          ) : null}
        </TimelineRailLayout>
      </m.div>
    );
  }

  if (gitEvent.kind === 'git_push') {
    const { push } = gitEvent;
    const verbText = isRunning ? '推送中' : '已推送';
    const hasCommits = push.commits.length > 0;

    return (
      <m.div
        ref={enterMotion.ref}
        role="listitem"
        data-slot="git-timeline-item"
        data-git-kind="git_push"
        data-collapsible="false"
        initial={enterMotion.initial}
        animate={enterMotion.animate}
        transition={enterMotion.transition}
        onAnimationComplete={enterMotion.onAnimationComplete}
        className={cn('flex gap-3', className)}
      >
        <TimelineRailLayout
          showConnector={showConnector}
          icon={
            item.isError ? (
              <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />
            ) : isRunning ? (
              <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
            ) : (
              <ArrowUp className="size-3.5 text-primary" strokeWidth={1.75} />
            )
          }
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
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
            </div>
            <OpenGitButton />
          </div>

          {hasCommits ? (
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
                      {entry.filesChanged} 个文件
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </TimelineRailLayout>
      </m.div>
    );
  }

  // `git_switch_repo` 仓库切换里程碑节点分支。
  const { switchRepo } = gitEvent;
  const verbText = isRunning ? '切换仓库中' : '已切换仓库';
  const showArrow = Boolean(switchRepo.fromRepo && switchRepo.fromRepo !== switchRepo.toRepo);

  return (
    <m.div
      ref={enterMotion.ref}
      role="listitem"
      data-slot="git-timeline-item"
      data-git-kind="git_switch_repo"
      data-collapsible="false"
      initial={enterMotion.initial}
      animate={enterMotion.animate}
      transition={enterMotion.transition}
      onAnimationComplete={enterMotion.onAnimationComplete}
      className={cn('flex gap-3', className)}
    >
      <TimelineRailLayout
        showConnector={showConnector}
        icon={
          isRunning ? (
            <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
          ) : (
            <ArrowLeftRight className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          )
        }
      >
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
      </TimelineRailLayout>
    </m.div>
  );
});

function OpenGitButton() {
  return (
    <button
      type="button"
      data-open-diff="true"
      onClick={() => useWorkspaceStore.getState().openRightSideForDiff()}
      className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      查看 Git
    </button>
  );
}
