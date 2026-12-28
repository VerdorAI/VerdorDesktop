import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeEnvelope } from '@connectrpc/connect/protocol';
import type { ConnectionState } from '@shared/types/index';
import { createWebAdapter } from '@/platform/web';
import {
  WEB_NOTICE_WATCHDOG_HARD_MS,
  WEB_NOTICE_WATCHDOG_LEGACY_HARD_MS,
  WEB_NOTICE_WATCHDOG_LEGACY_SOFT_MS,
  WEB_NOTICE_WATCHDOG_SOFT_MS,
} from '@/platform/web/streams';

const ENC = new TextEncoder();

interface ControllableNoticeStream {
  readonly response: Response;
  pushFrame: (frame: object) => void;
  close: () => void;
  readonly cancelled: ReturnType<typeof vi.fn>;
}

function createNoticeStream(): ControllableNoticeStream {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
    cancel: cancelled,
  });
  return {
    response: new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/connect+json' },
    }),
    pushFrame(frame: object) {
      ctrl.enqueue(encodeEnvelope(0, ENC.encode(JSON.stringify(frame))));
    },
    close() {
      ctrl.close();
    },
    cancelled,
  };
}

function makeHandshake(daemonId = 'daemon-web-1', daemonEpoch = 'ep-1') {
  return {
    protocolVersion: 1,
    daemonId,
    daemonEpoch,
    hostname: 'web-node',
    capabilities: [],
    ephemeral: false,
    daemonVersion: '0.5.0',
    daemonOs: 'linux',
    daemonArch: 'amd64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_STANDALONE' as const,
    updatable: false,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
  };
}

