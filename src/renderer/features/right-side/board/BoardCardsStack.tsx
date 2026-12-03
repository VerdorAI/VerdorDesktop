import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { GetGitStatusResponse__Output } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { AgentsCard } from './AgentsCard';
import { DeliverablesCard } from './DeliverablesCard';
import { GitStatusCard } from './GitStatusCard';
import { PluginStatusCard } from './PluginStatusCard';
import { ProjectContextCard } from './ProjectContextCard';
import { TerminalsCard } from './TerminalsCard';

/** 在内嵌与悬浮看板之间复用同一组语义卡片。 */
export function BoardCardsStack({ paneIdx = 0, embedded = false }: { paneIdx?: 0 | 1; embedded?: boolean }) {
  const navigate = useNavigate();
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  const view = useSessionStore((state) => state.view);
  const sessions = useSessionStore((state) => state.sessions);
  const subSessionsByParentId = useSessionStore((state) => state.subSessionsByParentId);
  const pendingApprovalBySession = useSessionStore((state) => state.pendingApprovalBySession);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const focusWorkspaceRoot = view.session
    ? resolveSessionFocusWorkspaceRoot(view.session, projectsById, activeMountIdBySession)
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
  const [localGit, setLocalGit] = useState<{ root: string; status: GetGitStatusResponse__Output } | null>(null);
  const gitStatus = cachedGitStatus ?? (connection.status === 'connected' && focusWorkspaceRoot && localGit?.root === focusWorkspaceRoot ? localGit.status : null);

  const activeSessionId = view.session?.sessionId || sessionId || '';
  const isTopLevelSession =
    Boolean(activeSessionId) &&
    !(view.session?.parentSessionId || '').trim() &&
    (view.session?.subsessionDepth ?? 0) === 0;
  const activeSubSessions = useMemo(
    () => (isTopLevelSession && activeSessionId ? subSessionsByParentId[activeSessionId] ?? [] : []),
    [activeSessionId, isTopLevelSession, subSessionsByParentId],
  );

  useEffect(() => {
    if (connection.status === 'connected') void usePluginStore.getState().refreshBoardStatus(workspaceRoot);
  }, [connection.status, connection.handshake?.daemonEpoch, workspaceRoot]);

  useEffect(() => {
    if (
      connection.status !== 'connected' ||
      !isTopLevelSession ||
      !activeSessionId ||
      activeSessionId in subSessionsByParentId
    ) {
      return;
    }
    void useSessionStore.getState().loadSubSessions(activeSessionId);
  }, [activeSessionId, connection.status, isTopLevelSession, subSessionsByParentId]);

  useEffect(() => {
    if (connection.status !== 'connected' || !focusWorkspaceRoot || cachedGitStatus) return;
    let cancelled = false;
    void getVerdorClient().getGitStatus(focusWorkspaceRoot).then((status) => {
      if (!cancelled) setLocalGit({ root: focusWorkspaceRoot, status });
    }).catch(() => {});
    return () => { cancelled = true; };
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

  const snapshot = useMemo(() => selectLiveOverviewSnapshot({
    view,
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
    nodeLabel: connection.handshake?.hostname || (connection.status === 'connected' ? connection.transportLabel || '已连接节点' : undefined),
  }), [view, workspaceRoot, canonicalRoot, gitStatus, sessions, activeSubSessions, tasks, pendingApprovalBySession, boardStatusItems,
    detectedLocalUrls, connection.handshake?.hostname, connection.status, connection.transportLabel]);

  return (
    <div className={`grid min-w-0 grid-cols-1 gap-2 ${embedded ? '@min-[600px]:grid-cols-2' : ''}`}>
      <ProjectContextCard project={snapshot.project} />
      <GitStatusCard git={snapshot.git} paneIdx={paneIdx} firstChange={gitStatus?.changes[0]?.path} />
      <AgentsCard
        key={sessionId}
        agents={snapshot.agentsAndWatchers}
        onFocusSession={handleFocusSubSession}
      />
      <TerminalsCard terminals={snapshot.terminals} paneIdx={paneIdx} />
      <DeliverablesCard items={snapshot.deliverables} paneIdx={paneIdx} />
      <PluginStatusCard items={snapshot.pluginStatuses} workspaceRoot={workspaceRoot} sessionId={sessionId ?? undefined} />
    </div>
  );
}
