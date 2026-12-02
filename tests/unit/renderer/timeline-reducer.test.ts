import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  createRendererStreamBatcher,
  hydrateSessionSnapshot,
  type SessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  groupSessionsByProject,
  resetSessionBatcherForTests,
  useSessionStore,
} from '@/stores/session.store';

function makeSessionSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-1',
    title: '重构渲染底层',
    workspaceRoot: '/Users/dev/ZephyrDesktop',
    effectiveCwd: '/Users/dev/ZephyrDesktop',
    worktreePath: '',
    worktreeBranch: 'main',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000010000',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4',
    undoCount: 1,
    ...overrides,
  };
}

function makeFrame(
  partial: Partial<SessionServerFrame__Output> & {
    seq: string;
    event: NonNullable<SessionServerFrame__Output['event']>;
  },
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-1',
    timestampUnixMs: '1700000020000',
    turnId: 'turn-2',
    ...partial,
  };
}

afterEach(() => {
  vi.useRealTimers();
  resetSessionBatcherForTests();
  useSessionStore.getState().reset();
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

    // Duplicate / stale seq <= 10 must be ignored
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

    // Settling turn-2 appends a new committed turn without cloning turn-1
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

    // Resolved by another client (ZephyrCLI) first
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-100',
          toolCallId: 'tc-exec',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'ZephyrCLI-01',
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
      resolvedByClientId: 'ZephyrCLI-01',
    });

    // Duplicate resolution frame or late duplicate request must be idempotent
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '4',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-100',
          toolCallId: 'tc-exec',
          decision: 'APPROVAL_DECISION_KIND_DENY',
          resolvedByClientId: 'ZephyrDesktop-02',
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
});

