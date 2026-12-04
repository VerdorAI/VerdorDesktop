import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  resetSessionBatcherForTests,
  useSessionStore,
} from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  vi.useRealTimers();
  resetSessionBatcherForTests();
  useSessionStore.getState().reset();
  useUiStore.setState({ toasts: [] });
});

describe('entities/timeline snapshot hydration & monotonic seq reducer', () => {
  it('hydrates historical committedTurns separately from a running activeTurn', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      session: makeSessionSummary({
        latestSeq: '5',
        activeTurnId: 'turn-2',
        turnStatus: 'TURN_STATUS_RUNNING',
      }),
      latestSeq: '5',
      pendingApprovals: [],
      recentEvents: [],
      messages: [
        {
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          blocks: [{ block: 'text', text: { text: '检查项目结构' } }],
        },
        {
          messageId: 'm2',
          sessionId: 'sess-1',
          seq: '2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'tc-1',
                toolName: 'read_file',
                inputJson: JSON.stringify({ file_path: 'src/renderer/timeline.ts' }),
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'tc-1',
                toolName: 'read_file',
                output: 'file content',
                isError: false,
              },
            },
            { block: 'text', text: { text: '已经读取完成。' } },
          ],
        },
        {
          messageId: 'm3',
          sessionId: 'sess-1',
          seq: '3',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000003000',
          blocks: [{ block: 'text', text: { text: '继续重构' } }],
        },
      ],
    };

    const view = hydrateSessionSnapshot(snapshot);
    expect(view.committedTurns).toHaveLength(1);
    expect(view.committedTurns[0].turnId).toBe('turn-1');
    expect(view.committedTurns[0].status).toBe('completed');
    expect(view.activeTurn).not.toBeNull();
    expect(view.activeTurn?.turnId).toBe('turn-2');
    expect(view.activeTurn?.status).toBe('running');

    const toolItem = view.committedTurns[0].items.find(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(toolItem?.activity.verb).toBe('read');
    expect(toolItem?.activity.verbLabel).toEqual({ active: '读取中', done: '已读取' });
    expect(toolItem?.activity.target).toBe('src/renderer/timeline.ts');
  });

  it('sorts out-of-order recentEvents by BigInt seq during empty-message hydration and drops stale live seqs', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      session: makeSessionSummary({ latestSeq: '0', turnStatus: 'TURN_STATUS_RUNNING' }),
      latestSeq: '0',
      messages: [],
      pendingApprovals: [],
      recentEvents: [
        makeFrame({
          seq: '10',
          turnId: 'turn-1',
          event: 'textDelta',
          textDelta: { itemId: 'a', delta: 'World' },
        }),
        makeFrame({
          seq: '2',
          turnId: 'turn-1',
          event: 'textDelta',
          textDelta: { itemId: 'a', delta: 'Hello ' },
        }),
      ],
    };

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.latestSeq).toBe('10');
    expect(hydrated.activeTurn?.items[0]).toMatchObject({
      kind: 'assistant',
      text: 'Hello World',
    });

    // 重复或过期序号（seq <= 10）必须被静默丢弃并保持引用不变
    const afterStale = applySessionFrame(
      hydrated,
      makeFrame({
        seq: '9',
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { itemId: 'a', delta: 'STALE' },
      }),
    );
    expect(afterStale).toBe(hydrated);
  });

  it('preserves strict === reference identity for committedTurns while activeTurn streams deltas', () => {
    let state = hydrateSessionSnapshot({
      session: makeSessionSummary({ latestSeq: '5', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latestSeq: '5',
      pendingApprovals: [],
      recentEvents: [],
      messages: [
        {
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          blocks: [{ block: 'text', text: { text: '第一轮问题' } }],
        },
        {
          messageId: 'm2',
          sessionId: 'sess-1',
          seq: '2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          blocks: [{ block: 'text', text: { text: '第一轮回答' } }],
        },
      ],
    });

    const frozenTurnsRef = state.committedTurns;
    const frozenTurn0Ref = state.committedTurns[0];

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '6',
        turnId: 'turn-2',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'u2',
          prompt: '开始第二轮',
          clientId: 'c1',
          clientCmdId: 'cmd-1',
          mentions: [],
        },
      }),
    );
    expect(state.committedTurns).toBe(frozenTurnsRef);
    expect(state.committedTurns[0]).toBe(frozenTurn0Ref);

    for (let i = 0; i < 20; i++) {
      state = applySessionFrame(
        state,
        makeFrame({
          seq: String(7 + i),
          turnId: 'turn-2',
          event: 'textDelta',
          textDelta: { itemId: 'stream-1', delta: `chunk-${i} ` },
        }),
      );
      expect(state.committedTurns).toBe(frozenTurnsRef);
      expect(state.committedTurns[0]).toBe(frozenTurn0Ref);
    }

    // 结算 turn-2 仅追加新提交轮次，不得克隆或改写既有 turn-1 引用
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '30',
        turnId: 'turn-2',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          undoCount: 2,
          turnUsage: null,
        },
      }),
    );
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(2);
    expect(state.committedTurns[0]).toBe(frozenTurn0Ref);
  });

  it('converges ApprovalRequested -> ApprovalResolved with cross-device First-Decision-Wins idempotency', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
    };

    const approval: PendingApproval__Output = {
      approvalId: 'apr-100',
      sessionId: 'sess-1',
      turnId: 'turn-2',
      toolCallId: 'tc-exec',
      toolName: 'bash',
      inputJson: JSON.stringify({ command: 'rm -rf dist' }),
      reason: '执行删除命令需审批',
      supportsRewrite: true,
      createdUnixMs: '1700000020000',
      originSessionId: '',
      syncProjectIds: [],
      expandsParentScope: false,
    };

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'approvalRequested',
        approvalRequested: { approval },
      }),
    );
    expect(state.pendingApprovals).toHaveLength(1);
    expect(state.pendingApprovals[0].approvalId).toBe('apr-100');

    // 模拟远端 VerdorCLI 客户端率先完成审批裁决
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-100',
          toolCallId: 'tc-exec',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'VerdorCLI-01',
          updatedInputJson: '',
          reason: 'CLI 率先允许',
        },
      }),
    );

    expect(state.pendingApprovals).toHaveLength(0);
    const banners = state.items.filter((i) => i.kind === 'approval_resolved');
    expect(banners).toHaveLength(1);
    expect(banners[0]).toMatchObject({
      approvalId: 'apr-100',
      resolvedByClientId: 'VerdorCLI-01',
    });

    // 迟到的重复决议帧或重放请求帧必须严格幂等，遵循 First-Decision-Wins
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '4',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-100',
          toolCallId: 'tc-exec',
          decision: 'APPROVAL_DECISION_KIND_DENY',
          resolvedByClientId: 'VerdorDesktop-02',
          updatedInputJson: '',
          reason: 'late duplicate',
        },
      }),
    );
    expect(state.items.filter((i) => i.kind === 'approval_resolved')).toHaveLength(1);

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '5',
        event: 'approvalRequested',
        approvalRequested: { approval },
      }),
    );
    expect(state.pendingApprovals).toHaveLength(0);
  });

  it('hydrates and updates ACP configOptions and usage thoughtTokens across WatchAttached, ConfigOptionsUpdated, and UsageUpdated', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({
        harnessKind: 'HARNESS_KIND_ACP',
        modelProvider: '',
        modelId: 'gemini-2.5-pro',
        latestSeq: '1',
      }),
      latestSeq: '1',
    };

    const initialConfig = [
      {
        id: 'model',
        name: '模型',
        description: '',
        category: 'model',
        kind: 'select',
        currentValue: 'gemini-2.5-pro',
        currentBool: false,
        choices: [
          { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: '', group: '' },
          { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: '', group: '' },
        ],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        description: '',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'high',
        currentBool: false,
        choices: [
          { value: 'low', label: '低', description: '', group: '' },
          { value: 'high', label: '高', description: '', group: '' },
        ],
      },
    ];

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'watchAttached',
        watchAttached: {
          daemonEpoch: 'epoch-acp',
          latestSeq: '2',
          replayFromSeq: '2',
          harnessKind: 'HARNESS_KIND_ACP',
          harnessCapabilities: null,
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          pendingApprovals: [],
          configOptions: initialConfig,
        },
      }),
    );
    expect(state.configOptions).toHaveLength(2);
    expect(state.configOptions[1]?.currentValue).toBe('high');

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'configOptionsUpdated',
        configOptionsUpdated: {
          configOptions: [
            { ...initialConfig[0]!, currentValue: 'gemini-2.5-flash' },
            { ...initialConfig[1]!, currentValue: 'low' },
          ],
        },
      }),
    );
    expect(state.configOptions[0]?.currentValue).toBe('gemini-2.5-flash');
    expect(state.configOptions[1]?.currentValue).toBe('low');
    expect(state.session?.modelId).toBe('gemini-2.5-flash');
    expect(state.session?.configOptions[1]?.currentValue).toBe('low');

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '4',
        turnId: 'turn-acp-1',
        event: 'usageUpdated',
        usageUpdated: {
          sessionTotal: null,
          turnUsage: {
            inputTokens: '1200',
            outputTokens: '350',
            cacheReadTokens: '400',
            cacheWriteTokens: '0',
            thoughtTokens: '820',
            costUsd: 0.012,
          },
        },
      }),
    );
    expect(state.sessionUsage).toEqual({
      inputTokens: 1200,
      outputTokens: 350,
      cacheReadTokens: 400,
      cacheWriteTokens: 0,
      thoughtTokens: 820,
      costUsd: 0.012,
    });
  });

  it('never fabricates a running activeTurn or pollutes timeline on idle mode/permission systemNotice frames', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({
        latestSeq: '144',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
      }),
      latestSeq: '144',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
    };

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '145',
        turnId: '',
        event: 'systemNotice',
        systemNotice: {
          level: 'info',
          code: 'mode_changed',
          message: 'mode switched to accept-edits',
        },
      }),
    );
    expect(state.latestSeq).toBe('145');
    expect(state.activeTurn).toBeNull();
    expect(state.activeTurnId).toBe('');
    expect(state.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(state.items).toHaveLength(0);

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '146',
        turnId: '',
        event: 'systemNotice',
        systemNotice: {
          level: 'info',
          code: 'permission_mode_switched',
          message: '已切换为全自动模式，后续常规工具调用将自动放行',
        },
      }),
    );
    expect(state.latestSeq).toBe('146');
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(0);
    expect(state.items).toHaveLength(0);

    // 其他非配置类空闲 systemNotice 必须直接落为已结算条目，绝不能构造 status: 'running' 幽灵轮次
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '147',
        turnId: '',
        event: 'systemNotice',
        systemNotice: {
          level: 'info',
          code: 'subsession_completed',
          message: '派生任务已完成',
        },
      }),
    );
    expect(state.latestSeq).toBe('147');
    expect(state.activeTurn).toBeNull();
    expect(state.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(state.committedTurns).toHaveLength(1);
    expect(state.committedTurns[0]?.status).toBe('completed');
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      kind: 'system',
      text: '[info] 派生任务已完成',
    });
  });

  it('routes permission mode notices to lightweight Toast via session store without polluting timeline', () => {
    const baseState: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({
        sessionId: 'sess-1',
        latestSeq: '10',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
      }),
      latestSeq: '10',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurn: {
        turnId: 'turn-1',
        status: 'running',
        items: [],
        startedUnixMs: 1700000000000,
      },
    };
    useSessionStore.setState({
      activeSessionId: 'sess-1',
      view: baseState,
      committedTurns: baseState.committedTurns,
      activeTurn: baseState.activeTurn,
    });

    useSessionStore.getState().applyBatchedFrames([
      makeFrame({
        sessionId: 'sess-1',
        seq: '11',
        turnId: 'turn-1',
        event: 'systemNotice',
        systemNotice: {
          level: 'info',
          code: 'permission_mode_pending',
          message: '已预约切换为全自动模式，将在当前工具执行完成后重启会话并自动继续',
        },
      }),
    ]);

    const nextView = useSessionStore.getState().view;
    expect(nextView.latestSeq).toBe('11');
    expect(nextView.items).toHaveLength(0);
    const toasts = useUiStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.message).toContain('已预约切换为全自动模式');
    expect(toasts[0]?.level).toBe('info');
  });
});
