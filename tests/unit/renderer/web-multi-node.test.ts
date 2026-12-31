import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import { bytesToBase64, formatPubKeyFingerprint } from '@shared/relay';
import type {
  ArtifactEventFrameDto,
  CallbackFrame__Output,
  DevicesStateSnapshot,
  NoticeFrame__Output,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  StreamErrorEvent,
  WithNodeId,
} from '@shared/types/index';
import { isUnsupportedInWebRuntimeError, UNSUPPORTED_IN_WEB_RUNTIME } from '@/platform/capabilities';
import {
  createWebAdapter,
  WEB_DEVICES_STORAGE_KEY,
  WEB_HUB_SESSION_STORAGE_KEY,
  WEB_PREFERENCES_STORAGE_KEY,
} from '@/platform/web';

const ENC = new TextEncoder();

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
}

function makeFramedStream(frames: object[], endError?: { code: string; message: string }): Response {
  const chunks = frames.map((item) => encodeEnvelope(0, ENC.encode(JSON.stringify(item))));
  chunks.push(encodeEnvelope(endStreamFlag, ENC.encode(JSON.stringify(endError ? { error: endError } : {}))));
  const merged = new Uint8Array(chunks.reduce((sum, c) => sum + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
  return new Response(merged, { status: 200, headers: { 'Content-Type': 'application/connect+json' } });
}

function makeMockWindow(localStorageMock: Storage): unknown {
  return {
    localStorage: localStorageMock,
    location: { origin: 'https://web.verdor.dev' },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

function makeRelayHandshake(daemonId: string) {
  return {
    protocolVersion: 1, daemonId, daemonEpoch: `ep-${daemonId}`, hostname: daemonId,
    capabilities: [], ephemeral: false, daemonVersion: '0.4.0', daemonOs: 'linux',
    daemonArch: 'amd64', releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_STANDALONE' as const,
    updatable: false, updateBlockedReason: '', remoteUpdateAllowed: false,
    activeTurnCount: 0, runningTaskCount: 0, homeDir: '',
  };
}

describe('Stage 2C · WebConnectAdapter 多活连接池、forNode 路由、NodeInfo 解码与流 nodeId 隔离', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = originalWindow;
  });

  it('并行 connectDevice、forNode 隔离路由、直连凭据 RPC、硬上限 12 与单槽断开不影响他槽', async () => {
    const localStorageMock = createMemoryStorage();
    (globalThis as { window?: unknown }).window = makeMockWindow(localStorageMock);

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      const daemonId = url.host.split('.')[0] || 'daemon-x';
      const path = url.pathname;
      if (path.endsWith('/Handshake')) {
        return Response.json({
          ...makeRelayHandshake(daemonId),
          hostname: `host-${daemonId}`,
          updatable: true,
          remoteUpdateAllowed: true,
        });
      }
      if (path.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
      if (path.endsWith('/GetIdentity')) return Response.json({ daemonId, hostname: `host-${daemonId}` });
      if (path.endsWith('/ListProjects')) return Response.json({ projects: [{ projectId: `proj-${daemonId}`, name: daemonId }] });
      if (path.endsWith('/ListArtifacts')) return Response.json({ artifacts: [{ artifactId: `art-${daemonId}`, title: daemonId, typeName: 'markdown' }] });
      if (path.endsWith('/ListDirectCredentials')) {
        return Response.json({
          credentials: [{
            credential_id: `cred-${daemonId}`, client_id: 'desktop-1', device_name: 'MacBook',
            client_kind: 'desktop', token_prefix: 'vdir_Ab12',
            created_unix_ms: '1700000001000', last_used_unix_ms: '1700000002000', expires_unix_ms: '1700999999000',
          }],
        });
      }
      if (path.endsWith('/RevokeDirectCredential')) return Response.json({ revoked: true });
      if (path.endsWith('/CreateDirectPairLink')) {
        return Response.json({
          pair_uri: `verdor://direct/pair?id=${daemonId}#vpair_secret`, expires_unix_ms: '1700000600000',
          cert_sha256: 'aa'.repeat(32), direct_endpoints: [{ kind: 'lan', addr: '192.168.1.10:51234' }],
        });
      }
      if (path.endsWith('/CheckDaemonUpdate')) {
        return Response.json({ currentVersion: '0.4.0', latestVersion: '0.5.0', hasUpdate: true, daemonOs: 'linux', daemonArch: 'amd64', channel: 'stable' });
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null });
    const snapshots: DevicesStateSnapshot[] = [];
    const unsubDevices = adapter.devices.onDevicesStateChanged((s) => snapshots.push(s));

    try {
      await adapter.saveProfile({ id: 'pa', name: 'A', transport: 'connect_https', address: 'https://daemon-a.test' });
      await adapter.saveProfile({ id: 'pb', name: 'B', transport: 'connect_https', address: 'https://daemon-b.test' });
      await adapter.saveProfile({ id: 'ptcp', name: 'TCP', transport: 'direct_tcp', address: '10.0.0.8:7443', certSha256: 'bb'.repeat(32) });

      expect((await adapter.devices.listDevices()).map((d) => d.deviceId)).toEqual(['profile:pa', 'profile:pb']);
      await expect(adapter.devices.connectDevice('profile:ptcp')).rejects.toSatisfy(
        (err: unknown) => isUnsupportedInWebRuntimeError(err) && (err as { code?: string }).code === UNSUPPORTED_IN_WEB_RUNTIME,
      );
      await expect(adapter.devices.consumeDirectPairLink('verdor://direct/pair?id=x#vpair_1')).rejects.toSatisfy(
        (err: unknown) => isUnsupportedInWebRuntimeError(err),
      );

      const devA = await adapter.devices.connectDevice('profile:pa');
      const devB = await adapter.devices.connectDevice('profile:pb');
      expect(devA).toMatchObject({ deviceId: 'daemon-a', transportLabel: 'HTTPS 直连', isLocal: false, status: 'connected' });
      expect(devB).toMatchObject({ deviceId: 'daemon-b', status: 'connected' });

      const stateBoth = await adapter.devices.getDevicesState();
      expect(stateBoth).toMatchObject({ activeDeviceIds: ['daemon-a', 'daemon-b'], maxSoftConcurrent: 6, maxHardConcurrent: 12 });
      expect(snapshots.length).toBeGreaterThan(0);

      const [idA, idB, projA, projB, artA, artB] = await Promise.all([
        adapter.forNode('daemon-a').getIdentity(),
        adapter.forNode('daemon-b').getIdentity(),
        adapter.forNode('daemon-a').project!.listProjects(),
        adapter.forNode('daemon-b').project!.listProjects(),
        adapter.forNode('daemon-a').artifact!.listArtifacts(),
        adapter.forNode('daemon-b').artifact!.listArtifacts(),
      ]);
      expect([idA.daemonId, idB.daemonId]).toEqual(['daemon-a', 'daemon-b']);
      expect([projA.projects[0]?.projectId, projB.projects[0]?.projectId]).toEqual(['proj-daemon-a', 'proj-daemon-b']);
      expect([artA.artifacts[0]?.artifactId, artB.artifacts[0]?.artifactId]).toEqual(['art-daemon-a', 'art-daemon-b']);
      expect(adapter.forNode('daemon-a')).toBe(adapter.forNode('daemon-a'));
      await expect(adapter.forNode('daemon-missing').getIdentity()).rejects.toThrow(/尚未连接/);

      expect((await adapter.devices.listDirectCredentials('daemon-b'))[0]).toMatchObject({ credentialId: 'cred-daemon-b', tokenPrefix: 'vdir_Ab12' });
      expect(await adapter.devices.revokeDirectCredential('daemon-b', 'cred-daemon-b')).toBe(true);
      const pairLink = await adapter.devices.generateDirectPairLink('daemon-a', 900);
      expect(pairLink).toMatchObject({ directEndpoints: [{ kind: 'lan', addr: '192.168.1.10:51234' }] });
      expect(pairLink.pairUri).toContain('daemon-a');
      expect((await adapter.devices.probeDeviceRoutes('daemon-a')).activeLinkKind).toBe('connect_https');
      expect((await adapter.updater.checkForUpdates({ force: true, targetNodeId: 'daemon-b' })).servicesByNodeId?.['daemon-b']?.latestVersion).toBe('0.5.0');

      // 仅断开 daemon-a，确认 daemon-b 保持在线且继续可调度 RPC
      await adapter.devices.disconnectDevice('daemon-a');
      expect((await adapter.devices.getDevicesState()).activeDeviceIds).toEqual(['daemon-b']);
      await expect(adapter.forNode('daemon-a').getIdentity()).rejects.toThrow(/尚未连接/);
      expect((await adapter.forNode('daemon-b').getIdentity()).daemonId).toBe('daemon-b');

      // 验证多活硬上限 12 台限制
      for (let i = 1; i <= 11; i++) {
        await adapter.saveProfile({ id: `px-${i}`, name: `X${i}`, transport: 'connect_https', address: `https://dx-${i}.test` });
        await adapter.devices.connectDevice(`profile:px-${i}`);
      }
      await adapter.saveProfile({ id: 'px-over', name: 'Over', transport: 'connect_https', address: 'https://dx-over.test' });
      await expect(adapter.devices.connectDevice('profile:px-over')).rejects.toThrow(/12/);
    } finally {
      unsubDevices();
      unsubDevices();
      adapter.dispose();
    }
  });

  it('hub-client 解码 NodeInfo 字段 9..12 并维护按 daemonId 隔离的多 Hub 隧道池', async () => {
    const pubA = new Uint8Array(32).fill(0x31);
    const pubB = new Uint8Array(32).fill(0x42);
    const sigB64 = bytesToBase64(new Uint8Array([1, 2, 3, 4, 5, 6]));
    const sessionStorageMock = createMemoryStorage();
    sessionStorageMock.setItem(
      WEB_HUB_SESSION_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        sessions: [
          { hubUrl: 'https://hub-1.example.com', grantId: 'g-1', clientName: 'W1', userId: 'u1', username: 'a', role: 'owner', refreshToken: 'rt-1', refreshExpiresMs: 9_999_999_999_999 },
          { hubUrl: 'https://hub-2.example.com', grantId: 'g-2', clientName: 'W2', userId: 'u2', username: 'b', role: 'owner', refreshToken: 'rt-2', refreshExpiresMs: 9_999_999_999_999 },
        ],
      }),
    );

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/oauth/token')) return Response.json({ access_token: 'at', access_expires_ms: '9999999999999', refresh_token: 'rt', refresh_expires_ms: '9999999999999' });
      if (url.endsWith('/oauth/revoke')) return Response.json({ revoked: true });
      if (url.includes('hub-1.example.com') && url.endsWith('/ListMyNodes')) {
        return Response.json({
          nodes: [{
            daemonId: 'hub-daemon-1', hostname: 'mac-studio', osArch: 'darwin/arm64',
            daemonStaticPubkey: bytesToBase64(pubA), pubkeyFingerprint: formatPubKeyFingerprint(pubA),
            online: true, lastSeenUnixMs: '1700000100000', relayTokenId: 'tok-1',
            directEndpoints: [{ kind: 'lan', addr: '192.168.1.20:51234' }, { kind: 'tailscale', addr: '100.64.0.9:51234' }, { kind: 'invalid', addr: '1.2.3.4:80' }],
            directCertSha256: 'AB'.repeat(32), directMetaTsMs: '1700000100555', directMetaSig: sigB64,
          }],
        });
      }
      if (url.includes('hub-2.example.com') && url.endsWith('/ListMyNodes')) {
        return Response.json({
          nodes: [{
            daemon_id: 'hub-daemon-2', hostname: 'ubuntu-gpu', os_arch: 'linux/amd64',
            daemon_static_pubkey: bytesToBase64(pubB), online: true, last_seen_unix_ms: '1700000200000',
            relay_token_id: 'tok-2', direct_endpoints: [{ kind: 'custom', addr: '10.10.0.5:51234' }],
            direct_cert_sha256: 'cd'.repeat(32), direct_meta_ts_ms: '1700000200666', direct_meta_sig: sigB64,
          }],
        });
      }
      if (url.endsWith('/OpenRelaySession')) {
        const isH1 = url.includes('hub-1.example.com');
        return Response.json({
          sessionId: isH1 ? 'rs-1' : 'rs-2',
          clientTicket: isH1 ? 'tk-1' : 'tk-2',
          daemonStaticPubkey: bytesToBase64(isH1 ? pubA : pubB),
          relayWsPath: '/bridge/v1/relay/client',
          expiresAtUnixMs: '9999999999999',
        });
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: mockFetch,
      hubSessionStorage: sessionStorageMock,
      hubZkRelayConnector: async (cfg) => makeRelayHandshake(cfg.nodeId),
    });

    try {
      const nodes = await adapter.hub.listMyNodes();
      expect(nodes[0]).toMatchObject({
        daemonId: 'hub-daemon-1',
        directEndpoints: [{ kind: 'lan', addr: '192.168.1.20:51234' }, { kind: 'tailscale', addr: '100.64.0.9:51234' }],
        directCertSha256: 'ab'.repeat(32),
        directMetaTsMs: 1700000100555,
        directMetaSigB64: sigB64,
      });
      expect(nodes[1]).toMatchObject({
        daemonId: 'hub-daemon-2',
        directEndpoints: [{ kind: 'custom', addr: '10.10.0.5:51234' }],
        directCertSha256: 'cd'.repeat(32),
        directMetaTsMs: 1700000200666,
        directMetaSigB64: sigB64,
      });

      await adapter.devices.connectDevice('hub-daemon-1');
      await adapter.devices.connectDevice('hub-daemon-2');
      expect((await adapter.devices.getDevicesState()).activeDeviceIds).toEqual(['hub-daemon-1', 'hub-daemon-2']);

      // 解绑 hub-1 仅断开 hub-daemon-1，不覆盖/误伤 hub-daemon-2
      await adapter.hub.unpair('https://hub-1.example.com');
      expect((await adapter.devices.getDevicesState()).activeDeviceIds).toEqual(['hub-daemon-2']);
    } finally {
      adapter.dispose();
    }
  });

  it('全量流事件帧按归属槽位注入 nodeId 且同 sessionId 跨节点永不合批；非密元数据持久化零密钥泄漏', async () => {
    const localStorageMock = createMemoryStorage();
    (globalThis as { window?: unknown }).window = makeMockWindow(localStorageMock);

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      const nodeId = url.host === 'a.test' ? 'node-a' : 'node-b';
      if (url.pathname.endsWith('/Handshake')) return Response.json({ protocolVersion: 1, daemonId: nodeId, daemonEpoch: `ep-${nodeId}` });
      if (url.pathname.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
      if (url.pathname.endsWith('/WatchSession')) {
        return makeFramedStream([{ sessionId: 'shared-sess', seq: '1', turnId: 't1', textDelta: { itemId: 'i1', delta: `msg-${nodeId}` } }]);
      }
      if (url.pathname.endsWith('/WatchNotices')) return makeFramedStream([{ noticeId: '10', heartbeat: { daemonEpoch: `ep-${nodeId}` } }]);
      if (url.pathname.endsWith('/SubscribeCallbacks')) return makeFramedStream([{ callbackId: '1', sessionId: 'shared-sess', heartbeat: { daemonEpoch: `ep-${nodeId}` } }]);
      if (url.pathname.endsWith('/WatchBackground')) {
        return makeFramedStream([{ taskId: 'task-1', offset: '1', ptyOutput: { data: btoa(nodeId) } }], { code: 'not_found', message: `ended-${nodeId}` });
      }
      if (url.pathname.endsWith('/WatchArtifactEvents')) {
        return makeFramedStream([{ eventSeq: '1', timestampUnixMs: '1700000000000', writing: { artifactId: `art-${nodeId}` } }]);
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null, streamBatchWindowMs: 16 });
    const sessionFrames: Array<WithNodeId<SessionServerFrame__Output>> = [];
    const notices: Array<WithNodeId<NoticeFrame__Output>> = [];
    const callbacks: Array<WithNodeId<CallbackFrame__Output>> = [];
    const bgFrames: Array<WithNodeId<SerializedBackgroundFrame>> = [];
    const artifactEvents: Array<WithNodeId<ArtifactEventFrameDto>> = [];
    const streamErrors: Array<WithNodeId<StreamErrorEvent>> = [];
    const unsubs = [
      adapter.onSessionFrame((f) => sessionFrames.push(f)),
      adapter.onNotice((f) => notices.push(f)),
      adapter.onCallbackFrame((f) => callbacks.push(f)),
      adapter.onBackgroundFrame((f) => bgFrames.push(f)),
      adapter.artifact.onArtifactEvent((f) => artifactEvents.push(f)),
      adapter.onStreamError((e) => streamErrors.push(e)),
    ];

    try {
      await adapter.saveProfile({ id: 'pa', name: 'A', transport: 'connect_https', address: 'https://a.test' });
      await adapter.saveProfile({ id: 'pb', name: 'B', transport: 'connect_https', address: 'https://b.test' });
      await adapter.connect({
        mode: 'remote',
        profileId: 'pa',
        remote: { transport: 'connect_https', baseUrl: 'https://a.test', bearerToken: 'SECRET_BEARER_XYZ' },
      });
      await adapter.devices.connectDevice('profile:pb');

      await Promise.all([
        adapter.forNode('node-a').watchSession('shared-sess', 0),
        adapter.forNode('node-b').watchSession('shared-sess', 0),
        adapter.forNode('node-a').watchBackground('task-1', 0),
        adapter.forNode('node-b').watchBackground('task-1', 0),
        adapter.forNode('node-a').artifact!.watchArtifactEvents(),
        adapter.forNode('node-b').artifact!.watchArtifactEvents(),
      ]);

      await vi.waitFor(() => {
        expect(sessionFrames.some((f) => f.nodeId === 'node-a') && sessionFrames.some((f) => f.nodeId === 'node-b')).toBe(true);
        expect(notices.some((n) => n.nodeId === 'node-a') && notices.some((n) => n.nodeId === 'node-b')).toBe(true);
        expect(callbacks.some((c) => c.nodeId === 'node-a') && callbacks.some((c) => c.nodeId === 'node-b')).toBe(true);
        expect(bgFrames.some((b) => b.nodeId === 'node-a') && bgFrames.some((b) => b.nodeId === 'node-b')).toBe(true);
        expect(artifactEvents.some((a) => a.nodeId === 'node-a') && artifactEvents.some((a) => a.nodeId === 'node-b')).toBe(true);
        expect(streamErrors.some((e) => e.nodeId === 'node-a') && streamErrors.some((e) => e.nodeId === 'node-b')).toBe(true);
      });

      expect(sessionFrames.find((f) => f.nodeId === 'node-a')?.textDelta?.delta).toBe('msg-node-a');
      expect(sessionFrames.find((f) => f.nodeId === 'node-b')?.textDelta?.delta).toBe('msg-node-b');

      await adapter.devices.updateDeviceMeta('node-a', {
        alias: '主力工作站',
        colorToken: 'vermilion',
        autoConnect: true,
        routePolicy: 'relay_only',
        ...({ bearerToken: 'SHOULD_NOT_PERSIST', refreshToken: 'NO_REFRESH' } as object),
      });
      const policy = await adapter.devices.setRoutingPolicy({ lanFirst: false, remoteOrder: 'relay_first', autoPromote: false });
      await adapter.updatePreferences({ viewScope: 'all', lastNewSessionDeviceId: 'node-b' });

      const rawDevicesJson = localStorageMock.getItem(WEB_DEVICES_STORAGE_KEY) ?? '';
      const rawPrefsJson = localStorageMock.getItem(WEB_PREFERENCES_STORAGE_KEY) ?? '';
      expect(rawDevicesJson).toContain('主力工作站');
      expect(rawDevicesJson).not.toMatch(/SECRET_BEARER_XYZ|SHOULD_NOT_PERSIST|NO_REFRESH/);
      expect(rawPrefsJson).toContain('relay_first');
      expect(rawPrefsJson).not.toContain('SECRET_BEARER_XYZ');

      const reloaded = createWebAdapter({ fetchImpl: mockFetch, hubSessionStorage: null });
      try {
        const snap = await reloaded.devices.getDevicesState();
        expect(snap.routingPolicy).toEqual(policy);
        expect(snap.devices.find((d) => d.deviceId === 'node-a')).toMatchObject({ alias: '主力工作站', colorToken: 'vermilion' });
        expect(await reloaded.getPreferences()).toMatchObject({ viewScope: 'all', lastNewSessionDeviceId: 'node-b' });
      } finally {
        reloaded.dispose();
      }
    } finally {
      for (const u of unsubs) u();
      adapter.dispose();
    }
  });
});
