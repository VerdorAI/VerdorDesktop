import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeSessionSummary,
  normalizeSessionTagDefinition,
  type GetSessionSnapshotResponse__Output,
  type SessionServerFrame__Output,
} from '@shared/types/index';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { applySessionFrames, hydrateSessionSnapshot } from '@/entities/timeline';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';

beforeEach(() => {
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useConnectionStore.getState().reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WIP-08 / WIP-09 · 跨回合活跃外部子代理保护与并行多子代理分片/耗时', () => {
  it('[WIP-08 & WIP-09] 空闲主会话保留权威活跃子代理，且同 parentToolCallId 并行多分片不坍缩并计算已完成耗时', () => {
    const baseSession = normalizeSessionSummary({
      sessionId: 'sess-sub',
      title: '主会话',
      workspaceRoot: '/repo',
      effectiveCwd: '/repo',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      latestSeq: '50',
      turnStatus: 'TURN_STATUS_COMPLETED',
      createdUnixMs: '1765000000000',
      updatedUnixMs: '1765000050000',
    });

    const snapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      session: baseSession,
      latestSeq: '50',
      hasMoreMessages: false,
      oldestMessageSeq: '1',
      pendingApprovals: [],
      recap: null,
      recapStatus: null,
      availableCommands: [],
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
      runtimeState: null,
      composerDraft: null,
      rightSideState: null,
      plans: [],
      sessionTasks: [], latestContextWindow: null,
      messages: [],
      externalSubagents: [
        {
          subagentId: 'sub-live-bg',
          parentSubagentId: '',
          parentToolCallId: 'tc-bg',
          recognitionTier: 'L1',
          title: '后台巡检代理',
          description: '仍在跨回合运行',
          state: 'running',
          canCancel: true,
          cwd: '/repo',
          updatedUnixMs: '1765000040000',
          modelId: '',
          modelProvider: '',
        },
      ],
      recentEvents: [
        {
          sessionId: 'sess-sub',
          turnId: 'turn-old',
          seq: '10',
          timestampUnixMs: '1765000015000',
          event: 'subagentUpdated',
          subagentUpdated: {
            subagent: {
              subagentId: 'sub-stale-replay',
              parentSubagentId: '',
              parentToolCallId: 'tc-old',
              recognitionTier: 'L1',
              title: '历史残留代理',
              description: '',
              state: 'running',
              canCancel: true,
              cwd: '/repo',
              updatedUnixMs: '1765000015000',
              modelId: '',
              modelProvider: '',
            },
          },
        },
      ],
    };

    const hydrated = hydrateSessionSnapshot(snapshot);
    const liveBg = hydrated.externalSubagents.find((s) => s.subagentId === 'sub-live-bg');
    const staleReplay = hydrated.externalSubagents.find((s) => s.subagentId === 'sub-stale-replay');
    expect(liveBg?.state).toBe('running');
    expect(liveBg?.canCancel).toBe(true);
    expect(staleReplay?.state).toBe('unknown');
    expect(staleReplay?.canCancel).toBe(false);

    // 并行多实例分片（同 parentToolCallId = 'tc-swarm'）流式增量不坍缩，且结算后耗时为 12s 而非 0s
    const frames: SessionServerFrame__Output[] = [
      {
        sessionId: 'sess-sub',
        turnId: 'turn-2',
        seq: '51',
        timestampUnixMs: '1765000100000',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'agy-subagent:tc-swarm:1',
            parentSubagentId: '',
            parentToolCallId: 'tc-swarm',
            recognitionTier: 'L1',
            title: 'Worker 1',
            description: 'running',
            state: 'running',
            canCancel: true,
            cwd: '/repo',
            updatedUnixMs: '1765000100000',
            modelId: '',
            modelProvider: '',
          },
        },
      },
      {
        sessionId: 'sess-sub',
        turnId: 'turn-2',
        seq: '52',
        timestampUnixMs: '1765000102000',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'agy-subagent:tc-swarm:2',
            parentSubagentId: '',
            parentToolCallId: 'tc-swarm',
            recognitionTier: 'L1',
            title: 'Worker 2',
            description: 'running',
            state: 'running',
            canCancel: true,
            cwd: '/repo',
            updatedUnixMs: '1765000102000',
            modelId: '',
            modelProvider: '',
          },
        },
      },
      {
        sessionId: 'sess-sub',
        turnId: 'turn-2',
        seq: '53',
        timestampUnixMs: '1765000105000',
        event: 'subagentMessage',
        subagentMessage: {
          messageId: 'msg-w1',
          senderSubagentId: 'agy-subagent:tc-swarm:1',
          recipientSubagentId: '',
          content: 'worker-1 progress',
          isChunk: false,
        },
      },
      {
        sessionId: 'sess-sub',
        turnId: 'turn-2',
        seq: '54',
        timestampUnixMs: '1765000106000',
        event: 'subagentMessage',
        subagentMessage: {
          messageId: 'msg-w2',
          senderSubagentId: 'agy-subagent:tc-swarm:2',
          recipientSubagentId: '',
          content: 'worker-2 progress',
          isChunk: false,
        },
      },
      {
        sessionId: 'sess-sub',
        turnId: 'turn-2',
        seq: '55',
        timestampUnixMs: '1765000112000',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'agy-subagent:tc-swarm:1',
            parentSubagentId: '',
            parentToolCallId: 'tc-swarm',
            recognitionTier: 'L1',
            title: 'Worker 1',
            description: 'done',
            state: 'completed',
            canCancel: false,
            cwd: '/repo',
            updatedUnixMs: '1765000112000',
            modelId: '',
            modelProvider: '',
          },
        },
      },
    ];
    const nextView = applySessionFrames(hydrated, frames);
    const shard1 = nextView.externalSubagents.find((s) => s.subagentId === 'agy-subagent:tc-swarm:1');
    const shard2 = nextView.externalSubagents.find((s) => s.subagentId === 'agy-subagent:tc-swarm:2');
    expect(shard1).toBeDefined();
    expect(shard2).toBeDefined();
    expect(shard1?.updatedUnixMs).toBe(1765000112000);
    expect(shard2?.createdUnixMs).toBe(1765000102000);
    expect(shard2?.updatedUnixMs).toBe(1765000106000);

    const overview = selectLiveOverviewSnapshot({
      sessions: [baseSession],
      view: nextView,
      tasks: [],
      gitStatus: null,
      now: 1765000120000,
    });
    const settledShard1 = overview.agentsAndWatchers.subAgents.find(
      (entry) => entry.subagentId === 'agy-subagent:tc-swarm:1',
    );
    expect(settledShard1?.status).toBe('done');
    expect(settledShard1?.elapsedLabel).toBe('12s');
  });
});

