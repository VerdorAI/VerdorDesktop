import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  AlertCircle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FolderGit2,
  GitBranch,
  Globe,
  Loader2,
  MessageSquare,
  Pin,
  ShieldAlert,
} from 'lucide-react';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import type { SessionSummary__Output } from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { StatusMicroBadge, StatusSpine } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';
import {
  resolveSessionBackgroundBrowserControlState,
  useBrowserStore,
} from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  canRenameSessionTitle,
  MAX_SESSION_TITLE_LENGTH,
  renameSessionTitle,
  resolveEditableSessionTitle,
} from '@/stores/session-title';
import { useUiStore } from '@/stores/ui.store';
import {
  buildSidebarStatusSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatAgentDisplayLabel,
  formatCompactModelLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchesRepoFilter,
  parseLastReadSeq,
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
import { SessionHoverLayer } from './SessionDetailHoverCard';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { StatusColorLegendHoverCard } from './StatusColorLegendHoverCard';
import { resolveTagColorOption, resolveTagIcon } from './tagRegistry';

export {
  buildSidebarStatusSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatCompactModelLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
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
 * {@link ProjectTree} 组件属性（保留历史组件名以兼容所有调用方，内部渲染方向 A 三级分层恒高书脊列表）。
 */
const EMPTY_PENDING_APPROVALS: readonly never[] = [];

export interface ProjectTreeProps {
  /** 选中某个历史对话或上下文菜单完成导航跳转后的回调（常用于收起移动端抽屉或 Hover Peek）。 */
  onSelectSession?: (sessionId: string) => void;
  /** 兼容保留的新建会话回调。 */
  onNewSessionInProject?: (workspaceRoot: string) => void;
  /** 右键菜单、弹窗或行内标题重命名打开/关闭时通知父级（用于锁定 Hover Peek 防误收回）。 */
  onOverlayLockChange?: (locked: boolean) => void;
  /**
   * 选中会话后延迟触发 `onSelectSession` 的毫秒数（供悬停预览抽屉避免双击重命名时首击过早收起）。
   * 路由与会话切换仍在首击同步触发，零切换延迟。
   *
   * @defaultValue 0
   */
  deferSelectNotifyMs?: number;
  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏三级优先级恒高书脊视图（`需处理` / `已完成待查看` / `已置顶·今天·近 7 天·更早`）。
 *
 * @remarks
 * 严格遵循 `design/0007`、`design/0026`、`design/0027` 与 `spec/0007` / `spec/0008`：
 * - **54px 四角恒高**：无论是否关联项目，单条会话卡片统一锁定 `h-[54px]`，零高度抖动；
 * - **左侧语义书脊色**：琥珀（待审批）、竹青脉搏（进行中）、朱红（已失败）、青金石藏蓝（已完成待查看），行内不重复冗余状态文字；
 * - **第一行前置 Agent 品牌标**：使用 {@link HarnessBrandIcon} 在对话标题最前方标识会话所属 Agent，行内不再展示模型名称（模型详情保留于 {@link SessionDetailHoverCard}）；
 * - **右下角纯净自选图标 Tag**：右下角仅呈现用户自选 Lucide 图标 + 标签名（超出以 `+N` 折叠），严禁在 Sidebar 行内直显 AI 标识（AI 来源退至 {@link SessionDetailHoverCard} 与编辑弹窗）；
 * - **重启零漂移**：自动同步合并后端 `lastReadSeq` 与本地持久化 `sessionReadSeq`。
 */
export const ProjectTree: React.FC<ProjectTreeProps> = ({
  onSelectSession,
  onOverlayLockChange,
  deferSelectNotifyMs = 0,
  className,
}) => {
  const navigate = useNavigate();

  const { archive } = useArchiveActions();
  const archiveSupported = useArchiveStore((s) => s.supported);
  const archivingSessionIds = useArchiveStore((s) => s.archivingSessionIds);
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const viewSessionId = useSessionStore((s) => s.view.session?.sessionId ?? null);
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const committedTurns = useSessionStore((s) => s.view.committedTurns);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);
  const activeSessionPendingApprovals = useSessionStore((s) => s.view.pendingApprovals);

  // 严格按 sessionId 隔离活跃视图：切换会话等待新快照返回的窗口期内，严禁把上一会话的运行态/待决策/子审批错扣到新会话头上（bugs/0093）。
  const isActiveViewSynced = Boolean(
    activeSessionId && !loadingSnapshot && viewSessionId === activeSessionId,
  );

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);

  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const sidebarKindFilter = useUiStore((s) => s.sidebarKindFilter);
  const setSidebarKindFilter = useUiStore((s) => s.setSidebarKindFilter);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const markSessionRead = useUiStore((s) => s.markSessionRead);
  const markSessionsReadBatch = useUiStore((s) => s.markSessionsReadBatch);
  const mergeRemoteReadSeqs = useUiStore((s) => s.mergeRemoteReadSeqs);
  const pushToast = useUiStore((s) => s.pushToast);
  const browserBySession = useBrowserStore((s) => s.bySession);
  const browserRemoteControlBySession = useBrowserStore((s) => s.remoteControlBySession);

  // 合并服务端持久化的 lastReadSeq，保障跨设备/重启后已读位点零回跳
  React.useEffect(() => {
    if (!sessions.length) return;
    const entries: Array<{ sessionId: string; seq: number }> = [];
    for (const session of sessions) {
      const remoteSeq = parseLastReadSeq(session);
      if (remoteSeq > 0) {
        entries.push({ sessionId: session.sessionId, seq: remoteSeq });
      }
    }
    if (entries.length > 0) {
      mergeRemoteReadSeqs(entries);
    }
  }, [mergeRemoteReadSeqs, sessions]);

  // 当前一直处于打开状态的活跃对话默认已读：随摘要最新序号推进同步刷新已读位点，避免切换后误标「已完成待查看」
  React.useEffect(() => {
    if (!activeSessionId || !sessions.length) return;
    const activeSummary = sessions.find((item) => item.sessionId === activeSessionId);
    if (!activeSummary) return;
    const latestSeq = parseLatestSeq(activeSummary);
    if (latestSeq > (sessionReadSeq[activeSessionId] ?? 0)) {
      markSessionRead(activeSessionId, latestSeq);
    }
  }, [activeSessionId, markSessionRead, sessionReadSeq, sessions]);

  const selectedFilterRepo = React.useMemo(
    () =>
      selectedFilterRepoId
        ? registeredRepos.find((r) => r.repoId === selectedFilterRepoId) ?? null
        : null,
    [registeredRepos, selectedFilterRepoId],
  );

  const pendingDecisionBySession = React.useMemo<Readonly<Record<string, number>>>(() => {
    if (!activeSessionId || !isActiveViewSynced) return {};
    if (hasPendingTimelineDecision(committedTurns, activeTurn, activeSessionPendingApprovals)) {
      return { [activeSessionId]: 1 };
    }
    return {};
  }, [activeSessionId, activeSessionPendingApprovals, activeTurn, committedTurns, isActiveViewSynced]);

  const syncedActiveTurnRunning = isActiveViewSynced && activeTurn?.status === 'running';
  const syncedActivePendingApprovals = isActiveViewSynced
    ? activeSessionPendingApprovals
    : EMPTY_PENDING_APPROVALS;

  const sections = React.useMemo(
    () =>
      buildSidebarStatusSections({
        sessions,
        activeSessionId,
        isActiveTurnRunning: syncedActiveTurnRunning,
        pendingApprovalBySession,
        pendingDecisionBySession,
        sessionReadSeq,
        pinnedSessionIds,
        localSessionAliases,
        projectsById,
        query: sidebarQuery,
        kindFilter: sidebarKindFilter,
        filterRepo: selectedFilterRepo,
        subSessionsByParentId,
        activeSessionPendingApprovals: syncedActivePendingApprovals,
      }),
    [
      activeSessionId,
      localSessionAliases,
      pendingApprovalBySession,
      pendingDecisionBySession,
      pinnedSessionIds,
      projectsById,
      selectedFilterRepo,
      sessionReadSeq,
      sessions,
      sidebarKindFilter,
      sidebarQuery,
      subSessionsByParentId,
      syncedActivePendingApprovals,
      syncedActiveTurnRunning,
    ],
  );

  // 汇总各状态计数供组头状态颜色说明 HoverCard 展示
  const statusCounts = React.useMemo(() => {
    let approval = 0;
    let running = 0;
    let failed = 0;
    let unread = 0;
    for (const sec of sections) {
      for (const item of sec.items) {
        if (item.indicator === 'approval_needed') approval += 1;
        else if (item.indicator === 'running') running += 1;
        else if (item.indicator === 'failed') failed += 1;
        else if (item.indicator === 'unread') unread += 1;
      }
    }
    return { approval, running, failed, unread };
  }, [sections]);

  const [collapsedGroups, setCollapsedGroups] = React.useState<
    Partial<Record<SidebarStatusGroup, boolean>>
  >({});
  const toggleGroupCollapsed = React.useCallback((groupId: SidebarStatusGroup) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const hasQuery = sidebarQuery.trim().length > 0;

  const [contextMenuAnchor, setContextMenuAnchor] =
    React.useState<SessionContextMenuAnchor | null>(null);
  const [menuOverlayLocked, setMenuOverlayLocked] = React.useState(false);
  const [editingSession, setEditingSession] = React.useState<{
    readonly sessionId: string;
    readonly initialTitle: string;
  } | null>(null);
  const [savingRenameSessionId, setSavingRenameSessionId] = React.useState<string | null>(null);
  const selectNotifyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSelectNotifyTimer = React.useCallback(() => {
    if (selectNotifyTimerRef.current !== null) {
      clearTimeout(selectNotifyTimerRef.current);
      selectNotifyTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    onOverlayLockChange?.(
      menuOverlayLocked || Boolean(editSessionModalId) || Boolean(editingSession),
    );
  }, [editSessionModalId, editingSession, menuOverlayLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      clearSelectNotifyTimer();
      onOverlayLockChange?.(false);
    };
  }, [clearSelectNotifyTimer, onOverlayLockChange]);

  React.useEffect(() => {
    if (!editingSession) return;
    const target = sessions.find((item) => item.sessionId === editingSession.sessionId);
    if (
      Boolean(editSessionModalId) ||
      Boolean(contextMenuAnchor) ||
      !canRenameSessionTitle(target, archivingSessionIds)
    ) {
      setEditingSession(null);
      setSavingRenameSessionId((prev) => (prev === editingSession.sessionId ? null : prev));
    }
  }, [archivingSessionIds, contextMenuAnchor, editSessionModalId, editingSession, sessions]);

  const handleSelectSession = React.useCallback(
    (session: SessionSummary__Output) => {
      if (useArchiveStore.getState().archivingSessionIds[session.sessionId]) return;
      const latestSeq = parseLatestSeq(session);
      if (latestSeq > 0) {
        markSessionRead(session.sessionId, latestSeq);
      }
      clearSelectNotifyTimer();
      if (onSelectSession) {
        if (deferSelectNotifyMs > 0) {
          selectNotifyTimerRef.current = setTimeout(() => {
            selectNotifyTimerRef.current = null;
            onSelectSession(session.sessionId);
          }, deferSelectNotifyMs);
        } else {
          onSelectSession(session.sessionId);
        }
      }
      // 将会话路由跳转标记为可中断过渡，避免目标会话携带大批量 Diff / 长对话时卡顿侧栏响应。
      React.startTransition(() => {
        if (activeNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: activeNodeId, sessionId: session.sessionId },
          });
        } else {
          void useSessionStore.getState().selectSession(session.sessionId);
        }
      });
    },
    [
      activeNodeId,
      clearSelectNotifyTimer,
      deferSelectNotifyMs,
      markSessionRead,
      navigate,
      onSelectSession,
    ],
  );

  const handleQuickPinToggle = React.useCallback(
    (event: React.MouseEvent, sessionId: string) => {
      event.stopPropagation();
      const wasPinned = pinnedSessionIds.includes(sessionId);
      const nextPinned = !wasPinned;
      togglePinSession(sessionId);
      // BUG 0115：侧栏快捷置顶同步持久化至 Daemon，消除本机 ui.store 与 Daemon 闲置归档依据的双轨撕裂；非兼容错误回滚。
      void useSessionStore
        .getState()
        .updateSessionMetadata({
          sessionId,
          pinned: nextPinned,
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/\bUNIMPLEMENTED\b|HTTP\s*(404|501)/i.test(msg)) return;
          togglePinSession(sessionId);
          pushToast('同步置顶状态失败，已恢复原状态', 'error');
        });
      pushToast(wasPinned ? '已取消置顶对话' : '已置顶对话');
    },
    [pinnedSessionIds, pushToast, togglePinSession],
  );

  const handleQuickMarkRead = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.stopPropagation();
      const targetSeq = Math.max(parseLatestSeq(session), 1);
      markSessionRead(session.sessionId, targetSeq);
      void useSessionStore
        .getState()
        .updateSessionMetadata({
          sessionId: session.sessionId,
          lastReadSeq: targetSeq,
        })
        .catch(() => {});
      pushToast('已标记为已读');
    },
    [markSessionRead, pushToast],
  );

  const handleMarkAllUnreadRead = React.useCallback(
    (event: React.MouseEvent, items: readonly SidebarStatusSessionItem[]) => {
      event.stopPropagation();
      const batch = items
        .map((it) => ({
          sessionId: it.session.sessionId,
          seq: Math.max(parseLatestSeq(it.session), 1),
        }))
        .filter((it) => it.sessionId);
      if (batch.length > 0) {
        markSessionsReadBatch(batch);
        const updateMeta = useSessionStore.getState().updateSessionMetadata;
        for (const item of batch) {
          void updateMeta({
            sessionId: item.sessionId,
            lastReadSeq: item.seq,
          }).catch(() => {});
        }
        pushToast('已全部标记为已读');
      }
    },
    [markSessionsReadBatch, pushToast],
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

  const hoverCardDisabled =
    Boolean(contextMenuAnchor) || Boolean(editSessionModalId) || Boolean(editingSession);
  const hoverPlate = useHoverPlate({ coalesce: true });
  const listRef = React.useRef<HTMLDivElement>(null);

  const handleStartInlineRename = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      if (!canRenameSessionTitle(session, archivingSessionIds)) return;
      if (savingRenameSessionId === session.sessionId) return;
      event.preventDefault();
      event.stopPropagation();
      clearSelectNotifyTimer();
      setContextMenuAnchor(null);
      hoverPlate.hide();
      const initialTitle = resolveEditableSessionTitle(session, localSessionAliases);
      setEditingSession({
        sessionId: session.sessionId,
        initialTitle,
      });
    },
    [
      archivingSessionIds,
      clearSelectNotifyTimer,
      hoverPlate.hide,
      localSessionAliases,
      savingRenameSessionId,
    ],
  );

  const handleCancelInlineRename = React.useCallback(() => {
    setEditingSession(null);
    setSavingRenameSessionId(null);
  }, []);

  const handleCommitInlineRename = React.useCallback(
    async (sessionId: string, initialTitle: string, nextTitle: string) => {
      setSavingRenameSessionId(sessionId);
      try {
        await renameSessionTitle({
          sessionId,
          nextTitle,
          currentTitle: initialTitle,
        });
      } finally {
        setSavingRenameSessionId((prev) => (prev === sessionId ? null : prev));
        setEditingSession((prev) => (prev?.sessionId === sessionId ? null : prev));
      }
    },
    [],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [collapsedGroups, hoverPlate.hide, sections.length, selectedFilterRepoId, sidebarKindFilter, sidebarQuery]);

  return (
    <div
      ref={listRef}
      data-slot="project-tree"
      data-view-mode="status-three-tier-v2"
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
              <div>暂无关联「{selectedFilterRepo.displayName}」的对话。</div>
              <button
                type="button"
                onClick={() => setSelectedFilterRepoId(null)}
                className="text-[12px] font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
              >
                查看全部对话
              </button>
            </div>
          ) : sidebarKindFilter !== 'all' ? (
            <div className="space-y-1.5">
              <div>当前筛选下暂无对话。</div>
              <button
                type="button"
                onClick={() => setSidebarKindFilter('all')}
                className="text-[12px] font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
              >
                显示全部对话
              </button>
            </div>
          ) : (
            <>暂无对话记录。点击上方「新对话」直接开聊，随时可添加关联项目。</>
          )}
        </div>
      ) : (
        <div
          ref={hoverPlate.containerRef}
          onMouseLeave={hoverPlate.hide}
          className="relative space-y-3 pb-2"
        >
          <div
            ref={hoverPlate.plateRef}
            data-slot="sidebar-hover-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
          />
          {sections.map((section) => {
            const collapsible =
              section.id === 'attention' ||
              section.id === 'running' ||
              section.id === 'completed_unread' ||
              section.id === 'earlier';
            const isCollapsed = Boolean(collapsedGroups[section.id]);

            const hasApproval = section.items.some((i) => i.indicator === 'approval_needed');
            const hasFailed = section.items.some((i) => i.indicator === 'failed');

            return (
              <section
                key={section.id}
                aria-label={section.label}
                data-slot="sidebar-status-section"
                data-status-group={section.id}
                className="space-y-1"
              >
                <div className="flex h-[22px] items-center justify-between px-2 text-[11px] font-medium text-muted-foreground select-none">
                  {collapsible ? (
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(section.id)}
                      className="inline-flex items-center gap-1 text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                      aria-expanded={!isCollapsed}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="size-3" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="size-3" strokeWidth={1.75} />
                      )}
                      <span>{section.label}</span>
                    </button>
                  ) : (
                    <span>{section.label}</span>
                  )}

                  <div className="flex items-center gap-1.5">
                    {section.id === 'earlier' && archiveSupported && (() => {
                      const isGroupArchiving = section.items.some((item) =>
                        Boolean(archivingSessionIds[item.session.sessionId]),
                      );
                      return (
                        <button
                          type="button"
                          data-slot="sidebar-earlier-archive-btn"
                          disabled={isGroupArchiving}
                          title={isGroupArchiving ? '正在归档本组对话…' : '归档本组非置顶对话'}
                          aria-label={isGroupArchiving ? '正在归档本组对话…' : '归档本组非置顶对话'}
                          className="cursor-pointer rounded p-1 hover:bg-sidebar-accent disabled:cursor-wait disabled:opacity-60"
                          onClick={() => void archive(section.items.map((item) => item.session), true)}
                        >
                          {isGroupArchiving ? (
                            <Loader2 className="size-3.5 animate-spin text-primary" strokeWidth={1.75} />
                          ) : (
                            <Archive className="size-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                      );
                    })()}
                    {section.id === 'completed_unread' ? (
                      <button
                        type="button"
                        data-slot="sidebar-mark-all-read"
                        onClick={(event) => handleMarkAllUnreadRead(event, section.items)}
                        className="rounded px-1 py-0.5 text-[10.5px] text-muted-foreground/80 tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
                        title="将全部已完成待查看对话标记为已读"
                      >
                        全部已读
                      </button>
                    ) : null}

                    {section.id === 'attention' ? (
                      <StatusColorLegendHoverCard scope="attention" counts={statusCounts}>
                        <span
                          data-slot="sidebar-status-legend-trigger"
                          className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                        >
                          <span className="inline-flex items-center gap-1" aria-hidden="true">
                            {hasApproval ? (
                              <span className="size-1.5 rounded-full bg-[var(--verdor-amber)]" />
                            ) : null}
                            {hasFailed ? (
                              <span className="size-1.5 rounded-full bg-destructive" />
                            ) : null}
                          </span>
                          <span className="font-mono text-[10.5px] tabular opacity-80">
                            {section.items.length}
                          </span>
                        </span>
                      </StatusColorLegendHoverCard>
                    ) : section.id === 'running' ? (
                      <StatusColorLegendHoverCard scope="running" counts={statusCounts}>
                        <span
                          data-slot="sidebar-status-legend-trigger"
                          className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                        >
                          <span
                            className="size-1.5 rounded-full bg-primary dot-running"
                            aria-hidden="true"
                          />
                          <span className="font-mono text-[10.5px] tabular opacity-80">
                            {section.items.length}
                          </span>
                        </span>
                      </StatusColorLegendHoverCard>
                    ) : section.id === 'completed_unread' ? (
                      <StatusColorLegendHoverCard scope="unread" counts={statusCounts}>
                        <span
                          data-slot="sidebar-status-legend-trigger"
                          className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                        >
                          <span
                            className="size-1.5 rounded-full bg-[var(--verdor-lapis)]"
                            aria-hidden="true"
                          />
                          <span className="font-mono text-[10.5px] tabular opacity-80">
                            {section.items.length}
                          </span>
                        </span>
                      </StatusColorLegendHoverCard>
                    ) : (
                      <span className="font-mono text-[10.5px] tabular opacity-75">
                        {section.items.length}
                      </span>
                    )}
                  </div>
                </div>

                {!isCollapsed ? (
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const {
                        session,
                        displayTitle,
                        indicator,
                        isPinned,
                        mountBadge,
                        activeSubSessionCount,
                        relativeTimeLabel,
                      } = item;
                      const isActive = session.sessionId === activeSessionId;
                      const isArchiving = Boolean(archivingSessionIds[session.sessionId]);
                      const isEditing =
                        !isArchiving && editingSession?.sessionId === session.sessionId;
                      const isSavingRename = savingRenameSessionId === session.sessionId;
                      const bgBrowserControlState = !isActive
                        ? resolveSessionBackgroundBrowserControlState(
                            {
                              bySession: browserBySession,
                              remoteControlBySession: browserRemoteControlBySession,
                            },
                            session.sessionId,
                          )
                        : null;
                      const spineTone =
                        indicator === 'approval_needed'
                          ? 'amber'
                          : indicator === 'failed'
                            ? 'destructive'
                            : indicator === 'running'
                              ? 'primary'
                              : indicator === 'unread'
                                ? 'lapis'
                                : 'none';
                      const tags = session.tags ?? [];
                      const primaryTag = tags[0] ?? null;
                      const PrimaryTagIcon = primaryTag ? resolveTagIcon(primaryTag.icon) : null;
                      const primaryTagColor = primaryTag
                        ? resolveTagColorOption(primaryTag.colorToken)
                        : null;
                      const sessionProviderId = (session.providerId || '').trim();
                      const matchedHarness =
                        (sessionProviderId
                          ? harnesses.find(
                              (h) =>
                                (h.id || '').trim().toLowerCase() ===
                                sessionProviderId.toLowerCase(),
                            ) ?? null
                          : null) ??
                        (session.harnessKind &&
                        session.harnessKind !== 'HARNESS_KIND_ACP' &&
                        session.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
                          ? harnesses.find((h) => h.kind === session.harnessKind) ?? null
                          : null);
                      const agentLabel = formatAgentDisplayLabel(
                        session.harnessKind,
                        harnesses,
                        sessionProviderId,
                      );
                      const isEmphasized =
                        isActive ||
                        indicator === 'approval_needed' ||
                        indicator === 'failed' ||
                        indicator === 'unread';

                      const cardContent = (
                        <>
                          {/* 左侧 2.5px 绝对定位语义书脊色（零布局挤压，左右视觉留白均衡） */}
                          <StatusSpine
                            data-slot="session-status-spine"
                            data-indicator={indicator}
                            tone={spineTone}
                            pulse={indicator === 'running'}
                          />

                          {/* 第 1 行：左上 Agent 品牌标 + 对话标题（编辑态展开整行输入） | 右上 归档中 Loading 或 置顶 Pin + 静默相对时间 */}
                          <div className="flex h-[19px] w-full items-center justify-between gap-1.5">
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span
                                data-slot="session-agent-badge"
                                data-harness-kind={session.harnessKind}
                                title={hoverCardDisabled ? agentLabel : undefined}
                                aria-label={agentLabel}
                                className="inline-flex shrink-0 items-center justify-center text-muted-foreground"
                              >
                                <HarnessBrandIcon
                                  kind={session.harnessKind}
                                  providerId={sessionProviderId || matchedHarness?.id}
                                  iconKey={matchedHarness?.iconKey}
                                  size={14}
                                  variant="color"
                                />
                              </span>
                              {isEditing && editingSession ? (
                                <InlineTitleEditor
                                  key={session.sessionId}
                                  initialValue={editingSession.initialTitle}
                                  maxLength={MAX_SESSION_TITLE_LENGTH}
                                  disabled={isSavingRename}
                                  dataSlot="sidebar-session-title-input"
                                  ariaLabel="编辑对话标题"
                                  onCommit={(nextTitle) =>
                                    handleCommitInlineRename(
                                      session.sessionId,
                                      editingSession.initialTitle,
                                      nextTitle,
                                    )
                                  }
                                  onCancel={handleCancelInlineRename}
                                  className="flex-1"
                                  inputClassName="-my-[1.5px] h-[22px] rounded-sm px-1.5 py-0 text-[13px] font-medium leading-[19px]"
                                />
                              ) : (
                                <BlurSwapText
                                  text={displayTitle}
                                  crossfade
                                  dataSlot="sidebar-session-title"
                                  className={cn(
                                    'min-w-0 flex-1 truncate text-[13px] leading-[19px]',
                                    isEmphasized
                                      ? 'font-medium text-foreground'
                                      : 'font-normal text-sidebar-foreground',
                                  )}
                                />
                              )}
                            </div>

                            {isEditing ? null : isArchiving ? (
                              <span
                                data-slot="session-archiving-indicator"
                                className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-primary"
                              >
                                <Loader2 className="size-3 animate-spin" strokeWidth={2} aria-hidden="true" />
                                <span>归档中…</span>
                              </span>
                            ) : (
                              <span
                                data-slot="session-meta-time"
                                className={cn(
                                  'flex min-w-[42px] shrink-0 items-center justify-end gap-1',
                                  indicator === 'unread' && 'session-row-meta-unread',
                                )}
                              >
                                <span className="session-row-time flex items-center gap-1">
                                  {isPinned ? (
                                    <span
                                      data-slot="session-pin-indicator"
                                      className="inline-flex shrink-0 items-center text-primary/85"
                                      title={hoverCardDisabled ? '已置顶对话' : undefined}
                                      aria-label="已置顶对话"
                                    >
                                      <Pin className="size-3" strokeWidth={1.75} />
                                    </span>
                                  ) : null}

                                  <span className="font-mono text-[10.5px] text-muted-foreground/75 tabular">
                                    {relativeTimeLabel}
                                  </span>
                                </span>
                              </span>
                            )}
                          </div>

                          {/* 第 2 行：左下项目胶囊或无底色自由对话（+ 子任务）| 右下纯净自选图标 Tag */}
                          <div className="flex h-[18px] w-full items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              {mountBadge ? (
                                <span
                                  data-slot="session-mount-badge"
                                  className="inline-flex h-[18px] min-w-0 max-w-[138px] items-center gap-1 truncate rounded-sm border border-sidebar-border/80 bg-foreground/[0.045] px-1.5 font-mono text-[10.5px] text-sidebar-foreground"
                                >
                                  <FolderGit2
                                    className="size-[11px] shrink-0 text-primary/90"
                                    strokeWidth={1.75}
                                  />
                                  <span className="truncate">{mountBadge.label}</span>
                                </span>
                              ) : (
                                <span
                                  data-slot="session-free-badge"
                                  className="inline-flex h-[18px] items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground/75"
                                >
                                  <MessageSquare
                                    className="size-[11px] shrink-0 opacity-75"
                                    strokeWidth={1.75}
                                  />
                                  <span>自由对话</span>
                                </span>
                              )}

                              {activeSubSessionCount > 0 ? (
                                <span
                                  data-slot="session-subsession-badge"
                                  data-active-subsessions={activeSubSessionCount}
                                  className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full bg-muted px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular"
                                  title={hoverCardDisabled ? `${activeSubSessionCount} 个活跃子会话` : undefined}
                                  aria-label={`${activeSubSessionCount} 个活跃子会话`}
                                >
                                  <GitBranch className="size-2.5 shrink-0 opacity-80" strokeWidth={1.75} />
                                  <span>{activeSubSessionCount}</span>
                                </span>
                              ) : null}

                              {bgBrowserControlState ? (
                                <span
                                  data-slot="session-browser-control-badge"
                                  data-browser-control-state={bgBrowserControlState}
                                  className={cn(
                                    'inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] font-medium leading-none',
                                    bgBrowserControlState === 'paused_by_human'
                                      ? 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]'
                                      : 'bg-primary/10 text-primary',
                                  )}
                                  title={
                                    bgBrowserControlState === 'paused_by_human'
                                      ? '该对话的网页浏览已暂停，等待你的确认'
                                      : '该对话正在后台浏览网页'
                                  }
                                  aria-label={
                                    bgBrowserControlState === 'paused_by_human'
                                      ? '网页浏览待接管'
                                      : '后台浏览中'
                                  }
                                >
                                  <Globe className="size-2.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                                  <span>
                                    {bgBrowserControlState === 'paused_by_human' ? '待接管' : '浏览中'}
                                  </span>
                                </span>
                              ) : null}
                            </div>

                            {indicator === 'approval_needed' ? (
                              <StatusMicroBadge
                                data-slot="session-status-badge"
                                data-status="approval_needed"
                                tone="amber"
                                icon={<ShieldAlert className="size-[10px]" strokeWidth={1.85} />}
                              >
                                待审批
                              </StatusMicroBadge>
                            ) : indicator === 'failed' ? (
                              <StatusMicroBadge
                                data-slot="session-status-badge"
                                data-status="failed"
                                tone="destructive"
                                icon={<AlertCircle className="size-[10px]" strokeWidth={1.85} />}
                              >
                                已失败
                              </StatusMicroBadge>
                            ) : indicator === 'running' ? (
                              <StatusMicroBadge
                                data-slot="session-status-badge"
                                data-status="running"
                                tone="primary"
                                appearance="ghost"
                                pulseDot
                              >
                                执行中
                              </StatusMicroBadge>
                            ) : primaryTag && PrimaryTagIcon && primaryTagColor ? (
                              <span
                                data-slot={tags.length > 1 ? 'session-sidebar-tag-stack' : 'session-sidebar-tag-wrap'}
                                data-tag-count={tags.length}
                                className="flex shrink-0 items-center"
                              >
                                <span className="relative inline-flex items-center">
                                  <span
                                    data-slot="session-sidebar-tag"
                                    className={cn(
                                      'relative z-[3] inline-flex h-[17px] max-w-[88px] items-center gap-1 truncate rounded-sm px-1.5 text-[10.5px] leading-none',
                                      primaryTagColor.pillClassName,
                                      tags.length > 1 && 'verdor-tag-stack-front',
                                    )}
                                  >
                                    <PrimaryTagIcon
                                      className="size-[10px] shrink-0 opacity-90"
                                      strokeWidth={1.85}
                                    />
                                    <span className="truncate">{primaryTag.name}</span>
                                  </span>
                                  {tags.slice(1, 3).map((extraTag, stackIdx) => {
                                    const extraColor = resolveTagColorOption(extraTag.colorToken);
                                    return (
                                      <span
                                        key={extraTag.tagId || `${extraTag.name}-${stackIdx}`}
                                        aria-hidden="true"
                                        data-slot="session-sidebar-tag-stack-layer"
                                        className={cn(
                                          'relative -ml-[4px] inline-block h-[17px] w-[8px] shrink-0 rounded-r-sm',
                                          stackIdx === 0 ? 'z-[2]' : 'z-[1] opacity-85',
                                          extraColor.pillClassName,
                                          'verdor-tag-stack-layer',
                                        )}
                                      />
                                    );
                                  })}
                                </span>
                                {tags.length > 1 ? (
                                  <span
                                    data-slot="session-sidebar-tag-stack-count"
                                    className="ml-1 font-mono text-[9.5px] text-muted-foreground/85 tabular"
                                  >
                                    +{tags.length - 1}
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                          </div>
                        </>
                      );

                      return (
                        <div
                          key={session.sessionId}
                          data-slot="sidebar-session-row"
                          data-hover-session-id={isArchiving || isEditing ? undefined : session.sessionId}
                          className="session-row group/s relative z-[1]"
                          onMouseEnter={(event) => {
                            if (!isArchiving && !isEditing) {
                              hoverPlate.moveTo(event.currentTarget);
                            }
                          }}
                          onContextMenu={(event) => handleRowContextMenu(event, session)}
                        >
                            {isEditing ? (
                              <div
                                role="group"
                                aria-label="编辑对话标题"
                                data-sid={session.sessionId}
                                data-status-group={section.id}
                                data-indicator={indicator}
                                data-editing="true"
                                data-pinned={isPinned ? 'true' : 'false'}
                                data-active-subsessions={activeSubSessionCount}
                                className="relative flex h-[54px] w-full flex-col justify-between rounded-lg border border-primary/45 bg-card py-2 pl-2.5 pr-2 text-left text-foreground shadow-xs tx-fast"
                              >
                                {cardContent}
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isArchiving}
                                aria-busy={isArchiving || undefined}
                                onClick={(event) => {
                                  if (event.detail >= 2) return;
                                  handleSelectSession(session);
                                }}
                                onDoubleClick={(event) => handleStartInlineRename(event, session)}
                                onFocus={(event) => {
                                  if (!isArchiving) {
                                    hoverPlate.moveTo(event.currentTarget);
                                  }
                                }}
                                data-sid={session.sessionId}
                                data-status-group={section.id}
                                data-indicator={indicator}
                                data-archiving={isArchiving ? 'true' : undefined}
                                data-pinned={isPinned ? 'true' : 'false'}
                                data-active-subsessions={activeSubSessionCount}
                                className={cn(
                                  'relative flex h-[54px] w-full flex-col justify-between rounded-lg border py-2 pl-2.5 pr-2 text-left tx-fast',
                                  isArchiving
                                    ? 'cursor-wait border-border/60 bg-muted/35 text-muted-foreground opacity-70'
                                    : isActive
                                      ? 'cursor-pointer border-border bg-card text-foreground shadow-xs'
                                      : indicator === 'approval_needed'
                                        ? 'cursor-pointer border-[var(--verdor-amber)]/25 bg-[var(--verdor-amber)]/[0.06] text-foreground hover:bg-[var(--verdor-amber)]/[0.11]'
                                        : indicator === 'failed'
                                          ? 'cursor-pointer border-destructive/25 bg-destructive/[0.06] text-foreground hover:bg-destructive/[0.10]'
                                          : 'cursor-pointer border-transparent text-sidebar-foreground hover:text-foreground',
                                )}
                              >
                                {cardContent}
                              </button>
                            )}

                            {/* Hover / Focus-Visible 态右上角快捷已读（未读态）、置顶与更多按钮（与相对时间原地高斯模糊柔焦切换，归档或标题编辑进行中隐藏防遮挡） */}
                            {!isArchiving && !isEditing ? (
                            <div
                              data-slot="session-hover-actions"
                              onDoubleClick={(event) => event.stopPropagation()}
                              className="session-row-actions absolute right-2 top-[7px] flex items-center gap-0.5"
                            >
                              {indicator === 'unread' ? (
                                <button
                                  type="button"
                                  data-slot="session-quick-read"
                                  onClick={(event) => handleQuickMarkRead(event, session)}
                                  className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/85 hover:text-primary"
                                  title="标记为已读"
                                  aria-label="标记为已读"
                                >
                                  <Check className="size-3" strokeWidth={1.85} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={(event) => handleQuickPinToggle(event, session.sessionId)}
                                className={cn(
                                  'flex size-5 items-center justify-center rounded tx-fast cursor-pointer',
                                  isPinned
                                    ? 'bg-background/85 text-primary hover:bg-background'
                                    : 'text-muted-foreground hover:bg-background/85 hover:text-foreground',
                                )}
                                title={isPinned ? '取消置顶对话' : '置顶对话'}
                                aria-label={isPinned ? '取消置顶对话' : '置顶对话'}
                              >
                                <Pin className="size-3" strokeWidth={1.75} />
                              </button>

                              <button
                                type="button"
                                onClick={(event) => handleOpenContextMenuFromButton(event, session)}
                                className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/85 hover:text-foreground"
                                title="编辑对话与更多操作"
                                aria-label="编辑对话与更多操作"
                              >
                                <Ellipsis className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                            ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {!hoverCardDisabled && sections.length > 0 ? (
        <SessionHoverLayer
          key={JSON.stringify([activeNodeId, selectedFilterRepoId, sidebarKindFilter, sidebarQuery, collapsedGroups])}
          listRef={listRef}
          sections={sections}
        />
      ) : null}
      <SessionContextMenu
        anchor={contextMenuAnchor}
        onClose={() => setContextMenuAnchor(null)}
        onOverlayLockChange={setMenuOverlayLocked}
      />
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';
