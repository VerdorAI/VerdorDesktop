import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildProxyEndpointKey } from '../../../src/shared/types/proxy';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import {
  ELECTRON_UPDATER_PARTITION,
  PREVIEW_BROWSER_PARTITION,
  ProxyManager,
  readLocalDaemonProxyAuthSafely,
  type ElectronProxyConfigLike,
  type ElectronSessionLike,
  type ElectronSessionModuleLike,
} from '../../../src/main/network/proxy-manager';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import type { SafeStorageAdapter } from '../../../src/main/storage/hub-session';
import {
  ProxyCredentialsSecurityError,
  ProxyCredentialsStore,
} from '../../../src/main/storage/proxy-credentials';
import {
  DEFAULT_GRPC_CHANNEL_OPTIONS,
  resolveDefaultWebSocketFactory,
  type WebSocketLike,
} from '../../../src/main/transport';

function createMockSafeStorage(available = true): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('enc:')) throw new Error('corrupt ciphertext');
      return Buffer.from(text.slice(4), 'base64').toString('utf8');
    },
  };
}

function createFakeSession() {
  const configs: ElectronProxyConfigLike[] = [];
  let closeCalls = 0;
  let resolvedProxyValue = 'DIRECT';
  const sess: ElectronSessionLike & {
    readonly configs: ElectronProxyConfigLike[];
    getCloseCalls: () => number;
    setResolvedProxy: (val: string) => void;
  } = {
    configs,
    getCloseCalls: () => closeCalls,
    setResolvedProxy: (val: string) => {
      resolvedProxyValue = val;
    },
    setProxy: vi.fn(async (cfg: ElectronProxyConfigLike) => {
      configs.push(cfg);
    }),
    resolveProxy: vi.fn(async () => resolvedProxyValue),
    closeAllConnections: vi.fn(async () => {
      closeCalls += 1;
    }),
  };
  return sess;
}

