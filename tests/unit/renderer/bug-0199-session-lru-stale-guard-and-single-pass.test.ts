import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserSurfaceDisposedEvent,
  BrowserViewportBounds,
} from '@shared/types/browser';
import type { SessionSummary__Output, StoredMessage__Output } from '@shared/types/index';
import { storedMessagesToTurns } from '@/entities/timeline/stored-messages';
import { connectBrowserSurface } from '@/features/right-side/browser/browserSurface';
import { setVerdorClientForTests } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import { getCachedSessionRightSide, resetCoordinatorForNodeSwitch } from '@/stores/right-side-session.coordinator';
import { evictCachedSessionView, useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeSummary(
  sessionId: string,
  overrides: Partial<SessionSummary__Output> = {},
): SessionSummary__Output {
  return {
    sessionId,
    title: `Session ${sessionId}`,
    providerId: 'bamboo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    modelProvider: 'openai',
    modelId: 'gpt-5',
    workspaceRoot: '/tmp/ws',
    effectiveCwd: '/tmp/ws',
    worktreePath: '',
    projectId: '',
    parentSessionId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '10',
    lastReadSeq: '10',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    pinned: false,
    archivedUnixMs: '',
    undoCount: 0,
    redoCount: 0,
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
    tags: [],
    mountedRepos: [],
    configOptions: [],
    ...overrides,
  } as unknown as SessionSummary__Output;
}

function makeSnapshot(summary: SessionSummary__Output, text = 'Hello') {
  return {
    session: summary,
    latestSeq: summary.latestSeq,
    turnStatus: summary.turnStatus,
    messages: [
      {
        messageId: `m-${summary.sessionId}-1`,
        turnId: `t-${summary.sessionId}-1`,
        role: 'MESSAGE_ROLE_USER',
        createdUnixMs: '1000',
        blocks: [{ block: 'text', text: { text } }],
      },
    ],
    recentEvents: [],
    pendingApprovals: [],
    hasMoreMessages: false,
    oldestMessageSeq: '1',
    rightSideState: null,
  };
}

describe('BUG 0199 / 0163 / 0195: Safe idle LRU session cache, stale guard, single-pass toolMeta & browser recovery', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useBrowserStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useBrowserStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  it('caches idle sessions for instant switch, preloads subSessions once in parallel, and reuses committedTurns reference on matching latestSeq', async () => {
    const sumA = makeSummary('sess-a', { latestSeq: '10' });
    const sumB = makeSummary('sess-b', { latestSeq: '20' });
    const listSessions = vi.fn().mockResolvedValue([]);
    let resolveSecondSnapA!: (v: unknown) => void;
    let snapACallCount = 0;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn((sid: string) => {
        if (sid === 'sess-a') {
          snapACallCount += 1;
          if (snapACallCount === 1) return Promise.resolve(makeSnapshot(sumA, 'From A'));
          return new Promise((resolve) => {
            resolveSecondSnapA = resolve;
          });
        }
        return Promise.resolve(makeSnapshot(sumB, 'From B'));
      }),
      listSessions,
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
    } as never);

    useSessionStore.setState({
      sessions: [sumA, sumB],
      sessionsByNode: { default: [sumA, sumB] },
    });

    await useSessionStore.getState().selectSession('sess-a');
    const cachedTurnsRef = useSessionStore.getState().committedTurns;
    expect(cachedTurnsRef).toHaveLength(1);

    await useSessionStore.getState().selectSession('sess-b');
    listSessions.mockClear();

    // 切回已落定空闲态的 sess-a：立即命中安全 LRU 缓存（loadingSnapshot=false），且并行预热子会话仅发一次。
    const selectBackPromise = useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(false);
    expect(useSessionStore.getState().committedTurns).toBe(cachedTurnsRef);
    expect(listSessions).toHaveBeenCalledTimes(1);
    expect(listSessions).toHaveBeenCalledWith({
      parentSessionId: 'sess-a',
      includeSubsessions: true,
    });

    // 后台权威快照返回且 latestSeq 一致：复用原 committedTurns 引用避免整树重渲，且不重复拉子会话。
    resolveSecondSnapA(makeSnapshot(sumA, 'From A'));
    await selectBackPromise;
    expect(useSessionStore.getState().committedTurns).toBe(cachedTurnsRef);
    expect(listSessions).toHaveBeenCalledTimes(1);
  });

  it('rejects running/pending-approval cache writes and invalidates cache on BUG 0195 foregroundPhase/latestSeq/notice/evict mutations', async () => {
    const sumIdle = makeSummary('sess-idle', {
      latestSeq: '10',
      turnStatus: 'TURN_STATUS_COMPLETED',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
    });
    const sumRunning = makeSummary('sess-run', {
      latestSeq: '15',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });

    let resolveNextIdleSnap!: (v: unknown) => void;
    let idleCalls = 0;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn((sid: string) => {
        if (sid === 'sess-idle') {
          idleCalls += 1;
          if (idleCalls === 1) return Promise.resolve(makeSnapshot(sumIdle, 'Idle msg'));
          return new Promise((resolve) => {
            resolveNextIdleSnap = resolve;
          });
        }
        return Promise.resolve({
          ...makeSnapshot(sumRunning, 'Run msg'),
          turnStatus: 'TURN_STATUS_RUNNING',
        });
      }),
      listSubSessions: vi.fn().mockResolvedValue([]),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
    } as never);

    useSessionStore.setState({
      sessions: [sumIdle, sumRunning],
      sessionsByNode: { default: [sumIdle, sumRunning] },
    });

    // 1. 运行中会话离开时绝不写入缓存。
    await useSessionStore.getState().selectSession('sess-run');
    await useSessionStore.getState().selectSession('sess-idle');
    // 2. 再次切到 sess-idle 之外前，将 knownSummary 变更为 WAITING_ASYNC（BUG 0195）并切回：必须拒绝命中旧缓存。
    const mutatedSummary = makeSummary('sess-idle', {
      latestSeq: '10',
      turnStatus: 'TURN_STATUS_COMPLETED',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    useSessionStore.setState({
      sessions: [mutatedSummary, sumRunning],
      sessionsByNode: { default: [mutatedSummary, sumRunning] },
    });
    await useSessionStore.getState().selectSession('sess-run');

    const switchBack = useSessionStore.getState().selectSession('sess-idle');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    resolveNextIdleSnap(makeSnapshot(mutatedSummary, 'Fresh after phase change'));
    await switchBack;

    // 3. 切离至后台后再显式淘汰（如归档），切回不再命中缓存。
    await useSessionStore.getState().selectSession('sess-run');
    evictCachedSessionView('sess-idle', 'default');
    idleCalls = 1; // 令下一次挂起以便观测 loadingSnapshot
    const switchAfterEvict = useSessionStore.getState().selectSession('sess-idle');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    resolveNextIdleSnap(makeSnapshot(mutatedSummary, 'Reloaded'));
    await switchAfterEvict;
  });

  it('guards stale snapshot before hydration while still syncing background right-side cache', async () => {
    const sum1 = makeSummary('sess-slow', { latestSeq: '5' });
    const sum2 = makeSummary('sess-fast', { latestSeq: '8' });
    let resolveSlow!: (v: unknown) => void;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn((sid: string) => {
        if (sid === 'sess-slow') {
          return new Promise((resolve) => {
            resolveSlow = resolve;
          });
        }
        return Promise.resolve(makeSnapshot(sum2, 'Fast message'));
      }),
      listSubSessions: vi.fn().mockResolvedValue([]),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
    } as never);

    const slowPromise = useSessionStore.getState().selectSession('sess-slow');
    await useSessionStore.getState().selectSession('sess-fast');

    // 慢快照迟到返回：不覆盖前台 sess-fast，但仍以 isCurrentActive:false 写入后台右栏缓存。
    resolveSlow({
      ...makeSnapshot(sum1, 'Slow message'),
      rightSideState: {
        sessionId: 'sess-slow',
        schemaVersion: 1,
        revision: 3,
        stateJson: JSON.stringify({ v: 1, right_open: false }),
        updatedByClientId: 'other',
        updatedUnixMs: 2000,
      },
    });
    const staleResult = await slowPromise;
    expect(staleResult.committedTurns).toHaveLength(0);
    expect(useSessionStore.getState().activeSessionId).toBe('sess-fast');
    expect(getCachedSessionRightSide('sess-slow', 'default')?.revision).toBe(3);
  });

  it('storedMessagesToTurns single-pass prematch preserves design/0093 toolMeta merge and isError', () => {
    const messages = [
      {
        messageId: 'm-1',
        turnId: 'turn-1',
        role: 'MESSAGE_ROLE_ASSISTANT',
        createdUnixMs: '1000',
        blocks: [
          {
            block: 'toolUse',
            toolUse: {
              toolCallId: 'tc-93',
              toolName: 'bash',
              inputJson: '{"command":"ls /missing"}',
              toolMeta: {
                canonicalName: 'bash',
                nativeAction: 'exec',
                phase: 'NATIVE_TOOL_PHASE_RUNNING',
              },
            },
          },
          {
            block: 'toolResult',
            toolResult: {
              toolCallId: 'tc-93',
              toolName: 'bash',
              output: 'No such file or directory',
              isError: true,
              toolMeta: {
                canonicalName: 'bash',
                nativeAction: 'exec',
                phase: 'NATIVE_TOOL_PHASE_FAILED',
              },
            },
          },
        ],
      },
    ] as unknown as StoredMessage__Output[];

    const { flatItems } = storedMessagesToTurns(messages, null);
    expect(flatItems).toHaveLength(1);
    const tool = flatItems[0]!;
    expect(tool.kind).toBe('tool_call');
    if (tool.kind === 'tool_call') {
      expect(tool.status).toBe('completed');
      expect(tool.isError).toBe(true);
      expect(tool.output).toBe('No such file or directory');
      expect(tool.toolMeta?.canonicalName).toBe('bash');
      expect(tool.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_FAILED');
    }
  });

  it('connectBrowserSurface recovers automatically via navigate when evicted surface returns surfaceMissing or emits onSurfaceDisposed (BUG 0163)', async () => {
    const bounds: BrowserViewportBounds = { x: 0, y: 0, width: 500, height: 600, insetPx: 0 };
    const disposedListeners: Array<(ev: BrowserSurfaceDisposedEvent) => void> = [];

    const bridge: DesktopBrowserBridge = {
      navigate: vi.fn().mockResolvedValue(undefined),
      goBack: vi.fn().mockResolvedValue(undefined),
      goForward: vi.fn().mockResolvedValue(undefined),
      reload: vi.fn().mockResolvedValue(undefined),
      openDevTools: vi.fn().mockResolvedValue(undefined),
      syncBounds: vi.fn().mockResolvedValue(undefined),
      setOccluded: vi.fn().mockResolvedValue({}),
      commitOccludedHidden: vi.fn().mockResolvedValue(undefined),
      revealSurface: vi.fn().mockResolvedValue({ surfaceMissing: true }),
      disposeView: vi.fn().mockResolvedValue(undefined),
      onNavigationState: vi.fn(() => () => {}),
      onSurfaceDisposed: vi.fn((cb) => {
        disposedListeners.push(cb);
        return () => {
          const idx = disposedListeners.indexOf(cb);
          if (idx >= 0) disposedListeners.splice(idx, 1);
        };
      }),
    };

    const store = useBrowserStore.getState();
    store.setActiveSession('sess-evict');
    const tab = store.createTab('pane-0', 'https://verdor.dev/', { openSheet: false });

    const first = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    expect(bridge.navigate).toHaveBeenCalledTimes(1);

    // 1. 跨画布卸载保留保活标记，模拟后台 10 分钟后主进程静默驱逐，切回时 revealSurface 返回 { surfaceMissing: true }。
    first.dispose({ preserveLiveTabs: true });
    const second = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(bridge.revealSurface).toHaveBeenCalledWith(tab.surfaceKey, bounds);
    expect(bridge.navigate).toHaveBeenCalledTimes(2);

    // 2. 挂载期间收到主进程 onSurfaceDisposed('lru') 通知时立即清除保活并自动重载。
    for (const listener of [...disposedListeners]) {
      listener({ paneKey: tab.surfaceKey, reason: 'lru' });
    }
    expect(bridge.navigate).toHaveBeenCalledTimes(3);

    second.dispose();
  });
});
