/**
 * @vitest-environment node
 *
 * Web SPA Connect-JSON 上下文构成双态归一化、`latestContextWindow` 快照/附着恢复与回退/压缩生命周期单测（`design/0095`、`plan/0100` Wave 1B）。
 */

import { describe, expect, it } from 'vitest';
import {
  normalizeContextWindowMetrics,
  normalizeToolInvocationMeta,
  type GetSessionSnapshotResponse__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
} from '@/entities/timeline';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

const SNAKE_COMPOSITION = {
  mode: 1, // HYBRID_ANCHORED
  anchored_total_tokens: '128000',
  raw_estimated_tokens: 96000,
  categories: [
    {
      category: 1, // SYSTEM_INSTRUCTIONS
      tokens: '12000',
      estimated: true,
      tool_load_mode: 0,
      item_count: 2,
      active_count: 2,
      sub_items: [{ key: 'sys:inst', label: '', kind: 'instruction', tokens: '12000', item_count: 1, active_count: 1 }],
    },
    {
      category: 'CONTEXT_CATEGORY_SKILLS',
      tokens: 18000,
      estimated: true,
      tool_load_mode: 'TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED',
      item_count: '59',
      active_count: '1',
      sub_items: [{ key: 'skill:gh', label: 'verdor-github-help', kind: 'skill_body', tokens: 14000, item_count: 1, active_count: 1 }],
    },
    {
      category: 3, // TOOLS_AND_MCP
      tokens: '22000',
      estimated: true,
      tool_load_mode: 2, // LAZY
      item_count: 82,
      active_count: 3,
      sub_items: [{ key: 'plugin:gh', label: 'GitHub', kind: 'plugin_tools', tokens: '9000', item_count: 12, active_count: 2 }],
    },
  ],
};

function makeUserMessage(sessionId: string, seq: string, turnId: string, text: string) {
  return {
    messageId: `m-${seq}`,
    sessionId,
    seq,
    turnId,
    role: 'MESSAGE_ROLE_USER' as const,
    createdUnixMs: '1700000001000',
    requestedModel: null,
    segmentId: '0',
    segmentProviderId: '',
    segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED' as const,
    segmentAccountId: '',
    blocks: [{ block: 'text' as const, text: { text } }],
  };
}

