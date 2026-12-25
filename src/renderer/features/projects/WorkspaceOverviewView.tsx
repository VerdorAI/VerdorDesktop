/**
 * `[Renderer]` 项目管理画板「概览」视图组件（支持空工作区引导、跨项目总览、单项目工作目录掌控与按标签原地筛选对话，`design/0082`）。
 *
 * @remarks
 * - 严格保持视图语义聚焦：仅在工作区「总览」态（`!selectedRepo`）展示「全部项目 ↗」，
 *   单项目聚焦态展示「项目详情 ↗」（绝不在单项目态误显「全部项目 ↗」）；
 * - 关联项目与关联对话行统一渲染共享原语 {@link TagPill}（最多 3 枚，点击可跳转「标签管理」对应标签）；
 * - 右侧「关联对话」卡片顶部在存在至少 1 个全局标签时呈现一行紧凑标签筛选条，支持原地过滤。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import type {
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { StatusSpine } from '@/components/ui/status-badge';
import { TagPill } from '@/components/ui/tag-pill';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTime } from '@/lib/format';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { resolveRepoTags } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  lookupCanvasRepoGit,
  lookupCanvasRepoWorktrees,
  lookupSelectedWorkdir,
  useWorkspaceCanvasStore,
  type RepoGitSnapshot,
  type RepoWorktreesSnapshot,
} from '@/stores/workspace-canvas.store';
import type { WorkspaceAggregatedStats } from './workspaceCanvasHelpers';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约
// ==============================

const MAX_OVERVIEW_INLINE_TAGS = 3;

function useSafeRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

/** {@link WorkspaceOverviewView} 组件属性。 */
export interface WorkspaceOverviewViewProps {
  readonly workspace: WorkspacePreset__Output;
  /** 该工作区所属的设备节点 ID。 */
  readonly workspaceNodeId?: string;
  readonly repos: readonly RegisteredRepo__Output[];
  readonly allRegisteredRepos: readonly RegisteredRepo__Output[];
  readonly selectedRepo: RegisteredRepo__Output | null;
  readonly stats: WorkspaceAggregatedStats;
  readonly sessions: readonly SessionSummary__Output[];
  readonly pendingApprovalBySession: Readonly<Record<string, number>>;
  readonly sessionReadSeq: Readonly<Record<string, number>>;
  readonly repoGitByPath: Readonly<Record<string, RepoGitSnapshot>>;
  readonly repoWorktreesByPath: Readonly<Record<string, RepoWorktreesSnapshot>>;
  readonly selectedWorkdirByKey: Readonly<Record<string, string>>;
  readonly reposById: Readonly<Record<string, RegisteredRepo__Output>>;
  readonly onQuickAttachRepo: (repoId: string) => void;
  readonly onOpenManageRepos: () => void;
  readonly onFocusRepo: (repoId: string) => void;
  readonly onSwitchWorkdir: (repoId: string, dirPath: string) => void;
  readonly onOpenCreateWorkdir: () => void;
  readonly onOpenNewChat: () => void;
  readonly onOpenSession: (sessionId: string) => void;
  /** 可选点击项目或对话行内标签胶囊的回调（跳转至「标签管理」对应标签与分栏）。 */
  readonly onClickTag?: (tagId: string, tab: 'sessions' | 'projects') => void;
  /** 可选在工作区「总览」态点击「全部项目 ↗」的回调。 */
  readonly onOpenAllProjects?: () => void;
  /** 可选在单项目聚焦态点击「项目详情 ↗」的回调。 */
  readonly onOpenProjectDetail?: (repoId: string) => void;
  /** 可选点击「标签管理 ↗」的回调。 */
  readonly onManageTags?: () => void;
}

// ==============================
// 私有状态解析辅助
// ==============================

type SessionVisualStatus = 'running' | 'attention' | 'unread' | 'idle';

