import { describe, expect, it } from 'vitest';
import type { PendingApproval__Output, SessionServerFrame__Output } from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  formatElapsedClock,
  LIVE_STALL_THRESHOLD_MS,
  type TimelineTurn,
} from '@/entities/timeline';
import {
  formatEffortTriggerLabel,
  formatModelTriggerSummary,
} from '@/features/composer/providerCatalog';

function makeTurn(overrides: Partial<TimelineTurn> = {}): TimelineTurn {
  return {
    turnId: 'turn-1',
    status: 'running',
    items: [],
    startedUnixMs: 1_000_000,
    ...overrides,
  };
}

function makeApproval(overrides: Partial<PendingApproval__Output> = {}): PendingApproval__Output {
  return {
    approvalId: 'appr-1',
    sessionId: 'sess-1',
    turnId: 'turn-1',
    toolCallId: 'tc-1',
    toolName: 'bash',
    summary: '执行 git status',
    inputJson: '{"command":"git status"}',
    riskLevel: 'RISK_LEVEL_MEDIUM',
    createdUnixMs: '1000500',
    originSessionId: '',
    ...overrides,
  } as PendingApproval__Output;
}

describe('deriveLiveActivitySnapshot & applySessionFrame heartbeat tracking', () => {
  it('returns idle when no active running turn and no pending approvals', () => {
    const snap = deriveLiveActivitySnapshot({
      activeTurn: null,
      pendingApprovals: [],
      nowMs: 1_010_000,
    });
    expect(snap.phase).toBe('idle');
    expect(snap.isRunning).toBe(false);
    expect(snap.isStalled).toBe(false);
  });

  it('returns thinking phase with accurate elapsed clock during active reasoning', () => {
    const turn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        {
          id: 'think-1',
          kind: 'thinking',
          turnId: 'turn-1',
          text: '正在梳理归约链路',
          timestampUnixMs: 1_001_000,
        },
      ],
    });
    const snap = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_012_000,
      nowMs: 1_014_500,
    });
    expect(snap.phase).toBe('thinking');
    expect(snap.stageLabel).toBe('正在思考');
    expect(snap.elapsedSec).toBe(14);
    expect(snap.lastFrameAgeSec).toBe(2);
    expect(snap.isRunning).toBe(true);
    expect(snap.isStalled).toBe(false);
    expect(formatElapsedClock(snap.elapsedSec)).toBe('00:14');
  });

  it('returns tool phase when a tool call is currently running', () => {
    const turn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        {
          id: 'tool-tc-1',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'tc-1',
          toolName: 'read_file',
          inputJson: '{"path":"src/index.ts"}',
          output: '',
          isError: false,
          status: 'completed',
          durationMs: 120,
          timestampUnixMs: 1_001_000,
          activity: {
            verb: 'read',
            verbLabel: { active: '读取中', done: '已读取' },
            target: 'src/index.ts',
          },
        },
        {
          id: 'tool-tc-2',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'tc-2',
          toolName: 'bash',
          inputJson: '{"command":"pnpm test"}',
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1_004_000,
          activity: {
            verb: 'exec',
            verbLabel: { active: '执行中', done: '已执行' },
            target: 'pnpm test',
          },
        },
      ],
    });
    const snap = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_008_000,
      nowMs: 1_010_000,
    });
    expect(snap.phase).toBe('running');
    expect(snap.stageLabel).toBe('正在执行');
    expect(snap.detail).toContain('pnpm test');
    expect(snap.completedSteps).toBe(1);
    expect(snap.totalSteps).toBe(2);
    expect(snap.isStalled).toBe(false);
  });

  it('distinguishes reading, editing, writing phases and surfaces real latestTurnUsage tokens only when present', () => {
    const readTurn = makeTurn({
      items: [
        {
          id: 'tool-r1',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'tc-r1',
          toolName: 'read_file',
          inputJson: '{}',
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1_001_000,
          activity: { verb: 'read', verbLabel: { active: '读取中', done: '已读取' }, target: 'a.ts' },
        },
      ],
    });
    const readSnap = deriveLiveActivitySnapshot({
      activeTurn: readTurn,
      pendingApprovals: [],
      latestTurnUsage: { inputTokens: 4200, outputTokens: 2600, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
      nowMs: 1_002_000,
    });
    expect(readSnap.phase).toBe('reading');
    expect(readSnap.turnTotalTokens).toBe(6800);

    const editTurn = makeTurn({
      items: [
        {
          id: 'tool-e1',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'tc-e1',
          toolName: 'edit_file',
          inputJson: '{}',
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1_001_000,
          activity: { verb: 'edit', verbLabel: { active: '编辑中', done: '已编辑' }, target: 'a.ts' },
        },
      ],
    });
    expect(
      deriveLiveActivitySnapshot({ activeTurn: editTurn, pendingApprovals: [], nowMs: 1_002_000 }).phase,
    ).toBe('editing');

    const writeTurn = makeTurn({
      items: [
        {
          id: 'msg-a1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '正在输出最终总结',
          timestampUnixMs: 1_001_500,
        },
      ],
    });
    const writeSnap = deriveLiveActivitySnapshot({
      activeTurn: writeTurn,
      pendingApprovals: [],
      latestTurnUsage: null,
      nowMs: 1_002_000,
    });
    expect(writeSnap.phase).toBe('writing');
    expect(writeSnap.stageLabel).toBe('正在生成回复');
    expect(writeSnap.turnTotalTokens).toBeUndefined();
  });

  it('detects stall when frame age reaches 30s, but never misclassifies pending approval as stalled', () => {
    const turn = makeTurn({ startedUnixMs: 1_000_000 });
    const justBeforeStall = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_000_000,
      nowMs: 1_000_000 + LIVE_STALL_THRESHOLD_MS - 1,
    });
    expect(justBeforeStall.phase).toBe('thinking');
    expect(justBeforeStall.isStalled).toBe(false);

    const stalled = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_000_000,
      nowMs: 1_000_000 + LIVE_STALL_THRESHOLD_MS,
    });
    expect(stalled.phase).toBe('stalled');
    expect(stalled.isStalled).toBe(true);
    expect(stalled.lastFrameAgeSec).toBe(30);

    const approvalExempt = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [makeApproval()],
      lastFrameReceivedUnixMs: 1_000_000,
      nowMs: 1_000_000 + LIVE_STALL_THRESHOLD_MS + 90_000,
    });
    expect(approvalExempt.phase).toBe('approval');
    expect(approvalExempt.isStalled).toBe(false);
    expect(approvalExempt.stageLabel).toBe('等待确认');
  });

  it('shows waking agent label while harnessState is WAKING/DORMANT/REOPENING before model output arrives, then transitions cleanly', () => {
    const optimisticTurn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        {
          id: 'u-1',
          kind: 'user',
          turnId: 'turn-1',
          text: '请帮我分析一下构建日志',
          timestampUnixMs: 1_000_000,
        },
      ],
    });

    for (const harnessState of [
      'HARNESS_RUNTIME_STATE_WAKING',
      'HARNESS_RUNTIME_STATE_DORMANT',
      'HARNESS_RUNTIME_STATE_REOPENING',
    ] as const) {
      const snap = deriveLiveActivitySnapshot({
        activeTurn: optimisticTurn,
        pendingApprovals: [],
        harnessState,
        lastFrameReceivedUnixMs: 1_000_000,
        nowMs: 1_002_000,
      });
      expect(snap.phase).toBe('thinking');
      expect(snap.stageLabel).toBe('正在连接智能体');
      expect(snap.isRunning).toBe(true);
      expect(snap.isStalled).toBe(false);
    }

    // 激活完成切换为 ACTIVE 后立即无缝转为「正在思考」
    const activeSnap = deriveLiveActivitySnapshot({
      activeTurn: optimisticTurn,
      pendingApprovals: [],
      harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
      lastFrameReceivedUnixMs: 1_002_500,
      nowMs: 1_003_000,
    });
    expect(activeSnap.phase).toBe('thinking');
    expect(activeSnap.stageLabel).toBe('正在思考');

    // 若已开始流式正文输出，即使状态帧尚未追平也不回退为「正在连接智能体」
    const writingTurn = makeTurn({
      startedUnixMs: 1_000_000,
      items: [
        ...optimisticTurn.items,
        {
          id: 'a-1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '好的，我先看一下日志。',
          timestampUnixMs: 1_002_800,
        },
      ],
    });
    const writingSnap = deriveLiveActivitySnapshot({
      activeTurn: writingTurn,
      pendingApprovals: [],
      harnessState: 'HARNESS_RUNTIME_STATE_WAKING',
      lastFrameReceivedUnixMs: 1_002_800,
      nowMs: 1_003_000,
    });
    expect(writingSnap.phase).toBe('writing');
    expect(writingSnap.stageLabel).toBe('正在生成回复');

    // 唤醒卡死超过 30 秒仍诚实触发停滞提醒
    const stalledWake = deriveLiveActivitySnapshot({
      activeTurn: optimisticTurn,
      pendingApprovals: [],
      harnessState: 'HARNESS_RUNTIME_STATE_WAKING',
      lastFrameReceivedUnixMs: 1_000_000,
      nowMs: 1_000_000 + LIVE_STALL_THRESHOLD_MS,
    });
    expect(stalledWake.phase).toBe('stalled');
    expect(stalledWake.isStalled).toBe(true);
  });

  it('tracks and clears lastFrameReceivedUnixMs in applySessionFrame while keeping committedTurns immutable', () => {
    const base = createEmptySessionViewState();
    const committedBefore = base.committedTurns;

    const startFrame = {
      sessionId: 'sess-1',
      seq: '1',
      turnId: 'turn-1',
      timestampUnixMs: '1000000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'm-1',
        prompt: '开始检查',
        clientId: 'cli-1',
        mentions: [],
      },
    } as unknown as SessionServerFrame__Output;

    const runningState = applySessionFrame(base, startFrame, false, 2_000_000);
    expect(runningState.activeTurn?.status).toBe('running');
    expect(runningState.lastFrameReceivedUnixMs).toBe(2_000_000);
    expect(runningState.committedTurns).toBe(committedBefore);

    const heartbeatFrame = {
      sessionId: 'sess-1',
      seq: '0',
      turnId: 'turn-1',
      timestampUnixMs: '1005000',
      event: 'heartbeat',
      heartbeat: {},
    } as unknown as SessionServerFrame__Output;

    const afterHeartbeat = applySessionFrame(runningState, heartbeatFrame, false, 2_005_000);
    expect(afterHeartbeat.lastFrameReceivedUnixMs).toBe(2_005_000);
    expect(afterHeartbeat.committedTurns).toBe(committedBefore);

    const endFrame = {
      sessionId: 'sess-1',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '1010000',
      event: 'turnAborted',
      turnAborted: { reason: 'user_requested', clientId: 'cli-1' },
    } as unknown as SessionServerFrame__Output;

    const settledState = applySessionFrame(afterHeartbeat, endFrame, false, 2_010_000);
    expect(settledState.activeTurn).toBeNull();
    expect(settledState.lastFrameReceivedUnixMs).toBeUndefined();
  });
});

