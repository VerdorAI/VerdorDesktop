/**
 * 原生工具 Web 协议流归一化、终态单调锁、快照历史保护与降级识别单测（`plan/0096` Wave 3A）。
 */

import { describe, expect, it } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  ToolInvocationMeta__Output,
} from '@shared/types/index';
import {
  mergeToolInvocationMeta,
  normalizeToolInvocationMeta,
} from '@shared/types/native-tool';
import { normalizeStoredMessage } from '@shared/types/session';
import {
  applySessionFrame,
  createEmptySessionViewState,
  deriveLegacyNativeToolHint,
  hydrateSessionSnapshot,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { storedMessagesToTurns } from '@/entities/timeline/stored-messages';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

function makeBrowserMeta(
  overrides: Record<string, unknown> = {},
): ToolInvocationMeta__Output {
  return normalizeToolInvocationMeta({
    origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
    nativeDomain: 'NATIVE_TOOL_DOMAIN_BROWSER',
    nativeAction: 'navigate',
    canonicalName: 'verdor_browser_navigate',
    serverId: 'verdor-core',
    phase: 'NATIVE_TOOL_PHASE_RUNNING',
    nativeExecutionId: 'exec-b1',
    browser: {
      action: 'BROWSER_TOOL_ACTION_NAVIGATE',
      tabId: 'tab-7',
      displayHost: 'docs.verdor.dev',
      urlSummary: 'https://docs.verdor.dev/guide',
      pageTitle: '使用指南',
      tabCount: 2,
    },
    ...overrides,
  })!;
}

describe('Web SPA ProtoJSON 归一化与 StoredMessage toolMeta 水合', () => {
  it('规范化 snake_case tool_call_started / native_tool_updated / tool_call_completed', () => {
    const started = normalizeSessionServerFrame({
      session_id: 'sess-web',
      seq: 11,
      turn_id: 'turn-1',
      timestamp_unix_ms: '1700000001000',
      tool_call_started: {
        tool_call_id: 'tc-1',
        tool_name: 'call_mcp_tool',
        input_json: '{"ToolName":"verdor_artifact_create"}',
        tool_meta: {
          origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
          native_domain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
          native_action: 'create',
          canonical_name: 'verdor_artifact_create',
          phase: 'NATIVE_TOOL_PHASE_PREPARING',
          native_execution_id: 'exec-art-1',
          artifact: {
            action: 'ARTIFACT_TOOL_ACTION_CREATE',
            artifact_id: '',
            title: '产品方案',
            type_name: 'document',
            version: 0,
            linked_mount_id: 'mnt-1',
            linked_relative_path: 'docs/plan.md',
          },
        },
      },
    });
    expect(started.event).toBe('toolCallStarted');
    expect(started.toolCallStarted?.toolMeta?.detail).toBe('artifact');
    expect(started.toolCallStarted?.toolMeta?.artifact?.title).toBe('产品方案');
    expect(started.toolCallStarted?.toolMeta?.artifact?.version).toBe('0');

    const updated = normalizeSessionServerFrame({
      session_id: 'sess-web',
      seq: 12,
      turn_id: 'turn-1',
      native_tool_updated: {
        tool_call_id: 'tc-1',
        native_execution_id: 'exec-art-1',
        subagent_id: '',
        synthetic: false,
        tool_meta: {
          origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
          native_domain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
          native_action: 'create',
          phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
          artifact: { action: 'ARTIFACT_TOOL_ACTION_CREATE', artifact_id: 'art_123', title: '产品方案', type_name: 'document', version: '1' },
        },
      },
    });
    expect(updated.event).toBe('nativeToolUpdated');
    expect(updated.nativeToolUpdated?.toolMeta?.detail).toBe('artifact');
    expect(updated.nativeToolUpdated?.toolMeta?.artifact?.artifactId).toBe('art_123');
    expect(updated.nativeToolUpdated?.toolMeta?.artifact?.version).toBe('1');

    const completed = normalizeSessionServerFrame({
      session_id: 'sess-web',
      seq: 13,
      turn_id: 'turn-1',
      tool_call_completed: {
        tool_call_id: 'tc-1',
        tool_name: 'call_mcp_tool',
        output: '{}',
        duration_ms: 42,
        is_error: false,
        tool_meta: {
          native_domain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
          phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
          artifact: { action: 'ARTIFACT_TOOL_ACTION_CREATE', artifact_id: 'art_123', version: 1 },
        },
      },
    });
    expect(completed.event).toBe('toolCallCompleted');
    expect(completed.toolCallCompleted?.toolMeta?.artifact?.artifactId).toBe('art_123');
    expect(completed.toolCallCompleted?.durationMs).toBe('42');
  });

  it('normalizeStoredMessage 保留 toolResult.output 并水合合并 toolUse/toolResult toolMeta', () => {
    const rawMsg = normalizeStoredMessage({
      message_id: 'm-1',
      session_id: 'sess-1',
      seq: '4',
      turn_id: 'turn-1',
      role: 'MESSAGE_ROLE_ASSISTANT',
      created_unix_ms: '1700000004000',
      blocks: [
        {
          tool_use: {
            tool_call_id: 'tc-a',
            tool_name: 'call_mcp_tool',
            input_json: '{}',
            tool_meta: {
              origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
              native_domain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
              phase: 'NATIVE_TOOL_PHASE_PREPARING',
              artifact: { action: 'ARTIFACT_TOOL_ACTION_CREATE', title: '接口说明', type_name: 'document' },
            },
          },
        },
        {
          tool_result: {
            tool_call_id: 'tc-a',
            tool_name: 'call_mcp_tool',
            output: '{"ok":true}',
            is_error: false,
            duration_ms: '88',
            tool_meta: {
              origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
              native_domain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
              phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
              artifact: { action: 'ARTIFACT_TOOL_ACTION_CREATE', artifact_id: 'art_final', version: '2' },
            },
          },
        },
      ],
    });

    expect(rawMsg.blocks[1]?.toolResult?.output).toBe('{"ok":true}');
    const { turns } = storedMessagesToTurns([rawMsg], null);
    const tool = turns[0]?.items.find((i): i is ToolCallTimelineItem => i.kind === 'tool_call');
    expect(tool?.output).toBe('{"ok":true}');
    expect(tool?.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_SUCCEEDED');
    expect(tool?.toolMeta?.artifact?.artifactId).toBe('art_final');
    expect(tool?.toolMeta?.artifact?.title).toBe('接口说明');
    expect(tool?.toolMeta?.artifact?.version).toBe('2');
  });
});

describe('终态单调锁、nativeToolUpdated 路由与子代理隔离', () => {
  it('已达终态（SUCCEEDED/FAILED/DENIED/CANCELLED）后晚到非终态更新绝不倒退', () => {
    const settled = makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_SUCCEEDED' });
    const lateRunning = makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_RUNNING' });
    expect(mergeToolInvocationMeta(settled, lateRunning)?.phase).toBe('NATIVE_TOOL_PHASE_SUCCEEDED');

    let state = createEmptySessionViewState();
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '1',
        turnId: 'turn-1',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-b1', toolName: 'verdor_browser_navigate', inputJson: '{}',
          subagentId: '', parentToolCallId: '', linkedSubagentId: '', recognitionTier: '',
          toolMeta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_RUNNING' }),
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        turnId: 'turn-1',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-b1', toolName: 'verdor_browser_navigate', output: 'ok',
          durationMs: '15', isError: false, subagentId: '', linkedSubagentId: '',
          toolMeta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_SUCCEEDED' }),
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        turnId: 'turn-1',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: '', nativeExecutionId: 'exec-b1', subagentId: '',
          toolMeta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN' }),
        },
      }),
    );
    const tool = state.activeTurn?.items.find((i): i is ToolCallTimelineItem => i.kind === 'tool_call');
    expect(tool?.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_SUCCEEDED');
  });

  it('按 nativeExecutionId 原位更新、支持 synthetic 合成卡片并隔离 subagentId 不污染主时间线', () => {
    let state = createEmptySessionViewState();
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '1',
        turnId: 'turn-1',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: 'missing-tc', nativeExecutionId: 'missing-exec', subagentId: '',
          toolMeta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_RUNNING', synthetic: false }),
        },
      }),
    );
    expect(state.activeTurn?.items ?? []).toHaveLength(0);

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        turnId: 'turn-1',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: '', nativeExecutionId: 'exec-synth-1', subagentId: '',
          toolMeta: makeBrowserMeta({ nativeExecutionId: 'exec-synth-1', phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN', synthetic: true }),
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        turnId: 'turn-1',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: '', nativeExecutionId: 'exec-synth-1', subagentId: '',
          toolMeta: makeBrowserMeta({ nativeExecutionId: 'exec-synth-1', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED', synthetic: false }),
        },
      }),
    );
    const mainTools = (state.activeTurn?.items ?? []).filter(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(mainTools).toHaveLength(1);
    expect(mainTools[0]?.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_SUCCEEDED');

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '4',
        turnId: 'turn-1',
        event: 'nativeToolUpdated',
        nativeToolUpdated: {
          toolCallId: 'sub-tc-1', nativeExecutionId: 'exec-sub-1', subagentId: 'sub-agent-9',
          toolMeta: makeBrowserMeta({ nativeExecutionId: 'exec-sub-1', phase: 'NATIVE_TOOL_PHASE_RUNNING', synthetic: true }),
        },
      }),
    );
    expect((state.activeTurn?.items ?? []).filter((i) => i.kind === 'tool_call')).toHaveLength(1);
    const sub = state.externalSubagents.find((s) => s.subagentId === 'sub-agent-9');
    const subTools = (sub?.items ?? []).filter((i): i is ToolCallTimelineItem => i.kind === 'tool_call');
    expect(subTools).toHaveLength(1);
    expect(subTools[0]?.toolMeta?.nativeExecutionId).toBe('exec-sub-1');
  });

  it('hydrateSessionSnapshot 阻断历史轮次 nativeToolUpdated 倒灌，同时保留活跃轮 WAITING_HUMAN', () => {
    const snapshot: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null, recap: null, recapStatus: null,
      session: makeSessionSummary({ latestSeq: '20', activeTurnId: 'turn-2', turnStatus: 'TURN_STATUS_RUNNING' }),
      latestSeq: '20', pendingApprovals: [], hasMoreMessages: false, oldestMessageSeq: '1',
      externalSubagents: [], availableCommands: [], continuationMarkers: [], activeContinuation: null,
      approvalExecutions: [], runtimeState: null, composerDraft: null, rightSideState: null, plans: [], sessionTasks: [], latestContextWindow: null,
      messages: [
        normalizeStoredMessage({
          message_id: 'm1', session_id: 'sess-1', seq: '1', turn_id: 'turn-1',
          role: 'MESSAGE_ROLE_USER', created_unix_ms: '1700000001000',
          blocks: [{ text: { text: '打开页面' } }],
        }),
        normalizeStoredMessage({
          message_id: 'm2', session_id: 'sess-1', seq: '2', turn_id: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT', created_unix_ms: '1700000002000',
          blocks: [
            { tool_use: { tool_call_id: 'tc-hist', tool_name: 'verdor_browser_navigate', input_json: '{}', tool_meta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_RUNNING' }) } },
            { tool_result: { tool_call_id: 'tc-hist', tool_name: 'verdor_browser_navigate', output: 'ok', is_error: false, duration_ms: '10', tool_meta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_SUCCEEDED' }) } },
          ],
        }),
      ],
      recentEvents: [
        makeFrame({
          seq: '15', turnId: 'turn-1', event: 'nativeToolUpdated',
          nativeToolUpdated: {
            toolCallId: 'tc-hist', nativeExecutionId: 'exec-b1', subagentId: '',
            toolMeta: makeBrowserMeta({ phase: 'NATIVE_TOOL_PHASE_RUNNING', synthetic: false }),
          },
        }),
        makeFrame({
          seq: '19', turnId: 'turn-2', event: 'nativeToolUpdated',
          nativeToolUpdated: {
            toolCallId: 'tc-live', nativeExecutionId: 'exec-live', subagentId: '',
            toolMeta: makeBrowserMeta({ nativeExecutionId: 'exec-live', phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN', synthetic: true }),
          },
        }),
      ],
    };

    const hydrated = hydrateSessionSnapshot(snapshot);
    const histTool = hydrated.committedTurns[0]?.items.find(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(histTool?.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_SUCCEEDED');
    const liveTools = (hydrated.activeTurn?.items ?? []).filter(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(liveTools).toHaveLength(1);
    expect(liveTools[0]?.toolCallId).toBe('tc-live');
    expect(liveTools[0]?.toolMeta?.phase).toBe('NATIVE_TOOL_PHASE_WAITING_HUMAN');
  });

  it('deriveLegacyNativeToolHint 在 toolMeta 存在时返回 null，缺失时对 Computer 输入脱敏', () => {
    const withMeta = normalizeToolInvocationMeta({
      native_domain: 'NATIVE_TOOL_DOMAIN_COMPUTER',
      computer: { action: 'COMPUTER_TOOL_ACTION_ACT', app_display_name: 'Safari' },
    });
    expect(
      deriveLegacyNativeToolHint({ toolName: 'verdor_computer_act', inputJson: '{"text":"secret"}', toolMeta: withMeta }),
    ).toBeNull();

    const legacyComputer = deriveLegacyNativeToolHint({
      toolName: 'call_mcp_tool',
      inputJson: JSON.stringify({ ToolName: 'verdor_computer_act', Arguments: { text: 'my-secret-password' } }),
      toolMeta: null,
    });
    expect(legacyComputer?.domain).toBe('computer');
    expect(legacyComputer?.unwrappedInput).toBeNull();
  });
});
