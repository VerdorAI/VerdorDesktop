import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 环境下直接读取最新 Zustand store 状态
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

import {
  applySessionFrames,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  prependOlderSessionMessages,
  type TimelineContinuationMarker,
  type TimelineTurn,
} from '@/entities/timeline/index';
import {
  ChatTimeline,
  ContinuationMarkerRow,
  MessageTurn,
} from '@/features/chat-timeline/index';
import { useSessionStore } from '@/stores/session.store';
import type {
  GetSessionSnapshotResponse__Output,
  ListSessionMessagesResponse__Output,
  SessionServerFrame__Output,
  StoredMessage__Output,
} from '@shared/types/index';

function makeStoredMessage(
  overrides: Partial<StoredMessage__Output> & {
    messageId: string;
    turnId: string;
    role: StoredMessage__Output['role'];
    text: string;
    seq: string;
  },
): StoredMessage__Output {
  const { text, ...rest } = overrides;
  return {
    sessionId: 'sess-cont-timeline',
    blocks: [{ block: 'text', text: { text } }],
    createdUnixMs: String(1700000000000 + Number(rest.seq) * 1000),
    requestedModel: null,
    segmentId: '0',
    segmentProviderId: '',
    segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
    segmentAccountId: '',
    ...rest,
  };
}

function makeMarker(
  overrides: Partial<TimelineContinuationMarker> = {},
): TimelineContinuationMarker {
  return {
    operationId: 'op-1',
    firstTurnId: 'turn-2',
    markerSeq: '10',
    sourceSegmentId: '1',
    targetSegmentId: '2',
    reason: 'CONTINUATION_REASON_CROSS_PROVIDER',
    mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
    sourceProviderId: 'codex',
    sourceHarnessKind: 'HARNESS_KIND_CODEX',
    sourceModelProvider: 'openai',
    sourceModelId: 'GPT-5',
    targetProviderId: 'pi',
    targetHarnessKind: 'HARNESS_KIND_PI',
    targetModelProvider: 'anthropic',
    targetModelId: 'Claude Sonnet',
    targetRecipientLabel: 'Anthropic · 工作账号',
    includedTurnCount: 12,
    throughTurnId: 'turn-1',
    firstSourceMessageId: 'm1',
    lastSourceMessageId: 'm2',
    includedAttachmentNames: ['arch.png'],
    omittedAttachmentNames: ['old.pdf'],
    confirmedSummaryText: '',
    createdUnixMs: '1700000010000',
    ...overrides,
  };
}

const originalSessionStore = useSessionStore.getState();
afterEach(() => {
  useSessionStore.setState(originalSessionStore);
});

