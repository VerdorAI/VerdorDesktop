import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  isOptimisticTurnId,
  makeOptimisticTurnId,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { turnStartsWithAskQuestionReply } from '@/features/approval/index';
import {
  flattenTurnToBlocks,
  resolveTurnTrailingRailTone,
} from '@/features/chat-timeline/timelineBlocks';
import { SemanticRailItem } from '@/components/ui/semantic-timeline-rail';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = { ...actual };
  for (const key of ['useState', 'useMemo', 'useCallback', 'useRef', 'useEffect', 'useContext'] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        const dispatcher = (hookBridge.current ?? actual) as unknown as Record<string, (...a: unknown[]) => unknown>;
        return Reflect.apply(dispatcher[key]!, dispatcher, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

function mockZustandHook<T extends { getState: () => unknown }>(store: T) {
  return Object.assign(
    (selector?: (s: ReturnType<T['getState']>) => unknown) =>
      selector ? selector(store.getState() as ReturnType<T['getState']>) : store.getState(),
    store,
  );
}

vi.mock('@/stores/ui.store', async (original) => {
  const actual = await original<typeof import('@/stores/ui.store')>();
  return { ...actual, useUiStore: mockZustandHook(actual.useUiStore) };
});

vi.mock('@/stores/session.store', async (original) => {
  const actual = await original<typeof import('@/stores/session.store')>();
  return { ...actual, useSessionStore: mockZustandHook(actual.useSessionStore) };
});

vi.mock('@/stores/terminal.store', async (original) => {
  const actual = await original<typeof import('@/stores/terminal.store')>();
  return { ...actual, useTerminalStore: mockZustandHook(actual.useTerminalStore) };
});

vi.mock('@/stores/connection.store', async (original) => {
  const actual = await original<typeof import('@/stores/connection.store')>();
  return { ...actual, useConnectionStore: mockZustandHook(actual.useConnectionStore) };
});

function makeSummary(): SessionSummary__Output {
  return {
    sessionId: 'sess-ask-handoff', title: 'Ask Rim 乐观交接测试',
    workspaceRoot: '/work/VerdorDesktop', effectiveCwd: '/work/VerdorDesktop',
    worktreePath: '', worktreeBranch: '', harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null, externalSessionId: '', instructionMeta: null,
    latestSeq: '10', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1765000000000', updatedUnixMs: '1765000000000',
    modelProvider: 'google', modelId: 'gemini-3-pro', undoCount: 0, redoCount: 0,
    projectId: '', projectHash: '', mountedRepos: [], parentSessionId: '',
    subsessionDepth: 0, subsessionState: '', spawnPurpose: '', configOptions: [],
    tags: [], lastReadSeq: '10', pendingContextDeltaCount: 0, pinned: false,
    archivedUnixMs: '0', hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED', forkedFromSessionId: '',
    providerId: 'antigravity', controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '', controlUpdatedUnixMs: '0', activeSegmentId: '0',
    segmentCount: 0, pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED', accountId: 'default',
    accountLabel: '', workspaceId: '', waitingForDecision: true,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function makePreviousAskTurn(): TimelineTurn {
  return {
    turnId: 'turn-prev-1', status: 'completed', startedUnixMs: 1_000, settledUnixMs: 1_500,
    items: [
      { id: 'u-prev-1', kind: 'user', turnId: 'turn-prev-1', text: '请先调研 PR 评论', timestampUnixMs: 1_000 },
      { id: 'think-prev-1', kind: 'thinking', turnId: 'turn-prev-1', text: 'Initial interpretation', timestampUnixMs: 1_100 },
      {
        id: 'tc-ask-1', kind: 'tool_call', turnId: 'turn-prev-1', toolCallId: 'tc-ask-1',
        toolName: 'ask_question',
        inputJson: JSON.stringify({ questions: [{ id: 'q1', question: '展示形式？', options: [{ label: 'Markdown' }] }] }),
        output: '', status: 'completed', isError: false, timestampUnixMs: 1_200,
        activity: { verb: 'question', verbLabel: { active: '等待回答', done: '已提问' }, target: '展示形式？' },
      },
    ],
  };
}

const ASK_REPLY_PROMPT = [
  '以下是我的选择：',
  '1. 请选择本次评审结论同步消息的展示形式：Markdown 富文本',
  '2. 请选择卡片顶栏的主题色：蓝色 blue',
].join('\n');

describe('Ask Rim 乐观提交原位交接：零卸载重挂载与零动画双闪', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.useRealTimers();
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
  });

  it('ask_reply 从乐观占位 → ACK 绑定真实 turnId → userTurnCommitted 落盘 → 流式 thinking 追加全程保持同一 block.key 与语义轨态', () => {
    const summary = makeSummary();
    const prevTurn = makePreviousAskTurn();
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: {
        ...createEmptySessionViewState(),
        session: summary,
        committedTurns: [prevTurn],
        activeTurn: null,
        items: prevTurn.items,
        latestSeq: '10',
        turnStatus: 'TURN_STATUS_COMPLETED',
      },
      committedTurns: [prevTurn],
      activeTurn: null,
    });

    const cmdId = 'cmd-ask-rim-001';
    const prevBlocks = flattenTurnToBlocks(prevTurn, {
      mode: 'all', recentCount: 5, hasSubsequentAskReply: true, trailingChainTone: 'lapis',
    });
    const leadingTone = resolveTurnTrailingRailTone(prevBlocks);
    expect(leadingTone).toBe('bamboo');

    // T0：前端 0ms 乐观提交
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: summary.sessionId, clientCmdId: cmdId, prompt: ASK_REPLY_PROMPT, mentions: [],
    });
    const optTurn = useSessionStore.getState().activeTurn!;
    expect(isOptimisticTurnId(optTurn.turnId)).toBe(true);
    const blocksOpt = flattenTurnToBlocks(optTurn, {
      mode: 'all', recentCount: 5, isActiveTurn: true, leadingChainTone: leadingTone,
    });
    expect(blocksOpt).toHaveLength(1);
    expect(blocksOpt[0]?.kind).toBe('ask_reply');
    expect(blocksOpt[0]?.key).toBe(`ask-reply:cmd:${cmdId}`);

    // T1：Command ACK 返回权威 turnId（原位升级，item.id 仍为 optimistic-*）
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: summary.sessionId, turnId: 'turn-real-2', clientCmdId: cmdId, prompt: ASK_REPLY_PROMPT, mentions: [],
    });
    const blocksAck = flattenTurnToBlocks(useSessionStore.getState().activeTurn!, {
      mode: 'all', recentCount: 5, isActiveTurn: true, leadingChainTone: leadingTone,
    });
    expect(blocksAck[0]?.key).toBe(blocksOpt[0]?.key);

    // T2：Daemon 下发 userTurnCommitted（携带权威 messageId 与上下文变更前缀）
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: summary.sessionId, seq: '11', turnId: 'turn-real-2', timestampUnixMs: '2000',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-real-2', clientCmdId: cmdId, clientId: 'desktop',
          prompt: `【本轮上下文变更：新增 1 处挂载】\n\n${ASK_REPLY_PROMPT}`,
          mentions: [], sourceDeliveryIds: [], attachments: [], requestedModel: null,
        },
      },
    ]);
    const committedTurn = useSessionStore.getState().activeTurn!;
    expect(committedTurn.items).toHaveLength(1);
    expect(committedTurn.items[0]?.id).toBe('msg-real-2');
    expect(turnStartsWithAskQuestionReply(committedTurn)).toBe(true);
    const blocksCommitted = flattenTurnToBlocks(committedTurn, {
      mode: 'all', recentCount: 5, isActiveTurn: true, leadingChainTone: leadingTone,
    });
    expect(blocksCommitted[0]?.key).toBe(blocksOpt[0]?.key);

    // T3：流式 thinkingDelta 到达，ask_reply 仍维持同一 key 并平滑向下接通 bamboo 轨线
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: summary.sessionId, seq: '12', turnId: 'turn-real-2', timestampUnixMs: '2100',
        event: 'thinkingDelta',
        thinkingDelta: { itemId: 'think-2', delta: '正在整理评审同步内容', subagentId: '' },
      },
    ]);
    const blocksLive = flattenTurnToBlocks(useSessionStore.getState().activeTurn!, {
      mode: 'all', recentCount: 5, isActiveTurn: true, leadingChainTone: leadingTone,
    });
    expect(blocksLive[0]?.kind).toBe('ask_reply');
    expect(blocksLive[0]?.key).toBe(blocksOpt[0]?.key);
    if (blocksLive[0]?.kind === 'ask_reply') {
      expect(blocksLive[0].rail.chained).toBe(true);
      expect(blocksLive[0].rail.toTone).toBe('bamboo');
    }
  });

  it('旧版引擎 userTurnCommitted 未回传 clientCmdId 时，原位替换仍继承原 clientCmdId 保持渲染键恒定', () => {
    const cmdId = 'cmd-legacy-ask-9';
    const optTurnId = makeOptimisticTurnId(cmdId);
    const optTurn: TimelineTurn = {
      turnId: optTurnId, status: 'running', startedUnixMs: 1_000,
      items: [
        {
          id: `optimistic-${cmdId}`, kind: 'user', turnId: optTurnId,
          text: ASK_REPLY_PROMPT, clientCmdId: cmdId, optimistic: true, timestampUnixMs: 1_000,
        },
      ],
    };
    const nextView = applySessionFrame(
      {
        ...createEmptySessionViewState(),
        activeTurn: optTurn, activeTurnId: optTurnId,
        turnStatus: 'TURN_STATUS_RUNNING', items: optTurn.items, latestSeq: '5',
      },
      {
        sessionId: 'sess-legacy', seq: '6', turnId: 'turn-legacy-2', timestampUnixMs: '1500',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-legacy-2', clientCmdId: '', clientId: 'desktop',
          prompt: ASK_REPLY_PROMPT, mentions: [], sourceDeliveryIds: [], attachments: [], requestedModel: null,
        },
      },
    );

    const replaced = nextView.activeTurn?.items[0];
    expect(replaced?.kind === 'user' && replaced.clientCmdId).toBe(cmdId);
    const beforeKey = flattenTurnToBlocks(optTurn, { mode: 'all', recentCount: 5 })[0]?.key;
    const afterKey = flattenTurnToBlocks(nextView.activeTurn!, { mode: 'all', recentCount: 5 })[0]?.key;
    expect(beforeKey).toBe(`ask-reply:cmd:${cmdId}`);
    expect(afterKey).toBe(beforeKey);
  });

  it('无 clientCmdId 历史条目回退 turnId:itemId，同轮重复 clientCmdId 不产生冲突键', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-hist-1', status: 'completed', startedUnixMs: 1_000,
      items: [
        { id: 'msg-hist-1', kind: 'user', turnId: 'turn-hist-1', text: '历史普通消息', timestampUnixMs: 1_000 },
        { id: 'msg-dup-1', kind: 'user', turnId: 'turn-hist-1', text: '首条', clientCmdId: 'dup-cmd', timestampUnixMs: 1_100 },
        { id: 'msg-dup-2', kind: 'user', turnId: 'turn-hist-1', text: '次条', clientCmdId: 'dup-cmd', timestampUnixMs: 1_200 },
      ],
    };
    const blocks = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 5 });
    expect(blocks.map((b) => b.key)).toEqual([
      'user:turn-hist-1:msg-hist-1',
      'user:cmd:dup-cmd',
      'user:turn-hist-1:msg-dup-2',
    ]);
  });

  it('SemanticRailItem 同实例落位后不因窗口可见性或动效档位波动重播初次入链光束与隐身动画', () => {
    vi.useFakeTimers();
    const origWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    try {
      const baseProps: React.ComponentProps<typeof SemanticRailItem> = {
        rail: {
          chained: true, indentKind: 'text', dotTopPx: 11, dotKind: 'lapis-solid',
          prevTone: 'bamboo', fromTone: 'lapis', toTone: 'bamboo',
        },
        animateCausal: true, motionMode: 'full', dataSlot: 'ask-reply-rail',
        children: React.createElement('span', null, '已确认问答'),
      };
      const harness = mountHookHarness(hookBridge, SemanticRailItem, baseProps);

      let tree = harness.getTree() as React.ReactElement<Record<string, unknown>>;
      expect(tree.props['data-reveal']).toBe('hidden');
      vi.advanceTimersByTime(30);
      tree = harness.rerender(baseProps) as React.ReactElement<Record<string, unknown>>;
      expect(tree.props['data-reveal']).toBe('visible');
      expect(tree.props['data-beam']).toBe('true');
      vi.advanceTimersByTime(450);
      tree = harness.rerender(baseProps) as React.ReactElement<Record<string, unknown>>;
      expect(tree.props['data-beam']).toBe('false');

      // 窗口离屏再切回（full -> off -> full）：已落位节点保持 visible 且绝不再闪 beam
      tree = harness.rerender({ ...baseProps, motionMode: 'off' }) as React.ReactElement<Record<string, unknown>>;
      expect(tree.props['data-reveal']).toBe('visible');
      harness.rerender(baseProps);
      vi.advanceTimersByTime(30);
      tree = harness.rerender(baseProps) as React.ReactElement<Record<string, unknown>>;
      expect(tree.props['data-reveal']).toBe('visible');
      expect(tree.props['data-beam']).toBe('false');
      harness.unmount();
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }
  });

  it('ActiveTurnTail 在乐观轮次原位升级为权威 turnId 与 userTurnCommitted 时不重复触发 force 置底', () => {
    vi.useFakeTimers();
    const origWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
    try {
      const summary = makeSummary();
      useSessionStore.setState({
        sessions: [summary], activeSessionId: summary.sessionId,
        view: { ...createEmptySessionViewState(), session: summary, latestSeq: '10' },
        committedTurns: [], activeTurn: null, loadingSnapshot: false,
      });
      const onTailUpdate = vi.fn();
      const tailProps = {
        animatedStepIds: new Set<string>(),
        onTailUpdate,
        leadingChainTone: 'bamboo' as const,
      };
      const harness = mountHookHarness(hookBridge, ActiveTurnTail, tailProps);

      const cmdId = 'cmd-tail-stable-1';
      useSessionStore.getState().recordOptimisticUserTurn({
        sessionId: summary.sessionId, clientCmdId: cmdId, prompt: ASK_REPLY_PROMPT, mentions: [],
      });
      harness.rerender(tailProps);
      expect(onTailUpdate).toHaveBeenLastCalledWith({ force: true });
      onTailUpdate.mockClear();

      useSessionStore.getState().recordOptimisticUserTurn({
        sessionId: summary.sessionId, turnId: 'turn-real-9', clientCmdId: cmdId, prompt: ASK_REPLY_PROMPT, mentions: [],
      });
      harness.rerender(tailProps);
      expect(onTailUpdate).toHaveBeenLastCalledWith(undefined);
      onTailUpdate.mockClear();

      useSessionStore.getState().applyBatchedFrames([
        {
          sessionId: summary.sessionId, seq: '11', turnId: 'turn-real-9', timestampUnixMs: '2200',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            messageId: 'msg-real-9', clientCmdId: cmdId, clientId: 'desktop',
            prompt: ASK_REPLY_PROMPT, mentions: [], sourceDeliveryIds: [], attachments: [], requestedModel: null,
          },
        },
      ]);
      harness.rerender(tailProps);
      expect(onTailUpdate).toHaveBeenLastCalledWith(undefined);
      harness.unmount();
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }
  });
});
