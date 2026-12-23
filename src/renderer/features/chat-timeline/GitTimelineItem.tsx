import * as React from 'react';
import { m } from 'motion/react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronRight,
  FileEdit,
  FileMinus2,
  FilePlus2,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
} from 'lucide-react';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { TimelineRailLayout } from '@/components/ui/timeline-rail';
import {
  sanitizeGitCommandOutput,
  tChat,
  type GitCommitFileEntry,
  type GitEventMetadata,
  type GitProgressStage,
  type GitPushRefKind,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { DiffFlipCounter } from './DiffFlipCounter';
import { useDetailToggle } from './timelineDisplay';
import { ApprovalGrantedTag, useTimelineEnterMotion } from './TimelineStep';

// ==============================
// 导出属性契约与 Git 语义节点组件
// ==============================

/**
 * {@link GitTimelineItem} 组件的输入属性。
 */
export interface GitTimelineItemProps {
  /** 对应的原始工具调用时间轴条目，用于判断运行态、错误态及原始输出文本。 */
  item: ToolCallTimelineItem;
  /** 视口回收不应重置用户展开的文件清单、输出和推送进度。 */
  expandedDetails?: Set<string>;
  /** 从工具调用中识别出的结构化 Git 事件元数据（提交、推送或切换仓库）。 */
  gitEvent: GitEventMetadata;
  /** 是否在左侧图标下方继续绘制垂直 1px 时间轴连接线（`railMode === 'legacy'` 时生效）。 */
  showConnector: boolean;
  /** 轨道布局模式：`'semantic'` 下外层由语义轨道承载左轴，行内仅保留中性 Lucide 图标。 */
  railMode?: 'legacy' | 'semantic';
  /** 渐进模糊入场动画交错延迟（毫秒）；传入 `null` 表示跳过入场动画。 */
  enterDelayMs: number | null;
  /** 附加到最外层 `role="listitem"` 节点的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` Git 时间轴里程碑始终可见，仅推送卡片内部的传输详情和命令输出可折叠。
 *
 * @remarks
 * 根据 `gitEvent.kind` 分支呈现三类紧凑时间轴里程碑条目，并接入 {@link useTimelineEnterMotion}
 * 保证入场模糊后自动释放 GPU 合成层。三类 Git 里程碑均固定直显关键提交/推送/切仓元数据，
 * 严禁纳入常规工具折叠组或藏入二级折叠按钮：
 * - `git_commit`：展示「提交中 / 已提交」+ 提交摘要 + 短哈希，常显仓库、分支、变更文件与行差统计，
 *   并在同命令触发远端推送或产出阶段进度时呈现结构化进度条；
 * - `git_push`：展示「推送中 / 已推送」+ 推送提交数、目标分支、实时阶段进度条与提交列表；
 * - `git_switch_repo`：展示「切换仓库中 / 已切换仓库」与来源/目标仓库及分支里程碑行。
 */
export const GitTimelineItem = React.memo(function GitTimelineItem({
  item,
  gitEvent,
  showConnector,
  railMode = 'legacy',
  enterDelayMs,
  expandedDetails,
  className,
}: GitTimelineItemProps) {
  const { t } = useAppTranslation('chat');
  const isSemanticRail = railMode === 'semantic';
  const disclosure = { nodeId: item.id, expandedDetails };
  const isRunning = item.status === 'running';
  const enterMotion = useTimelineEnterMotion(enterDelayMs);
  const cleanedOutput = React.useMemo(
    () => sanitizeGitCommandOutput(item.output, gitEvent, { isError: item.isError }),
    [item.output, item.isError, gitEvent],
  );

  if (gitEvent.kind === 'git_commit') {
    const { commit } = gitEvent;
    const verbText = item.isError
      ? t('git.commit.failed')
      : isRunning
        ? t('git.commit.active')
        : t('git.commit.done');
    const batchEntries = commit.entries && commit.entries.length > 1 ? commit.entries : null;
    const hasMetaRow = Boolean(
      !batchEntries &&
        (commit.repo ||
          commit.branch ||
          commit.filesChanged !== undefined ||
          commit.insertions !== undefined ||
          commit.deletions !== undefined),
    );
    const hasChangedFiles = Boolean(!batchEntries && commit.changedFiles && commit.changedFiles.length > 0);
    const hasInlinePush = Boolean(!batchEntries && commit.inlinePush);
    const hasBody = Boolean(batchEntries) || hasMetaRow || hasChangedFiles || hasInlinePush || Boolean(cleanedOutput);

    const commitIcon = item.isError ? (
      <AlertCircle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    ) : isRunning && !isSemanticRail ? (
      <Loader2 className="size-3.5 spin-slow text-lapis" strokeWidth={1.75} />
    ) : (
      <GitCommitHorizontal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    );

    const commitContent = (
      <>
        <div
          data-step-running={isRunning ? 'true' : undefined}
          className="flex min-h-[22px] items-center justify-between gap-2 px-1 -ml-1"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
            {isSemanticRail ? (
              <span
                className={cn(
                  'inline-flex shrink-0 items-center',
                  isRunning && !item.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                )}
                aria-hidden="true"
              >
                {commitIcon}
              </span>
            ) : null}
            <BlurSwapText
              text={verbText}
              className={cn(
                'shrink-0 font-medium',
                item.isError
                  ? 'text-destructive'
                  : isRunning
                    ? 'verdor-step-text-shimmer'
                    : 'text-foreground/90',
              )}
            />
              {batchEntries ? (
                <span
                  className={cn(
                    'min-w-0 truncate tabular',
                    isRunning && !item.isError ? 'verdor-step-text-shimmer-muted' : 'text-foreground/90',
                  )}
                >
                  {t('git.commit.multiProject', { count: batchEntries.length })}
                </span>
              ) : (
                <>
                  <span
                    title={commit.summary}
                    className={cn(
                      'min-w-0 truncate',
                      isRunning && !item.isError ? 'verdor-step-text-shimmer-muted' : 'text-foreground/90',
                    )}
                  >
                    {commit.summary}
                  </span>
                  {commit.shortHash ? (
                    <span className="shrink-0 rounded-sm bg-secondary/75 px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
                      {commit.shortHash}
                    </span>
                  ) : null}
                </>
              )}
              {item.approvalGranted ? <ApprovalGrantedTag /> : null}
            </div>
            <OpenGitButton />
          </div>

          {hasBody ? (
            <div className="mt-1.5 space-y-1.5 pl-0.5 text-[12px] text-muted-foreground">
              {batchEntries ? (
                <div data-slot="git-multi-repo-commits" className="space-y-1">
                  {batchEntries.map((entry, idx) => (
                    <div
                      key={`${entry.repo ?? 'repo'}-${entry.shortHash || idx}`}
                      data-slot="git-multi-repo-commit-row"
                      className="space-y-0.5 py-0.5"
                    >
                      <div className="flex min-w-0 items-center gap-x-2">
                        {entry.repo ? (
                          <span className="inline-flex shrink-0 items-center gap-1">
                            <FolderGit2 className="size-3 shrink-0 text-muted-foreground/80" strokeWidth={1.75} />
                            <span className="font-mono font-medium text-foreground">{entry.repo}</span>
                          </span>
                        ) : null}
                        {entry.shortHash ? (
                          <>
                            {entry.repo ? (
                              <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">
                                ·
                              </span>
                            ) : null}
                            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular">
                              {entry.shortHash}
                            </span>
                          </>
                        ) : null}
                        {entry.summary ? (
                          <span
                            className="min-w-0 flex-1 truncate text-[12px] text-foreground/85"
                            title={entry.summary}
                          >
                            {entry.summary}
                          </span>
                        ) : null}
                        {entry.filesChanged !== undefined ? (
                          <span className="shrink-0 text-[11.5px] text-muted-foreground tabular">
                            {t('git.commit.filesCount', { count: entry.filesChanged })}
                          </span>
                        ) : null}
                        {entry.insertions !== undefined || entry.deletions !== undefined ? (
                          <DiffFlipCounter
                            added={entry.insertions ?? 0}
                            removed={entry.deletions ?? 0}
                            className="shrink-0 text-[11.5px]"
                          />
                        ) : null}
                      </div>
                      {entry.inlinePush ? (
                        <div className="flex flex-wrap items-center gap-2 pl-4 text-[11.5px] text-muted-foreground">
                          <span className="font-mono">
                            {formatPushTargetPhrase(
                              entry.inlinePush.refKind ?? 'commit',
                              entry.inlinePush.remote || 'origin',
                              entry.inlinePush.branch || entry.branch || 'main',
                              1,
                            )}
                          </span>
                          {entry.inlinePush.refRange ? (
                            <span className="font-mono text-[11px]">{entry.inlinePush.refRange}</span>
                          ) : null}
                          {entry.inlinePush.transferSummary ? (
                            <span>{entry.inlinePush.transferSummary}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {hasMetaRow ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {commit.repo ? (
                    <span className="inline-flex items-center gap-1">
                      <FolderGit2 className="size-3 shrink-0 text-muted-foreground/80" strokeWidth={1.75} />
                      <span>{t('git.commit.repo')}</span>
                      <span className="font-mono font-medium text-foreground">{commit.repo}</span>
                    </span>
                  ) : null}
                  {commit.repo && commit.branch ? (
                    <span className="text-muted-foreground/50" aria-hidden="true">
                      ·
                    </span>
                  ) : null}
                  {commit.branch ? (
                    <span className="inline-flex items-center gap-1">
                      <GitBranch className="size-3 shrink-0 text-muted-foreground/80" strokeWidth={1.75} />
                      <span>{t('git.commit.branch')}</span>
                      <span className="font-mono text-foreground">{commit.branch}</span>
                    </span>
                  ) : null}
                  {commit.filesChanged !== undefined ? (
                    <>
                      {(commit.repo || commit.branch) ? (
                        <span className="text-muted-foreground/50" aria-hidden="true">
                          ·
                        </span>
                      ) : null}
                      <span className="tabular">{t('git.commit.filesCount', { count: commit.filesChanged })}</span>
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
              ) : null}

              {hasChangedFiles && commit.changedFiles ? (
                <GitChangedFilesList {...disclosure} files={commit.changedFiles} />
              ) : null}

              {hasInlinePush && commit.inlinePush ? (
                <GitTransferProgressCard
                  {...disclosure}
                  isRunning={isRunning}
                  isError={item.isError}
                  remote={commit.inlinePush.remote}
                  branch={commit.inlinePush.branch}
                  refRange={commit.inlinePush.refRange}
                  stages={commit.inlinePush.progressStages}
                  overallPercent={commit.inlinePush.overallPercent}
                  transferSummary={commit.inlinePush.transferSummary}
                  output={cleanedOutput}
                />
              ) : cleanedOutput ? (
                <GitCommitDetails {...disclosure} output={cleanedOutput} isError={item.isError} />
              ) : null}
            </div>
          ) : null}
      </>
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
        className={cn('flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {isSemanticRail ? (
          <div className="min-w-0 flex-1">{commitContent}</div>
        ) : (
          <TimelineRailLayout showConnector={showConnector} icon={commitIcon}>
            {commitContent}
          </TimelineRailLayout>
        )}
      </m.div>
    );
  }

  if (gitEvent.kind === 'git_push') {
    const { push } = gitEvent;
    const verbText = item.isError
      ? t('git.push.failed')
      : isRunning
        ? t('git.push.active')
        : t('git.push.done');
    const hasCommits = push.commits.length > 0;
    const pushEntries = push.entries && push.entries.length > 1 ? push.entries : null;
    const distinctRepos = pushEntries
      ? Array.from(new Set(pushEntries.map((e) => e.repo).filter((r): r is string => Boolean(r))))
      : [];
    const singleRefKind = push.refKind ?? 'commit';
    const pushIcon = item.isError ? (
      <AlertCircle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    ) : isRunning && !isSemanticRail ? (
      <Loader2 className="size-3.5 spin-slow text-lapis" strokeWidth={1.75} />
    ) : (
      <ArrowUp className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    );

    const pushContent = (
      <>
        <div
          data-step-running={isRunning ? 'true' : undefined}
          className="flex min-h-[22px] items-center justify-between gap-2 px-1 -ml-1"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[13px]">
            {isSemanticRail ? (
              <span
                className={cn(
                  'inline-flex shrink-0 items-center',
                  isRunning && !item.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                )}
                aria-hidden="true"
              >
                {pushIcon}
              </span>
            ) : null}
            <BlurSwapText
              text={verbText}
              className={cn(
                'shrink-0 font-medium',
                item.isError
                  ? 'text-destructive'
                  : isRunning
                    ? 'verdor-step-text-shimmer'
                    : 'text-foreground/90',
              )}
            />
              {pushEntries ? (
                <>
                  <span
                    className={cn(
                      'shrink-0 tabular',
                      isRunning && !item.isError ? 'verdor-step-text-shimmer-muted' : 'text-foreground/90',
                    )}
                  >
                    {pushEntries.every((e) => e.refKind === 'tag')
                      ? t('git.push.tagsCount', { count: pushEntries.length })
                      : distinctRepos.length > 1
                        ? t('git.push.projectsCount', { count: distinctRepos.length })
                        : t('git.push.updatesCount', { count: pushEntries.length })}
                  </span>
                  {distinctRepos.map((repoName) => (
                    <span
                      key={repoName}
                      className="shrink-0 rounded-sm bg-secondary/75 px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground"
                    >
                      {repoName}
                    </span>
                  ))}
                </>
              ) : (
                <>
                  <span
                    className={cn(
                      'shrink-0 tabular',
                      isRunning && !item.isError ? 'verdor-step-text-shimmer-muted' : 'text-foreground/90',
                    )}
                  >
                    {formatPushLeadLabel(singleRefKind, push.commitCount)}
                  </span>
                  <span
                    className={cn(
                      'truncate font-mono text-[12.5px]',
                      isRunning && !item.isError ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
                    )}
                  >
                    {singleRefKind === 'tag'
                      ? `${push.branch} → ${push.remote}`
                      : `${push.remote}/${push.branch}`}
                  </span>
                  {push.repo ? (
                    <span className="shrink-0 rounded-sm bg-secondary/75 px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
                      {push.repo}
                    </span>
                  ) : null}
                </>
              )}
              {item.approvalGranted ? <ApprovalGrantedTag /> : null}
            </div>
            <OpenGitButton />
          </div>

          {pushEntries ? (
            <div data-slot="git-multi-repo-pushes" className="mt-1.5 space-y-1 pl-0.5 text-[12px] text-muted-foreground">
              {pushEntries.map((entry, idx) => (
                <div
                  key={`${entry.repo ?? 'repo'}-${entry.branch}-${idx}`}
                  data-slot="git-multi-repo-push-row"
                  className="flex min-w-0 items-center justify-between gap-2 py-0.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    {entry.repo ? (
                      <span className="inline-flex shrink-0 items-center gap-1">
                        <FolderGit2 className="size-3 shrink-0 text-muted-foreground/80" strokeWidth={1.75} />
                        <span className="font-mono font-medium text-foreground">{entry.repo}</span>
                      </span>
                    ) : null}
                    {entry.repo ? (
                      <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">
                        ·
                      </span>
                    ) : null}
                    <span className="truncate text-foreground/85">
                      {formatPushTargetPhrase(entry.refKind, entry.remote, entry.branch, entry.commitCount)}
                    </span>
                    {entry.refRange ? (
                      <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">{entry.refRange}</span>
                    ) : null}
                  </div>
                  {entry.transferSummary ? (
                    <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular">
                      {entry.transferSummary}
                    </span>
                  ) : null}
                </div>
              ))}
              {cleanedOutput ? (
                <GitCommitDetails {...disclosure} output={cleanedOutput} isError={item.isError} />
              ) : null}
            </div>
          ) : (
            <div className="mt-2">
              <GitTransferProgressCard
                {...disclosure}
                isRunning={isRunning}
                isError={item.isError}
                remote={push.remote}
                branch={push.branch}
                refRange={push.refRange}
                stages={push.progressStages ?? []}
                overallPercent={push.overallPercent ?? 0}
                transferSummary={push.transferSummary}
                output={cleanedOutput}
              />
            </div>
          )}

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
                      {t('git.commit.filesCount', { count: entry.filesChanged })}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
      </>
    );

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
        className={cn('flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {isSemanticRail ? (
          <div className="min-w-0 flex-1">{pushContent}</div>
        ) : (
          <TimelineRailLayout showConnector={showConnector} icon={pushIcon}>
            {pushContent}
          </TimelineRailLayout>
        )}
      </m.div>
    );
  }

  // `git_switch_repo` 仓库切换里程碑节点分支。
  const { switchRepo } = gitEvent;
  const verbText = isRunning ? t('git.switchRepo.active') : t('git.switchRepo.done');
  const showArrow = Boolean(switchRepo.fromRepo && switchRepo.fromRepo !== switchRepo.toRepo);
  const switchIcon =
    isRunning && !isSemanticRail ? (
      <Loader2 className="size-3.5 spin-slow text-lapis" strokeWidth={1.75} />
    ) : (
      <ArrowLeftRight className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    );

  const switchContent = (
    <div
      data-step-running={isRunning ? 'true' : undefined}
      className="flex min-h-[22px] flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 -ml-1 text-[13px]"
    >
      {isSemanticRail ? (
        <span
          className={cn(
            'inline-flex shrink-0 items-center',
            isRunning ? 'verdor-step-running-icon' : 'text-muted-foreground',
          )}
          aria-hidden="true"
        >
          {switchIcon}
        </span>
      ) : null}
      <BlurSwapText
        text={verbText}
        className={cn(
          'font-medium',
          isRunning ? 'verdor-step-text-shimmer' : 'text-foreground/85',
        )}
      />
      {showArrow ? (
        <>
          <span
            className={cn(
              'font-mono text-[12px]',
              isRunning ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
            )}
          >
            {switchRepo.fromRepo}
          </span>
          <span
            className={cn(isRunning ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground/70')}
            aria-hidden="true"
          >
            →
          </span>
        </>
      ) : null}
      <span
        className={cn(
          'font-mono text-[12px]',
          isRunning ? 'verdor-step-text-shimmer' : 'text-foreground',
        )}
      >
        {switchRepo.toRepo}
      </span>
      {switchRepo.toBranch ? (
        <span
          className={cn(
            'font-mono text-[11.5px]',
            isRunning ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
          )}
        >
          ({switchRepo.toBranch})
        </span>
      ) : null}
      {item.approvalGranted ? <ApprovalGrantedTag /> : null}
    </div>
  );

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
      className={cn('flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
    >
      {isSemanticRail ? (
        <div className="min-w-0 flex-1">{switchContent}</div>
      ) : (
        <TimelineRailLayout showConnector={showConnector} icon={switchIcon}>
          {switchContent}
        </TimelineRailLayout>
      )}
    </m.div>
  );
});

// ==============================
// 私有辅助子组件：变更文件清单、传输进度条与清洗输出块
// ==============================

const MAX_VISIBLE_CHANGED_FILES = 3;

interface GitDetailProps {
  nodeId: string;
  expandedDetails?: Set<string>;
}

function GitChangedFilesList({ files, nodeId, expandedDetails }: GitDetailProps & { files: readonly GitCommitFileEntry[] }) {
  const { t } = useAppTranslation('chat');
  const [expanded, toggle] = useDetailToggle(expandedDetails, nodeId, 'files');
  const visible = expanded ? files : files.slice(0, MAX_VISIBLE_CHANGED_FILES);
  const hiddenCount = files.length - MAX_VISIBLE_CHANGED_FILES;

  return (
    <div data-slot="git-changed-files" className="space-y-1 pl-0.5">
      {visible.map((file) => {
        const icon =
          file.status === 'added' ? (
            <FilePlus2 className="size-3 shrink-0 text-diff-add-fg" strokeWidth={1.75} />
          ) : file.status === 'deleted' ? (
            <FileMinus2 className="size-3 shrink-0 text-diff-del-fg" strokeWidth={1.75} />
          ) : (
            <FileEdit className="size-3 shrink-0 text-lapis" strokeWidth={1.75} />
          );
        return (
          <div key={`${file.status}:${file.path}`} className="flex items-center gap-1.5 text-[11.5px]">
            {icon}
            <span title={file.path} className="min-w-0 truncate font-mono text-muted-foreground">
              {file.path}
            </span>
          </div>
        );
      })}
      {hiddenCount > 0 ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground tabular hover:text-foreground"
        >
          <ChevronRight aria-hidden="true" className={cn('size-3', expanded && 'rotate-90')} />
          {expanded ? t('git.changedFiles.collapse') : t('git.changedFiles.more', { count: hiddenCount })}
        </button>
      ) : null}
    </div>
  );
}

/** 附带的状态检查、提交历史与发布日志不属于本次提交统计，按需展开。 */
function GitCommitDetails({ output, isError, nodeId, expandedDetails }: GitDetailProps & { output: string; isError: boolean }) {
  const { t } = useAppTranslation('chat');
  const [expanded, toggle] = useDetailToggle(expandedDetails, nodeId, 'output');
  const summary = React.useMemo(() => {
    let lines = 0;
    let stats = 0;
    let history = 0;
    let ahead = '';
    for (const line of output.split('\n')) {
      lines++;
      if (/\s\|\s+\d+\s*[+-]*$/.test(line)) stats++;
      else if (/^[\da-f]{7,40}\s+\S/i.test(line)) history++;
      else if (line.startsWith('## ')) ahead = /\[ahead (\d+)\]/.exec(line)?.[1] ?? ahead;
    }
    return [
      ahead && t('git.details.ahead', { count: ahead }),
      stats && t('git.details.fileStats', { count: stats }),
      history && t('git.details.commitHistory', { count: history }),
      t('git.details.totalLines', { count: lines }),
    ].filter(Boolean).join(' · ');
  }, [output, t]);

  // 命令失败时不折叠错误原因。
  if (isError) return <GitExtraOutputBlock output={output} isError />;
  return (
    <div data-slot="git-commit-details" className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={toggle}
        className="flex max-w-full cursor-pointer items-center gap-1.5 text-[11.5px] text-muted-foreground hover:text-foreground"
      >
        <ChevronRight aria-hidden="true" className={cn('size-3 shrink-0', expanded && 'rotate-90')} />
        <span className="shrink-0">
          {expanded ? t('git.details.collapseOutput') : t('git.details.viewOutput')}
        </span>
        <span className="truncate tabular">{summary}</span>
      </button>
      {expanded ? (
        <div className="mt-1.5 max-h-64 overflow-auto rounded-lg bg-muted/50 px-2.5 py-1.5">
          <GitExtraOutputBlock output={output} isError={false} inline />
        </div>
      ) : null}
    </div>
  );
}

interface GitTransferProgressCardProps extends GitDetailProps {
  readonly isRunning: boolean;
  readonly isError: boolean;
  readonly remote?: string;
  readonly branch?: string;
  readonly refRange?: string;
  readonly stages: readonly GitProgressStage[];
  readonly overallPercent: number;
  readonly transferSummary?: string;
  readonly output: string;
}

function GitTransferProgressCard({
  isRunning,
  isError,
  remote,
  branch,
  refRange,
  stages,
  overallPercent,
  transferSummary,
  output,
  nodeId,
  expandedDetails,
}: GitTransferProgressCardProps) {
  const { t } = useAppTranslation('chat');
  const hasDetails = Boolean(stages.length || transferSummary || output);
  const [expanded, toggle] = useDetailToggle(expandedDetails, nodeId, 'progress');
  const detailsId = React.useId();
  const Summary = hasDetails ? 'button' : 'div';
  const activeStage = React.useMemo(() => {
    for (let i = stages.length - 1; i >= 0; i -= 1) {
      if (!stages[i]?.done) return stages[i];
    }
    return stages[stages.length - 1];
  }, [stages]);

  const effectivePercent = !isRunning && !isError ? 100 : overallPercent;
  const clampedPercent = Math.min(100, Math.max(0, effectivePercent));
  const scaleX = clampedPercent / 100;

  const targetText =
    remote && branch ? `${remote}/${branch}` : branch || remote || t('git.push.remoteFallback');
  const statusHeadline = isError
    ? t('git.push.progressFailed', { target: targetText })
    : isRunning
      ? t('git.push.progressActive', { target: targetText })
      : t('git.push.progressDone', { target: targetText });

  return (
    <div
      data-slot="git-progress-card"
      className="rounded-lg bg-secondary/45 px-3 py-2 text-[11.5px] text-muted-foreground"
    >
      <Summary
        type={hasDetails ? 'button' : undefined}
        aria-expanded={hasDetails ? expanded : undefined}
        aria-controls={hasDetails ? detailsId : undefined}
        onClick={hasDetails ? toggle : undefined}
        className={cn(
          'flex w-full items-center justify-between gap-2 text-left',
          hasDetails && 'cursor-pointer rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        )}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isError ? (
            <AlertCircle className="size-3 shrink-0 text-destructive" strokeWidth={1.75} />
          ) : isRunning ? (
            <ArrowUp className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
          ) : (
            <Check className="size-3 shrink-0 text-primary" strokeWidth={2} />
          )}
          <span
            className={cn(
              'truncate font-medium',
              isError ? 'text-destructive' : 'text-foreground/90',
            )}
          >
            {statusHeadline}
          </span>
          {refRange ? (
            <span className="shrink-0 rounded-sm bg-background/70 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
              {refRange}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular">
          <span className={cn(isError ? 'text-destructive' : 'text-foreground/85')}>
            {clampedPercent}%
          </span>
          {hasDetails ? (
            <ChevronRight
              aria-hidden="true"
              className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', expanded && 'rotate-90')}
            />
          ) : null}
        </span>
      </Summary>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedPercent}
        aria-label={statusHeadline}
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          data-slot="git-progress-fill"
          className={cn(
            'h-full w-full origin-left rounded-full transition-transform duration-150 ease-out',
            isError ? 'bg-destructive' : 'bg-primary',
          )}
          style={{ transform: `scaleX(${scaleX})` }}
        />
      </div>

      {hasDetails ? (
        <div id={detailsId} data-slot="git-progress-details" hidden={!expanded} className="mt-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] empty:hidden">
            {transferSummary ? <span className="font-mono">{transferSummary}</span> : null}
            {stages.map((stage) => {
              const stageCompleted = (!isRunning && !isError) || stage.done;
              const isStageActive = isRunning && activeStage?.key === stage.key && !stageCompleted;
              return (
                <span
                  key={stage.key}
                  data-slot="git-progress-stage"
                  className={cn(
                    'inline-flex items-center gap-1 tabular',
                    isStageActive ? 'font-medium text-foreground' : 'text-muted-foreground/85',
                  )}
                >
                  {stageCompleted ? (
                    <Check className="size-2.5 shrink-0 text-primary" strokeWidth={2.2} />
                  ) : null}
                  <span>{t(`git.stages.${stage.key}`, { defaultValue: stage.label })}</span>
                  {stage.total > 0 ? (
                    <span className="font-mono text-[10.5px]">
                      {stageCompleted ? stage.total : `${stage.current}/${stage.total}`}
                    </span>
                  ) : null}
                </span>
              );
            })}
          </div>
          {output ? <GitExtraOutputBlock output={output} isError={isError} inline /> : null}
        </div>
      ) : null}
    </div>
  );
}

function GitExtraOutputBlock({ output, isError, inline = false }: {
  output: string;
  isError: boolean;
  inline?: boolean;
}) {
  return (
    <div
      data-slot="git-extra-output"
      className={cn(
        'whitespace-pre-wrap break-words text-[11.5px] leading-relaxed select-text',
        !inline && 'rounded-lg px-2.5 py-1.5',
        !inline && (isError ? 'bg-destructive/10' : 'bg-muted/50'),
        isError ? 'text-destructive' : 'font-mono text-muted-foreground/90',
      )}
    >
      {output}
    </div>
  );
}

function formatPushLeadLabel(refKind: GitPushRefKind, commitCount: number): string {
  switch (refKind) {
    case 'tag':
      return tChat('git.push.leadTag');
    case 'new_branch':
      return tChat('git.push.leadNewBranch');
    case 'deleted':
      return tChat('git.push.leadDeleted');
    case 'force_update':
      return tChat('git.push.leadForceUpdate', { count: Math.max(1, commitCount) });
    case 'up_to_date':
      return tChat('git.push.leadUpToDate');
    default:
      return tChat('git.push.leadCommits', { count: commitCount });
  }
}

function formatPushTargetPhrase(
  refKind: GitPushRefKind,
  remote: string,
  branch: string,
  commitCount: number,
): string {
  switch (refKind) {
    case 'tag':
      return tChat('git.push.phraseTag', { branch, remote });
    case 'new_branch':
      return tChat('git.push.phraseNewBranch', { remote, branch });
    case 'deleted':
      return tChat('git.push.phraseDeleted', { remote, branch });
    case 'force_update':
      return tChat('git.push.phraseForceUpdate', { remote, branch });
    case 'up_to_date':
      return tChat('git.push.phraseUpToDate', { remote, branch });
    default:
      return tChat('git.push.phraseCommits', { count: Math.max(1, commitCount), remote, branch });
  }
}

function OpenGitButton() {
  const { t } = useAppTranslation('chat');
  return (
    <button
      type="button"
      data-open-diff="true"
      onClick={() => useWorkspaceStore.getState().openRightSideForDiff()}
      className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      {t('git.viewGit')}
    </button>
  );
}