describe('formatEffortTriggerLabel & formatModelTriggerSummary', () => {
  it('maps effort levels to unwrapped concise English labels', () => {
    expect(formatEffortTriggerLabel('low', '轻度')).toBe('Low');
    expect(formatEffortTriggerLabel('medium', '标准')).toBe('Medium');
    expect(formatEffortTriggerLabel('high', '深度')).toBe('High');
    expect(formatEffortTriggerLabel('max', '极深')).toBe('Max');
    expect(formatEffortTriggerLabel('xhigh', '超高')).toBe('XHigh');
    expect(formatEffortTriggerLabel('xhigh', 'Extra')).toBe('Extra');
    expect(formatEffortTriggerLabel('off', '关闭')).toBe('');

    const summary = formatModelTriggerSummary([
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'claude-sonnet-4-5',
        choices: [{ value: 'claude-sonnet-4-5', label: 'Sonnet 4.5' }],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'high',
        choices: [{ value: 'high', label: '深度' }],
      },
      {
        id: 'speed',
        name: '速度',
        category: 'speed',
        kind: 'select',
        currentValue: 'fast',
        choices: [{ value: 'fast', label: '极速' }],
      },
    ]);
    expect(summary).toEqual({
      model: 'Sonnet 4.5',
      meta: 'High',
      fast: true,
      hydrated: true,
    });
  });
});