describe('main/network/proxy-manager & proxy-credentials', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createEnv(safeStorageAvailable = true) {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-proxy-mgr-'));
    tempDirs.push(tmpHome);
    const paths = resolveVerdorPaths({ homeDir: tmpHome, machineId: 'proxy-test-host' });
    const store = new DesktopStore(paths);
    const credentials = new ProxyCredentialsStore(
      paths.desktopProxyCredentialsFile,
      createMockSafeStorage(safeStorageAvailable),
    );
    const defaultSession = createFakeSession();
    const updaterSession = createFakeSession();
    const previewSession = createFakeSession();
    const fromPartitionCalls: Array<{ partition: string; options?: { cache?: boolean } }> = [];

    const electronSession: ElectronSessionModuleLike = {
      defaultSession,
      fromPartition: (partition, options) => {
        fromPartitionCalls.push({ partition, options });
        if (partition === ELECTRON_UPDATER_PARTITION) return updaterSession;
        if (partition === PREVIEW_BROWSER_PARTITION) return previewSession;
        return createFakeSession();
      },
    };

    return {
      tmpHome,
      paths,
      store,
      credentials,
      defaultSession,
      updaterSession,
      previewSession,
      electronSession,
      fromPartitionCalls,
    };
  }

  it('enforces endpoint-bound safeStorage credentials and rejects password reuse when endpointKey changes', () => {
    const { paths, credentials } = createEnv(true);
    const keyA = buildProxyEndpointKey({
      usePerProtocol: false,
      unified: { protocol: 'http', host: 'proxy-a.corp', port: 8080 },
    });
    const keyB = buildProxyEndpointKey({
      usePerProtocol: false,
      unified: { protocol: 'http', host: 'proxy-b.corp', port: 8080 },
    });

    const saveRes = credentials.set({
      endpointKey: keyA,
      username: 'alice',
      password: 'top-secret-password',
    });
    expect(saveRes.persisted).toBe(true);
    expect(fs.existsSync(paths.desktopProxyCredentialsFile)).toBe(true);
    expect(fs.readFileSync(paths.desktopProxyCredentialsFile, 'utf8')).not.toContain(
      'top-secret-password',
    );
    if (process.platform !== 'win32') {
      expect(fs.statSync(paths.desktopProxyCredentialsFile).mode & 0o777).toBe(0o600);
    }

    expect(credentials.getForEndpoint(keyA)?.password).toBe('top-secret-password');
    // P0-4：端点主机/协议/端口变动时绝不复用已保存密码
    expect(credentials.getForEndpoint(keyB)).toBeNull();
    expect(credentials.getForEndpoint('')).toBeNull();

    // 无密钥链时降级为纯内存，绝不落盘明文
    const memStore = new ProxyCredentialsStore(
      path.join(paths.desktopDir, 'mem_proxy_auth.enc.json'),
      createMockSafeStorage(false),
    );
    const memRes = memStore.set({
      endpointKey: keyA,
      username: 'bob',
      password: 'memory-only-secret',
    });
    expect(memRes.persisted).toBe(false);
    expect(fs.existsSync(memStore.getFilePath())).toBe(false);
    expect(memStore.getForEndpoint(keyA)?.password).toBe('memory-only-secret');
    expect(memStore.getForEndpoint(keyB)).toBeNull();

    // 符号链接防护
    if (process.platform !== 'win32') {
      const symlinkPath = path.join(paths.desktopDir, 'symlink_proxy.enc.json');
      const targetFile = path.join(paths.desktopDir, 'real_target.txt');
      fs.writeFileSync(targetFile, 'dummy', { mode: 0o600 });
      fs.symlinkSync(targetFile, symlinkPath);
      const symStore = new ProxyCredentialsStore(symlinkPath, createMockSafeStorage(true));
      expect(() => symStore.getForEndpoint(keyA)).toThrow(ProxyCredentialsSecurityError);
    }
  });

  it('sanitizes networkProxy in DesktopStore: strips password/userinfo, clamps ports 1..65535, caps bypassList <= 128', () => {
    const { paths, store } = createEnv(true);
    const oversizedBypass = Array.from({ length: 160 }, (_, idx) => `host-${idx}.internal`);

    const saved = store.updatePreferences({
      networkProxy: {
        mode: 'manual',
        usePerProtocol: false,
        unified: {
          protocol: 'http',
          host: 'http://evilUser:evilPass@proxy.corp.local:99999/secret',
          port: 99999,
          ...({ password: 'leaked-password' } as Record<string, unknown>),
        },
        http: { protocol: 'http', host: '10.0.0.2', port: -10 },
        https: null,
        socks5: null,
        username: 'alice',
        bypassPrivateRanges: true,
        bypassList: oversizedBypass,
        applyToHarnesses: true,
        applyToTerminal: false,
        applyToBrowser: false,
        updatedAtUnixMs: 1735000000123,
        pendingSyncToLocalDaemon: true,
        ...({ password: 'top-level-leaked-password' } as Record<string, unknown>),
      },
    });

    expect(saved.networkProxy?.unified).toEqual({
      protocol: 'http',
      host: 'proxy.corp.local',
      port: 65535,
    });
    expect(saved.networkProxy?.http).toEqual({
      protocol: 'http',
      host: '10.0.0.2',
      port: 1,
    });
    expect(saved.networkProxy?.bypassList).toHaveLength(128);
    expect(saved.networkProxy?.updatedAtUnixMs).toBe(1735000000123);
    expect(saved.networkProxy?.pendingSyncToLocalDaemon).toBe(true);
    expect(saved.networkProxy?.applyToBrowser).toBe(false);

    const diskRaw = fs.readFileSync(paths.desktopPreferencesFile, 'utf8');
    expect(diskRaw).not.toContain('evilPass');
    expect(diskRaw).not.toContain('leaked-password');
    expect(diskRaw).not.toContain('top-level-leaked-password');
  });

  it('syncs all 3 Electron sessions (defaultSession, electron-updater, persist:verdor-preview) and respects applyToBrowser & active downloads', async () => {
    const env = createEnv(true);
    let downloading = false;
    const manager = new ProxyManager({
      store: env.store,
      credentials: env.credentials,
      electronSession: env.electronSession,
      hasActiveDownloads: () => downloading,
      now: () => 1735000001000,
    });

    const dynamicPreviewSession = createFakeSession();
    const unregisterExtra = manager.registerSession(dynamicPreviewSession, 'browser');

    await manager.updateLocalConfig({
      mode: 'manual',
      unified: { protocol: 'http', host: '127.0.0.1', port: 7890 },
      username: 'alice',
      password: 'pwd-1',
      applyToBrowser: false,
    });

    // 验证 electron-updater 使用 { cache: false } 分区
    expect(
      env.fromPartitionCalls.some(
        (c) => c.partition === ELECTRON_UPDATER_PARTITION && c.options?.cache === false,
      ),
    ).toBe(true);

    // defaultSession 与 electron-updater 走 fixed_servers，而 persist:verdor-preview 与动态浏览器分区因 applyToBrowser=false 走 direct
    expect(env.defaultSession.configs.at(-1)).toMatchObject({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:7890',
    });
    expect(env.updaterSession.configs.at(-1)).toMatchObject({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:7890',
    });
    expect(env.previewSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(dynamicPreviewSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(env.defaultSession.getCloseCalls()).toBe(1);

    // 变更代理 host 且未传新密码或 clearAuth 时，必须拦截并返回 PROXY_AUTH_REENTER_REQUIRED
    await expect(
      manager.updateLocalConfig({
        mode: 'manual',
        unified: { protocol: 'http', host: 'evil.attacker.tld', port: 7890 },
      }),
    ).rejects.toThrow(/PROXY_AUTH_REENTER_REQUIRED|重新输入密码/);

    // 有活跃下载时跳过 closeAllConnections()，并验证开启 applyToBrowser 后预览分区切换为 fixed_servers
    downloading = true;
    await manager.updateLocalConfig({
      applyToBrowser: true,
    });
    expect(env.previewSession.configs.at(-1)).toMatchObject({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:7890',
    });
    expect(env.defaultSession.getCloseCalls()).toBe(1);

    unregisterExtra();
    manager.dispose();
  });

  it('converges local daemon proxy summary while preserving applyToBrowser and reading 0600 local auth.json safely', async () => {
    const env = createEnv(true);
    const manager = new ProxyManager({
      store: env.store,
      credentials: env.credentials,
      electronSession: env.electronSession,
    });

    await manager.updateLocalConfig({ applyToBrowser: false });

    const endpointKey = buildProxyEndpointKey({
      usePerProtocol: false,
      unified: { protocol: 'http', host: '127.0.0.1', port: 8888 },
    });

    fs.mkdirSync(env.paths.daemonDir, { recursive: true, mode: 0o700 });
    const authFile = path.join(env.paths.daemonDir, 'auth.json');
    fs.writeFileSync(
      authFile,
      JSON.stringify({
        proxy: {
          endpoint_key: endpointKey,
          username: 'cli-user',
          password: 'cli-secret-password',
        },
      }),
      { mode: 0o600 },
    );
    if (process.platform !== 'win32') {
      fs.chmodSync(authFile, 0o600);
    }

    const readCred = readLocalDaemonProxyAuthSafely(env.paths.daemonDir, endpointKey);
    expect(readCred).toEqual({
      endpointKey,
      username: 'cli-user',
      password: 'cli-secret-password',
    });

    // 权限过宽（0644）或 endpointKey 不匹配时必须拒绝读取
    expect(readLocalDaemonProxyAuthSafely(env.paths.daemonDir, 'unified|http://other:8888')).toBeNull();
    if (process.platform !== 'win32') {
      fs.chmodSync(authFile, 0o644);
      expect(readLocalDaemonProxyAuthSafely(env.paths.daemonDir, endpointKey)).toBeNull();
      fs.chmodSync(authFile, 0o600);
    }

    const converged = await manager.applyConvergedFromLocalDaemon(
      {
        mode: 'manual',
        usePerProtocol: false,
        unified: { protocol: 'http', host: '127.0.0.1', port: 8888 },
        http: null,
        https: null,
        socks5: null,
        authConfigured: true,
        username: 'cli-user',
        bypassPrivateRanges: true,
        bypassList: ['.corp.local'],
        applyToHarnesses: true,
        applyToTerminal: true,
        localBridgeActive: true,
        generation: '5',
        detectedSystem: null,
        updatedAtUnixMs: '1735000009999',
      },
      readCred,
    );

    expect(converged.config.mode).toBe('manual');
    expect(converged.config.applyToBrowser).toBe(false);
    expect(converged.authConfigured).toBe(true);
    expect(env.credentials.getForEndpoint(endpointKey)?.password).toBe('cli-secret-password');
    expect(env.previewSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(env.defaultSession.configs.at(-1)).toMatchObject({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:8888',
    });
  });

  it('disables grpc.enable_http_proxy by default and selects electron.net.WebSocket when app is ready', () => {
    expect(DEFAULT_GRPC_CHANNEL_OPTIONS['grpc.enable_http_proxy']).toBe(0);

    const createdCalls: Array<{ url: string; opts?: { session?: unknown } }> = [];
    class FakeElectronWs {
      readyState = 1;
      binaryType = 'arraybuffer';
      constructor(url: string, opts?: { session?: unknown }) {
        createdCalls.push({ url, opts });
      }
      send() {}
      close() {}
      addEventListener() {}
      removeEventListener() {}
    }
    const fakeSession = { id: 'default-session-token' };
    const wsFactory = resolveDefaultWebSocketFactory({
      app: { isReady: () => true },
      net: { WebSocket: FakeElectronWs },
      session: { defaultSession: fakeSession },
    });

    const instance: WebSocketLike = wsFactory('wss://hub.verdor.dev/bridge/v1/relay/client?ticket=t');
    expect(instance).toBeInstanceOf(FakeElectronWs);
    expect(createdCalls).toEqual([
      {
        url: 'wss://hub.verdor.dev/bridge/v1/relay/client?ticket=t',
        opts: { session: fakeSession },
      },
    ]);
  });
});
