/**
 * `[Renderer]` 项目管理画板「概览」视图组件（支持空工作区引导、跨项目总览与单项目工作目录掌控）。
 */

import * as React from 'react';
import type {
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { StatusSpine } from '@/components/ui/status-badge';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  buildWorkdirSelectionKey,
  type RepoGitSnapshot,
  type RepoWorktreesSnapshot,
} from '@/stores/workspace-canvas.store';
import type { WorkspaceAggregatedStats } from './workspaceCanvasHelpers';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约
// ==============================

/** {@link WorkspaceOverviewView} 组件属性。 */
export interface WorkspaceOverviewViewProps {
  readonly workspace: WorkspacePreset__Output;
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
): 'primary' | 'amber' | 'lapis' | 'none' {
  if (status === 'running') return 'primary';
  if (status === 'attention') return 'amber';
  if (status === 'unread') return 'lapis';
  return 'none';
}

function statusTextFor(status: SessionVisualStatus): string {
  if (status === 'running') return '进行中';
  if (status === 'attention') return '待处理';
  if (status === 'unread') return '未读';
  return '';
}

function formatSessionReposLabel(
  session: SessionSummary__Output,
  reposById: Readonly<Record<string, RegisteredRepo__Output>>,
): string {
  const names = (session.mountedRepos ?? [])
    .filter((m) => m.status !== 'detached')
    .map((m) => reposById[m.repoId]?.displayName || m.mountAlias)
    .filter(Boolean);
  return names.length > 0 ? names.join('、') : '未关联项目';
}

// ==============================
// 导出概览视图组件
// ==============================

/**
 * `[Renderer]` 工作区「概览」视图：4 格横向摘要带 + 双栏状态卡片（或空工作区快速添项引导）。
 */
