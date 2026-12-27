import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import {
  createMainFetch,
  ProxyManager,
  type ElectronClientRequestLike,
  type ElectronIncomingMessageLike,
  type ElectronNetModuleLike,
} from '../../../src/main/network/proxy-manager';
import {
  createLocalProxyForwardBridge,
  openSocketViaProxy,
  ProxyTunnelError,
} from '../../../src/main/network/proxy-tunnel';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { ProxyCredentialsStore } from '../../../src/main/storage/proxy-credentials';

class FakeClientRequest extends EventEmitter implements ElectronClientRequestLike {
  public readonly headers = new Map<string, string>();
  public readonly written: Array<string | Buffer | Uint8Array> = [];
  public aborted = false;
  public followRedirectCalls = 0;

  public setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }
  public write(chunk: string | Buffer | Uint8Array): void {
    this.written.push(chunk);
  }
  public end(chunk?: string | Buffer | Uint8Array): void {
    if (chunk !== undefined) {
      this.written.push(chunk);
    }
    this.emit('_ended');
  }
  public abort(): void {
    this.aborted = true;
    this.emit('abort');
  }
  public followRedirect(): void {
    this.followRedirectCalls += 1;
    this.emit('_followed');
  }
}

class FakeIncomingMessage extends EventEmitter implements ElectronIncomingMessageLike {
  constructor(
    public readonly statusCode: number,
    public readonly headers: Record<string, string | string[]> = {},
    public readonly statusMessage = 'OK',
  ) {
    super();
  }
  public resume(): void {}
}

