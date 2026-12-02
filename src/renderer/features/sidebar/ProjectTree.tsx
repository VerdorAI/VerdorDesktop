import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChevronRight, Ellipsis, Folder, Pin, Plus } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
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
import {
  groupSessionsByProject,
  type ProjectSessionGroup,
  useSessionStore,
} from '@/stores/session.store';
import {
  deriveSidebarSessionIndicator,
  type SidebarSessionIndicator,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  SessionContextMenu,
  type SessionContextMenuAnchor,
} from './SessionContextMenu';

export interface FilterProjectGroupsOptions {
  query?: string;
  pinnedSessionIds?: readonly string[];
  localSessionAliases?: Readonly<Record<string, string>>;
}

export interface ProjectTreeProps {
  /** Called after selecting a session (e.g. closing mobile drawer or Hover Peek). */
  onSelectSession?: (sessionId: string) => void;
  /** Called when creating a new conversation inside a specific workspace root. */
  onNewSessionInProject?: (workspaceRoot: string) => void;
  /** Notifies parent when context menu or modal overlays are open (locks Hover Peek). */
  onOverlayLockChange?: (locked: boolean) => void;
  className?: string;
}

function parseSessionTimestamp(
  session: Pick<SessionSummary__Output, 'updatedUnixMs' | 'createdUnixMs'>,
): number {
  return Number.parseInt(session.updatedUnixMs || session.createdUnixMs || '0', 10) || 0;
}

function parseLatestSeq(session: Pick<SessionSummary__Output, 'latestSeq'>): number {
  return Number.parseInt(session.latestSeq || '0', 10) || 0;
}

/**
 * Resolves the display title of a conversation row, preferring local alias over raw title.
 */
export function resolveSessionDisplayTitle(
  session: Pick<SessionSummary__Output, 'sessionId' | 'title'>,
  localSessionAliases?: Readonly<Record<string, string>>,
): string {
  const alias = localSessionAliases?.[session.sessionId]?.trim();
  if (alias) return alias;
  const title = session.title?.trim();
  if (title) return title;
  return '新对话';
}

/**
 * Pure comparator helper sorting conversations within a single project group:
 * 1. Pinned conversations (`pinnedSessionIds`) come first in pin order.
 * 2. Unpinned conversations are sorted by `updatedUnixMs || createdUnixMs` descending.
 */
export function sortSessionsWithPins<
  T extends Pick<SessionSummary__Output, 'sessionId' | 'updatedUnixMs' | 'createdUnixMs'>,
>(sessions: readonly T[], pinnedSessionIds: readonly string[]): T[] {
  const pinRank = new Map<string, number>();
  pinnedSessionIds.forEach((id, index) => {
    if (!pinRank.has(id)) {
      pinRank.set(id, index);
    }
  });

  return [...sessions].sort((a, b) => {
    const rankA = pinRank.get(a.sessionId);
    const rankB = pinRank.get(b.sessionId);
    const pinnedA = rankA !== undefined;
    const pinnedB = rankB !== undefined;

    if (pinnedA !== pinnedB) {
      return pinnedA ? -1 : 1;
    }
    if (pinnedA && pinnedB && rankA !== rankB) {
      return rankA - rankB;
    }
    return parseSessionTimestamp(b) - parseSessionTimestamp(a);
  });
}

/**
 * Pure filter & sort pipeline for Sidebar project groups:
 * - Never pins or reorders project folders (folder pinning is strictly disallowed).
 * - Sorts conversations inside each project group via `sortSessionsWithPins`.
 * - Matches `query` against project name, workspace root, raw session title, and local aliases.
 */
export function filterProjectGroups(
  groups: readonly ProjectSessionGroup[],
  options: FilterProjectGroupsOptions = {},
): ProjectSessionGroup[] {
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const pinnedSessionIds = options.pinnedSessionIds ?? [];
  const localSessionAliases = options.localSessionAliases ?? {};
  const filtered: ProjectSessionGroup[] = [];

  for (const group of groups) {
    const orderedSessions = sortSessionsWithPins(group.sessions, pinnedSessionIds);
    if (!normalizedQuery) {
      filtered.push({
        ...group,
        sessions: orderedSessions,
        sessionCount: orderedSessions.length,
      });
      continue;
    }

    const projectMatched =
      group.projectName.toLowerCase().includes(normalizedQuery) ||
      group.workspaceRoot.toLowerCase().includes(normalizedQuery);

    const matchedSessions = projectMatched
      ? orderedSessions
      : orderedSessions.filter((session) => {
          const rawTitle = (session.title ?? '').toLowerCase();
          const alias = (localSessionAliases[session.sessionId] ?? '').toLowerCase();
          return rawTitle.includes(normalizedQuery) || alias.includes(normalizedQuery);
        });

    if (matchedSessions.length > 0) {
      filtered.push({
        ...group,
        sessions: matchedSessions,
        sessionCount: matchedSessions.length,
      });
    }
  }

  return filtered;
}

