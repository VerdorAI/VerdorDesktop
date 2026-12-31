import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUTOVER_COOLDOWN_MS,
  CutoverFenceController,
  dialOfflineDirectPair,
  raceStaggeredRoutes,
  resolveRouteBucketOrder,
} from '../../../src/main/routing';
import type { GrpcClientPool, NodeRpcConnection } from '../../../src/main/rpc/client-pool';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';
import { DirectCredentialsStore } from '../../../src/main/storage/direct-credentials';
import type { SafeStorageAdapter } from '../../../src/main/storage/hub-session';
import type {
  GetSessionSnapshotResponse__Output,
  HandshakeResponse__Output,
  SessionServerFrame__Output,
  WithNodeId,
} from '../../../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-orch-'));
  tempDirs.push(dir);
  return dir;
}

function makeFakeHandshake(daemonId: string): HandshakeResponse__Output {
  return {
    protocolVersion: 1, daemonId, daemonEpoch: 'ep-1', hostname: `${daemonId}-host`,
    capabilities: [], ephemeral: false, daemonVersion: '0.3.0', daemonOs: 'darwin',
    daemonArch: 'arm64', releaseChannel: 'stable', installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
    updatable: true, updateBlockedReason: '', remoteUpdateAllowed: true,
    activeTurnCount: 0, runningTaskCount: 0, homeDir: '',
  };
}

