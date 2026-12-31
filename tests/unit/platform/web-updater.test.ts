import { encodeEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateChannel } from '../../../src/shared/contracts/apis/updater';
import type { ConnectionState, HandshakeResponse__Output } from '../../../src/shared/types';
import { WebUpdaterBridge } from '../../../src/renderer/platform/web/updater';

function makeHandshake(overrides: Partial<HandshakeResponse__Output> = {}): HandshakeResponse__Output {
  return {
    protocolVersion: 1,
    daemonId: 'remote-node-1',
    daemonEpoch: 'ep-1',
    hostname: 'prod-linux-01',
    capabilities: ['daemon_update.v1'],
    ephemeral: false,
    daemonVersion: '0.2.0',
    daemonOs: 'linux',
    daemonArch: 'amd64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_STANDALONE',
    updatable: true,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
    homeDir: '',
    ...overrides,
  };
}

function makeConnectedState(hs: HandshakeResponse__Output): ConnectionState {
  return {
    status: 'connected',
    mode: 'remote',
    transportLabel: 'HTTPS 直连',
    endpointAddress: 'https://daemon.example.com:7443',
    clientId: 'web-test',
    handshake: hs,
    harnesses: [],
    error: null,
    connectedAtUnixMs: Date.now(),
  };
}

