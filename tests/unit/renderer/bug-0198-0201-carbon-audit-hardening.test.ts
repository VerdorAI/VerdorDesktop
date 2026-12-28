import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { BrowserViewportBounds } from '@shared/types/browser';
import type {
  NoticeFrame__Output,
  SessionSummary__Output,
  StoredMessage__Output,
} from '@shared/types/index';
import {
  appendBoundedToolOutput,
  MAX_STREAMING_TOOL_OUTPUT_CHARS,
  STREAMING_TOOL_OUTPUT_HEAD_CHARS,
} from '@/entities/timeline/reducer-helpers';
import { storedMessagesToTurns } from '@/entities/timeline/stored-messages';
import { connectBrowserSurface } from '@/features/right-side/browser/browserSurface';
import { changeRendererLanguage } from '@/i18n';
import { setVerdorClientForTests } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  enterSessionOptimistic,
  resetCoordinatorForNodeSwitch,
} from '@/stores/right-side-session.coordinator';
import { evictCachedSessionView, useSessionStore } from '@/stores/session.store';
import { clearPendingSessionReadForNode, useUiStore } from '@/stores/ui.store';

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

describe('Carbon audit hardening: P0/P1/P2 adversarial regressions', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useBrowserStore.getState().reset();
    useConnectionStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await changeRendererLanguage('zh-CN');
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useBrowserStore.getState().reset();
    useConnectionStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  it('[P0-1] enterSessionOptimistic calls main browser.setActiveSession before browserStore and rejectedInactiveSession rolls back without clearing snapshot', async () => {
    const callOrder: string[] = [];
    const bounds: BrowserViewportBounds = { x: 0, y: 0, width: 520, height: 640, insetPx: 0 };

    const origSetActive = useBrowserStore.getState().setActiveSession;
    const setActiveSpy = vi.spyOn(useBrowserStore.getState(), 'setActiveSession').mockImplementation((sid) => {
      callOrder.push(`store:${sid}`);
      origSetActive(sid);
    });
    setVerdorClientForTests({
      browser: {
        setActiveSession: vi.fn((sid: string | null) => {
          callOrder.push(`main:${sid}`);
          return Promise.resolve();
        }),
      },
    } as never);

    enterSessionOptimistic('sess-race', undefined, 'default');
    expect(callOrder).toEqual(['main:sess-race', 'store:sess-race']);
    setActiveSpy.mockRestore();

    let rejectNextReveal = false;
    const bridge: DesktopBrowserBridge = {
      navigate: vi.fn().mockResolvedValue(undefined),
      goBack: vi.fn().mockResolvedValue(undefined),
      goForward: vi.fn().mockResolvedValue(undefined),
      reload: vi.fn().mockResolvedValue(undefined),
      openDevTools: vi.fn().mockResolvedValue(undefined),
      syncBounds: vi.fn().mockResolvedValue(undefined),
      setOccluded: vi.fn().mockResolvedValue({ snapshotDataUrl: 'data:image/png;base64,SNAP' }),
      revealSurface: vi.fn().mockImplementation(async () => {
        if (rejectNextReveal) {
          rejectNextReveal = false;
          return { rejectedInactiveSession: true };
        }
        return {};
      }),
      disposeView: vi.fn().mockResolvedValue(undefined),
      onNavigationState: vi.fn(() => () => {}),
    };

    useBrowserStore.getState().createTab('pane-0', 'https://verdor.dev/', { openSheet: false });
    const controller = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    try {
      await Promise.resolve();
      (bridge.revealSurface as ReturnType<typeof vi.fn>).mockClear();
      controller.setOccluded(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe('data:image/png;base64,SNAP');

      // 首次恢复被主进程因非活跃会话拒绝：不得清空快照，且回滚 hidden=true 允许后续 refresh 重显。
      rejectNextReveal = true;
      controller.setOccluded(false);
      await Promise.resolve();
      await Promise.resolve();
      expect(bridge.revealSurface).toHaveBeenCalledTimes(1);
      expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe('data:image/png;base64,SNAP');

      controller.refresh();
      await Promise.resolve();
      await Promise.resolve();
      expect(bridge.revealSurface).toHaveBeenCalledTimes(2);
    } finally {
      controller.dispose();
    }
  });

  it('[P1-1 / P1-6] refreshSessions preserves archived & 201+ readSeq, delete removes exact key, mergeRemoteReadSeqs drops stale pending & clearPending prevents cross-server leak', async () => {
    vi.useFakeTimers();
    const updatePreferences = vi.fn().mockResolvedValue(undefined);
    const updateSessionMetadata = vi.fn().mockResolvedValue(undefined);
    const listSessions = vi.fn().mockResolvedValue([makeSummary('sess-1', { latestSeq: '5' })]);
    const deleteSession = vi.fn().mockResolvedValue(undefined);

    setVerdorClientForTests({
      updatePreferences,
      updateSessionMetadata,
      listSessions,
      deleteSession,
    } as never);

    useUiStore.setState({
      sessionReadSeq: {
        'sess-1': 5,
        'sess-archived': 42,
        'sess-page2-201': 99,
      },
    });

    await useSessionStore.getState().refreshSessions();
    expect(useUiStore.getState().sessionReadSeq['sess-archived']).toBe(42);
    expect(useUiStore.getState().sessionReadSeq['sess-page2-201']).toBe(99);

    await useSessionStore.getState().deleteSession({ sessionId: 'sess-1' });
    expect(useUiStore.getState().sessionReadSeq['sess-1']).toBeUndefined();
    expect(useUiStore.getState().sessionReadSeq['sess-archived']).toBe(42);

    // mergeRemoteReadSeqs 合并更高远端序号时清除陈旧待发项并触发本地偏好落盘；不会倒灌旧值。
    updatePreferences.mockClear();
    updateSessionMetadata.mockClear();
    useUiStore.getState().markSessionRead('sess-sync', 10);
    useUiStore.getState().mergeRemoteReadSeqs([{ sessionId: 'sess-sync', seq: 25 }]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(updateSessionMetadata).not.toHaveBeenCalled();
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().sessionReadSeq['sess-sync']).toBe(25);

    // 单节点切服调用 clearPendingSessionReadForNode(null) 清理待发队列，不向新服串写。
    updateSessionMetadata.mockClear();
    useUiStore.getState().markSessionRead('sess-old-server', 88);
    clearPendingSessionReadForNode(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(updateSessionMetadata).not.toHaveBeenCalled();
  });

  it('[P1-3] session LRU excludes running BUG 0195 subagents, invalidates on locale switch, merges latest title & evicts default/real node prefix mismatch', async () => {
    const sumA = makeSummary('sess-a', { title: 'Old Title', latestSeq: '10' });
    const sumB = makeSummary('sess-b', { title: 'B', latestSeq: '20' });
    let resolvePending!: (v: unknown) => void;
    let holdNextA = false;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn((sid: string) => {
        if (sid === 'sess-a' && holdNextA) {
          return new Promise((resolve) => {
            resolvePending = resolve;
          });
        }
        return Promise.resolve(makeSnapshot(sid === 'sess-a' ? sumA : sumB, `Msg ${sid}`));
      }),
      listSessions: vi.fn().mockResolvedValue([]),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
    } as never);

    useSessionStore.setState({ sessions: [sumA, sumB], sessionsByNode: { default: [sumA, sumB] } });

    // 1. 缓存 sess-a 后重命名 knownSummary，切回命中缓存立即呈现新标题而非旧标题。
    await useSessionStore.getState().selectSession('sess-a');
    await useSessionStore.getState().selectSession('sess-b');
    const renamedA = makeSummary('sess-a', { title: 'Renamed Title', latestSeq: '10', updatedUnixMs: '3000' });
    useSessionStore.setState({ sessions: [renamedA, sumB], sessionsByNode: { default: [renamedA, sumB] } });
    holdNextA = true;
    const backP = useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(false);
    expect(useSessionStore.getState().view.session?.title).toBe('Renamed Title');
    resolvePending(makeSnapshot(renamedA, 'Msg sess-a'));
    await backP;

    // 2. 切换界面语言：旧语种缓存立即失效，重切必须重新水合（loadingSnapshot=true）。
    await useSessionStore.getState().selectSession('sess-b');
    await changeRendererLanguage('en-US');
    const backEn = useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    resolvePending(makeSnapshot(renamedA, 'Msg sess-a'));
    await backEn;

    // 3. 跨回合存在 running 外部子代理（BUG 0195）：离开绝不写入 LRU 缓存。
    useSessionStore.setState((prev) => ({
      view: {
        ...prev.view,
        externalSubagents: [{ subagentId: 'sub-1', title: 'bg', state: 'running', items: [] } as never],
      },
    }));
    await useSessionStore.getState().selectSession('sess-b');
    const backSub = useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    resolvePending(makeSnapshot(renamedA, 'Msg sess-a'));
    await backSub;

    // 4. 冷启动 default::sess-a 缓存可被真实 daemonId 驱逐（反之亦然）。
    await useSessionStore.getState().selectSession('sess-b');
    evictCachedSessionView('sess-a', 'daemon-real-1');
    const backEvicted = useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    resolvePending(makeSnapshot(renamedA, 'Msg sess-a'));
    await backEvicted;
  });

  it('[P1-4 / P2-3.5] appendBoundedToolOutput skips empty delta, preserves UTF-16 surrogate pairs and never duplicates truncation notice', () => {
    const base = 'abc';
    expect(appendBoundedToolOutput(base, '')).toBe(base);

    // 构造正好让高代理落在 STREAMING_TOOL_OUTPUT_HEAD_CHARS - 1 处的 Emoji 串。
    const emojiHead = 'X' + '😀'.repeat(STREAMING_TOOL_OUTPUT_HEAD_CHARS / 2 + 10);
    const emojiTail = '🚀'.repeat(260 * 1024);
    let out = appendBoundedToolOutput(emojiHead, emojiTail);
    out = appendBoundedToolOutput(out, '🔥'.repeat(120 * 1024));
    out = appendBoundedToolOutput(out, '🎉'.repeat(120 * 1024));

    const loneSurrogateRe = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    expect(loneSurrogateRe.test(out)).toBe(false);
    expect(out.length).toBeLessThanOrEqual(MAX_STREAMING_TOOL_OUTPUT_CHARS);
    const noticeMatches = out.match(/输出较长，已省略中间部分内容/g) ?? [];
    expect(noticeMatches).toHaveLength(1);
    expect(out).not.toContain('控制内存占用');
  });

  it('[P2-2 / P2-3.1..4] resets initialNavHandledByMain on LRU eviction, guards out-of-order toolResult, and zeroes stuck fallback approval count', () => {
    // 1. browser.store: surfaceDestroyed 复位 initialNavHandledByMain 且 setActiveSession 保持真 LRU 键序。
    const browser = useBrowserStore.getState();
    browser.setActiveSession('sess-hot');
    browser.materializeControlledTab({
      requestId: 'req-1',
      sessionId: 'sess-hot',
      tabId: 'tab-preview',
      surfaceKey: 's:sess-hot::pane-0::tab-preview',
      url: 'https://verdor.dev/',
      controlled: false,
    });
    const tabBefore = useBrowserStore.getState().bySession['sess-hot']?.byPane['pane-0'].tabs[0];
    expect(tabBefore?.initialNavHandledByMain).toBe(true);
    browser.applyControlStateEvent({
      surfaceKey: tabBefore!.surfaceKey,
      tabId: tabBefore!.id,
      ownerSessionId: 'sess-hot',
      handedOffFromUser: false,
      controlState: 'idle',
      controlEpoch: 1,
      stateRevision: 2,
      displayHost: 'verdor.dev',
      surfaceDestroyed: true,
    });
    const tabAfter = useBrowserStore.getState().bySession['sess-hot']?.byPane['pane-0'].tabs[0];
    expect(tabAfter?.hydratedLazy).toBe(true);
    expect(tabAfter?.initialNavHandledByMain).toBe(false);

    // 真 LRU 键序验证：高频回访的 sess-lru-0 不因 FIFO 退化被 16 槽驱逐，反而最久未访的 sess-lru-1 被淘汰。
    for (let i = 0; i < 15; i += 1) {
      browser.setActiveSession(`sess-lru-${i}`);
    }
    browser.setActiveSession('sess-lru-0');
    browser.setActiveSession('sess-lru-15');
    browser.setActiveSession('sess-lru-16');
    expect(useBrowserStore.getState().bySession['sess-lru-0']).toBeDefined();
    expect(useBrowserStore.getState().bySession['sess-lru-1']).toBeUndefined();

    // 2. storedMessagesToTurns: 乱序 toolResult 在 toolUse 前不重复消费，且跳过 MESSAGE_ROLE_USER。
    const outOfOrderMessages = [
      {
        messageId: 'm-user',
        turnId: 't-1',
        role: 'MESSAGE_ROLE_USER',
        createdUnixMs: '900',
        blocks: [{ block: 'toolResult', toolResult: { toolCallId: 'tc-u', toolName: 'bash', output: 'leak', isError: false } }],
      },
      {
        messageId: 'm-1',
        turnId: 't-1',
        role: 'MESSAGE_ROLE_ASSISTANT',
        createdUnixMs: '1000',
        blocks: [
          { block: 'toolResult', toolResult: { toolCallId: 'tc-ooo', toolName: 'bash', output: 'early', isError: false } },
          { block: 'toolUse', toolUse: { toolCallId: 'tc-ooo', toolName: 'bash', inputJson: '{}' } },
          { block: 'toolUse', toolUse: { toolCallId: 'tc-u', toolName: 'bash', inputJson: '{}' } },
        ],
      },
    ] as unknown as StoredMessage__Output[];
    const { flatItems } = storedMessagesToTurns(outOfOrderMessages, null);
    const oooCards = flatItems.filter((i) => i.kind === 'tool_call' && i.toolCallId === 'tc-ooo');
    expect(oooCards).toHaveLength(2);
    expect(oooCards[0]?.kind === 'tool_call' && oooCards[0].output).toBe('early');
    expect(oooCards[1]?.kind === 'tool_call' && oooCards[1].output).toBe('');
    const userToolCard = flatItems.find((i) => i.kind === 'tool_call' && i.toolCallId === 'tc-u');
    expect(userToolCard?.kind === 'tool_call' && userToolCard.output).toBe('');

    // 3. session.store: 无 approvalId 通知将计数降级为 1 后，权威空审批快照/帧必须将其归零。
    useSessionStore.getState().handleNotice({
      payload: 'approvalPending',
      approvalPending: { sessionId: 'sess-legacy', approvalId: '' },
    } as unknown as NoticeFrame__Output);
    expect(useSessionStore.getState().pendingApprovalBySession['sess-legacy']).toBe(1);

    useSessionStore.setState((prev) => ({
      activeSessionId: 'sess-legacy',
      activeSessionKey: { nodeId: 'default', sessionId: 'sess-legacy' },
      view: { ...prev.view, session: makeSummary('sess-legacy'), pendingApprovals: [] },
    }));
    useSessionStore.getState().applySnapshotRefresh({
      sessionId: 'sess-legacy',
      reason: 'reconnect',
      snapshot: makeSnapshot(makeSummary('sess-legacy'), 'Clean') as never,
    });
    expect(useSessionStore.getState().pendingApprovalBySession['sess-legacy']).toBe(0);
  });
});
