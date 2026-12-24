import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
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
  type BinaryTransport,
} from '../../../src/shared/relay';
import type { HubRpcService } from '../../../src/main/rpc/services/hub.service';
import { KnownDaemonsStore } from '../../../src/main/storage/known-daemons';
import {
  dialHubE2eeTransport,
  WebSocketBinaryTransport,
  type WebSocketLike,
} from '../../../src/main/transport/hub-e2ee';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-b0184-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
function makeShortSocketDir(): string {
  const dir = fs.mkdtempSync(path.join('/tmp', 'vhub-184-'));
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
  tempDirs.push(dir);
  return dir;
}
function encodeNoiseNonce(nonce: number): Uint8Array {
  const buf = new Uint8Array(12);
  const view = new DataView(buf.buffer);
  view.setUint32(4, nonce >>> 0, true);
  view.setUint32(8, Math.floor(nonce / 0x100000000) >>> 0, true);
  return buf;
}
function noiseHkdf2(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const tmp = hmac(sha256, ck, ikm);
  const o1 = hmac(sha256, tmp, new Uint8Array([0x01]));
  const o2 = hmac(sha256, tmp, concatBytes(o1, new Uint8Array([0x02])));
  return [o1, o2];
}

function createMemoryBinaryTransportPair() {
  const makeHalf = () => {
    const queue: Uint8Array[] = [];
    const waiters: Array<(frame: Uint8Array | null) => void> = [];
    let closed = false;
    return {
      push(frame: Uint8Array) {
        if (closed) return;
        const copy = new Uint8Array(frame);
        const w = waiters.shift();
        if (w) w(copy);
        else queue.push(copy);
      },
      recv(): Promise<Uint8Array | null> {
        if (queue.length > 0) return Promise.resolve(queue.shift()!);
        if (closed) return Promise.resolve(null);
        return new Promise((resolve) => waiters.push(resolve));
      },
      close() {
        if (closed) return;
        closed = true;
        for (const w of waiters.splice(0)) w(null);
      },
    };
  };
  const c2s = makeHalf();
  const s2c = makeHalf();
  const dropLink = () => {
    c2s.close();
    s2c.close();
  };
  return {
    client: { sendFrame: async (f: Uint8Array) => c2s.push(f), recvFrame: () => s2c.recv(), close: dropLink } satisfies BinaryTransport,
    server: { sendFrame: async (f: Uint8Array) => s2c.push(f), recvFrame: () => c2s.recv(), close: dropLink } satisfies BinaryTransport,
    dropLink,
  };
}

/** 启动内存模拟 Daemon（Noise NK Responder + Yamux Ping ACK & 单流 Echo 回应）。 */
function spawnMockEchoDaemon(
  serverTransport: BinaryTransport,
  staticPriv: Uint8Array,
  staticPub: Uint8Array,
  echoTag: string,
): void {
  void (async () => {
    const enc = new TextEncoder();
    let h: Uint8Array = new Uint8Array(32);
    h.set(enc.encode(NOISE_PROTOCOL_NAME));
    let ck: Uint8Array = new Uint8Array(h);
    h = sha256(concatBytes(h, enc.encode(NOISE_RELAY_PROLOGUE)));
    h = sha256(concatBytes(h, staticPub));

    const msg1 = await serverTransport.recvFrame();
    if (!msg1 || msg1.length < 48) return;
    const re = msg1.subarray(0, 32);
    const encPayload1 = msg1.subarray(32);
    h = sha256(concatBytes(h, re));
    let k: Uint8Array;
    [ck, k] = noiseHkdf2(ck, x25519.getSharedSecret(staticPriv, re));
    chacha20poly1305(k, encodeNoiseNonce(0), h).decrypt(encPayload1);
    h = sha256(concatBytes(h, encPayload1));

    const eph = x25519.keygen();
    h = sha256(concatBytes(h, eph.publicKey));
    [ck, k] = noiseHkdf2(ck, x25519.getSharedSecret(eph.secretKey, re));
    const encPayload2 = chacha20poly1305(k, encodeNoiseNonce(0), h).encrypt(new Uint8Array(0));
    h = sha256(concatBytes(h, encPayload2));
    await serverTransport.sendFrame(concatBytes(eph.publicKey, encPayload2));

    const [recvKey, sendKey] = noiseHkdf2(ck, new Uint8Array(0));
    let recvNonce = 0;
    let sendNonce = 0;
    let buf = new Uint8Array(0);

    const sendPlain = async (plain: Uint8Array) => {
      const ct = chacha20poly1305(sendKey, encodeNoiseNonce(sendNonce++), new Uint8Array(0)).encrypt(
        plain,
      );
      await serverTransport.sendFrame(ct);
    };
    const readExact = async (n: number): Promise<Uint8Array | null> => {
      while (buf.length < n) {
        const frame = await serverTransport.recvFrame();
        if (!frame) return null;
        const pt = chacha20poly1305(
          recvKey,
          encodeNoiseNonce(recvNonce++),
          new Uint8Array(0),
        ).decrypt(frame);
        buf = concatBytes(buf, pt);
      }
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      return out;
    };

    while (true) {
      const rawHdr = await readExact(YAMUX_HEADER_SIZE);
      if (!rawHdr) return;
      const hdr = decodeYamuxHeader(rawHdr);
      if (hdr.type === YamuxFrameType.Ping && (hdr.flags & YamuxFlag.SYN) !== 0) {
        await sendPlain(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length));
      } else if (hdr.type === YamuxFrameType.WindowUpdate && (hdr.flags & YamuxFlag.SYN) !== 0) {
        await sendPlain(
          encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, hdr.streamId, 0),
        );
      } else if (hdr.type === YamuxFrameType.Data) {
        const payload = hdr.length > 0 ? await readExact(hdr.length) : new Uint8Array(0);
        if (!payload) return;
        const reply = Buffer.from(`${echoTag}:${Buffer.from(payload).toString('utf8')}`, 'utf8');
        await sendPlain(
          concatBytes(
            encodeYamuxHeader(YamuxFrameType.Data, YamuxFlag.FIN, hdr.streamId, reply.length),
            reply,
          ),
        );
      } else if (hdr.type === YamuxFrameType.GoAway) {
        return;
      }
    }
  })();
}

