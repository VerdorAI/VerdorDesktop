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
  return {
    ...actual,
    create: createLive,
  };
});

import type {
  GetSessionSnapshotResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  buildSubagentTimelineTurn,
  hydrateSessionSnapshot,
} from '@/entities/timeline';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { useSessionStore } from '@/stores/session.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-sub-replay', title: '主对话', workspaceRoot: '/repo/main', effectiveCwd: '/repo/main',
    worktreePath: '', worktreeBranch: '', harnessKind: 'HARNESS_KIND_ANTIGRAVITY', harnessCapabilities: null,
    externalSessionId: 'ext-sub-replay', instructionMeta: null, latestSeq: '120', activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED', createdUnixMs: '1765000000000', updatedUnixMs: '1765000120000',
    modelProvider: 'google', modelId: 'gemini-4', undoCount: 0, redoCount: 0, projectId: '', projectHash: '',
    mountedRepos: [], parentSessionId: '', subsessionDepth: 0, subsessionState: '', spawnPurpose: '',
    configOptions: [], tags: [], lastReadSeq: '0', pendingContextDeltaCount: 0, pinned: false,
    archivedUnixMs: '0', hasArchiveSnapshot: false, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '', providerId: 'antigravity', controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '', controlUpdatedUnixMs: '1765000120000', activeSegmentId: '1', segmentCount: 1,
    pendingContinuationId: '', continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default', accountLabel: '', workspaceId: '', waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
    ...overrides,
  };
}

function makeStoredMessage(
  overrides: Pick<
    NonNullable<GetSessionSnapshotResponse__Output['messages']>[number],
    'messageId' | 'turnId' | 'role' | 'blocks' | 'seq' | 'createdUnixMs'
  >,
): NonNullable<GetSessionSnapshotResponse__Output['messages']>[number] {
  return {
    sessionId: 'sess-sub-replay', requestedModel: null, segmentId: '1',
    segmentProviderId: 'antigravity', segmentHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    segmentAccountId: 'default', ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<GetSessionSnapshotResponse__Output>,
): GetSessionSnapshotResponse__Output {
  return {
    deliveryQueue: null, session: makeSession(), latestSeq: '120', hasMoreMessages: false,
    oldestMessageSeq: '1', pendingApprovals: [], recap: null, recapStatus: null, externalSubagents: [],
    availableCommands: [], continuationMarkers: [], activeContinuation: null, approvalExecutions: [],
    runtimeState: null, composerDraft: null, rightSideState: null, plans: [], sessionTasks: [], latestContextWindow: null,
    messages: [], recentEvents: [], ...overrides,
  };
}

function makeFrame(
  overrides: Partial<SessionServerFrame__Output> & {
    event: SessionServerFrame__Output['event'];
    seq: string;
  },
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-sub-replay',
    turnId: 'turn-1',
    timestampUnixMs: '1765000010000',
    ...overrides,
  };
}

