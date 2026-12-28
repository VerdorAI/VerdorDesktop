import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { ProjectTree } from '@/features/sidebar/ProjectTree';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  mergeSessionSummaryMonotonic,
  useSessionStore,
} from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const initialSessionState = useSessionStore.getState();

describe('BUG 0093 · Sidebar 会话状态切换隔离与单调同步回归', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useSessionStore.setState(initialSessionState);
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('切换会话等待快照返回期间，绝不把旧会话的运行态或子审批错扣在新选中会话头上', () => {
    const runningA = makeSessionSummary({
      sessionId: 'sess-a',
      title: '正在运行的会话 A',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      updatedUnixMs: String(Date.now()),
    });
    const idleB = makeSessionSummary({
      sessionId: 'sess-b',
      title: '已完成空闲会话 B',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '8',
      lastReadSeq: '8',
      updatedUnixMs: String(Date.now() - 60_000),
    });

    // 模拟已点击切换到 sess-b，但快照尚未返回（loadingSnapshot=true，view 仍属于 sess-a）
    useSessionStore.setState({
      sessions: [runningA, idleB],
      activeSessionId: 'sess-b',
      loadingSnapshot: true,
      activeTurn: {
        turnId: 'turn-a-live',
        status: 'running',
        startedUnixMs: Date.now(),
        items: [],
      },
      view: {
        ...initialSessionState.view,
        session: runningA,
        turnStatus: 'TURN_STATUS_RUNNING',
        pendingApprovals: [
          {
            approvalId: 'apr-sub-a',
            sessionId: 'sess-a',
            originSessionId: 'sub-a',
            turnId: 'turn-a-live',
            toolCallId: 'tc-1',
            toolName: 'exec',
            inputJson: '{}',
            reason: '需要确认',
            supportsRewrite: false,
            createdUnixMs: String(Date.now()),
            expandsParentScope: false,
            syncProjectIds: [],
            interactionKind: '',
            options: [],
            placeholder: '',
            prefill: '',
            subagentId: '',
            subagentTitle: '',
            elicitationId: '',
            elicitationUrl: '',
            originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
            originModelId: '',
            originTitle: '',
            decisionContext: '',
            toolMeta: null,
          },
        ],
      },
    });

    const html = renderToStaticMarkup(<ProjectTree />);
    const matchB = html.match(/data-sid="sess-b"[^>]*data-indicator="([^"]+)"/);
    expect(matchB?.[1]).toBe('idle');
    expect(html).not.toMatch(/data-sid="sess-b"[^>]*data-indicator="running"/);
    expect(html).not.toMatch(/data-sid="sess-b"[^>]*data-indicator="approval_needed"/);
  });

  it('selectSession 快照水合同步回写主会话最新 turnStatus 与 latestSeq，且晚到的陈旧 listSessions 不倒退状态', async () => {
    const staleB = makeSessionSummary({
      sessionId: 'sess-b',
      title: '会话 B',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      updatedUnixMs: '1700000010000',
    });
    const freshB = makeSessionSummary({
      sessionId: 'sess-b',
      title: '会话 B（已更新）',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '42',
      lastReadSeq: '42',
      updatedUnixMs: '1700000042000',
    });

    // 1. 纯函数单调守卫验证
    const guarded = mergeSessionSummaryMonotonic(freshB, staleB);
    expect(guarded.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(guarded.latestSeq).toBe('42');
    expect(guarded.lastReadSeq).toBe('42');

    // 2. selectSession 水合回写 sessions + refreshSessions 陈旧回包不覆盖
    const getSessionSnapshot = vi.fn(async () => ({
      session: freshB,
      messages: [],
      pendingApprovals: [],
      latestSeq: '42',
      turnStatus: 'TURN_STATUS_COMPLETED',
      hasMoreHistory: false,
      oldestLoadedSeq: '1',
      activeTurnEvents: [],
      externalSubagents: [],
      continuationMarkers: [],
    }));
    const listSessions = vi.fn(async () => [staleB]);
    const watchSession = vi.fn(async () => {});
    const unwatchSession = vi.fn(async () => {});
    const markSessionRead = vi.fn(async () => ({}));

    setVerdorClientForTests({
      getSessionSnapshot,
      listSessions,
      watchSession,
      unwatchSession,
      markSessionRead,
    } as never);

    useSessionStore.setState({
      sessions: [staleB],
      activeSessionId: null,
    });

    await useSessionStore.getState().selectSession('sess-b');
    const afterSelect = useSessionStore
      .getState()
      .sessions.find((s) => s.sessionId === 'sess-b');
    expect(afterSelect?.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(afterSelect?.latestSeq).toBe('42');

    // 模拟晚到的陈旧 listSessions 刷新回包
    await useSessionStore.getState().refreshSessions();
    const afterStaleRefresh = useSessionStore
      .getState()
      .sessions.find((s) => s.sessionId === 'sess-b');
    expect(afterStaleRefresh?.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(afterStaleRefresh?.latestSeq).toBe('42');
  });
});