describe('entities/timeline activity verb, specialized Git events & diffStats', () => {
  it('classifies git_commit with summary, shortHash, branch and file stats', () => {
    const meta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git commit -m "feat: add DiffFlipCounter"' }),
      '[feat/ui-v2 a1b2c3d] feat: add DiffFlipCounter\n 3 files changed, 42 insertions(+), 7 deletions(-)',
      { repo: 'ZephyrDesktop', branch: 'feat/ui-v2' },
    );

    expect(meta.verb).toBe('git_commit');
    expect(meta.verbLabel).toEqual({ active: '提交中', done: '已提交' });
    expect(meta.git?.kind).toBe('git_commit');
    if (meta.git?.kind === 'git_commit') {
      expect(meta.git.commit.shortHash).toBe('a1b2c3d');
      expect(meta.git.commit.summary).toBe('feat: add DiffFlipCounter');
      expect(meta.git.commit.branch).toBe('feat/ui-v2');
      expect(meta.git.commit.filesChanged).toBe(3);
      expect(meta.git.commit.insertions).toBe(42);
      expect(meta.git.commit.deletions).toBe(7);
    }
    expect(meta.diffStats).toEqual({ added: 42, removed: 7 });
  });

  it('classifies git_push with remote, branch, commitCount and commit list', () => {
    const meta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git push origin main' }),
      [
        'To github.com:zephyr/ZephyrDesktop.git',
        '   1111111..3333333  main -> main',
        '2222222 feat: dual runtime adapter (4 files)',
        '3333333 test: add 500fps stress test (2 files)',
      ].join('\n'),
    );

    expect(meta.verb).toBe('git_push');
    expect(meta.verbLabel).toEqual({ active: '推送中', done: '已推送' });
    expect(meta.git?.kind).toBe('git_push');
    if (meta.git?.kind === 'git_push') {
      expect(meta.git.push.remote).toBe('origin');
      expect(meta.git.push.branch).toBe('main');
      expect(meta.git.push.commitCount).toBe(2);
      expect(meta.git.push.commits).toEqual([
        { shortHash: '2222222', summary: 'feat: dual runtime adapter', filesChanged: 4 },
        { shortHash: '3333333', summary: 'test: add 500fps stress test', filesChanged: 2 },
      ]);
    }
  });

  it('classifies git_switch_repo and tracks currentRepoContext across turns', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
      currentRepoContext: { repo: 'ZephyrDesktop', branch: 'main' },
    };

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-switch',
          toolName: 'git_switch_repo',
          inputJson: JSON.stringify({
            toRepo: 'ZephyrDocument',
            toBranch: 'docs/v2',
            worktreePath: '/Users/dev/ZephyrDocument',
          }),
        },
      }),
    );

    const tool = state.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(tool.activity.verb).toBe('git_switch_repo');
    expect(tool.gitEvent).toEqual({
      kind: 'git_switch_repo',
      switchRepo: {
        fromRepo: 'ZephyrDesktop',
        fromBranch: 'main',
        toRepo: 'ZephyrDocument',
        toBranch: 'docs/v2',
        worktreePath: '/Users/dev/ZephyrDocument',
      },
    });
    expect(state.currentRepoContext).toEqual({
      repo: 'ZephyrDocument',
      branch: 'docs/v2',
      worktreePath: '/Users/dev/ZephyrDocument',
    });
  });

  it('parses streaming edit diffStats from old/new strings and unified diff chunks', () => {
    const replaceMeta = classifyActivityStep(
      'edit_file',
      JSON.stringify({
        file_path: 'src/renderer/stores/ui.store.ts',
        old_string: 'const a = 1;\nconst b = 2;\nconst c = 3;',
        new_string: 'const a = 1;\nconst b = 20;\nconst d = 4;\nconst e = 5;',
      }),
    );

    expect(replaceMeta.verb).toBe('edit');
    expect(replaceMeta.diffStats).toEqual({ added: 3, removed: 2 });

    // Streaming delta updates diffStats as unified diff arrives
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
    };
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-edit',
          toolName: 'apply_patch',
          inputJson: JSON.stringify({ file_path: 'src/a.ts' }),
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'toolCallDelta',
        toolCallDelta: {
          toolCallId: 'tc-edit',
          toolName: 'apply_patch',
          outputDelta: '@@ -1,2 +1,3 @@\n-old1\n+new1\n+new2\n',
          isStderr: false,
        },
      }),
    );
    const editedTool = state.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(editedTool.diffStats).toEqual({ added: 2, removed: 1 });
  });
});

