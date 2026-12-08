import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '@tanstack/react-router';
import {
  createPlatformCapabilities,
  createWebAdapter,
  detectRuntime,
  getPlatformCapabilities,
  getVerdorClient,
  isUnsupportedInWebRuntimeError,
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  supportsTransport,
  UNSUPPORTED_IN_WEB_RUNTIME,
} from '@/platform/index';
import { createVerdorRouter } from '@/app/routes';
import { useConnectionStore } from '@/stores/connection.store';

afterEach(() => {
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
});

describe('platform/capabilities Electron vs Web matrix', () => {
  it('enables all local desktop capabilities and all 5 transports in Electron runtime', () => {
    const caps = createPlatformCapabilities('electron');
    expect(caps.runtime).toBe('electron');
    expect(caps.canProbeLocalDaemon).toBe(true);
    expect(caps.canSpawnSidecar).toBe(true);
    expect(caps.canUseSshTunnel).toBe(true);
    expect(caps.canSelectLocalDir).toBe(true);
    expect(caps.canFloatPetWindow).toBe(true);
    expect(caps.canEmbedNativeBrowser).toBe(true);
    expect(caps.canAttachPty).toBe(true);
    expect(caps.canAutoEnumerateLocalFonts).toBe(true);
    expect(caps.supportedTransports).toEqual([
      'local_uds',
      'direct_tcp',
      'ssh_tunnel',
      'connect_https',
      'hub_zk_relay',
    ]);
    expect(supportsTransport(caps, 'local_uds')).toBe(true);
    expect(supportsTransport(caps, 'ssh_tunnel')).toBe(true);
  });

  it('disables all local desktop capabilities and restricts transports in pure Web runtime', () => {
    const caps = createPlatformCapabilities('web');
    expect(caps.runtime).toBe('web');
    expect(caps.canProbeLocalDaemon).toBe(false);
    expect(caps.canSpawnSidecar).toBe(false);
    expect(caps.canUseSshTunnel).toBe(false);
    expect(caps.canSelectLocalDir).toBe(false);
    expect(caps.canFloatPetWindow).toBe(false);
    expect(caps.canEmbedNativeBrowser).toBe(false);
    expect(caps.canAttachPty).toBe(true);
    expect(caps.canAutoEnumerateLocalFonts).toBe(false);
    expect(caps.supportedTransports).toEqual(['connect_https', 'hub_zk_relay']);
    expect(supportsTransport(caps, 'local_uds')).toBe(false);
    expect(supportsTransport(caps, 'connect_https')).toBe(true);
    expect(supportsTransport(caps, 'hub_zk_relay')).toBe(true);
  });

  it('detects web runtime safely without window.verdor and allows simulated runtime override', () => {
    expect(detectRuntime()).toBe('web');
    expect(getPlatformCapabilities().runtime).toBe('web');

    setSimulatedRuntimeOverride('electron');
    expect(detectRuntime()).toBe('electron');
    expect(getPlatformCapabilities().canFloatPetWindow).toBe(true);
  });
});

