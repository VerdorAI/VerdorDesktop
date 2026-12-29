import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessCapabilities,
  normalizeSessionSummary,
  type GetSessionSnapshotResponse__Output,
  type SessionServerFrame__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { applySessionFrame, applySessionFrames, hydrateSessionSnapshot } from '@/entities/timeline/index';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState());
  return { ...actual, useSessionStore: Object.assign(selectState, store) };
});
vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState());
  return { ...actual, useSessionStore: undefined, useUiStore: Object.assign(selectState, store) };
});

const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  vi.restoreAllMocks();
});

function makeRunningSnapshot(latestSeq = '10', turnId = 'turn_stale_1'): GetSessionSnapshotResponse__Output {
  const session: SessionSummary__Output = normalizeSessionSummary({
    sessionId: 'sess-restart',
    title: '重启恢复测试',
    workspaceRoot: '/repo',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    providerId: 'antigravity',
    modelId: 'gemini-2.5-pro',
    latestSeq,
    lastReadSeq: latestSeq,
    activeTurnId: turnId,
    turnStatus: 'TURN_STATUS_RUNNING',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000001000',
    externalSessionId: 'ext-1',
    effectiveCwd: '/repo',
  });

  return {
    session,
    latestSeq,
    messages: [
      {
        messageId: 'm-user-1',
        sessionId: 'sess-restart',
        seq: latestSeq,
        turnId,
        role: 'MESSAGE_ROLE_USER',
        requestedModel: null,
        createdUnixMs: '1700000001000',
        segmentId: '0',
        segmentProviderId: '',
        segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        segmentAccountId: '',
        blocks: [{ block: 'text', text: { text: '帮我查一下' } }],
      },
    ],
    pendingApprovals: [],
    recentEvents: [],
    hasMoreMessages: false,
    oldestMessageSeq: latestSeq,
    deliveryQueue: null,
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
  };
}

function makeWatchAttachedFrame(overrides: {
  latestSeq: string;
  replayFromSeq: string;
  activeTurnId: string;
  turnStatus: SessionSummary__Output['turnStatus'];
}): SessionServerFrame__Output {
  return {
    sessionId: 'sess-restart',
    seq: '0',
    timestampUnixMs: '1700000002000',
    turnId: '',
    event: 'watchAttached',
    watchAttached: {
      deliveryQueue: null,
      daemonEpoch: 'epoch-2',
      latestSeq: overrides.latestSeq,
      replayFromSeq: overrides.replayFromSeq,
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      harnessCapabilities: null,
      activeTurnId: overrides.activeTurnId,
      turnStatus: overrides.turnStatus,
      pendingApprovals: [],
      configOptions: [],
      externalSubagents: [],
      availableCommands: [],
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
      providerId: 'antigravity',
      recovery: null,
      runtimeState: {
        revision: '1',
        activeTurnId: overrides.activeTurnId,
        turnStatus: overrides.turnStatus,
        waitingForDecision: false,
        waitingDecisionTurnId: '',
        harnessState: 'HARNESS_RUNTIME_STATE_DORMANT',
        modeSwitchPending: false,
        workspaceSyncPending: false,
        interruptPending: false,
        queue: null,
        approvalExecutions: [],
        turnEndArchivePending: false,
        turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
        promptSuggestion: '',
        promptSuggestionTurnId: '',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        asyncWait: null,
        lastMainActivityUnixMs: '0',
      },
      accountId: 'default',
      accountLabel: '',
      plans: [],
      sessionTasks: [], latestContextWindow: null,
    },
  } as SessionServerFrame__Output;
}

