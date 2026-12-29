import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { applySessionFrame, hydrateSessionSnapshot } from '@/entities/timeline';
import { ProjectTree } from '@/features/sidebar/ProjectTree';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

const initialSessionState = useSessionStore.getState();

function makeIdleSnapshot(
  sessionId: string,
  recentEvents: GetSessionSnapshotResponse__Output['recentEvents'],
): GetSessionSnapshotResponse__Output {
  const summary = makeSessionSummary({
    sessionId,
    title: '已完成的对话',
    turnStatus: 'TURN_STATUS_COMPLETED',
    activeTurnId: '',
    latestSeq: '40',
    lastReadSeq: '40',
    updatedUnixMs: String(Date.now()),
  });
  return {
    deliveryQueue: null,
    session: summary,
    latestSeq: '40',
    hasMoreMessages: true,
    oldestMessageSeq: '30',
    pendingApprovals: [],
    recap: null,
    recapStatus: null,
    externalSubagents: [],
    availableCommands: [],
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
    messages: [
      {
        messageId: 'm-user-30',
        sessionId,
        seq: '30',
        turnId: 'turn-recent',
        role: 'MESSAGE_ROLE_USER',
        requestedModel: null,
        createdUnixMs: '1700000030000',
        segmentId: '0',
        segmentProviderId: '',
        segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        segmentAccountId: '',
        blocks: [{ block: 'text', text: { text: '检查一下日志' } }],
      },
      {
        messageId: 'm-asst-35',
        sessionId,
        seq: '35',
        turnId: 'turn-recent',
        role: 'MESSAGE_ROLE_ASSISTANT',
        requestedModel: null,
        createdUnixMs: '1700000035000',
        segmentId: '0',
        segmentProviderId: '',
        segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        segmentAccountId: '',
        blocks: [{ block: 'text', text: { text: '已经全部修好。' } }],
      },
    ],
    recentEvents,
  };
}