describe('Web SPA Connect-JSON 上下文构成双态归一化与快照/重放闭环（design/0095）', () => {
  it('normalizeContextWindowMetrics 兼容 snake_case / camelCase、数字与字符串枚举及 uint64', () => {
    const snakeNorm = normalizeContextWindowMetrics({
      used_tokens: '128000',
      max_tokens: 524288,
      input_tokens: '90000',
      output_tokens: 4000,
      thought_tokens: '2000',
      cache_read_tokens: 32000,
      cache_write_tokens: '0',
      compacted: false,
      composition: SNAKE_COMPOSITION,
    });
    expect(snakeNorm?.usedTokens).toBe('128000');
    expect(snakeNorm?.maxTokens).toBe('524288');
    expect(snakeNorm?.composition?.mode).toBe('CONTEXT_BREAKDOWN_MODE_HYBRID_ANCHORED');
    expect(snakeNorm?.composition?.anchoredTotalTokens).toBe('128000');
    expect(snakeNorm?.composition?.rawEstimatedTokens).toBe('96000');
    expect(snakeNorm?.composition?.categories.map((c) => c.category)).toEqual([
      'CONTEXT_CATEGORY_SYSTEM_INSTRUCTIONS',
      'CONTEXT_CATEGORY_SKILLS',
      'CONTEXT_CATEGORY_TOOLS_AND_MCP',
    ]);
    expect(snakeNorm?.composition?.categories[1]?.itemCount).toBe(59);
    expect(snakeNorm?.composition?.categories[2]?.toolLoadMode).toBe('TOOL_SCHEMA_LOAD_MODE_LAZY');
    expect(snakeNorm?.composition?.categories[2]?.subItems[0]?.label).toBe('GitHub');

    const camelNorm = normalizeContextWindowMetrics({
      usedTokens: '0',
      maxTokens: '200000',
      compacted: false,
      composition: {
        mode: 'CONTEXT_BREAKDOWN_MODE_ESTIMATED_ONLY',
        anchoredTotalTokens: '0',
        rawEstimatedTokens: '4200',
        categories: [
          {
            category: 'CONTEXT_CATEGORY_TOOLS_AND_MCP',
            tokens: '4200',
            estimated: true,
            toolLoadMode: 'TOOL_SCHEMA_LOAD_MODE_EAGER',
            itemCount: 16,
            activeCount: 16,
            subItems: [],
          },
        ],
      },
    });
    expect(camelNorm?.composition?.mode).toBe('CONTEXT_BREAKDOWN_MODE_ESTIMATED_ONLY');
    expect(camelNorm?.composition?.categories[0]?.toolLoadMode).toBe('TOOL_SCHEMA_LOAD_MODE_EAGER');
  });

  it('normalizeSessionServerFrame 归一化 usage_updated、turn_settled、watch_attached 与 compaction_updated', () => {
    const usageFrame = normalizeSessionServerFrame({
      session_id: 'sess-web-1',
      seq: 15,
      turn_id: 'turn-1',
      usage_updated: {
        session_total: { input_tokens: '150000', output_tokens: 9000, cache_read_tokens: '40000', cost_usd: 0.35 },
        turn_usage: { input_tokens: 50000, output_tokens: '3000', cache_read_tokens: 10000, cost_usd: 0.12 },
        context_window: { used_tokens: '128000', max_tokens: '524288', composition: SNAKE_COMPOSITION },
      },
    });
    expect(usageFrame.event).toBe('usageUpdated');
    expect(usageFrame.usageUpdated?.sessionTotal?.inputTokens).toBe('150000');
    expect(usageFrame.usageUpdated?.turnUsage?.outputTokens).toBe('3000');
    expect(usageFrame.usageUpdated?.contextWindow?.composition?.categories).toHaveLength(3);

    const settledFrame = normalizeSessionServerFrame({
      session_id: 'sess-web-1',
      seq: '16',
      turn_id: 'turn-1',
      turn_settled: {
        status: 'TURN_STATUS_COMPLETED',
        undo_count: 1,
        turn_usage: { input_tokens: '50000', output_tokens: '3200' },
        context_window: {
          used_tokens: '129000',
          max_tokens: '524288',
          composition: { mode: 2, anchored_total_tokens: '129000', raw_estimated_tokens: '129000', categories: [] },
        },
      },
    });
    expect(settledFrame.event).toBe('turnSettled');
    expect(settledFrame.turnSettled?.contextWindow?.usedTokens).toBe('129000');
    expect(settledFrame.turnSettled?.contextWindow?.composition?.mode).toBe(
      'CONTEXT_BREAKDOWN_MODE_TRANSPARENT_CALIBRATED',
    );

    const attachedFrame = normalizeSessionServerFrame({
      session_id: 'sess-web-1',
      seq: '0',
      watch_attached: {
        latest_seq: '16',
        replay_from_seq: '17',
        latest_context_window: { used_tokens: '129000', max_tokens: '524288', composition: SNAKE_COMPOSITION },
      },
    });
    expect(attachedFrame.event).toBe('watchAttached');
    expect(attachedFrame.watchAttached?.latestContextWindow?.usedTokens).toBe('129000');

    const compactionFrame = normalizeSessionServerFrame({
      session_id: 'sess-web-1',
      seq: '17',
      compaction_updated: { compaction_id: 'cmp-1', status: 'completed', summary: '已压缩前 12 轮历史' },
    });
    expect(compactionFrame.event).toBe('compactionUpdated');
    expect(compactionFrame.compactionUpdated?.compactionId).toBe('cmp-1');
    expect(compactionFrame.compactionUpdated?.status).toBe('completed');
  });

  it('快照优先消费 latest_context_window；缺失时回退 recentEvents 且放行已持久化轮次的 compactionUpdated', () => {
    const normalized = normalizeConnectSessionSnapshot({
      session: makeSessionSummary({ sessionId: 'sess-snap', latestSeq: '250', turnStatus: 'TURN_STATUS_COMPLETED' }),
      latest_seq: '250',
      oldest_message_seq: '10',
      messages: [makeUserMessage('sess-snap', '10', 'turn-1', '你好')],
      recent_events: [
        {
          session_id: 'sess-snap',
          seq: '20',
          turn_id: 'turn-1',
          turn_settled: { status: 'TURN_STATUS_COMPLETED', context_window: { used_tokens: '99999', max_tokens: '200000' } },
        },
      ],
      latest_context_window: { used_tokens: '42000', max_tokens: '524288', composition: SNAKE_COMPOSITION },
    } as unknown as Partial<GetSessionSnapshotResponse__Output>);
    expect(normalized.latestContextWindow?.usedTokens).toBe('42000');

    const hydrated = hydrateSessionSnapshot(normalized);
    expect(hydrated.contextWindow?.usedTokens).toBe(42_000);
    expect(hydrated.contextWindow?.maxTokens).toBe(524_288);
    expect(hydrated.contextWindow?.composition?.mode).toBe('hybrid_anchored');
    expect(hydrated.contextWindow?.composition?.categories.map((c) => c.category)).toEqual([
      'system_instructions',
      'skills',
      'tools_and_mcp',
    ]);

    const legacySnapshot = normalizeConnectSessionSnapshot({
      session: makeSessionSummary({ sessionId: 'sess-legacy', latestSeq: '30' }),
      latestSeq: '30',
      oldestMessageSeq: '10',
      messages: [makeUserMessage('sess-legacy', '10', 'turn-10', '压缩测试')],
      recentEvents: [
        makeFrame({
          sessionId: 'sess-legacy', seq: '12', turnId: 'turn-10', event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_COMPLETED', errorMessage: '', errorReason: '', errorMetadata: {},
            turnUsage: null, undoCount: 1,
            contextWindow: {
              usedTokens: '180000', maxTokens: '200000', inputTokens: '170000', outputTokens: '10000',
              thoughtTokens: '0', cacheReadTokens: '0', cacheWriteTokens: '0', compacted: false, composition: null,
            },
          },
        }),
        makeFrame({
          sessionId: 'sess-legacy', seq: '15', turnId: 'turn-10', event: 'compactionUpdated',
          compactionUpdated: {
            compactionId: 'cmp-legacy', status: 'completed', summary: '摘要',
            errorMessage: '', errorReason: '', errorMetadata: {},
          },
        }),
      ],
      latestContextWindow: null,
    });
    const legacyHydrated = hydrateSessionSnapshot(legacySnapshot);
    expect(legacyHydrated.contextWindow?.compacted).toBe(true);
    expect(legacyHydrated.contextWindow?.maxTokens).toBe(200_000);
  });

  it('watchAttached.latestContextWindow 补齐水位，Rollback/Redo 后 usageUpdated 正常刷新且校验 Skill contentBytes', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ sessionId: 'sess-rb', latestSeq: '10', undoCount: 2 }),
      latestSeq: '10',
      latestTurnUsage: { inputTokens: 8000, outputTokens: 1200, cacheReadTokens: 0, cacheWriteTokens: 0, thoughtTokens: 0, costUsd: 0 },
    };

    state = applySessionFrame(
      state,
      normalizeSessionServerFrame({
        session_id: 'sess-rb',
        seq: '0',
        watch_attached: {
          latest_seq: '10',
          replay_from_seq: '11',
          latest_context_window: { used_tokens: '128000', max_tokens: '524288', composition: SNAKE_COMPOSITION },
        },
      }),
    );
    expect(state.contextWindow?.usedTokens).toBe(128_000);
    expect(state.contextWindow?.composition?.categories[1]?.subItems[0]?.label).toBe('verdor-github-help');

    state = applySessionFrame(
      state,
      makeFrame({
        sessionId: 'sess-rb',
        seq: '11',
        turnId: '',
        event: 'sessionRolledBack',
        sessionRolledBack: {
          mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          targetTurnId: 'turn-1',
          rolledBackTurnIds: ['turn-1', 'turn-2'],
          undoCount: 0,
          redoCount: 2,
          restoredPrompt: '',
          restoredMentions: [],
          restoredAttachments: [],
          restoredFilesCount: 0,
          skippedLargeFiles: [],
        },
      }),
    );
    state = applySessionFrame(
      state,
      normalizeSessionServerFrame({
        session_id: 'sess-rb',
        seq: '11',
        usage_updated: {
          context_window: {
            used_tokens: '0',
            max_tokens: '524288',
            composition: {
              mode: 3, // ESTIMATED_ONLY
              anchored_total_tokens: '0',
              raw_estimated_tokens: '4800',
              categories: [{ category: 1, tokens: '4800', estimated: true, item_count: 1, active_count: 1 }],
            },
          },
        },
      }),
    );
    expect(state.contextWindow?.usedTokens).toBe(0);
    expect(state.contextWindow?.composition?.mode).toBe('estimated_only');
    expect(state.latestTurnUsage).toBeNull();

    state = applySessionFrame(
      state,
      makeFrame({
        sessionId: 'sess-rb',
        seq: '12',
        turnId: '',
        event: 'sessionRedone',
        sessionRedone: {
          restoredMessages: [],
          undoCount: 1,
          redoCount: 1,
          mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
          restoredFilesCount: 0,
        },
      }),
    );
    state = applySessionFrame(
      state,
      normalizeSessionServerFrame({
        session_id: 'sess-rb',
        seq: '13',
        usage_updated: {
          context_window: {
            used_tokens: '64000',
            max_tokens: '524288',
            composition: {
              mode: 4, // SCALED_TO_TOTAL
              anchored_total_tokens: '64000',
              raw_estimated_tokens: '70000',
              categories: [{ category: 4, tokens: '64000', estimated: true }],
            },
          },
        },
      }),
    );
    expect(state.contextWindow?.usedTokens).toBe(64_000);
    expect(state.contextWindow?.composition?.mode).toBe('scaled_to_total');

    const skillMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      native_domain: 'NATIVE_TOOL_DOMAIN_SKILL',
      canonical_name: 'verdor_read_skill',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      skill: { action: 'read', skill_name: 'verdor-github-help', skill_count: 1, content_bytes: 18432n },
    });
    expect(skillMeta?.detail).toBe('skill');
    expect(skillMeta?.skill?.contentBytes).toBe('18432');

    // 无前缀简写字符串枚举归一化 + 快照跳过已回退轮次 usageUpdated 防残留 latestTurnUsage
    const shortEnum = normalizeContextWindowMetrics({
      usedTokens: '9000',
      maxTokens: '200000',
      composition: {
        mode: 'HYBRID_ANCHORED',
        anchoredTotalTokens: '9000',
        categories: [{ category: 'SKILLS', tokens: '9000', toolLoadMode: 'LAZY', itemCount: 2, activeCount: 1 }],
      },
    });
    expect(shortEnum?.composition?.mode).toBe('CONTEXT_BREAKDOWN_MODE_HYBRID_ANCHORED');
    expect(shortEnum?.composition?.categories[0]?.category).toBe('CONTEXT_CATEGORY_SKILLS');
    expect(shortEnum?.composition?.categories[0]?.toolLoadMode).toBe('TOOL_SCHEMA_LOAD_MODE_LAZY');

    const rbHydrated = hydrateSessionSnapshot(
      normalizeConnectSessionSnapshot({
        session: makeSessionSummary({ sessionId: 'sess-rb-snap', latestSeq: '10', undoCount: 0, redoCount: 1 }),
        messages: [],
        latestSeq: '10',
        recentEvents: [
          normalizeSessionServerFrame({
            session_id: 'sess-rb-snap', seq: '8', turn_id: 'turn-undone',
            usage_updated: { turn_usage: { input_tokens: '5000', output_tokens: '500' } },
          }),
          makeFrame({
            sessionId: 'sess-rb-snap', seq: '9', turnId: '', event: 'sessionRolledBack',
            sessionRolledBack: {
              mode: 'ROLLBACK_MODE_CONVERSATION_ONLY', targetTurnId: 'turn-undone',
              rolledBackTurnIds: ['turn-undone'], undoCount: 0, redoCount: 1,
              restoredPrompt: '', restoredMentions: [], restoredAttachments: [], restoredFilesCount: 0, skippedLargeFiles: [],
            },
          }),
        ],
      }),
    );
    expect(rbHydrated.committedTurns).toHaveLength(0);
    expect(rbHydrated.latestTurnUsage).toBeNull();
  });
});
