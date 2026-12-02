import { create } from 'zustand';
import type {
  ApprovalDecisionKind,
  CreateSessionInput,
  NoticeFrame__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  applySessionFrames,
  createEmptySessionViewState,
  createRendererStreamBatcher,
  hydrateSessionSnapshot,
  type RendererStreamBatcher,
  type SessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { extractProjectName } from '@/lib/format';
import { getZephyrClient } from '@/platform/runtime';

export interface ProjectSessionGroup {
  readonly workspaceRoot: string;
  readonly projectName: string;
  readonly sessions: readonly SessionSummary__Output[];
  readonly sessionCount: number;
  readonly pendingApprovalCount: number;
  readonly latestUpdatedUnixMs: number;
}

export interface StreamGapNotice {
  readonly sessionId: string;
  readonly reason: 'stream_gap' | 'reconnect';
  readonly message: string;
  readonly timestampUnixMs: number;
}

/**
 * Pure selector grouping sessions by `workspaceRoot` for the left Sidebar
 * 「项目 → 项目内对话计数与对话列表」 collapsible tree (design/0006 §3.1).
 */
export function groupSessionsByProject(
  sessions: readonly SessionSummary__Output[],
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
): ProjectSessionGroup[] {
  const byRoot = new Map<string, SessionSummary__Output[]>();

  for (const session of sessions) {
    const key = (session.workspaceRoot || '').trim() || '__unassigned__';
    let list = byRoot.get(key);
    if (!list) {
      list = [];
      byRoot.set(key, list);
    }
    list.push(session);
  }

  const groups: ProjectSessionGroup[] = [];
  for (const [workspaceRoot, groupSessions] of byRoot.entries()) {
    const sorted = [...groupSessions].sort((a, b) => {
      const ta = Number.parseInt(a.updatedUnixMs || a.createdUnixMs || '0', 10) || 0;
      const tb = Number.parseInt(b.updatedUnixMs || b.createdUnixMs || '0', 10) || 0;
      return tb - ta;
    });

    let pendingApprovalCount = 0;
    let latestUpdatedUnixMs = 0;
    for (const s of sorted) {
      pendingApprovalCount += pendingApprovalBySession[s.sessionId] ?? 0;
      const ts = Number.parseInt(s.updatedUnixMs || s.createdUnixMs || '0', 10) || 0;
      if (ts > latestUpdatedUnixMs) latestUpdatedUnixMs = ts;
    }

    groups.push({
      workspaceRoot: workspaceRoot === '__unassigned__' ? '' : workspaceRoot,
      projectName:
        workspaceRoot === '__unassigned__'
          ? '未绑定工作区'
          : extractProjectName(workspaceRoot),
      sessions: sorted,
      sessionCount: sorted.length,
      pendingApprovalCount,
      latestUpdatedUnixMs,
    });
  }

  return groups.sort((a, b) => b.latestUpdatedUnixMs - a.latestUpdatedUnixMs);
}

export interface SessionStoreState {
  sessions: SessionSummary__Output[];
  activeSessionId: string | null;
  draftWorkspaceRoot: string;
  view: SessionViewState;
  /** Frozen history turns mirrored for granular React.memo subscriptions. */
  committedTurns: readonly TimelineTurn[];
  /** Live streaming turn tail isolated from committedTurns. */
  activeTurn: TimelineTurn | null;
  loadingSessions: boolean;
  loadingSnapshot: boolean;
  sendingCommand: boolean;
  streamGapNotice: StreamGapNotice | null;
  pendingApprovalBySession: Record<string, number>;

  refreshSessions: (workspaceRoot?: string) => Promise<SessionSummary__Output[]>;
  selectSession: (sessionId: string) => Promise<SessionViewState>;
  openNewSessionDraft: (workspaceRoot?: string) => void;
  createSession: (input: CreateSessionInput) => Promise<SessionSummary__Output>;
  deleteSession: (req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }) => Promise<void>;
  sendCommand: (req: SendSessionCommandInput) => Promise<SendSessionCommandResponse__Output>;
  resolveApproval: (
    approvalId: string,
    decision: ApprovalDecisionKind,
    options?: { updatedInputJson?: string; reason?: string },
  ) => Promise<SendSessionCommandResponse__Output | null>;
  enqueueSessionFrame: (frame: SessionServerFrame__Output) => void;
  applyBatchedFrames: (frames: readonly SessionServerFrame__Output[]) => void;
  flushPendingFrames: () => void;
  applySnapshotRefresh: (payload: SessionSnapshotRefreshEvent) => void;
  dismissStreamGapNotice: () => void;
  handleNotice: (frame: NoticeFrame__Output) => void;
  reset: () => void;
}