describe('500fps textDelta micro-batch stress test (<= 65 flushes/s, 0 lost chars, 0 history mutations)', () => {
  it('coalesces 500 textDelta frames/sec into <= 65 Zustand updates/sec with 100% lossless text and zero history re-allocations', () => {
    vi.useFakeTimers();

    // Hydrate a session with 1 committed historical turn
    const initialView = hydrateSessionSnapshot({
      session: makeSessionSummary({
        sessionId: 'sess-stress',
        latestSeq: '1',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
      }),
      latestSeq: '1',
      pendingApprovals: [],
      recentEvents: [],
      messages: [
        {
          messageId: 'hist-1',
          sessionId: 'sess-stress',
          seq: '1',
          turnId: 'turn-history',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          blocks: [{ block: 'text', text: { text: '历史轮次消息' } }],
        },
        {
          messageId: 'hist-2',
          sessionId: 'sess-stress',
          seq: '2',
          turnId: 'turn-history',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          blocks: [{ block: 'text', text: { text: '历史轮次完整回复' } }],
        },
      ],
    });

    useSessionStore.setState({
      activeSessionId: 'sess-stress',
      view: initialView,
      committedTurns: initialView.committedTurns,
      activeTurn: initialView.activeTurn,
    });

    const initialCommittedRef = useSessionStore.getState().committedTurns;
    let storeUpdateCount = 0;
    const unsub = useSessionStore.subscribe(() => {
      storeUpdateCount += 1;
    });

    // Inject 500 frames over 1,000ms (1 frame every 2ms)
    const expectedParts: string[] = [];
    for (let i = 0; i < 500; i++) {
      const token = `[${i}]`;
      expectedParts.push(token);
      useSessionStore.getState().enqueueSessionFrame({
        sessionId: 'sess-stress',
        seq: String(10 + i),
        timestampUnixMs: String(1700000030000 + i * 2),
        turnId: 'turn-live',
        event: 'textDelta',
        textDelta: { itemId: 'main', delta: token },
      });
      vi.advanceTimersByTime(2);
    }

    // Advance one final window to ensure trailing delta flushes
    vi.advanceTimersByTime(25);
    unsub();

    const finalState = useSessionStore.getState();
    const assistantItem = finalState.activeTurn?.items.find((i) => i.kind === 'assistant');

    expect(storeUpdateCount).toBeGreaterThan(0);
    expect(storeUpdateCount).toBeLessThanOrEqual(65);
    expect(assistantItem?.kind === 'assistant' ? assistantItem.text : '').toBe(
      expectedParts.join(''),
    );
    // Committed history turns array reference must remain untouched during all 500 frames
    expect(finalState.committedTurns).toBe(initialCommittedRef);
    console.info(
      `[500fps-stress] inputFrames=500, zustandFlushes=${storeUpdateCount} (budget <= 65), chars=${expectedParts.join('').length}, historyMutations=0`,
    );
  });

  it('flushes approvals and turnSettled immediately with zero delay inside the batcher', () => {
    vi.useFakeTimers();
    const flushes: SessionServerFrame__Output[][] = [];
    const batcher = createRendererStreamBatcher({
      windowMs: 24,
      onFlush: (batch) => flushes.push(batch),
    });

    batcher.push(
      makeFrame({
        seq: '1',
        event: 'textDelta',
        textDelta: { itemId: 'a', delta: 'part1-' },
      }),
    );
    batcher.push(
      makeFrame({
        seq: '2',
        event: 'textDelta',
        textDelta: { itemId: 'a', delta: 'part2' },
      }),
    );
    expect(flushes).toHaveLength(0);

    // Approval arrives immediately -> must flush synchronously without waiting 24ms
    batcher.push(
      makeFrame({
        seq: '3',
        event: 'approvalRequested',
        approvalRequested: {
          approval: {
            approvalId: 'apr-fast',
            sessionId: 'sess-1',
            turnId: 'turn-2',
            toolCallId: 'tc-1',
            toolName: 'bash',
            inputJson: '{}',
            reason: 'urgent',
            supportsRewrite: false,
            createdUnixMs: '1700000020000',
          },
        },
      }),
    );

    expect(flushes).toHaveLength(1);
    expect(flushes[0]).toHaveLength(2);
    expect(flushes[0][0].textDelta?.delta).toBe('part1-part2');
    expect(flushes[0][1].event).toBe('approvalRequested');
    batcher.dispose();
  });

  it('groups sessions by project workspaceRoot with pending approval counts', () => {
    const groups = groupSessionsByProject(
      [
        makeSessionSummary({
          sessionId: 's1',
          workspaceRoot: '/work/ZephyrDesktop',
          updatedUnixMs: '100',
        }),
        makeSessionSummary({
          sessionId: 's2',
          workspaceRoot: '/work/ZephyrDesktop',
          updatedUnixMs: '300',
        }),
        makeSessionSummary({
          sessionId: 's3',
          workspaceRoot: '/work/ZephyrDaemon',
          updatedUnixMs: '200',
        }),
      ],
      { s2: 1 },
    );

    expect(groups).toHaveLength(2);
    expect(groups[0].projectName).toBe('ZephyrDesktop');
    expect(groups[0].sessionCount).toBe(2);
    expect(groups[0].pendingApprovalCount).toBe(1);
    expect(groups[0].sessions[0].sessionId).toBe('s2');
    expect(groups[1].projectName).toBe('ZephyrDaemon');
  });
});
