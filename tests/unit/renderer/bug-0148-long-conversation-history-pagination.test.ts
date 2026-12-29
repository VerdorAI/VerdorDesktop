import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetSessionSnapshotResponse__Output,
  ListSessionMessagesResponse__Output,
  SessionServerFrame__Output,
  StoredMessage__Output,
} from '@shared/types/index';
import {
  hydrateSessionSnapshot,
  prependOlderSessionMessages,
  type MessageTimelineItem,
} from '@/entities/timeline/index';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLongConversationMessages(
  sessionId: string,
  turnCount: number,
  startTurn = 1,
): StoredMessage__Output[] {
  const messages: StoredMessage__Output[] = [];
  for (let i = startTurn; i < startTurn + turnCount; i += 1) {
    const turnId = `turn-${String(i).padStart(3, '0')}`;
    const userSeq = String(i * 2 - 1);
    const asstSeq = String(i * 2);
    const userText = i === 10 || i === 55 ? '继续' : `U${String(i).padStart(3, '0')} 长对话历史校验`;
    messages.push({
      messageId: `u-msg-${String(i).padStart(3, '0')}`,
      sessionId,
      seq: userSeq,
      turnId,
      role: 'MESSAGE_ROLE_USER',
      createdUnixMs: String(1765000000000 + i * 2000),
      requestedModel: null,
      segmentId: '0',
      segmentProviderId: '',
      segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      segmentAccountId: '',
      blocks: [{ block: 'text', text: { text: userText } }],
    });
    messages.push({
      messageId: `a-msg-${String(i).padStart(3, '0')}`,
      sessionId,
      seq: asstSeq,
      turnId,
      role: 'MESSAGE_ROLE_ASSISTANT',
      createdUnixMs: String(1765000000000 + i * 2000 + 500),
      requestedModel: null,
      segmentId: '0',
      segmentProviderId: '',
      segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      segmentAccountId: '',
      blocks: [{ block: 'text', text: { text: `A${String(i).padStart(3, '0')} 助手回复` } }],
    });
  }
  return messages;
}

function sliceMessagesPage(
  all: readonly StoredMessage__Output[],
  beforeSeq: string,
  limit: number,
): ListSessionMessagesResponse__Output {
  const before = beforeSeq && beforeSeq !== '0' ? BigInt(beforeSeq) : null;
  const eligible = before === null ? [...all] : all.filter((m) => BigInt(m.seq) < before);
  const slice = eligible.slice(Math.max(0, eligible.length - limit));
  const hasMore = eligible.length > slice.length;
  return {
    messages: slice,
    hasMore,
    oldestSeq: slice[0]?.seq ?? '0',
    continuationMarkers: [],
  };
}

function makeSnapshot(
  sessionId: string,
  all: readonly StoredMessage__Output[],
  windowLimit = 20,
  recentEvents: SessionServerFrame__Output[] = [],
): GetSessionSnapshotResponse__Output {
  const page = sliceMessagesPage(all, '0', windowLimit);
  const latestSeq = all[all.length - 1]?.seq ?? '0';
  return {
    session: makeSessionSummary({
      sessionId,
      latestSeq,
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
    }),
    latestSeq,
    messages: page.messages,
    pendingApprovals: [],
    recentEvents,
    hasMoreMessages: page.hasMore,
    oldestMessageSeq: page.oldestSeq,
    externalSubagents: [],
    availableCommands: [],
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
    deliveryQueue: null,
    recap: null,
    recapStatus: null,
  };
}

function extractUserManifest(turns: ReturnType<typeof useSessionStore.getState>['committedTurns']) {
  return turns.flatMap((turn) =>
    turn.items
      .filter((item): item is MessageTimelineItem => item.kind === 'user')
      .map((item) => ({ turnId: turn.turnId, text: item.text })),
  );
}