function resolveSessionVisualStatus(
  session: SessionSummary__Output,
  pendingApprovals: Readonly<Record<string, number>>,
  sessionReadSeq: Readonly<Record<string, number>>,
): SessionVisualStatus {
  if ((pendingApprovals[session.sessionId] ?? 0) > 0 || session.turnStatus === 'TURN_STATUS_FAILED') {
    return 'attention';
  }
  if (session.turnStatus === 'TURN_STATUS_RUNNING') return 'running';
  const latest = Number.parseInt(String(session.latestSeq || '0'), 10) || 0;
  const read = Math.max(
    sessionReadSeq[session.sessionId] ?? 0,
    Number.parseInt(String(session.lastReadSeq || '0'), 10) || 0,
  );
  return latest > read ? 'unread' : 'idle';
}

function spineToneForStatus(
  status: SessionVisualStatus,
): 'primary' | 'amber' | 'done' | 'none' {
  if (status === 'running') return 'primary';
  if (status === 'attention') return 'amber';
  if (status === 'unread') return 'done';
  return 'none';
}

function statusTextFor(
  status: SessionVisualStatus,
  t: (key: string) => string,
): string {
  if (status === 'running') return t('common.running');
  if (status === 'attention') return t('common.attention');
  if (status === 'unread') return t('common.unread');
  return '';
}

function formatSessionReposLabel(
  session: SessionSummary__Output,
  reposById: Readonly<Record<string, RegisteredRepo__Output>>,
  t: (key: string) => string,
): string {
  const names = (session.mountedRepos ?? [])
    .filter((m) => m.status !== 'detached')
    .map((m) => reposById[m.repoId]?.displayName || m.mountAlias)
    .filter(Boolean);
  return names.length > 0 ? names.join(t('common.listSeparator')) : t('common.unlinkedProjects');
}

// ==============================
// 导出概览视图组件
// ==============================

/**
 * `[Renderer]` 工作区「概览」视图：4 格横向摘要带 + 双栏状态卡片（或空工作区快速添项引导）。
 */