export const WorkspaceOverviewView: React.FC<WorkspaceOverviewViewProps> = ({
  workspace,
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
}) => {
  if (repos.length === 0) {
    const quickCandidates = allRegisteredRepos.slice(0, 5);
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
        <div
          data-slot="workspace-empty-guide"
          className="mx-auto flex min-h-[380px] max-w-[460px] flex-col items-center justify-center gap-3 text-center"
        >
          <h2 className="text-[17px] font-medium text-foreground">还没有关联项目</h2>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            把需要的本机项目加进「{workspace.name}」，不会拷贝文件，随时增减。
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
          <div className="mt-2 flex items-center gap-2">
            <Button type="button" size="sm" onClick={onOpenManageRepos}>
              从项目库选择
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenNewChat}>
              直接开始对话
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const runningCount = sessions.filter((s) => s.turnStatus === 'TURN_STATUS_RUNNING').length;
  const selectedWorkdir = selectedRepo
    ? selectedWorkdirByKey[buildWorkdirSelectionKey(workspace.workspaceId, selectedRepo.repoId)] ||
      selectedRepo.originRootPath
    : '';
  const selectedGit = selectedWorkdir ? repoGitByPath[selectedWorkdir]?.status ?? null : null;
  const selectedWorktrees = selectedRepo
    ? repoWorktreesByPath[selectedRepo.originRootPath]?.items ?? []
    : [];

  const resolvedWorkdirs = React.useMemo(() => {
    if (!selectedRepo) return [];
    if (selectedWorktrees.length > 0) {
      return selectedWorktrees.map((wt, idx) => ({
        path: wt.path,
        label: wt.isMain ? '主目录' : `独立目录 · ${idx}`,
        branch: wt.branch || (wt.isDetached ? '分离头指针' : '默认分支'),
        active: wt.path === selectedWorkdir,
      }));
    }
    return [
      {
        path: selectedRepo.originRootPath,
        label: '主目录',
        branch: selectedGit?.branch || '本地目录',
        active: true,
      },
    ];
  }, [selectedGit?.branch, selectedRepo, selectedWorkdir, selectedWorktrees]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 pb-10">
      <div className="@container/ws-overview mx-auto flex w-full max-w-[920px] flex-col gap-6">
        {/* 1. 素净 4 格横向摘要带 */}
        <div
          data-slot="workspace-summary-strip"
          className="grid grid-cols-2 rounded-xl border border-border/75 bg-card shadow-2xs @2xl/ws-overview:grid-cols-4"
        >
          <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3.5">
            <span className="text-[11.5px] text-muted-foreground">未提交改动</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {stats.totalChanged}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {stats.totalChanged > 0 ? (
                <>
                  <span className="font-mono text-diff-add-fg">+{stats.totalPlus}</span>
                  {' · '}
                  <span className="font-mono text-diff-del-fg">-{stats.totalMinus}</span>
                </>
              ) : (
                '干净'
              )}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-l border-border/60 px-4 py-3.5">
            <span className="text-[11.5px] text-muted-foreground">
              {selectedRepo ? '当前分支' : '关联项目'}
            </span>
            <span
              className={cn(
                'truncate font-medium text-foreground',
                selectedRepo
                  ? 'font-mono text-[14px] leading-[26px]'
                  : 'text-[19px] leading-snug tabular-nums',
              )}
            >
              {selectedRepo ? selectedGit?.branch || '非代码仓库' : repos.length}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {selectedRepo
                ? selectedGit?.isGitRepo
                  ? `领先 ${selectedGit.ahead ?? 0} · 落后 ${selectedGit.behind ?? 0}`
                  : '本地文件夹'
                : `共 ${stats.totalWorkdirs} 个目录`}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-t border-border/60 px-4 py-3.5 @2xl/ws-overview:border-t-0 @2xl/ws-overview:border-l">
            <span className="text-[11.5px] text-muted-foreground">关联对话</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {sessions.length}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {runningCount > 0 ? `${runningCount} 进行中` : '全部待命'}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5 border-t border-l border-border/60 px-4 py-3.5 @2xl/ws-overview:border-t-0">
            <span className="text-[11.5px] text-muted-foreground">工作目录</span>
            <span className="text-[19px] font-medium leading-snug text-foreground tabular-nums">
              {selectedRepo ? resolvedWorkdirs.length : stats.totalWorkdirs}
            </span>
            <span className="text-[11px] text-muted-foreground">可免重启切换</span>
          </div>
        </div>

        {/* 2. 双栏章节 */}
        <div className="grid grid-cols-1 gap-5 @2xl/ws-overview:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* 左栏：总览态「项目状态」 / 单项目态「工作目录」 */}
          <section className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="text-[13.5px] font-medium text-foreground">
                {selectedRepo ? '工作目录' : '项目状态'}
              </h3>
              <button
                type="button"
                onClick={selectedRepo ? onOpenCreateWorkdir : onOpenManageRepos}
                className="h-6 cursor-pointer rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                {selectedRepo ? '新建独立目录' : '管理项目'}
              </button>
            </div>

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
                          <span className="text-[11.5px] text-primary">使用中</span>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6.5 px-2.5 text-[12px]"
                            onClick={() => onSwitchWorkdir(selectedRepo.repoId, wd.path)}
                          >
                            切换
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                : repos.map((repo) => {
                    const wdPath =
                      selectedWorkdirByKey[
                        buildWorkdirSelectionKey(workspace.workspaceId, repo.repoId)
                      ] || repo.originRootPath;
                    const gitSnap = repoGitByPath[wdPath];
                    const changedCount = gitSnap?.status?.changes?.length ?? 0;
                    const branchLabel =
                      gitSnap?.status?.branch ||
                      (gitSnap?.loading ? '读取中…' : '本地目录');

                    return (
                      <button
                        key={repo.repoId}
                        type="button"
                        onClick={() => onFocusRepo(repo.repoId)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left tx-fast hover:bg-accent/45"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <RepoAvatar repo={repo} size="sm" />
                          <div className="min-w-0 flex-1 space-y-0.5">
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
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-[11px]',
                            changedCount > 0 ? 'text-amber' : 'text-muted-foreground',
                          )}
                        >
                          {changedCount > 0 ? `${changedCount} 改动` : '干净'}
                        </span>
                      </button>
                    );
                  })}
            </div>
          </section>

          {/* 右栏：关联对话 */}
          <section className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="text-[13.5px] font-medium text-foreground">关联对话</h3>
              <button
                type="button"
                onClick={onOpenNewChat}
                className="h-6 cursor-pointer rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                新建对话
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-border/75 bg-card shadow-2xs divide-y divide-border/50">
              {sessions.length === 0 ? (
                <div className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                  暂无关联对话
                </div>
              ) : (
                sessions.slice(0, 12).map((session) => {
                  const visualStatus = resolveSessionVisualStatus(
                    session,
                    pendingApprovalBySession,
                    sessionReadSeq,
                  );
                  const statusLabel = statusTextFor(visualStatus);
                  const updatedMs =
                    Number.parseInt(String(session.updatedUnixMs || session.createdUnixMs || '0'), 10) ||
                    0;
                  const modelText = session.modelId || session.providerId || '对话';
                  const reposText = formatSessionReposLabel(session, reposById);

                  return (
                    <button
                      key={session.sessionId}
                      type="button"
                      data-slot="workspace-overview-session-row"
                      onClick={() => onOpenSession(session.sessionId)}
                      className="relative flex w-full cursor-pointer items-center justify-between gap-3 py-3 pr-3.5 pl-4 text-left tx-fast hover:bg-accent/45"
                    >
                      <StatusSpine
                        tone={spineToneForStatus(visualStatus)}
                        pulse={visualStatus === 'running'}
                        className="top-2.5 bottom-2.5"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {session.title || '未命名对话'}
                        </div>
                        <div className="truncate text-[11.5px] text-muted-foreground">
                          {modelText} · {reposText}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted-foreground">
                        {statusLabel ? (
                          <span
                            className={cn(
                              visualStatus === 'running' && 'text-primary',
                              visualStatus === 'attention' && 'text-amber',
                              visualStatus === 'unread' && 'text-lapis',
                            )}
                          >
                            {statusLabel}
                          </span>
                        ) : null}
                        <span className="font-mono text-[11px]">
                          {formatRelativeTime(updatedMs)}
                        </span>
                      </div>
                    </button>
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
