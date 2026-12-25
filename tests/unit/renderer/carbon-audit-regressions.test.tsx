import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import type { ArtifactSummaryDto } from '@shared/types/artifact';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview/selectors';
import { classifyActivityStep } from '@/entities/timeline/classifier';
import { applySessionFrame } from '@/entities/timeline/reducer';
import {
  createEmptySessionViewState,
  makeOptimisticTurnId,
  type SessionViewState,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/types';
import { findPendingTurnAskQuestion, hasPendingAskQuestionDecision } from '@/features/approval/askQuestion';
import { resolveEffectivePromptSuggestion } from '@/features/composer/promptSuggestion';
import { hasPendingTimelineDecision } from '@/features/sidebar/projectTreeHelpers';
import { useSessionStore } from '@/stores/session.store';

function makeToolItem(overrides: Partial<ToolCallTimelineItem>): ToolCallTimelineItem {
  return {
    id: overrides.id ?? 'tool-1',
    kind: 'tool_call',
    turnId: overrides.turnId ?? 'turn-1',
    toolCallId: overrides.toolCallId ?? 'tc-1',
    toolName: overrides.toolName ?? 'verdor_artifact_create',
    inputJson: overrides.inputJson ?? '{}',
    output: overrides.output ?? '{}',
    isError: overrides.isError ?? false,
    status: overrides.status ?? 'completed',
    timestampUnixMs: overrides.timestampUnixMs ?? 1_700_000_000_000,
    activity: overrides.activity ?? {
      verb: 'exec',
      verbLabel: { active: '执行中', done: '已执行' },
      target: 'tool',
    },
    ...overrides,
  };
}

function makeArtifactSummary(overrides: Partial<ArtifactSummaryDto>): ArtifactSummaryDto {
  return {
    artifactId: overrides.artifactId ?? 'art-1',
    daemonId: overrides.daemonId ?? 'daemon-1',
    projectId: overrides.projectId ?? '',
    creatorSessionId: 'sess-1',
    latestSessionId: 'sess-1',
    title: overrides.title ?? '方案文档',
    typeName: overrides.typeName ?? 'document',
    providerPluginId: overrides.providerPluginId ?? '',
    headVersion: overrides.headVersion ?? 1,
    seenVersion: overrides.seenVersion ?? 1,
    linkedMountId: overrides.linkedMountId ?? '',
    linkedRelativePath: overrides.linkedRelativePath ?? 'docs/plan.md',
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_001_000,
    deletedUnixMs: overrides.deletedUnixMs ?? 0,
    openCommentCount: overrides.openCommentCount ?? 0,
    unsentCommentCount: overrides.unsentCommentCount ?? 0,
    activeHold: overrides.activeHold ?? null,
    ...overrides,
  };
}

function makeAskTurn(status: TimelineTurn['status'], toolCallId = 'tc-ask-1'): TimelineTurn {
  const inputJson = JSON.stringify({
    questions: [{ question: '是否继续？', options: ['继续', '取消'] }],
  });
  return {
    turnId: 'turn-ask-1',
    status,
    startedUnixMs: 1_700_000_000_000,
    items: [
      makeToolItem({
        id: `tool-${toolCallId}`,
        turnId: 'turn-ask-1',
        toolCallId,
        toolName: 'ask_question',
        inputJson,
        output: 'Waiting for user input',
        status: 'completed',
      }),
    ],
  };
}

describe('Carbon 审校综合回归测试', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  it('DeliverablesCard 严格过滤 running/conflict 产物、已擦除历史产物与 Windows 绝对路径', () => {
    const view: SessionViewState = {
      ...createEmptySessionViewState(),
      items: [
        makeToolItem({
          id: 'tool-running',
          turnId: 'turn-2',
          toolCallId: 'tc-running',
          status: 'running',
          output: JSON.stringify({ artifact: { artifact_id: 'art-running', title: '未完成', type_name: 'document' } }),
        }),
        makeToolItem({
          id: 'tool-conflict',
          turnId: 'turn-2',
          toolCallId: 'tc-conflict',
          status: 'completed',
          output: JSON.stringify({ conflict: true, artifact_id: 'art-conflict', title: '冲突更新' }),
        }),
        makeToolItem({
          id: 'tool-erased',
          turnId: 'turn-1',
          toolCallId: 'tc-erased',
          status: 'completed',
          output: JSON.stringify({ artifact: { artifact_id: 'art-erased', title: '已永久擦除', type_name: 'document' } }),
        }),
        makeToolItem({
          id: 'tool-win',
          turnId: 'turn-2',
          toolCallId: 'tc-win',
          status: 'completed',
          inputJson: JSON.stringify({ source_path: 'C:\\Users\\dev\\secret\\report.md' }),
          output: JSON.stringify({ artifact: { artifact_id: 'art-win', title: '分析报告', type_name: 'document' } }),
        }),
      ],
      activeTurnId: 'turn-2',
      activeTurn: { turnId: 'turn-2', status: 'running', startedUnixMs: 1_700_000_002_000, items: [] },
    };

    const snap = selectLiveOverviewSnapshot({
      view,
      sessionArtifacts: [makeArtifactSummary({ artifactId: 'art-live', title: '在线产物' })],
      sessionArtifactsHydrated: true,
      now: 1_700_000_010_000,
    });

    const ids = snap.deliverables.map((d) => d.artifactId);
    expect(ids).toContain('art-live');
    expect(ids).toContain('art-win');
    expect(ids).not.toContain('art-running');
    expect(ids).not.toContain('art-conflict');
    expect(ids).not.toContain('art-erased');
    const winItem = snap.deliverables.find((d) => d.artifactId === 'art-win');
    expect(winItem?.relativePath).toBe('');
  });

  it('PromptSuggestion 在回退至 0 轮（lastCommittedTurnId 为空）时不展示旧轮次预测与回顾', () => {
    expect(
      resolveEffectivePromptSuggestion({
        mode: 'chat',
        lastCommittedTurnId: '',
        nativeSuggestion: '旧轮次原生预测',
        nativeTurnId: 'turn-1',
        recap: { throughTurnId: 'turn-1', nextActions: ['旧轮次回顾建议'] },
      }),
    ).toBeNull();
  });

  it('turnAborted 清零决策等待态且已中止轮次不再弹出 AskQuestion', () => {
    const askTurn = makeAskTurn('running');
    const initial: SessionViewState = {
      ...createEmptySessionViewState(),
      session: {
        sessionId: 'sess-abort',
        waitingForDecision: true,
      } as SessionViewState['session'],
      activeTurnId: 'turn-ask-1',
      activeTurn: askTurn,
      turnStatus: 'TURN_STATUS_RUNNING',
      runtimeState: {
        revision: '1',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-ask-1',
      } as SessionViewState['runtimeState'],
    };

    const abortedFrame: SessionServerFrame__Output = {
      sessionId: 'sess-abort',
      seq: '2',
      timestampUnixMs: '1700000005000',
      turnId: 'turn-ask-1',
      event: 'turnAborted',
      turnAborted: { clientCmdId: 'cmd-1', clientId: 'c1', reason: 'user_stop' },
    } as SessionServerFrame__Output;

    const next = applySessionFrame(initial, abortedFrame);
    expect(next.session?.waitingForDecision).toBe(false);
    expect(next.runtimeState?.waitingForDecision).toBe(false);
    expect(next.runtimeState?.waitingDecisionTurnId).toBe('');
    expect(findPendingTurnAskQuestion(next.committedTurns, next.activeTurn)).toBeNull();
    expect(hasPendingAskQuestionDecision(next.committedTurns, next.activeTurn)).toBe(false);
  });

  it('runtimeStateChanged 在本地乐观用户轮次在途期间不会把已清零的 waitingForDecision 覆写回 true', () => {
    const initial: SessionViewState = {
      ...createEmptySessionViewState(),
      session: {
        sessionId: 'sess-opt',
        waitingForDecision: false,
      } as SessionViewState['session'],
      activeTurnId: makeOptimisticTurnId('cmd-1'),
      activeTurn: {
        turnId: makeOptimisticTurnId('cmd-1'),
        status: 'running',
        startedUnixMs: 1_700_000_001_000,
        items: [],
      },
      turnStatus: 'TURN_STATUS_RUNNING',
      runtimeState: {
        revision: '1',
        waitingForDecision: false,
        waitingDecisionTurnId: '',
      } as SessionViewState['runtimeState'],
    };

    const staleRuntimeFrame: SessionServerFrame__Output = {
      sessionId: 'sess-opt',
      seq: '0',
      timestampUnixMs: '1700000002000',
      turnId: '',
      event: 'runtimeStateChanged',
      runtimeStateChanged: {
        runtimeState: {
          revision: '2',
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          waitingForDecision: true,
          waitingDecisionTurnId: 'turn-ask-prev',
        },
      },
    } as SessionServerFrame__Output;

    const next = applySessionFrame(initial, staleRuntimeFrame);
    expect(next.runtimeState?.waitingForDecision).toBe(false);
    expect(next.session?.waitingForDecision).toBe(false);
  });

  it('AskQuestion 已提交与排队状态提升至 SessionStore，跨会话保持并在 queueUpdated rejected 时恢复', () => {
    const store = useSessionStore.getState();
    const askTurn = makeAskTurn('completed', 'tc-q-store');
    useSessionStore.setState({
      activeSessionId: 'sess-q',
      committedTurns: [askTurn],
      view: {
        ...createEmptySessionViewState(),
        session: { sessionId: 'sess-q', waitingForDecision: true } as SessionViewState['session'],
        committedTurns: [askTurn],
        runtimeState: {
          revision: '1',
          waitingForDecision: true,
          waitingDecisionTurnId: 'turn-ask-1',
        } as SessionViewState['runtimeState'],
      },
    });

    store.markQuestionReplySubmitted('sess-q', 'tc-q-store');
    store.trackQueuedQuestionReply('sess-q', 'deliv-1', 'tc-q-store');
    expect(useSessionStore.getState().submittedQuestionToolIdsBySession['sess-q']).toEqual(['tc-q-store']);
    expect(
      hasPendingTimelineDecision(
        useSessionStore.getState().view.committedTurns,
        null,
        [],
        useSessionStore.getState().view.runtimeState,
        { submittedQuestionIds: useSessionStore.getState().submittedQuestionToolIdsBySession['sess-q'] },
      ),
    ).toBe(false);

    // 模拟后端 queueUpdated 拒收该排队回答，Store 自动释放已提交标记并恢复待决策态
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-q',
        seq: '5',
        timestampUnixMs: '1700000009000',
        turnId: '',
        event: 'queueUpdated',
        queueUpdated: {
          deliveryId: 'deliv-1',
          deliveryState: 'rejected',
          steering: [],
          followUp: [],
        },
      } as unknown as SessionServerFrame__Output,
    ]);
    expect(useSessionStore.getState().submittedQuestionToolIdsBySession['sess-q']).toBeUndefined();
    expect(useSessionStore.getState().pendingDecisionBySession['sess-q']).toBe(1);
  });

  it('git-event-parser 过滤管道与重定向词元、剥离 refspec 且失败推送不伪造成功条目', () => {
    const piped = classifyActivityStep(
      'run_command',
      JSON.stringify({ command: 'git push origin HEAD:main 2>&1 | tee push.log' }),
      'To github.com:org/demo.git\n   1111111..2222222  HEAD -> main',
    );
    expect(piped.git?.kind).toBe('git_push');
    if (piped.git?.kind === 'git_push') {
      expect(piped.git.push.remote).toBe('origin');
      expect(piped.git.push.branch).toBe('main');
    }

    const failedMultiPush = classifyActivityStep(
      'run_command',
      JSON.stringify({ command: 'git -C repoA push origin main && git -C repoB push origin main' }),
      'fatal: authentication failed for repoA',
      null,
      { isError: true },
    );
    expect(failedMultiPush.git?.kind).toBe('git_push');
    if (failedMultiPush.git?.kind === 'git_push') {
      expect(failedMultiPush.git.push.entries).toBeUndefined();
    }

    const streamingMultiPush = classifyActivityStep(
      'run_command',
      JSON.stringify({ command: 'git -C repoA push origin main && git -C repoB push origin main' }),
      [
        'Enumerating objects: 5, done.',
        'Writing objects: 100% (5/5), done.',
        'To github.com:org/repoA.git',
        '   aaaaaaa..bbbbbbb  main -> main',
        'Enumerating objects: 10, done.',
        'Counting objects: 100% (10/10), done.',
        'Writing objects: 40% (4/10)',
      ].join('\n'),
    );
    expect(streamingMultiPush.git?.kind).toBe('git_push');
    if (streamingMultiPush.git?.kind === 'git_push') {
      expect(streamingMultiPush.git.push.overallPercent).toBeLessThan(100);
    }

    const crossRepoCommitPush = classifyActivityStep(
      'run_command',
      JSON.stringify({
        command:
          'git -C repoA commit -m "feat: a" && git -C repoB push origin main && git -C repoB commit -m "feat: b"',
      }),
      [
        '[main a1b2c3d] feat: a',
        ' 1 file changed, 2 insertions(+)',
        'To github.com:org/repoB.git',
        '   1111111..2222222  main -> main',
        '[main d4e5f6a] feat: b',
        ' 1 file changed, 3 insertions(+)',
      ].join('\n'),
    );
    expect(crossRepoCommitPush.git?.kind).toBe('git_commit');
    if (crossRepoCommitPush.git?.kind === 'git_commit') {
      expect(crossRepoCommitPush.git.commit.entries?.[0]?.inlinePush).toBeUndefined();
      expect(crossRepoCommitPush.git.commit.inlinePush?.remoteUrl).toBe('github.com:org/repoB.git');
    }
  });
});