describe('design/0094 · 纯 Web SPA 同源节点保活、自适应旧版 25s、visibilitychange 与 Hub 双源仲裁', () => {
  const origDocument = (globalThis as { document?: unknown }).document;
  let visibilityState: 'visible' | 'hidden' = 'visible';
  const visibilityListeners = new Set<() => void>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
    visibilityState = 'visible';
    visibilityListeners.clear();
    (globalThis as { document?: unknown }).document = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type: string, fn: () => void) {
        if (type === 'visibilitychange') visibilityListeners.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        if (type === 'visibilitychange') visibilityListeners.delete(fn);
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  function emitVisibility(next: 'visible' | 'hidden') {
    visibilityState = next;
    for (const fn of visibilityListeners) fn();
  }

  it('无 onNotice 监听也常驻 WatchNotices、退订全部监听不拆流、22s 软探活不覆写旧版 25s 心跳间隔并自动升档 32s/45s', async () => {
    const noticeStreams: ControllableNoticeStream[] = [];
    let handshakeCount = 0;

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/Handshake')) {
        handshakeCount += 1;
        return Response.json(makeHandshake('daemon-web-1', 'ep-1'));
      }
      if (url.endsWith('/ListHarnesses')) {
        return Response.json({ harnesses: [] });
      }
      if (url.endsWith('/WatchNotices')) {
        const s = createNoticeStream();
        noticeStreams.push(s);
        return s.response;
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null });
    try {
      // 1. 建连前零 onNotice 监听，建连后仍自动启动 WatchNotices
      await adapter.connect({
        mode: 'remote',
        remote: { transport: 'connect_https', baseUrl: 'https://web.example.test', bearerToken: 'tok-1' },
      });
      expect(noticeStreams).toHaveLength(1);
      expect(handshakeCount).toBe(1);

      // 2. 订阅后全部退订 onNotice 绝不拆除节点保活流
      const unsub = adapter.onNotice(() => {});
      unsub();
      expect(noticeStreams[0].cancelled).not.toHaveBeenCalled();

      // 3. t=0s 推送首帧 heartbeat；t=22s 软超时触发单飞 Handshake(5s) 成功续活（不进 reconnecting）
      noticeStreams[0].pushFrame({ noticeId: 'hb-1', payload: 'heartbeat', heartbeat: { daemonEpoch: 'ep-1' } });
      await vi.advanceTimersByTimeAsync(WEB_NOTICE_WATCHDOG_SOFT_MS);
      expect(handshakeCount).toBe(2);
      const stateAfterProbe = await adapter.getConnectionState();
      expect(Boolean(stateAfterProbe.reconnecting)).toBe(false);
      expect(typeof stateAfterProbe.lastHeartbeatUnixMs).toBe('number');

      // 4. t=25s 旧版 Daemon 第 2 帧 heartbeat 到达 -> 升档至 32s/45s，再等 22s 不触发软探活
      await vi.advanceTimersByTimeAsync(3_000);
      noticeStreams[0].pushFrame({ noticeId: 'hb-2', payload: 'heartbeat', heartbeat: { daemonEpoch: 'ep-1' } });
      await Promise.resolve();
      const before22s = handshakeCount;
      await vi.advanceTimersByTimeAsync(WEB_NOTICE_WATCHDOG_SOFT_MS);
      expect(handshakeCount).toBe(before22s);

      // 推进至 32s 触发升档软探活
      await vi.advanceTimersByTimeAsync(WEB_NOTICE_WATCHDOG_LEGACY_SOFT_MS - WEB_NOTICE_WATCHDOG_SOFT_MS);
      expect(handshakeCount).toBe(before22s + 1);
      expect(WEB_NOTICE_WATCHDOG_HARD_MS).toBe(35_000);
      expect(WEB_NOTICE_WATCHDOG_LEGACY_HARD_MS).toBe(45_000);
    } finally {
      adapter.dispose();
    }
  });

  it('软探活失败转 reconnecting 并 60s 收敛 passiveDisconnect 终态，401/UNAUTHENTICATED 立即快败', async () => {
    const noticeStreams: ControllableNoticeStream[] = [];
    let failHandshake = false;
    let unauthenticatedNotice = false;

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/Handshake')) {
        if (failHandshake) throw new Error('network down');
        return Response.json(makeHandshake('daemon-web-2', 'ep-1'));
      }
      if (url.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
      if (url.endsWith('/WatchNotices')) {
        if (unauthenticatedNotice) {
          return new Response(JSON.stringify({ code: 'unauthenticated', message: 'token expired' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const s = createNoticeStream();
        noticeStreams.push(s);
        return s.response;
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null });
    const states: ConnectionState[] = [];
    adapter.onConnectionState((s) => states.push({ ...s }));
    try {
      await adapter.connect({
        mode: 'remote',
        remote: { transport: 'connect_https', baseUrl: 'https://web2.example.test', bearerToken: 'tok-2' },
      });

      // 1. 软超时 + Handshake 失败立即转 reconnecting，并在 60s 后收敛 passiveDisconnect error
      failHandshake = true;
      await vi.advanceTimersByTimeAsync(WEB_NOTICE_WATCHDOG_SOFT_MS);
      expect(states.some((s) => s.reconnecting === true)).toBe(true);

      await vi.advanceTimersByTimeAsync(60_500);
      const after60s = await adapter.getConnectionState();
      expect(after60s.status).toBe('error');
      expect(after60s.reconnecting).toBe(false);
      expect(after60s.passiveDisconnect).toBe(true);

      // 2. 重连成功后收到 HTTP 401 UNAUTHENTICATED 立即快败（无需等 60s）
      failHandshake = false;
      await adapter.connect({
        mode: 'remote',
        remote: { transport: 'connect_https', baseUrl: 'https://web2.example.test', bearerToken: 'tok-2' },
      });
      unauthenticatedNotice = true;
      noticeStreams.at(-1)?.close();
      await vi.advanceTimersByTimeAsync(1_500);
      const after401 = await adapter.getConnectionState();
      expect(after401.status).toBe('error');
      expect(after401.passiveDisconnect).toBe(true);
    } finally {
      adapter.dispose();
    }
  });

  it('visibilitychange 后台暂缓判死、切回可见且静默 >15s 触发单飞 Handshake(5s)，并校验 Web Hub relayReconnectPromise 双源仲裁', async () => {
    const noticeStreams: ControllableNoticeStream[] = [];
    let handshakeCount = 0;

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/Handshake')) {
        handshakeCount += 1;
        return Response.json(makeHandshake('daemon-web-vis', 'ep-1'));
      }
      if (url.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
      if (url.endsWith('/WatchNotices')) {
        const s = createNoticeStream();
        noticeStreams.push(s);
        return s.response;
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null });
    try {
      await adapter.connect({
        mode: 'remote',
        remote: { transport: 'connect_https', baseUrl: 'https://vis.example.test', bearerToken: 'tok-v' },
      });
      expect(handshakeCount).toBe(1);

      // 1. 切入后台标签页，经过 40s 也不触发软/硬超时判死
      emitVisibility('hidden');
      await vi.advanceTimersByTimeAsync(40_000);
      expect(handshakeCount).toBe(1);
      expect((await adapter.getConnectionState()).status).toBe('connected');

      // 2. 切回前台且静默 >15s：立即单飞 Handshake(5s) 校验并刷新心跳时间
      emitVisibility('visible');
      await vi.advanceTimersByTimeAsync(50);
      expect(handshakeCount).toBe(2);
      expect(Boolean((await adapter.getConnectionState()).reconnecting)).toBe(false);

      // 3. Web Hub 双源仲裁：当 slot.relayReconnectPromise 在途时，WatchNotices 断流不触发独立 60s 终态判死
      const internal = adapter as unknown as {
        nodeSlots: Map<string, { relayReconnectPromise: Promise<void> | null; connectionState: ConnectionState }>;
      };
      const slot = internal.nodeSlots.get('daemon-web-vis')!;
      let releaseRelay!: () => void;
      slot.relayReconnectPromise = new Promise<void>((r) => {
        releaseRelay = r;
      });
      noticeStreams.at(-1)?.close();
      await vi.advanceTimersByTimeAsync(65_000);
      expect(slot.connectionState.status).toBe('connected');
      slot.relayReconnectPromise = null;
      releaseRelay();
    } finally {
      adapter.dispose();
    }
  });
});
