import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
  StoredMessage__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
} from '@/entities/timeline/index';
import { useSessionStore } from '@/stores/session.store';

vi.mock('@/platform', () => ({
  getVerdorClient: () => ({
    markSessionRead: vi.fn().mockResolvedValue(undefined),
    getSessionRecap: vi.fn().mockResolvedValue({ recap: null }),
  }),
}));

const initialSessionStoreState = useSessionStore.getState();

afterEach(() => {
  useSessionStore.setState(initialSessionStoreState);
});

function makeSessionSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-0134',
    title: 'BUG 0134',
    workspaceRoot: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    providerId: 'claude-code',
    externalSessionId: '',
    modelProvider: '',
    modelId: '',
    latestSeq: '18',
    lastReadSeq: '18',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    undoCount: 2,
    redoCount: 0,
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000018000',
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
      supportsSlashCommands: true,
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

function makeStoredMessage(
  messageId: string,
  turnId: string,
  role: 'MESSAGE_ROLE_USER' | 'MESSAGE_ROLE_ASSISTANT',
  text: string,
  seq: string,
): StoredMessage__Output {
  return {
    messageId,
    sessionId: 'sess-0134',
    turnId,
    role,
    seq,
    createdUnixMs: '1700000000000',
    blocks: [{ block: 'text', text: { text } }],
  } as unknown as StoredMessage__Output;
}

function makeBaseSnapshot(
  overrides: Partial<GetSessionSnapshotResponse__Output> = {},
): GetSessionSnapshotResponse__Output {
  return {
    session: makeSessionSummary(),
    latestSeq: '18',
    messages: [],
    pendingApprovals: [],
    recentEvents: [],
    hasMoreMessages: false,
    oldestMessageSeq: '1',
    externalSubagents: [],
    availableCommands: [],
    recap: null,
    deliveryQueue: null,
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    ...overrides,
  } as unknown as GetSessionSnapshotResponse__Output;
}

