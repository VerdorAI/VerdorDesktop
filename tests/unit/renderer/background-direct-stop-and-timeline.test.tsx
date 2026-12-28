import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  normalizeBackgroundTaskSummary,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type GetSessionSnapshotResponse__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  hydrateSessionSnapshot,
  LIVE_BACKGROUND_SETTLE_DELAY_MS,
  LIVE_STALL_THRESHOLD_MS,
  type SessionViewState,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ActiveTurnTail, TimelineStep, WorkRimBar } from '@/features/chat-timeline';
import { BoardTerminalRow } from '@/features/right-side/board/TerminalsCard';
import {
  formatTaskStatusLabel,
  formatXtermNonRunningBanner,
  resolveTaskSourceLabel,
  resolveTaskStatusReasonLabel,
} from '@/features/terminal/ViewportClaimBar';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

function makeBgTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: 'sess-1',
    workspaceRoot: '/repo',
    scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_RUNNING',
    category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
    logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
    title: 'npm run dev',
    command: 'npm run dev',
    sourceEngine: 'claude-code',
    externalTaskId: 'bg_001',
    toolCallId: 'tc-bg-1',
    createdUnixMs: '1000000',
    updatedUnixMs: '1012000',
    ...overrides,
  });
}

function makeExecTool(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
  const inputJson = JSON.stringify({ command: 'npm run dev' });
  return {
    id: 'tool-tc-bg-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: 'tc-bg-1',
    toolName: 'Bash',
    inputJson,
    output: '',
    isError: false,
    status: 'running',
    timestampUnixMs: 1_000_000,
    activity: classifyActivityStep('Bash', inputJson, '', null),
    ...overrides,
  };
}

