import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildProxyEndpointKey, normalizeProxyEndpoint } from '../../../src/shared/types/proxy';
import { ConnectionManager } from '../../../src/main/connection-manager';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import {
  buildElectronProxyConfig,
  createMainFetch,
  PROXY_LOGIN_BREAKER_WINDOW_MS,
  ProxyManager,
  readLocalDaemonProxyAuthSafely,
  type ElectronAppLike,
  type ElectronClientRequestLike,
  type ElectronIncomingMessageLike,
  type ElectronNetModuleLike,
  type ElectronSessionLike,
  type ElectronSessionModuleLike,
} from '../../../src/main/network/proxy-manager';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import type { SafeStorageAdapter } from '../../../src/main/storage/hub-session';
import {
  ProxyCredentialsSecurityError,
  ProxyCredentialsStore,
} from '../../../src/main/storage/proxy-credentials';

class FakeClientRequest extends EventEmitter implements ElectronClientRequestLike {
  public aborted = false;
  public setHeader(): void {}
  public write(): void {}
  public end(): void {
    this.emit('_ended');
  }
  public abort(): void {
    this.aborted = true;
    this.emit('abort');
  }
  public followRedirect(): void {}
}

class FakeIncomingMessage extends EventEmitter implements ElectronIncomingMessageLike {
  public pauseCalls = 0;
  public resumeCalls = 0;
  constructor(
    public readonly statusCode: number,
    public readonly headers: Record<string, string | string[]> = {},
    public readonly statusMessage = 'OK',
  ) {
    super();
  }
  public pause(): void { this.pauseCalls += 1; }
  public resume(): void { this.resumeCalls += 1; }
}