describe('WatchSession 重放防吞与重启残留运行态收敛回归', () => {
  it('watchAttached 携带 replayFromSeq=11/latestSeq=11 时绝不提前拉高 latestSeq，后续补发 turnSettled(seq=11) 正常收敛 activeTurn', () => {
    const initial = hydrateSessionSnapshot(makeRunningSnapshot('10', 'turn_stale_1'));
    expect(initial.activeTurn?.status).toBe('running');
    expect(initial.activeTurnId).toBe('turn_stale_1');

    const watchAttached = makeWatchAttachedFrame({
      latestSeq: '11',
      replayFromSeq: '11',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_FAILED',
    });
    const replayedSettled = {
      sessionId: 'sess-restart',
      seq: '11',
      timestampUnixMs: '1700000002001',
      turnId: 'turn_stale_1',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_FAILED',
        errorMessage: 'daemon_restarted_interrupted',
        errorReason: 'CANCELED',
        errorMetadata: {},
        turnUsage: null,
        undoCount: 0,
        contextWindow: null,
      },
    } as SessionServerFrame__Output;

    const afterWatch = applySessionFrame(initial, watchAttached);
    expect(afterWatch.latestSeq).toBe('10');

    const finalState = applySessionFrames(initial, [watchAttached, replayedSettled]);
    expect(finalState.latestSeq).toBe('11');
    expect(finalState.activeTurn).toBeNull();
    expect(finalState.activeTurnId).toBe('');
    expect(finalState.turnStatus).toBe('TURN_STATUS_FAILED');
    expect(finalState.committedTurns).toHaveLength(1);
    expect(finalState.committedTurns[0]?.turnId).toBe('turn_stale_1');
    expect(finalState.committedTurns[0]?.status).toBe('failed');
    expect(finalState.committedTurns[0]?.errorMessage).toBe('daemon_restarted_interrupted');
  });

  it('watchAttached 携带多帧重放（textDelta + turnSettled）时不提前拆轮且无重复轮次', () => {
    const initial = hydrateSessionSnapshot(makeRunningSnapshot('10', 'turn_live_2'));
    const frames: SessionServerFrame__Output[] = [
      makeWatchAttachedFrame({
        latestSeq: '12',
        replayFromSeq: '11',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
      }),
      {
        sessionId: 'sess-restart',
        seq: '11',
        timestampUnixMs: '1700000002001',
        turnId: 'turn_live_2',
        event: 'textDelta',
        textDelta: { itemId: 'msg-1', delta: '已完成修复', subagentId: '' },
      } as SessionServerFrame__Output,
      {
        sessionId: 'sess-restart',
        seq: '12',
        timestampUnixMs: '1700000002002',
        turnId: 'turn_live_2',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          errorReason: '',
          errorMetadata: {},
          turnUsage: null,
          undoCount: 0,
          contextWindow: null,
        },
      } as SessionServerFrame__Output,
    ];

    const finalState = applySessionFrames(initial, frames);
    expect(finalState.latestSeq).toBe('12');
    expect(finalState.activeTurn).toBeNull();
    expect(finalState.activeTurnId).toBe('');
    expect(finalState.committedTurns).toHaveLength(1);
    expect(finalState.committedTurns[0]?.items.some((i) => i.kind === 'assistant' && i.text === '已完成修复')).toBe(
      true,
    );
  });

  it('无重放帧且 watchAttached 宣告无活跃轮时立即清空脏 activeTurnId 并收敛残留 activeTurn', () => {
    const initial = hydrateSessionSnapshot(makeRunningSnapshot('10', 'turn_stale_3'));
    const watchAttached = makeWatchAttachedFrame({
      latestSeq: '10',
      replayFromSeq: '10',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_FAILED',
    });

    const next = applySessionFrame(initial, watchAttached);
    expect(next.activeTurn).toBeNull();
    expect(next.activeTurnId).toBe('');
    expect(next.turnStatus).toBe('TURN_STATUS_FAILED');
    expect(next.session?.activeTurnId).toBe('');
    expect(next.committedTurns).toHaveLength(1);
    expect(next.committedTurns[0]?.status).toBe('failed');
  });

  it('handleInterrupt 命中 interrupt target changed 时自动触发 selectSession 刷新权威快照自愈', async () => {
    const sendCommand = vi
      .fn()
      .mockRejectedValueOnce(new Error('9 FAILED_PRECONDITION: interrupt target changed'));
    const selectSession = vi.fn().mockResolvedValue(createEmptySessionViewState());
    const pushToast = vi.fn();
    useUiStore.setState({ pushToast });
    useSessionStore.setState({
      activeSessionId: 'sess-restart',
      sendCommand: sendCommand as never,
      selectSession: selectSession as never,
      view: {
        ...createEmptySessionViewState(),
        activeTurnId: 'turn_stale_1',
      },
    });

    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '',
        setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-restart',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        isTurnRunning: true,
        closePopovers: vi.fn(),
        capabilitySummary: evaluateHarnessCapabilities(null, null),
      });
      return null;
    }
    renderToStaticMarkup(createElement(Harness));

    await hook.handleInterrupt();
    expect(selectSession).toHaveBeenCalledWith('sess-restart');
    expect(pushToast).not.toHaveBeenCalled();
  });

  it('deliverTurn 因带附件/换模型限制返回 Unimplemented 时绝不误回退重复发送旧 steer RPC', async () => {
    const capabilities = normalizeHarnessCapabilities({
      daemonFollowUp: true,
      supportsSteer: true,
      supportsFollowUp: true,
    });
    const sendCommand = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('12 UNIMPLEMENTED: 带附件或切换模型的消息暂不支持原生插入当前轮，草稿已保留，可改选排队发送'),
      );
    const getCommandResult = vi.fn().mockResolvedValue({ found: false });
    const pushToast = vi.fn();
    useUiStore.setState({ runningSendMode: 'steer', pushToast });
    useSessionStore.setState({
      activeSessionId: 'sess-restart',
      sendCommand: sendCommand as never,
      getCommandResult: getCommandResult as never,
      view: {
        ...createEmptySessionViewState(),
        capabilities,
        activeTurnId: 'turn_running_1',
      },
    });

    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '附带切换模型插队',
        setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-restart',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        isTurnRunning: true,
        includeModelOverrideInTurn: true,
        selectedModelProvider: 'antigravity',
        selectedModelId: 'gemini-2.5-pro',
        closePopovers: vi.fn(),
        capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
      });
      return null;
    }
    renderToStaticMarkup(createElement(Harness));

    expect(await hook.handleSubmit()).toBe('failed');
    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(sendCommand.mock.calls[0]?.[0]?.deliverTurn?.intent).toBe('DELIVERY_INTENT_INSERT');
  });
});