describe('entities/timeline 跨渠道接续模型水合、分页与归约（plan/0050 W1C）', () => {
  it('hydrateSessionSnapshot 按 operationId 去重、按 markerSeq 升序并保留轮次段署名与旧快照向后兼容', () => {
    const markerB = makeMarker({ operationId: 'op-2', firstTurnId: 'turn-3', markerSeq: '20' });
    const markerA = makeMarker({ operationId: 'op-1', firstTurnId: 'turn-2', markerSeq: '10' });
    const markerADup = makeMarker({
      operationId: 'op-1',
      firstTurnId: 'turn-2',
      markerSeq: '10',
      includedTurnCount: 15,
    });

    const snapshot = {
      session: null,
      latestSeq: '25',
      messages: [
        makeStoredMessage({
          messageId: 'm1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          text: '问题一',
          seq: '1',
          segmentId: '1',
          segmentProviderId: 'codex',
          segmentHarnessKind: 'HARNESS_KIND_CODEX',
        }),
        makeStoredMessage({
          messageId: 'm2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          text: 'Codex 回答',
          seq: '2',
          segmentId: '1',
          segmentProviderId: 'codex',
          segmentHarnessKind: 'HARNESS_KIND_CODEX',
        }),
        makeStoredMessage({
          messageId: 'm3',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          text: '问题二',
          seq: '11',
          segmentId: '2',
          segmentProviderId: 'pi',
          segmentHarnessKind: 'HARNESS_KIND_PI',
        }),
        makeStoredMessage({
          messageId: 'm4',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_ASSISTANT',
          text: 'Pi 回答',
          seq: '12',
          segmentId: '2',
          segmentProviderId: 'pi',
          segmentHarnessKind: 'HARNESS_KIND_PI',
        }),
      ],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: true,
      oldestMessageSeq: '1',
      externalSubagents: [],
      availableCommands: [],
      recap: null,
      deliveryQueue: null,
      continuationMarkers: [markerB, markerA, markerADup],
      activeContinuation: {
        sessionId: 'sess-cont-timeline',
        operationId: 'op-active',
        sourceSegmentId: '2',
        targetSegmentId: '3',
        mode: 'CONTINUATION_MODE_SUMMARY',
        phase: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
        targetTurnId: '',
        errorCode: 'CONTINUATION_ERROR_CODE_RECONCILE_PENDING',
        errorMessage: '',
        marker: null,
        updatedUnixMs: '1700000020000',
      },
    } as unknown as GetSessionSnapshotResponse__Output;

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.continuationMarkers.map((m) => m.operationId)).toEqual(['op-1', 'op-2']);
    expect(hydrated.continuationMarkers[0]!.includedTurnCount).toBe(15);
    expect(hydrated.activeContinuation?.phase).toBe('CONTINUATION_PHASE_RECONCILE_REQUIRED');
    expect(hydrated.committedTurns[0]).toMatchObject({
      turnId: 'turn-1',
      segmentId: 1,
      segmentProviderId: 'codex',
      segmentHarnessKind: 'HARNESS_KIND_CODEX',
    });
    expect(hydrated.committedTurns[1]).toMatchObject({
      turnId: 'turn-2',
      segmentId: 2,
      segmentProviderId: 'pi',
      segmentHarnessKind: 'HARNESS_KIND_PI',
    });

    // 向后兼容旧版快照（缺少 continuationMarkers / activeContinuation）
    const legacySnapshot = {
      session: null,
      latestSeq: '2',
      messages: [],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      externalSubagents: [],
      availableCommands: [],
      recap: null,
      deliveryQueue: null,
    } as unknown as GetSessionSnapshotResponse__Output;
    const legacyView = hydrateSessionSnapshot(legacySnapshot);
    expect(legacyView.continuationMarkers).toEqual([]);
    expect(legacyView.activeContinuation).toBeNull();
  });

  it('prependOlderSessionMessages 幂等合并历史标记并保持 activeContinuation 不丢失', () => {
    const initial = {
      ...createEmptySessionViewState(),
      continuationMarkers: [makeMarker({ operationId: 'op-2', firstTurnId: 'turn-3', markerSeq: '20' })],
      activeContinuation: {
        sessionId: 'sess-1',
        operationId: 'op-inflight',
        sourceSegmentId: '2',
        targetSegmentId: '3',
        mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
        phase: 'CONTINUATION_PHASE_DISPATCHING',
        targetTurnId: '',
        errorCode: '',
        errorMessage: '',
        marker: null,
        updatedUnixMs: '1700000030000',
      },
    };

    const page = {
      messages: [
        makeStoredMessage({
          messageId: 'm0',
          turnId: 'turn-0',
          role: 'MESSAGE_ROLE_USER',
          text: '更早历史',
          seq: '1',
          segmentId: '1',
          segmentProviderId: 'codex',
        }),
      ],
      hasMore: false,
      oldestSeq: '1',
      continuationMarkers: [
        makeMarker({ operationId: 'op-1', firstTurnId: 'turn-1', markerSeq: '5' }),
        makeMarker({ operationId: 'op-2', firstTurnId: 'turn-3', markerSeq: '20' }),
      ],
    } as unknown as ListSessionMessagesResponse__Output;

    const merged = prependOlderSessionMessages(initial, page);
    expect(merged.continuationMarkers.map((m) => m.operationId)).toEqual(['op-1', 'op-2']);
    expect(merged.activeContinuation?.operationId).toBe('op-inflight');
    expect(merged.committedTurns[0]!.segmentProviderId).toBe('codex');
  });

  it('applySessionFrames 处理 continuationUpdated 与 continuationCommitted 幂等合入并清空 activeContinuation', () => {
    const start = createEmptySessionViewState();
    const frames = [
      {
        sessionId: 'sess-1',
        seq: '10',
        timestampUnixMs: '1700000010000',
        turnId: '',
        event: 'continuationUpdated',
        continuationUpdated: {
          operation: {
            sessionId: 'sess-1',
            operationId: 'op-live',
            sourceSegmentId: '1',
            targetSegmentId: '2',
            mode: 'CONTINUATION_MODE_SUMMARY',
            phase: 'CONTINUATION_PHASE_DISPATCHING',
            targetTurnId: 'turn-2',
            errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
            errorMessage: '',
            marker: null,
            updatedUnixMs: '1700000010000',
          },
        },
      },
      {
        sessionId: 'sess-1',
        seq: '11',
        timestampUnixMs: '1700000011000',
        turnId: 'turn-2',
        event: 'continuationCommitted',
        continuationCommitted: {
          marker: makeMarker({
            operationId: 'op-live',
            firstTurnId: 'turn-2',
            markerSeq: '11',
            mode: 'CONTINUATION_MODE_SUMMARY',
            confirmedSummaryText: '确认后的最终摘要',
          }),
          updatedSession: null,
        },
      },
      // 重复推送同 operationId（更高 seq）须保持幂等去重
      {
        sessionId: 'sess-1',
        seq: '12',
        timestampUnixMs: '1700000012000',
        turnId: 'turn-2',
        event: 'continuationCommitted',
        continuationCommitted: {
          marker: makeMarker({
            operationId: 'op-live',
            firstTurnId: 'turn-2',
            markerSeq: '11',
            mode: 'CONTINUATION_MODE_SUMMARY',
            confirmedSummaryText: '确认后的最终摘要',
          }),
          updatedSession: null,
        },
      },
    ] as unknown as SessionServerFrame__Output[];

    const afterUpdate = applySessionFrames(start, [frames[0]!]);
    expect(afterUpdate.activeContinuation?.phase).toBe('CONTINUATION_PHASE_DISPATCHING');
    expect(afterUpdate.continuationMarkers).toHaveLength(0);

    const afterCommit = applySessionFrames(afterUpdate, frames.slice(1));
    expect(afterCommit.activeContinuation).toBeNull();
    expect(afterCommit.continuationMarkers).toHaveLength(1);
    expect(afterCommit.continuationMarkers[0]!.confirmedSummaryText).toBe('确认后的最终摘要');
  });
});