function makeMockStream() {
  return Object.assign(new EventEmitter(), { cancel: vi.fn() });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Stage 2A RouteOrchestrator: bucket policy, deferred Hub ticket, cert mismatch fallback & CutoverFence', () => {
  it('computes exact bucket ordering for all global and per-device routing policies', () => {
    const tsFirst = { lanFirst: true, remoteOrder: 'tailscale_first' as const, autoPromote: true };
    const relayFirst = { lanFirst: true, remoteOrder: 'relay_first' as const, autoPromote: true };
    const noLanRelay = { lanFirst: false, remoteOrder: 'relay_first' as const, autoPromote: true };

    expect(resolveRouteBucketOrder(tsFirst, 'inherit', { isLocal: true })).toEqual(['local_uds']);
    expect(
      resolveRouteBucketOrder(tsFirst, 'inherit', { directAuthReady: true, hasSshProfile: true, hasHubRelay: true }),
    ).toEqual(['lan', 'tailscale', 'custom_direct', 'ssh_tunnel', 'hub_zk_relay']);
    expect(
      resolveRouteBucketOrder(relayFirst, 'inherit', { directAuthReady: true, hasSshProfile: false, hasHubRelay: true }),
    ).toEqual(['lan', 'hub_zk_relay', 'tailscale', 'custom_direct']);
    expect(
      resolveRouteBucketOrder(noLanRelay, 'inherit', { directAuthReady: true, hasSshProfile: false, hasHubRelay: true }),
    ).toEqual(['hub_zk_relay', 'tailscale', 'lan', 'custom_direct']);
    expect(
      resolveRouteBucketOrder(tsFirst, 'direct_only', { directAuthReady: true, hasSshProfile: false, hasHubRelay: true }),
    ).toEqual(['lan', 'tailscale', 'custom_direct']);
    expect(
      resolveRouteBucketOrder(tsFirst, 'relay_only', { directAuthReady: true, hasHubRelay: true }),
    ).toEqual(['hub_zk_relay']);
    // macOS 本地网络权限受限时自动跳过 lan 桶
    expect(
      resolveRouteBucketOrder(tsFirst, 'lan_tailscale_relay', {
        directAuthReady: true, hasSshProfile: false, hasHubRelay: true, localNetworkPermissionDenied: true,
      }),
    ).toEqual(['tailscale', 'custom_direct', 'hub_zk_relay']);
  });

  it('defers Hub ticket allocation (never called at T=0ms when LAN succeeds within grace)', async () => {
    const dialHubRelay = vi.fn(async () => ({
      connection: { close: vi.fn() }, handshake: makeFakeHandshake('d-lan'),
      linkKind: 'hub_zk_relay' as const, endpointAddress: 'hub://d-lan', latencyMs: 80,
    }));

    const result = await raceStaggeredRoutes({
      daemonId: 'd-lan',
      buckets: ['lan', 'tailscale', 'hub_zk_relay'],
      endpoints: [
        { kind: 'lan', addr: '192.168.1.20:54321' },
        { kind: 'tailscale', addr: '100.64.2.9:54321' },
      ],
      directCredential: {
        daemonId: 'd-lan', credentialId: 'c1', bearerToken: 'vdir_tok', tokenPrefix: 'vdir_tok',
        certSha256: 'a'.repeat(64), certSpkiDerB64: '', cachedEndpoints: [],
        expiresUnixMs: 0, updatedUnixMs: Date.now(),
      },
      timings: { lanBudgetMs: 300, lanGraceMs: 120, tailscaleBudgetMs: 400, tailscaleGraceMs: 150 },
      dialDirect: async ({ addr, kind }) => {
        await new Promise((r) => setTimeout(r, 15));
        return {
          connection: { close: vi.fn() }, handshake: makeFakeHandshake('d-lan'),
          linkKind: kind === 'custom' ? 'custom_direct' : kind, endpointAddress: addr, latencyMs: 15,
        };
      },
      dialHubRelay,
    });

    expect(result.winner.linkKind).toBe('lan');
    expect(result.triedBuckets).toEqual(['lan']);
    expect(dialHubRelay).not.toHaveBeenCalled();
  });

  it('falls back to Hub E2EE on direct TLS certificate fingerprint mismatch without overwriting pinned cert', async () => {
    const onDirectCertMismatch = vi.fn();
    const dialHubRelay = vi.fn(async () => ({
      connection: { close: vi.fn() }, handshake: makeFakeHandshake('d-rot'),
      linkKind: 'hub_zk_relay' as const, endpointAddress: 'hub://d-rot', latencyMs: 55,
    }));

    const res = await raceStaggeredRoutes({
      daemonId: 'd-rot',
      buckets: ['lan', 'tailscale', 'hub_zk_relay'],
      endpoints: [
        { kind: 'lan', addr: '192.168.1.30:54321' },
        { kind: 'tailscale', addr: '100.64.2.10:54321' },
      ],
      directCredential: {
        daemonId: 'd-rot', credentialId: 'c2', bearerToken: 'vdir_old', tokenPrefix: 'vdir_old',
        certSha256: 'b'.repeat(64), certSpkiDerB64: '', cachedEndpoints: [],
        expiresUnixMs: 0, updatedUnixMs: Date.now(),
      },
      onDirectCertMismatch,
      dialDirect: async () => {
        throw new Error('TLS certificate SHA-256 fingerprint mismatch: got cccc, expected bbbb');
      },
      dialHubRelay,
    });

    expect(onDirectCertMismatch).toHaveBeenCalledTimes(1);
    expect(res.directCertMismatchFallback).toBe(true);
    expect(res.winner.linkKind).toBe('hub_zk_relay');
    expect(res.triedBuckets).toEqual(['lan', 'hub_zk_relay']);
    expect(dialHubRelay).toHaveBeenCalledTimes(1);
  });

  it('dialOfflineDirectPair races multi-addr candidates and persists issued vdir_ credential', async () => {
    const dir = makeTempDir();
    const safeStorage: SafeStorageAdapter = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s, 'utf8'),
      decryptString: (b) => b.toString('utf8'),
    };
    const credStore = new DirectCredentialsStore(path.join(dir, 'direct.enc.json'), safeStorage);
    const fp = 'e'.repeat(64);
    const uri = `verdor://direct/pair?id=daemon-off&fp=${fp}&addr=192.168.1.99:54321&addr=100.64.9.9:54321&label=Office#vpair_1234567890abcdef123456`;

    const res = await dialOfflineDirectPair({
      rawUri: uri, clientId: 'desktop-test', deviceName: 'MacBook', directCredentials: credStore,
      exchangeOnEndpoint: async ({ addr, pairCode }) => {
        expect(pairCode).toBe('vpair_1234567890abcdef123456');
        if (addr.startsWith('192.168.')) throw new Error('ECONNREFUSED');
        return {
          credentialId: 'cred-off-1', bearerToken: 'vdir_issued_token_xyz', tokenPrefix: 'vdir_issued',
          certSha256: fp, certSpkiDer: Buffer.from('mock-spki-der'),
          directEndpoints: [{ kind: 'tailscale', addr: '100.64.9.9:54321' }],
          expiresUnixMs: String(Date.now() + 30 * 86_400_000),
        };
      },
    });

    expect(res.daemonId).toBe('daemon-off');
    expect(res.winningEndpoint.addr).toBe('100.64.9.9:54321');
    expect(res.label).toBe('Office');
    expect(credStore.get('daemon-off')?.bearerToken).toBe('vdir_issued_token_xyz');
    expect(credStore.get('daemon-off')?.certSpkiDerB64).toBe(Buffer.from('mock-spki-der').toString('base64'));
  });

  it('CutoverFenceController enforces Handshake-only pre-warm, browser safe window, single-path zero-dup reattach, drain & 15s cooldown', async () => {
    let nowMs = 1_750_000_000_000;
    const noticeCalls: Array<{ connTag: string; afterNoticeId: string }> = [];
    const sessionCalls: Array<{ connTag: string; afterSeq: string }> = [];
    const bgCalls: Array<{ connTag: string; afterOffset: string }> = [];

    const makeConn = (tag: string, endpoint: string) => {
      const noticeStreams: ReturnType<typeof makeMockStream>[] = [];
      const sessionStreams: ReturnType<typeof makeMockStream>[] = [];
      const bgStreams: ReturnType<typeof makeMockStream>[] = [];
      const close = vi.fn(async () => {});
      const conn = {
        nodeId: 'daemon-cut',
        dialed: { endpointAddress: endpoint, targetKind: 'direct_tcp' as const },
        node: {
          handshake: vi.fn((_req: unknown, _md: unknown, _opt: unknown, cb: (e: null, r: HandshakeResponse__Output) => void) => {
            cb(null, makeFakeHandshake('daemon-cut'));
          }),
        },
        notice: {
          watchNotices: vi.fn((req: { afterNoticeId: string }) => {
            noticeCalls.push({ connTag: tag, afterNoticeId: req.afterNoticeId });
            const s = makeMockStream();
            noticeStreams.push(s);
            return s;
          }),
        },
        callback: { subscribeCallbacks: vi.fn(() => makeMockStream()) },
        session: {
          watchSession: vi.fn((req: { afterSeq: string }) => {
            sessionCalls.push({ connTag: tag, afterSeq: req.afterSeq });
            const s = makeMockStream();
            sessionStreams.push(s);
            return s;
          }),
        },
        background: {
          watchBackground: vi.fn((req: { afterOffset: string }) => {
            bgCalls.push({ connTag: tag, afterOffset: req.afterOffset });
            const s = makeMockStream();
            bgStreams.push(s);
            return s;
          }),
        },
        buildMetadata: () => new grpc.Metadata(),
        buildCallOptions: () => ({}),
        close,
      } as unknown as NodeRpcConnection;
      return { conn, noticeStreams, sessionStreams, bgStreams, close };
    };

    const oldLink = makeConn('old-relay', 'hub://daemon-cut');
    const newLink = makeConn('new-lan', '192.168.1.50:54321');
    let currentConn: NodeRpcConnection = oldLink.conn;

    let releaseActionStream!: () => void;
    const drainPromise = new Promise<boolean>((resolve) => {
      releaseActionStream = () => resolve(true);
    });

    const mockPool = {
      getClientId: () => 'desktop-cut',
      getClientVersion: () => '0.3.0',
      getActiveNodeId: () => 'daemon-cut',
      has: (id?: string) => (id ?? 'daemon-cut') === 'daemon-cut',
      require: () => currentConn,
      swapConnection: (_nodeId: string, nextConn: NodeRpcConnection) => {
        const prev = currentConn;
        currentConn = nextConn;
        return prev;
      },
      waitForConnectionDrain: vi.fn(() => drainPromise),
    } as unknown as GrpcClientPool;

    const hub = new RpcStreamHub({
      pool: mockPool,
      coalesceWindowMs: 1,
      fetchSessionSnapshot: async () => ({ latestSeq: '10' }) as GetSessionSnapshotResponse__Output,
    });
    const emittedSessionFrames: WithNodeId<SessionServerFrame__Output>[] = [];
    hub.on('sessionFrame', (f) => emittedSessionFrames.push(f));

    // 1. 在旧通道上挂载 3 类观测流并推进精确水位
    hub.startWatchNotices('0', 'daemon-cut');
    hub.watchSession('sess-1', '0', 'daemon-cut');
    hub.watchBackground('task-1', '0', 'daemon-cut');
    oldLink.noticeStreams[0]!.emit('data', { noticeId: '77', payload: 'heartbeat', heartbeat: { daemonEpoch: 'ep-1' } });
    oldLink.sessionStreams[0]!.emit('data', {
      sessionId: 'sess-1', seq: '10', timestampUnixMs: '100', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: 'Hello', subagentId: '' },
    });
    oldLink.bgStreams[0]!.emit('data', {
      taskId: 'task-1', offset: '256', timestampUnixMs: '100', event: 'heartbeat', heartbeat: {},
    });

    // 2. 验证 Browser Use 在途指令安全窗口阻断且预热不挂观测流
    let browserBusy = true;
    const detachBrowserBridge = vi.fn();
    const reattachBrowserBridge = vi.fn();
    const fence = new CutoverFenceController({
      pool: mockPool, streams: hub,
      hasInFlightBrowserCommand: () => browserBusy,
      waitForBrowserCommandIdle: async () => !browserBusy,
      detachBrowserBridge, reattachBrowserBridge,
      now: () => nowMs, cooldownMs: CUTOVER_COOLDOWN_MS,
    });

    const busyCandidate = makeConn('busy-cand', '192.168.1.51:54321');
    const deferred = await fence.executeCutover({
      nodeId: 'daemon-cut', expectedDaemonId: 'daemon-cut', targetLinkKind: 'lan',
      dialCandidate: async () => busyCandidate.conn,
    });
    expect(deferred.ok).toBe(false);
    if (!deferred.ok) expect(deferred.reason).toBe('browser_command_in_flight');
    expect(busyCandidate.close).toHaveBeenCalledTimes(1);
    expect(busyCandidate.noticeStreams).toHaveLength(0);
    expect(busyCandidate.sessionStreams).toHaveLength(0);

    // 3. Browser 空闲后执行单路切流
    browserBusy = false;
    const cutRes = await fence.executeCutover({
      nodeId: 'daemon-cut', expectedDaemonId: 'daemon-cut', targetLinkKind: 'lan',
      dialCandidate: async () => newLink.conn,
    });
    expect(cutRes.ok).toBe(true);
    if (!cutRes.ok) return;
    expect(cutRes.channelGen).toBe(1);
    expect(detachBrowserBridge).toHaveBeenCalledWith('daemon-cut');
    expect(reattachBrowserBridge).toHaveBeenCalledWith('daemon-cut');
    expect(oldLink.noticeStreams[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(oldLink.sessionStreams[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(oldLink.bgStreams[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(noticeCalls[1]).toEqual({ connTag: 'new-lan', afterNoticeId: '77' });
    expect(sessionCalls[1]).toEqual({ connTag: 'new-lan', afterSeq: '10' });
    expect(bgCalls[1]).toEqual({ connTag: 'new-lan', afterOffset: '256' });

    // 4. 新通道即使重放 seq=10 也被 SessionStreamCoalescer 幂等丢弃（绝不拼出 "HelloHello"）
    newLink.sessionStreams[0]!.emit('data', {
      sessionId: 'sess-1', seq: '10', timestampUnixMs: '101', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: 'Hello', subagentId: '' },
    });
    newLink.sessionStreams[0]!.emit('data', {
      sessionId: 'sess-1', seq: '11', timestampUnixMs: '102', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: ' World', subagentId: '' },
    });
    hub.getCoalescer().flushAll();
    expect(emittedSessionFrames.map((f) => f.textDelta?.delta ?? '').join('')).toBe('Hello World');

    // 5. 旧连接等待在途动作流排空后再 close
    expect(oldLink.close).not.toHaveBeenCalled();
    releaseActionStream();
    await cutRes.drainedPromise;
    expect(oldLink.close).toHaveBeenCalledTimes(1);

    // 6. 验证 15 秒切链冷却期拦截
    nowMs += 5_000;
    const cooldownBlocked = await fence.executeCutover({
      nodeId: 'daemon-cut', expectedDaemonId: 'daemon-cut', targetLinkKind: 'lan',
      dialCandidate: async () => newLink.conn,
    });
    expect(cooldownBlocked.ok).toBe(false);
    if (!cooldownBlocked.ok) {
      expect(cooldownBlocked.reason).toBe('cooldown_active');
      expect(cooldownBlocked.remainingCooldownMs).toBe(10_000);
    }

    hub.stopAll();
  });
});