const mockSafeStorage = (): SafeStorageAdapter => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`enc:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8'),
  decryptString: (buf) => {
    const text = buf.toString('utf8');
    if (!text.startsWith('enc:')) throw new Error('corrupt');
    return Buffer.from(text.slice(4), 'base64').toString('utf8');
  },
});

const fakeSessionMod = (): ElectronSessionModuleLike => {
  const mk = (): ElectronSessionLike => ({
    setProxy: vi.fn(async () => undefined),
    resolveProxy: vi.fn(async () => 'DIRECT'),
    closeAllConnections: vi.fn(async () => undefined),
  });
  return { defaultSession: mk(), fromPartition: () => mk() };
};

describe('Carbon audit remediation · main proxy, fetch, convergence & security', () => {
  const tempDirs: string[] = [];
  const managers: ConnectionManager[] = [];

  afterEach(async () => {
    for (const cm of managers.splice(0)) await cm.shutdown().catch(() => undefined);
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  function createEnv(opts?: { now?: () => number; netImpl?: ElectronNetModuleLike; appImpl?: ElectronAppLike }) {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-proxy-rem-'));
    tempDirs.push(tmpHome);
    const paths = resolveVerdorPaths({ homeDir: tmpHome, machineId: 'rem-host' });
    const store = new DesktopStore(paths);
    const credentials = new ProxyCredentialsStore(paths.desktopProxyCredentialsFile, mockSafeStorage());
    const proxyManager = new ProxyManager({
      store,
      credentials,
      electronSession: fakeSessionMod(),
      electronApp: opts?.appImpl ?? { isReady: () => true, on: () => undefined },
      electronNet: opts?.netImpl,
      now: opts?.now,
    });
    return { tmpHome, paths, store, credentials, proxyManager };
  }

  it('[P0-1] supports 5 concurrent authenticated requests, trips on 3rd strike per request, never extends breaker window on reject, and clears strikes on 200', async () => {
    let clock = 1_000;
    let forceFailRequest = false;
    const appListeners: Array<(...args: unknown[]) => void> = [];
    const appImpl: ElectronAppLike = {
      isReady: () => true,
      on: (_evt, listener) => { appListeners.push(listener as (...args: unknown[]) => void); },
      off: () => undefined,
    };

    const singleReqReplies: Array<string | undefined> = [];
    const netMod: ElectronNetModuleLike = {
      request: () => {
        const req = new FakeClientRequest();
        req.once('_ended', () => {
          queueMicrotask(() => {
            if (forceFailRequest) {
              for (let i = 0; i < 3; i += 1) {
                req.emit(
                  'login',
                  { isProxy: true, host: '127.0.0.1', port: 8080, scheme: 'basic' },
                  (u?: string) => singleReqReplies.push(u),
                );
              }
              const denied = new FakeIncomingMessage(407);
              req.emit('response', denied);
              denied.emit('end');
              return;
            }
            let got: { u?: string; p?: string } = {};
            req.emit(
              'login',
              { isProxy: true, host: '127.0.0.1', port: 8080, scheme: 'basic' },
              (u?: string, p?: string) => { got = { u, p }; },
            );
            const ok = got.u === 'alice' && got.p === 'good-pass';
            const incoming = new FakeIncomingMessage(ok ? 200 : 407);
            req.emit('response', incoming);
            incoming.emit('data', Buffer.from(ok ? 'ok' : 'denied'));
            incoming.emit('end');
          });
        });
        return req;
      },
    };

    const { proxyManager } = createEnv({ now: () => clock, netImpl: netMod, appImpl });
    await proxyManager.updateLocalConfig({
      mode: 'manual',
      unified: { protocol: 'http', host: '127.0.0.1', port: 8080 },
      username: 'alice',
      password: 'good-pass',
    });
    proxyManager.installAppLoginListener();

    // 1. 跨 WebContents / 多 URL 5 次并发首次 407 质询绝不互相累加误熔断
    const appReplies: Array<string | undefined> = [];
    for (let i = 1; i <= 5; i += 1) {
      appListeners[0]!(
        { preventDefault: () => undefined },
        { id: i },
        { url: `https://example.com/resource/${i}?q=1` },
        { isProxy: true, host: '127.0.0.1', port: 8080, scheme: 'basic' },
        (u?: string) => appReplies.push(u),
      );
    }
    expect(appReplies).toEqual(['alice', 'alice', 'alice', 'alice', 'alice']);

    // 2. 同作用域连续 3 次 407 在第 3 次熔断；拒单不续期 lastAtMs，窗口到期自愈
    const authInfo = { isProxy: true, host: '127.0.0.1', port: 8080, scheme: 'basic' };
    const invoke = () => proxyManager.handleProxyLogin(authInfo, () => undefined, undefined, { scopeKey: 'wc:9|https://a.test/x' });
    clock = 10_000;
    const seq: boolean[] = [invoke()];
    clock = 10_200;
    seq.push(invoke());
    clock = 10_400;
    seq.push(invoke()); // strike 3 -> tripped (lastAtMs stays 10_200)
    clock = 14_500;
    seq.push(invoke()); // still tripped (must NOT refresh lastAtMs!)
    clock = 10_200 + PROXY_LOGIN_BREAKER_WINDOW_MS + 1;
    seq.push(invoke()); // auto-healed after window expires
    expect(seq).toEqual([true, true, false, false, true]);

    // 3. 单次 createMainFetch 连续 3 次 407 精确在第 3 次熔断
    const fetcher = createMainFetch(proxyManager);
    forceFailRequest = true;
    expect((await fetcher('https://verdor.dev/fail')).status).toBe(407);
    expect(singleReqReplies).toEqual(['alice', 'alice', undefined]);

    // 4. 5 次并发 createMainFetch 全部通过，且 200 响应清零该端点全局计数
    forceFailRequest = false;
    clock = 30_000;
    expect(invoke()).toBe(true);
    expect(invoke()).toBe(true);
    expect(invoke()).toBe(false);
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) => fetcher(`https://verdor.dev/p/${idx}`)),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(invoke()).toBe(true);
  });

  it('[P0-2] ConnectionManager.updateLocalNetworkProxy skips RPC on applyToBrowser-only or markPendingSync:false, protects Daemon auth, and ignores stale notice', async () => {
    const { tmpHome, proxyManager } = createEnv({ now: () => 50_000 });
    const cm = new ConnectionManager({
      homeDir: tmpHome, machineId: 'cm-p02', proxyManager, hubSafeStorage: mockSafeStorage(), proxyWakeThrottleMs: 10,
    });
    managers.push(cm);

    const rpc = cm.getRpc();
    const updateSettingsSpy = vi.spyOn(rpc, 'updateSettings').mockResolvedValue({
      networkProxy: { updatedAtUnixMs: '60000' },
    } as never);
    const getConfigSummarySpy = vi.spyOn(rpc, 'getConfigSummary').mockResolvedValue({
      networkProxy: {
        mode: 'direct', usePerProtocol: false, unified: null, http: null, https: null, socks5: null,
        authConfigured: true, username: 'env-user', bypassPrivateRanges: true, bypassList: [],
        applyToHarnesses: true, applyToTerminal: true, localBridgeActive: false, generation: '2',
        detectedSystem: null, updatedAtUnixMs: '40000',
      },
    } as never);
    vi.spyOn(rpc, 'isLocalUdsTransport').mockReturnValue(true);

    (cm as unknown as { localNodeId: string; slots: Map<string, unknown> }).localNodeId = 'local-1';
    (cm as unknown as { slots: Map<string, unknown> }).slots.set('local-1', {
      deviceId: 'local-1', poolNodeId: 'local-1', isLocal: true, status: 'connected',
      reconnecting: false, activeLinkKind: 'local_uds',
    });

    await cm.updateLocalNetworkProxy({ applyToBrowser: false });
    expect(updateSettingsSpy).not.toHaveBeenCalled();

    await cm.updateLocalNetworkProxy({
      mode: 'manual', unified: { protocol: 'http', host: '127.0.0.1', port: 7890 }, markPendingSync: false,
    });
    expect(updateSettingsSpy).not.toHaveBeenCalled();

    await cm.updateLocalNetworkProxy({ bypassPrivateRanges: false });
    expect(updateSettingsSpy).toHaveBeenCalledTimes(1);
    expect(updateSettingsSpy.mock.calls[0]?.[0]?.networkProxy?.clearAuth).toBeUndefined();

    await cm.updateLocalNetworkProxy({ clearAuth: true });
    expect(updateSettingsSpy).toHaveBeenCalledTimes(2);
    expect(updateSettingsSpy.mock.calls[1]?.[0]?.networkProxy?.clearAuth).toBe(true);

    await proxyManager.updateLocalConfig({
      mode: 'manual', unified: { protocol: 'http', host: '10.0.0.8', port: 8080 }, markPendingSync: true,
    });
    await cm.convergeLocalNetworkProxy('local-1', 'notice');
    expect(getConfigSummarySpy).toHaveBeenCalled();
    expect(proxyManager.getConfig().mode).toBe('manual');
    expect(proxyManager.getConfig().unified?.host).toBe('10.0.0.8');
  });

  it('[P1-1 & P1-5] fixes per-protocol HTTPS fallback, <-loopback> filtering, .domain expansion, and IPv6/empty endpointKey boundaries', () => {
    const cfg = buildElectronProxyConfig(
      {
        mode: 'manual', usePerProtocol: true, unified: null,
        http: { protocol: 'http', host: '127.0.0.1', port: 7890 }, https: null,
        socks5: { protocol: 'socks5', host: '127.0.0.1', port: 1080 },
        username: '', bypassPrivateRanges: false,
        bypassList: ['<-loopback>', '<-LOOPBACK>', '.corp.example', 'api.internal'],
        applyToHarnesses: true, applyToTerminal: true, applyToBrowser: true,
        updatedAtUnixMs: 1, pendingSyncToLocalDaemon: false,
      },
      'app',
    );
    expect(cfg.mode).toBe('fixed_servers');
    expect(cfg.proxyRules).toBe('http=http://127.0.0.1:7890;https=http://127.0.0.1:7890;socks=socks5://127.0.0.1:1080');
    const rules = (cfg.proxyBypassRules ?? '').split(',');
    for (const expected of ['localhost', '*.localhost', '127.0.0.0/8', 'corp.example', '*.corp.example', 'api.internal']) {
      expect(rules).toContain(expected);
    }
    expect(rules.some((r) => r.toLowerCase() === '<-loopback>')).toBe(false);

    expect(buildProxyEndpointKey({ usePerProtocol: true, http: null, https: null, socks5: null })).toBe('');
    expect(
      buildProxyEndpointKey({ usePerProtocol: false, unified: { protocol: 'http', host: '[::1]', port: 7890 } }),
    ).toBe(
      buildProxyEndpointKey({ usePerProtocol: false, unified: { protocol: 'http', host: '::1', port: 7890 } }),
    );
    expect(normalizeProxyEndpoint({ protocol: 'http', host: '[::1]', port: 7890 })?.host).toBe('::1');
  });

  it('[P1-2] rejects stream on premature close before end and applies pause/resume backpressure', async () => {
    let mode: 'premature' | 'backpressure' = 'premature';
    let capturedIncoming: FakeIncomingMessage | null = null;
    const netMod: ElectronNetModuleLike = {
      request: () => {
        const req = new FakeClientRequest();
        req.once('_ended', () => {
          queueMicrotask(() => {
            const incoming = new FakeIncomingMessage(200);
            capturedIncoming = incoming;
            req.emit('response', incoming);
            if (mode === 'premature') {
              incoming.emit('data', Buffer.from('partial'));
              incoming.emit('close');
            } else {
              incoming.emit('data', Buffer.from('chunk-1'));
              incoming.emit('data', Buffer.from('chunk-2'));
            }
          });
        });
        return req;
      },
    };
    const fetcher = createMainFetch(createEnv({ netImpl: netMod }).proxyManager);

    const prematureResp = await fetcher('https://verdor.dev/bin');
    await expect(prematureResp.text()).rejects.toThrow(/prematurely/i);

    mode = 'backpressure';
    const bpResp = await fetcher('https://verdor.dev/large');
    const reader = bpResp.body!.getReader();
    await new Promise((r) => setTimeout(r, 10));
    expect(capturedIncoming!.pauseCalls).toBeGreaterThanOrEqual(1);
    expect(Buffer.from((await reader.read()).value!).toString('utf8')).toBe('chunk-1');
    expect(Buffer.from((await reader.read()).value!).toString('utf8')).toBe('chunk-2');
    expect(capturedIncoming!.resumeCalls).toBeGreaterThanOrEqual(1);
    capturedIncoming!.emit('end');
    expect((await reader.read()).done).toBe(true);
  });

  it('[P1-6] wakes reconnecting/failed remote relay slots on substantive proxy change and ignores applyToBrowser-only toggles', async () => {
    const { tmpHome, proxyManager } = createEnv();
    const cm = new ConnectionManager({
      homeDir: tmpHome, machineId: 'cm-p16', proxyManager, hubSafeStorage: mockSafeStorage(), proxyWakeThrottleMs: 15,
    });
    managers.push(cm);

    const wakeSpy = vi.spyOn(cm.getRpc(), 'wakeTransportReconnect').mockReturnValue(true);
    const connectDeviceSpy = vi.spyOn(cm, 'connectDevice').mockResolvedValue({} as never);
    const slots = (cm as unknown as { slots: Map<string, unknown> }).slots;
    slots.set('local-uds', { deviceId: 'local-uds', poolNodeId: 'local-uds', isLocal: true, status: 'error', reconnecting: false });
    slots.set('remote-backoff', { deviceId: 'remote-backoff', poolNodeId: 'remote-backoff', isLocal: false, status: 'connected', reconnecting: true });
    slots.set('remote-failed', { deviceId: 'remote-failed', poolNodeId: 'remote-failed', isLocal: false, status: 'error', reconnecting: false, hubUrl: 'https://hub.verdor.dev' });

    await proxyManager.updateLocalConfig({ applyToBrowser: false });
    await new Promise((r) => setTimeout(r, 40));
    expect(wakeSpy).not.toHaveBeenCalled();
    expect(connectDeviceSpy).not.toHaveBeenCalled();

    await proxyManager.updateLocalConfig({ mode: 'manual', unified: { protocol: 'http', host: '127.0.0.1', port: 7890 } });
    await new Promise((r) => setTimeout(r, 40));
    expect(wakeSpy).toHaveBeenCalledWith('remote-backoff');
    expect(connectDeviceSpy).toHaveBeenCalledWith('remote-failed', { hubUrl: 'https://hub.verdor.dev' });
    expect(connectDeviceSpy).not.toHaveBeenCalledWith('local-uds', expect.anything());
  });

  it('[P2-1] hardens ancestor symlink checks in ProxyCredentialsStore and daemonDir checks in readLocalDaemonProxyAuthSafely', () => {
    if (process.platform === 'win32') return;
    const { tmpHome } = createEnv();

    const realRoot = path.join(tmpHome, 'real-ancestor');
    fs.mkdirSync(realRoot, { recursive: true, mode: 0o700 });
    const symAncestor = path.join(tmpHome, 'sym-ancestor');
    fs.symlinkSync(realRoot, symAncestor);
    const store = new ProxyCredentialsStore(path.join(symAncestor, 'nested', 'proxy_auth.enc.json'), mockSafeStorage());
    expect(() => store.set({ endpointKey: 'unified|http://127.0.0.1:7890', username: 'u', password: 'p' })).toThrow(ProxyCredentialsSecurityError);
    expect(() => store.getForEndpoint('unified|http://127.0.0.1:7890')).toThrow(ProxyCredentialsSecurityError);

    const key = 'unified|http://127.0.0.1:8888';
    const goodParent = path.join(tmpHome, 'good-parent');
    const daemonDir = path.join(goodParent, 'daemon');
    fs.mkdirSync(daemonDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(daemonDir, 0o700);
    const authFile = path.join(daemonDir, 'auth.json');
    fs.writeFileSync(authFile, JSON.stringify({ proxy: { endpoint_key: key, username: 'u', password: 's' } }), { mode: 0o600 });
    fs.chmodSync(authFile, 0o600);
    expect(readLocalDaemonProxyAuthSafely(daemonDir, key)?.password).toBe('s');

    fs.chmodSync(daemonDir, 0o755);
    expect(readLocalDaemonProxyAuthSafely(daemonDir, key)).toBeNull();
    fs.chmodSync(daemonDir, 0o700);

    const symParent = path.join(tmpHome, 'sym-parent');
    fs.symlinkSync(goodParent, symParent);
    expect(readLocalDaemonProxyAuthSafely(path.join(symParent, 'daemon'), key)).toBeNull();
  });
});