describe('ContinuationMarkerRow、MessageTurn 按段署名与 ChatTimeline 插入位置', () => {
  it('按模式与原因渲染规范切换标记文案，展开后展示摘要或回看原文锚点', () => {
    const onJumpToSource = vi.fn();
    const fullMarker = makeMarker({
      mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
      includedTurnCount: 12,
    });
    const fullHtml = renderToStaticMarkup(
      <ContinuationMarkerRow marker={fullMarker} defaultExpanded onJumpToSource={onJumpToSource} />,
    );
    expect(fullHtml).toContain('data-slot="continuation-marker"');
    expect(fullHtml).toContain('已切换渠道 · Codex → Pi · 全文接续 · 12 轮');
    expect(fullHtml).toContain('Anthropic · 工作账号');
    expect(fullHtml).toContain('已携带：arch.png');
    expect(fullHtml).toContain('未携带：old.pdf');
    expect(fullHtml).toContain('回看历史原文');

    const summaryMarker = makeMarker({
      mode: 'CONTINUATION_MODE_SUMMARY',
      includedTurnCount: 8,
      confirmedSummaryText: '已完成第一阶段验证，下一步补齐回归测试。',
    });
    const summaryHtml = renderToStaticMarkup(
      <ContinuationMarkerRow marker={summaryMarker} defaultExpanded />,
    );
    expect(summaryHtml).toContain('已切换渠道 · Codex → Pi · 摘要接续 · 截至第 8 轮');
    expect(summaryHtml).toContain('已完成第一阶段验证，下一步补齐回归测试。');
    expect(summaryHtml).toContain('select-text');

    const resetMarker = makeMarker({
      reason: 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED',
      mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
      sourceModelId: 'GPT-5',
      targetModelId: 'o3',
      includedTurnCount: 6,
    });
    const resetHtml = renderToStaticMarkup(<ContinuationMarkerRow marker={resetMarker} />);
    expect(resetHtml).toContain('已更换模型 · GPT-5 → o3 · 全文接续 · 6 轮');
    expect(resetHtml).toContain('查看详情');
    expect(resetHtml).toContain('bg-gradient-to-r');
    expect(resetHtml).toContain('bg-gradient-to-l');
    expect(resetHtml).not.toContain('rounded-full border');
  });

  it('MessageTurn 不再在时间线每轮顶部渲染冗余渠道/模型署名头', () => {
    const turnCodex: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      segmentId: 1,
      segmentProviderId: 'codex',
      segmentHarnessKind: 'HARNESS_KIND_CODEX',
      requestedModel: { modelProvider: 'openai', modelId: 'GPT-5' },
      startedUnixMs: 1700000000000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-1', text: '旧问题', timestampUnixMs: 1700000000000 },
        { id: 'a1', kind: 'assistant', turnId: 'turn-1', text: 'Codex 原文回答', timestampUnixMs: 1700000001000 },
      ],
    };
    const turnPi: TimelineTurn = {
      turnId: 'turn-2',
      status: 'completed',
      segmentId: 2,
      segmentProviderId: 'pi',
      segmentHarnessKind: 'HARNESS_KIND_PI',
      requestedModel: { modelProvider: 'anthropic', modelId: 'Claude Sonnet' },
      startedUnixMs: 1700000020000,
      items: [
        { id: 'u2', kind: 'user', turnId: 'turn-2', text: '新问题', timestampUnixMs: 1700000020000 },
        { id: 'a2', kind: 'assistant', turnId: 'turn-2', text: 'Pi 接续回答', timestampUnixMs: 1700000021000 },
      ],
    };

    const html1 = renderToStaticMarkup(<MessageTurn turn={turnCodex} isHydrated />);
    const html2 = renderToStaticMarkup(<MessageTurn turn={turnPi} isHydrated />);
    expect(html1).not.toContain('data-slot="turn-channel-attribution"');
    expect(html1).toContain('Codex 原文回答');
    expect(html2).not.toContain('data-slot="turn-channel-attribution"');
    expect(html2).toContain('Pi 接续回答');
  });

  it.each([true, false])('历史区接正在回复的轮次时，仅连续问答轨道移除顶部间距（问答：%s）', (isAskReply) => {
    const previous: TimelineTurn = {
      turnId: 'think', status: 'completed', startedUnixMs: 1000,
      items: [{ id: 't1', kind: 'thinking', turnId: 'think', text: '整理问题', timestampUnixMs: 1001 }],
    };
    const active: TimelineTurn = {
      turnId: 'reply', status: 'running', startedUnixMs: 2000,
      items: [{
        id: 'u1', kind: 'user', turnId: 'reply', timestampUnixMs: 2001,
        text: isAskReply ? '以下是我的选择：\n1. 认证方式：OAuth 2.0' : '普通提问',
      }],
    };
    useSessionStore.setState({
      activeSessionId: 'sess-rail', loadingSnapshot: false, committedTurns: [previous], activeTurn: active,
      view: { ...createEmptySessionViewState(), committedTurns: [previous], activeTurn: active },
    });

    const html = renderToStaticMarkup(<ChatTimeline />);
    const footer = html.match(/<div class="([^"]*)"><div data-slot="active-turn-tail"/)?.[1];
    expect(footer).toBeDefined();
    expect(footer?.split(' ').includes('pt-1')).toBe(!isAskReply);
    if (isAskReply) {
      expect(html).toMatch(/data-slot="ask-reply-rail"[^>]*data-in="shown"[^>]*--prev-tone:var\(--rail-bamboo-line\)/);
    }
  });

  it('ChatTimeline 将永久切换标记准确渲染在上一轮与 marker.firstTurnId 之间', () => {
    const turn1: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      segmentId: 1,
      segmentProviderId: 'codex',
      startedUnixMs: 1700000000000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-1', text: '第一轮提问', timestampUnixMs: 1700000000000 },
        { id: 'a1', kind: 'assistant', turnId: 'turn-1', text: '第一轮回答', timestampUnixMs: 1700000001000 },
      ],
    };
    const turn2: TimelineTurn = {
      turnId: 'turn-2',
      status: 'completed',
      segmentId: 2,
      segmentProviderId: 'pi',
      startedUnixMs: 1700000020000,
      items: [
        { id: 'u2', kind: 'user', turnId: 'turn-2', text: '第二轮接续提问', timestampUnixMs: 1700000020000 },
        { id: 'a2', kind: 'assistant', turnId: 'turn-2', text: '第二轮接续回答', timestampUnixMs: 1700000021000 },
      ],
    };
    const marker = makeMarker({
      operationId: 'op-pos-1',
      firstTurnId: 'turn-2',
      throughTurnId: 'turn-1',
      includedTurnCount: 1,
    });

    useSessionStore.setState({
      activeSessionId: 'sess-order',
      loadingSnapshot: false,
      committedTurns: [turn1, turn2],
      activeTurn: null,
      view: {
        ...createEmptySessionViewState(),
        committedTurns: [turn1, turn2],
        continuationMarkers: [marker],
      },
    });

    const html = renderToStaticMarkup(<ChatTimeline />);
    expect(html).toContain('data-turn-id="turn-1"');
    const idxTurn1 = html.indexOf('data-turn-id="turn-1"');
    const idxMarker = html.indexOf('data-slot="continuation-marker"');
    const idxTurn2 = html.indexOf('data-turn-id="turn-2"');
    expect(idxTurn1).toBeGreaterThan(-1);
    expect(idxMarker).toBeGreaterThan(idxTurn1);
    expect(idxTurn2).toBeGreaterThan(idxMarker);
    expect(html).toContain('已切换渠道 · Codex → Pi · 全文接续 · 1 轮');
  });
});