describe('main/network/createMainFetch & proxy-tunnel', () => {
  const tempDirs: string[] = [];
  const servers: net.Server[] = [];
  const openSockets = new Set<net.Socket>();

  afterEach(async () => {
    for (const sock of openSockets) {
      sock.destroy();
    }
    openSockets.clear();
    for (const srv of servers.splice(0)) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function buildManager(
    netImpl?: ElectronNetModuleLike,
    appReady = true,
    fallbackFetch?: typeof globalThis.fetch,
  ) {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-main-fetch-'));
    tempDirs.push(tmpHome);
    const paths = resolveVerdorPaths({ homeDir: tmpHome, machineId: 'fetch-test' });
    const store = new DesktopStore(paths);
    const credentials = new ProxyCredentialsStore(paths.desktopProxyCredentialsFile);
    return new ProxyManager({
      store,
      credentials,
      electronApp: {
        isReady: () => appReady,
        on: () => undefined,
      },
      electronNet: netImpl,
      fallbackFetch,
    });
  }

  it('returns standard 302 Response with Location header on redirect:manual without crashing and aborts underlying ClientRequest', async () => {
    const requests: FakeClientRequest[] = [];
    const netMod: ElectronNetModuleLike = {
      request: () => {
        const req = new FakeClientRequest();
        requests.push(req);
        req.once('_ended', () => {
          queueMicrotask(() => {
            req.emit(
              'redirect',
              302,
              'GET',
              'https://objects.githubusercontent.com/release-asset-123',
              {
                'x-github-request-id': ['abc-123'],
              },
            );
          });
        });
        return req;
      },
    };

    const manager = buildManager(netMod, true);
    const mainFetch = createMainFetch(manager);

    const resp = await mainFetch('https://github.com/VerdorAI/VerdorDaemon/releases/download/v1.0.0/bin', {
      method: 'GET',
      redirect: 'manual',
    });

    expect(resp.status).toBe(302);
    expect(resp.headers.get('location')).toBe(
      'https://objects.githubusercontent.com/release-asset-123',
    );
    expect(resp.headers.get('x-github-request-id')).toBe('abc-123');
    expect(requests[0]?.aborted).toBe(true);
    expect(requests[0]?.followRedirectCalls).toBe(0);
  });

  it('follows redirects in default mode, bridges streaming body, and falls back to global fetch before app.isReady()', async () => {
    const netMod: ElectronNetModuleLike = {
      request: () => {
        const req = new FakeClientRequest();
        req.once('_ended', () => {
          queueMicrotask(() => {
            req.emit('redirect', 302, 'GET', 'https://verdor.dev/final', {});
          });
        });
        req.once('_followed', () => {
          queueMicrotask(() => {
            const incoming = new FakeIncomingMessage(200, {
              'content-type': 'application/json',
            });
            req.emit('response', incoming);
            incoming.emit('data', Buffer.from('{"ok":'));
            incoming.emit('data', Buffer.from('true}'));
            incoming.emit('end');
          });
        });
        return req;
      },
    };

    const readyManager = buildManager(netMod, true);
    const resp = await createMainFetch(readyManager)('https://verdor.dev/start');
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ ok: true });

    const fallback = vi.fn(async () => new Response('fallback-body', { status: 200 }));
    const notReadyManager = buildManager(netMod, false, fallback);
    const fbResp = await createMainFetch(notReadyManager)('https://verdor.dev/before-ready');
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(await fbResp.text()).toBe('fallback-body');
  });

  it('enforces 2-strike 407 circuit breaker on net.request login events', async () => {
    const loginReplies: Array<{ username?: string; password?: string }> = [];
    const netMod: ElectronNetModuleLike = {
      request: () => {
        const req = new FakeClientRequest();
        req.once('_ended', () => {
          queueMicrotask(() => {
            for (let i = 0; i < 3; i += 1) {
              req.emit(
                'login',
                { isProxy: true, host: '127.0.0.1', port: 8080, scheme: 'basic', realm: 'corp' },
                (username?: string, password?: string) => {
                  loginReplies.push({ username, password });
                },
              );
            }
            const incoming = new FakeIncomingMessage(407, {}, 'Proxy Authentication Required');
            req.emit('response', incoming);
            incoming.emit('end');
          });
        });
        return req;
      },
    };

    const manager = buildManager(netMod, true);
    await manager.updateLocalConfig({
      mode: 'manual',
      unified: { protocol: 'http', host: '127.0.0.1', port: 8080 },
      username: 'alice',
      password: 'wrong-password',
    });

    const resp = await createMainFetch(manager)('https://verdor.dev/api');
    expect(resp.status).toBe(407);
    expect(loginReplies).toEqual([
      { username: 'alice', password: 'wrong-password' },
      { username: 'alice', password: 'wrong-password' },
      { username: undefined, password: undefined },
    ]);
  });

  it('performs HTTP CONNECT handshake with Basic auth, preserves leftover bytes, and classifies HTTP 407', async () => {
    let capturedRequest = '';
    const okProxy = net.createServer((socket) => {
      openSockets.add(socket);
      socket.once('close', () => openSockets.delete(socket));
      socket.once('data', (chunk) => {
        capturedRequest = chunk.toString('utf8');
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\nEARLY_PAYLOAD');
        socket.on('data', (d) => socket.write(d));
      });
    });
    servers.push(okProxy);
    await new Promise<void>((resolve) => okProxy.listen(0, '127.0.0.1', resolve));
    const okPort = (okProxy.address() as net.AddressInfo).port;

    const tunneled = await openSocketViaProxy(
      {
        protocol: 'http',
        host: '127.0.0.1',
        port: okPort,
        username: 'u1',
        password: 'p1',
      },
      'remote.verdor.dev',
      7443,
      3_000,
    );
    openSockets.add(tunneled);
    try {
      expect(capturedRequest).toContain('CONNECT remote.verdor.dev:7443 HTTP/1.1');
      const expectedAuth = Buffer.from('u1:p1').toString('base64');
      expect(capturedRequest).toContain(`Proxy-Authorization: Basic ${expectedAuth}`);

      const received = await new Promise<string>((resolve) => {
        tunneled.once('data', (chunk) => resolve(chunk.toString('utf8')));
      });
      expect(received).toBe('EARLY_PAYLOAD');
    } finally {
      tunneled.destroy();
      openSockets.delete(tunneled);
    }

    // 407 场景验证
    const rejectProxy = net.createServer((socket) => {
      socket.once('data', () => {
        socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
      });
    });
    servers.push(rejectProxy);
    await new Promise<void>((resolve) => rejectProxy.listen(0, '127.0.0.1', resolve));
    const rejectPort = (rejectProxy.address() as net.AddressInfo).port;

    await expect(
      openSocketViaProxy(
        { protocol: 'http', host: '127.0.0.1', port: rejectPort },
        'remote.verdor.dev',
        7443,
        3_000,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ProxyTunnelError && err.reason === 'PROXY_AUTH_REQUIRED',
    );
  });

  it('performs RFC 1928/1929 SOCKS5 CONNECT handshake (ATYP 0x03 domain) and forwards over short 0600 UDS bridge', async () => {
    let seenDomain = '';
    let seenPort = 0;
    let seenAuth = '';

    const socksServer = net.createServer((socket) => {
      let stage = 0;
      socket.on('data', (buf) => {
        if (stage === 0) {
          expect(buf[0]).toBe(0x05);
          stage = 1;
          socket.write(Buffer.from([0x05, 0x02])); // 选择用户名密码认证
        } else if (stage === 1) {
          const ulen = buf[1]!;
          const user = buf.subarray(2, 2 + ulen).toString('utf8');
          const plen = buf[2 + ulen]!;
          const pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString('utf8');
          seenAuth = `${user}:${pass}`;
          stage = 2;
          socket.write(Buffer.from([0x01, 0x00]));
        } else if (stage === 2) {
          expect(buf[0]).toBe(0x05);
          expect(buf[1]).toBe(0x01); // CONNECT
          expect(buf[3]).toBe(0x03); // Domain ATYP
          const dlen = buf[4]!;
          seenDomain = buf.subarray(5, 5 + dlen).toString('utf8');
          seenPort = buf.readUInt16BE(5 + dlen);
          stage = 3;
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0x00, 0x00]));
        } else {
          socket.write(Buffer.concat([Buffer.from('ECHO:'), buf]));
        }
      });
    });
    servers.push(socksServer);
    await new Promise<void>((resolve) => socksServer.listen(0, '127.0.0.1', resolve));
    const socksPort = (socksServer.address() as net.AddressInfo).port;

    const bridge = await createLocalProxyForwardBridge({
      proxy: {
        protocol: 'socks5',
        host: '127.0.0.1',
        port: socksPort,
        username: 'socks-u',
        password: 'socks-p',
      },
      targetHost: 'node.example.org',
      targetPort: 7443,
      connectTimeoutMs: 3_000,
    });

    try {
      if (process.platform !== 'win32') {
        expect(fs.statSync(bridge.localSocketPath).mode & 0o777).toBe(0o600);
        expect(Buffer.byteLength(bridge.localSocketPath, 'utf8')).toBeLessThan(100);
      }

      const echoed = await new Promise<string>((resolve, reject) => {
        const client = net.connect(bridge.localSocketPath, () => {
          client.write('HELLO_DIRECT_TLS');
        });
        client.once('data', (chunk) => {
          client.destroy();
          resolve(chunk.toString('utf8'));
        });
        client.once('error', reject);
      });

      expect(seenAuth).toBe('socks-u:socks-p');
      expect(seenDomain).toBe('node.example.org');
      expect(seenPort).toBe(7443);
      expect(echoed).toBe('ECHO:HELLO_DIRECT_TLS');
    } finally {
      await bridge.close();
      if (process.platform !== 'win32') {
        expect(fs.existsSync(bridge.localSocketPath)).toBe(false);
      }
    }
  });
});
