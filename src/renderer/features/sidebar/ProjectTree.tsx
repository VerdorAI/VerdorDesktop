import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, Pin, Plus } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { groupSessionsByProject, useSessionStore } from '@/stores/session.store';
import {
  deriveSidebarSessionIndicator,
  type SidebarSessionIndicator,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { AddWorkspaceDialog } from './AddWorkspaceDialog';
import { ProjectGroupHeader } from './ProjectGroupHeader';
import {
  SESSION_INDICATOR_META,
  filterProjectGroups,
  parseLatestSeq,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type FilterProjectGroupsOptions,
} from './projectTreeHelpers';
import {
  SessionContextMenu,
  type SessionContextMenuAnchor,
} from './SessionContextMenu';

export {
  filterProjectGroups,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type FilterProjectGroupsOptions,
};

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ProjectTree} 组件属性。
 */
export interface ProjectTreeProps {
  /** 选中某个历史对话或上下文菜单完成导航跳转后的回调（常用于收起移动端抽屉或 Hover Peek）。 */
  onSelectSession?: (sessionId: string) => void;

  /** 点击项目行 `+` 或添加工作区后触发的新建会话回调，参数为目标工作区绝对路径。 */
  onNewSessionInProject?: (workspaceRoot: string) => void;

  /**
   * 当右键上下文菜单、重命名/删除确认弹窗或添加工作区弹窗开启/关闭时通知父级组件，
   * 用于锁定 {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 防止鼠标移出时误折叠。
   */
  onOverlayLockChange?: (locked: boolean) => void;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 私有渲染辅助函数
// ==============================

// 根据互斥优先级状态标识渲染对话行末尾状态圆点（idle 状态返回 null）
function renderIndicatorDot(indicator: SidebarSessionIndicator): React.ReactNode {
  if (indicator === 'idle') {
    return null;
  }
  const meta = SESSION_INDICATOR_META[indicator];
  return (
    <span
      data-slot="session-status-dot"
      data-indicator={indicator}
      className={meta.className}
      title={meta.label}
      aria-label={meta.label}
    />
  );
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 可折叠「项目（工作区仓库）→ 二级对话列表」导航树。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate`）及 `sessionStore` / `connectionStore` / `workspaceStore` / `uiStore`：
 * - **隐藏滚动条**：根列表应用 `no-scrollbar` 类实现无视觉轨道的平滑纵向滚动；
 * - **唯一置顶红线**：仅支持对话级别置顶并在末尾通过 Lucide `Pin` 图标展示，严禁项目目录置顶与星标符号；
 * - **互斥状态点与顺序**：单条对话按 `approval_needed > running > unread > idle` 渲染状态圆点，且状态圆点始终位于置顶 `Pin` 图标之前；
 * - **浮层锁同步**：挂载 {@link SessionContextMenu} 与 {@link AddWorkspaceDialog}，任一打开时上报 `onOverlayLockChange(true)`，卸载时复位为 `false`。
 *
 * @param props - 组件属性 {@link ProjectTreeProps}
 * @returns 项目与对话树视图元素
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

  // 记录用户手动折叠/展开状态；默认仅前两个项目初始展开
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
        const picked = await getVerdorClient().selectDirectory();
        if (picked) {
          handleOpenNewInProject(picked);
        }
        return;
      } catch {
        // 原生目录选择器不可用时回退至手动路径输入弹窗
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
      setContextMenuAnchor({ session, x: rect.right + 4, y: rect.top });
    },
    [],
  );

  const handleRowContextMenu = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenuAnchor({ session, x: event.clientX, y: event.clientY });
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
                <ProjectGroupHeader
                  projectName={group.projectName}
                  workspaceRoot={group.workspaceRoot}
                  sessionCount={group.sessions.length}
                  expanded={expanded}
                  hasActiveChild={hasActiveChild}
                  hasGroupApproval={hasGroupApproval}
                  hasGroupRunning={hasGroupRunning}
                  onToggleExpand={() => toggleGroup(groupKey, expanded)}
                  onNewSession={() => handleOpenNewInProject(group.workspaceRoot)}
                />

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
      <AddWorkspaceDialog
        open={addDialogOpen}
        manualPath={manualPath}
        onOpenChange={setAddDialogOpen}
        onManualPathChange={setManualPath}
        onSubmit={handleConfirmManualProject}
      />
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';
