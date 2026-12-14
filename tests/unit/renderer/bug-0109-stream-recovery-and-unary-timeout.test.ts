import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';
import { invokeConnectUnary } from '@/platform/web/rpc';
import { normalizeNoticeFrame, WebStreamHub } from '@/platform/web/streams';
import { useSessionStore } from '@/stores/session.store';

const originalSession = useSessionStore.getState();

afterEach(() => {
  useSessionStore.setState(originalSession);
  vi.restoreAllMocks();
});

describe('BUG 0109 · Web 一元超时、Web/Electron 断流快照恢复与 NoticeGap 对账', () => {
  it('Web invokeConnectUnary 在超时预算内主动 abort 并 reject，不永久挂起', async () => {
    const abortObserved = vi.fn();
    const hangingFetch: typeof globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortObserved();
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });

    await expect(
      invokeConnectUnary(
        {
          baseUrl: 'https://daemon.test.invalid',
          bearerToken: 'tok',
          fetchImpl: hangingFetch,
        },
        'verdor.core.v1.SessionService',
        'SendSessionCommand',
        { sessionId: 's-1' },
        { timeoutMs: 40 },
      ),
    ).rejects.toThrow(/超时/);
    expect(abortObserved).toHaveBeenCalledOnce();
  });

  it('Web WebStreamHub 收到 streamGap 或损坏 JSON 帧时自动拉快照并重建订阅', async () => {
    const hub = new WebStreamHub(5);
    const refreshed: Array<{ sessionId: string; reason: string; latestSeq: string }> = [];
    hub.onSessionSnapshotRefresh((ev) => {
      refreshed.push({
        sessionId: ev.sessionId,
        reason: ev.reason,
        latestSeq: ev.snapshot.latestSeq,
      });
    });

    const fetchSnapshot = vi.fn().mockResolvedValue({
      latestSeq: '42',
      session: null,
      messages: [],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      externalSubagents: [],
      availableCommands: [],
      recap: null,
      deliveryQueue: null,
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
    });
    hub.setSessionSnapshotFetcher(fetchSnapshot);

    const watchAfterSeqs: string[] = [];
    let callCount = 0;
    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      callCount += 1;
      const bodyBytes = init?.body as Uint8Array;
      const bodyStr = new TextDecoder().decode(bodyBytes.slice(5));
      watchAfterSeqs.push(JSON.parse(bodyStr).afterSeq);

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          if (callCount === 1) {
            const payload = JSON.stringify({
              sessionId: 'sess-gap',
              seq: '0',
              streamGap: { requestedAfterSeq: '1', latestSeq: '42', reason: 'slow' },
            });
            controller.enqueue(new TextEncoder().encode(payload + '\n'));
            controller.close();
          } else if (callCount === 2) {
            // 第二次模拟不可解析损坏帧，同样必须触发快照恢复
            controller.enqueue(new TextEncoder().encode('{corrupt-json-frame\n'));
            controller.close();
          }
          // 第三次保持打开
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    };

    hub.watchSession('sess-gap', '1', {
      baseUrl: 'https://daemon.test.invalid',
      bearerToken: null,
      fetchImpl: mockFetch,
    });

    await vi.waitFor(() => {
      expect(refreshed.length).toBeGreaterThanOrEqual(2);
    });
    expect(refreshed[0]).toEqual({ sessionId: 'sess-gap', reason: 'stream_gap', latestSeq: '42' });
    expect(refreshed[1]).toEqual({ sessionId: 'sess-gap', reason: 'reconnect', latestSeq: '42' });
    expect(watchAfterSeqs.slice(0, 3)).toEqual(['1', '42', '42']);
    hub.abortAllStreamsAndFlush();
  });

  it('Electron RpcStreamHub 在非 streamGap 断流（UNAVAILABLE / 静默 end）时自动拉快照并重连', async () => {
    const streams: Array<EventEmitter & { cancel: ReturnType<typeof vi.fn> }> = [];
    const watchSessionMock = vi.fn(() => {
      const s = Object.assign(new EventEmitter(), { cancel: vi.fn() });
      streams.push(s);
      return s;
    });
    const fakePool = {
      require: vi.fn(() => ({
        nodeId: 'local',
        session: { watchSession: watchSessionMock },
        buildMetadata: () => new grpc.Metadata(),
      })),
      has: vi.fn(() => true),
    };
    const fetchSessionSnapshot = vi.fn().mockResolvedValue({
      latestSeq: '99',
      session: null,
      messages: [],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      externalSubagents: [],
      availableCommands: [],
      recap: null,
      deliveryQueue: null,
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
    });

    const hub = new RpcStreamHub({
      pool: fakePool as never,
      fetchSessionSnapshot,
    });
    const refreshEvents: Array<{ sessionId: string; reason: string }> = [];
    hub.on('sessionSnapshotRefresh', (ev) => {
      refreshEvents.push({ sessionId: ev.sessionId, reason: ev.reason });
    });

    hub.watchSession('sess-e1', '5', 'local');
    expect(streams).toHaveLength(1);

    // 1. 模拟 UNAVAILABLE 断流
    const err = Object.assign(new Error('unavailable'), { code: grpc.status.UNAVAILABLE });
    streams[0].emit('error', err);

    await vi.waitFor(() => {
      expect(streams).toHaveLength(2);
    });
    expect(refreshEvents[0]).toEqual({ sessionId: 'sess-e1', reason: 'reconnect' });

    // 2. 模拟静默 end 断流
    streams[1].emit('end');
    await vi.waitFor(() => {
      expect(streams).toHaveLength(3);
    });
    expect(refreshEvents[1]).toEqual({ sessionId: 'sess-e1', reason: 'reconnect' });
    hub.stopAll();
  });

  it('SessionStore.handleNotice 收到 noticeGap 时触发会话列表与当前会话全量重同步', () => {
    const refreshSessions = vi.fn().mockResolvedValue([]);
    const selectSession = vi.fn().mockResolvedValue(null);
    useSessionStore.setState({
      activeSessionId: 'sess-active',
      refreshSessions: refreshSessions as never,
      selectSession: selectSession as never,
    });

    const frame = normalizeNoticeFrame({
      notice_id: '0',
      notice_gap: {
        requested_after_notice_id: '1',
        earliest_available_notice_id: '20',
        latest_notice_id: '532',
        reason: 'history truncated',
        required_resync_domains: ['sessions', 'approvals'],
      },
    });
    originalSession.handleNotice(frame);
    expect(refreshSessions).toHaveBeenCalledOnce();
    expect(selectSession).toHaveBeenCalledWith('sess-active');
  });
});