describe('WIP-10 / DSK-06 · 多节点会话分桶同步与 tagDefinitionsByNode 隔离', () => {
  it('[WIP-10 & DSK-06] 单节点 viewScope 过滤下仍同步后台分桶，且标签按节点隔离并校验会话归属与刷新项目库', async () => {
    const sessA = normalizeSessionSummary({
      sessionId: 'sess-a',
      title: '设备 A 对话',
      tags: [{ tagId: 'shared-tag', name: '后端', origin: 'TAG_ORIGIN_USER' }],
    });
    const sessB = normalizeSessionSummary({
      sessionId: 'sess-b',
      title: '设备 B 对话',
      tags: [{ tagId: 'shared-tag', name: '后端', origin: 'TAG_ORIGIN_USER' }],
    });

    const listReposSpy = vi.fn(async () => []);
    const nodeClients: Record<string, Record<string, unknown>> = {
      'node-a': {
        listTagDefinitions: vi.fn(async () => [
          normalizeSessionTagDefinition({ tagId: 'tag-a', name: '标签A' }),
        ]),
        project: { listRegisteredRepos: listReposSpy },
      },
      'node-b': {
        listTagDefinitions: vi.fn(async () => [
          normalizeSessionTagDefinition({ tagId: 'shared-tag', name: '标签B' }),
        ]),
        deleteTagDefinition: vi.fn(async () => {}),
        project: { listRegisteredRepos: listReposSpy },
      },
    };
    setVerdorClientForTests({
      forNode: (nid: string) => nodeClients[nid],
    } as never);

    useConnectionStore.setState({
      focusedNodeId: 'node-a',
      activeNodeId: 'node-a',
      viewScope: 'node-a',
      devices: [
        { deviceId: 'node-a', status: 'connected' } as never,
        { deviceId: 'node-b', status: 'connected' } as never,
      ],
    });
    useSessionStore.setState({
      sessions: [sessA],
      sessionsByNode: { 'node-a': [sessA], 'node-b': [sessB] },
      nodeIdBySessionId: { 'sess-a': 'node-a', 'sess-b': 'node-b' },
      activeSessionId: 'sess-a',
      activeSessionKey: { nodeId: 'node-a', sessionId: 'sess-a' },
      view: { ...useSessionStore.getState().view, session: sessA },
    });

    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-b',
      clientCmdId: 'cmd-node-b-1',
      prompt: '跨节点后台提问',
    });
    expect(useSessionStore.getState().sessionsByNode['node-b']?.[0]?.turnStatus).toBe(
      'TURN_STATUS_RUNNING',
    );

    await useSessionStore.getState().loadTagDefinitions('node-a');
    await useSessionStore.getState().loadTagDefinitions('node-b');
    expect(useSessionStore.getState().tagDefinitions.map((t) => t.tagId)).toEqual(['tag-a']);
    expect(useSessionStore.getState().tagDefinitionsByNode['node-b']?.map((t) => t.tagId)).toEqual([
      'shared-tag',
    ]);

    await useSessionStore.getState().deleteTagDefinition('shared-tag', 'node-b');
    expect(useSessionStore.getState().sessions[0]?.tags?.map((t) => t.tagId)).toEqual(['shared-tag']);
    expect(useSessionStore.getState().view.session?.tags?.map((t) => t.tagId)).toEqual(['shared-tag']);
    expect(useSessionStore.getState().sessionsByNode['node-b']?.[0]?.tags).toEqual([]);
    expect(listReposSpy).toHaveBeenCalled();

    useSessionStore.getState().projectNode('node-b');
    expect(useSessionStore.getState().tagDefinitions).toEqual([]);
  });
});
