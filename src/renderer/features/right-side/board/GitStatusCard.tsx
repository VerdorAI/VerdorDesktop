import { useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, FileDiff, GitBranch, RotateCw } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard } from './BoardCard';

export function GitStatusCard({
  git,
  paneIdx,
  workspaceRoot,
  firstChange,
  embedded = false,
  overlay = false,
}: {
  git: LiveOverviewSnapshot['git'];
  paneIdx: 0 | 1;
  workspaceRoot?: string;
  firstChange?: string;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [overlayExpanded, setOverlayExpanded] = useState(false);

  const openReview = () => {
    const workspace = useWorkspaceStore.getState();
    workspace.setGitTargetRoot(null);
    workspace.openRightSideForDiff(firstChange, paneIdx);
  };

  const openGitPane = () => {
    useUiStore.getState().openModuleInPane(paneIdx, 'git');
  };

  const handleRefresh = async () => {
    if (!workspaceRoot || refreshing) return;
    setRefreshing(true);
    try {
      await useWorkspaceStore.getState().loadWorkspaceGit(workspaceRoot, { silent: true });
    } finally {
      window.setTimeout(() => setRefreshing(false), 360);
    }
  };

  // 覆盖悬浮态默认折叠为紧凑单行，不挤压首屏高度
  if (overlay && !overlayExpanded) {
    return (
      <section
        data-slot="board-git-card"
        data-board-surface="overlay"
        className="@container relative min-w-0 overflow-hidden rounded-xl border border-border bg-card/95 text-card-foreground shadow-[var(--shadow-float-panel)] backdrop-blur-md"
      >
        <button
          type="button"
          aria-expanded={false}
          aria-label="展开 Git 状态"
          onClick={() => setOverlayExpanded(true)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-accent/45 focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-foreground">
            <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate font-mono text-[12px]">{git.branch || 'Git'}</span>
            {git.dirtyCount > 0 ? (
              <span className="size-1.5 shrink-0 rounded-full bg-amber" aria-hidden="true" />
            ) : git.isGitRepo ? (
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            ) : null}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            {git.isGitRepo ? (
              <span className="font-mono text-[11px] tabular-nums">
                {git.dirtyCount > 0 ? `${git.dirtyCount} 变更` : `↑${git.ahead} ↓${git.behind}`}
              </span>
            ) : null}
            <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
          </span>
        </button>
      </section>
    );
  }

  const headerAside = (
    <>
      {git.isGitRepo && workspaceRoot ? (
        <button
          type="button"
          title="刷新仓库状态"
          aria-label="刷新仓库状态"
          onClick={() => void handleRefresh()}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        >
          <RotateCw
            className={`size-3.5 ${refreshing ? 'animate-spin text-primary' : ''}`}
            aria-hidden="true"
          />
        </button>
      ) : null}
      {overlay ? (
        <button
          type="button"
          title="收起 Git 状态"
          aria-label="收起 Git 状态"
          onClick={() => setOverlayExpanded(false)}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
        >
          <ChevronDown className="size-3.5 rotate-180" aria-hidden="true" />
        </button>
      ) : null}
    </>
  );

  return (
    <BoardCard
      dataSlot="board-git-card"
      title="Git"
      embedded={embedded}
      overlay={overlay}
      aside={headerAside}
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
            <GitBranch className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span title={git.branch} className="truncate font-mono text-[12.5px] font-semibold text-foreground">
                {git.branch || '非 Git 目录'}
              </span>
              {git.isGitRepo ? (
                <span
                  aria-label={`领先 ${git.ahead}，落后 ${git.behind}`}
                  className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
                >
                  ↑{git.ahead} ↓{git.behind}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{git.summary}</p>
          </div>
        </div>

        {/* 窄空位自动纯图标化（@container < 360px 仅显示图标与数量角标，宽幅自动展开文字标签） */}
        {git.isGitRepo ? (
          <div data-slot="board-git-actions" className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              title={git.behind > 0 ? `查看远端更新（落后 ${git.behind}）` : '刷新并同步分支状态'}
              aria-label={git.behind > 0 ? `拉取更新（落后 ${git.behind}）` : '同步分支状态'}
              onClick={() => void handleRefresh()}
              className={`inline-flex h-7.5 items-center justify-center gap-1 rounded-lg border px-1.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-primary ${
                git.behind > 0
                  ? 'border-primary/35 bg-primary/12 text-primary hover:bg-primary/18'
                  : 'border-border bg-background/60 text-foreground hover:border-primary/35 hover:bg-accent/70'
              }`}
            >
              <ArrowDownToLine className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden @[360px]:inline">更新</span>
              {git.behind > 0 ? <span className="font-mono text-[10.5px] tabular-nums">{git.behind}</span> : null}
            </button>

            <button
              type="button"
              title={git.ahead > 0 ? `查看待推送提交（领先 ${git.ahead}）` : '打开版本变更列表'}
              aria-label={git.ahead > 0 ? `待推送提交（领先 ${git.ahead}）` : '打开版本变更列表'}
              onClick={openGitPane}
              className="inline-flex h-7.5 items-center justify-center gap-1 rounded-lg border border-border bg-background/60 px-1.5 text-[11px] font-medium text-foreground transition-colors duration-150 hover:border-primary/35 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <ArrowUpFromLine className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden @[360px]:inline">提交</span>
              {git.ahead > 0 ? <span className="font-mono text-[10.5px] tabular-nums">{git.ahead}</span> : null}
            </button>

            <button
              type="button"
              title="审阅代码变更"
              aria-label="审阅代码变更"
              onClick={openReview}
              className="inline-flex h-7.5 items-center justify-center gap-1 rounded-lg border border-border bg-background/60 px-1.5 text-[11px] font-medium text-foreground transition-colors duration-150 hover:border-primary/35 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <FileDiff className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden @[360px]:inline">审阅</span>
            </button>
          </div>
        ) : null}
      </div>
    </BoardCard>
  );
}
