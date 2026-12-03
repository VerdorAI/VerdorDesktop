/**
 * `[Renderer]` 会话列表、流式帧批处理合流、历史快照水合与审批裁决状态库。
 *
 * @remarks
 * 本模块通过 20ms 窗口的 `createRendererStreamBatcher` 合并高频流式事件，
 * 并将 `committedTurns`（已冻结历史回合）与 `activeTurn`（正在流式生成的当前回合）分离暴露，
 * 使上层时间线列表得以借助 `React.memo` 避免在每次增量字符到达时重渲染历史回合。
 */

import { create } from 'zustand';
import {
  applySessionFrames,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
} from '@/entities/timeline/index';
import { getVerdorClient } from '@/platform/runtime';
import {
  flushSessionBatcher,
  getOrCreateSessionBatcher,
  groupSessionsByProject,
  resetSessionBatcherForTests,
} from './session/helpers';
import type {
  ProjectSessionGroup,
  SessionStoreState,
  StreamGapNotice,
} from './session/types';

// ==============================
// 导出类型与纯辅助函数重导出
// ==============================

export type {
  ProjectSessionGroup,
  SessionStoreState,
  StreamGapNotice,
};
export { groupSessionsByProject, resetSessionBatcherForTests };

// ==============================
// 导出 Store 实例
// ==============================

/**
 * 管理会话列表、时间线流式状态与审批队列的 Zustand Store。
 *
 * @remarks
 * 在切换会话、退出到新建草稿或应用服务端快照补偿前，内部都会先行冲刷批处理器中的残余帧并
 * `unwatchSession` 旧会话，防止旧会话异步分片污染新会话时间线。
 */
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

  refreshSessions: async (workspaceRoot = '', projectId = '') => {
    set({ loadingSessions: true });
    try {
      const list = await getVerdorClient().listSessions(workspaceRoot, projectId || undefined);
      set({ sessions: list, loadingSessions: false });
      return list;
    } catch {
      set({ loadingSessions: false });
      return get().sessions;
    }
  },

  selectSession: async (sessionId) => {
    const client = getVerdorClient();
    const prevId = get().activeSessionId;

    // 切换会话前先冲刷上一会话仍在批处理窗口内排队的流式帧。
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
      void getVerdorClient().unwatchSession(prevId).catch(() => {});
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
    const client = getVerdorClient();
    const created = await client.createSession(input);
    const resolvedRoot = (input.workspaceRoot ?? created.workspaceRoot ?? '').trim();
    if (resolvedRoot) {
      void client.updatePreferences({ lastWorkspaceRoot: resolvedRoot }).catch(() => {});
    }
    set({ draftWorkspaceRoot: resolvedRoot });
    await get().refreshSessions();
    await get().selectSession(created.sessionId);
    return created;
  },

  deleteSession: async (req) => {
    const client = getVerdorClient();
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
      const response = await getVerdorClient().sendSessionCommand(req);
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
    flushSessionBatcher();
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