describe('BUG 0134: hydrateSessionSnapshot and turnSettled prevent stale redoCount resurrection', () => {
  it('keeps authoritative redoCount=0 when recentEvents contains earlier sessionRolledBack followed by persisted new-branch turn', () => {
    const snapshot = makeBaseSnapshot({
      session: makeSessionSummary({ latestSeq: '18', undoCount: 2, redoCount: 0 }),
      latestSeq: '18',
      messages: [
        makeStoredMessage('m-1', 'turn-1', 'MESSAGE_ROLE_USER', 'first question', '1'),
        makeStoredMessage('m-2', 'turn-1', 'MESSAGE_ROLE_ASSISTANT', 'first answer', '2'),
        makeStoredMessage('m-3', 'turn-3-new', 'MESSAGE_ROLE_USER', 'new branch prompt', '12'),
        makeStoredMessage('m-4', 'turn-3-new', 'MESSAGE_ROLE_ASSISTANT', 'new branch reply', '17'),
      ],
      recentEvents: [
        {
          sessionId: 'sess-0134',
          seq: '11',
          timestampUnixMs: '1700000011000',
          turnId: '',
          event: 'sessionRolledBack',
          sessionRolledBack: {
            rolledBackTurnIds: ['turn-2-old'],
            undoCount: 1,
            redoCount: 1,
            restoredPrompt: 'old prompt',
            mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '12',
          timestampUnixMs: '1700000012000',
          turnId: 'turn-3-new',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            messageId: 'm-3',
            clientCmdId: 'cmd-3',
            clientId: 'desktop-1',
            prompt: 'new branch prompt',
            mentions: [],
            attachments: [],
            sourceDeliveryIds: [],
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '18',
          timestampUnixMs: '1700000018000',
          turnId: 'turn-3-new',
          event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_COMPLETED',
            errorMessage: '',
            undoCount: 2,
          },
        },
      ] as unknown as SessionServerFrame__Output[],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.session?.redoCount).toBe(0);
    expect(hydrated.session?.undoCount).toBe(2);
    expect(hydrated.committedTurns.map((t) => t.turnId)).toEqual(['turn-1', 'turn-3-new']);
  });

  it('keeps redoCount=0 during an in-flight new-branch turn while replaying active textDelta frames', () => {
    const snapshot = makeBaseSnapshot({
      session: makeSessionSummary({
        latestSeq: '14',
        activeTurnId: 'turn-3-running',
        turnStatus: 'TURN_STATUS_RUNNING',
        undoCount: 2,
        redoCount: 0,
      }),
      latestSeq: '14',
      messages: [
        makeStoredMessage('m-1', 'turn-1', 'MESSAGE_ROLE_USER', 'first question', '1'),
        makeStoredMessage('m-2', 'turn-1', 'MESSAGE_ROLE_ASSISTANT', 'first answer', '2'),
        makeStoredMessage('m-3', 'turn-3-running', 'MESSAGE_ROLE_USER', 'running new branch', '12'),
      ],
      recentEvents: [
        {
          sessionId: 'sess-0134',
          seq: '11',
          timestampUnixMs: '1700000011000',
          turnId: '',
          event: 'sessionRolledBack',
          sessionRolledBack: {
            rolledBackTurnIds: ['turn-2-old'],
            undoCount: 1,
            redoCount: 1,
            restoredPrompt: 'old prompt',
            mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '12',
          timestampUnixMs: '1700000012000',
          turnId: 'turn-3-running',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            messageId: 'm-3',
            clientCmdId: 'cmd-3',
            clientId: 'desktop-1',
            prompt: 'running new branch',
            mentions: [],
            attachments: [],
            sourceDeliveryIds: [],
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '14',
          timestampUnixMs: '1700000014000',
          turnId: 'turn-3-running',
          event: 'textDelta',
          textDelta: {
            itemId: 'a1',
            delta: 'streaming reply',
          },
        },
      ] as unknown as SessionServerFrame__Output[],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.session?.redoCount).toBe(0);
    expect(hydrated.activeTurn?.turnId).toBe('turn-3-running');
    expect(
      hydrated.activeTurn?.items.some((item) => item.kind === 'assistant' && item.text === 'streaming reply'),
    ).toBe(true);
  });

  it('preserves legitimate redoCount=1 when no new branch turn occurred after rollback', () => {
    const snapshot = makeBaseSnapshot({
      session: makeSessionSummary({ latestSeq: '11', undoCount: 1, redoCount: 1 }),
      latestSeq: '11',
      messages: [
        makeStoredMessage('m-1', 'turn-1', 'MESSAGE_ROLE_USER', 'first question', '1'),
        makeStoredMessage('m-2', 'turn-1', 'MESSAGE_ROLE_ASSISTANT', 'first answer', '2'),
      ],
      recentEvents: [
        {
          sessionId: 'sess-0134',
          seq: '1',
          timestampUnixMs: '1700000001000',
          turnId: 'turn-1',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            messageId: 'm-1',
            clientCmdId: 'cmd-1',
            clientId: 'desktop-1',
            prompt: 'first question',
            mentions: [],
            attachments: [],
            sourceDeliveryIds: [],
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '2',
          timestampUnixMs: '1700000002000',
          turnId: 'turn-1',
          event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_COMPLETED',
            errorMessage: '',
            undoCount: 1,
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '11',
          timestampUnixMs: '1700000011000',
          turnId: '',
          event: 'sessionRolledBack',
          sessionRolledBack: {
            rolledBackTurnIds: ['turn-2-old'],
            undoCount: 1,
            redoCount: 1,
            restoredPrompt: 'second question',
            mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          },
        },
      ] as unknown as SessionServerFrame__Output[],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.session?.redoCount).toBe(1);
    expect(hydrated.session?.undoCount).toBe(1);
    expect(hydrated.committedTurns.map((t) => t.turnId)).toEqual(['turn-1']);
  });

  it('does not resurrect rolled-back turns from historical sessionRedone events within snapshot seq', () => {
    const snapshot = makeBaseSnapshot({
      session: makeSessionSummary({ latestSeq: '15', undoCount: 1, redoCount: 1 }),
      latestSeq: '15',
      messages: [
        makeStoredMessage('m-1', 'turn-1', 'MESSAGE_ROLE_USER', 'first question', '1'),
        makeStoredMessage('m-2', 'turn-1', 'MESSAGE_ROLE_ASSISTANT', 'first answer', '2'),
      ],
      recentEvents: [
        {
          sessionId: 'sess-0134',
          seq: '12',
          timestampUnixMs: '1700000012000',
          turnId: '',
          event: 'sessionRedone',
          sessionRedone: {
            undoCount: 2,
            redoCount: 0,
            restoredMessages: [
              makeStoredMessage('m-ghost-u', 'turn-2-ghost', 'MESSAGE_ROLE_USER', 'ghost', '5'),
            ],
          },
        },
        {
          sessionId: 'sess-0134',
          seq: '15',
          timestampUnixMs: '1700000015000',
          turnId: '',
          event: 'sessionRolledBack',
          sessionRolledBack: {
            rolledBackTurnIds: ['turn-2-ghost'],
            undoCount: 1,
            redoCount: 1,
            mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          },
        },
      ] as unknown as SessionServerFrame__Output[],
    });

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.session?.redoCount).toBe(1);
    expect(hydrated.committedTurns.map((t) => t.turnId)).toEqual(['turn-1']);
  });

  it('clears polluted redoCount as a safety net when turnSettled finishes an active turn', () => {
    const pollutedRunning = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({
        latestSeq: '14',
        activeTurnId: 'turn-3-new',
        turnStatus: 'TURN_STATUS_RUNNING',
        undoCount: 1,
        redoCount: 1,
      }),
      latestSeq: '14',
      activeTurnId: 'turn-3-new',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      activeTurn: {
        turnId: 'turn-3-new',
        status: 'running' as const,
        items: [],
        startedUnixMs: 1700000012000,
      },
    };

    const settled = applySessionFrame(pollutedRunning, {
      sessionId: 'sess-0134',
      seq: '15',
      timestampUnixMs: '1700000015000',
      turnId: 'turn-3-new',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_COMPLETED',
        errorMessage: '',
        undoCount: 2,
      },
    } as never);

    expect(settled.session?.redoCount).toBe(0);
    expect(settled.session?.undoCount).toBe(2);
    expect(settled.turnStatus).toBe('TURN_STATUS_COMPLETED');
  });

  it('syncs cleared redoCount into sessions list summary on applySnapshotRefresh', () => {
    const staleSummary = makeSessionSummary({
      latestSeq: '11',
      undoCount: 1,
      redoCount: 1,
      updatedUnixMs: '1700000011000',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-0134',
      sessions: [staleSummary],
      view: {
        ...createEmptySessionViewState(),
        session: staleSummary,
        latestSeq: '11',
      },
    });

    const refreshedSnapshot = makeBaseSnapshot({
      session: makeSessionSummary({
        latestSeq: '18',
        undoCount: 2,
        redoCount: 0,
        updatedUnixMs: '1700000018000',
      }),
      latestSeq: '18',
      messages: [
        makeStoredMessage('m-1', 'turn-1', 'MESSAGE_ROLE_USER', 'first question', '1'),
        makeStoredMessage('m-3', 'turn-3-new', 'MESSAGE_ROLE_USER', 'new branch prompt', '12'),
      ],
      recentEvents: [
        {
          sessionId: 'sess-0134',
          seq: '11',
          timestampUnixMs: '1700000011000',
          turnId: '',
          event: 'sessionRolledBack',
          sessionRolledBack: {
            rolledBackTurnIds: ['turn-2-old'],
            undoCount: 1,
            redoCount: 1,
            mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          },
        },
      ] as unknown as SessionServerFrame__Output[],
    });

    useSessionStore.getState().applySnapshotRefresh({
      sessionId: 'sess-0134',
      reason: 'stream_gap',
      snapshot: refreshedSnapshot,
    });

    const state = useSessionStore.getState();
    expect(state.view.session?.redoCount).toBe(0);
    expect(state.sessions[0]?.redoCount).toBe(0);
    expect(state.sessions[0]?.undoCount).toBe(2);
    expect(state.sessions[0]?.latestSeq).toBe('18');
  });
});