describe('BUG 0148: long conversation history pagination, refresh merge and hydration', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    useSessionStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('recovers all 80 user messages and blocks across all display modes without gaps or duplicate suppression', async () => {
    const sessionId = 'sess-0148-control';
    const all = makeLongConversationMessages(sessionId, 80);
    const expectedManifest = all
      .filter((m) => m.role === 'MESSAGE_ROLE_USER')
      .map((m) => ({ turnId: m.turnId, text: m.blocks[0]?.text?.text ?? '' }));

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn().mockResolvedValue(makeSnapshot(sessionId, all, 15)),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      markSessionRead: vi.fn().mockResolvedValue(undefined),
      listSessionMessages: vi.fn(async (_sid, beforeSeq, limit) =>
        // 模拟字节预算提前截断：当 beforeSeq 落在中部时仅返回 3 条（奇数拆轮）且 hasMore=true
        sliceMessagesPage(all, beforeSeq, BigInt(beforeSeq) === 75n ? 3 : limit || 15),
      ),
    } as unknown as VerdorClient);

    await useSessionStore.getState().selectSession(sessionId);
    while (useSessionStore.getState().view.hasMoreMessages) {
      await useSessionStore.getState().loadOlderMessages();
    }

    const turns = useSessionStore.getState().committedTurns;
    expect(turns).toHaveLength(80);
    expect(extractUserManifest(turns)).toEqual(expectedManifest);

    // 验证 all / collapsed / recent 三种时间线展示模式下每条用户消息块 100% 存在且顺序一致
    for (const mode of ['all', 'collapsed', 'recent'] as const) {
      const userBlocks = turns.flatMap((turn, idx) =>
        flattenTurnToBlocks(turn, {
          mode,
          recentCount: 5,
          isLatestTurn: idx === turns.length - 1,
        }).filter((b) => b.kind === 'user_message'),
      );
      expect(userBlocks).toHaveLength(80);
      expect(userBlocks.map((b) => ({ turnId: b.turnId, text: b.item.text }))).toEqual(
        expectedManifest,
      );
    }
  });

  it('prevents skipping U51-U70 when applySnapshotRefresh races with in-flight loadOlderMessages(beforeSeq=101)', async () => {
    const sessionId = 'sess-0148-race';
    const all = makeLongConversationMessages(sessionId, 80);
    const expectedManifest = all
      .filter((m) => m.role === 'MESSAGE_ROLE_USER')
      .map((m) => ({ turnId: m.turnId, text: m.blocks[0]?.text?.text ?? '' }));

    const hangingPage3 = createDeferred<ListSessionMessagesResponse__Output>();
    let interceptedBefore101 = false;

    const listSessionMessages = vi.fn(
      (sid: string, beforeSeq: string, limit: number): Promise<ListSessionMessagesResponse__Output> => {
        if (sid === sessionId && beforeSeq === '101' && !interceptedBefore101) {
          interceptedBefore101 = true;
          return hangingPage3.promise;
        }
        return Promise.resolve(sliceMessagesPage(all, beforeSeq, limit));
      },
    );

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn().mockResolvedValue(makeSnapshot(sessionId, all, 20)),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      markSessionRead: vi.fn().mockResolvedValue(undefined),
      listSessionMessages,
    } as unknown as VerdorClient);

    // 1. 首屏 seq 141..160（U71..U80），上翻两页到达 seq 101..160（U51..U80）
    await useSessionStore.getState().selectSession(sessionId);
    await useSessionStore.getState().loadOlderMessages();
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('101');
    expect(useSessionStore.getState().committedTurns).toHaveLength(30);

    // 2. 发起第 3 页（beforeSeq=101）并挂起
    const inflightPromise = useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().loadingOlderMessages).toBe(true);

    // 3. 在途期间触发同会话断流快照刷新（返回最近一窗 seq 141..160）
    useSessionStore.getState().applySnapshotRefresh({
      sessionId,
      reason: 'stream_gap',
      snapshot: makeSnapshot(sessionId, all, 20),
    });

    // 已加载的 U51..U80 必须被安全保留，且 loadingOlderMessages 复位可继续翻页
    expect(useSessionStore.getState().loadingOlderMessages).toBe(false);
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('101');
    expect(useSessionStore.getState().committedTurns).toHaveLength(30);

    // 4. 迟到的旧页（seq 81..100）回包到达：因 epoch 失效必须被安全丢弃
    hangingPage3.resolve(sliceMessagesPage(all, '101', 20));
    await inflightPromise;
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('101');

    // 5. 继续向上翻页直至第一条消息，核对全部 80 条用户消息零跳段、零重复
    while (useSessionStore.getState().view.hasMoreMessages) {
      await useSessionStore.getState().loadOlderMessages();
    }
    const turns = useSessionStore.getState().committedTurns;
    expect(turns).toHaveLength(80);
    expect(extractUserManifest(turns)).toEqual(expectedManifest);
  });

  it('discards stale in-flight page and avoids gap when non-overlapping snapshot refresh advances past previous window', async () => {
    const sessionId = 'sess-0148-disjoint';
    const initialAll = makeLongConversationMessages(sessionId, 80);
    const expandedAll = makeLongConversationMessages(sessionId, 105);
    let serverMessages = initialAll;
    const hangingPage = createDeferred<ListSessionMessagesResponse__Output>();
    let intercepted = false;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn().mockResolvedValue(makeSnapshot(sessionId, initialAll, 20)),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      markSessionRead: vi.fn().mockResolvedValue(undefined),
      listSessionMessages: vi.fn((_sid, beforeSeq, limit) => {
        if (beforeSeq === '101' && !intercepted) {
          intercepted = true;
          return hangingPage.promise;
        }
        return Promise.resolve(sliceMessagesPage(serverMessages, beforeSeq, limit));
      }),
    } as unknown as VerdorClient);

    await useSessionStore.getState().selectSession(sessionId);
    await useSessionStore.getState().loadOlderMessages();
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('101');

    const inflight = useSessionStore.getState().loadOlderMessages();

    // 离线期间服务端新增 25 轮（seq 161..210），快照刷新窗口 seq 191..210 与本地 101..160 无重叠
    serverMessages = expandedAll;
    useSessionStore.getState().applySnapshotRefresh({
      sessionId,
      reason: 'reconnect',
      snapshot: makeSnapshot(sessionId, expandedAll, 20),
    });

    // 无重叠窗口绝不能把 101..160 硬粘在 191..210 前面，应干净采用 191..210
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('191');
    expect(useSessionStore.getState().committedTurns.map((t) => t.turnId)[0]).toBe('turn-096');

    // 释放迟到的 seq 81..100 回包，必须被彻底拒绝，oldestMessageSeq 绝不能跳到 81
    hangingPage.resolve(sliceMessagesPage(initialAll, '101', 20));
    await inflight;
    expect(useSessionStore.getState().view.oldestMessageSeq).toBe('191');

    // 从新窗口向上翻至顶部，完整拿到全部 105 轮，零跳段
    while (useSessionStore.getState().view.hasMoreMessages) {
      await useSessionStore.getState().loadOlderMessages();
    }
    expect(useSessionStore.getState().committedTurns).toHaveLength(105);
    expect(useSessionStore.getState().committedTurns[0]?.turnId).toBe('turn-001');
    expect(useSessionStore.getState().committedTurns[104]?.turnId).toBe('turn-105');
  });

  it('never resurrects rolled-back turns during overlapping or deep-rollback snapshot refresh', async () => {
    const sessionId = 'sess-0148-rollback';
    const all = makeLongConversationMessages(sessionId, 80);

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn().mockResolvedValue(makeSnapshot(sessionId, all, 20)),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      markSessionRead: vi.fn().mockResolvedValue(undefined),
      listSessionMessages: vi.fn(async (_sid, beforeSeq, limit) =>
        sliceMessagesPage(all, beforeSeq, limit),
      ),
    } as unknown as VerdorClient);

    await useSessionStore.getState().selectSession(sessionId);
    await useSessionStore.getState().loadOlderMessages();
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().committedTurns).toHaveLength(30); // turn-051..turn-080

    // 场景 A：尾部回退 turn-076..turn-080（快照权威返回 turn-066..turn-075，与本地重叠）
    const afterTailRollback = all.slice(0, 75 * 2);
    useSessionStore.getState().applySnapshotRefresh({
      sessionId,
      reason: 'stream_gap',
      snapshot: makeSnapshot(sessionId, afterTailRollback, 20),
    });
    const afterA = useSessionStore.getState().committedTurns.map((t) => t.turnId);
    expect(afterA[0]).toBe('turn-051');
    expect(afterA[afterA.length - 1]).toBe('turn-075');
    expect(afterA).not.toContain('turn-076');

    // 场景 B：深回退至 turn-040（快照返回 turn-031..turn-040，与本地 turn-051..turn-075 无重叠）
    const afterDeepRollback = all.slice(0, 40 * 2);
    useSessionStore.getState().applySnapshotRefresh({
      sessionId,
      reason: 'stream_gap',
      snapshot: makeSnapshot(sessionId, afterDeepRollback, 20),
    });
    const afterB = useSessionStore.getState().committedTurns.map((t) => t.turnId);
    expect(afterB[0]).toBe('turn-031');
    expect(afterB[afterB.length - 1]).toBe('turn-040');
    expect(afterB).not.toContain('turn-051');
  });

  it('surfaces retryable error on pagination failure without marking end-of-history, and handles live frames + session switch', async () => {
    const sessionA = 'sess-0148-retry-a';
    const sessionB = 'sess-0148-retry-b';
    const allA = makeLongConversationMessages(sessionA, 40);
    const allB = makeLongConversationMessages(sessionB, 5);
    let failOnce = true;
    const delayedA = createDeferred<ListSessionMessagesResponse__Output>();
    let interceptSwitch = false;

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async (sid: string) =>
        makeSnapshot(sid, sid === sessionA ? allA : allB, 20),
      ),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      markSessionRead: vi.fn().mockResolvedValue(undefined),
      listSessionMessages: vi.fn((sid: string, beforeSeq: string, limit: number) => {
        if (sid === sessionA && failOnce) {
          failOnce = false;
          return Promise.reject(new Error('network timeout'));
        }
        if (sid === sessionA && interceptSwitch) {
          interceptSwitch = false;
          return delayedA.promise;
        }
        return Promise.resolve(sliceMessagesPage(sid === sessionA ? allA : allB, beforeSeq, limit));
      }),
    } as unknown as VerdorClient);

    await useSessionStore.getState().selectSession(sessionA);
    expect(useSessionStore.getState().committedTurns).toHaveLength(10);

    // 1. 首次翻页失败：必须保留 hasMoreMessages=true、展示 olderMessagesError 且不丢失现有回合
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().loadingOlderMessages).toBe(false);
    expect(useSessionStore.getState().view.hasMoreMessages).toBe(true);
    expect(useSessionStore.getState().olderMessagesError).toContain('network timeout');
    expect(useSessionStore.getState().committedTurns).toHaveLength(10);

    // 2. 重试成功并同时并发收到新轮次实时帧，新旧消息双双保留
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().olderMessagesError).toBeNull();
    expect(useSessionStore.getState().committedTurns).toHaveLength(20);

    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: sessionA,
        seq: '81',
        timestampUnixMs: '1765000999000',
        turnId: 'turn-041',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'u-msg-041',
          clientCmdId: 'cmd-41',
          clientId: 'desktop-1',
          prompt: 'U041 实时并发新消息',
          mentions: [],
          attachments: [],
          sourceDeliveryIds: [],
        },
      } as unknown as SessionServerFrame__Output,
      {
        sessionId: sessionA,
        seq: '82',
        timestampUnixMs: '1765000999500',
        turnId: 'turn-041',
        event: 'turnSettled',
        turnSettled: { status: 'TURN_STATUS_COMPLETED', errorMessage: '' },
      } as unknown as SessionServerFrame__Output,
    ]);
    expect(useSessionStore.getState().committedTurns).toHaveLength(21);

    // 3. 切会话期间旧会话在途分页迟到：绝不污染会话 B
    interceptSwitch = true;
    const staleLoadA = useSessionStore.getState().loadOlderMessages();
    await useSessionStore.getState().selectSession(sessionB);
    delayedA.resolve(sliceMessagesPage(allA, '41', 20));
    await staleLoadA;
    expect(useSessionStore.getState().activeSessionId).toBe(sessionB);
    expect(useSessionStore.getState().committedTurns).toHaveLength(5);
  });

  it('guards hydrateSessionSnapshot against out-of-window/rolled-back recentEvents and dedupes live vs hydrated user ids', () => {
    const sessionId = 'sess-0148-hydrate';
    const all = makeLongConversationMessages(sessionId, 80);
    // recentEvents 故意混入早于 oldestMessageSeq(141) 的 T69/T70 事件与已被软归档的 T79-superseded 事件
    const recentEvents = [
      {
        sessionId,
        seq: '138',
        timestampUnixMs: '1765000138000',
        turnId: 'turn-069',
        event: 'textDelta',
        textDelta: { itemId: 'a-69', delta: '早于窗口的半轮孤儿回复' },
      },
      {
        sessionId,
        seq: '139',
        timestampUnixMs: '1765000139000',
        turnId: 'turn-070',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'u-msg-070',
          clientCmdId: 'cmd-70',
          clientId: 'desktop-1',
          prompt: 'U070 早于窗口的用户消息',
          mentions: [],
          attachments: [],
          sourceDeliveryIds: [],
        },
      },
      {
        sessionId,
        seq: '155',
        timestampUnixMs: '1765000155000',
        turnId: 'turn-079-rolled-back',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'u-msg-rb',
          clientCmdId: 'cmd-rb',
          clientId: 'desktop-1',
          prompt: '已回退软归档的消息绝不能复活',
          mentions: [],
          attachments: [],
          sourceDeliveryIds: [],
        },
      },
    ] as unknown as SessionServerFrame__Output[];

    const hydrated = hydrateSessionSnapshot(makeSnapshot(sessionId, all, 20, recentEvents));
    expect(hydrated.committedTurns.map((t) => t.turnId)).toEqual(
      Array.from({ length: 10 }, (_, idx) => `turn-${String(71 + idx).padStart(3, '0')}`),
    );
    expect(hydrated.activeTurn).toBeNull();

    // 验证 prependOlderSessionMessages 对错误 requestedBeforeSeq 直接拦截，且对裸 msgId vs msgId-text-0 去重不重复
    const staleRejected = prependOlderSessionMessages(
      hydrated,
      sliceMessagesPage(all, '101', 20),
      '101',
    );
    expect(staleRejected).toBe(hydrated);

    const withLiveUser = {
      ...hydrated,
      committedTurns: [
        {
          ...hydrated.committedTurns[0]!,
          items: [
            {
              id: 'u-msg-071',
              kind: 'user' as const,
              turnId: 'turn-071',
              text: 'U071 长对话历史校验',
              timestampUnixMs: 1765000142000,
            },
            ...hydrated.committedTurns[0]!.items.filter((i) => i.kind !== 'user'),
          ],
        },
        ...hydrated.committedTurns.slice(1),
      ],
    };
    const mergedSplit = prependOlderSessionMessages(
      withLiveUser,
      {
        messages: [all[140]!], // turn-071 的持久化 user 消息（id: u-msg-071-text-0）
        hasMore: true,
        oldestSeq: '140',
        continuationMarkers: [],
      },
      '141',
    );
    const turn71Users = mergedSplit.committedTurns
      .find((t) => t.turnId === 'turn-071')
      ?.items.filter((i) => i.kind === 'user');
    expect(turn71Users).toHaveLength(1);
  });
});