export const WorkspaceOverviewView: React.FC<WorkspaceOverviewViewProps> = ({
  workspace,
  workspaceNodeId,
  repos,
  allRegisteredRepos,
  selectedRepo,
  stats,
  sessions,
  pendingApprovalBySession,
  sessionReadSeq,
  repoGitByPath,
  repoWorktreesByPath,
  selectedWorkdirByKey,
  reposById,
  onQuickAttachRepo,
  onOpenManageRepos,
  onFocusRepo,
  onSwitchWorkdir,
  onOpenCreateWorkdir,
  onOpenNewChat,
  onOpenSession,
  onClickTag,
  onOpenAllProjects,
  onOpenProjectDetail,
  onManageTags,
}) => {
  const { t, locale } = useAppTranslation('projects');
  const router = useSafeRouter();
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodeKey = activeNodeId || 'default';

  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);

  const [activeSessionTagId, setActiveSessionTagId] = React.useState<string>('all');

  React.useEffect(() => {
    void loadTagDefinitions();
  }, [loadTagDefinitions]);

  // 切换工作区或聚焦项目时重置关联对话标签筛选态
  React.useEffect(() => {
    setActiveSessionTagId('all');
  }, [workspace.workspaceId, selectedRepo?.repoId]);

  const tagDefById = React.useMemo(() => {
    const map = new Map<string, (typeof tagDefinitions)[number]>();
    for (const def of tagDefinitions) {
      if (def.tagId) map.set(def.tagId, def);
    }
    return map;
  }, [tagDefinitions]);

  const workspaceSessionTags = React.useMemo(() => {
    const map = new Map<
      string,
      { readonly tagId: string; readonly name: string; readonly icon: string; readonly colorToken: string }
    >();
    for (const session of sessions) {
      for (const tb of session.tags ?? []) {
        if (!tb.tagId) continue;
        if (map.has(tb.tagId)) continue;
        const live = tagDefById.get(tb.tagId);
        map.set(tb.tagId, {
          tagId: tb.tagId,
          name: live?.name || tb.name,
          icon: live?.icon || tb.icon || 'tag',
          colorToken: live?.colorToken || tb.colorToken || 'neutral',
        });
      }
    }
    return Array.from(map.values());
  }, [sessions, tagDefById]);

  React.useEffect(() => {
    if (
      activeSessionTagId !== 'all' &&
      !workspaceSessionTags.some((item) => item.tagId === activeSessionTagId)
    ) {
      setActiveSessionTagId('all');
    }
  }, [activeSessionTagId, workspaceSessionTags]);

  const filteredSessions = React.useMemo(() => {
    if (activeSessionTagId === 'all') return sessions;
    return sessions.filter((s) =>
      (s.tags ?? []).some((tb) => tb.tagId === activeSessionTagId),
    );
  }, [activeSessionTagId, sessions]);

  const selectedWorkdir = selectedRepo
    ? lookupSelectedWorkdir(
        selectedWorkdirByKey,
        workspace.workspaceId,
        selectedRepo.repoId,
        workspaceNodeId,
      ) || selectedRepo.originRootPath
    : '';
  const selectedGit = selectedWorkdir
    ? lookupCanvasRepoGit(repoGitByPath, workspaceNodeId, selectedWorkdir)?.status ?? null
    : null;
  const selectedWorktrees = selectedRepo
    ? lookupCanvasRepoWorktrees(repoWorktreesByPath, workspaceNodeId, selectedRepo.originRootPath)
        ?.items ?? []
    : [];

  const resolvedWorkdirs = React.useMemo(() => {
    if (!selectedRepo) return [];
    if (selectedWorktrees.length > 0) {
      return selectedWorktrees.map((wt, idx) => ({
        path: wt.path,
        label: wt.isMain ? t('common.mainDir') : t('common.worktreeIndex', { index: idx }),
        branch: wt.branch || (wt.isDetached ? t('common.detachedHead') : t('common.defaultBranch')),
        active: wt.path === selectedWorkdir,
      }));
    }
    return [
      {
        path: selectedRepo.originRootPath,
        label: t('common.mainDir'),
        branch: selectedGit?.branch || t('common.localDir'),
        active: true,
      },
    ];
  }, [selectedGit?.branch, selectedRepo, selectedWorkdir, selectedWorktrees, t]);

  const selectedRepoTags = React.useMemo(
    () => (selectedRepo ? resolveRepoTags(selectedRepo, tagDefinitions) : []),
    [selectedRepo, tagDefinitions],
  );

  const handleClickTag = React.useCallback(
    (tagId: string, tab: 'sessions' | 'projects') => {
      if (!tagId) return;
      if (onClickTag) {
        onClickTag(tagId, tab);
        return;
      }
      if (!router || !activeNodeId) return;
      setLastProjectsView(nodeKey, { view: 'tags' });
      void router.navigate({
        to: '/nodes/$nodeId/projects' as never,
        params: { nodeId: activeNodeId } as never,
        search: { view: 'tags', tag: tagId, tagTab: tab } as never,
      });
    },
    [activeNodeId, nodeKey, onClickTag, router, setLastProjectsView],
  );

  const handleOpenAllProjects = React.useCallback(() => {
    if (onOpenAllProjects) {
      onOpenAllProjects();
      return;
    }
    if (!router || !activeNodeId) return;
    setLastProjectsView(nodeKey, { view: 'library' });
    void router.navigate({
      to: '/nodes/$nodeId/projects' as never,
      params: { nodeId: activeNodeId } as never,
      search: { view: 'library' } as never,
    });
  }, [activeNodeId, nodeKey, onOpenAllProjects, router, setLastProjectsView]);

  const handleOpenProjectDetail = React.useCallback(
    (repoId: string) => {
      if (onOpenProjectDetail) {
        onOpenProjectDetail(repoId);
        return;
      }
      if (!router || !activeNodeId) return;
      setLastProjectsView(nodeKey, { view: 'library' });
      void router.navigate({
        to: '/nodes/$nodeId/projects' as never,
        params: { nodeId: activeNodeId } as never,
        search: { view: 'library', detailRepo: repoId } as never,
      });
    },
    [activeNodeId, nodeKey, onOpenProjectDetail, router, setLastProjectsView],
  );

  const handleManageTags = React.useCallback(() => {
    if (onManageTags) {
      onManageTags();
      return;
    }
    if (!router || !activeNodeId) return;
    setLastProjectsView(nodeKey, { view: 'tags' });
    void router.navigate({
      to: '/nodes/$nodeId/projects' as never,
      params: { nodeId: activeNodeId } as never,
      search: { view: 'tags' } as never,
    });
  }, [activeNodeId, nodeKey, onManageTags, router, setLastProjectsView]);

  if (repos.length === 0) {
    const quickCandidates = allRegisteredRepos.slice(0, 5);
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
        <div
          data-slot="workspace-empty-guide"
          className="mx-auto flex min-h-[380px] max-w-[460px] flex-col items-center justify-center gap-3 text-center"
        >
          <h2 className="text-[17px] font-medium text-foreground">{t('overview.emptyTitle')}</h2>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {t('overview.emptyDesc', { name: workspace.name })}
          </p>
          {quickCandidates.length > 0 ? (
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              {quickCandidates.map((repo) => (
                <Button
                  key={repo.repoId}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onQuickAttachRepo(repo.repoId)}
                >
                  {repo.displayName}
                </Button>
              ))}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <Button type="button" size="sm" onClick={onOpenManageRepos}>
              {t('overview.pickFromLibrary')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenNewChat}>
              {t('overview.startChatDirect')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const runningCount = sessions.filter((s) => s.turnStatus === 'TURN_STATUS_RUNNING').length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 pb-10">
      <div className="@container/ws-overview mx-auto flex w-full max-w-[920px] flex-col gap-6">
        {/* 1. 素净 4 格横向摘要带 */}
        <div
          data-slot="workspace-summary-strip"
          className="grid grid-cols-2 rounded-xl border border-border/75 bg-card shadow-2xs @2xl/ws-overview:grid-cols-4"
        >
          <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3.5">
            <span className="truncate text-[11.5px] text-muted-foreground">{t('overview.statUncommitted')}</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {stats.totalChanged}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {stats.totalChanged > 0 ? (
                <>
                  <span className="font-mono text-diff-add-fg">+{stats.totalPlus}</span>
                  {' · '}
                  <span className="font-mono text-diff-del-fg">-{stats.totalMinus}</span>
                </>
              ) : (
                t('common.clean')
              )}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-l border-border/60 px-4 py-3.5">
            <span className="truncate text-[11.5px] text-muted-foreground">
              {selectedRepo ? t('overview.statCurrentBranch') : t('overview.statLinkedProjects')}
            </span>
            <span
              className={cn(
                'truncate font-medium text-foreground',
                selectedRepo
                  ? 'font-mono text-[14px] leading-[26px]'
                  : 'text-[19px] leading-snug tabular-nums',
              )}
            >
              {selectedRepo ? selectedGit?.branch || t('overview.nonGitRepo') : repos.length}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {selectedRepo
                ? selectedGit?.isGitRepo
                  ? t('overview.aheadBehind', { ahead: selectedGit.ahead ?? 0, behind: selectedGit.behind ?? 0 })
                  : t('common.localFolder')
                : t('overview.totalDirs', { count: stats.totalWorkdirs })}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-t border-border/60 px-4 py-3.5 @2xl/ws-overview:border-t-0 @2xl/ws-overview:border-l">
            <span className="truncate text-[11.5px] text-muted-foreground">{t('overview.statLinkedSessions')}</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {sessions.length}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {runningCount > 0 ? t('common.runningCount', { count: runningCount }) : t('overview.allIdle')}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-t border-l border-border/60 px-4 py-3.5 @2xl/ws-overview:border-t-0">
            <span className="truncate text-[11.5px] text-muted-foreground">{t('overview.statWorkdirs')}</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {selectedRepo ? resolvedWorkdirs.length : stats.totalWorkdirs}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">{t('overview.hotSwitchHint')}</span>
          </div>
        </div>

        {/* 2. 双栏章节 */}
        <div className="grid grid-cols-1 gap-5 @2xl/ws-overview:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* 左栏：总览态「项目状态」（专属「全部项目 ↗」） / 单项目态「工作目录」（专属「项目详情 ↗」） */}
          <section className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="truncate text-[13.5px] font-medium text-foreground">
                {selectedRepo ? t('overview.sectionWorkdirs') : t('overview.sectionProjectStatus')}
              </h3>
              <div className="flex shrink-0 items-center gap-1">
                {selectedRepo ? (
                  <button
                    type="button"
                    data-slot="workspace-overview-project-detail-link"
                    onClick={() => handleOpenProjectDetail(selectedRepo.repoId)}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <span>项目详情</span>
                    <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    data-slot="workspace-overview-all-projects-link"
                    onClick={handleOpenAllProjects}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <span>全部项目</span>
                    <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={selectedRepo ? onOpenCreateWorkdir : onOpenManageRepos}
                  className="h-6 shrink-0 cursor-pointer rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  {selectedRepo ? t('detail.createWorkdirBtn') : t('overview.manageProjectsBtn')}
                </button>
              </div>
            </div>

            {selectedRepo && selectedRepoTags.length > 0 ? (
              <div
                data-slot="workspace-overview-selected-repo-tags"
                className="flex flex-wrap items-center gap-1.5 px-0.5"
              >
                {selectedRepoTags.slice(0, MAX_OVERVIEW_INLINE_TAGS).map((tag) => (
                  <TagPill
                    key={tag.tagId || `legacy-${tag.name}`}
                    name={tag.name}
                    icon={tag.icon}
                    colorToken={tag.colorToken}
                    size="sm"
                    onClick={
                      tag.tagId ? () => handleClickTag(tag.tagId, 'projects') : undefined
                    }
                  />
                ))}
                {selectedRepoTags.length > MAX_OVERVIEW_INLINE_TAGS ? (
                  <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-muted px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums">
                    +{selectedRepoTags.length - MAX_OVERVIEW_INLINE_TAGS}
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="overflow-hidden rounded-xl border border-border/75 bg-card shadow-2xs divide-y divide-border/50">
              {selectedRepo
                ? resolvedWorkdirs.map((wd) => (
                    <div
                      key={wd.path}
                      className="relative flex items-center justify-between gap-3 py-3 pr-3.5 pl-4"
                    >
                      <StatusSpine
                        tone={wd.active ? 'primary' : 'none'}
                        className="top-2.5 bottom-2.5"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {wd.label}
                          </span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            {wd.branch}
                          </span>
                        </div>
                        <div className="truncate select-text font-mono text-[11px] text-muted-foreground">
                          {wd.path}
                        </div>
                      </div>
                      <div className="shrink-0">
                        {wd.active ? (
                          <span className="text-[11.5px] text-emphasis">{t('overview.inUse')}</span>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6.5 px-2.5 text-[12px]"
                            onClick={() => onSwitchWorkdir(selectedRepo.repoId, wd.path)}
                          >
                            {t('overview.switchBtn')}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                : repos.map((repo) => {
                    const wdPath =
                      lookupSelectedWorkdir(
                        selectedWorkdirByKey,
                        workspace.workspaceId,
                        repo.repoId,
                        workspaceNodeId,
                      ) || repo.originRootPath;
                    const gitSnap = lookupCanvasRepoGit(repoGitByPath, workspaceNodeId, wdPath);
                    const changedCount = gitSnap?.status?.changes?.length ?? 0;
                    const branchLabel =
                      gitSnap?.status?.branch ||
                      (gitSnap?.loading ? t('overview.loadingStatus') : t('common.localDir'));
                    const repoTags = resolveRepoTags(repo, tagDefinitions);
                    const visibleRepoTags = repoTags.slice(0, MAX_OVERVIEW_INLINE_TAGS);
                    const overflowRepoTagCount = Math.max(0, repoTags.length - visibleRepoTags.length);

                    return (
                      <div
                        key={repo.repoId}
                        role="button"
                        tabIndex={0}
                        onClick={() => onFocusRepo(repo.repoId)}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onFocusRepo(repo.repoId);
                          }
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left tx-fast hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <RepoAvatar repo={repo} size="sm" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {repo.displayName}
                              </span>
                              <span className="truncate font-mono text-[11px] text-muted-foreground">
                                {branchLabel}
                              </span>
                            </div>
                            <div className="truncate text-[11.5px] text-muted-foreground">
                              {repo.description || repo.originRootPath}
                            </div>
                            {visibleRepoTags.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {visibleRepoTags.map((tag) => (
                                  <TagPill
                                    key={tag.tagId || `legacy-${tag.name}`}
                                    name={tag.name}
                                    icon={tag.icon}
                                    colorToken={tag.colorToken}
                                    size="sm"
                                    dataSlot="workspace-overview-repo-tag"
                                    onClick={
                                      tag.tagId
                                        ? (event) => {
                                            event.stopPropagation();
                                            handleClickTag(tag.tagId, 'projects');
                                          }
                                        : undefined
                                    }
                                  />
                                ))}
                                {overflowRepoTagCount > 0 ? (
                                  <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-muted px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums">
                                    +{overflowRepoTagCount}
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-[11px]',
                            changedCount > 0 ? 'text-amber' : 'text-muted-foreground',
                          )}
                        >
                          {changedCount > 0 ? t('common.changedCount', { count: changedCount }) : t('common.clean')}
                        </span>
                      </div>
                    );
                  })}
            </div>
          </section>

          {/* 右栏：关联对话（支持按工作区对话实际使用的全局标签原地筛选） */}
          <section className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <h3 className="truncate text-[13.5px] font-medium text-foreground">
                  {t('overview.statLinkedSessions')}
                </h3>
                {activeSessionTagId !== 'all' ? (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {filteredSessions.length}/{sessions.length}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {workspaceSessionTags.length > 0 ? (
                  <button
                    type="button"
                    data-slot="workspace-overview-manage-tags-link"
                    onClick={handleManageTags}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <span>标签管理</span>
                    <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onOpenNewChat}
                  className="h-6 shrink-0 cursor-pointer rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  {t('common.newChat')}
                </button>
              </div>
            </div>

            {workspaceSessionTags.length > 0 ? (
              <div
                data-slot="workspace-overview-session-tag-filter"
                className="flex flex-wrap items-center gap-1.5 px-0.5"
              >
                <button
                  type="button"
                  data-slot="workspace-overview-session-tag-filter-all"
                  onClick={() => setActiveSessionTagId('all')}
                  className={cn(
                    'h-5 cursor-pointer rounded-md border px-2 text-[11px] leading-none tx-fast',
                    activeSessionTagId === 'all'
                      ? 'border-emphasis bg-emphasis/12 font-medium text-emphasis'
                      : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {t('common.all')}
                </button>
                {workspaceSessionTags.map((tag) => (
                  <TagPill
                    key={tag.tagId}
                    name={tag.name}
                    icon={tag.icon}
                    colorToken={tag.colorToken}
                    size="sm"
                    active={activeSessionTagId === tag.tagId}
                    dataSlot="workspace-overview-session-tag-filter-item"
                    onClick={() =>
                      setActiveSessionTagId((prev) => (prev === tag.tagId ? 'all' : tag.tagId))
                    }
                  />
                ))}
              </div>
            ) : null}

            <div className="overflow-hidden rounded-xl border border-border/75 bg-card shadow-2xs divide-y divide-border/50">
              {filteredSessions.length === 0 ? (
                <div className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                  {sessions.length > 0 && activeSessionTagId !== 'all' ? (
                    <div className="space-y-1.5">
                      <div>当前标签下暂无关联对话</div>
                      <button
                        type="button"
                        onClick={() => setActiveSessionTagId('all')}
                        className="cursor-pointer text-[12px] font-medium text-emphasis hover:underline"
                      >
                        查看全部对话
                      </button>
                    </div>
                  ) : (
                    t('overview.noLinkedSessions')
                  )}
                </div>
              ) : (
                filteredSessions.slice(0, 12).map((session) => {
                  const visualStatus = resolveSessionVisualStatus(
                    session,
                    pendingApprovalBySession,
                    sessionReadSeq,
                  );
                  const statusLabel = statusTextFor(visualStatus, t);
                  const updatedMs =
                    Number.parseInt(String(session.updatedUnixMs || session.createdUnixMs || '0'), 10) ||
                    0;
                  const modelText = session.modelId || session.providerId || t('common.chatFallback');
                  const reposText = formatSessionReposLabel(session, reposById, t);
                  const relativeTime =
                    locale === 'zh-CN'
                      ? formatRelativeTime(updatedMs)
                      : formatRelativeTimeIntl(updatedMs, { locale }) || t('common.justNow');
                  const rawSessionTags = session.tags ?? [];
                  const visibleSessionTags = rawSessionTags.slice(0, MAX_OVERVIEW_INLINE_TAGS);
                  const overflowSessionTagCount = Math.max(
                    0,
                    rawSessionTags.length - visibleSessionTags.length,
                  );

                  return (
                    <div
                      key={session.sessionId}
                      role="button"
                      tabIndex={0}
                      data-slot="workspace-overview-session-row"
                      onClick={() => onOpenSession(session.sessionId)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onOpenSession(session.sessionId);
                        }
                      }}
                      className="relative flex w-full cursor-pointer items-center justify-between gap-3 py-3 pr-3.5 pl-4 text-left tx-fast hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <StatusSpine
                        tone={spineToneForStatus(visualStatus)}
                        pulse={visualStatus === 'running'}
                        className="top-2.5 bottom-2.5"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {localSessionAliases[session.sessionId]?.trim() ||
                            session.title ||
                            t('common.untitledSession')}
                        </div>
                        <div className="truncate text-[11.5px] text-muted-foreground">
                          {modelText} · {reposText}
                        </div>
                        {visibleSessionTags.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            {visibleSessionTags.map((tb) => {
                              const live = tb.tagId ? tagDefById.get(tb.tagId) : undefined;
                              return (
                                <TagPill
                                  key={tb.tagId || tb.name}
                                  name={live?.name || tb.name}
                                  icon={live?.icon || tb.icon}
                                  colorToken={live?.colorToken || tb.colorToken}
                                  size="sm"
                                  dataSlot="workspace-overview-session-tag"
                                  onClick={
                                    tb.tagId
                                      ? (event) => {
                                          event.stopPropagation();
                                          handleClickTag(tb.tagId, 'sessions');
                                        }
                                      : undefined
                                  }
                                />
                              );
                            })}
                            {overflowSessionTagCount > 0 ? (
                              <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-muted px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums">
                                +{overflowSessionTagCount}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted-foreground">
                        {statusLabel ? (
                          <span
                            className={cn(
                              visualStatus === 'running' && 'text-emphasis',
                              visualStatus === 'attention' && 'text-amber',
                              visualStatus === 'unread' && 'text-done',
                            )}
                          >
                            {statusLabel}
                          </span>
                        ) : null}
                        <span className="font-mono text-[11px]">
                          {relativeTime}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
WorkspaceOverviewView.displayName = 'WorkspaceOverviewView';
