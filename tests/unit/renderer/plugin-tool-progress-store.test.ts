// @vitest-environment node
/**
 * `design/0097` / `plan/0102` Wave 3A：开放插件实时进度回调归一化、独立瞬时 Store 与会话原子清理单测。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mergeToolInvocationMeta,
  normalizeToolInvocationMeta,
  type CallbackFrame__Output,
  type GetSessionSnapshotResponse__Output,
} from '@shared/types/index';
import { normalizeCallbackFrame } from '@/platform/web/streams';
import {
  selectPluginToolProgress,
  usePluginToolProgressStore,
} from '@/stores/plugin-tool-progress.store';
import { useSessionStore } from '@/stores/session.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

function makeProgressFrame(
  overrides: {
    nodeId?: string;
    sessionId?: string;
    turnId?: string;
    executionId?: string;
    toolCallId?: string;
    seq?: string;
    phase?: string;
    headline?: string;
    detailText?: string;
    percent?: number;
    ttlMs?: number;
    spinning?: boolean;
  } = {},
): CallbackFrame__Output & { readonly nodeId?: string } {
  const normalized = normalizeCallbackFrame({
    callback_id: '101',
    timestamp_unix_ms: '1700000001000',
    session_id: overrides.sessionId ?? 'sess-1',
    turn_id: overrides.turnId ?? 'turn-1',
    topic: 3,
    plugin_tool_progress: {
      execution_id: overrides.executionId ?? 'nt_exec_1',
      tool_call_id: overrides.toolCallId ?? 'tc-1',
      plugin_id: 'verdor-github',
      plugin_display_name: 'GitHub',
      tool_name: 'get_pr_checks',
      seq: overrides.seq ?? '1',
      phase: overrides.phase ?? 'NATIVE_TOOL_PHASE_RUNNING',
      headline: overrides.headline ?? '正在查询检查状态',
      detail_text: overrides.detailText ?? '共 12 项检查',
      icon: 'shield-check',
      tone: 'primary',
      ...(overrides.percent !== undefined ? { percent: overrides.percent } : {}),
      current_step: 1,
      total_steps: 2,
      badges: [{ label: '10 通过', tone: 'done' }],
      steps: [
        { id: 's1', label: '定位最新提交', status: 3, detail: 'abc1234' },
        { id: 's2', label: '拉取检查列表', status: 2, detail: '' },
      ],
      ttl_ms: overrides.ttlMs ?? 15_000,
      ...(overrides.spinning !== undefined ? { spinning: overrides.spinning } : {}),
    },
  });
  return {
    ...normalized,
    ...(overrides.nodeId !== undefined ? { nodeId: overrides.nodeId } : {}),
  };
}

describe('Web SPA normalizeCallbackFrame & mergeToolInvocationMeta 插件协议对齐', () => {
  it('归一化 snake_case plugin_tool_progress、数字枚举并准确区分 percent=0 与未设 percent', () => {
    const withZero = makeProgressFrame({ percent: 0 });
    expect(withZero.topic).toBe('CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS');
    expect(withZero.payload).toBe('pluginToolProgress');
    expect(withZero.pluginToolProgress).toMatchObject({
      executionId: 'nt_exec_1',
      toolCallId: 'tc-1',
      pluginId: 'verdor-github',
      seq: '1',
      phase: 'NATIVE_TOOL_PHASE_RUNNING',
      percent: 0,
      _percent: 'percent',
      currentStep: 1,
      totalSteps: 2,
    });
    expect(withZero.pluginToolProgress?.steps[0]?.status).toBe('PLUGIN_TOOL_STEP_STATUS_DONE');
    expect(withZero.pluginToolProgress?.steps[1]?.status).toBe('PLUGIN_TOOL_STEP_STATUS_RUNNING');

    const withoutPercent = makeProgressFrame({ percent: undefined });
    expect(withoutPercent.pluginToolProgress?.percent).toBeUndefined();
    expect(withoutPercent.pluginToolProgress?._percent).toBeUndefined();
    expect(withoutPercent.pluginToolProgress?.spinning).toBeUndefined();
    expect(withoutPercent.pluginToolProgress?._spinning).toBeUndefined();

    const withSpinFalse = makeProgressFrame({ spinning: false });
    expect(withSpinFalse.pluginToolProgress?.spinning).toBe(false);
    expect(withSpinFalse.pluginToolProgress?._spinning).toBe('spinning');

    const withSpinTrue = makeProgressFrame({ spinning: true });
    expect(withSpinTrue.pluginToolProgress?.spinning).toBe(true);
    expect(withSpinTrue.pluginToolProgress?._spinning).toBe('spinning');
  });

  it('mergeToolInvocationMeta 对 plugin 执行字段级无损合并，避免 ToolCallCompleted 抹除卡片字段', () => {
    const rich = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      canonical_name: 'plugin__verdor-github__get_pr_checks',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      native_execution_id: 'nt_exec_9',
      plugin: {
        plugin_id: 'verdor-github',
        plugin_display_name: 'GitHub',
        tool_name: 'get_pr_checks',
        title: '已检查 PR #251 流水线',
        subtitle: 'VerdorAI/VerdorDaemon',
        icon: 'shield-check',
        tone: 'done',
        badges: [{ label: '10 通过', tone: 'done' }],
        fields: [{ label: '提交', value: '8a96102', monospace: true }],
        actions: [
          {
            id: 'open-pr',
            label: '查看详情',
            kind: 1,
            target_id: 'pr-VerdorAI/VerdorDaemon#251',
          },
        ],
        compact_sdui_title: '失败项列表',
        compact_sdui_json: '[{"id":"t1","kind":"text","text":"All green"}]',
        has_live_progress: true,
        card_schema_version: 1,
      },
    })!;
    const bareCompleted = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      canonical_name: 'plugin__verdor-github__get_pr_checks',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github',
        tool_name: 'get_pr_checks',
      },
    })!;

    const merged = mergeToolInvocationMeta(rich, bareCompleted);
    expect(merged?.plugin).toMatchObject({
      pluginDisplayName: 'GitHub',
      title: '已检查 PR #251 流水线',
      subtitle: 'VerdorAI/VerdorDaemon',
      icon: 'shield-check',
      tone: 'done',
      compactSduiTitle: '失败项列表',
      hasLiveProgress: true,
      cardSchemaVersion: 1,
    });
    expect(merged?.plugin?.badges).toHaveLength(1);
    expect(merged?.plugin?.fields).toHaveLength(1);
    expect(merged?.plugin?.actions).toHaveLength(1);
  });
});

describe('usePluginToolProgressStore · BigInt 防乱序、双索引、多机隔离与 TTL 清理', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePluginToolProgressStore.getState().reset();
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    usePluginToolProgressStore.getState().reset();
    useSessionStore.getState().reset();
    vi.useRealTimers();
  });

  it('使用 BigInt(incomingSeq) <= BigInt(currentSeq) 严格防乱序（含 > MAX_SAFE_INTEGER 与多位数序号）', () => {
    const store = usePluginToolProgressStore.getState();

    // 字符串字典序下 "10" < "2"，必须走 BigInt 数值比较
    expect(store.ingestCallbackFrame(makeProgressFrame({ seq: '2', headline: 'Step 2' }), 1_000)).toBe(true);
    expect(store.ingestCallbackFrame(makeProgressFrame({ seq: '10', headline: 'Step 10' }), 1_100)).toBe(true);
    expect(store.ingestCallbackFrame(makeProgressFrame({ seq: '9', headline: 'Stale 9' }), 1_200)).toBe(false);
    expect(store.ingestCallbackFrame(makeProgressFrame({ seq: '10', headline: 'Dup 10' }), 1_300)).toBe(false);

    // 超过 Number.MAX_SAFE_INTEGER (9007199254740991) 的 uint64 序号精度零丢失
    expect(
      store.ingestCallbackFrame(
        makeProgressFrame({ seq: '9007199254740993', headline: 'Big 993' }),
        1_400,
      ),
    ).toBe(true);
    expect(
      store.ingestCallbackFrame(
        makeProgressFrame({ seq: '9007199254740992', headline: 'Stale 992' }),
        1_500,
      ),
    ).toBe(false);

    const entry = selectPluginToolProgress(usePluginToolProgressStore.getState(), {
      nodeId: 'default',
      sessionId: 'sess-1',
      executionId: 'nt_exec_1',
    });
    expect(entry?.progress.headline).toBe('Big 993');
    expect(entry?.progress.seq).toBe('9007199254740993');
  });

  it('支持 executionId 与 toolCallId 双索引检索及双向原子清除', () => {
    const store = usePluginToolProgressStore.getState();
    store.ingestCallbackFrame(
      makeProgressFrame({ nodeId: 'node-a', sessionId: 'sess-1', executionId: 'exec-7', toolCallId: 'tc-7', seq: '1' }),
      2_000,
    );

    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-a',
        sessionId: 'sess-1',
        toolCallId: 'tc-7',
      })?.executionId,
    ).toBe('exec-7');

    // 仅凭 toolCallId 清除时，主键与辅索引同时清理干净
    store.clearExecution({ nodeId: 'node-a', sessionId: 'sess-1', toolCallId: 'tc-7' });
    expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);
    expect(Object.keys(usePluginToolProgressStore.getState().executionKeyByToolCallKey)).toHaveLength(0);
  });

  it('严格按 nodeId 多机隔离，clearNode 仅清理断连节点，并按 ttlMs 自动过期回收', () => {
    const store = usePluginToolProgressStore.getState();
    store.ingestCallbackFrame(
      makeProgressFrame({ nodeId: 'node-a', sessionId: 'sess-shared', executionId: 'exec-1', toolCallId: 'tc-1', ttlMs: 3_000 }),
      10_000,
    );
    store.ingestCallbackFrame(
      makeProgressFrame({ nodeId: 'node-b', sessionId: 'sess-shared', executionId: 'exec-1', toolCallId: 'tc-1', ttlMs: 10_000 }),
      10_000,
    );

    store.clearNode('node-a');
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-a',
        sessionId: 'sess-shared',
        executionId: 'exec-1',
      }),
    ).toBeNull();
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-b',
        sessionId: 'sess-shared',
        executionId: 'exec-1',
      }),
    ).not.toBeNull();

    // 推进至超过 node-b 的 10_000ms ttl，定时器自动清理
    vi.advanceTimersByTime(10_000);
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-b',
        sessionId: 'sess-shared',
        executionId: 'exec-1',
      }),
    ).toBeNull();
  });

  it('session.store 在终态 nativeToolUpdated / toolCallCompleted / turnSettled / turnAborted / sessionRolledBack / applySnapshotRefresh 原子清除进度', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-1',
      activeSessionKey: { nodeId: 'node-1', sessionId: 'sess-1' },
    });

    const seed = (execId: string, tcId: string) =>
      usePluginToolProgressStore.getState().ingestCallbackFrame(
        makeProgressFrame({ nodeId: 'node-1', sessionId: 'sess-1', executionId: execId, toolCallId: tcId, seq: '1' }),
      );

    // 1. toolCallCompleted 清除对应工具
    seed('exec-complete', 'tc-complete');
    useSessionStore.getState().applyBatchedFrames([
      makeFrame({
        sessionId: 'sess-1',
        seq: '2',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-complete',
          toolName: 'plugin__verdor-github__get_pr_checks',
          output: 'ok',
          durationMs: '120',
          isError: false,
          subagentId: '',
          linkedSubagentId: '',
          toolMeta: null,
        },
      }),
    ]);
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-1',
        sessionId: 'sess-1',
        executionId: 'exec-complete',
      }),
    ).toBeNull();

    // 2. 终态 nativeToolUpdated 清除，非终态 RUNNING 不清除
    seed('exec-nt', 'tc-nt');
    useSessionStore.getState().applyBatchedFrames([
      makeFrame({
        sessionId: 'sess-1',
        seq: '3',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: 'tc-nt',
          nativeExecutionId: 'exec-nt',
          subagentId: '',
          toolMeta: normalizeToolInvocationMeta({
            origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
            phase: 'NATIVE_TOOL_PHASE_RUNNING',
            native_execution_id: 'exec-nt',
            plugin: { plugin_id: 'verdor-github', tool_name: 'get_pr_checks' },
          })!,
        },
      }),
    ]);
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-1',
        sessionId: 'sess-1',
        executionId: 'exec-nt',
      }),
    ).not.toBeNull();

    useSessionStore.getState().applyBatchedFrames([
      makeFrame({
        sessionId: 'sess-1',
        seq: '4',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: 'tc-nt',
          nativeExecutionId: 'exec-nt',
          subagentId: '',
          toolMeta: normalizeToolInvocationMeta({
            origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
            phase: 'NATIVE_TOOL_PHASE_FAILED',
            native_execution_id: 'exec-nt',
            plugin: { plugin_id: 'verdor-github', tool_name: 'get_pr_checks' },
          })!,
        },
      }),
    ]);
    expect(
      selectPluginToolProgress(usePluginToolProgressStore.getState(), {
        nodeId: 'node-1',
        sessionId: 'sess-1',
        executionId: 'exec-nt',
      }),
    ).toBeNull();

    // 3. turnSettled / turnAborted / sessionRolledBack 整会话清除
    for (const eventKind of ['turnSettled', 'turnAborted', 'sessionRolledBack'] as const) {
      seed(`exec-${eventKind}`, `tc-${eventKind}`);
      useSessionStore.getState().applyBatchedFrames([
        makeFrame({ sessionId: 'sess-1', seq: '10', event: eventKind }),
      ]);
      expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);
    }

    // 4. applySnapshotRefresh 整会话清除
    seed('exec-snap', 'tc-snap');
    const emptySnapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
      session: makeSessionSummary({ sessionId: 'sess-1', latestSeq: '20' }),
      latestSeq: '20',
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
      sessionTasks: [],
      latestContextWindow: null,
      messages: [],
      recentEvents: [],
    };
    useSessionStore.getState().applySnapshotRefresh({
      nodeId: 'node-1',
      sessionId: 'sess-1',
      reason: 'reconnect',
      snapshot: emptySnapshot,
    });
    expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);
  });
});
