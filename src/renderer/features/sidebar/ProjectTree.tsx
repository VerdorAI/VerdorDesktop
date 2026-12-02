import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChevronRight, Folder, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getZephyrClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { groupSessionsByProject, useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface ProjectTreeProps {
  /** Called after selecting a session (e.g. closing mobile drawer). */
  onSelectSession?: (sessionId: string) => void;
  /** Called when creating a new conversation inside a specific workspace root. */
  onNewSessionInProject?: (workspaceRoot: string) => void;
  className?: string;
}

/**
 * Collapsible 「项目（工作区仓库）→ 项目内对话计数与二级对话列表」 tree.
 * Strictly aligned with `0006-desktop-workbench-v1.html` L275-359 & `design/0006 §3.1`.
 */
export const ProjectTree: React.FC<ProjectTreeProps> = ({
  onSelectSession,
  onNewSessionInProject,
  className,
}) => {
  const navigate = useNavigate();
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const groups = React.useMemo(
    () => groupSessionsByProject(sessions, pendingApprovalBySession),
    [sessions, pendingApprovalBySession],
  );

  // Track explicitly collapsed workspace roots; groups default to expanded (or collapse when >= 3rd group if untouched).
  const [collapsedMap, setCollapsedMap] = React.useState<Record<string, boolean>>({});
  const [addDialogOpen, setAddDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState('');

  const isExpanded = React.useCallback(
    (groupKey: string, index: number): boolean => {
      if (groupKey in collapsedMap) {
        return !collapsedMap[groupKey];
      }
      // Keep the first two active projects expanded by default, mirroring the v1 prototype.
      return index < 2;
    },
    [collapsedMap],
  );

  const toggleGroup = (groupKey: string, currentlyExpanded: boolean) => {
    setCollapsedMap((prev) => ({
      ...prev,
      [groupKey]: currentlyExpanded,
    }));
  };

  const handleOpenNewInProject = React.useCallback(
    (workspaceRoot: string) => {
      openNewSessionDraft(workspaceRoot);
      if (workspaceRoot) {
        setWorkspaceRoot(workspaceRoot);
      }
      if (onNewSessionInProject) {
        onNewSessionInProject(workspaceRoot);
        return;
      }
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: activeNodeId },
        });
      }
    },
    [activeNodeId, navigate, onNewSessionInProject, openNewSessionDraft, setWorkspaceRoot],
  );

  const handleAddProject = React.useCallback(async () => {
    if (capabilities.canSelectLocalDir) {
      try {
        const picked = await getZephyrClient().selectDirectory();
        if (picked) {
          handleOpenNewInProject(picked);
        }
        return;
      } catch {
        // Fall back to manual path input dialog if native picker is unavailable.
      }
    }
    setManualPath('');
    setAddDialogOpen(true);
  }, [capabilities.canSelectLocalDir, handleOpenNewInProject]);

  const handleConfirmManualProject = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = manualPath.trim();
    if (!trimmed) return;
    setAddDialogOpen(false);
    setManualPath('');
    handleOpenNewInProject(trimmed);
  };

  const handleSelectSession = React.useCallback(
    (sessionId: string) => {
      if (onSelectSession) {
        onSelectSession(sessionId);
      }
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: activeNodeId, sessionId },
        });
      } else {
        void useSessionStore.getState().selectSession(sessionId);
      }
    },
    [activeNodeId, navigate, onSelectSession],
  );

  return (
    <div className={cn('flex-1 overflow-y-auto px-2.5 py-2 space-y-3', className)}>
      <div className="flex items-center justify-between px-2 text-[11.5px] font-medium text-muted-foreground">
        <span>
          项目 <span className="tabular opacity-75">({groups.length})</span>
        </span>
        <button
          type="button"
          onClick={() => void handleAddProject()}
          className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
          title="添加项目工作区"
          aria-label="添加项目"
        >
          <Plus className="size-3.5" strokeWidth={1.9} />
        </button>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-lg px-2.5 py-4 text-[12.5px] leading-relaxed text-muted-foreground/85">
          暂无项目对话记录。点击上方「新对话」或右侧
          <span className="mx-1 font-mono text-foreground">+</span>
          选择工作区目录开始。
        </div>
      ) : (
        <div className="space-y-2.5">
          {groups.map((group, idx) => {
            const groupKey = group.workspaceRoot || '__unassigned__';
            const expanded = isExpanded(groupKey, idx);
            const hasActiveChild = group.sessions.some((s) => s.sessionId === activeSessionId);

            return (
              <div key={groupKey} className="space-y-0.5">
                <div
                  className={cn(
                    'group flex h-8 items-center justify-between rounded-lg px-2 text-[13px] font-medium tx-fast hover:bg-sidebar-accent/70 hover:text-foreground',
                    hasActiveChild ? 'text-foreground' : 'text-sidebar-foreground',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(groupKey, expanded)}
                    aria-expanded={expanded}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                  >
                    <ChevronRight
                      className={cn(
                        'size-3.5 shrink-0 text-muted-foreground tx-fast',
                        expanded && 'rotate-90',
                      )}
                      strokeWidth={1.8}
                    />
                    <Folder
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                    <span className="truncate" title={group.workspaceRoot || group.projectName}>
                      {group.projectName}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {group.pendingApprovalCount > 0 && !expanded ? (
                      <span
                        className="size-1.5 rounded-full bg-amber"
                        title={`该项目下有 ${group.pendingApprovalCount} 项待审批`}
                      />
                    ) : null}
                    <span
                      className="px-1 font-mono text-[11.5px] text-muted-foreground tabular"
                      title={`该项目下已开 ${group.sessionCount} 个对话`}
                    >
                      {group.sessionCount}
                    </span>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleOpenNewInProject(group.workspaceRoot);
                      }}
                      className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                      title={`在 ${group.projectName} 中新建对话`}
                      aria-label={`在 ${group.projectName} 中新建对话`}
                    >
                      <Plus className="size-3" strokeWidth={2} />
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="ml-3.5 space-y-0.5 border-l border-sidebar-border pl-2">
                    {group.sessions.map((session) => {
                      const isActive = session.sessionId === activeSessionId;
                      const pendingCount = pendingApprovalBySession[session.sessionId] ?? 0;
                      const sessionTitle =
                        session.title?.trim() || `会话 ${session.sessionId.slice(0, 8)}`;

                      return (
                        <button
                          key={session.sessionId}
                          type="button"
                          onClick={() => handleSelectSession(session.sessionId)}
                          data-sid={session.sessionId}
                          className={cn(
                            'flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[13px] tx-fast cursor-pointer',
                            isActive
                              ? 'bg-sidebar-accent font-medium text-foreground'
                              : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
                          )}
                        >
                          <span className="truncate">{sessionTitle}</span>
                          {pendingCount > 0 ? (
                            <span
                              className="size-1.5 shrink-0 rounded-full bg-amber"
                              title={`有 ${pendingCount} 项待决审批`}
                              aria-label="有待决审批"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* Web 运行态或手动添加工作区目录弹窗 */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>添加项目工作区</DialogTitle>
            <DialogDescription>
              输入目标节点上项目仓库的绝对路径，随后将在该工作区上下文中开启新对话。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmManualProject} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="zephyr-manual-workspace-root"
                className="text-[12.5px] font-medium text-foreground"
              >
                工作区路径
              </label>
              <input
                id="zephyr-manual-workspace-root"
                type="text"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="/Users/name/Projects/my-repo"
                autoFocus
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none"
              />
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setAddDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={!manualPath.trim()}>
                以此目录新建对话
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';
