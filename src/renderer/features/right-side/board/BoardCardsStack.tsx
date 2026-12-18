import * as React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef } from 'react';
import type { BoardCardId } from '@shared/board-preferences';
import { useNavigate } from '@tanstack/react-router';
import { m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import type { SessionViewState } from '@/entities/timeline';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useDeferredMount,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import {
  CHOREO_STAGGER_BOARD_CARD_SEC,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  computeStaggerDelaySec,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SheetContentLoading } from '../SheetContentLoading';
import { AgentsCard } from './AgentsCard';
import { DeliverablesCard } from './DeliverablesCard';
import { useBoardSort } from './useBoardSort';
import { PluginStatusCard } from './PluginStatusCard';
import { ProjectContextCard } from './ProjectContextCard';
import { TerminalsCard } from './TerminalsCard';

export interface BoardCardsStackProps {
  /** 外部看板的可见目标；退场期间保留卡片和滚动容器。 */
  visible?: boolean;
  paneIdx?: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
  floatingWidthPx?: number;
  draggingWidth?: boolean;
  onResetFloatingWidth?: () => void;
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerCancel?: () => void;
}

/** 在内嵌平铺看板与外部裸浮看板之间复用同一组语义卡片。 */
export const BoardCardsStack = React.memo(function BoardCardsStack({
  visible = true,
  paneIdx = 0,
  embedded = false,
  overlay = false,
  floatingWidthPx,
  draggingWidth = false,
  onResetFloatingWidth,
  onFloatingWidthPointerDown,
  onFloatingWidthPointerMove,
  onFloatingWidthPointerUp,
  onFloatingWidthPointerCancel,
}: BoardCardsStackProps) {
  const navigate = useNavigate();
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  // BUG 0100: 严禁直接订阅整块 state.view，仅通过 useShallow 订阅看板真实消费的低频切片，
  // 彻底阻断流式输出期间 50fps 全量重渲染。
  const overviewView = useSessionStore(
    useShallow((state) => ({
      session: state.view.session,
      currentRepoContext: state.view.currentRepoContext,
      pendingApprovals: state.view.pendingApprovals,
      externalSubagents: state.view.externalSubagents,
      turnStatus: state.view.turnStatus,
      sessionUsage: state.view.sessionUsage,
      contextWindow: state.view.contextWindow,
      items: state.view.items,
    })),
  );
  const activeSubagentId = useSessionStore((state) => state.activeSubagentId);
  const sessions = useSessionStore((state) => state.sessions);
  const subSessionsByParentId = useSessionStore((state) => state.subSessionsByParentId);
  const pendingApprovalBySession = useSessionStore((state) => state.pendingApprovalBySession);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const focusWorkspaceRoot = overviewView.session
    ? resolveSessionFocusWorkspaceRoot(overviewView.session, projectsById, activeMountIdBySession)
    : sanitizeWorkspaceRpcRoot(workspaceRoot);
  const cachedGitStatus = useWorkspaceStore((state) =>
    focusWorkspaceRoot
      ? (state.gitStatusByRoot[focusWorkspaceRoot] ??
        (!state.gitStatusRoot || state.gitStatusRoot === focusWorkspaceRoot ? state.gitStatus : null))
      : null,
  );
  const tasks = useTerminalStore((state) => state.tasks);
  const detectedLocalUrls = useTerminalStore((state) => state.detectedLocalUrls);
  const boardStatusItems = usePluginStore((state) => state.boardStatusItems);
  const connection = useConnectionStore((state) => state.connection);
  const activeNodeId = useConnectionStore((state) => state.activeNodeId);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const order = useUiStore((state) => state.boardCardOrder);
  const statusLimit = useUiStore((state) => state.boardStatusLimit);
  const gitStatus = cachedGitStatus;

  const activeSessionId = overviewView.session?.sessionId || sessionId || '';
  const isTopLevelSession =
    Boolean(activeSessionId) &&
    !(overviewView.session?.parentSessionId || '').trim() &&
    (overviewView.session?.subsessionDepth ?? 0) === 0;
  const activeSubSessions = useMemo(
    () => (isTopLevelSession && activeSessionId ? subSessionsByParentId[activeSessionId] ?? [] : []),
    [activeSessionId, isTopLevelSession, subSessionsByParentId],
  );

  // 切换会话或首次展示看板时先让出首帧绘制壳体，再经 rAF + startTransition 异步推导快照与挂载卡片。
  const boardReady = useDeferredMount(activeSessionId || 'none', { immediate: !visible });

  // 将看板快照所依赖的高频/大集合输入降级为并发可中断值，避免流式输出或大变更集同步阻塞主线程。
  const deferredOverviewView = useSafeDeferredValue(overviewView);
  const deferredGitStatus = useSafeDeferredValue(gitStatus);
  const deferredSessions = useSafeDeferredValue(sessions);
  const deferredSubSessions = useSafeDeferredValue(activeSubSessions);
  const deferredTasks = useSafeDeferredValue(tasks);
  const deferredBoardStatusItems = useSafeDeferredValue(boardStatusItems);

  useEffect(() => {
    if (connection.status !== 'connected') return;
    if (!isBrowserAsyncRenderRuntime()) {
      void usePluginStore.getState().refreshBoardStatus(workspaceRoot);
      return;
    }
    return scheduleAfterPaintTransition(() => {
      void usePluginStore.getState().refreshBoardStatus(workspaceRoot);
    }, 1);
  }, [connection.status, connection.handshake?.daemonEpoch, workspaceRoot]);

  const hasLoadedSubSessions = useSessionStore((state) =>
    Boolean(activeSessionId && activeSessionId in state.subSessionsByParentId),
  );
  const attemptedSubLoadRef = useRef<string>('');

  useEffect(() => {
    if (
      connection.status !== 'connected' ||
      !isTopLevelSession ||
      !activeSessionId ||
      hasLoadedSubSessions
    ) {
      if (hasLoadedSubSessions && attemptedSubLoadRef.current === activeSessionId) {
        attemptedSubLoadRef.current = '';
      }
      return;
    }
    const store = useSessionStore.getState();
    if (
      store.loadingSubSessionsByParentId[activeSessionId] ||
      attemptedSubLoadRef.current === activeSessionId
    ) {
      return;
    }
    const runLoad = () => {
      const latest = useSessionStore.getState();
      if (
        latest.loadingSubSessionsByParentId[activeSessionId] ||
        attemptedSubLoadRef.current === activeSessionId
      ) {
        return;
      }
      attemptedSubLoadRef.current = activeSessionId;
      void latest.loadSubSessions(activeSessionId, { dedupe: true });
    };
    if (!isBrowserAsyncRenderRuntime()) {
      runLoad();
      return;
    }
    return scheduleAfterPaintTransition(runLoad, 1);
  }, [activeSessionId, connection.status, isTopLevelSession, hasLoadedSubSessions]);

  useEffect(() => {
    if (connection.status !== 'connected' || !focusWorkspaceRoot) return;
    const ws = useWorkspaceStore.getState();
    ws.ensureWorkspaceWatch(focusWorkspaceRoot);
    if (!cachedGitStatus) {
      if (!isBrowserAsyncRenderRuntime()) {
        void ws.loadWorkspaceGit(focusWorkspaceRoot, { silent: true });
        return;
      }
      return scheduleAfterPaintTransition(() => {
        void useWorkspaceStore.getState().loadWorkspaceGit(focusWorkspaceRoot, { silent: true });
      }, 1);
    }
  }, [connection.status, connection.handshake?.daemonEpoch, focusWorkspaceRoot, cachedGitStatus]);

  const handleFocusSubSession = useCallback(
    (targetSessionId: string) => {
      if (!targetSessionId) return;
      startTransition(() => {
        if (activeNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: activeNodeId, sessionId: targetSessionId },
          });
        }
        void useSessionStore.getState().selectSession(targetSessionId);
      });
    },
    [activeNodeId, navigate],
  );

  const handleInspectSubagent = useCallback((subagentId: string) => {
    useSessionStore.getState().focusExternalSubagent(subagentId);
  }, []);

  const handleCancelExternalSubagent = useCallback(
    (subagentId: string) =>
      useSessionStore.getState().cancelExternalSubagent(subagentId, activeSessionId || undefined),
    [activeSessionId],
  );

  const snapshot = useMemo(
    () =>
      !boardReady
        ? null
        : selectLiveOverviewSnapshot({
            view: deferredOverviewView as unknown as SessionViewState,
            contextPercent:
              deferredOverviewView.contextWindow && deferredOverviewView.contextWindow.maxTokens > 0
                ? (deferredOverviewView.contextWindow.usedTokens /
                    deferredOverviewView.contextWindow.maxTokens) *
                  100
                : undefined,
            workspaceRoot,
            taskWorkspaceRoot: canonicalRoot,
            gitStatus: deferredGitStatus,
            sessions: deferredSessions,
            subSessions: deferredSubSessions,
            tasks: deferredTasks,
            pendingApprovalBySession,
            boardStatusItems: deferredBoardStatusItems,
            detectedLocalUrls,
            now: Date.now(),
            nodeLabel:
              connection.handshake?.hostname ||
              (connection.status === 'connected' ? connection.transportLabel || '已连接节点' : undefined),
          }),
    [
      boardReady,
      deferredOverviewView,
      workspaceRoot,
      canonicalRoot,
      deferredGitStatus,
      deferredSessions,
      deferredSubSessions,
      deferredTasks,
      pendingApprovalBySession,
      deferredBoardStatusItems,
      detectedLocalUrls,
      connection.handshake?.hostname,
      connection.status,
      connection.transportLabel,
    ],
  );

  const projectNode = snapshot ? (
    <ProjectContextCard
      project={snapshot.project}
      git={snapshot.git}
      paneIdx={paneIdx}
      embedded={embedded}
      overlay={overlay}
      floatingWidthPx={floatingWidthPx}
      draggingWidth={draggingWidth}
      onResetFloatingWidth={onResetFloatingWidth}
      onFloatingWidthPointerDown={onFloatingWidthPointerDown}
      onFloatingWidthPointerMove={onFloatingWidthPointerMove}
      onFloatingWidthPointerUp={onFloatingWidthPointerUp}
      onFloatingWidthPointerCancel={onFloatingWidthPointerCancel}
    />
  ) : null;

  const agentsNode = snapshot ? (
    <AgentsCard
      key={sessionId}
      agents={snapshot.agentsAndWatchers}
      activeSubagentId={activeSubagentId}
      onFocusSession={handleFocusSubSession}
      onInspectSubagent={handleInspectSubagent}
      onCancelExternalSubagent={handleCancelExternalSubagent}
      embedded={embedded}
      overlay={overlay}
    />
  ) : null;

  const terminalsNode = snapshot ? (
    <TerminalsCard terminals={snapshot.terminals} paneIdx={paneIdx} embedded={embedded} overlay={overlay} />
  ) : null;

  const deliverablesNode = snapshot ? (
    <DeliverablesCard items={snapshot.deliverables} paneIdx={paneIdx} embedded={embedded} overlay={overlay} />
  ) : null;

  const statusNode = snapshot ? (
    <PluginStatusCard
      items={snapshot.pluginStatuses}
      statusLimit={statusLimit}
      workspaceRoot={workspaceRoot}
      sessionId={sessionId ?? undefined}
      embedded={embedded}
      overlay={overlay}
    />
  ) : null;

  const cards: Record<BoardCardId, React.ReactNode> = {
    agents: snapshot?.agentsAndWatchers.totalCount ? agentsNode : null,
    terminals: snapshot?.terminals.length ? terminalsNode : null,
    status: snapshot?.pluginStatuses.length ? statusNode : null,
    deliverables: snapshot?.deliverables.length ? deliverablesNode : null,
  };
  const ids = order.filter((id) => cards[id] !== null);
  const { preview, ...sortEvents } = useBoardSort(ids);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  if (!boardReady || !snapshot) {
    return (
      <div
        data-slot="board-cards-stack"
        data-board-embedded={embedded}
        data-board-async-loading="true"
        className={embedded ? 'min-w-0' : 'flex min-w-0 flex-col gap-3.5'}
      >
        <SheetContentLoading variant="document" label="正在加载实况看板…" />
      </div>
    );
  }
  const wrapCard = (id: BoardCardId | 'project', index: number) => {
    const node = id === 'project' ? projectNode : cards[id];
    const key = id === 'project' ? undefined : id;
    if (embedded) {
      return (
        <div key={id} data-board-key={key} className="relative min-w-0 break-inside-avoid [&:not(:first-child)]:before:mx-4 [&:not(:first-child)]:before:block [&:not(:first-child)]:before:h-px [&:not(:first-child)]:before:bg-border/55">
          {node}
        </div>
      );
    }
    const delay = computeStaggerDelaySec(visible ? index : ids.length - index, CHOREO_STAGGER_BOARD_CARD_SEC);
    const hidden = { opacity: 0, x: effectiveMotionMode === 'full' ? '110%' : '0%' };
    const transition = resolveVelvetTransition(resolvedMotionMode, visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS, {
      delaySec: delay, isWindowVisible, dragging: draggingWidth,
    });
    return (
      <m.div
        key={id}
        data-board-key={key}
        initial={visible && effectiveMotionMode !== 'off' ? hidden : false}
        animate={visible ? { opacity: 1, x: '0%' } : hidden}
        transition={transition}
        className="min-w-0"
      >
        {node}
      </m.div>
    );
  };

  return (
    <div
      {...sortEvents}
      data-slot="board-cards-stack"
      data-board-embedded={embedded}
      className={embedded
        ? 'min-w-0 @min-[600px]:columns-2 @min-[600px]:gap-0 @min-[600px]:[&>div:nth-child(3)]:break-before-column @min-[600px]:[&>div:nth-child(3)]:before:hidden'
        : 'flex min-w-0 flex-col gap-2.5'}
    >
      {wrapCard('project', 0)}
      {ids.map((id, index) => wrapCard(id, index + 1))}
      {preview}
    </div>
  );
});
