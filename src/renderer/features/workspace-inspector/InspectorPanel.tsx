import * as React from 'react';
import { X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, type InspectorTab } from '@/stores/workspace.store';
import { CheckpointsTab } from './CheckpointsTab';
import { GitChangesTab } from './GitChangesTab';
import { WorktreesTab } from './WorktreesTab';

export interface InspectorPanelProps {
  /** Whether to show the top-right close button (default true for split/drawer panel, false for full page). */
  showCloseButton?: boolean;
  /** Optional custom close callback; defaults to `useUiStore.getState().setInspectorOpen(false)`. */
  onClose?: () => void;
  /** Visual framing: `card` uses rounded-2xl independent panel; `flush` fills parent Drawer/Page cleanly. */
  surface?: 'card' | 'flush';
  className?: string;
}

/**
 * Standalone workspace inspector panel (`变更 Diff` / `Worktree` / `检查点`).
 * Retained for `/nodes/$nodeId/workspace` standalone route compatibility while the
 * primary workbench uses the v2 floating `RightSideStack` (`@/features/right-side`).
 */
export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  showCloseButton = true,
  onClose,
  surface = 'card',
  className,
}) => {
  const inspectorTab = useWorkspaceStore((s) => s.inspectorTab);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const loadWorkspaceGit = useWorkspaceStore((s) => s.loadWorkspaceGit);
  const setRightOpen = useUiStore((s) => s.setRightOpen);

  const session = useSessionStore((s) => s.view.session);
  const targetRoot = session?.effectiveCwd || session?.workspaceRoot || workspaceRoot;

  const lastLoadedRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!targetRoot || lastLoadedRef.current === targetRoot) return;
    lastLoadedRef.current = targetRoot;
    void loadWorkspaceGit(targetRoot);
  }, [targetRoot, loadWorkspaceGit]);

  const changedCount = gitStatus?.changes?.length ?? 0;

  return (
    <div
      data-slot="inspector-panel"
      className={cn(
        'contain-panel flex h-full flex-col overflow-hidden bg-card text-card-foreground',
        surface === 'card' &&
          'rounded-2xl border border-border shadow-[0_1px_4px_rgba(0,0,0,0.04)]',
        className,
      )}
    >
      <Tabs
        value={inspectorTab}
        onValueChange={(value) => setInspectorTab(value as InspectorTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <TabsList>
            <TabsTrigger value="diff">
              <span>变更 Diff</span>
              {changedCount > 0 ? (
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {changedCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="worktrees">
              <span>Worktree</span>
              {worktrees.length > 0 ? (
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {worktrees.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="checkpoints">检查点</TabsTrigger>
          </TabsList>

          {showCloseButton ? (
            <button
              type="button"
              onClick={onClose ?? (() => setRightOpen(false))}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              aria-label="关闭检查器面板"
              title="关闭面板"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <TabsContent value="diff">
            <GitChangesTab />
          </TabsContent>
          <TabsContent value="worktrees">
            <WorktreesTab />
          </TabsContent>
          <TabsContent value="checkpoints">
            <CheckpointsTab />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
};
InspectorPanel.displayName = 'InspectorPanel';

export interface WorkspacePageProps {
  className?: string;
}

/**
 * Standalone route view for `/nodes/$nodeId/workspace` (`ZephyrRouteViews.WorkspaceView`).
 * Centers the three-tab workspace inspector on the main canvas.
 */
export const WorkspacePage: React.FC<WorkspacePageProps> = ({ className }) => (
  <div
    data-slot="workspace-page"
    className={cn(
      'contain-panel flex h-full w-full flex-col overflow-hidden bg-background p-4 sm:p-6',
      className,
    )}
  >
    <div className="mx-auto flex min-h-0 w-full max-w-[920px] flex-1 flex-col">
      <InspectorPanel showCloseButton={false} surface="card" className="min-h-0 flex-1" />
    </div>
  </div>
);
WorkspacePage.displayName = 'WorkspacePage';