describe('Sidebar 空闲会话点击激活绝不闪现「进行中 / 正在工作」', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useSessionStore.setState(initialSessionState);
    useConnectionStore.getState().reset();
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('空闲快照包含窗口外 context_compacted / approvalResolved / 无 turnId 迟到帧时，水合与点击激活全程保持 idle', async () => {
    const sid = 'sess-idle-compacted';
    const snapshot = makeIdleSnapshot(sid, [
      // 早于 oldestMessageSeq(30) 的历史压缩通知与审批裁决（此前均会误触发 ensureActiveTurn 造出 running activeTurn）
      makeFrame({
        sessionId: sid,
        seq: '12',
        turnId: 'turn-old-1',
        event: 'systemNotice',
        systemNotice: { level: 'info', code: 'context_compacted', message: '上下文已压缩', params: {} },
      }),
      makeFrame({
        sessionId: sid,
        seq: '18',
        turnId: 'turn-old-2',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-old-1',
          toolCallId: 'tc-old-1',
          toolName: 'run_command',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'cli-1',
          reason: '',
          updatedInputJson: '',
        },
      }),
      // 无 turnId 的迟到工具输出帧
      makeFrame({
        sessionId: sid,
        seq: '38',
        turnId: '',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-late-orphan',
          toolName: 'run_command',
          output: 'late exit',
          isError: false,
          durationMs: '10',
          subagentId: '',
          linkedSubagentId: '',
          toolMeta: null,
        },
      }),
    ]);

    // 1. 纯水合断言：绝不产出 running activeTurn，且保留 contextWindow.compacted 语义
    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.activeTurn).toBeNull();
    expect(hydrated.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(hydrated.contextWindow?.compacted).toBe(true);
    expect(hydrated.committedTurns).toHaveLength(1);

    // 2. 端到端 selectSession + ProjectTree 渲染断言：在 watchSession 返回之前也不得出现任何 running 闪现
    let resolveWatch!: () => void;
    const watchSession = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveWatch = resolve;
        }),
    );
    const getSessionSnapshot = vi.fn(async () => snapshot);
    const unwatchSession = vi.fn(async () => {});
    const markSessionRead = vi.fn(async () => ({}));
    setVerdorClientForTests({
      getSessionSnapshot,
      watchSession,
      unwatchSession,
      markSessionRead,
      forNode: () => ({
        getSessionSnapshot,
        watchSession,
        unwatchSession,
        markSessionRead,
      }),
    } as never);

    useConnectionStore.setState({ focusedNodeId: 'local', activeNodeId: 'local', viewScope: 'all' });
    useSessionStore.setState({
      sessions: [snapshot.session!],
      sessionsByNode: { local: [snapshot.session!] },
      nodeIdBySessionId: { [sid]: 'local' },
      activeSessionId: null,
      activeSessionKey: null,
    });

    const selectPromise = useSessionStore.getState().selectSession(sid, 'local');
    await Promise.resolve();
    await Promise.resolve();

    // 此时 getSessionSnapshot 已提交但 watchSession 尚未附着：Sidebar 绝不能闪现「进行中」
    const htmlBeforeWatch = renderToStaticMarkup(<ProjectTree />);
    expect(htmlBeforeWatch).not.toContain('data-status-group="running"');
    expect(htmlBeforeWatch).not.toMatch(/data-sid="sess-idle-compacted"[^>]*data-indicator="running"/);
    expect(useSessionStore.getState().activeTurn).toBeNull();

    resolveWatch();
    await selectPromise;
  });

  it('空闲态实时帧收到窗口外历史 turnId 的 systemNotice / approvalResolved 时直接入已终结回合，不构造 running activeTurn', () => {
    const base = hydrateSessionSnapshot(makeIdleSnapshot('sess-idle-live', []));
    expect(base.activeTurn).toBeNull();

    const afterNotice = applySessionFrame(
      base,
      makeFrame({
        sessionId: 'sess-idle-live',
        seq: '41',
        turnId: 'turn-out-of-window',
        event: 'systemNotice',
        systemNotice: { level: 'info', code: 'notice_hist', message: '历史提示', params: {} },
      }),
    );
    expect(afterNotice.activeTurn).toBeNull();

    const afterApproval = applySessionFrame(
      afterNotice,
      makeFrame({
        sessionId: 'sess-idle-live',
        seq: '42',
        turnId: 'turn-out-of-window-2',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-hist-2',
          toolCallId: 'tc-hist-2',
          toolName: 'edit_file',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'cli-1',
          reason: '',
          updatedInputJson: '',
        },
      }),
    );
    expect(afterApproval.activeTurn).toBeNull();
  });

  it('applyBatchedFrames 与 sessionsByNode 同帧同步 turnStatus，避免侧栏读到陈旧节点分桶状态', () => {
    const sid = 'sess-bucket-sync';
    const runningSummary = makeSessionSummary({
      sessionId: sid,
      title: '测试同步',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-live-1',
      latestSeq: '10',
      lastReadSeq: '10',
    });
    const hydrated = hydrateSessionSnapshot({
      ...makeIdleSnapshot(sid, []),
      session: runningSummary,
      latestSeq: '10',
      messages: [],
    });

    useSessionStore.setState({
      sessions: [runningSummary],
      sessionsByNode: { local: [runningSummary] },
      nodeIdBySessionId: { [sid]: 'local' },
      activeSessionId: sid,
      activeSessionKey: { nodeId: 'local', sessionId: sid },
      view: hydrated,
      committedTurns: hydrated.committedTurns,
      activeTurn: hydrated.activeTurn,
      loadingSnapshot: false,
    });

    useSessionStore.getState().applyBatchedFrames([
      makeFrame({
        sessionId: sid,
        seq: '11',
        turnId: 'turn-live-1',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          undoCount: 1,
          turnUsage: null,
          contextWindow: null,
          errorReason: '',
          errorMetadata: {},
        },
      }),
    ]);

    const state = useSessionStore.getState();
    expect(state.sessions[0]?.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(state.sessionsByNode.local?.[0]?.turnStatus).toBe('TURN_STATUS_COMPLETED');
  });
});