describe('platform/web/WebUpdaterBridge', () => {
  it('checks daemon update directly with @os/arch#channel and falls back to NodeService.CheckDaemonUpdate on CORS/network error', async () => {
    let channel: UpdateChannel = 'stable';
    const state = makeConnectedState(makeHandshake());
    const directUrls: string[] = [];

    // 1. 公网直查成功路径（仅查 daemon，不查 desktop）
    const bridgeOk = new WebUpdaterBridge({
      getConnectionState: () => state,
      getEndpointConfig: () => ({
        baseUrl: 'https://daemon.example.com:7443',
        bearerToken: 'tok',
      }),
      readChannel: () => channel,
      writeChannel: (c) => {
        channel = c;
      },
      syncRemoteChannel: vi.fn(async () => {}),
      reconnectLastNode: vi.fn(async () => state),
      updateOrigin: 'https://verdor.dev',
      publicFetchImpl: async (input) => {
        directUrls.push(String(input));
        return new Response(
          JSON.stringify({
            results: [
              {
                app: 'daemon',
                os: 'linux',
                arch: 'amd64',
                channel: 'stable',
                has_update: true,
                latest_version: '0.2.3',
                mandatory: false,
                release_notes: 'Web direct notes',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    const snap = await bridgeOk.checkForUpdates();
    expect(directUrls[0]).toContain('apps=daemon%3A0.2.0%40linux%2Famd64%23stable');
    expect(snap.service?.hasUpdate).toBe(true);
    expect(snap.service?.latestVersion).toBe('0.2.3');
    expect(snap.service?.updateStrategy).toBe('external_guide');

    // 未授权远端绝不越权执行升级
    const refused = await bridgeOk.updateLinkedService();
    expect(refused.service?.status).toBe('error');

    // 2. 直查遭遇 CORS/网络受限时自动回落 NodeService.CheckDaemonUpdate
    const rpcFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('/verdor.core.v1.NodeService/CheckDaemonUpdate');
      return new Response(
        JSON.stringify({
          currentVersion: '0.2.0',
          latestVersion: '0.2.4',
          hasUpdate: true,
          mandatory: true,
          releaseNotes: 'From daemon RPC',
          daemonOs: 'linux',
          daemonArch: 'amd64',
          channel: 'stable',
          installKind: 'DAEMON_INSTALL_KIND_STANDALONE',
          updatable: true,
          remoteUpdateAllowed: true,
        }),
        { status: 200 },
      );
    });

    const bridgeFallback = new WebUpdaterBridge({
      getConnectionState: () => state,
      getEndpointConfig: () => ({
        baseUrl: 'https://daemon.example.com:7443',
        bearerToken: 'tok',
        fetchImpl: rpcFetch as unknown as typeof fetch,
      }),
      readChannel: () => channel,
      writeChannel: (c) => {
        channel = c;
      },
      syncRemoteChannel: vi.fn(async () => {}),
      reconnectLastNode: vi.fn(async () => state),
      publicFetchImpl: async () => {
        throw new TypeError('Failed to fetch (CORS)');
      },
    });

    const fallbackSnap = await bridgeFallback.checkForUpdates();
    expect(rpcFetch).toHaveBeenCalledTimes(1);
    expect(fallbackSnap.service?.hasUpdate).toBe(true);
    expect(fallbackSnap.service?.latestVersion).toBe('0.2.4');
    expect(fallbackSnap.service?.updateStrategy).toBe('daemon_rpc');
  });

  it('persists channel switch, syncs authorized remote daemon, and runs streaming UpdateDaemon with reconnect', async () => {
    let channel: UpdateChannel = 'stable';
    let state = makeConnectedState(
      makeHandshake({
        daemonVersion: '0.2.0',
        updatable: true,
        remoteUpdateAllowed: true,
      }),
    );

    const syncRemoteChannel = vi.fn(async () => {});
    const reconnectLastNode = vi.fn(async () => {
      state = makeConnectedState(
        makeHandshake({
          daemonVersion: '0.2.6-rc.1',
          daemonEpoch: 'ep-2',
          updatable: true,
          remoteUpdateAllowed: true,
        }),
      );
      return state;
    });

    const encoder = new TextEncoder();
    const f1 = encodeEnvelope(
      0,
      encoder.encode(
        JSON.stringify({
          stage: 'DAEMON_UPDATE_STAGE_DOWNLOADING',
          progressPercent: 60,
          targetVersion: '0.2.6-rc.1',
        }),
      ),
    );
    const f2 = encodeEnvelope(
      0,
      encoder.encode(
        JSON.stringify({
          stage: 'DAEMON_UPDATE_STAGE_RESTARTING',
          progressPercent: 100,
          targetVersion: '0.2.6-rc.1',
          restartScheduled: true,
        }),
      ),
    );
    const endEnv = encodeEnvelope(endStreamFlag, encoder.encode('{}'));
    const streamPayload = new Uint8Array(f1.length + f2.length + endEnv.length);
    streamPayload.set(f1, 0);
    streamPayload.set(f2, f1.length);
    streamPayload.set(endEnv, f1.length + f2.length);

    const rpcFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/verdor.core.v1.NodeService/UpdateDaemon')) {
        return new Response(streamPayload, {
          status: 200,
          headers: { 'Content-Type': 'application/connect+json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const bridge = new WebUpdaterBridge({
      getConnectionState: () => state,
      getEndpointConfig: () => ({
        baseUrl: 'https://daemon.example.com:7443',
        bearerToken: 'tok',
        fetchImpl: rpcFetch as unknown as typeof fetch,
      }),
      readChannel: () => channel,
      writeChannel: (c) => {
        channel = c;
      },
      syncRemoteChannel,
      reconnectLastNode,
      reconnectPollIntervalMs: 10,
      reconnectTimeoutMs: 1000,
      publicFetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                app: 'daemon',
                has_update: true,
                latest_version: '0.2.6-rc.1',
                channel: 'beta',
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const chSnap = await bridge.setUpdateChannel('beta');
    expect(channel).toBe('beta');
    expect(syncRemoteChannel).toHaveBeenCalledWith('beta');
    expect(chSnap.channel).toBe('beta');

    const upgraded = await bridge.updateLinkedService();
    expect(reconnectLastNode).toHaveBeenCalledTimes(1);
    expect(upgraded.service?.currentVersion).toBe('0.2.6-rc.1');
    expect(upgraded.service?.status).toBe('up-to-date');
  });

  it('uses synced effective channel on recheck/UpdateDaemon, validates epoch+version on reconnect, and converges notice terminal states', async () => {
    let channel: UpdateChannel = 'stable';
    const state = makeConnectedState(
      makeHandshake({
        daemonId: 'remote-node-2',
        daemonEpoch: 'ep-10',
        daemonVersion: '0.2.0',
        releaseChannel: 'stable',
        updatable: true,
        remoteUpdateAllowed: true,
      }),
    );

    const seenDirectUrls: string[] = [];
    const seenUpdateBodies: string[] = [];

    const encoder = new TextEncoder();
    const f1 = encodeEnvelope(
      0,
      encoder.encode(
        JSON.stringify({
          stage: 'DAEMON_UPDATE_STAGE_RESTARTING',
          progressPercent: 100,
          targetVersion: '0.3.0-rc.1',
          restartScheduled: true,
        }),
      ),
    );
    const endEnv = encodeEnvelope(endStreamFlag, encoder.encode('{}'));
    const streamPayload = new Uint8Array(f1.length + endEnv.length);
    streamPayload.set(f1, 0);
    streamPayload.set(endEnv, f1.length);

    const rpcFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/verdor.core.v1.NodeService/UpdateDaemon')) {
        if (init?.body instanceof Uint8Array) {
          seenUpdateBodies.push(new TextDecoder().decode(init.body.subarray(5)));
        } else if (typeof init?.body === 'string') {
          seenUpdateBodies.push(init.body);
        }
        return new Response(streamPayload, {
          status: 200,
          headers: { 'Content-Type': 'application/connect+json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    // 重连始终返回旧 epoch 与旧版本，验证不会误判 up-to-date
    const reconnectLastNode = vi.fn(async () => state);
    const syncRemoteChannel = vi.fn(async (next: UpdateChannel) => next);

    const bridge = new WebUpdaterBridge({
      getConnectionState: () => state,
      getEndpointConfig: () => ({
        baseUrl: 'https://daemon.example.com:7443',
        bearerToken: 'tok',
        fetchImpl: rpcFetch as unknown as typeof fetch,
      }),
      readChannel: () => channel,
      writeChannel: (c) => {
        channel = c;
      },
      syncRemoteChannel,
      reconnectLastNode,
      reconnectPollIntervalMs: 5,
      reconnectTimeoutMs: 25,
      publicFetchImpl: async (input) => {
        seenDirectUrls.push(String(input));
        return new Response(
          JSON.stringify({
            results: [
              {
                app: 'daemon',
                has_update: true,
                latest_version: '0.3.0-rc.1',
                channel: 'beta',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    // 1. 切换频道后即使握手对象尚未重建，也立刻用新频道检查与触发 UpdateDaemon
    await bridge.setUpdateChannel('beta');
    expect(seenDirectUrls.at(-1)).toContain('daemon%3A0.2.0%40linux%2Famd64%23beta');

    // 2. UpdateDaemon 必须使用新频道 beta，且重连仍为旧 epoch 时报错显示实际版本
    const failed = await bridge.updateLinkedService();
    expect(seenUpdateBodies.at(-1)).toContain('"channel":"beta"');
    expect(failed.service?.status).toBe('error');
    expect(failed.service?.currentVersion).toBe('0.2.0');
    expect(failed.service?.error).toContain('0.2.0');

    // 3. 观察端收到 DaemonUpdateNotice 的终态（FAILED / BLOCKED_BUSY / STAGING / UP_TO_DATE）正确收敛
    bridge.handleNoticeFrame({
      daemonUpdate: {
        daemonEpoch: 'ep-10',
        stage: 'DAEMON_UPDATE_STAGE_DOWNLOADING',
        targetVersion: '0.3.0-rc.1',
        triggeredByClientId: 'peer',
        message: '',
      },
    } as never);
    expect((await bridge.getUpdateState()).service?.status).toBe('downloading');

    bridge.handleNoticeFrame({
      daemonUpdate: {
        daemonEpoch: 'ep-10',
        stage: 'DAEMON_UPDATE_STAGE_BLOCKED_BUSY',
        targetVersion: '0.3.0-rc.1',
        triggeredByClientId: 'peer',
        message: 'busy',
      },
    } as never);
    expect((await bridge.getUpdateState()).service?.status).toBe('blocked_busy');

    bridge.handleNoticeFrame({
      daemonUpdate: {
        daemonEpoch: 'ep-10',
        stage: 'DAEMON_UPDATE_STAGE_FAILED',
        targetVersion: '0.3.0-rc.1',
        triggeredByClientId: 'peer',
        message: 'verify failed',
      },
    } as never);
    const failedNoticeSnap = await bridge.getUpdateState();
    expect(failedNoticeSnap.service?.status).toBe('error');
    expect(failedNoticeSnap.service?.error).toBe('verify failed');

    bridge.handleNoticeFrame({
      daemonUpdate: {
        daemonEpoch: 'ep-10',
        stage: 'DAEMON_UPDATE_STAGE_UP_TO_DATE',
        targetVersion: '0.3.0-rc.1',
        triggeredByClientId: 'peer',
        message: '',
      },
    } as never);
    const upToDateSnap = await bridge.getUpdateState();
    expect(upToDateSnap.service?.status).toBe('up-to-date');
    expect(upToDateSnap.service?.hasUpdate).toBe(false);
  });
});