describe('platform/web-adapter honest rejections & Connect HTTPS support', () => {
  it('never throws window.verdor is undefined on initial state, preferences and profile queries', async () => {
    const client = getVerdorClient();
    const state = await client.getConnectionState();
    expect(state.status).toBe('disconnected');

    const prefs = await client.getPreferences();
    expect(prefs.clientId.startsWith('web-')).toBe(true);

    const profiles = await client.listProfiles();
    expect(Array.isArray(profiles)).toBe(true);

    const saved = await client.saveProfile({
      id: 'p-1',
      name: 'Cloud Daemon',
      transport: 'connect_https',
      address: 'https://daemon.example.com:7443',
    });
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Cloud Daemon');
  });

  it('rejects all desktop-only operations with UNSUPPORTED_IN_WEB_RUNTIME error code', async () => {
    const adapter = createWebAdapter();

    const cases: Array<() => Promise<unknown>> = [
      () => adapter.probeLocalDaemon(),
      () => adapter.selectDirectory(),
      () => adapter.connect({ mode: 'persistent' }),
      () => adapter.connect({ mode: 'ephemeral' }),
      () =>
        adapter.connect({
          mode: 'remote',
          remote: {
            transport: 'ssh_tunnel',
            sshTarget: 'dev@box',
            remoteSocketPath: '/tmp/d.sock',
          },
        }),
      () =>
        adapter.connect({
          mode: 'remote',
          remote: {
            transport: 'direct_tcp',
            address: '100.64.0.2:7443',
            certSha256: 'abc',
            bearerToken: 'secret',
          },
        }),
    ];

    for (const invoke of cases) {
      let caught: unknown = null;
      try {
        await invoke();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(isUnsupportedInWebRuntimeError(caught)).toBe(true);
      expect((caught as { code?: string }).code).toBe(UNSUPPORTED_IN_WEB_RUNTIME);
    }
    adapter.dispose();
  });

  it('connects via connect_https with Authorization header and creates a Connect-Web transport', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer tok-123');

      if (url.endsWith('/verdor.core.v1.NodeService/Handshake')) {
        return new Response(
          JSON.stringify({
            daemonId: 'daemon-web-1',
            daemonEpoch: 'epoch-1',
            hostname: 'cloud-node',
            ephemeral: false,
            protocolVersion: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.NodeService/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch });
    const state = await adapter.connect({
      mode: 'remote',
      remote: {
        transport: 'connect_https',
        baseUrl: 'https://daemon.example.com:7443/',
        bearerToken: 'tok-123',
      },
    });

    expect(state.status).toBe('connected');
    expect(state.handshake?.daemonId).toBe('daemon-web-1');
    expect(adapter.getConnectTransport()).not.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await adapter.disconnect();
    expect(adapter.getConnectTransport()).toBeNull();
    adapter.dispose();
  });
});

describe('app/routes capability & connection guards', () => {
  it('redirects /connect?mode=local to mode=remote in pure Web runtime', async () => {
    const history = createMemoryHistory({ initialEntries: ['/connect?mode=local'] });
    const router = createVerdorRouter(undefined, { history });
    await router.load();

    expect(router.state.location.pathname).toBe('/connect');
    expect(router.state.location.search).toEqual({ mode: 'remote' });
  });

  it('redirects /overlay/pet back to /connect when canFloatPetWindow is false in Web runtime', async () => {
    const history = createMemoryHistory({ initialEntries: ['/overlay/pet'] });
    const router = createVerdorRouter(undefined, { history });
    await router.load();

    expect(router.state.location.pathname).toBe('/connect');
  });

  it('redirects disconnected /nodes/$nodeId to /connect and allows connected node', async () => {
    const historyDisconnected = createMemoryHistory({ initialEntries: ['/nodes/node-1'] });
    const router1 = createVerdorRouter(undefined, { history: historyDisconnected });
    await router1.load();
    expect(router1.state.location.pathname).toBe('/connect');

    useConnectionStore.getState().applyConnectionState({
      status: 'connected',
      mode: 'remote',
      transportLabel: 'Connect HTTPS',
      endpointAddress: 'https://daemon.example.com',
      clientId: 'web-1',
      handshake: {
        daemonId: 'node-1',
        daemonEpoch: 'ep-1',
        hostname: 'remote-host',
        ephemeral: false,
        protocolVersion: 1,
        daemonVersion: '0.1.0',
        capabilities: [],
        daemonOs: '',
        daemonArch: '',
        releaseChannel: '',
        installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
        updatable: false,
        updateBlockedReason: '',
        remoteUpdateAllowed: false,
        activeTurnCount: 0,
        runningTaskCount: 0,
      },
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    });

    const historyRoot = createMemoryHistory({ initialEntries: ['/'] });
    const router2 = createVerdorRouter(undefined, { history: historyRoot });
    await router2.load();
    expect(router2.state.location.pathname).toBe('/nodes/node-1');
  });
});