describe('SubAgent 历史快照重放与跨引擎路由回归', () => {
  afterEach(() => {
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        session: null,
        items: [],
        committedTurns: [],
        activeTurn: null,
        externalSubagents: [],
      },
    });
  });

  it('seq < oldestMessageSeq 及无 turnId 的历史子代理时间线帧必须完整重放且绝不触发空闲会话运行闪烁', () => {
    const subId = 'agy-subagent:call_hist_1';
    const snapshot = makeSnapshot({
      session: makeSession({ latestSeq: '120', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latestSeq: '120',
      oldestMessageSeq: '80',
      hasMoreMessages: true,
      messages: [
        makeStoredMessage({
          messageId: 'msg-u-2',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '第二轮提问' } }],
          seq: '80',
          createdUnixMs: '1765000080000',
        }),
        makeStoredMessage({
          messageId: 'msg-a-2',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_ASSISTANT',
          blocks: [{ block: 'text', text: { text: '第二轮回答' } }],
          seq: '120',
          createdUnixMs: '1765000120000',
        }),
      ],
      externalSubagents: [
        {
          subagentId: subId,
          parentSubagentId: '',
          parentToolCallId: 'call_hist_1',
          recognitionTier: 'heuristic',
          title: 'Carbon Reviewer',
          description: '复核未提交改动',
          state: 'idle',
          canCancel: false,
          cwd: '',
          updatedUnixMs: '1765000040000',
          modelId: '',
          modelProvider: '',
        },
      ],
      recentEvents: [
        // 落在 oldestMessageSeq=80 之前、由 loadHistoricalSubagentEventsTx 回补的早期子代理时间线帧
        makeFrame({
          seq: '10',
          turnId: 'turn-1',
          event: 'subagentUpdated',
          subagentUpdated: {
            subagent: {
              subagentId: subId,
              parentSubagentId: '',
              parentToolCallId: 'call_hist_1',
              recognitionTier: 'heuristic',
              title: 'Carbon Reviewer',
              description: '复核未提交改动',
              state: 'running',
              canCancel: false,
              cwd: '',
              updatedUnixMs: '1765000010000',
              modelId: '',
              modelProvider: '',
            },
          },
        }),
        makeFrame({
          seq: '12',
          turnId: 'turn-1',
          event: 'thinkingDelta',
          thinkingDelta: { itemId: 'agy-step-1-think', delta: '检查 git diff 与锁序', subagentId: subId },
        }),
        makeFrame({
          seq: '15',
          turnId: 'turn-1',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'agy-step-1-tc-0',
            toolName: 'read_file',
            inputJson: '{"Path":"/repo/main/tracker.go"}',
            subagentId: subId,
            parentToolCallId: 'call_hist_1',
            linkedSubagentId: '',
            recognitionTier: 'heuristic',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '16',
          turnId: 'turn-1',
          event: 'toolCallCompleted',
          toolCallCompleted: {
            toolCallId: 'agy-step-1-tc-0',
            toolName: 'read_file',
            output: 'package bgtrack',
            isError: false,
            durationMs: '45',
            subagentId: subId,
            linkedSubagentId: '',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '18',
          turnId: '',
          event: 'subagentMessage',
          subagentMessage: {
            messageId: 'agy-step-3-msg-0',
            senderSubagentId: subId,
            recipientSubagentId: '',
            content: '二轮复核结论：PASS',
            isChunk: false,
          },
        }),
        makeFrame({
          seq: '19',
          turnId: '',
          event: 'textDelta',
          textDelta: { itemId: 'agy-step-5-text', delta: '全部核查完毕。', subagentId: subId },
        }),
      ],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.turnStatus).toBe('TURN_STATUS_COMPLETED');
    expect(hydrated.activeTurn).toBeNull();
    expect(hydrated.activeTurnId).toBe('');

    const sub = hydrated.externalSubagents.find((entry) => entry.subagentId === subId);
    expect(sub).toBeDefined();
    // 历史 subagentUpdated(running) 不得把权威终态 idle 倒写回 running
    expect(sub?.state).toBe('idle');
    expect(sub?.items.some((item) => item.kind === 'thinking' && item.text.includes('检查 git diff'))).toBe(true);
    expect(sub?.items.some((item) => item.kind === 'tool_call' && item.toolName === 'read_file')).toBe(true);
    expect(sub?.items.some((item) => item.kind === 'assistant' && item.text.includes('二轮复核结论：PASS'))).toBe(true);
    expect(sub?.items.some((item) => item.kind === 'assistant' && item.text.includes('全部核查完毕'))).toBe(true);

    const turn = buildSubagentTimelineTurn({ subagentId: subId, externalSubagent: sub });
    expect(turn.items[0]?.kind).toBe('user');
    expect(turn.items.length).toBeGreaterThanOrEqual(5);
  });

  it('SubagentConversationView 支持 Antigravity swarm 分片、Claude 与 Codex 子代理反查父工具并渲染完整时间线', () => {
    const subId = 'agy-subagent:call_swarm_9:1';
    const snapshot = makeSnapshot({
      session: makeSession({ latestSeq: '30', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latestSeq: '30',
      oldestMessageSeq: '1',
      hasMoreMessages: false,
      messages: [
        makeStoredMessage({
          messageId: 'msg-u-1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '启动子代理排查' } }],
          seq: '1',
          createdUnixMs: '1765000001000',
        }),
        makeStoredMessage({
          messageId: 'msg-a-1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'call_swarm_9',
                toolName: 'swarm',
                inputJson: '{"action":"add","name":"auditor","n":2,"brief":"检查安全边界"}',
                toolMeta: null,
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'call_swarm_9',
                toolName: 'swarm',
                output: '{"status":"started"}',
                isError: false,
                toolMeta: null,
              },
            },
          ],
          seq: '20',
          createdUnixMs: '1765000020000',
        }),
      ],
      externalSubagents: [
        {
          subagentId: subId,
          parentSubagentId: '',
          parentToolCallId: 'call_swarm_9',
          recognitionTier: 'heuristic',
          title: 'auditor-1',
          description: '检查安全边界',
          state: 'idle',
          canCancel: false,
          cwd: '',
          updatedUnixMs: '1765000030000',
          modelId: '',
          modelProvider: '',
        },
      ],
      recentEvents: [
        makeFrame({
          seq: '22',
          turnId: 'turn-1',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'agy-step-1-tc-0',
            toolName: 'run_command',
            inputJson: '{"CommandLine":"go test ./..."}',
            subagentId: subId,
            parentToolCallId: 'call_swarm_9',
            linkedSubagentId: '',
            recognitionTier: 'heuristic',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '23',
          turnId: 'turn-1',
          event: 'toolCallCompleted',
          toolCallCompleted: {
            toolCallId: 'agy-step-1-tc-0',
            toolName: 'run_command',
            output: 'PASS',
            isError: false,
            durationMs: '210',
            subagentId: subId,
            linkedSubagentId: '',
            toolMeta: null,
          },
        }),
        makeFrame({
          seq: '24',
          turnId: 'turn-1',
          event: 'subagentMessage',
          subagentMessage: {
            messageId: 'agy-step-2-msg-0',
            senderSubagentId: subId,
            recipientSubagentId: '',
            content: '安全边界审计全部通过。',
            isChunk: false,
          },
        }),
      ],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    useSessionStore.setState({ view: hydrated });

    const html = renderToStaticMarkup(
      <SubagentConversationView subagentId={subId} onBack={() => {}} />,
    );
    expect(html).toContain('auditor-1');
    expect(html).toContain('检查安全边界');
    expect(html).toContain('go test ./...');
    expect(html).toContain('安全边界审计全部通过。');
  });
});
