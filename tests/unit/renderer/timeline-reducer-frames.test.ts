import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  prependOlderSessionMessages,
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
  it('#0081 · 按调用 ID 原位补齐编辑目标，切换文件后空更新和完成事件不擦除路径', () => {
    let state = createEmptySessionViewState();
    let seq = 0;
    const update = (toolCallId: string, inputJson: string) => {
      state = applySessionFrame(state, makeFrame({
        seq: String(++seq), turnId: 'turn-edit', event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId, toolName: 'edit', inputJson, subagentId: '',
          parentToolCallId: '', linkedSubagentId: '', recognitionTier: '',
          toolMeta: null,
        },
      }));
    };
    const tools = () => state.activeTurn?.items.filter((i) => i.kind === 'tool_call') ?? [];
    update('edit-1', '{}');
    expect(tools()[0]?.activity.filePath).toBeUndefined();
    update('edit-2', '{"file_path":"other/b.ts"}');
    update('edit-1', '{"path":"repo/a.ts"}');
    expect(tools()[0]?.activity.target).toBe('repo/a.ts');
    update('edit-1', '{"locations":[{"path":"repo/c.ts"}]}');
    update('edit-1', '{"locations":[{"path":"repo/c.ts"}]}');
    update('edit-1', '{"edits":[]}');
    expect(tools().map((tool) => tool.activity.target)).toEqual(['repo/c.ts', 'other/b.ts']);
    state = applySessionFrame(state, makeFrame({
      seq: String(++seq), turnId: 'turn-edit', event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'edit-1', toolName: 'edit', output: 'ok', durationMs: '21',
        isError: false, subagentId: '', linkedSubagentId: '',
        toolMeta: null,
      },
    }));
    update('edit-1', '{}');
    expect(tools()[0]).toMatchObject({ status: 'completed', activity: { filePath: 'repo/c.ts' } });
    expect(tools()[1]?.status).toBe('running');
  });

  it('0063 · 复用空 itemId 的思考段有独立标识，连续增量仍合并', () => {
    let state = createEmptySessionViewState();
    for (const [index, part] of ['第一段', '回复', '第二段', '继续'].entries()) {
      const delta = { itemId: '', delta: part, subagentId: '' };
      const seq = String(index + 1);
      state = applySessionFrame(state, index === 1
        ? makeFrame({ seq, event: 'textDelta', textDelta: delta })
        : makeFrame({ seq, event: 'thinkingDelta', thinkingDelta: delta }));
    }
    const items = state.activeTurn!.items;
    expect(items).toHaveLength(3);
    expect(items[0].id).not.toBe(items[2].id);
    expect(items[2]).toMatchObject({ kind: 'thinking', text: '第二段继续' });
  });

  it('hydrates historical committedTurns separately from a running activeTurn', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
      session: makeSessionSummary({
        latestSeq: '5',
        activeTurnId: 'turn-2',
        turnStatus: 'TURN_STATUS_RUNNING',
      }),
      latestSeq: '5',
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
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
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          requestedModel: { modelProvider: 'foo', modelId: 'foo/bar' },
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '检查项目结构' } }],
        },
        {
          messageId: 'm2',
          sessionId: 'sess-1',
          seq: '2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          requestedModel: null,
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'tc-1',
                toolName: 'read_file',
                inputJson: JSON.stringify({ file_path: 'src/renderer/timeline.ts' }),
                toolMeta: null,
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'tc-1',
                toolName: 'read_file',
                output: 'file content',
                isError: false,
                toolMeta: null,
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
          requestedModel: null,
          createdUnixMs: '1700000003000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '继续重构' } }],
        },
      ],
    };

    const view = hydrateSessionSnapshot(snapshot);
    expect(view.committedTurns).toHaveLength(1);
    expect(view.committedTurns[0].turnId).toBe('turn-1');
    expect(view.committedTurns[0].requestedModel).toEqual({ modelProvider: 'foo', modelId: 'foo/bar' });
    expect(view.activeTurn?.requestedModel).toBeUndefined();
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
      deliveryQueue: null,
      session: makeSessionSummary({ latestSeq: '0', turnStatus: 'TURN_STATUS_RUNNING' }),
      latestSeq: '0',
      messages: [],
      pendingApprovals: [],
      hasMoreMessages: false,
      recap: null,
      recapStatus: null,
      oldestMessageSeq: '0',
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
      recentEvents: [
        makeFrame({
          seq: '10',
          turnId: 'turn-1',
          event: 'textDelta',
          textDelta: { itemId: 'a', delta: 'World', subagentId: '' },
        }),
        makeFrame({
          seq: '2',
          turnId: 'turn-1',
          event: 'textDelta',
          textDelta: { itemId: 'a', delta: 'Hello ', subagentId: '' },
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
        textDelta: { itemId: 'a', delta: 'STALE', subagentId: '' },
      }),
    );
    expect(afterStale).toBe(hydrated);
  });

  it('preserves strict === reference identity for committedTurns while activeTurn streams deltas', () => {
    let state = hydrateSessionSnapshot({
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
      session: makeSessionSummary({ latestSeq: '5', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latestSeq: '5',
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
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
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          requestedModel: null,
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第一轮问题' } }],
        },
        {
          requestedModel: null,
          messageId: 'm2',
          sessionId: 'sess-1',
          seq: '2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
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
          sourceDeliveryIds: [],
          requestedModel: { modelProvider: 'other', modelId: 'foo/bar' },
          messageId: 'u2',
          prompt: '开始第二轮',
          clientId: 'c1',
          clientCmdId: 'cmd-1',
          mentions: [],
          attachments: [],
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
          textDelta: { itemId: 'stream-1', delta: `chunk-${i} `, subagentId: '' },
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
          errorReason: '',
          errorMetadata: {},
          undoCount: 2,
          turnUsage: null,
          contextWindow: null,
        },
      }),
    );
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns[1].requestedModel).toEqual({ modelProvider: 'other', modelId: 'foo/bar' });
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
          toolName: '',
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
          toolName: '',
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
          { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: '', group: '', effortChoices: [], defaultEffort: '', effortProbed: false },
          { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: '', group: '', effortChoices: [], defaultEffort: '', effortProbed: false },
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
          { value: 'low', label: '低', description: '', group: '', effortChoices: [], defaultEffort: '', effortProbed: false },
          { value: 'high', label: '高', description: '', group: '', effortChoices: [], defaultEffort: '', effortProbed: false },
        ],
      },
    ];

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'watchAttached',
        watchAttached: {
          deliveryQueue: null,
          daemonEpoch: 'epoch-acp',
          latestSeq: '2',
          replayFromSeq: '2',
          harnessKind: 'HARNESS_KIND_ACP',
          harnessCapabilities: null,
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          pendingApprovals: [],
          configOptions: initialConfig,
          externalSubagents: [],
          availableCommands: [],
          controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
          providerId: '',
          recovery: null,
          runtimeState: null,
          accountId: 'default',
          accountLabel: '',
          plans: [],
          sessionTasks: [], latestContextWindow: null,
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
          contextWindow: null,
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
          params: {},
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
          params: {},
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
          params: {},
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

  it('keeps permission mode and effort switch notices completely silent without polluting timeline or pushing Toast', () => {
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
          params: {},
        },
      }),
      makeFrame({
        sessionId: 'sess-1',
        seq: '12',
        turnId: 'turn-1',
        event: 'systemNotice',
        systemNotice: {
          level: 'info',
          code: 'effort_switch_pending',
          message: '已预约切换思考深度',
          params: {},
        },
      }),
    ]);

    const nextView = useSessionStore.getState().view;
    expect(nextView.latestSeq).toBe('12');
    expect(nextView.items).toHaveLength(0);
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it('restores active-turn tools from recentEvents when messages already contain historical turns and current user prompt (BUG 0011)', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
      session: makeSessionSummary({
        latestSeq: '15',
        activeTurnId: 'turn-2',
        turnStatus: 'TURN_STATUS_RUNNING',
      }),
      latestSeq: '15',
      pendingApprovals: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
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
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          requestedModel: null,
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第一轮问题' } }],
        },
        {
          requestedModel: null,
          messageId: 'm2',
          sessionId: 'sess-1',
          seq: '5',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第一轮回答' } }],
        },
        {
          requestedModel: { modelProvider: 'foo', modelId: 'foo/bar' },
          messageId: 'm3',
          sessionId: 'sess-1',
          seq: '10',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000010000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '开始执行第二轮循环' } }],
        },
      ],
      recentEvents: [
        // 历史轮次 turn-1 的尾部事件，必须被幂等忽略而不重复造轮
        makeFrame({
          seq: '5',
          turnId: 'turn-1',
          event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_COMPLETED',
            errorMessage: '',
            errorReason: '',
            errorMetadata: {},
            undoCount: 0,
            turnUsage: null,
            contextWindow: null,
          },
        }),
        // 活跃轮次 turn-2 的 userTurnCommitted（m3 已在 messages 中，不可重复插入 user 气泡）
        makeFrame({
          seq: '10',
          turnId: 'turn-2',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            sourceDeliveryIds: [],
            requestedModel: null,
            messageId: 'm3',
            clientCmdId: 'cmd-2',
            clientId: 'cli-1',
            prompt: '开始执行第二轮循环',
            mentions: [],
            attachments: [],
          },
        }),
        // 活跃轮次已执行完成的工具与正在执行的工具（切换回来必须完整可见）
        makeFrame({
          seq: '11',
          turnId: 'turn-2',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'tc-done',
            toolName: 'read_file',
            inputJson: '{"file_path":"src/main.ts"}',
            subagentId: '',
            parentToolCallId: '',
            linkedSubagentId: '',
            recognitionTier: '',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '12',
          turnId: 'turn-2',
          event: 'toolCallCompleted',
          toolCallCompleted: {
            toolCallId: 'tc-done',
            toolName: 'read_file',
            output: 'export const ok = true;',
            isError: false,
            durationMs: '18',
            subagentId: '',
            linkedSubagentId: '',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '13',
          turnId: 'turn-2',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'tc-running',
            toolName: 'run_command',
            inputJson: '{"command":"pnpm test"}',
            subagentId: '',
            parentToolCallId: '',
            linkedSubagentId: '',
            recognitionTier: '',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '14',
          turnId: 'turn-2',
          event: 'thinkingDelta',
          thinkingDelta: { itemId: 'th-2', delta: '分析测试结果中…', subagentId: '' },
        }),
      ],
    };

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.committedTurns).toHaveLength(1);
    expect(hydrated.committedTurns[0]?.turnId).toBe('turn-1');

    expect(hydrated.activeTurn).not.toBeNull();
    expect(hydrated.activeTurn?.requestedModel).toEqual({ modelProvider: 'foo', modelId: 'foo/bar' });
    expect(hydrated.activeTurn?.turnId).toBe('turn-2');
    expect(hydrated.activeTurn?.status).toBe('running');

    const userItems =
      hydrated.activeTurn?.items.filter(
        (i): i is import('@/entities/timeline/index').MessageTimelineItem => i.kind === 'user',
      ) ?? [];
    expect(userItems).toHaveLength(1);
    expect(userItems[0]?.text).toBe('开始执行第二轮循环');

    const tools =
      hydrated.activeTurn?.items.filter(
        (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
      ) ?? [];
    expect(tools).toHaveLength(2);
    expect(tools[0]).toMatchObject({
      toolCallId: 'tc-done',
      status: 'completed',
      output: 'export const ok = true;',
    });
    expect(tools[1]).toMatchObject({
      toolCallId: 'tc-running',
      status: 'running',
    });
    expect(hydrated.activeTurn?.items.some((i) => i.kind === 'thinking')).toBe(true);
    expect(hydrated.latestSeq).toBe('15');
  });

  it('prepends older lazy-loaded messages and merges split boundary turns without duplicates', () => {
    const initialSnapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      session: makeSessionSummary({ latestSeq: '10', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latestSeq: '10',
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: true,
      recap: null,
      recapStatus: null,
      oldestMessageSeq: '6',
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
          requestedModel: null,
          messageId: 'm-split-assistant',
          sessionId: 'sess-1',
          seq: '6',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000006000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第二轮回答' } }],
        },
        {
          requestedModel: null,
          messageId: 'm-latest-user',
          sessionId: 'sess-1',
          seq: '9',
          turnId: 'turn-3',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000009000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第三轮问题' } }],
        },
      ],
    };

    const view1 = hydrateSessionSnapshot(initialSnapshot);
    expect(view1.hasMoreMessages).toBe(true);
    expect(view1.oldestMessageSeq).toBe('6');
    expect(view1.committedTurns.map((t) => t.turnId)).toEqual(['turn-2', 'turn-3']);

    // 向上懒加载一页：包含更早完整的 turn-1 以及跨页拆分的 turn-2 用户提问
    const view2 = prependOlderSessionMessages(view1, {
      hasMore: false,
      oldestSeq: '1',
      continuationMarkers: [],
      messages: [
        {
          requestedModel: null,
          messageId: 'm1-user',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第一轮问题' } }],
        },
        {
          requestedModel: null,
          messageId: 'm1-assistant',
          sessionId: 'sess-1',
          seq: '2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第一轮回答' } }],
        },
        {
          requestedModel: { modelProvider: 'foo', modelId: 'foo/bar' },
          messageId: 'm-split-user',
          sessionId: 'sess-1',
          seq: '5',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000005000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '第二轮问题' } }],
        },
      ],
    });

    expect(view2.hasMoreMessages).toBe(false);
    expect(view2.oldestMessageSeq).toBe('1');
    expect(view2.committedTurns[1].requestedModel).toEqual({ modelProvider: 'foo', modelId: 'foo/bar' });
    expect(view2.committedTurns.map((t) => t.turnId)).toEqual(['turn-1', 'turn-2', 'turn-3']);
    // 跨页的 turn-2 必须合并为单个轮次且用户提问在前、助手回复在后
    expect(view2.committedTurns[1]?.items.map((i) => i.id)).toEqual([
      'm-split-user-text-0',
      'm-split-assistant-text-0',
    ]);
  });
});
