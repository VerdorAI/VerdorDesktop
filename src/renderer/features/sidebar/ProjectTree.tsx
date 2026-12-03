import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, FolderGit2, GitBranch, Pin } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { type SidebarSessionIndicator, useUiStore } from '@/stores/ui.store';
import {
  SESSION_INDICATOR_META,
  buildSidebarStatusSections,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatSessionMountBadge,
  matchesRepoFilter,
  parseLatestSeq,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
} from './projectTreeHelpers';
import {
  SessionContextMenu,
  type SessionContextMenuAnchor,
} from './SessionContextMenu';

export {
  buildSidebarStatusSections,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatSessionMountBadge,
  matchesRepoFilter,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
};

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ProjectTree} 组件属性（保留历史组件名以兼容所有调用方，内部渲染三状态视图）。
 */
export interface ProjectTreeProps {
  /** 选中某个历史对话或上下文菜单完成导航跳转后的回调（常用于收起移动端抽屉或 Hover Peek）。 */
  onSelectSession?: (sessionId: string) => void;

  /** 兼容保留的新建会话回调。 */
  onNewSessionInProject?: (workspaceRoot: string) => void;

  /**
   * 当右键上下文菜单或重命名/删除确认弹窗开启/关闭时通知父级组件，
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
 * `[Renderer]` 侧边栏三状态视图（`等待查阅` / `进行中` / `等待中`），替代传统文件夹目录树。
 *
 * @remarks
 * 承接 `design/0007 §3` 与 `design/0016`：
 * - **三段注意力分区**：`等待查阅`（待审批含 `request_project_mount` + 未读，空态隐藏）→ `进行中`（Running，空态隐藏）→ `等待中`（常规与历史会话）；
 * - **隐藏滚动条**：根列表应用 `no-scrollbar` 类实现无视觉轨道的平滑纵向滚动；
 * - **唯一置顶红线**：仅支持对话级别置顶并在行尾最末以 Lucide `Pin`（`1.75px`）图标展示，严禁星标符号；
 * - **克制项目微标**：0 挂载不显、1 挂载显仓库名、N 挂载显 `<主仓名> +(N-1)`；
 * - **互斥状态点与顺序**：单条对话按 `approval_needed > running > unread > idle` 渲染状态圆点，且状态圆点始终位于置顶 `Pin` 图标之前。
 */
export const ProjectTree: React.FC<ProjectTreeProps> = ({
  onSelectSession,
  onOverlayLockChange,
  className,
}) => {
  const navigate = useNavigate();

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);
  const activeSessionPendingApprovals = useSessionStore((s) => s.view.pendingApprovals);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);

  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const markSessionRead = useUiStore((s) => s.markSessionRead);
  const pushToast = useUiStore((s) => s.pushToast);

  const selectedFilterRepo = React.useMemo(
    () =>
      selectedFilterRepoId
        ? registeredRepos.find((r) => r.repoId === selectedFilterRepoId) ?? null
        : null,
    [registeredRepos, selectedFilterRepoId],
  );

  const sections = React.useMemo(
    () =>
      buildSidebarStatusSections({
        sessions,
        activeSessionId,
        isActiveTurnRunning: activeTurn?.status === 'running',
        pendingApprovalBySession,
        sessionReadSeq,
        pinnedSessionIds,
        localSessionAliases,
        projectsById,
        query: sidebarQuery,
        filterRepo: selectedFilterRepo,
        subSessionsByParentId,
        activeSessionPendingApprovals,
      }),
    [
      activeSessionId,
      activeSessionPendingApprovals,
      activeTurn?.status,
      localSessionAliases,
      pendingApprovalBySession,
      pinnedSessionIds,
      projectsById,
      selectedFilterRepo,
      sessionReadSeq,
      sessions,
      sidebarQuery,
      subSessionsByParentId,
    ],
  );

  const hasQuery = sidebarQuery.trim().length > 0;

  const [contextMenuAnchor, setContextMenuAnchor] =
    React.useState<SessionContextMenuAnchor | null>(null);
  const [menuOverlayLocked, setMenuOverlayLocked] = React.useState(false);

  React.useEffect(() => {
    onOverlayLockChange?.(menuOverlayLocked);
  }, [menuOverlayLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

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
      data-view-mode="status-three-tier"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto no-scrollbar px-2.5 py-2 space-y-3',
        className,
      )}
    >
      {sections.length === 0 ? (
        <div className="rounded-lg px-2.5 py-4 text-[12.5px] leading-relaxed text-muted-foreground/85">
          {hasQuery ? (
            <>未匹配到符合「{sidebarQuery.trim()}」的对话。</>
          ) : selectedFilterRepo ? (
            <div className="space-y-1.5">
              <div>暂无挂载「{selectedFilterRepo.displayName}」的对话。</div>
              <button
                type="button"
                onClick={() => setSelectedFilterRepoId(null)}
                className="text-[12px] font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
              >
                查看全部对话
              </button>
            </div>
          ) : (
            <>暂无对话记录。点击上方「新对话」直接开聊，无需预先绑定文件夹。</>
          )}
        </div>
      ) : (
        <div className="space-y-3 pb-2">
          {sections.map((section) => (
            <section
              key={section.id}
              aria-label={section.label}
              data-slot="sidebar-status-section"
              data-status-group={section.id}
              className="space-y-1"
            >
              <div className="flex items-center justify-between px-2 text-[11px] font-medium text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  {section.id === 'needs_review' ? (
                    <span className="size-1.5 rounded-full bg-amber" aria-hidden="true" />
                  ) : section.id === 'running' ? (
                    <span className="size-1.5 rounded-full bg-primary dot-running" aria-hidden="true" />
                  ) : null}
                  <span>{section.label}</span>
                </span>
                <span className="font-mono text-[10.5px] tabular opacity-75">
                  {section.items.length}
                </span>
              </div>

              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const {
                    session,
                    displayTitle,
                    indicator,
                    isPinned,
                    mountBadge,
                    activeSubSessionCount,
                  } = item;
                  const isActive = session.sessionId === activeSessionId;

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
                        data-status-group={section.id}
                        data-pinned={isPinned ? 'true' : 'false'}
                        data-active-subsessions={activeSubSessionCount}
                        title={
                          mountBadge ? `${displayTitle}\n${mountBadge.title}` : displayTitle
                        }
                        className={cn(
                          'flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer',
                          isActive
                            ? 'bg-sidebar-accent font-medium text-foreground'
                            : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] leading-snug">{displayTitle}</div>
                          {mountBadge ? (
                            <div
                              data-slot="session-mount-badge"
                              className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10.5px] text-muted-foreground/80"
                            >
                              <FolderGit2 className="size-2.5 shrink-0 opacity-75" strokeWidth={1.75} />
                              <span className="truncate">{mountBadge.label}</span>
                            </div>
                          ) : null}
                        </div>

                        <span className="flex shrink-0 items-center gap-1.5 group-hover/s:hidden">
                          {activeSubSessionCount > 0 ? (
                            <span
                              data-slot="session-subsession-badge"
                              data-active-subsessions={activeSubSessionCount}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted/75 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground tabular"
                              title={`${activeSubSessionCount} 个活跃子会话`}
                              aria-label={`${activeSubSessionCount} 个活跃子会话`}
                            >
                              <GitBranch className="size-2.5 shrink-0 opacity-80" strokeWidth={1.75} />
                              <span>{activeSubSessionCount}</span>
                            </span>
                          ) : null}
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
            </section>
          ))}
        </div>
      )}

      {/* 右键 / ⋯ 统一上下文菜单 (Z-30) 与 重命名 / 删除确认弹窗 (Z-40) */}
      <SessionContextMenu
        anchor={contextMenuAnchor}
        onClose={() => setContextMenuAnchor(null)}
        onOverlayLockChange={setMenuOverlayLocked}
        onNavigateDone={() => onSelectSession?.('')}
      />
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';