let sessionFrameBatcher: RendererStreamBatcher | null = null;

function getOrCreateSessionBatcher(
  applyFn: (frames: readonly SessionServerFrame__Output[]) => void,
): RendererStreamBatcher {
  if (!sessionFrameBatcher) {
    sessionFrameBatcher = createRendererStreamBatcher({
      windowMs: 20,
      onFlush: (frames) => {
        applyFn(frames);
      },
    });
  }
  return sessionFrameBatcher;
}

export function resetSessionBatcherForTests(): void {
  if (sessionFrameBatcher) {
    sessionFrameBatcher.dispose();
    sessionFrameBatcher = null;
  }
}

export const useSessionStore = create<SessionStoreState>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  draftWorkspaceRoot: '',
  view: createEmptySessionViewState(),
  committedTurns: [],
  activeTurn: null,
  loadingSessions: false,
  loadingSnapshot: false,
  sendingCommand: false,
  streamGapNotice: null,
  pendingApprovalBySession: {},

  refreshSessions: async (workspaceRoot = '') => {
    set({ loadingSessions: true });
    try {
      const list = await getZephyrClient().listSessions(workspaceRoot);
      set({ sessions: list, loadingSessions: false });
      return list;
    } catch {
      set({ loadingSessions: false });
      return get().sessions;
    }
  },

  selectSession: async (sessionId) => {
    const client = getZephyrClient();
    const prevId = get().activeSessionId;

    // Flush any queued frames for the previous session before switching.
    get().flushPendingFrames();

    if (prevId && prevId !== sessionId) {
      void client.unwatchSession(prevId).catch(() => {});
    }

    set({
      activeSessionId: sessionId,
      loadingSnapshot: true,
      streamGapNotice: null,
    });

    try {
      const snapshot = await client.getSessionSnapshot(sessionId, 200);
      const hydrated = hydrateSessionSnapshot(snapshot);
      set((prev) => ({
        view: hydrated,
        committedTurns: hydrated.committedTurns,
        activeTurn: hydrated.activeTurn,
        loadingSnapshot: false,
        pendingApprovalBySession: {
          ...prev.pendingApprovalBySession,
          [sessionId]: hydrated.pendingApprovals.length,
        },
      }));
      await client.watchSession(sessionId, hydrated.latestSeq || '0');
      return hydrated;
    } catch (err) {
      const existingSummary = get().sessions.find((s) => s.sessionId === sessionId) ?? null;
      const fallbackView: SessionViewState = {
        ...createEmptySessionViewState(),
        session: existingSummary,
        lastError: err instanceof Error ? err.message : String(err),
      };
      set({
        view: fallbackView,
        committedTurns: fallbackView.committedTurns,
        activeTurn: fallbackView.activeTurn,
        loadingSnapshot: false,
      });
      return fallbackView;
    }
  },

  openNewSessionDraft: (workspaceRoot) => {
    const prevId = get().activeSessionId;
    get().flushPendingFrames();
    if (prevId) {
      void getZephyrClient().unwatchSession(prevId).catch(() => {});
    }
    const empty = createEmptySessionViewState();
    set((prev) => ({
      activeSessionId: null,
      draftWorkspaceRoot: workspaceRoot ?? prev.draftWorkspaceRoot,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
      streamGapNotice: null,
    }));
  },

  createSession: async (input) => {
    const client = getZephyrClient();
    const created = await client.createSession(input);
    void client.updatePreferences({ lastWorkspaceRoot: input.workspaceRoot }).catch(() => {});
    set({ draftWorkspaceRoot: input.workspaceRoot });
    await get().refreshSessions();
    await get().selectSession(created.sessionId);
    return created;
  },

  deleteSession: async (req) => {
    const client = getZephyrClient();
    await client.deleteSession(req);
    const remaining = await get().refreshSessions();
    set((prev) => {
      const nextPending = { ...prev.pendingApprovalBySession };
      delete nextPending[req.sessionId];
      return { pendingApprovalBySession: nextPending };
    });

    if (get().activeSessionId === req.sessionId) {
      if (remaining.length > 0) {
        await get().selectSession(remaining[0].sessionId);
      } else {
        const empty = createEmptySessionViewState();
        set({
          activeSessionId: null,
          view: empty,
          committedTurns: empty.committedTurns,
          activeTurn: empty.activeTurn,
        });
      }
    }
  },

  sendCommand: async (req) => {
    set({ sendingCommand: true });
    try {
      const response = await getZephyrClient().sendSessionCommand(req);
      set({ sendingCommand: false });
      return response;
    } catch (err) {
      set({ sendingCommand: false });
      throw err;
    }
  },

  resolveApproval: async (approvalId, decision, options) => {
    const sessionId = get().activeSessionId;
    if (!sessionId) return null;
    return get().sendCommand({
      sessionId,
      resolveApproval: {
        approvalId,
        decision,
        ...(options?.updatedInputJson ? { updatedInputJson: options.updatedInputJson } : {}),
        ...(options?.reason ? { reason: options.reason } : {}),
      },
    });
  },

  enqueueSessionFrame: (frame) => {
    const activeId = get().activeSessionId;
    if (!activeId || (frame.sessionId && frame.sessionId !== activeId)) {
      return;
    }
    const batcher = getOrCreateSessionBatcher((frames) => {
      get().applyBatchedFrames(frames);
    });
    batcher.push(frame);
  },

  applyBatchedFrames: (frames) => {
    if (frames.length === 0) return;
    set((prev) => {
      const activeId = prev.activeSessionId;
      if (!activeId) return prev;
      const relevant = frames.filter(
        (frame) => !frame.sessionId || frame.sessionId === activeId,
      );
      if (relevant.length === 0) return prev;

      const nextView = applySessionFrames(prev.view, relevant);
      if (nextView === prev.view) return prev;

      const prevPendingCount = prev.pendingApprovalBySession[activeId] ?? 0;
      const nextPendingCount = nextView.pendingApprovals.length;
      const nextPendingMap =
        prevPendingCount === nextPendingCount
          ? prev.pendingApprovalBySession
          : {
              ...prev.pendingApprovalBySession,
              [activeId]: nextPendingCount,
            };

      return {
        view: nextView,
        committedTurns: nextView.committedTurns,
        activeTurn: nextView.activeTurn,
        pendingApprovalBySession: nextPendingMap,
      };
    });
  },

  flushPendingFrames: () => {
    sessionFrameBatcher?.flush();
  },

  applySnapshotRefresh: (payload) => {
    if (payload.sessionId !== get().activeSessionId) return;
    get().flushPendingFrames();
    const hydrated = hydrateSessionSnapshot(payload.snapshot);
    const message =
      payload.reason === 'stream_gap'
        ? '连接曾发生丢帧，已从快照同步最新状态'
        : '连接已恢复，已从快照同步最新状态';
    set((prev) => ({
      view: hydrated,
      committedTurns: hydrated.committedTurns,
      activeTurn: hydrated.activeTurn,
      streamGapNotice: {
        sessionId: payload.sessionId,
        reason: payload.reason,
        message,
        timestampUnixMs: Date.now(),
      },
      pendingApprovalBySession: {
        ...prev.pendingApprovalBySession,
        [payload.sessionId]: hydrated.pendingApprovals.length,
      },
    }));
  },

  dismissStreamGapNotice: () => {
    set({ streamGapNotice: null });
  },

  handleNotice: (frame) => {
    if (frame.payload === 'sessionChanged') {
      void get().refreshSessions();
    } else if (frame.payload === 'approvalPending' && frame.approvalPending) {
      const sid = frame.approvalPending.sessionId;
      if (sid) {
        set((prev) => ({
          pendingApprovalBySession: {
            ...prev.pendingApprovalBySession,
            [sid]: (prev.pendingApprovalBySession[sid] ?? 0) + 1,
          },
        }));
      }
    } else if (frame.payload === 'approvalResolved' && frame.approvalResolved) {
      const sid = frame.approvalResolved.sessionId;
      if (sid) {
        set((prev) => ({
          pendingApprovalBySession: {
            ...prev.pendingApprovalBySession,
            [sid]: Math.max(0, (prev.pendingApprovalBySession[sid] ?? 1) - 1),
          },
        }));
      }
    }
  },

  reset: () => {
    resetSessionBatcherForTests();
    const empty = createEmptySessionViewState();
    set({
      sessions: [],
      activeSessionId: null,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
      loadingSessions: false,
      loadingSnapshot: false,
      sendingCommand: false,
      streamGapNotice: null,
      pendingApprovalBySession: {},
    });
  },
}));
