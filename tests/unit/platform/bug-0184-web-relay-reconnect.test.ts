import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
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
} from '@shared/relay';
import type { ConnectionState } from '@shared/types/index';
import {
  createMemoryTofuStore,
  createWebAdapter,
  WEB_HUB_SESSION_STORAGE_KEY,
} from '@/platform/web';

const ENC = new TextEncoder();
const DEC = new TextDecoder();

function createInMemoryRelayDaemon(serverPriv: Uint8Array, daemonEpoch: string) {
  const serverPub = x25519.getPublicKey(serverPriv);
  const makeQueue = () => {
    const q: Uint8Array[] = [];
    const w: Array<(f: Uint8Array | null) => void> = [];
    let closed = false;
    return {
      push(f: Uint8Array) {
        if (closed) return;
        const copy = new Uint8Array(f);
        const next = w.shift();
        if (next) next(copy);
        else q.push(copy);
      },
      read(): Promise<Uint8Array | null> {
        if (q.length > 0) return Promise.resolve(q.shift()!);
        if (closed) return Promise.resolve(null);
        return new Promise((resolve) => w.push(resolve));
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
  const drop = () => {
    c2s.close();
    s2c.close();
  };

  const nonceBytes = (n: number) => {
    const b = new Uint8Array(12);
    const v = new DataView(b.buffer);
    v.setUint32(4, n >>> 0, true);
    v.setUint32(8, Math.floor(n / 0x100000000) >>> 0, true);
    return b;
  };
  const hkdf2 = (ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] => {
    const t = hmac(sha256, ck, ikm);
    const o1 = hmac(sha256, t, new Uint8Array([1]));
    const o2 = hmac(sha256, t, concatBytes(o1, new Uint8Array([2])));
    return [o1, o2];
  };

  void (async () => {
    let h: Uint8Array = new Uint8Array(32);
    h.set(ENC.encode(NOISE_PROTOCOL_NAME));
    let ck: Uint8Array = new Uint8Array(h);
    h = sha256(concatBytes(h, ENC.encode(NOISE_RELAY_PROLOGUE)));
    h = sha256(concatBytes(h, serverPub));

    const msg1 = await c2s.read();
    if (!msg1) return;
    const re = msg1.subarray(0, 32);
    const body1 = msg1.subarray(32);
    h = sha256(concatBytes(h, re));
    let k: Uint8Array;
    [ck, k] = hkdf2(ck, x25519.getSharedSecret(serverPriv, re));
    chacha20poly1305(k, nonceBytes(0), h).decrypt(body1);
    h = sha256(concatBytes(h, body1));

    const eph = x25519.keygen();
    h = sha256(concatBytes(h, eph.publicKey));
    [ck, k] = hkdf2(ck, x25519.getSharedSecret(eph.secretKey, re));
    const body2 = chacha20poly1305(k, nonceBytes(0), h).encrypt(new Uint8Array(0));
    h = sha256(concatBytes(h, body2));
    s2c.push(concatBytes(eph.publicKey, body2));

    const [recvKey, sendKey] = hkdf2(ck, new Uint8Array(0));
    let rNonce = 0;
    let sNonce = 0;
    let buf = new Uint8Array(0);

    const sendPlain = (plain: Uint8Array) => {
      s2c.push(
        chacha20poly1305(sendKey, nonceBytes(sNonce++), new Uint8Array(0)).encrypt(plain),
      );
    };
    const readExact = async (n: number): Promise<Uint8Array | null> => {
      while (buf.length < n) {
        const frame = await c2s.read();
        if (!frame) return null;
        const pt = chacha20poly1305(recvKey, nonceBytes(rNonce++), new Uint8Array(0)).decrypt(
          frame,
        );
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
        sendPlain(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length));
      } else if (hdr.type === YamuxFrameType.WindowUpdate && (hdr.flags & YamuxFlag.SYN) !== 0) {
        sendPlain(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, hdr.streamId, 0));
      } else if (hdr.type === YamuxFrameType.Data && hdr.length > 0) {
        const reqBytes = await readExact(hdr.length);
        if (!reqBytes) return;
        const reqText = DEC.decode(reqBytes);
        if (reqText.includes('NoticeService/WatchNotices')) {
          const streamHead = ENC.encode(
            'HTTP/1.1 200 OK\r\nContent-Type: application/connect+json\r\nTransfer-Encoding: chunked\r\n\r\n',
          );
          sendPlain(
            concatBytes(
              encodeYamuxHeader(YamuxFrameType.Data, 0, hdr.streamId, streamHead.byteLength),
              streamHead,
            ),
          );
          continue;
        }
        let jsonBody = '{}';
        if (reqText.includes('NodeService/Handshake')) {
          jsonBody = JSON.stringify({
            protocolVersion: 1,
            daemonId: 'daemon-web-184',
            daemonEpoch,
            hostname: 'Studio-Remote',
          });
        } else if (reqText.includes('NodeService/ListHarnesses')) {
          jsonBody = JSON.stringify({ harnesses: [] });
        } else if (reqText.includes('ConfigService/GetIdentity')) {
          jsonBody = JSON.stringify({
            daemonId: 'daemon-web-184',
            directCertSha256: `cert-${daemonEpoch}`,
          });
        }
        const bodyBytes = ENC.encode(jsonBody);
        const httpResp = ENC.encode(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${bodyBytes.byteLength}\r\n\r\n${jsonBody}`,
        );
        sendPlain(
          concatBytes(
            encodeYamuxHeader(YamuxFrameType.Data, 0, hdr.streamId, httpResp.byteLength),
            httpResp,
          ),
        );
        sendPlain(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.FIN, hdr.streamId, 0));
      } else if (hdr.type === YamuxFrameType.GoAway) {
        return;
      }
    }
  })();

  const clientTransport: BinaryTransport = {
    sendFrame: async (f) => c2s.push(f),
    recvFrame: () => s2c.read(),
    close: drop,
  };
  return { clientTransport, drop };
}

describe('BUG 0184: WebConnectAdapter relay EWMA latency & automatic ticket-refreshing hot-reconnect', () => {
  it('seamlessly refreshes single-use ticket on unexpected relay drop and holds concurrent RPCs until reconnected', async () => {
    const kp = x25519.keygen();
    const pubB64 = bytesToBase64(kp.publicKey);
    const daemon1 = createInMemoryRelayDaemon(kp.secretKey, 'epoch-gen-1');
    const daemon2 = createInMemoryRelayDaemon(kp.secretKey, 'epoch-gen-2');

    let ticketCount = 0;
    const storageMap = new Map<string, string>([
      [
        WEB_HUB_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          sessions: [
            {
              hubUrl: 'https://hub.example.com',
              grantId: 'grant-1',
              clientName: 'Web-Test',
              userId: 'u-1',
              username: 'xiao_lfeng',
              role: 'owner',
              refreshToken: 'vhr_valid_1',
              refreshExpiresMs: 9_999_999_999_999,
            },
          ],
        }),
      ],
    ]);
    const sessionStorageMock = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    };

    const controlFetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/oauth/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'jwt-valid-1',
            access_expires_ms: '9999999999999',
            refresh_token: 'vhr_valid_1',
            refresh_expires_ms: '9999999999999',
            grant_id: 'grant-1',
            user_id: 'u-1',
            username: 'xiao_lfeng',
            role: 'owner',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/OpenRelaySession')) {
        ticketCount += 1;
        return new Response(
          JSON.stringify({
            sessionId: `sess-${ticketCount}`,
            clientTicket: `web-ticket-${ticketCount}`,
            relayWsPath: '/bridge/v1/relay/client',
            expiresAtUnixMs: '9999999999999',
            daemonStaticPubkey: pubB64,
            pubkeyFingerprint: formatPubKeyFingerprint(kp.publicKey),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: controlFetch,
      tofuStore: createMemoryTofuStore(),
      hubSessionStorage: sessionStorageMock,
      relayReconnectInitialBackoffMs: 25,
      maxRelayReconnectAttempts: 3,
      yamuxOptions: { keepAliveIntervalMs: 50, keepAliveTimeoutMs: 500 },
      createRelayBinaryTransport: async (wsUrl) => {
        if (wsUrl.includes('web-ticket-1')) return daemon1.clientTransport;
        if (wsUrl.includes('web-ticket-2')) return daemon2.clientTransport;
        throw new Error(`unexpected wsUrl: ${wsUrl}`);
      },
    });

    const observedStates: ConnectionState[] = [];
    adapter.onConnectionState((s) => observedStates.push({ ...s }));

    try {
      const connectRes = await adapter.hub.connectNode('daemon-web-184', {
        hubUrl: 'https://hub.example.com',
      });
      expect(connectRes.ok).toBe(true);

      // 等待初始 Ping RTT 采样写入 ConnectionState.latencyMs
      await vi.waitFor(() => {
        expect(typeof observedStates.at(-1)?.latencyMs).toBe('number');
      });

      // P0-2：掐断第一代加密隧道的同一微任务轮次（不先等待 reconnecting 状态变更）立即发起业务 RPC，必须零空窗挂起并由第 2 代隧道成功响应！
      daemon1.drop();
      const identityPromise = adapter.getIdentity();

      await vi.waitFor(() => {
        expect(observedStates.some((s) => s.reconnecting === true)).toBe(true);
      });

      const identityDuringReconnect = await identityPromise;
      expect(identityDuringReconnect.directCertSha256).toBe('cert-epoch-gen-2');

      const latest = await adapter.getConnectionState();
      expect(latest.status).toBe('connected');
      expect(latest.reconnecting).toBe(false);
      expect(latest.handshake?.daemonEpoch).toBe('epoch-gen-2');
      expect(ticketCount).toBe(2);

      // P1-6：在长退避重连期间用户主动调用 disconnect()，挂起在 dynamicRelayFetch 上的请求必须毫秒级立即唤醒中止（绝不空等退避定时器）
      daemon2.drop();
      await vi.waitFor(() => {
        expect(observedStates.at(-1)?.reconnecting).toBe(true);
      });
      const abortedAssertion = expect(adapter.getIdentity()).rejects.toThrow();
      const t0 = Date.now();
      await adapter.disconnect();
      await abortedAssertion;
      expect(Date.now() - t0).toBeLessThan(250);
    } finally {
      adapter.dispose();
    }
  });
});