function makeTurn(overrides: Partial<TimelineTurn> = {}): TimelineTurn {
  return {
    turnId: 'turn-1',
    status: 'running',
    items: [],
    startedUnixMs: 1_000_000,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('后台命令协议原生直停、保守态判定与 Timeline 原位收敛（design/0081）', () => {
  it('resolveTaskCapabilities 对带 externalTaskId 的 Claude Code 开放直停，其余外部引擎保持安全引导停', () => {
    const claudeTask = makeBgTask({
      taskId: 'ext-claude-1',
      sourceEngine: 'claude-code',
      externalTaskId: 'bg_42',
      capabilities: null,
    });
    expect(resolveTaskCapabilities(claudeTask, true)).toEqual({
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: true,
      canRequestAgentStop: false,
    });

    const claudeWithoutExtId = makeBgTask({
      taskId: 'ext-claude-2',
      sourceEngine: 'claude-code',
      externalTaskId: '',
      capabilities: null,
    });
    expect(resolveTaskCapabilities(claudeWithoutExtId, true)).toEqual({
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: false,
      canRequestAgentStop: true,
    });

    const codexTask = makeBgTask({
      taskId: 'ext-codex-1',
      sourceEngine: 'codex',
      externalTaskId: 'proc_9',
      capabilities: null,
    });
    expect(resolveTaskCapabilities(codexTask, true)).toEqual({
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: false,
      canRequestAgentStop: true,
    });

    const acpTask = makeBgTask({
      taskId: 'acp-term-1',
      category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL',
      sourceEngine: 'acp',
      externalTaskId: '',
      capabilities: null,
    });
    expect(resolveTaskCapabilities(acpTask, true)).toEqual({
      canWriteInput: false,
      canResizeViewport: false,
      canStopDirectly: true,
      canRequestAgentStop: false,
    });
  });

  it('用户直停触发 seq=0 backgroundTaskUpdated(stopped_by_user) 时原位更新原工具段，晚到错误 ToolCallCompleted 绝不新建失败卡片', () => {
    let state = createEmptySessionViewState();
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '1',
        turnId: 'turn-1',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-bg-1',
          toolName: 'Bash',
          inputJson: JSON.stringify({ command: 'npm run dev' }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }),
      false,
      1_001_000,
    );

    // 活跃中的普通 backgroundTaskUpdated 不改动 Timeline 且不篡改 lastFrameReceivedUnixMs
    const beforeRunningBg = state;
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '0',
        turnId: '',
        event: 'backgroundTaskUpdated',
        backgroundTaskUpdated: makeBgTask({
          taskId: 'ext-bg-1',
          toolCallId: 'tc-bg-1',
          status: 'TASK_STATUS_RUNNING',
        }),
      }),
      false,
      1_010_000,
    );
    expect(state).toBe(beforeRunningBg);
    expect(state.lastFrameReceivedUnixMs).toBe(1_001_000);

    // 用户手动直停 -> 原位标记 userStopped=true, status='aborted', isError=false，条目总数不变
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '0',
        turnId: '',
        event: 'backgroundTaskUpdated',
        backgroundTaskUpdated: makeBgTask({
          taskId: 'ext-bg-1',
          toolCallId: 'tc-bg-1',
          status: 'TASK_STATUS_CANCELLED',
          statusReason: 'stopped_by_user',
          createdUnixMs: '1001000',
          finishedUnixMs: '1015000',
        }),
      }),
      false,
      1_015_000,
    );
    const toolsAfterStop = state.activeTurn?.items.filter(
      (item): item is ToolCallTimelineItem => item.kind === 'tool_call',
    );
    expect(toolsAfterStop).toHaveLength(1);
    expect(toolsAfterStop?.[0]).toMatchObject({
      toolCallId: 'tc-bg-1',
      status: 'aborted',
      isError: false,
      userStopped: true,
      durationMs: 14_000,
    });

    // 随后上游晚到带 isError=true 的 toolCallCompleted：原位合入输出，但必须保留中性手动终止态而不翻红或新建卡片
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        turnId: 'turn-1',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-bg-1',
          toolName: 'Bash',
          output: 'Process stopped',
          isError: true,
          durationMs: '14200',
          subagentId: '',
          linkedSubagentId: '',
          toolMeta: null,
        },
      }),
      false,
      1_015_200,
    );
    const toolsAfterComplete = state.activeTurn?.items.filter(
      (item): item is ToolCallTimelineItem => item.kind === 'tool_call',
    );
    expect(toolsAfterComplete).toHaveLength(1);
    expect(toolsAfterComplete?.[0]).toMatchObject({
      toolCallId: 'tc-bg-1',
      status: 'aborted',
      isError: false,
      userStopped: true,
      output: 'Process stopped',
      durationMs: 14_200,
    });
  });

  it('跨回合已提交的历史工具段在用户直停和晚到 toolCallCompleted 时原位修改 committedTurns，不凭空新建 activeTurn 或失败命令卡', () => {
    const committedTurn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      startedUnixMs: 1_000_000,
      settledUnixMs: 1_005_000,
      items: [
        makeExecTool({ toolCallId: 'tc-old-bg', status: 'completed', output: 'started in bg' }),
        {
          id: 'assistant-1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '开发服务已在后台启动。',
          timestampUnixMs: 1_004_000,
        },
      ],
    };
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ sessionId: 'sess-1', latestSeq: '5' }),
      latestSeq: '5',
      committedTurns: [committedTurn],
      activeTurn: null,
      items: committedTurn.items,
    };

    // 用户在第 1 轮结束后手动直停关联后台任务
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '0',
        turnId: '',
        event: 'backgroundTaskUpdated',
        backgroundTaskUpdated: makeBgTask({
          taskId: 'ext-old-bg',
          toolCallId: 'tc-old-bg',
          status: 'TASK_STATUS_KILLED',
          statusReason: 'stopped_by_user',
        }),
      }),
      false,
      1_020_000,
    );
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(1);
    const patchedTool = state.committedTurns[0]?.items[0] as ToolCallTimelineItem;
    expect(patchedTool).toMatchObject({
      toolCallId: 'tc-old-bg',
      status: 'aborted',
      isError: false,
      userStopped: true,
    });

    // 上游跨回合晚到一条 toolCallCompleted(isError=true)：必须原位合入 committedTurns[0]，绝不新建 activeTurn 或新工具卡片
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '6',
        turnId: 'turn-1',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-old-bg',
          toolName: 'Bash',
          output: 'killed by user',
          isError: true,
          durationMs: '20000',
          subagentId: '',
          linkedSubagentId: '',
          toolMeta: null,
        },
      }),
      false,
      1_020_500,
    );
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(1);
    expect(state.committedTurns[0]?.items).toHaveLength(2);
    expect(state.committedTurns[0]?.items[0]).toMatchObject({
      toolCallId: 'tc-old-bg',
      status: 'aborted',
      isError: false,
      userStopped: true,
      output: 'killed by user',
    });
  });

  it('hydrateSessionSnapshot 从持久化 sessionTasks 原位还原 userStopped 状态，冷刷新一致', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
      session: makeSessionSummary({
        sessionId: 'sess-1',
        latestSeq: '3',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
      }),
      latestSeq: '3',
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
      sessionTasks: [
        makeBgTask({
          taskId: 'ext-persisted-1',
          toolCallId: 'tc-persisted-1',
          status: 'TASK_STATUS_CANCELLED',
          statusReason: 'stopped_by_user',
          createdUnixMs: '1700000001000',
          finishedUnixMs: '1700000015000',
        }),
      ],
      messages: [
        {
          messageId: 'm1',
          sessionId: 'sess-1',
          seq: '1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000000000',
          requestedModel: null,
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '启动服务' } }],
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
                toolCallId: 'tc-persisted-1',
                toolName: 'Bash',
                inputJson: JSON.stringify({ command: 'pnpm dev' }),
                toolMeta: null,
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'tc-persisted-1',
                toolName: 'Bash',
                output: 'stopped',
                isError: false,
                toolMeta: null,
              },
            },
          ],
        },
      ],
    };

    const hydrated = hydrateSessionSnapshot(snapshot);
    const tool = hydrated.committedTurns[0]?.items.find(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(tool).toMatchObject({
      toolCallId: 'tc-persisted-1',
      status: 'aborted',
      isError: false,
      userStopped: true,
    });
  });

  it('deriveLiveActivitySnapshot 仅在正文已出 + 无同步运行中工具 + 仅剩活跃后台命令且静默 >= 3s 时进入保守「后台运行中」并抑制 30s 红警', () => {
    const bgTask = makeBgTask({
      taskId: 'ext-bg-dev',
      title: 'pnpm dev',
      status: 'TASK_STATUS_RUNNING',
    });
    const settledTextTurn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        makeExecTool({ status: 'completed', output: 'listening' }),
        {
          id: 'msg-a1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '服务已在后台启动，可以访问本地预览。',
          timestampUnixMs: 1_005_000,
        },
      ],
    });

    // 静默不足 3s 时仍处于正常 writing 态
    const beforeDelay = deriveLiveActivitySnapshot({
      activeTurn: settledTextTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_005_000,
      activeBackgroundTasks: [bgTask],
      nowMs: 1_005_000 + LIVE_BACKGROUND_SETTLE_DELAY_MS - 500,
    });
    expect(beforeDelay.phase).toBe('writing');
    expect(beforeDelay.isBackgroundRunning).toBeUndefined();

    // 静默 >= 3s 且即便超过 30s 也不触发红色 stalled，而是平稳展示「后台运行中」
    const afterStallWindow = deriveLiveActivitySnapshot({
      activeTurn: settledTextTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_005_000,
      activeBackgroundTasks: [bgTask],
      nowMs: 1_005_000 + LIVE_STALL_THRESHOLD_MS + 5_000,
    });
    expect(afterStallWindow.phase).toBe('running');
    expect(afterStallWindow.stageLabel).toBe('后台运行中');
    expect(afterStallWindow.detail).toContain('pnpm dev');
    expect(afterStallWindow.isBackgroundRunning).toBe(true);
    expect(afterStallWindow.isRunning).toBe(true);
    expect(afterStallWindow.isStalled).toBe(false);
    expect(afterStallWindow.activeBackgroundTasks).toHaveLength(1);

    // 仍在纯思考（尚未输出正文）时绝不误判为后台运行中，超过 30s 照常触发 stalled
    const thinkingTurn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        {
          id: 'think-1',
          kind: 'thinking',
          turnId: 'turn-1',
          text: '分析日志中…',
          timestampUnixMs: 1_002_000,
        },
      ],
    });
    const stalledThinking = deriveLiveActivitySnapshot({
      activeTurn: thinkingTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_002_000,
      activeBackgroundTasks: [bgTask],
      nowMs: 1_002_000 + LIVE_STALL_THRESHOLD_MS + 1_000,
    });
    expect(stalledThinking.phase).toBe('stalled');
    expect(stalledThinking.isStalled).toBe(true);
    expect(stalledThinking.isBackgroundRunning).toBeUndefined();

    // 仅存在用户手动终端（USER_PTY）时绝不误算为智能体后台命令
    const userPty = makeBgTask({
      taskId: 'user-pty-1',
      category: 'TASK_CATEGORY_USER_PTY',
      scope: 'TASK_SCOPE_WORKSPACE',
      sessionId: '',
    });
    const onlyUserPty = deriveLiveActivitySnapshot({
      activeTurn: settledTextTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_005_000,
      activeBackgroundTasks: [userPty],
      nowMs: 1_005_000 + LIVE_STALL_THRESHOLD_MS + 5_000,
    });
    expect(onlyUserPty.phase).toBe('stalled');
    expect(onlyUserPty.isStalled).toBe(true);
  });

  it('WorkRimBar、ActiveTurnTail、TimelineStep 与看板组件正确渲染后台直停按钮与「已手动终止」中性标签', () => {
    const now = Date.now();
    const bgTask = makeBgTask({
      taskId: 'ext-claude-live',
      sessionId: 'sess-1',
      title: 'pnpm dev',
      sourceEngine: 'claude-code',
      externalTaskId: 'bg_001',
      capabilities: {
        canWriteInput: false,
        canResizeViewport: false,
        canStopDirectly: true,
        canRequestAgentStop: false,
      },
    });
    const turn = makeTurn({
      startedUnixMs: now - 15_000,
      items: [
        makeExecTool({ status: 'completed', output: 'ready' }),
        {
          id: 'assistant-1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '开发服务已就绪。',
          timestampUnixMs: now - 8_000,
        },
      ],
    });

    useSessionStore.setState({
      activeSessionId: 'sess-1',
      activeTurn: turn,
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary({ sessionId: 'sess-1', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING' }),
        activeTurn: turn,
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        lastFrameReceivedUnixMs: now - 8_000,
      },
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [bgTask]);

    const rimHtml = renderToStaticMarkup(<WorkRimBar />);
    expect(rimHtml).toContain('data-background-running="true"');
    expect(rimHtml).toContain('后台运行中');
    expect(rimHtml).toContain('data-slot="work-rim-view-bg-btn"');
    expect(rimHtml).toContain('data-slot="work-rim-stop-bg-btn"');
    expect(rimHtml).toContain('停止任务');

    const tailHtml = renderToStaticMarkup(
      <ActiveTurnTail animatedStepIds={new Set<string>()} />,
    );
    expect(tailHtml).toContain('data-background-running="true"');
    expect(tailHtml).toContain('后台运行中');
    expect(tailHtml).toContain('data-slot="active-turn-view-bg-btn"');
    expect(tailHtml).toContain('data-slot="active-turn-stop-bg-btn"');

    const stoppedStepHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'tool_call',
          item: makeExecTool({
            status: 'aborted',
            isError: false,
            userStopped: true,
            durationMs: 12_000,
          }),
        }}
        enterDelayMs={null}
        showConnector={false}
      />,
    );
    expect(stoppedStepHtml).toContain('data-slot="step-user-stopped-tag"');
    expect(stoppedStepHtml).toContain('已手动终止');
    expect(stoppedStepHtml).not.toContain('失败');

    const stoppedTask = makeBgTask({
      taskId: 'ext-stopped-1',
      status: 'TASK_STATUS_CANCELLED',
      statusReason: 'stopped_by_user',
      sourceEngine: 'claude-code',
    });
    const dict: Record<string, string> = {
      'board.terminals.reasonStoppedByUser': '已手动终止',
      'board.terminals.agentFallback': '智能体',
      'terminal.tab.cancelled': '已取消',
      'terminal.tab.killed': '已停止',
    };
    const fakeT = (key: string) => dict[key] ?? key;
    expect(resolveTaskStatusReasonLabel('stopped_by_user', fakeT)).toBe('已手动终止');
    expect(formatTaskStatusLabel(stoppedTask, fakeT)).toBe('已手动终止');
    expect(formatXtermNonRunningBanner(stoppedTask, fakeT)).toBe('已手动终止');
    expect(resolveTaskSourceLabel(stoppedTask, '', fakeT)).toBe('Claude Code');

    const rowHtml = renderToStaticMarkup(
      <BoardTerminalRow
        item={{
          taskId: 'ext-stopped-1',
          title: 'pnpm dev',
          command: 'pnpm dev',
          scope: 'agent',
          category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
          running: false,
          active: false,
          outcome: 'cancelled',
          statusReason: 'stopped_by_user',
          sourceLabel: 'Claude Code',
          uptimeLabel: '12s',
          readOnly: true,
          canStopDirectly: false,
        }}
        paneIdx={0}
        now={now}
        onStop={() => {}}
      />,
    );
    expect(rowHtml).toContain('已手动终止');
  });
});