function exchangeOverUds(socketPath: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(socketPath);
    const chunks: Buffer[] = [];
    sock.once('error', reject);
    sock.once('connect', () => {
      sock.write(input);
    });
    sock.on('data', (c: Buffer) => chunks.push(c));
    sock.once('end', () => {
      sock.end();
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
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

describe('BUG 0184: Electron HubE2eeTunnel backpressure, persistent .sock hot-reconnect & zombie prevention', () => {
  it('applies sendFrame backpressure when WebSocket bufferedAmount exceeds 512 KiB', async () => {
    let buffered = 700 * 1024;
    let sentFrames = 0;
    const mockWs: WebSocketLike = {
      readyState: 1,
      get bufferedAmount() {
        return buffered;
      },
      binaryType: 'arraybuffer',
      send() {
        sentFrames += 1;
      },
      close() {},
      addEventListener() {},
      removeEventListener() {},
    };

    const transport = await WebSocketBinaryTransport.connect('wss://hub.example.com/ws', 1000, () => mockWs);
    let sendCompleted = false;
    const sendTask = transport.sendFrame(new Uint8Array([1, 2, 3])).then(() => {
      sendCompleted = true;
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(sendCompleted).toBe(false);
    expect(sentFrames).toBe(0);

    // 排空发送缓冲至低水位以下，sendFrame 立即恢复发帧
    buffered = 128 * 1024;
    await sendTask;
    expect(sendCompleted).toBe(true);
    expect(sentFrames).toBe(1);
    transport.close();
  });

  it('keeps local 0600 .sock alive across transient relay drop, refreshes ticket, and streams over new Yamux session', async () => {
    const tmpDir = makeTempDir();
    const sockDir = makeShortSocketDir();
    const tofuStore = new KnownDaemonsStore(path.join(tmpDir, 'known_daemons.json'));
    const daemonKP = x25519.keygen();

    const pair1 = createMemoryBinaryTransportPair();
    const pair2 = createMemoryBinaryTransportPair();
    spawnMockEchoDaemon(pair1.server, daemonKP.secretKey, daemonKP.publicKey, 'gen1');
    spawnMockEchoDaemon(pair2.server, daemonKP.secretKey, daemonKP.publicKey, 'gen2');

    let ticketSeq = 0;
    const mockHubService = {
      openRelaySession: vi.fn(async (daemonId: string) => {
        ticketSeq += 1;
        return {
          sessionId: `sess-${ticketSeq}`,
          hubUrl: 'https://hub.example.com',
          daemonId,
          clientTicket: `fresh-ticket-${ticketSeq}`,
          relayWsPath: '/bridge/v1/relay/client',
          expiresAtMs: Date.now() + 30_000,
          daemonStaticPubKeyBytes: daemonKP.publicKey,
          daemonStaticPubKeyB64: bytesToBase64(daemonKP.publicKey),
          pubKeyFingerprint: formatPubKeyFingerprint(daemonKP.publicKey),
        };
      }),
    } as unknown as HubRpcService;

    const dialed = await dialHubE2eeTransport(
      {
        transport: 'hub_zk_relay',
        hubUrl: 'https://hub.example.com',
        nodeId: 'daemon-hot-1',
      },
      {
        hubService: mockHubService,
        tofuStore,
        socketBaseDir: sockDir,
        reconnectInitialBackoffMs: 20,
        maxReconnectAttempts: 3,
        yamuxOptions: { keepAliveIntervalMs: 60, keepAliveTimeoutMs: 500 },
        createBinaryTransport: async (wsUrl) => {
          if (wsUrl.includes('fresh-ticket-1')) return pair1.client;
          if (wsUrl.includes('fresh-ticket-2')) return pair2.client;
          throw new Error(`unexpected wsUrl: ${wsUrl}`);
        },
      },
    );

    const reconnectEvents: Array<{ reconnecting: boolean; attempt: number }> = [];
    const latencySamples: number[] = [];
    let terminalDisconnected = false;
    dialed.bindLifecycle?.({
      onLatencySample: (s) => latencySamples.push(s.latencyMs),
      onReconnectStateChange: (e) =>
        reconnectEvents.push({ reconnecting: e.reconnecting, attempt: e.attempt }),
      onTerminalDisconnect: () => {
        terminalDisconnected = true;
      },
    });

    const sockPath = dialed.dialTarget.replace(/^unix:\/\//, '');
    expect(await exchangeOverUds(sockPath, 'pingA')).toBe('gen1:pingA');

    // 人为掐断第 1 代底层传输，模拟网络闪断：本机 .sock 必须保持存在并自动申请 fresh-ticket-2 热重连！
    pair1.dropLink();

    await vi.waitFor(
      () => {
        expect(reconnectEvents).toContainEqual({ reconnecting: true, attempt: 1 });
        expect(reconnectEvents).toContainEqual({ reconnecting: false, attempt: 0 });
      },
      { timeout: 2_000 },
    );

    expect(fs.existsSync(sockPath)).toBe(true);
    expect(terminalDisconnected).toBe(false);
    expect(ticketSeq).toBe(2);
    expect(await exchangeOverUds(sockPath, 'pingB')).toBe('gen2:pingB');
    expect(latencySamples.length).toBeGreaterThanOrEqual(1);

    await dialed.cleanup?.();
    expect(fs.existsSync(sockPath)).toBe(false);
  });

  it('aborts reconnect immediately on TOFU PubKeyMismatchError and fires onTerminalDisconnect (zero zombie state)', async () => {
    const tmpDir = makeTempDir();
    const sockDir = makeShortSocketDir();
    const tofuStore = new KnownDaemonsStore(path.join(tmpDir, 'known_daemons.json'));
    const trustedKP = x25519.keygen();
    const rogueKP = x25519.keygen();

    const pair1 = createMemoryBinaryTransportPair();
    spawnMockEchoDaemon(pair1.server, trustedKP.secretKey, trustedKP.publicKey, 'gen1');

    let ticketSeq = 0;
    const mockHubService = {
      openRelaySession: vi.fn(async (daemonId: string) => {
        ticketSeq += 1;
        const activePub = ticketSeq === 1 ? trustedKP.publicKey : rogueKP.publicKey;
        return {
          sessionId: `sess-${ticketSeq}`,
          hubUrl: 'https://hub.example.com',
          daemonId,
          clientTicket: `ticket-${ticketSeq}`,
          relayWsPath: '/bridge/v1/relay/client',
          expiresAtMs: Date.now() + 30_000,
          daemonStaticPubKeyBytes: activePub,
          daemonStaticPubKeyB64: bytesToBase64(activePub),
          pubKeyFingerprint: formatPubKeyFingerprint(activePub),
        };
      }),
    } as unknown as HubRpcService;

    const dialed = await dialHubE2eeTransport(
      {
        transport: 'hub_zk_relay',
        hubUrl: 'https://hub.example.com',
        nodeId: 'daemon-tofu-guard',
      },
      {
        hubService: mockHubService,
        tofuStore,
        socketBaseDir: sockDir,
        reconnectInitialBackoffMs: 15,
        maxReconnectAttempts: 4,
        yamuxOptions: { keepAliveIntervalMs: 0 },
        createBinaryTransport: async () => pair1.client,
      },
    );

    let terminalErr: Error | undefined;
    dialed.bindLifecycle?.({
      onTerminalDisconnect: (err) => {
        terminalErr = err;
      },
    });

    const sockPath = dialed.dialTarget.replace(/^unix:\/\//, '');
    pair1.dropLink();

    await vi.waitFor(
      () => {
        expect(terminalErr).toBeDefined();
      },
      { timeout: 2_000 },
    );

    // 遇到公钥篡改必须第 1 次重连即硬阻断退出（共 1 次初连 + 1 次重连 = 2 次，绝不继续重试第 3/4 次）
    expect(ticketSeq).toBe(2);
    expect(terminalErr?.name).toBe('PubKeyMismatchError');
    expect(fs.existsSync(sockPath)).toBe(false);
  });
});
