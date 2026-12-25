import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserAutomationController } from '../../../src/main/browser';
import type { ComputerController } from '../../../src/main/computer';
import { ConnectionManager } from '../../../src/main/connection-manager';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import {
  computeDeterministicDeviceColor,
  DeviceRegistry,
  formatDeviceTransportLabel,
  LOCAL_DEFAULT_DEVICE_COLOR,
  PROFILE_TEMP_DEVICE_PREFIX,
} from '../../../src/main/routing/device-registry';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { BrowserBridgeService } from '../../../src/main/rpc/services/browser-bridge.service';
import { HubRpcService } from '../../../src/main/rpc/services/hub.service';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { DirectCredentialsStore } from '../../../src/main/storage/direct-credentials';
import { HubSessionStore, type SafeStorageAdapter } from '../../../src/main/storage/hub-session';
import type {
  GetSessionSnapshotResponse__Output,
  SessionServerFrame__Output,
  WithNodeId,
} from '../../../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-multi-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMockStream() {
  return Object.assign(new EventEmitter(), {
    cancel: vi.fn(),
    write: vi.fn((_frame?: unknown) => true),
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Stage 2A Multi-node Registry, StreamHub isolation, ComputerController lock & Hub NodeInfo 9..12', () => {
  it('DeviceRegistry promotes un-handshaked profile:<id>, deduplicates local daemon_id, and merges multi-Hub nodes', () => {
    const dir = makeTempDir();
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(dir, '.verdor') });
    const store = new DesktopStore(paths);
    const directStore = new DirectCredentialsStore(paths.desktopDirectCredentialsFile);
    const registry = new DeviceRegistry({ store, directCredentials: directStore });

    // 1. 未握手手动档案 + 用户元数据
    store.saveProfile({
      id: 'prof-ssh-1', name: 'GPU Rig', transport: 'ssh_tunnel',
      sshTarget: 'dev@gpu-rig', remoteSocketPath: '/home/dev/.verdor/daemon/d-1.sock',
    });
    store.updateDeviceMeta(`${PROFILE_TEMP_DEVICE_PREFIX}prof-ssh-1`, {
      alias: '炼丹机', colorToken: 'vermilion', routePolicy: 'direct_only',
      autoConnect: true, allowBrowserCookieSync: true,
    });
    const beforePromote = registry.getDevice(`${PROFILE_TEMP_DEVICE_PREFIX}prof-ssh-1`);
    expect(beforePromote?.daemonId).toBeNull();
    expect(beforePromote?.alias).toBe('炼丹机');

    // 首次握手后原子晋升至真实 daemon_id
    registry.promoteProfileToDaemonId('prof-ssh-1', 'daemon-gpu-1', { hostname: 'gpu-host' });
    expect(registry.getDevice(`${PROFILE_TEMP_DEVICE_PREFIX}prof-ssh-1`)?.deviceId).toBe('daemon-gpu-1');
    const promoted = registry.getDevice('daemon-gpu-1');
    expect(promoted?.daemonId).toBe('daemon-gpu-1');
    expect(promoted?.alias).toBe('炼丹机');
    expect(promoted?.colorToken).toBe('vermilion');
    expect(promoted?.routePolicy).toBe('direct_only');
    expect(promoted?.autoConnect).toBe(true);
    expect(promoted?.allowBrowserCookieSync).toBe(true);
    expect(store.listProfiles()[0]?.lastKnownDaemonId).toBe('daemon-gpu-1');
    expect(store.loadDevicesMeta()[`${PROFILE_TEMP_DEVICE_PREFIX}prof-ssh-1`]).toBeUndefined();

    // 2. 本机去重与多 Hub 同 daemon_id 合并
    registry.setLocalIdentity({ daemonId: 'daemon-local', hostname: 'My-Mac', osArch: 'darwin/arm64' });
    registry.setHubNodes([
      {
        hubUrl: 'https://hub-a.example.com', daemonId: 'daemon-local', hostname: 'My-Mac',
        osArch: 'darwin/arm64', daemonStaticPubKeyB64: 'AAAA', pubKeyFingerprint: '1111-2222',
        online: true, lastSeenUnixMs: 1_000, relayTokenId: 't1', trustedFingerprint: null,
        trustStatus: 'unknown', directEndpoints: [{ kind: 'lan', addr: '192.168.1.5:54321' }],
      },
      {
        hubUrl: 'https://hub-a.example.com', daemonId: 'daemon-shared', hostname: 'Shared-Box',
        osArch: 'linux/amd64', daemonStaticPubKeyB64: 'BBBB', pubKeyFingerprint: '3333-4444',
        online: false, lastSeenUnixMs: 1_500, relayTokenId: 't2', trustedFingerprint: null,
        trustStatus: 'unknown',
      },
      {
        hubUrl: 'https://hub-b.example.com', daemonId: 'daemon-shared', hostname: 'Shared-Box',
        osArch: 'linux/amd64', daemonStaticPubKeyB64: 'BBBB', pubKeyFingerprint: '3333-4444',
        online: true, lastSeenUnixMs: 2_000, relayTokenId: 't3', trustedFingerprint: null,
        trustStatus: 'unknown',
      },
    ]);

    const locals = registry.listDevices().filter((d) => d.daemonId === 'daemon-local');
    expect(locals).toHaveLength(1);
    expect(locals[0]!.isLocal).toBe(true);
    expect(locals[0]!.colorToken).toBe(LOCAL_DEFAULT_DEVICE_COLOR);
    expect(locals[0]!.directEndpoints).toEqual([]);

    const shared = registry.getDevice('daemon-shared');
    expect(shared?.hubUrls).toEqual(['https://hub-a.example.com', 'https://hub-b.example.com']);
    expect(shared?.onlineInHub).toBe(true);
    expect(computeDeterministicDeviceColor('daemon-shared', false)).not.toBe('bamboo');
    expect(formatDeviceTransportLabel('hub_zk_relay')).toBe('中继连接');
    expect(formatDeviceTransportLabel('lan')).toBe('局域网直连');
    expect(formatDeviceTransportLabel('local_uds')).toBe('本机');
  });

  it('multi-node RpcStreamHub tags every event with nodeId, isolates same sessionId across nodes, drops duplicate seq & supports stopNode', () => {
    const streamsByNode = new Map<
      string,
      { notices: ReturnType<typeof makeMockStream>[]; sessions: ReturnType<typeof makeMockStream>[]; bgs: ReturnType<typeof makeMockStream>[] }
    >();
    const getBucket = (nodeId: string) => {
      let b = streamsByNode.get(nodeId);
      if (!b) {
        b = { notices: [], sessions: [], bgs: [] };
        streamsByNode.set(nodeId, b);
      }
      return b;
    };

    const activeNodes = new Set(['node-a', 'node-b']);
    const pool = {
      getClientId: () => 'desktop-multi',
      getActiveNodeId: () => 'node-a',
      has: (id?: string) => activeNodes.has(id ?? 'node-a'),
      require: (_svc: string, nodeId?: string) => {
        const id = nodeId ?? 'node-a';
        const b = getBucket(id);
        return {
          nodeId: id,
          notice: { watchNotices: vi.fn(() => { const s = makeMockStream(); b.notices.push(s); return s; }) },
          session: { watchSession: vi.fn(() => { const s = makeMockStream(); b.sessions.push(s); return s; }) },
          background: { watchBackground: vi.fn(() => { const s = makeMockStream(); b.bgs.push(s); return s; }) },
          buildMetadata: () => new grpc.Metadata(),
        };
      },
    } as unknown as GrpcClientPool;

    const hub = new RpcStreamHub({
      pool, coalesceWindowMs: 5,
      fetchSessionSnapshot: async () => ({ latestSeq: '1' }) as GetSessionSnapshotResponse__Output,
    });
    const notices: Array<{ nodeId?: string; noticeId?: string }> = [];
    const sessionFrames: WithNodeId<SessionServerFrame__Output>[] = [];
    const bgFrames: Array<{ nodeId?: string; taskId: string }> = [];
    hub.on('notice', (f) => notices.push(f));
    hub.on('sessionFrame', (f) => sessionFrames.push(f));
    hub.on('backgroundFrame', (f) => bgFrames.push(f));

    hub.startWatchNotices('0', 'node-a');
    hub.startWatchNotices('0', 'node-b');
    hub.watchSession('shared-sess', '0', 'node-a');
    hub.watchSession('shared-sess', '0', 'node-b');
    hub.watchBackground('task-1', '0', 'node-a');

    getBucket('node-a').notices[0]!.emit('data', { noticeId: '1', payload: 'heartbeat' });
    getBucket('node-b').notices[0]!.emit('data', { noticeId: '2', payload: 'heartbeat' });
    getBucket('node-a').bgs[0]!.emit('data', {
      taskId: 'task-1', offset: '10', timestampUnixMs: '1', event: 'heartbeat', heartbeat: {},
    });
    getBucket('node-a').sessions[0]!.emit('data', {
      sessionId: 'shared-sess', seq: '5', timestampUnixMs: '1', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: 'FromA', subagentId: '' },
    });
    // 同一节点重复 seq=5 必须被去重守卫拦截
    getBucket('node-a').sessions[0]!.emit('data', {
      sessionId: 'shared-sess', seq: '5', timestampUnixMs: '2', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: 'FromA', subagentId: '' },
    });
    // node-b 上相同的 sessionId 与 seq=5 必须完全独立
    getBucket('node-b').sessions[0]!.emit('data', {
      sessionId: 'shared-sess', seq: '5', timestampUnixMs: '3', turnId: 't1',
      event: 'textDelta', textDelta: { itemId: 'i1', delta: 'FromB', subagentId: '' },
    });

    hub.getCoalescer().flushAll();
    expect(notices.map((n) => n.nodeId)).toEqual(['node-a', 'node-b']);
    expect(bgFrames[0]?.nodeId).toBe('node-a');
    expect(sessionFrames).toHaveLength(2);
    expect(sessionFrames.find((f) => f.nodeId === 'node-a')?.textDelta?.delta).toBe('FromA');
    expect(sessionFrames.find((f) => f.nodeId === 'node-b')?.textDelta?.delta).toBe('FromB');

    // stopNode('node-a') 仅停 node-a，node-b 仍正常运行
    hub.stopNode('node-a');
    expect(getBucket('node-a').notices[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(getBucket('node-b').notices[0]!.cancel).not.toHaveBeenCalled();
    getBucket('node-b').notices[0]!.emit('data', { noticeId: '3', payload: 'heartbeat' });
    expect(notices).toHaveLength(3);
    expect(notices[2]?.nodeId).toBe('node-b');
    hub.stopAll();
  });

  it('ConnectionManager strictly locks ComputerController to local_uds nodeId and drops remote computer/config notices', async () => {
    const dir = makeTempDir();
    const manager = new ConnectionManager({ verdorRootDir: path.join(dir, '.verdor') });

    const handleDaemonNotice = vi.fn();
    const refreshStatus = vi.fn(async () => {});
    const notifySessionTurnSettled = vi.fn();
    const setConnectionContext = vi.fn();
    const handleBridgeDisconnected = vi.fn();
    const fakeComputer = {
      handleDaemonNotice,
      refreshStatus,
      notifySessionTurnSettled,
      setConnectionContext,
      handleBridgeDisconnected,
    } as unknown as ComputerController;

    manager.attachComputerController(fakeComputer);
    (manager as unknown as { localNodeId: string | null }).localNodeId = 'daemon-local';
    const bridge = manager.getBridge();

    // 来自远端节点的 computerControlState / configChanged / turnSettled 必须全部丢弃
    bridge.emit('notice', {
      nodeId: 'daemon-remote-attacker', noticeId: '10',
      payload: 'computerControlState', computerControlState: { sessionId: 's1' },
    });
    bridge.emit('notice', { nodeId: 'daemon-remote-attacker', noticeId: '11', payload: 'configChanged' });
    bridge.emit('sessionFrame', {
      nodeId: 'daemon-remote-attacker', sessionId: 's1', turnId: 't1', event: 'turnSettled',
    });
    expect(handleDaemonNotice).not.toHaveBeenCalled();
    expect(refreshStatus).not.toHaveBeenCalled();
    expect(notifySessionTurnSettled).not.toHaveBeenCalled();

    // 来自本机槽位 localNodeId 的合法事件正常放行
    bridge.emit('notice', {
      nodeId: 'daemon-local', noticeId: '12',
      payload: 'computerControlState', computerControlState: { sessionId: 's-local' },
    });
    bridge.emit('notice', { nodeId: 'daemon-local', noticeId: '13', payload: 'configChanged' });
    bridge.emit('sessionFrame', {
      nodeId: 'daemon-local', sessionId: 's-local', turnId: 't-local', event: 'turnSettled',
    });
    expect(handleDaemonNotice).toHaveBeenCalledTimes(1);
    expect(refreshStatus).toHaveBeenCalledTimes(1);
    expect(notifySessionTurnSettled).toHaveBeenCalledWith('s-local', 't-local');

    await manager.shutdown();
  });

  it('HubRpcService decodes NodeInfo fields 9..12 and BrowserBridgeService filters tabs per nodeId with initialTabs', async () => {
    const dir = makeTempDir();
    const safeStorage: SafeStorageAdapter = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s, 'utf8'),
      decryptString: (b) => b.toString('utf8'),
    };
    const sessionStore = new HubSessionStore(path.join(dir, 'hub.enc.json'), safeStorage);
    sessionStore.save({
      authMode: 'daemon_token', hubUrl: 'https://hub.example.com', userId: 'u1', username: 'owner',
      role: 'owner', refreshToken: '', refreshExpiresMs: 0, relayToken: 'vhub_test_token_123',
    });

    const sigB64 = Buffer.from('der-ecdsa-signature').toString('base64');
    const hubSvc = new HubRpcService({
      sessionStore,
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify({
            nodes: [{
              daemonId: 'd-remote-9', hostname: 'workstation', osArch: 'linux/amd64',
              daemonStaticPubkey: Buffer.alloc(32, 7).toString('base64'),
              online: true, lastSeenUnixMs: '1750000000000', relayTokenId: 'rt-1',
              directEndpoints: [
                { kind: 'lan', addr: '192.168.1.88:54321' },
                { kind: 'tailscale', addr: '100.80.1.2:54321' },
              ],
              directCertSha256: 'F'.repeat(64),
              directMetaTsMs: '1750000000123',
              directMetaSig: sigB64,
            }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    });

    const nodes = await hubSvc.listMyNodes();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.directEndpoints).toEqual([
      { kind: 'lan', addr: '192.168.1.88:54321' },
      { kind: 'tailscale', addr: '100.80.1.2:54321' },
    ]);
    expect(nodes[0]!.directCertSha256).toBe('f'.repeat(64));
    expect(nodes[0]!.directMetaTsMs).toBe(1_750_000_000_123);
    expect(nodes[0]!.directMetaSigB64).toBe(sigB64);

    // 验证 BrowserBridgeService 严格过滤仅发送本节点标签（initialTabs + heartbeat）
    const writtenFrames: unknown[] = [];
    const duplex = makeMockStream();
    duplex.write = vi.fn((frame?: unknown) => {
      writtenFrames.push(frame);
      return true;
    });
    const fakePool = {
      getActiveNodeId: () => 'node-a',
      get: (id: string) =>
        id === 'node-a'
          ? { nodeId: 'node-a', browser: { attachBrowserClient: vi.fn(() => duplex) }, buildMetadata: () => new grpc.Metadata() }
          : null,
    } as unknown as GrpcClientPool;

    const bridge = new BrowserBridgeService(fakePool);
    bridge.setController({
      listReportedStates: () => [
        {
          nodeId: 'node-a', surfaceKey: 'pane-0::tab-a', tabId: 'tab-a', ownerSessionId: 'sess-a',
          handedOffFromUser: true, controlState: 'agent_controlled', controlEpoch: 1, stateRevision: 1, displayHost: 'a.local',
        },
        {
          nodeId: 'node-b', surfaceKey: 'pane-0::tab-b', tabId: 'tab-b', ownerSessionId: 'sess-b',
          handedOffFromUser: true, controlState: 'agent_controlled', controlEpoch: 2, stateRevision: 1, displayHost: 'b.local',
        },
      ],
    } as unknown as BrowserAutomationController);

    bridge.start('node-a');
    const helloFrame = writtenFrames[0] as { hello?: { initialTabs?: Array<{ tabId: string }> } };
    const hbFrame = writtenFrames[1] as { heartbeat?: { tabs?: Array<{ tabId: string }> } };
    expect(helloFrame.hello?.initialTabs?.map((t) => t.tabId)).toEqual(['tab-a']);
    expect(hbFrame.heartbeat?.tabs?.map((t) => t.tabId)).toEqual(['tab-a']);
    bridge.stop();
  });
});