function renderIndicatorDot(indicator: SidebarSessionIndicator): React.ReactNode {
  if (indicator === 'approval_needed') {
    return (
      <span
        data-slot="session-status-dot"
        data-indicator="approval_needed"
        className="size-1.5 shrink-0 rounded-full bg-amber"
        title="有待决审批"
        aria-label="有待决审批"
      />
    );
  }
  if (indicator === 'running') {
    return (
      <span
        data-slot="session-status-dot"
        data-indicator="running"
        className="size-1.5 shrink-0 rounded-full bg-primary dot-running"
        title="运行中"
        aria-label="运行中"
      />
    );
  }
  if (indicator === 'unread') {
    return (
      <span
        data-slot="session-status-dot"
        data-indicator="unread"
        className="size-1.5 shrink-0 rounded-full bg-foreground/45"
        title="未读更新"
        aria-label="未读更新"
      />
    );
  }
  return null;
}

/**
 * Collapsible 「项目（工作区仓库）→ 二级对话列表」 tree with hidden scrollbar (`no-scrollbar`),
 * conversation-only pinning (trailing Lucide `Pin` icon), mutually exclusive status dots,
 * and right-click / ellipsis `SessionContextMenu`.
 */
export const ProjectTree: React.FC<ProjectTreeProps> = ({
  onSelectSession,
  onNewSessionInProject,
  onOverlayLockChange,
  className,
}) => {
  const navigate = useNavigate();

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const markSessionRead = useUiStore((s) => s.markSessionRead);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const rawGroups = React.useMemo(
    () => groupSessionsByProject(sessions, pendingApprovalBySession),
    [sessions, pendingApprovalBySession],
  );

  const visibleGroups = React.useMemo(
    () =>
      filterProjectGroups(rawGroups, {
        query: sidebarQuery,
        pinnedSessionIds,
        localSessionAliases,
      }),
    [localSessionAliases, pinnedSessionIds, rawGroups, sidebarQuery],
  );

  const hasQuery = sidebarQuery.trim().length > 0;

  // Keep user's explicit expand/collapse choices; first two projects start expanded.
  const [collapsedMap, setCollapsedMap] = React.useState<Record<string, boolean>>({});
  const [addDialogOpen, setAddDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState('');
  const [contextMenuAnchor, setContextMenuAnchor] =
    React.useState<SessionContextMenuAnchor | null>(null);
  const [menuOverlayLocked, setMenuOverlayLocked] = React.useState(false);

  React.useEffect(() => {
    onOverlayLockChange?.(addDialogOpen || menuOverlayLocked);
  }, [addDialogOpen, menuOverlayLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  const isExpanded = React.useCallback(
    (groupKey: string, index: number): boolean => {
      if (hasQuery) return true;
      if (groupKey in collapsedMap) {
        return !collapsedMap[groupKey];
      }
      return index < 2;
    },
    [collapsedMap, hasQuery],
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
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: activeNodeId },
        });
      }
      onNewSessionInProject?.(workspaceRoot);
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
    (session: SessionSummary__Output) => {
      const latestSeq = parseLatestSeq(session);
      if (latestSeq > 0) {
        markSessionRead(session.sessionId, latestSeq);
      }
      onSelectSession?.(session.sessionId);
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: activeNodeId, sessionId: session.sessionId },
        });
      } else {
        void useSessionStore.getState().selectSession(session.sessionId);
      }
    },
    [activeNodeId, markSessionRead, navigate, onSelectSession],
  );

  const handleQuickPinToggle = React.useCallback(
    (event: React.MouseEvent, sessionId: string) => {
      event.stopPropagation();
      const wasPinned = pinnedSessionIds.includes(sessionId);
      togglePinSession(sessionId);
      pushToast(wasPinned ? '已取消置顶对话' : '已置顶对话');
    },
    [pinnedSessionIds, pushToast, togglePinSession],
  );

  const handleOpenContextMenuFromButton = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, session: SessionSummary__Output) => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      setContextMenuAnchor({
        session,
        x: rect.right + 4,
        y: rect.top,
      });
    },
    [],
  );

  const handleRowContextMenu = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenuAnchor({
        session,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [],
  );

  return (
    <div
      data-slot="project-tree"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto no-scrollbar px-2.5 py-2 space-y-2.5',
        className,
      )}
    >
      <div className="flex items-center justify-between px-2 text-[11.5px] font-medium text-muted-foreground">
        <span>
          项目 <span className="tabular opacity-75">({visibleGroups.length})</span>
        </span>
        <button
          type="button"
          onClick={() => void handleAddProject()}
          className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
          title="添加项目工作区"
          aria-label="添加项目工作区"
        >
          <Plus className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {visibleGroups.length === 0 ? (
        <div className="rounded-lg px-2.5 py-4 text-[12.5px] leading-relaxed text-muted-foreground/85">
          {hasQuery ? (
            <>未匹配到符合「{sidebarQuery.trim()}」的项目或对话。</>
          ) : (
            <>暂无项目对话记录。点击上方「新对话」或右上角添加按钮选择工作区目录开始。</>
          )}
        </div>
      ) : (
        <div className="space-y-2 pb-2">
          {visibleGroups.map((group, idx) => {
            const groupKey = group.workspaceRoot || '__unassigned__';
            const expanded = isExpanded(groupKey, idx);
            const hasActiveChild = group.sessions.some((s) => s.sessionId === activeSessionId);

            const hasGroupApproval = group.sessions.some(
              (s) => (pendingApprovalBySession[s.sessionId] ?? 0) > 0,
            );
            const hasGroupRunning = group.sessions.some(
              (s) =>
                s.turnStatus === 'TURN_STATUS_RUNNING' ||
                (s.sessionId === activeSessionId && activeTurn?.status === 'running'),
            );

            return (
              <div key={groupKey} className="space-y-0.5" data-project-group={groupKey}>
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
                      strokeWidth={1.75}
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
                    {!expanded && hasGroupApproval ? (
                      <span
                        className="size-1.5 rounded-full bg-amber"
                        title="该项目下存在待审批对话"
                        aria-label="该项目下存在待审批对话"
                      />
                    ) : !expanded && hasGroupRunning ? (
                      <span
                        className="size-1.5 rounded-full bg-primary dot-running"
                        title="该项目下存在运行中对话"
                        aria-label="该项目下存在运行中对话"
                      />
                    ) : null}

                    <span
                      className="px-1 font-mono text-[11.5px] text-muted-foreground tabular"
                      title={`该项目下已开 ${group.sessions.length} 个对话`}
                    >
                      {group.sessions.length}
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
                      <Plus className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="ml-3.5 space-y-0.5 border-l border-sidebar-border pl-2">
                    {group.sessions.map((session) => {
                      const isActive = session.sessionId === activeSessionId;
                      const isPinned = pinnedSessionIds.includes(session.sessionId);
                      const displayTitle = resolveSessionDisplayTitle(session, localSessionAliases);
                      const isStreaming =
                        session.turnStatus === 'TURN_STATUS_RUNNING' ||
                        (isActive && activeTurn?.status === 'running');
                      const indicator = deriveSidebarSessionIndicator({
                        sessionId: session.sessionId,
                        activeSessionId,
                        pendingApprovalCount: pendingApprovalBySession[session.sessionId] ?? 0,
                        isStreaming,
                        latestSeq: parseLatestSeq(session),
                        lastReadSeq: sessionReadSeq[session.sessionId] ?? 0,
                      });

                      return (
                        <div
                          key={session.sessionId}
                          className="group/s relative flex items-center"
                          onContextMenu={(event) => handleRowContextMenu(event, session)}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSession(session)}
                            data-sid={session.sessionId}
                            data-pinned={isPinned ? 'true' : 'false'}
                            title={displayTitle}
                            className={cn(
                              'flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-left text-[13px] tx-fast cursor-pointer',
                              isActive
                                ? 'bg-sidebar-accent font-medium text-foreground'
                                : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
                            )}
                          >
                            <span className="min-w-0 flex-1 truncate">{displayTitle}</span>

                            <span className="flex shrink-0 items-center gap-1.5 group-hover/s:hidden">
                              {renderIndicatorDot(indicator)}
                              {isPinned ? (
                                <span
                                  data-slot="session-pin-indicator"
                                  className="flex shrink-0 items-center text-primary/85"
                                  title="已置顶对话"
                                  aria-label="已置顶对话"
                                >
                                  <Pin className="size-3" strokeWidth={1.75} />
                                </span>
                              ) : null}
                            </span>
                          </button>

                          <div className="absolute right-1 hidden items-center gap-0.5 group-hover/s:flex">
                            <button
                              type="button"
                              onClick={(event) => handleQuickPinToggle(event, session.sessionId)}
                              className={cn(
                                'flex size-5 items-center justify-center rounded tx-fast cursor-pointer',
                                isPinned
                                  ? 'bg-background/80 text-primary hover:bg-background'
                                  : 'text-muted-foreground hover:bg-background/80 hover:text-foreground',
                              )}
                              title={isPinned ? '取消置顶对话' : '置顶对话'}
                              aria-label={isPinned ? '取消置顶对话' : '置顶对话'}
                            >
                              <Pin className="size-3" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              onClick={(event) => handleOpenContextMenuFromButton(event, session)}
                              className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                              title="对话操作"
                              aria-label="对话操作"
                            >
                              <Ellipsis className="size-3.5" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* 右键 / ⋯ 统一上下文菜单 (Z-30) 与 重命名 / 删除确认弹窗 (Z-40) */}
      <SessionContextMenu
        anchor={contextMenuAnchor}
        onClose={() => setContextMenuAnchor(null)}
        onOverlayLockChange={setMenuOverlayLocked}
        onNavigateDone={() => onSelectSession?.('')}
      />

      {/* Web 运行态或手动添加工作区目录弹窗 */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="z-[var(--z-modal)] max-w-md">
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
                onChange={(event) => setManualPath(event.target.value)}
                placeholder="/Users/name/Projects/my-repo"
                autoFocus
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddDialogOpen(false)}
              >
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
