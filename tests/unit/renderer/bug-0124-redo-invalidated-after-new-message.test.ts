import { describe, expect, it } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
} from '@/entities/timeline/index';
import { mergeSessionSummaryMonotonic } from '@/stores/session.store';

function makeSessionSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-0124',
    title: 'BUG 0124',
    workspaceRoot: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    providerId: 'claude-code',
    externalSessionId: '',
    modelProvider: '',
    modelId: '',
    latestSeq: '10',
    lastReadSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    undoCount: 2,
    redoCount: 0,
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000001000',
    archivedUnixMs: '0',
    worktreePath: '',
    worktreeBranch: '',
    projectId: '',
    effectiveCwd: '/tmp/ws',
    parentSessionId: '',
    subSessionDepth: 0,
    subsessionState: '',
    controlMode: 'SESSION_CONTROL_MODE_AGENT',
    controlUpdatedUnixMs: '0',
    takeoverStartSeq: '0',
    handoverToUser: false,
    activeSegmentId: '1',
    segmentCount: 1,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    usage: null,
    contextWindow: null,
    harnessCapabilities: {
      supportsConversationRollback: true,
      supportsCheckpointUndo: true,
      supportsSteer: false,
      supportsFollowUp: false,
      supportsFork: false,
      supportsCompaction: false,
      supportsSlashCommands: false,
      supportsConfigOptions: false,
      supportsSubagents: false,
      supportsMcp: false,
      supportsSkillIsolation: false,
      supportsMcpOverride: false,
      steerCapability: 'STEER_CAPABILITY_UNSPECIFIED',
    },
    configOptions: [],
    mountedRepos: [],
    tags: [],
    ...overrides,
  } as unknown as SessionSummary__Output;
}

describe('BUG 0124: redo state invalidated immediately upon new branch turn', () => {
  it('clears view.session.redoCount on userTurnCommitted and keeps it 0 after turnSettled', () => {
    const initial = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '10', undoCount: 2, redoCount: 0 }),
      latestSeq: '10',
    };

    // 1. 回退 1 步后进入可恢复态（redoCount = 1）。
    const afterRollback = applySessionFrame(initial, {
      sessionId: 'sess-0124',
      seq: '11',
      timestampUnixMs: '1700000002000',
      turnId: '',
      event: 'sessionRolledBack',
      sessionRolledBack: {
        rolledBackTurnIds: ['turn-2'],
        undoCount: 1,
        redoCount: 1,
        restoredPrompt: 'old prompt',
        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
      },
    } as never);
    expect(afterRollback.session?.redoCount).toBe(1);

    // 2. 在回退点发送新消息产生新分支 -> redoCount 立即归零。
    const afterNewTurn = applySessionFrame(afterRollback, {
      sessionId: 'sess-0124',
      seq: '12',
      timestampUnixMs: '1700000003000',
      turnId: 'turn-3-new-branch',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-3',
        clientCmdId: 'cmd-3',
        clientId: 'desktop-1',
        prompt: 'new branch message',
        mentions: [],
        attachments: [],
        sourceDeliveryIds: [],
      },
    } as never);
    expect(afterNewTurn.session?.redoCount).toBe(0);
    expect(afterNewTurn.session?.activeTurnId).toBe('turn-3-new-branch');
    expect(afterNewTurn.session?.turnStatus).toBe('TURN_STATUS_RUNNING');

    // 3. 新回合完成回到空闲态 -> redoCount 仍严格保持 0，横幅不会重新冒出。
    const afterSettled = applySessionFrame(afterNewTurn, {
      sessionId: 'sess-0124',
      seq: '13',
      timestampUnixMs: '1700000004000',
      turnId: 'turn-3-new-branch',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_COMPLETED',
        errorMessage: '',
        undoCount: 2,
      },
    } as never);
    expect(afterSettled.session?.redoCount).toBe(0);
    expect(afterSettled.turnStatus).toBe('TURN_STATUS_COMPLETED');
  });

  it('forces redoCount to 0 on continuationCommitted even if an older daemon sends a stale non-zero redoCount', () => {
    const initial = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '11', redoCount: 2 }),
      latestSeq: '11',
    };

    const afterContinuation = applySessionFrame(initial, {
      sessionId: 'sess-0124',
      seq: '12',
      timestampUnixMs: '1700000005000',
      turnId: 'turn-seg2',
      event: 'continuationCommitted',
      continuationCommitted: {
        updatedSession: makeSessionSummary({
          latestSeq: '12',
          redoCount: 2,
          providerId: 'pi',
        }),
      },
    } as never);

    expect(afterContinuation.session?.redoCount).toBe(0);
    expect(afterContinuation.session?.providerId).toBe('pi');
  });

  it('prevents stale ListSessions responses from reverting cleared redoCount back to 1', () => {
    const newer = makeSessionSummary({
      latestSeq: '13',
      undoCount: 2,
      redoCount: 0,
      turnStatus: 'TURN_STATUS_COMPLETED',
      updatedUnixMs: '1700000004000',
    });
    const staleFromBeforeNewTurn = makeSessionSummary({
      latestSeq: '11',
      undoCount: 1,
      redoCount: 1,
      turnStatus: 'TURN_STATUS_COMPLETED',
      updatedUnixMs: '1700000002000',
    });

    const merged = mergeSessionSummaryMonotonic(newer, staleFromBeforeNewTurn);
    expect(merged.latestSeq).toBe('13');
    expect(merged.redoCount).toBe(0);
    expect(merged.undoCount).toBe(2);
  });
});
