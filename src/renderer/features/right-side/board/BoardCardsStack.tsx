import type * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import type { SessionViewState } from '@/entities/timeline';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import {
  CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC,
  CHOREO_STAGGER_BOARD_CARD_SEC,
  SPRING_VELVET_CARD,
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
import { AgentsCard } from './AgentsCard';
import { DeliverablesCard } from './DeliverablesCard';
import { GitStatusCard } from './GitStatusCard';
import { PluginStatusCard } from './PluginStatusCard';
import { ProjectContextCard } from './ProjectContextCard';
import { TerminalsCard } from './TerminalsCard';

export interface BoardCardsStackProps {
  paneIdx?: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
  floatingWidthPx?: number;
  draggingWidth?: boolean;
  onDockToRight?: () => void;
  onResetFloatingWidth?: () => void;
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerCancel?: () => void;
}

/** 在内嵌平铺看板与外部裸浮看板之间复用同一组语义卡片。 */
export function BoardCardsStack({
  paneIdx = 0,
  embedded = false,
  overlay = false,
  floatingWidthPx,
  draggingWidth = false,
  onDockToRight,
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
  const [playCardStagger] = useState(() => useUiStore.getState().sessionBoardRevealSeq > 0);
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

  useEffect(() => {
    if (connection.status === 'connected') void usePluginStore.getState().refreshBoardStatus(workspaceRoot);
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
    attemptedSubLoadRef.current = activeSessionId;
    void store.loadSubSessions(activeSessionId, { dedupe: true });
  }, [activeSessionId, connection.status, isTopLevelSession, hasLoadedSubSessions]);

  useEffect(() => {
    if (connection.status !== 'connected' || !focusWorkspaceRoot) return;
    const ws = useWorkspaceStore.getState();
    ws.ensureWorkspaceWatch(focusWorkspaceRoot);
    if (!cachedGitStatus) {
      void ws.loadWorkspaceGit(focusWorkspaceRoot, { silent: true });
    }
  }, [connection.status, connection.handshake?.daemonEpoch, focusWorkspaceRoot, cachedGitStatus]);

  const handleFocusSubSession = useCallback(
    (targetSessionId: string) => {
      if (!targetSessionId) return;
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: activeNodeId, sessionId: targetSessionId },
        });
      }
      void useSessionStore.getState().selectSession(targetSessionId);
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
      selectLiveOverviewSnapshot({
        view: overviewView as unknown as SessionViewState,
        workspaceRoot,
        taskWorkspaceRoot: canonicalRoot,
        gitStatus,
        sessions,
        subSessions: activeSubSessions,
        tasks,
        pendingApprovalBySession,
        boardStatusItems,
        detectedLocalUrls,
        now: Date.now(),
        nodeLabel:
          connection.handshake?.hostname ||
          (connection.status === 'connected' ? connection.transportLabel || '已连接节点' : undefined),
      }),
    [
      overviewView,
      workspaceRoot,
      canonicalRoot,
      gitStatus,
      sessions,
      activeSubSessions,
      tasks,
      pendingApprovalBySession,
      boardStatusItems,
      detectedLocalUrls,
      connection.handshake?.hostname,
      connection.status,
      connection.transportLabel,
    ],
  );

  const projectNode = (
    <ProjectContextCard
      project={snapshot.project}
      embedded={embedded}
      overlay={overlay}
      floatingWidthPx={floatingWidthPx}
      draggingWidth={draggingWidth}
      onDockToRight={onDockToRight}
      onResetFloatingWidth={onResetFloatingWidth}
      onFloatingWidthPointerDown={onFloatingWidthPointerDown}
      onFloatingWidthPointerMove={onFloatingWidthPointerMove}
      onFloatingWidthPointerUp={onFloatingWidthPointerUp}
      onFloatingWidthPointerCancel={onFloatingWidthPointerCancel}
    />
  );

  const gitNode = (
    <GitStatusCard
      git={snapshot.git}
      paneIdx={paneIdx}
      workspaceRoot={focusWorkspaceRoot}
      firstChange={gitStatus?.changes[0]?.path}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const agentsNode = (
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
  );

  const terminalsNode = (
    <TerminalsCard terminals={snapshot.terminals} paneIdx={paneIdx} embedded={embedded} overlay={overlay} />
  );

  const deliverablesNode = (
    <DeliverablesCard items={snapshot.deliverables} paneIdx={paneIdx} embedded={embedded} overlay={overlay} />
  );

  const statusNode = (
    <PluginStatusCard
      items={snapshot.pluginStatuses}
      workspaceRoot={workspaceRoot}
      sessionId={sessionId ?? undefined}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const wrapCard = (index: number, node: React.ReactNode) => {
    if (!playCardStagger || effectiveMotionMode === 'off') {
      return node;
    }
    const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
      delaySec:
        CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC +
        0.08 +
        computeStaggerDelaySec(index, CHOREO_STAGGER_BOARD_CARD_SEC),
      isWindowVisible,
    });
    return (
      <m.div
        initial={effectiveMotionMode === 'reduced' ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={cardTransition}
        className="min-w-0"
      >
        {node}
      </m.div>
    );
  };

  if (embedded) {
    return (
      <div
        data-slot="board-cards-stack"
        data-board-embedded="true"
        className="grid min-w-0 grid-cols-1 @min-[600px]:grid-cols-2"
      >
        <div className="relative flex min-w-0 flex-col @min-[600px]:after:pointer-events-none @min-[600px]:after:absolute @min-[600px]:after:top-3 @min-[600px]:after:right-0 @min-[600px]:after:bottom-3 @min-[600px]:after:w-px @min-[600px]:after:bg-border/60 @min-[600px]:after:content-[''] @min-[600px]:[&>section:last-child]:after:hidden">
          {wrapCard(0, projectNode)}
          {wrapCard(1, gitNode)}
          {wrapCard(2, terminalsNode)}
        </div>
        <div className="flex min-w-0 flex-col [&>section:last-child]:after:hidden">
          {wrapCard(3, agentsNode)}
          {wrapCard(4, deliverablesNode)}
          {wrapCard(5, statusNode)}
        </div>
      </div>
    );
  }

  return (
    <div data-slot="board-cards-stack" data-board-embedded="false" className="flex min-w-0 flex-col gap-2.5">
      {wrapCard(0, projectNode)}
      {wrapCard(1, gitNode)}
      {wrapCard(2, agentsNode)}
      {wrapCard(3, terminalsNode)}
      {wrapCard(4, deliverablesNode)}
      {wrapCard(5, statusNode)}
    </div>
  );
}
