import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { x25519 } from '@noble/curves/ed25519.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  decodeYamuxHeader,
  encodeYamuxHeader,
  formatPubKeyFingerprint,
  NOISE_PROTOCOL_NAME,
  NOISE_RELAY_PROLOGUE,
  YAMUX_HEADER_SIZE,
  YamuxFlag,
  YamuxFrameType,
} from '../../../src/shared/relay';
import { ConnectionManager } from '../../../src/main/connection-manager';
import { loadVerdorCorePackage } from '../../../src/main/rpc/proto-loader';
import { resolveProtoRootDir } from '../../../src/main/daemon/locator';
import {
  WebSocketBinaryTransport,
  type WebSocketLike,
} from '../../../src/main/transport/hub-e2ee';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-cm-184-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略清理异常
    }
  }
});

describe('BUG 0184 Carbon review guards: sendFrame FIFO & ConnectionManager activeTransportGen isolation', () => {
  it('preserves strict FIFO frame order under concurrent sendFrame calls across 256~512 KiB hysteresis band (P1-4)', async () => {
    let buffered = 700 * 1024;
    const sentOrder: number[] = [];
    const mockWs: WebSocketLike = {
      readyState: 1,
      get bufferedAmount() {
        return buffered;
      },
      binaryType: 'arraybuffer',
      send(data) {
        const arr = data instanceof Uint8Array ? data : new Uint8Array(data);
        sentOrder.push(arr[0]);
      },
      close() {},
      addEventListener() {},
      removeEventListener() {},
    };

    const transport = await WebSocketBinaryTransport.connect(
      'wss://hub.example.com/ws',
      1_000,
      () => mockWs,
    );

    // f1 在 700 KiB > 512 KiB 处进入排空等待；随后缓冲降至 400 KiB（处于 256~512 KiB 迟滞带）时并发压入 f2
    const p1 = transport.sendFrame(new Uint8Array([1]));
    await new Promise((r) => setTimeout(r, 12));
    buffered = 400 * 1024;
    const p2 = transport.sendFrame(new Uint8Array([2]));
    await new Promise((r) => setTimeout(r, 15));

    // f2 绝不能越过仍在等待降至 <=256 KiB 的 f1 提前发出
    expect(sentOrder).toEqual([]);

    buffered = 128 * 1024;
    await Promise.all([p1, p2]);
    expect(sentOrder).toEqual([1, 2]);
    transport.close();
  });

  it('keeps active relay tunnel lifecycle bound after an aborted connectHubNode or failed Make-Before-Break switch (P0-1)', async () => {
    const rootDir = makeTempDir();
    const sockDir = fs.mkdtempSync(path.join('/tmp', 'vh184g-'));
    if (process.platform !== 'win32') fs.chmodSync(sockDir, 0o700);
    tempDirs.push(sockDir);

    // 启动真实最小 gRPC NodeService UDS 服务端，并桥接进模拟 Noise+Yamux 远端守护进程
    const protoPkg = loadVerdorCorePackage(resolveProtoRootDir());
    const grpcServer = new grpc.Server();
    grpcServer.addService(protoPkg.verdor.core.v1.NodeService.service, {
      Handshake: (
        _call: unknown,
        cb: (err: null, res: Record<string, unknown>) => void,
      ) => {
        cb(null, {
          protocolVersion: 1,
          daemonId: 'daemon-a',
          daemonEpoch: 'ep-a',
          hostname: 'Host-A',
          capabilities: [],
          ephemeral: false,
        });
      },
      ListHarnesses: (
        _call: unknown,
        cb: (err: null, res: { harnesses: unknown[] }) => void,
      ) => {
        cb(null, { harnesses: [] });
      },
    });
    const upstreamSock = path.join(sockDir, 'up.sock');
    await new Promise<void>((resolve, reject) => {
      grpcServer.bindAsync(
        `unix://${upstreamSock}`,
        grpc.ServerCredentials.createInsecure(),
        (err) => (err ? reject(err) : resolve()),
      );
    });

    const kpA = x25519.keygen();
    const netMod = await import('node:net');

    const makeQueue = () => {
      const q: Uint8Array[] = [];
      const w: Array<(f: Uint8Array | null) => void> = [];
      let closed = false;
      return {
        push(f: Uint8Array) {
          if (closed) return;
          const cp = new Uint8Array(f);
          const fn = w.shift();
          if (fn) fn(cp);
          else q.push(cp);
        },
        read(): Promise<Uint8Array | null> {
          if (q.length > 0) return Promise.resolve(q.shift()!);
          if (closed) return Promise.resolve(null);
          return new Promise((r) => w.push(r));
        },
        close() {
          if (closed) return;
          closed = true;
          for (const fn of w.splice(0)) fn(null);
        },
      };
    };

    const c2s = makeQueue();
    const s2c = makeQueue();
    const dropTunnelA = () => {
      c2s.close();
      s2c.close();
    };

    // 内存 Noise NK Responder + Yamux 转发至真实 upstreamSock gRPC Server
    void (async () => {
      const enc = new TextEncoder();
      const nonce = (n: number) => {
        const b = new Uint8Array(12);
        const v = new DataView(b.buffer);
        v.setUint32(4, n >>> 0, true);
        return b;
      };
      const hkdf2 = (ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] => {
        const t = hmac(sha256, ck, ikm);
        const o1 = hmac(sha256, t, new Uint8Array([1]));
        const o2 = hmac(sha256, t, concatBytes(o1, new Uint8Array([2])));
        return [o1, o2];
      };
      let h: Uint8Array = new Uint8Array(32);
      h.set(enc.encode(NOISE_PROTOCOL_NAME));
      let ck: Uint8Array = new Uint8Array(h);
      h = sha256(concatBytes(h, enc.encode(NOISE_RELAY_PROLOGUE)));
      h = sha256(concatBytes(h, kpA.publicKey));
      const m1 = await c2s.read();
      if (!m1) return;
      const re = m1.subarray(0, 32);
      const b1 = m1.subarray(32);
      h = sha256(concatBytes(h, re));
      let k: Uint8Array;
      [ck, k] = hkdf2(ck, x25519.getSharedSecret(kpA.secretKey, re));
      chacha20poly1305(k, nonce(0), h).decrypt(b1);
      h = sha256(concatBytes(h, b1));
      const eph = x25519.keygen();
      h = sha256(concatBytes(h, eph.publicKey));
      [ck, k] = hkdf2(ck, x25519.getSharedSecret(eph.secretKey, re));
      const b2 = chacha20poly1305(k, nonce(0), h).encrypt(new Uint8Array(0));
      h = sha256(concatBytes(h, b2));
      s2c.push(concatBytes(eph.publicKey, b2));
      const [rk, sk] = hkdf2(ck, new Uint8Array(0));
      let rn = 0;
      let sn = 0;
      let buf = new Uint8Array(0);
      const sendPlain = (p: Uint8Array) =>
        s2c.push(chacha20poly1305(sk, nonce(sn++), new Uint8Array(0)).encrypt(p));
      const readExact = async (n: number): Promise<Uint8Array | null> => {
        while (buf.length < n) {
          const f = await c2s.read();
          if (!f) return null;
          buf = concatBytes(buf, chacha20poly1305(rk, nonce(rn++), new Uint8Array(0)).decrypt(f));
        }
        const out = buf.subarray(0, n);
        buf = buf.subarray(n);
        return out;
      };
      const sockets = new Map<number, import('node:net').Socket>();
      while (true) {
        const rh = await readExact(YAMUX_HEADER_SIZE);
        if (!rh) break;
        const hdr = decodeYamuxHeader(rh);
        if (hdr.type === YamuxFrameType.Ping && (hdr.flags & YamuxFlag.SYN) !== 0) {
          sendPlain(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length));
        } else if (hdr.type === YamuxFrameType.WindowUpdate && (hdr.flags & YamuxFlag.SYN) !== 0) {
          const s = netMod.createConnection(upstreamSock);
          sockets.set(hdr.streamId, s);
          s.on('data', (chunk: Buffer) => {
            const bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
            sendPlain(
              concatBytes(encodeYamuxHeader(YamuxFrameType.Data, 0, hdr.streamId, bytes.length), bytes),
            );
          });
          s.on('end', () =>
            sendPlain(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.FIN, hdr.streamId, 0)),
          );
          sendPlain(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, hdr.streamId, 0));
        } else if (hdr.type === YamuxFrameType.Data && hdr.length > 0) {
          const body = await readExact(hdr.length);
          if (!body) break;
          sockets.get(hdr.streamId)?.write(body);
        }
      }
      for (const s of sockets.values()) s.destroy();
    })();

    const hubFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as { daemonId?: string }) : {};
      if (url.endsWith('/OpenRelaySession') && body.daemonId === 'daemon-a') {
        return new Response(
          JSON.stringify({
            sessionId: 's-a',
            clientTicket: 'tok-a',
            relayWsPath: '/bridge/v1/relay/client',
            expiresAtUnixMs: String(Date.now() + 30_000),
            daemonStaticPubkey: bytesToBase64(kpA.publicKey),
            pubkeyFingerprint: formatPubKeyFingerprint(kpA.publicKey),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ code: 'unavailable', message: 'node offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const manager = new ConnectionManager({
      verdorRootDir: rootDir,
      isolated: true,
      hubFetchImpl: hubFetch,
      hubDialDeps: {
        socketBaseDir: sockDir,
        maxReconnectAttempts: 0,
        yamuxOptions: { keepAliveIntervalMs: 0 },
        createBinaryTransport: async () => ({
          sendFrame: async (f) => c2s.push(f),
          recvFrame: () => s2c.read(),
          close: dropTunnelA,
        }),
      },
    });

    try {
      const stateA = await manager.connect({
        mode: 'remote',
        profileName: 'Host-A',
        remote: {
          transport: 'hub_zk_relay',
          hubUrl: 'https://hub.example.com',
          nodeId: 'daemon-a',
          relayToken: 'tok-a',
          daemonStaticPubKey: bytesToBase64(kpA.publicKey),
        },
      });
      expect(stateA.status).toBe('connected');

      // 1) 调用 connectHubNode 尝试切换离线节点 B（提前失败并递增了 sessionGeneration）
      const failedB = await manager.connectHubNode('daemon-offline-b', {
        hubUrl: 'https://hub.example.com',
      });
      expect(failedB.ok).toBe(false);
      expect(manager.getState().status).toBe('connected');

      // 2) 此时掐断仍在活跃的节点 A 底层隧道：ConnectionManager 绝不能因 sessionGeneration 推进而失聪卡在假在线！
      dropTunnelA();
      await vi.waitFor(
        () => {
          expect(manager.getState().status).toBe('error');
        },
        { timeout: 2_000 },
      );
    } finally {
      await manager.shutdown();
      await new Promise<void>((resolve) => grpcServer.tryShutdown(() => resolve()));
    }
  });
});
