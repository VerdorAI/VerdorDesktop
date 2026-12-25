import { ChevronDown, ChevronRight, CircleCheck, GitBranch } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { useBoardRepositories } from './useBoardRepositories';

export function openBoardChanges(root: string | null, paneIdx: 0 | 1) {
  const workspace = useWorkspaceStore.getState();
  // 多仓即使点击当前仓也要指定目标，否则右栏会显示全部挂载。
  workspace.setGitTargetRoot(root);
  workspace.setGitSubView('changes');
  workspace.setDiffFilter('all');
  workspace.openRightSideForDiff(null, paneIdx);
  useUiStore.getState().collapsePaneSheet(paneIdx);
}

interface GitStatusCardProps {
  git: LiveOverviewSnapshot['git'];
  scope: ReturnType<typeof useBoardRepositories>;
  paneIdx: 0 | 1;
}

export function GitStatusCard({ git, scope, paneIdx }: GitStatusCardProps) {
  const { t } = useAppTranslation('rightSide');
  const cache = useWorkspaceStore((state) => state.gitStatusByRoot);
  const { repos, focusRoot, unmounted } = scope;
  if (unmounted) return null;
  const multi = repos.length > 1;
  const targets = repos.length ? repos : [{ root: focusRoot, name: '', branch: '' }];
  const rows = targets.flatMap(({ root, name, branch }) => {
    const cached = cache[root];
    // 快照只属于聚焦仓；未加载的其它仓保留入口，不推断为干净。
    const snapshot = root === focusRoot && git.isGitRepo ? git : undefined;
    if (cached ? !cached.isGitRepo : !snapshot && !repos.length) return [];
    const status = cached ?? snapshot;
    const ahead = status?.ahead ?? 0;
    const behind = status?.behind ?? 0;
    const dirty = cached ? cached.dirty || cached.changes.length > 0 : Boolean(snapshot?.dirtyCount);
    const branchLabel =
      status?.branch ||
      branch ||
      (status ? t('board.gitStatus.detachedHead') : t('board.gitStatus.pendingSync'));
    return [{
      root, name, ahead, behind, dirty,
      branch: branchLabel,
      quiet: Boolean(status && !dirty && !ahead && !behind),
      hint: !status
        ? t('board.gitStatus.pendingSync')
        : dirty
          ? t('board.gitStatus.viewChanges')
          : t('board.gitStatus.clean'),
    }];
  });
  if (!rows.length) return null;
  const active = rows.filter((row) => !row.quiet);
  const quiet = rows.filter((row) => row.quiet);

  function renderRow(row: (typeof rows)[number]) {
    const label = [row.name, row.branch, t('board.gitStatus.openRightChanges')].filter(Boolean).join(' · ');
    return (
      <button
        type="button"
        key={row.root}
        data-slot="board-git-row"
        title={label}
        aria-label={label}
        onClick={() => openBoardChanges(multi || row.root !== focusRoot ? row.root : null, paneIdx)}
        className="group/branch flex h-8 w-full items-center gap-[5px] rounded-md px-1.5 text-left text-xs transition-colors duration-150 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-primary @[331px]:gap-[7px]"
      >
        <GitBranch aria-hidden="true" className={`size-[15px] shrink-0 ${row.dirty ? 'text-emphasis' : 'text-muted-foreground'}`} />
        {multi ? <strong className="flex-1 truncate font-medium">{row.name}</strong> : null}
        <code className={multi ? 'max-w-[35%] truncate text-[11.5px] text-muted-foreground' : 'flex-1 truncate'}>
          {row.branch}
        </code>
        {row.ahead > 0 ? <span className="shrink-0 font-mono text-[11px] text-emphasis">↑{row.ahead}</span> : null}
        {row.behind > 0 ? <span className="shrink-0 font-mono text-[11px] text-muted-foreground">↓{row.behind}</span> : null}
        {!multi && row.branch !== row.hint ? <span className="shrink-0 text-muted-foreground">{row.hint}</span> : null}
        <ChevronRight aria-hidden="true" className="size-[13px] shrink-0 text-muted-foreground group-hover/branch:text-emphasis" />
      </button>
    );
  }

  return (
    <div data-slot="board-git-card" className="mt-2.5 border-t border-border/55 pt-[7px]">
      <div className="-mx-1.5 -mb-1.5">
        {active.map(renderRow)}
        {quiet.length > 1 ? (
          <details className="group/quiet">
            <summary className="flex h-7 cursor-pointer items-center gap-[7px] rounded-md px-1.5 text-[11.5px] text-muted-foreground hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-primary">
              <CircleCheck aria-hidden="true" className="size-[13px] text-emphasis" />
              {active.length
                ? t('board.gitStatus.otherCleanCount', { count: quiet.length })
                : t('board.gitStatus.cleanCount', { count: quiet.length })}
              <ChevronDown aria-hidden="true" className="ml-auto size-3.5 transition-transform duration-150 ease-out group-open/quiet:rotate-180" />
            </summary>
            {quiet.map(renderRow)}
          </details>
        ) : quiet.map(renderRow)}
      </div>
    </div>
  );
}
