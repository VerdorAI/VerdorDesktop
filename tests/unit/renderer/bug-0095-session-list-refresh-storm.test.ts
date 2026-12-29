import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-1',
    title: 'Test Session',
    workspaceRoot: '/tmp/ws',
    effectiveCwd: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: 'bamboo',
    modelId: 'gpt-5',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '10',
    lastReadSeq: '10',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    archivedUnixMs: '0',
    pinned: false,
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    controlMode: '',
    projectId: '',
    projectHash: '',
    worktreePath: '',
    worktreeBranch: '',
    mountedRepos: [],
    tags: [],
    pendingContextDeltaCount: 0,
    harnessCapabilities: {
      supportsSteer: false,
      supportsFollowUp: true,
      supportsQueueControl: true,
      supportsCheckpointUndo: true,
      supportsConversationRollback: false,
      supportsSessionResume: false,
      daemonFollowUp: true,
    },
    ...overrides,
  } as SessionSummary__Output;
}

describe('BUG 0095: refreshSessions singleflight coalescing & read_seq_updated echo suppression', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useSessionStore.getState().reset();
    setVerdorClientForTests(null);
    vi.useRealTimers();
  });

  it('ignores read_seq_updated notices without triggering listSessions', () => {
    const listSessions = vi.fn(async () => [makeSession()]);
    setVerdorClientForTests({ listSessions } as unknown as VerdorClient);

    useSessionStore.getState().handleNotice({
      noticeId: 'n1',
      timestampUnixMs: '1000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-1',
        action: 'read_seq_updated',
        title: 'Test Session',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '11',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });

    expect(listSessions).not.toHaveBeenCalled();
  });

  it('coalesces 100 burst sessionChanged notices into bounded singleflight listSessions calls', async () => {
    let resolveFirst!: (items: SessionSummary__Output[]) => void;
    let callCount = 0;
    const listSessions = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<SessionSummary__Output[]>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return [makeSession({ latestSeq: '20' })];
    });
    setVerdorClientForTests({ listSessions } as unknown as VerdorClient);

    for (let i = 0; i < 100; i += 1) {
      useSessionStore.getState().handleNotice({
        noticeId: `burst-${i}`,
        timestampUnixMs: String(1000 + i),
        payload: 'sessionChanged',
        sessionChanged: {
          sessionId: 'sess-1',
          action: 'turn_settled',
          title: 'Test Session',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: String(10 + i),
          spawnedBySessionId: '',
          previewSummary: '',
          errorSummary: '',
          waitingForDecision: false,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
        },
      });
    }

    // 100 条连续通知在首请求在途期间只应发出 1 次 listSessions（而非 200 次）。
    expect(listSessions).toHaveBeenCalledTimes(1);

    resolveFirst([makeSession({ latestSeq: '15' })]);
    await vi.runAllTimersAsync();

    // 首请求完成后因期间标了 dirty，最多合并补发 1 次，总计 2 次。
    expect(listSessions).toHaveBeenCalledTimes(2);
  });
});
