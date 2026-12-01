import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Plug,
  Power,
  RefreshCw,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type {
  BackgroundTaskSummary__Output,
  ConnectionConfig,
  ConnectionState,
  CreateSessionInput,
  GetGitStatusResponse__Output,
  HarnessInfo__Output,
  NoticeFrame__Output,
  SendSessionCommandInput,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  WorktreeInfo__Output,
} from '../shared/types';
import { ChatPanel } from './components/ChatPanel';
import { ConnectionPanel } from './components/ConnectionPanel';
import { Sidebar } from './components/Sidebar';
import { TerminalPanel } from './components/TerminalPanel';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
} from './timeline';

const INITIAL_CONNECTION_STATE: ConnectionState = {
  status: 'disconnected',
  mode: null,
  transportLabel: '',
  endpointAddress: '',
  clientId: '',
  handshake: null,
  harnesses: [],
  error: null,
  connectedAtUnixMs: null,
};

export const App: React.FC = () => {
  const [connState, setConnState] = useState<ConnectionState>(INITIAL_CONNECTION_STATE);
  const [showConnectionView, setShowConnectionView] = useState(true);
  const [showHarnessesDrawer, setShowHarnessesDrawer] = useState(false);
  const [probingHarnesses, setProbingHarnesses] = useState(false);

  const [defaultWorkspaceRoot, setDefaultWorkspaceRoot] = useState('');
  const [sessions, setSessions] = useState<SessionSummary__Output[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionView, setSessionView] = useState<SessionViewState>(createEmptySessionViewState);

  const [gitStatus, setGitStatus] = useState<GetGitStatusResponse__Output | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeInfo__Output[]>([]);

  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminals, setTerminals] = useState<BackgroundTaskSummary__Output[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);

  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;

  const loadGitForWorkspace = useCallback(async (wsRoot: string) => {
    if (!wsRoot) {
      setGitStatus(null);
      setWorktrees([]);
      return;
    }
    try {
      const [status, wts] = await Promise.all([
        window.zephyr.getGitStatus(wsRoot),
        window.zephyr.listWorktrees(wsRoot),
      ]);
      setGitStatus(status);
      setWorktrees(wts);
    } catch {
      setGitStatus(null);
      setWorktrees([]);
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await window.zephyr.listSessions('');
      setSessions(list);
    } catch {
      // ignore transient errors
    }
  }, []);

  const refreshTerminals = useCallback(async (wsRoot?: string) => {
    try {
      const list = await window.zephyr.listBackgroundTasks({
        workspaceRoot: wsRoot || '',
        scope: 'TASK_SCOPE_WORKSPACE',
      });
      setTerminals(list);
      setActiveTerminalId((cur) => {
        if (cur && list.some((t) => t.taskId === cur)) return cur;
        return list[0]?.taskId ?? null;
      });
    } catch {
      // ignore
    }
  }, []);

  const openSession = useCallback(
    async (session: SessionSummary__Output) => {
      const prevId = activeSessionIdRef.current;
      if (prevId && prevId !== session.sessionId) {
        void window.zephyr.unwatchSession(prevId).catch(() => {});
      }

      setActiveSessionId(session.sessionId);
      setDefaultWorkspaceRoot(session.workspaceRoot);

      try {
        const snapshot = await window.zephyr.getSessionSnapshot(session.sessionId, 200);
        const hydrated = hydrateSessionSnapshot(snapshot);
        setSessionView(hydrated);
        await window.zephyr.watchSession(session.sessionId, hydrated.latestSeq || '0');
        void loadGitForWorkspace(session.effectiveCwd || session.workspaceRoot);
        void refreshTerminals(session.workspaceRoot);
      } catch (err) {
        setSessionView({
          ...createEmptySessionViewState(),
          session,
          lastError: (err as Error).message,
        });
      }
    },
    [loadGitForWorkspace, refreshTerminals],
  );

  // Initial state hydration & push event subscriptions
  useEffect(() => {
    void window.zephyr
      .getPreferences()
      .then((prefs) => {
        setDefaultWorkspaceRoot(prefs.lastWorkspaceRoot || '');
        setTerminalOpen(Boolean(prefs.terminalOpen));
      })
      .catch(() => {});

    void window.zephyr
      .getConnectionState()
      .then((state) => {
        setConnState(state);
        if (state.status === 'connected') {
          setShowConnectionView(false);
          void refreshSessions();
          void refreshTerminals();
        }
      })
      .catch(() => {});

    const unsubState = window.zephyr.onConnectionState((state) => {
      setConnState(state);
      if (state.status === 'connected') {
        setShowConnectionView(false);
      } else if (state.status === 'disconnected') {
        setSessions([]);
        setActiveSessionId(null);
        setSessionView(createEmptySessionViewState());
        setTerminals([]);
        setActiveTerminalId(null);
        setGitStatus(null);
        setWorktrees([]);
      }
    });

    const unsubNotice = window.zephyr.onNotice((frame: NoticeFrame__Output) => {
      if (frame.payload === 'sessionChanged') {
        void refreshSessions();
      } else if (frame.payload === 'backgroundTask') {
        void refreshTerminals();
      }
    });

    const unsubSessionFrame = window.zephyr.onSessionFrame(
      (frame: SessionServerFrame__Output) => {
        if (frame.sessionId === activeSessionIdRef.current) {
          setSessionView((prev) => applySessionFrame(prev, frame));
        }
      },
    );

    const unsubSnapshot = window.zephyr.onSessionSnapshotRefresh(
      (payload: SessionSnapshotRefreshEvent) => {
        if (payload.sessionId === activeSessionIdRef.current) {
          setSessionView(hydrateSessionSnapshot(payload.snapshot));
        }
      },
    );

    return () => {
      unsubState();
      unsubNotice();
      unsubSessionFrame();
      unsubSnapshot();
    };
  }, [refreshSessions, refreshTerminals]);

  const handleConnect = async (config: ConnectionConfig) => {
    const next = await window.zephyr.connect(config);
    setConnState(next);
    if (next.status === 'connected') {
      setShowConnectionView(false);
      const list = await window.zephyr.listSessions('');
      setSessions(list);
      if (list.length > 0) {
        await openSession(list[0]);
      } else {
        setActiveSessionId(null);
        setSessionView(createEmptySessionViewState());
      }
      await refreshTerminals();
    }
  };

  const handleDisconnect = async () => {
    await window.zephyr.disconnect();
    setShowConnectionView(true);
    setShowHarnessesDrawer(false);
  };

  const handleCreateSession = async (input: CreateSessionInput) => {
    const created = await window.zephyr.createSession(input);
    void window.zephyr.updatePreferences({ lastWorkspaceRoot: input.workspaceRoot }).catch(() => {});
    setDefaultWorkspaceRoot(input.workspaceRoot);
    await refreshSessions();
    await openSession(created);
  };

  const handleDeleteSession = async (req: {
    sessionId: string;
    cleanupWorktree: boolean;
    forceDirtyWorktree: boolean;
  }) => {
    await window.zephyr.deleteSession(req);
    const remaining = await window.zephyr.listSessions('');
    setSessions(remaining);
    if (activeSessionId === req.sessionId) {
      if (remaining.length > 0) {
        await openSession(remaining[0]);
      } else {
        setActiveSessionId(null);
        setSessionView(createEmptySessionViewState());
        setGitStatus(null);
        setWorktrees([]);
      }
    }
  };

  const handleSendCommand = async (req: SendSessionCommandInput) => {
    await window.zephyr.sendSessionCommand(req);
  };

  const handleCreateTerminal = async (cols: number, rows: number) => {
    const wsRoot =
      sessionView.session?.effectiveCwd ||
      sessionView.session?.workspaceRoot ||
      defaultWorkspaceRoot;
    if (!wsRoot) return;
    const task = await window.zephyr.createUserTerminal({
      workspaceRoot: wsRoot,
      cols,
      rows,
      title: `Shell · ${wsRoot.split('/').pop() || 'workspace'}`,
    });
    await refreshTerminals(wsRoot);
    setActiveTerminalId(task.taskId);
    setTerminalOpen(true);
  };

  const handleKillTerminal = async (taskId: string) => {
    await window.zephyr.killBackgroundTask(taskId, false);
    const wsRoot = sessionView.session?.workspaceRoot || defaultWorkspaceRoot;
    await refreshTerminals(wsRoot);
  };

  const handleReprobeHarnesses = async () => {
    setProbingHarnesses(true);
    try {
      const harnesses: HarnessInfo__Output[] = await window.zephyr.listHarnesses(true);
      setConnState((prev) => ({ ...prev, harnesses }));
    } finally {
      setProbingHarnesses(false);
    }
  };

  const activeWorkspaceRoot =
    sessionView.session?.effectiveCwd ||
    sessionView.session?.workspaceRoot ||
    defaultWorkspaceRoot;
  const isConnected = connState.status === 'connected';
  const hs = connState.handshake;

  return (
    <div className="app-shell">
      {/* Top Status & Mode Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark">
            <span
              className="brand-dot"
              style={{
                background: isConnected ? '#3fb984' : connState.status === 'error' ? '#e26165' : '#68807a',
                boxShadow: isConnected ? '0 0 10px rgba(63, 185, 132, 0.7)' : 'none',
              }}
            />
            <span>幽篁 · Zephyr</span>
            <span className="brand-sub">Desktop Shell</span>
          </div>

          {isConnected && hs && (
            <>
              <span className={`badge ${hs.ephemeral ? 'warn' : 'ok'}`}>
                {connState.transportLabel}
              </span>
              {hs.ephemeral && <span className="badge warn mono">ephemeral</span>}
              <span className="badge mono" title={`daemon_id: ${hs.daemonId}`}>
                id:{hs.daemonId.slice(0, 8)}
              </span>
              <span className="badge mono" title={`daemon_epoch: ${hs.daemonEpoch}`}>
                epoch:{hs.daemonEpoch.slice(0, 12)}
              </span>
              <span className="badge mono">{hs.hostname}</span>
            </>
          )}
        </div>

        <div className="topbar-right">
          {isConnected && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowHarnessesDrawer((v) => !v)}
              >
                <Cpu size={13} />
                Harnesses ({connState.harnesses.filter((h) => h.available).length}/
                {connState.harnesses.length})
              </button>

              <button
                type="button"
                className={`btn btn-sm ${terminalOpen ? 'btn-primary' : ''}`}
                onClick={() => {
                  const next = !terminalOpen;
                  setTerminalOpen(next);
                  void window.zephyr.updatePreferences({ terminalOpen: next }).catch(() => {});
                }}
              >
                <TerminalIcon size={13} />
                终端 ({terminals.length})
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowConnectionView((v) => !v)}
              >
                <Plug size={13} />
                {showConnectionView ? '返回工作台' : '切换节点'}
              </button>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                title="断开当前 Daemon 连接（若为临时边车则自动优雅回收）"
                onClick={() => void handleDisconnect()}
              >
                <Power size={13} />
                断开
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      {!isConnected || showConnectionView ? (
        <ConnectionPanel connectionState={connState} onConnect={handleConnect} />
      ) : (
        <main className="workbench">
          <Sidebar
            sessions={sessions}
            activeSessionId={activeSessionId}
            harnesses={connState.harnesses}
            defaultWorkspaceRoot={defaultWorkspaceRoot}
            gitStatus={gitStatus}
            worktrees={worktrees}
            onSelectSession={(s) => void openSession(s)}
            onCreateSession={handleCreateSession}
            onDeleteSession={handleDeleteSession}
            onRefreshSessions={refreshSessions}
            onRefreshGit={() => loadGitForWorkspace(activeWorkspaceRoot)}
          />

          <div className="main-column">
            <ChatPanel
              view={sessionView}
              localClientId={connState.clientId}
              onSendCommand={handleSendCommand}
            />

            {terminalOpen && (
              <TerminalPanel
                workspaceRoot={activeWorkspaceRoot}
                localClientId={connState.clientId}
                tasks={terminals}
                activeTaskId={activeTerminalId}
                onSelectTask={setActiveTerminalId}
                onCreateTerminal={handleCreateTerminal}
                onKillTerminal={handleKillTerminal}
                onClosePanel={() => {
                  setTerminalOpen(false);
                  void window.zephyr.updatePreferences({ terminalOpen: false }).catch(() => {});
                }}
              />
            )}
          </div>
        </main>
      )}

      {/* Harnesses Drawer */}
      {isConnected && showHarnessesDrawer && (
        <div className="harnesses-drawer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Cpu size={14} color="#3fb984" />
              节点已探测 Harness 能力矩阵
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={probingHarnesses}
                onClick={() => void handleReprobeHarnesses()}
              >
                <RefreshCw size={11} />
                {probingHarnesses ? '探测中...' : '重新探测'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowHarnessesDrawer(false)}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {connState.harnesses.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>暂无已汇报的 Harness</div>
          ) : (
            connState.harnesses.map((h) => (
              <div key={h.id || h.kind} className="harness-row">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ fontWeight: 600 }}>
                    {h.displayName || h.id}{' '}
                    <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                      ({h.id})
                    </span>
                  </div>
                  <span className={`badge ${h.available ? 'ok' : 'danger'}`}>
                    {h.available ? `就绪 ${h.version || ''}` : '不可用'}
                  </span>
                </div>
                {!h.available && h.unavailableReason && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {h.unavailableReason}
                  </div>
                )}
                {h.capabilities && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {h.protocol && <span className="badge mono">{h.protocol}</span>}
                    {h.capabilities.supportsSteer && <span className="badge ok">Steer</span>}
                    {h.capabilities.supportsFollowUp && <span className="badge ok">FollowUp</span>}
                    {h.capabilities.supportsToolApproval && <span className="badge">Approval</span>}
                    {h.capabilities.supportsCheckpointUndo && <span className="badge">Undo</span>}
                    {h.capabilities.supportsSessionResume && <span className="badge">Resume</span>}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
