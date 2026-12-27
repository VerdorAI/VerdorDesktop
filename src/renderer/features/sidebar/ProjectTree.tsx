import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArchiveStore } from '@/stores/archive.store';
import type { ProjectSummary__Output, SessionSummary__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import {
  resolveSessionBackgroundBrowserControlState,
  useBrowserStore,
} from '@/stores/browser.store';
import { isDeviceLive, useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  canRenameSessionTitle,
  renameSessionTitle,
  resolveEditableSessionTitle,
} from '@/stores/session-title';
import {
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  useUiStore,
} from '@/stores/ui.store';
import { resolveDeviceDisplayName } from './deviceDisplayHelpers';
import {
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
import { SidebarSessionRow } from './SidebarSessionRow';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { StatusColorLegendHoverCard } from './StatusColorLegendHoverCard';
import {
  resolveSpineFadeTone,
  useSidebarActivePlate,
  useSidebarCardChoreography,
} from './useSidebarMotion';
import type { SidebarSessionIndicator } from '@/stores/ui.store';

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
const EMPTY_PENDING_DECISIONS: Readonly<Record<string, number>> = {};
/** 超过该可见会话条数时开启 CSS `content-visibility: auto` 离屏绘制跳过优化（BUG 0167）。 */
const LARGE_SESSION_LIST_THRESHOLD = 60;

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
 * `[Renderer]` 侧边栏五级优先级恒高书脊视图（`已置顶` / `需处理` / `进行中` / `已完成待查看` / `今天·近 7 天·更早`）。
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
  const { t, locale } = useAppTranslation('nav');
  const navigate = useNavigate();

  const { archive } = useArchiveActions();
  const archiveSupported = useArchiveStore((s) => s.supported);
  const archiveByNode = useArchiveStore((s) => s.byNode);
  const archivingSessionIds = useArchiveStore((s) => s.archivingSessionIds);
  const topLevelSessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const storeNodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const activeSessionKey = useSessionStore((s) => s.activeSessionKey);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  // BUG 0167：严禁直接订阅高频变更的整个 activeTurn / committedTurns 对象，
  // 改由精准低频布尔选择器派生，使 AI 流式输出期间 ProjectTree 渲染次数严格为 0（仅状态边沿触发 1 次）。
  // 同时继续严格按 sessionId + !loadingSnapshot 隔离活跃视图，防止切会话窗口期错扣状态（bugs/0093）。
  const syncedActiveTurnRunning = useSessionStore((s) => {
    if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
      return false;
    }
    return s.activeTurn?.status === 'running';
  });
  const activePendingDecisionState = useSessionStore((s): boolean | null => {
    if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
      return null;
    }
    const dismissedRaw = s.optimisticallyDismissedQuestionToolIdsBySession[s.activeSessionId];
    const submittedIds = s.submittedQuestionToolIdsBySession[s.activeSessionId];
    return hasPendingTimelineDecision(
      s.view.committedTurns,
      s.activeTurn,
      s.view.pendingApprovals,
      s.view.runtimeState,
      {
        ...(submittedIds && submittedIds.length > 0 ? { submittedQuestionIds: submittedIds } : {}),
        ...(dismissedRaw && dismissedRaw.length > 0
          ? { dismissedQuestionToolIds: new Set(dismissedRaw) }
          : {}),
      },
    );
  });
  const syncedActivePendingApprovals = useSessionStore((s) =>
    s.activeSessionId && !s.loadingSnapshot && s.view.session?.sessionId === s.activeSessionId
      ? s.view.pendingApprovals
      : EMPTY_PENDING_APPROVALS,
  );
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const storePendingDecisionBySession = useSessionStore((s) => s.pendingDecisionBySession);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const projectByNode = useProjectStore((s) => s.byNode);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);

  const localDeviceFallbackTitle = t('sidebar.deviceSwitcher.singleLocalTitle');

  // 聚合当前 viewScope 可见的会话清单（包含断网重连中仍保留缓存的远端设备会话）
  const { sessions, effectiveNodeIdBySessionId } = React.useMemo(() => {
    const bucketKeys = Object.keys(sessionsByNode);
    if (bucketKeys.length === 0) {
      const map: Record<string, string> = { ...storeNodeIdBySessionId };
      for (const s of topLevelSessions) {
        if (!map[s.sessionId] && activeNodeId) {
          map[s.sessionId] = activeNodeId;
        }
      }
      return { sessions: topLevelSessions, effectiveNodeIdBySessionId: map };
    }
    const cleanScope = (viewScope || 'all').trim() || 'all';
    const list: SessionSummary__Output[] = [];
    const map: Record<string, string> = { ...storeNodeIdBySessionId };
    if (cleanScope !== 'all') {
      for (const s of sessionsByNode[cleanScope] ?? []) {
        list.push(s);
        map[s.sessionId] = cleanScope;
      }
      return { sessions: list, effectiveNodeIdBySessionId: map };
    }
    for (const [nid, bucket] of Object.entries(sessionsByNode)) {
      for (const s of bucket) {
        list.push(s);
        map[s.sessionId] = nid;
      }
    }
    return { sessions: list, effectiveNodeIdBySessionId: map };
  }, [activeNodeId, sessionsByNode, storeNodeIdBySessionId, topLevelSessions, viewScope]);

  // 合并多设备虚拟项目缓存，确保全部设备视角下每条远端会话也能正确解析关联项目徽标
  const mergedProjectsById = React.useMemo(() => {
    const nodeEntries = Object.values(projectByNode);
    if (nodeEntries.length === 0) return projectsById;
    const merged: Record<string, ProjectSummary__Output> = {};
    for (const bucket of nodeEntries) {
      Object.assign(merged, bucket.projectsById);
    }
    Object.assign(merged, projectsById);
    return merged;
  }, [projectByNode, projectsById]);

  const deviceAliasByNodeId = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const dev of devices) {
      map[dev.deviceId] = resolveDeviceDisplayName(dev, localDeviceFallbackTitle);
    }
    return map;
  }, [devices, localDeviceFallbackTitle]);

  const activeOrVisibleDeviceCount = React.useMemo(() => {
    const ids = new Set<string>();
    for (const dev of devices) {
      if (isDeviceLive(dev) || (sessionsByNode[dev.deviceId]?.length ?? 0) > 0) {
        ids.add(dev.deviceId);
      }
    }
    for (const [nid, list] of Object.entries(sessionsByNode)) {
      if (list.length > 0) ids.add(nid);
    }
    return ids.size;
  }, [devices, sessionsByNode]);

  const showDeviceBadge = viewScope === 'all' && activeOrVisibleDeviceCount > 1;

  const isSessionArchiving = React.useCallback(
    (sid: string, nid?: string): boolean => {
      if (nid && archiveByNode[nid]?.archivingSessionIds?.[sid]) return true;
      return Boolean(archivingSessionIds[sid]);
    },
    [archiveByNode, archivingSessionIds],
  );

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
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const isSidebarDragging = useUiStore((s) => s.sidebarDragging);
  const browserBySession = useBrowserStore((s) => s.bySession);
  const browserRemoteControlBySession = useBrowserStore((s) => s.remoteControlBySession);

  // 合并服务端持久化的 lastReadSeq，保障跨设备/重启后已读位点零回跳
  React.useEffect(() => {
    if (!sessions.length) return;
    const entries: Array<{ sessionId: string; seq: number; nodeId?: string }> = [];
    for (const session of sessions) {
      const remoteSeq = parseLastReadSeq(session);
      if (remoteSeq > 0) {
        const nid = effectiveNodeIdBySessionId[session.sessionId];
        entries.push({ sessionId: session.sessionId, seq: remoteSeq, ...(nid ? { nodeId: nid } : {}) });
      }
    }
    if (entries.length > 0) {
      mergeRemoteReadSeqs(entries);
    }
  }, [effectiveNodeIdBySessionId, mergeRemoteReadSeqs, sessions]);

  // 当前一直处于打开状态的活跃对话默认已读：随摘要最新序号推进同步刷新已读位点，避免切换后误标「已完成待查看」
  React.useEffect(() => {
    if (!activeSessionId || !sessions.length) return;
    const activeSummary = sessions.find((item) => item.sessionId === activeSessionId);
    if (!activeSummary) return;
    const latestSeq = parseLatestSeq(activeSummary);
    const activeNid =
      activeSessionKey?.nodeId || effectiveNodeIdBySessionId[activeSessionId] || undefined;
    if (latestSeq > getSessionReadSeq(sessionReadSeq, activeNid, activeSessionId)) {
      markSessionRead(activeSessionId, latestSeq, activeNid);
    }
  }, [
    activeSessionId,
    activeSessionKey?.nodeId,
    effectiveNodeIdBySessionId,
    markSessionRead,
    sessionReadSeq,
    sessions,
  ]);

  const selectedFilterRepo = React.useMemo(
    () =>
      selectedFilterRepoId
        ? registeredRepos.find((r) => r.repoId === selectedFilterRepoId) ?? null
        : null,
    [registeredRepos, selectedFilterRepoId],
  );

  const pendingDecisionBySession = React.useMemo<Readonly<Record<string, number>>>(() => {
    const hasStoreEntries = Object.keys(storePendingDecisionBySession).length > 0;
    if (!hasStoreEntries && (!activeSessionId || activePendingDecisionState !== true)) {
      return EMPTY_PENDING_DECISIONS;
    }
    if (!activeSessionId || activePendingDecisionState === null) {
      return storePendingDecisionBySession;
    }
    const storeActiveWaiting = (storePendingDecisionBySession[activeSessionId] ?? 0) > 0;
    if (storeActiveWaiting === activePendingDecisionState) {
      return storePendingDecisionBySession;
    }
    const merged: Record<string, number> = { ...storePendingDecisionBySession };
    if (activePendingDecisionState) {
      merged[activeSessionId] = 1;
    } else {
      delete merged[activeSessionId];
    }
    return merged;
  }, [activePendingDecisionState, activeSessionId, storePendingDecisionBySession]);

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
        projectsById: mergedProjectsById,
        query: sidebarQuery,
        kindFilter: sidebarKindFilter,
        filterRepo: selectedFilterRepo,
        subSessionsByParentId,
        activeSessionPendingApprovals: syncedActivePendingApprovals,
        nodeIdBySessionId: effectiveNodeIdBySessionId,
        deviceAliasByNodeId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale 变化时重新派生多语言分组标题与相对时间
    [
      activeSessionId,
      deviceAliasByNodeId,
      effectiveNodeIdBySessionId,
      locale,
      localSessionAliases,
      mergedProjectsById,
      pendingApprovalBySession,
      pendingDecisionBySession,
      pinnedSessionIds,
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

  // 汇总各状态分组计数供对应组头状态颜色说明 HoverCard 展示（仅统计非置顶状态分组，保持与组头数字一致）
  const statusCounts = React.useMemo(() => {
    let approval = 0;
    let running = 0;
    let failed = 0;
    let unread = 0;
    for (const sec of sections) {
      if (sec.id !== 'attention' && sec.id !== 'running' && sec.id !== 'completed_unread') {
        continue;
      }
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

  const effectiveNodeIdBySessionIdRef = React.useRef(effectiveNodeIdBySessionId);
  effectiveNodeIdBySessionIdRef.current = effectiveNodeIdBySessionId;

  const handleSelectSession = React.useCallback(
    (session: SessionSummary__Output) => {
      const targetNodeId =
        effectiveNodeIdBySessionIdRef.current[session.sessionId] ||
        useSessionStore.getState().getSessionNodeId(session.sessionId) ||
        activeNodeId;
      const archState = useArchiveStore.getState();
      if (
        archState.archivingSessionIds[session.sessionId] ||
        (targetNodeId && archState.byNode[targetNodeId]?.archivingSessionIds?.[session.sessionId])
      ) {
        return;
      }
      const latestSeq = parseLatestSeq(session);
      if (latestSeq > 0) {
        markSessionRead(session.sessionId, latestSeq, targetNodeId || undefined);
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
      // 严守视角正交不变量：点击会话行直达其真实归属 `/nodes/$nodeId/sessions/$sessionId`，绝不篡改 viewScope。
      React.startTransition(() => {
        const sessionStore = useSessionStore.getState();
        if (sessionStore.activeSessionId === session.sessionId && sessionStore.activeSubagentId) {
          sessionStore.focusExternalSubagent(null);
        }
        if (targetNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: targetNodeId, sessionId: session.sessionId },
          });
        } else {
          void sessionStore.selectSession(session.sessionId);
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
      const targetNodeId =
        effectiveNodeIdBySessionIdRef.current[sessionId] ||
        useSessionStore.getState().getSessionNodeId(sessionId) ||
        undefined;
      const wasPinned = isSessionPinned(
        useUiStore.getState().pinnedSessionIds,
        targetNodeId,
        sessionId,
      );
      const nextPinned = !wasPinned;
      togglePinSession(sessionId, targetNodeId);
      // BUG 0115：侧栏快捷置顶同步持久化至目标节点 Daemon，非兼容错误回滚。
      void useSessionStore
        .getState()
        .updateSessionMetadata(
          {
            sessionId,
            pinned: nextPinned,
          },
          targetNodeId,
        )
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/\bUNIMPLEMENTED\b|HTTP\s*(404|501)/i.test(msg)) return;
          togglePinSession(sessionId, targetNodeId);
          pushToast(t('sidebar.projectTree.toastPinSyncFailed'), 'error');
        });
      pushToast(
        wasPinned
          ? t('sidebar.projectTree.toastUnpinned')
          : t('sidebar.projectTree.toastPinned'),
      );
    },
    [pushToast, t, togglePinSession],
  );

  const handleQuickMarkRead = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.stopPropagation();
      const targetNodeId =
        effectiveNodeIdBySessionIdRef.current[session.sessionId] ||
        useSessionStore.getState().getSessionNodeId(session.sessionId) ||
        undefined;
      const targetSeq = Math.max(parseLatestSeq(session), 1);
      markSessionRead(session.sessionId, targetSeq, targetNodeId);
      void useSessionStore
        .getState()
        .updateSessionMetadata(
          {
            sessionId: session.sessionId,
            lastReadSeq: targetSeq,
          },
          targetNodeId,
        )
        .catch(() => {});
      pushToast(t('sidebar.projectTree.toastMarkedRead'));
    },
    [markSessionRead, pushToast, t],
  );

  const handleMarkAllUnreadRead = React.useCallback(
    (event: React.MouseEvent, items: readonly SidebarStatusSessionItem[]) => {
      event.stopPropagation();
      const batch = items
        .map((it) => ({
          sessionId: it.session.sessionId,
          seq: Math.max(parseLatestSeq(it.session), 1),
          nodeId:
            it.nodeId ||
            effectiveNodeIdBySessionIdRef.current[it.session.sessionId] ||
            undefined,
        }))
        .filter((it) => it.sessionId);
      if (batch.length > 0) {
        markSessionsReadBatch(batch);
        const updateMeta = useSessionStore.getState().updateSessionMetadata;
        for (const item of batch) {
          void updateMeta(
            {
              sessionId: item.sessionId,
              lastReadSeq: item.seq,
            },
            item.nodeId,
          ).catch(() => {});
        }
        pushToast(t('sidebar.projectTree.toastMarkedAllRead'));
      }
    },
    [markSessionsReadBatch, pushToast, t],
  );

  const handleOpenContextMenuFromButton = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, session: SessionSummary__Output) => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      const nid = effectiveNodeIdBySessionIdRef.current[session.sessionId];
      setContextMenuAnchor({ session, nodeId: nid, x: rect.right + 4, y: rect.top });
    },
    [],
  );

  const handleRowContextMenu = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.preventDefault();
      event.stopPropagation();
      const nid = effectiveNodeIdBySessionIdRef.current[session.sessionId];
      setContextMenuAnchor({ session, nodeId: nid, x: event.clientX, y: event.clientY });
    },
    [],
  );

  const hoverCardDisabled =
    Boolean(contextMenuAnchor) || Boolean(editSessionModalId) || Boolean(editingSession);
  // BUG 0167：与 RSide 文件树/Git 列表对齐，消除非合成层重排与 activeTurn 高频重渲染后恢复当帧即时启动（零帧延迟跟手）。
  const hoverPlate = useHoverPlate();
  const listRef = React.useRef<HTMLDivElement>(null);
  const savingRenameSessionIdRef = React.useRef(savingRenameSessionId);
  savingRenameSessionIdRef.current = savingRenameSessionId;

  // 委托式键盘聚焦标记（替代挂在每条 .session-row 上的 :has(:focus-visible)，零高频样式失效开销）。
  const kbFocusedRowRef = React.useRef<HTMLElement | null>(null);
  const clearKbFocusedRow = React.useCallback(() => {
    if (kbFocusedRowRef.current) {
      delete kbFocusedRowRef.current.dataset.kbFocus;
      kbFocusedRowRef.current = null;
    }
  }, []);

  React.useEffect(() => clearKbFocusedRow, [clearKbFocusedRow]);

  const handleFocusCapture = React.useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const target = event.target;
      const row =
        target instanceof HTMLElement ? target.closest<HTMLElement>('.session-row') : null;
      const isFocusVisible =
        target instanceof Element &&
        typeof target.matches === 'function' &&
        target.matches(':focus-visible');
      if (row && isFocusVisible) {
        if (kbFocusedRowRef.current && kbFocusedRowRef.current !== row) {
          delete kbFocusedRowRef.current.dataset.kbFocus;
        }
        row.dataset.kbFocus = 'true';
        kbFocusedRowRef.current = row;
      } else {
        clearKbFocusedRow();
      }
    },
    [clearKbFocusedRow],
  );

  const handleBlurCapture = React.useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const next = event.relatedTarget;
      const nextRow =
        next instanceof HTMLElement ? next.closest<HTMLElement>('.session-row') : null;
      if (kbFocusedRowRef.current && kbFocusedRowRef.current !== nextRow) {
        delete kbFocusedRowRef.current.dataset.kbFocus;
        kbFocusedRowRef.current = null;
      }
    },
    [],
  );

  const handleStartInlineRename = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      const currentArchiving = useArchiveStore.getState().archivingSessionIds;
      if (!canRenameSessionTitle(session, currentArchiving)) return;
      if (savingRenameSessionIdRef.current === session.sessionId) return;
      event.preventDefault();
      event.stopPropagation();
      clearSelectNotifyTimer();
      setContextMenuAnchor(null);
      hoverPlate.hide();
      const nid = effectiveNodeIdBySessionIdRef.current[session.sessionId];
      const aliases = useUiStore.getState().localSessionAliases;
      const initialTitle =
        getLocalSessionAlias(aliases, nid, session.sessionId) ||
        resolveEditableSessionTitle(session, aliases);
      setEditingSession({
        sessionId: session.sessionId,
        initialTitle,
      });
    },
    [clearSelectNotifyTimer, hoverPlate.hide],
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

  const totalVisibleRows = React.useMemo(() => {
    let total = 0;
    for (const sec of sections) {
      if (!collapsedGroups[sec.id]) total += sec.items.length;
    }
    return total;
  }, [collapsedGroups, sections]);

  const hoverLayerResetKey = React.useMemo(
    () =>
      JSON.stringify([
        viewScope,
        activeNodeId,
        selectedFilterRepoId,
        sidebarKindFilter,
        sidebarQuery,
        collapsedGroups,
      ]),
    [activeNodeId, collapsedGroups, selectedFilterRepoId, sidebarKindFilter, sidebarQuery, viewScope],
  );

  // 记录上一帧每条会话的状态指示器，供跨分组迁移（如「已完成待查看」->「今天」）时续接左侧竖线平滑淡出。
  const prevIndicatorBySessionRef = React.useRef<Map<string, SidebarSessionIndicator>>(new Map());
  React.useEffect(() => {
    const nextMap = new Map<string, SidebarSessionIndicator>();
    for (const sec of sections) {
      for (const item of sec.items) {
        nextMap.set(item.session.sessionId, item.indicator);
      }
    }
    prevIndicatorBySessionRef.current = nextMap;
  }, [sections]);

  const activePlateLayoutSig = React.useMemo(
    () =>
      sections
        .map((sec) =>
          collapsedGroups[sec.id]
            ? `${sec.id}:c`
            : `${sec.id}:${sec.items.map((it) => it.session.sessionId).join(',')}`,
        )
        .join('|'),
    [collapsedGroups, sections],
  );

  const suppressActivePlate = Boolean(
    activeSessionId &&
      (Boolean(archivingSessionIds[activeSessionId]) ||
        editingSession?.sessionId === activeSessionId),
  );

  const choreography = useSidebarCardChoreography({
    containerRef: hoverPlate.containerRef,
    sections,
    collapsedGroups,
    resetKey: hoverLayerResetKey,
    resolvedMotionMode,
    isWindowVisible,
    disabled: isSidebarDragging || totalVisibleRows > LARGE_SESSION_LIST_THRESHOLD,
    onWillAnimate: hoverPlate.hide,
  });

  const activePlate = useSidebarActivePlate({
    containerRef: hoverPlate.containerRef,
    activeSessionId,
    suppressPlate: suppressActivePlate,
    layoutSignature: activePlateLayoutSig,
    resetKey: hoverLayerResetKey,
    resolvedMotionMode,
    isWindowVisible,
    isDragging: isSidebarDragging,
    lastLiftedIdsRef: choreography.lastLiftedIdsRef,
  });

  React.useEffect(() => {
    hoverPlate.hide();
  }, [collapsedGroups, hoverPlate.hide, sections.length, selectedFilterRepoId, sidebarKindFilter, sidebarQuery]);

  return (
    <div
      ref={listRef}
      data-slot="project-tree"
      data-view-mode="status-three-tier-v2"
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={cn(
        'min-h-0 flex-1 overflow-y-auto no-scrollbar px-2.5 py-2 space-y-3',
        className,
      )}
    >
      {sections.length === 0 ? (
        <div className="rounded-lg px-2.5 py-4 text-[12.5px] leading-relaxed text-muted-foreground/85">
          {hasQuery ? (
            <>{t('sidebar.projectTree.emptySearch', { query: sidebarQuery.trim() })}</>
          ) : selectedFilterRepo ? (
            <div className="space-y-1.5">
              <div>
                {t('sidebar.projectTree.emptyRepoFilter', {
                  name: selectedFilterRepo.displayName,
                })}
              </div>
              <button
                type="button"
                onClick={() => setSelectedFilterRepoId(null)}
                className="text-[12px] font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer"
              >
                {t('sidebar.projectTree.viewAllSessions')}
              </button>
            </div>
          ) : sidebarKindFilter !== 'all' ? (
            <div className="space-y-1.5">
              <div>{t('sidebar.projectTree.emptyKindFilter')}</div>
              <button
                type="button"
                onClick={() => setSidebarKindFilter('all')}
                className="text-[12px] font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer"
              >
                {t('sidebar.projectTree.showAllSessions')}
              </button>
            </div>
          ) : (
            <>{t('sidebar.projectTree.emptyDefault')}</>
          )}
        </div>
      ) : (
        <div
          ref={hoverPlate.containerRef}
          data-large-list={totalVisibleRows > LARGE_SESSION_LIST_THRESHOLD ? 'true' : undefined}
          onMouseLeave={hoverPlate.hide}
          className="relative space-y-3 pb-2"
        >
          <div
            ref={hoverPlate.plateRef}
            data-slot="sidebar-hover-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,opacity] duration-150 ease-out"
          />
          <div
            ref={activePlate.plateRef}
            data-slot="sidebar-active-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-[1] rounded-lg border border-border bg-card opacity-0 shadow-xs"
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
                <div
                  data-slot="sidebar-section-header"
                  className="flex h-[22px] items-center justify-between px-2 text-[11px] font-medium text-muted-foreground select-none"
                >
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
                          title={
                            isGroupArchiving
                              ? t('sidebar.projectTree.archivingGroup')
                              : t('sidebar.projectTree.archiveEarlierUnpinned')
                          }
                          aria-label={
                            isGroupArchiving
                              ? t('sidebar.projectTree.archivingGroup')
                              : t('sidebar.projectTree.archiveEarlierUnpinned')
                          }
                          className="cursor-pointer rounded p-1 hover:bg-sidebar-accent disabled:cursor-wait disabled:opacity-60"
                          onClick={() => void archive(section.items.map((item) => item.session), true)}
                        >
                          {isGroupArchiving ? (
                            <Loader2 className="size-3.5 animate-spin text-emphasis" strokeWidth={1.75} />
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
                        title={t('sidebar.projectTree.markAllReadTitle')}
                      >
                        {t('sidebar.projectTree.markAllRead')}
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
                            className="size-1.5 rounded-full bg-[var(--verdor-done)]"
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
                      const sid = item.session.sessionId;
                      const sessionNodeId =
                        item.nodeId || effectiveNodeIdBySessionId[sid] || undefined;
                      const isActive = activeSessionKey
                        ? activeSessionKey.sessionId === sid &&
                          (!sessionNodeId || activeSessionKey.nodeId === sessionNodeId)
                        : sid === activeSessionId;
                      const isArchiving = isSessionArchiving(sid, sessionNodeId);
                      const isEditing = !isArchiving && editingSession?.sessionId === sid;
                      const bgBrowserControlState = !isActive
                        ? resolveSessionBackgroundBrowserControlState(
                            {
                              bySession: browserBySession,
                              remoteControlBySession: browserRemoteControlBySession,
                            },
                            sid,
                          )
                        : null;

                      const exitingSpineTone = resolveSpineFadeTone(
                        prevIndicatorBySessionRef.current.get(sid),
                        item.indicator,
                      );
                      const ownerDevice = sessionNodeId ? devicesById[sessionNodeId] : undefined;
                      const deviceAlias = ownerDevice
                        ? resolveDeviceDisplayName(ownerDevice, localDeviceFallbackTitle)
                        : sessionNodeId;
                      const deviceOffline = Boolean(
                        ownerDevice &&
                          (ownerDevice.reconnecting ||
                            ownerDevice.status === 'disconnected' ||
                            ownerDevice.status === 'error'),
                      );
                      const deviceReconnecting = Boolean(ownerDevice?.reconnecting);
                      const rowHarnesses = ownerDevice?.harnesses ?? harnesses;

                      return (
                        <SidebarSessionRow
                          key={sessionNodeId ? `${sessionNodeId}::${sid}` : sid}
                          session={item.session}
                          sectionId={section.id}
                          displayTitle={item.displayTitle}
                          indicator={item.indicator}
                          exitingSpineTone={exitingSpineTone}
                          useFloatingActivePlate={activePlate.plateReady}
                          isPinned={item.isPinned}
                          mountBadgeLabel={item.mountBadge?.label ?? null}
                          activeSubSessionCount={item.activeSubSessionCount}
                          relativeTimeLabel={item.relativeTimeLabel}
                          isActive={isActive}
                          isArchiving={isArchiving}
                          isEditing={isEditing}
                          editingInitialTitle={isEditing && editingSession ? editingSession.initialTitle : ''}
                          isSavingRename={savingRenameSessionId === sid}
                          bgBrowserControlState={bgBrowserControlState}
                          nodeId={sessionNodeId}
                          deviceAlias={deviceAlias}
                          deviceColorToken={ownerDevice?.colorToken}
                          showDeviceBadge={showDeviceBadge}
                          deviceOffline={deviceOffline}
                          deviceReconnecting={deviceReconnecting}
                          hoverCardDisabled={hoverCardDisabled}
                          harnesses={rowHarnesses}
                          onHoverTarget={hoverPlate.moveTo}
                          onSelectSession={handleSelectSession}
                          onStartInlineRename={handleStartInlineRename}
                          onCommitInlineRename={handleCommitInlineRename}
                          onCancelInlineRename={handleCancelInlineRename}
                          onRowContextMenu={handleRowContextMenu}
                          onQuickMarkRead={handleQuickMarkRead}
                          onQuickPinToggle={handleQuickPinToggle}
                          onOpenContextMenuFromButton={handleOpenContextMenuFromButton}
                          t={t}
                        />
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
          key={hoverLayerResetKey}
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
