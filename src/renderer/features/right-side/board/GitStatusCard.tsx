import { FileDiff, GitBranch } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, boardActionClass, boardBadgeClass } from './BoardCard';

export function GitStatusCard({ git, paneIdx, firstChange }: {
  git: LiveOverviewSnapshot['git'];
  paneIdx: 0 | 1;
  firstChange?: string;
}) {
  const openDiff = () => {
    const workspace = useWorkspaceStore.getState();
    workspace.setGitTargetRoot(null);
    workspace.openRightSideForDiff(firstChange, paneIdx);
  };
  return (
    <BoardCard icon={GitBranch} title="Git" aside={git.isGitRepo && (
      <button type="button" className={boardActionClass} onClick={openDiff}>
        <FileDiff className="size-3.5" /> Diff
      </button>
    )}>
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={git.branch}>
          {[git.branch, git.summary].filter(Boolean).join(' · ')}
        </span>
        {git.isGitRepo && <span aria-label={`领先 ${git.ahead}，落后 ${git.behind}`} className={boardBadgeClass}>↑{git.ahead} ↓{git.behind}</span>}
      </div>
    </BoardCard>
  );
}
