import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  decodeYamuxHeader,
  encodeYamuxHeader,
  formatPubKeyFingerprint,
  NOISE_PROTOCOL_NAME,
  NOISE_RELAY_PROLOGUE,
  PubKeyMismatchError,
  verifyTofuPubKey,
  YamuxClient,
  YamuxFlag,
  YamuxFrameType,
  YAMUX_HEADER_SIZE,
  type BinaryTransport,
  type ByteStream,
} from '@shared/relay';
import {
  createBrowserTofuStore,
  createHubRelayFetch,
  createMemoryTofuStore,
  createWebAdapter,
  IndexedDbTofuStore,
  invokeConnectUnary,
  makeKnownDaemonKey,
  normalizeSessionServerFrame,
  TOFU_IDB_NAME,
  TOFU_IDB_STORE_NAME,
  trustDaemonPubKeyInStore,
  WEB_HUB_OAUTH_PENDING_KEY,
  WEB_HUB_SESSION_STORAGE_KEY,
} from '@/platform/web';

const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder();

// ==============================
// 内存双工 Yamux 服务端与 Noise NK Responder 测试夹具
// ==============================

class AsyncBytePipe {
  private readonly chunks: Uint8Array[] = [];
  private readonly waiters: Array<(chunk: Uint8Array | null) => void> = [];
  private closed = false;

  push(data: Uint8Array): void {
    if (this.closed || data.byteLength === 0) return;
    const copy = new Uint8Array(data);
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(copy);
    } else {
      this.chunks.push(copy);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const pending = this.waiters.splice(0, this.waiters.length);
    for (const w of pending) {
      w(null);
    }
  }

  read(): Promise<Uint8Array | null> {
    if (this.chunks.length > 0) {
      return Promise.resolve(this.chunks.shift()!);
    }
    if (this.closed) {
      return Promise.resolve(null);
    }
    return new Promise<Uint8Array | null>((resolve) => {
      this.waiters.push(resolve);
    });
  }
}

function createPairedByteStreams(): { client: ByteStream; server: ByteStream } {
  const c2s = new AsyncBytePipe();
  const s2c = new AsyncBytePipe();
  return {
    client: {
      read: () => s2c.read(),
      write: async (data) => c2s.push(data),
      close: () => {
        c2s.close();
        s2c.close();
      },
    },
    server: {
      read: () => c2s.read(),
      write: async (data) => s2c.push(data),
      close: () => {
        c2s.close();
        s2c.close();
      },
    },
  };
}

class ExactStreamReader {
  private buf: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  constructor(private readonly stream: ByteStream) {}

  async readExact(n: number): Promise<Uint8Array | null> {
    while (this.buf.byteLength < n) {
      const chunk = await this.stream.read();
      if (chunk === null) {
        return null;
      }
      const merged = new Uint8Array(this.buf.byteLength + chunk.byteLength);
      merged.set(this.buf, 0);
      merged.set(chunk, this.buf.byteLength);
      this.buf = merged;
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }
}

interface MockServerStreamHandle {
  readonly id: number;
  readRequest(): Promise<Uint8Array>;
  sendRaw(bytes: Uint8Array, flags?: number): Promise<void>;
  sendFin(): Promise<void>;
  waitForReset(): Promise<void>;
}

/**
 * 极简内存 Yamux v0 服务端：解析客户端发送的帧、路由每条流并记录 RST/FIN 控制事件。
 */
function startMockYamuxServer(
  serverByteStream: ByteStream,
  onStream: (stream: MockServerStreamHandle) => void,
): {
  readonly resetStreamIds: number[];
  readonly stop: () => void;
} {
  const reader = new ExactStreamReader(serverByteStream);
  const resetStreamIds: number[] = [];
  const streams = new Map<
    number,
    {
      chunks: Uint8Array[];
      waiters: Array<(chunk: Uint8Array) => void>;
      resetResolvers: Array<() => void>;
      wasReset: boolean;
    }
  >();

  let stopped = false;

  const ensureStream = (id: number) => {
    let entry = streams.get(id);
    if (!entry) {
      entry = { chunks: [], waiters: [], resetResolvers: [], wasReset: false };
      streams.set(id, entry);
      const handle: MockServerStreamHandle = {
        id,
        async readRequest(): Promise<Uint8Array> {
          if (entry!.chunks.length > 0) {
            return entry!.chunks.shift()!;
          }
          return new Promise<Uint8Array>((resolve) => {
            entry!.waiters.push(resolve);
          });
        },
        async sendRaw(bytes: Uint8Array, flags = 0): Promise<void> {
          const hdr = encodeYamuxHeader(YamuxFrameType.Data, flags, id, bytes.byteLength);
          const pkt = new Uint8Array(hdr.byteLength + bytes.byteLength);
          pkt.set(hdr, 0);
          pkt.set(bytes, hdr.byteLength);
          await serverByteStream.write(pkt);
        },
        async sendFin(): Promise<void> {
          await serverByteStream.write(
            encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.FIN, id, 0),
          );
        },
        waitForReset(): Promise<void> {
          if (entry!.wasReset) {
            return Promise.resolve();
          }
          return new Promise<void>((resolve) => {
            entry!.resetResolvers.push(resolve);
          });
        },
      };
      onStream(handle);
    }
    return entry;
  };

  void (async () => {
    while (!stopped) {
      const hdrBytes = await reader.readExact(YAMUX_HEADER_SIZE);
      if (!hdrBytes) break;
      const hdr = decodeYamuxHeader(hdrBytes);

      if (hdr.type === YamuxFrameType.Ping && (hdr.flags & YamuxFlag.SYN) !== 0) {
        await serverByteStream.write(
          encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length),
        );
        continue;
      }

      if (hdr.type === YamuxFrameType.GoAway) {
        break;
      }

      let payload: Uint8Array = new Uint8Array(0);
      if (hdr.type === YamuxFrameType.Data && hdr.length > 0) {
        const body = await reader.readExact(hdr.length);
        if (!body) break;
        payload = body;
      }

      if (hdr.streamId > 0) {
        const st = ensureStream(hdr.streamId);
        if ((hdr.flags & YamuxFlag.SYN) !== 0) {
          await serverByteStream.write(
            encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, hdr.streamId, 0),
          );
        }
        if (payload.byteLength > 0) {
          const w = st.waiters.shift();
          if (w) {
            w(payload);
          } else {
            st.chunks.push(payload);
          }
        }
        if ((hdr.flags & YamuxFlag.RST) !== 0) {
          st.wasReset = true;
          resetStreamIds.push(hdr.streamId);
          for (const r of st.resetResolvers.splice(0)) {
            r();
          }
        }
      }
    }
  })();

  return {
    resetStreamIds,
    stop: () => {
      stopped = true;
      void serverByteStream.close();
    },
  };
}

/**
 * 内存级 Noise_NK_25519_ChaChaPoly_SHA256 Responder（用于全链路集成测试，与 NoiseNKInitiator 互操作）。
 */
function createNoiseNKMockDaemonTransport(
  serverStaticPrivKey: Uint8Array,
  onStream: (stream: MockServerStreamHandle) => void,
): {
  createClientBinaryTransport: () => Promise<BinaryTransport>;
  cleanup: () => void;
} {
  const serverStaticPubKey = x25519.getPublicKey(serverStaticPrivKey);
  const c2sFrames = new AsyncBytePipe();
  const s2cFrames = new AsyncBytePipe();

  const encodeNoiseNonce = (n: number): Uint8Array => {
    const buf = new Uint8Array(12);
    const view = new DataView(buf.buffer);
    view.setUint32(4, n >>> 0, true);
    view.setUint32(8, Math.floor(n / 0x100000000) >>> 0, true);
    return buf;
  };
  const hkdf2 = (ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] => {
    const temp = hmac(sha256, ck, ikm);
    const out1 = hmac(sha256, temp, new Uint8Array([1]));
    const out2 = hmac(sha256, temp, concatBytes(out1, new Uint8Array([2])));
    return [out1, out2];
  };

  let stopYamux: (() => void) | null = null;

  const runServer = async () => {
    const protoBytes = UTF8_ENC.encode(NOISE_PROTOCOL_NAME);
    let h: Uint8Array = new Uint8Array(32);
    h.set(protoBytes);
    let ck: Uint8Array = new Uint8Array(h);
    h = sha256(concatBytes(h, UTF8_ENC.encode(NOISE_RELAY_PROLOGUE)));
    h = sha256(concatBytes(h, serverStaticPubKey));

    // Read Msg1: re(32) + enc(payload)
    const msg1 = await c2sFrames.read();
    if (!msg1) return;
    const remoteEph = msg1.subarray(0, 32);
    const encPayload1 = msg1.subarray(32);
    h = sha256(concatBytes(h, remoteEph));
    const dhEs = x25519.getSharedSecret(serverStaticPrivKey, remoteEph);
    let k: Uint8Array;
    [ck, k] = hkdf2(ck, dhEs);
    chacha20poly1305(k, encodeNoiseNonce(0), h).decrypt(encPayload1);
    h = sha256(concatBytes(h, encPayload1));

    // Write Msg2: e(32) + enc(empty)
    const serverEph = x25519.keygen();
    h = sha256(concatBytes(h, serverEph.publicKey));
    const dhEe = x25519.getSharedSecret(serverEph.secretKey, remoteEph);
    [ck, k] = hkdf2(ck, dhEe);
    const encPayload2 = chacha20poly1305(k, encodeNoiseNonce(0), h).encrypt(new Uint8Array(0));
    h = sha256(concatBytes(h, encPayload2));
    s2cFrames.push(concatBytes(serverEph.publicKey, encPayload2));

    // Split: k1 = Initiator->Responder (server recv), k2 = Responder->Initiator (server send)
    const [recvKey, sendKey] = hkdf2(ck, new Uint8Array(0));
    let recvNonce = 0;
    let sendNonce = 0;

    const decryptedStream: ByteStream = {
      async read(): Promise<Uint8Array | null> {
        const frame = await c2sFrames.read();
        if (!frame) return null;
        const pt = chacha20poly1305(recvKey, encodeNoiseNonce(recvNonce++), new Uint8Array(0)).decrypt(
          frame,
        );
        return pt;
      },
      async write(data: Uint8Array): Promise<void> {
        const ct = chacha20poly1305(sendKey, encodeNoiseNonce(sendNonce++), new Uint8Array(0)).encrypt(
          data,
        );
        s2cFrames.push(ct);
      },
      close() {
        c2sFrames.close();
        s2cFrames.close();
      },
    };

    const server = startMockYamuxServer(decryptedStream, onStream);
    stopYamux = server.stop;
  };

  void runServer();

  return {
    createClientBinaryTransport: async (): Promise<BinaryTransport> => ({
      sendFrame: async (frame) => c2sFrames.push(frame),
      recvFrame: () => s2cFrames.read(),
      close: () => {
        c2sFrames.close();
        s2cFrames.close();
      },
    }),
    cleanup: () => {
      stopYamux?.();
      c2sFrames.close();
      s2cFrames.close();
    },
  };
}

/**
 * 内存级最小 IDBFactory 模拟实现，用于验证 IndexedDbTofuStore 建库、对象存储名与复合键持久化。
 */
function createFakeIdbFactory(options?: {
  failOpen?: boolean;
  failGet?: boolean;
}): {
  factory: IDBFactory;
  openedDbs: string[];
  stores: Map<string, Map<string, unknown>>;
  getTransactionCount: () => number;
} {
  const openedDbs: string[] = [];
  const stores = new Map<string, Map<string, unknown>>();
  let transactionCount = 0;

  const factory = {
    open(name: string): IDBOpenDBRequest {
      openedDbs.push(name);
      const openReq: {
        result?: IDBDatabase;
        error: DOMException | Error | null;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };

      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          if (!stores.has(storeName)) {
            stores.set(storeName, new Map());
          }
          return {} as IDBObjectStore;
        },
        close: () => undefined,
        onversionchange: null,
        transaction(storeName: string) {
          transactionCount += 1;
          const map = stores.get(storeName) ?? new Map<string, unknown>();
          stores.set(storeName, map);
          let pending = 0;
          let aborted = false;
          let finished = false;
          const tx: {
            error: Error | null;
            oncomplete: ((ev: Event) => void) | null;
            onerror: ((ev: Event) => void) | null;
            onabort: ((ev: Event) => void) | null;
            abort: () => void;
            objectStore: () => IDBObjectStore;
          } = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            abort: () => {
              if (aborted || finished) return;
              aborted = true;
              finished = true;
              queueMicrotask(() => tx.onabort?.({} as Event));
            },
            objectStore: () => {
              const scheduleReq = <T>(compute: () => T): IDBRequest<T> => {
                pending += 1;
                const req: {
                  result?: T;
                  error: Error | null;
                  onsuccess: ((ev: Event) => void) | null;
                  onerror: ((ev: Event) => void) | null;
                } = {
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  if (aborted || finished) return;
                  try {
                    req.result = compute();
                    req.onsuccess?.({} as Event);
                  } catch (err) {
                    req.error = err instanceof Error ? err : new Error(String(err));
                    tx.error = req.error;
                    req.onerror?.({} as Event);
                    if (!finished) {
                      finished = true;
                      tx.onerror?.({} as Event);
                    }
                    return;
                  }
                  pending -= 1;
                  if (pending === 0 && !aborted && !finished) {
                    finished = true;
                    queueMicrotask(() => {
                      if (!aborted) {
                        tx.oncomplete?.({} as Event);
                      }
                    });
                  }
                });
                return req as unknown as IDBRequest<T>;
              };
              return {
                get: (key: string) =>
                  scheduleReq(() => {
                    if (options?.failGet) {
                      throw new Error('simulated IDB read failure');
                    }
                    return map.get(key);
                  }),
                put: (value: { key: string }) =>
                  scheduleReq(() => {
                    map.set(value.key, value);
                    return value.key;
                  }),
                delete: (key: string) =>
                  scheduleReq(() => {
                    map.delete(key);
                    return undefined;
                  }),
              } as unknown as IDBObjectStore;
            },
          };
          return tx as unknown as IDBTransaction;
        },
      } as unknown as IDBDatabase;

      queueMicrotask(() => {
        if (options?.failOpen) {
          openReq.error = new Error('simulated IDB open failure');
          openReq.onerror?.({} as Event);
          return;
        }
        openReq.result = db;
        openReq.onupgradeneeded?.({} as IDBVersionChangeEvent);
        openReq.onsuccess?.({} as Event);
      });

      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return { factory, openedDbs, stores, getTransactionCount: () => transactionCount };
}

function createMemoryStorage(): Storage & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

// ==============================
// 1. createHubRelayFetch：HTTP/1.1 Unary、Chunked 实时流、Connect Envelope 与 AbortSignal RST
// ==============================

describe('hub-relay-fetch（浏览器端 Yamux HTTP/1.1 fetch 桥接）', () => {
  it('支持 Content-Length Unary JSON 请求与响应解析', async () => {
    const { client, server } = createPairedByteStreams();
    let capturedRequestText = '';

    const mockServer = startMockYamuxServer(server, async (stream) => {
      const reqBytes = await stream.readRequest();
      capturedRequestText = UTF8_DEC.decode(reqBytes);

      const respBody = JSON.stringify({ daemonId: 'daemon-relayed-1', protocolVersion: 1 });
      const rawResp =
        `HTTP/1.1 200 OK\r\n` +
        `Content-Type: application/json; charset=utf-8\r\n` +
        `Content-Length: ${UTF8_ENC.encode(respBody).byteLength}\r\n` +
        `\r\n` +
        respBody;
      await stream.sendRaw(UTF8_ENC.encode(rawResp));
      await stream.sendFin();
    });

    const yamux = new YamuxClient(client, { keepAliveIntervalMs: 0 });
    const relayFetch = createHubRelayFetch(yamux);

    try {
      const res = await relayFetch('http://verdor-relay.internal/verdor.core.v1.NodeService/Handshake', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
        },
        body: JSON.stringify({ clientKind: 'web', clientId: 'web-1', protocolVersion: 1 }),
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/json');
      const data = (await res.json()) as { daemonId: string; protocolVersion: number };
      expect(data).toEqual({ daemonId: 'daemon-relayed-1', protocolVersion: 1 });

      expect(capturedRequestText).toContain('POST /verdor.core.v1.NodeService/Handshake HTTP/1.1\r\n');
      expect(capturedRequestText).toContain('Host: verdor-relay.internal\r\n');
      expect(capturedRequestText).toContain('Connection: close\r\n');
      expect(capturedRequestText.toLowerCase()).toContain('connect-protocol-version: 1\r\n');
    } finally {
      await yamux.close();
      mockServer.stop();
    }
  });

  it('支持 Transfer-Encoding: chunked 跨分片实时流式吐出（首帧即达，不缓冲整包）', async () => {
    const { client, server } = createPairedByteStreams();
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });

    const mockServer = startMockYamuxServer(server, async (stream) => {
      await stream.readRequest();

      const line1 = '{"seq":"1","textDelta":{"delta":"你好"}}\n';
      const line1Bytes = UTF8_ENC.encode(line1);
      const line1Hex = line1Bytes.byteLength.toString(16);

      // 故意将响应头与首个 chunk 的长度行/数据拆成零散小片下发
      await stream.sendRaw(
        UTF8_ENC.encode(
          'HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n',
        ),
      );
      await stream.sendRaw(UTF8_ENC.encode(line1Hex.slice(0, 1)));
      await stream.sendRaw(UTF8_ENC.encode(`${line1Hex.slice(1)}\r`));
      await stream.sendRaw(UTF8_ENC.encode('\n'));
      await stream.sendRaw(line1Bytes.subarray(0, 10));
      await stream.sendRaw(line1Bytes.subarray(10));
      await stream.sendRaw(UTF8_ENC.encode('\r\n'));

      // 阻塞等待客户端确实在收到第二帧之前就已经消费了第一帧！
      await secondChunkGate;

      const line2 = '{"seq":"2","textDelta":{"delta":"世界"}}\n';
      const line2Bytes = UTF8_ENC.encode(line2);
      const line2Hex = line2Bytes.byteLength.toString(16);
      await stream.sendRaw(UTF8_ENC.encode(`${line2Hex}\r\n`));
      await stream.sendRaw(line2Bytes);
      await stream.sendRaw(UTF8_ENC.encode('\r\n0\r\n\r\n'));
      await stream.sendFin();
    });

    const yamux = new YamuxClient(client, { keepAliveIntervalMs: 0 });
    const relayFetch = createHubRelayFetch(yamux);

    try {
      const res = await relayFetch(
        'http://verdor-relay.internal/verdor.core.v1.SessionService/WatchSession',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"sessionId":"s1","afterSeq":"0"}',
        },
      );

      expect(res.ok).toBe(true);
      const reader = res.body!.getReader();
      let received = '';

      // 读取到第一条完整 NDJSON 行时，第二帧尚未发送，证明零整包缓冲！
      while (!received.includes('\n')) {
        const next = await reader.read();
        expect(next.done).toBe(false);
        received += UTF8_DEC.decode(next.value, { stream: true });
      }
      expect(received).toBe('{"seq":"1","textDelta":{"delta":"你好"}}\n');

      // 放行第二帧与结束块
      releaseSecondChunk();
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        received += UTF8_DEC.decode(next.value, { stream: true });
      }
      expect(received).toBe(
        '{"seq":"1","textDelta":{"delta":"你好"}}\n{"seq":"2","textDelta":{"delta":"世界"}}\n',
      );
    } finally {
      await yamux.close();
      mockServer.stop();
    }
  });

  it('完整透传 5 字节 Connect Envelope（application/connect+json）数据帧与 End-Stream 帧', async () => {
    const { client, server } = createPairedByteStreams();
    const mockServer = startMockYamuxServer(server, async (stream) => {
      const rawReq = await stream.readRequest();
      const headEnd = UTF8_DEC.decode(rawReq).indexOf('\r\n\r\n');
      expect(headEnd).toBeGreaterThan(0);

      const env1 = encodeEnvelope(0, UTF8_ENC.encode('{"noticeId":"101","heartbeat":{"daemonEpoch":"e1"}}'));
      const envEnd = encodeEnvelope(endStreamFlag, UTF8_ENC.encode('{}'));
      const combined = new Uint8Array(env1.byteLength + envEnd.byteLength);
      combined.set(env1, 0);
      combined.set(envEnd, env1.byteLength);

      const head =
        'HTTP/1.1 200 OK\r\n' +
        'Content-Type: application/connect+json\r\n' +
        'Transfer-Encoding: chunked\r\n\r\n';
      const chunkPrefix = `${combined.byteLength.toString(16)}\r\n`;
      const chunkSuffix = '\r\n0\r\n\r\n';
      await stream.sendRaw(UTF8_ENC.encode(head + chunkPrefix));
      await stream.sendRaw(combined);
      await stream.sendRaw(UTF8_ENC.encode(chunkSuffix));
      await stream.sendFin();
    });

    const yamux = new YamuxClient(client, { keepAliveIntervalMs: 0 });
    const relayFetch = createHubRelayFetch(yamux);

    try {
      const reqEnv = encodeEnvelope(0, UTF8_ENC.encode('{"afterNoticeId":"100"}'));
      const res = await relayFetch(
        'http://verdor-relay.internal/verdor.core.v1.NoticeService/WatchNotices',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/connect+json', 'Connect-Protocol-Version': '1' },
          body: new Uint8Array(reqEnv),
        },
      );
      expect(res.headers.get('content-type')).toBe('application/connect+json');

      const reader = res.body!.getReader();
      async function* bodyIter(): AsyncGenerator<Uint8Array> {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          yield value;
        }
      }

      const frames: Array<{ flags: number; text: string }> = [];
      for await (const env of transformSplitEnvelope(1024 * 1024)(bodyIter())) {
        frames.push({ flags: env.flags, text: UTF8_DEC.decode(env.data) });
      }
      expect(frames).toEqual([
        { flags: 0, text: '{"noticeId":"101","heartbeat":{"daemonEpoch":"e1"}}' },
        { flags: endStreamFlag, text: '{}' },
      ]);
    } finally {
      await yamux.close();
      mockServer.stop();
    }
  });

  it('AbortSignal 触发时立即发送 yamux RST 且不影响同隧道上的其他并发流', async () => {
    const { client, server } = createPairedByteStreams();
    let longStreamResetPromise!: Promise<void>;
    let longStreamId = 0;

    const mockServer = startMockYamuxServer(server, async (stream) => {
      const rawReq = UTF8_DEC.decode(await stream.readRequest());
      if (rawReq.includes('/WatchSession')) {
        longStreamId = stream.id;
        longStreamResetPromise = stream.waitForReset();
        await stream.sendRaw(
          UTF8_ENC.encode(
            'HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n' +
              'd\r\n{"seq":"1"}\n\r\n',
          ),
        );
        // 保持打开直至收到客户端 RST
        await longStreamResetPromise;
        return;
      }

      // 另一条并发 Unary 流
      const body = '{"ok":true}';
      await stream.sendRaw(
        UTF8_ENC.encode(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
        ),
      );
      await stream.sendFin();
    });

    const yamux = new YamuxClient(client, { keepAliveIntervalMs: 0 });
    const relayFetch = createHubRelayFetch(yamux);

    try {
      const controller = new AbortController();
      const streamRes = await relayFetch(
        'http://verdor-relay.internal/verdor.core.v1.SessionService/WatchSession',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"sessionId":"s1"}',
          signal: controller.signal,
        },
      );

      const reader = streamRes.body!.getReader();
      const first = await reader.read();
      expect(UTF8_DEC.decode(first.value)).toContain('"seq":"1"');

      // 触发中止并启动下一次读取，验证服务端毫秒级收到该流的 yamux RST
      controller.abort();
      await expect(reader.read()).rejects.toThrow();
      await longStreamResetPromise;
      expect(mockServer.resetStreamIds).toContain(longStreamId);

      // 同一 yamux 会话上的并发 Unary 请求仍然完全正常
      const unaryRes = await relayFetch(
        'http://verdor-relay.internal/verdor.core.v1.NodeService/Handshake',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
      expect(unaryRes.status).toBe(200);
      expect(await unaryRes.json()).toEqual({ ok: true });
    } finally {
      await yamux.close();
      mockServer.stop();
    }
  });
});

// ==============================
// 2. hub-tofu-idb：IndexedDB 持久化与 TOFU 公钥钉扎防线
// ==============================

describe('hub-tofu-idb（浏览器 TOFU 信任库）', () => {
  const pubKeyA = new Uint8Array(32).fill(0x11);
  const pubKeyB = new Uint8Array(32).fill(0x22);

  it('MemoryTofuStore 支持首次静默钉扎、一致放行与公钥变更抛出 PubKeyMismatchError', async () => {
    const store = createMemoryTofuStore();
    const hubUrl = 'https://Hub.Example.COM/';

    const first = await verifyTofuPubKey(store, hubUrl, 'daemon-1', pubKeyA, 1000);
    expect(first.status).toBe('pinned');
    expect(first.firstTimePinned).toBe(true);
    expect(first.record.fingerprint).toBe(formatPubKeyFingerprint(pubKeyA));

    const second = await verifyTofuPubKey(store, 'https://hub.example.com', 'daemon-1', pubKeyA, 2000);
    expect(second.status).toBe('verified');
    expect(second.firstTimePinned).toBe(false);
    expect(second.record.firstSeenMs).toBe(1000);
    expect(second.record.lastVerifiedMs).toBe(2000);

    await expect(
      verifyTofuPubKey(store, hubUrl, 'daemon-1', pubKeyB, 3000),
    ).rejects.toBeInstanceOf(PubKeyMismatchError);

    // 确认未覆写原可信公钥
    const stillA = await store.get(hubUrl, 'daemon-1');
    expect(stillA?.pubKeyB64).toBe(bytesToBase64(pubKeyA));

    // 用户显式二次确认更新信任后，新公钥放行
    const updated = await trustDaemonPubKeyInStore(
      store,
      hubUrl,
      'daemon-1',
      bytesToBase64(pubKeyB),
      4000,
    );
    expect(updated.fingerprint).toBe(formatPubKeyFingerprint(pubKeyB));
    const third = await verifyTofuPubKey(store, hubUrl, 'daemon-1', pubKeyB, 5000);
    expect(third.status).toBe('verified');

    expect(await store.delete(hubUrl, 'daemon-1')).toBe(true);
    expect(await store.get(hubUrl, 'daemon-1')).toBeNull();
  });

  it('IndexedDbTofuStore 使用 verdor_known_daemons / known_daemons 与复合键持久化，无 indexedDB 时回退内存', async () => {
    const fake = createFakeIdbFactory();
    const idbStore = new IndexedDbTofuStore(fake.factory);

    await verifyTofuPubKey(idbStore, 'https://hub.example.com/', 'node-42', pubKeyA, 1234);
    expect(fake.openedDbs).toContain(TOFU_IDB_NAME);
    const key = makeKnownDaemonKey('https://hub.example.com/', 'node-42');
    expect(key).toBe('https://hub.example.com::node-42');
    expect(fake.stores.get(TOFU_IDB_STORE_NAME)?.has(key)).toBe(true);

    const fetched = await idbStore.get('https://HUB.EXAMPLE.COM', 'node-42');
    expect(fetched?.pubKeyB64).toBe(bytesToBase64(pubKeyA));

    await expect(
      verifyTofuPubKey(idbStore, 'https://hub.example.com', 'node-42', pubKeyB, 2345),
    ).rejects.toBeInstanceOf(PubKeyMismatchError);

    expect(await idbStore.delete('https://hub.example.com', 'node-42')).toBe(true);
    expect(await idbStore.get('https://hub.example.com', 'node-42')).toBeNull();

    // Node 环境下无 globalThis.indexedDB 时自动优雅回退为内存实现
    const fallbackStore = createBrowserTofuStore();
    const res = await verifyTofuPubKey(fallbackStore, 'https://hub.example.com', 'node-99', pubKeyA);
    expect(res.firstTimePinned).toBe(true);
  });

  it('IndexedDbTofuStore 在单事务内原子 verifyOrPin/rotateTrustedPubKey，且 IDB 打开或读取异常时严禁静默降级内存库 (P0.3)', async () => {
    const fake = createFakeIdbFactory();
    const idbStore = new IndexedDbTofuStore(fake.factory);

    // 单事务原子 verifyOrPin：仅发起 1 个 readwrite 事务完成 get + put
    const txBeforePin = fake.getTransactionCount();
    const pinned = await verifyTofuPubKey(idbStore, 'https://hub.example.com', 'node-atomic', pubKeyA, 100);
    expect(pinned.firstTimePinned).toBe(true);
    expect(fake.getTransactionCount() - txBeforePin).toBe(1);

    // 条件轮换：旧公钥不匹配时拒绝且不覆写
    await expect(
      idbStore.rotateTrustedPubKey(
        'https://hub.example.com',
        'node-atomic',
        bytesToBase64(pubKeyB),
        bytesToBase64(pubKeyB),
        200,
      ),
    ).rejects.toBeInstanceOf(PubKeyMismatchError);

    // 条件轮换：旧公钥匹配时单事务原子覆写
    const txBeforeRotate = fake.getTransactionCount();
    const rotated = await idbStore.rotateTrustedPubKey(
      'https://hub.example.com',
      'node-atomic',
      bytesToBase64(pubKeyA),
      bytesToBase64(pubKeyB),
      200,
    );
    expect(rotated.pubKeyB64).toBe(bytesToBase64(pubKeyB));
    expect(rotated.firstSeenMs).toBe(100);
    expect(fake.getTransactionCount() - txBeforeRotate).toBe(1);

    // IndexedDB 打开失败：必须直接抛出 TOFU_STORAGE_ERROR 阻断握手，绝不切回空内存库
    const brokenOpen = createFakeIdbFactory({ failOpen: true });
    const brokenOpenStore = new IndexedDbTofuStore(brokenOpen.factory);
    await expect(
      verifyTofuPubKey(brokenOpenStore, 'https://hub.example.com', 'node-1', pubKeyA),
    ).rejects.toMatchObject({ code: 'TOFU_STORAGE_ERROR' });

    // IndexedDB 读取异常：必须直接抛出 TOFU_STORAGE_ERROR 阻断握手
    const brokenRead = createFakeIdbFactory({ failGet: true });
    const brokenReadStore = new IndexedDbTofuStore(brokenRead.factory);
    await expect(
      verifyTofuPubKey(brokenReadStore, 'https://hub.example.com', 'node-1', pubKeyA),
    ).rejects.toMatchObject({ code: 'TOFU_STORAGE_ERROR' });
  });
});

// ==============================
// 3. streams.ts：Proto3 JSON oneof 归一化兼容
// ==============================

describe('streams.ts（Proto3 JSON oneof 帧归一化兼容）', () => {
  it('自动为缺少顶层 event 的 Proto3 JSON SessionServerFrame 补齐 event 与默认数组字段', () => {
    const wa = normalizeSessionServerFrame({
      sessionId: 'sess-1',
      seq: '1',
      watchAttached: {
        daemonEpoch: 'epoch-1',
        latestSeq: '1',
      },
    });
    expect(wa.event).toBe('watchAttached');
    expect(wa.turnId).toBe('');
    expect(wa.watchAttached?.pendingApprovals).toEqual([]);
    expect(wa.watchAttached?.configOptions).toEqual([]);

    const td = normalizeSessionServerFrame({
      sessionId: 'sess-1',
      seq: '2',
      turnId: 'turn-1',
      textDelta: { itemId: 'item-1', delta: 'hello' },
    });
    expect(td.event).toBe('textDelta');
    expect(td.textDelta?.delta).toBe('hello');

    const ap = normalizeSessionServerFrame({
      sessionId: 'sess-1',
      seq: '3',
      approvalRequested: {
        approval: {
          approvalId: 'ap-1',
          toolName: 'bash',
        },
      },
    });
    expect(ap.event).toBe('approvalRequested');
    expect(ap.approvalRequested?.approval?.syncProjectIds).toEqual([]);
    expect(ap.approvalRequested?.approval?.options).toEqual([]);

    const snakeSettled = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '4',
      turn_settled: { status: 'TURN_STATUS_COMPLETED' },
    });
    expect(snakeSettled.event).toBe('turnSettled');
    expect(snakeSettled.sessionId).toBe('sess-1');
    expect(snakeSettled.turnSettled?.status).toBe('TURN_STATUS_COMPLETED');

    const queue = normalizeSessionServerFrame({
      sessionId: 'sess-1',
      seq: '5',
      queueUpdated: { steering: ['steer-1'] },
    });
    expect(queue.event).toBe('queueUpdated');
    expect(queue.queueUpdated).toEqual({ steering: ['steer-1'], followUp: [] });
  });

  it('归一化 4 个新增 ACP snake_case 帧（subagent_updated / subagent_message / compaction_updated / available_commands_updated）', () => {
    const subUpd = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '6',
      subagent_updated: {
        subagent: {
          subagent_id: 'sub-1',
          parent_subagent_id: 'sub-root',
          parent_tool_call_id: 'tc-1',
          recognition_tier: 'acp_native',
          title: 'Explorer',
          state: 'running',
          can_cancel: true,
          updated_unix_ms: '1700000000',
        },
      },
    });
    expect(subUpd.event).toBe('subagentUpdated');
    expect(subUpd.subagentUpdated?.subagent).toMatchObject({
      subagentId: 'sub-1',
      parentSubagentId: 'sub-root',
      parentToolCallId: 'tc-1',
      recognitionTier: 'acp_native',
      title: 'Explorer',
      state: 'running',
      canCancel: true,
      updatedUnixMs: '1700000000',
    });

    const subMsg = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '7',
      subagent_message: {
        message_id: 'msg-1',
        sender_subagent_id: 'sub-1',
        recipient_subagent_id: 'sub-2',
        content: 'hello child',
        is_chunk: true,
      },
    });
    expect(subMsg.event).toBe('subagentMessage');
    expect(subMsg.subagentMessage).toEqual({
      messageId: 'msg-1',
      senderSubagentId: 'sub-1',
      recipientSubagentId: 'sub-2',
      content: 'hello child',
      isChunk: true,
    });

    const cmp = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '8',
      compaction_updated: {
        compaction_id: 'cmp-1',
        status: 'completed',
        summary: 'retained summary',
        error_message: '',
      },
    });
    expect(cmp.event).toBe('compactionUpdated');
    expect(cmp.compactionUpdated).toEqual({
      compactionId: 'cmp-1',
      status: 'completed',
      summary: 'retained summary',
      errorMessage: '',
    });

    const cmds = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '9',
      available_commands_updated: {
        commands: [
          {
            name: '/review',
            description: 'Review code',
            usage: '/review <target>',
            available: true,
            unavailable_reason: '',
            source: 'acp_agent',
          },
        ],
      },
    });
    expect(cmds.event).toBe('availableCommandsUpdated');
    expect(cmds.availableCommandsUpdated?.commands).toEqual([
      {
        name: '/review',
        description: 'Review code',
        usage: '/review <target>',
        available: true,
        unavailableReason: '',
        source: 'acp_agent',
      },
    ]);
  });
});

// ==============================
// 5. WebHubClient + WebConnectAdapter 全链路 E2EE 中继集成测试
// ==============================

describe('WebHubClient + WebConnectAdapter 浏览器端全链路闭环', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('OAuth2 PKCE 重定向兑换 → 自动刷新 → TOFU 校验与篡改阻断 → Noise NK + Yamux 隧道直通业务 RPC → 退出吊销', async () => {
    const daemonA = x25519.keygen();
    const daemonB = x25519.keygen();
    let activeDaemonPubKey = daemonA.publicKey;
    let activeDaemonPrivKey = daemonA.secretKey;

    let currentNowMs = 1_700_000_000_000;
    let refreshCount = 0;
    let redirectedAuthUrl = '';
    const sessionStorageMock = createMemoryStorage();
    const tofuStore = createMemoryTofuStore();
    const cleanups: Array<() => void> = [];

    const mockHubFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith('/oauth/token')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          expect(params.get('client_id')).toBe('verdor-web');
          expect(params.get('code')).toBe('vhuba_web_code_1');
          expect(params.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);
          return new Response(
            JSON.stringify({
              access_token: 'access-v1',
              access_expires_ms: String(currentNowMs + 60_000),
              refresh_token: 'refresh-v1',
              refresh_expires_ms: String(currentNowMs + 86_400_000),
              grant_id: 'oauth-grant-web-1',
              user_id: 'u-1',
              username: 'owner',
              role: 'owner',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (params.get('grant_type') === 'refresh_token') {
          refreshCount += 1;
          expect(params.get('refresh_token')).toBe('refresh-v1');
          return new Response(
            JSON.stringify({
              access_token: 'access-v2',
              access_expires_ms: String(currentNowMs + 900_000),
              refresh_token: 'refresh-v2',
              refresh_expires_ms: String(currentNowMs + 86_400_000),
              grant_id: 'oauth-grant-web-1',
              user_id: 'u-1',
              username: 'owner',
              role: 'owner',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (url.endsWith('/oauth/revoke')) {
        return new Response('{"revoked":true}', { status: 200 });
      }

      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/OpenRelaySession')) {
        expect(headers.Authorization).toBe('Bearer access-v2');
        return new Response(
          JSON.stringify({
            sessionId: 'relay-sess-1',
            clientTicket: 'one-time-ticket-1',
            daemonStaticPubkey: bytesToBase64(activeDaemonPubKey),
            pubkeyFingerprint: formatPubKeyFingerprint(activeDaemonPubKey),
            relayWsPath: '/bridge/v1/relay/client',
            expiresAtUnixMs: String(currentNowMs + 30_000),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: mockHubFetch,
      tofuStore,
      hubSessionStorage: sessionStorageMock,
      hubOAuthRedirectUri: 'https://app.example.com/oauth/callback',
      hubOpenAuthorizeUrl: (authorizeUrl) => {
        redirectedAuthUrl = authorizeUrl;
      },
      now: () => currentNowMs,
      yamuxOptions: { keepAliveIntervalMs: 0 },
      createRelayBinaryTransport: async () => {
        const daemon = createNoiseNKMockDaemonTransport(activeDaemonPrivKey, async (stream) => {
          const reqText = UTF8_DEC.decode(await stream.readRequest());
          if (reqText.includes('/verdor.core.v1.NodeService/Handshake')) {
            const resp = JSON.stringify({
              protocolVersion: 1,
              daemonId: 'daemon-home-mac',
              daemonEpoch: 'epoch-e2ee-1',
              hostname: 'home-mac',
              daemonVersion: '0.1.0',
            });
            await stream.sendRaw(
              UTF8_ENC.encode(
                `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${resp.length}\r\n\r\n${resp}`,
              ),
            );
            await stream.sendFin();
            return;
          }
          if (reqText.includes('/verdor.core.v1.NodeService/ListHarnesses')) {
            const resp = JSON.stringify({ harnesses: [] });
            await stream.sendRaw(
              UTF8_ENC.encode(
                `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${resp.length}\r\n\r\n${resp}`,
              ),
            );
            await stream.sendFin();
            return;
          }
          if (reqText.includes('/verdor.core.v1.ConfigService/GetIdentity')) {
            const resp = JSON.stringify({
              daemonId: 'daemon-home-mac',
              hostname: 'home-mac',
              pubkeyFingerprint: formatPubKeyFingerprint(activeDaemonPubKey),
            });
            await stream.sendRaw(
              UTF8_ENC.encode(
                `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${resp.length}\r\n\r\n${resp}`,
              ),
            );
            await stream.sendFin();
            return;
          }
        });
        cleanups.push(daemon.cleanup);
        return daemon.createClientBinaryTransport();
      },
    });

    try {
      // 0. 纯网页端明确拒绝节点配对链接
      await expect(
        adapter.hub.pairWithLink('https://hub.example.com/#vhubn_1', 'Browser-Mac'),
      ).rejects.toMatchObject({ code: 'failed_precondition' });

      // 1. 发起网页端 OAuth2 PKCE 跳转并保存待回调校验状态；模拟浏览器从 /oauth/callback 回跳后自动完成兑换
      await adapter.hub.loginWithOAuth('https://hub.example.com', 'Browser-Mac');
      const authUrl = new URL(redirectedAuthUrl);
      expect(authUrl.pathname).toBe('/oauth/authorize');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(sessionStorageMock.getItem(WEB_HUB_OAUTH_PENDING_KEY)).not.toBeNull();

      (globalThis as { window?: unknown }).window = {
        location: {
          pathname: '/oauth/callback',
          search: `?code=vhuba_web_code_1&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}`,
          origin: 'https://app.example.com',
        },
        history: { replaceState: vi.fn() },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };

      const paired = await adapter.hub.getSession();
      expect(paired.paired).toBe(true);
      expect(paired.authMode).toBe('oauth');
      expect(paired.grantId).toBe('oauth-grant-web-1');
      expect(paired.clientName).toBe('Browser-Mac');
      expect(paired.profile?.username).toBe('owner');
      expect(sessionStorageMock.getItem(WEB_HUB_OAUTH_PENDING_KEY)).toBeNull();
      const persistedRaw = sessionStorageMock.getItem(WEB_HUB_SESSION_STORAGE_KEY) ?? '';
      expect(persistedRaw).toContain('refresh-v1');
      expect(persistedRaw).not.toContain('access-v1');

      // 2. 推进时钟触发提前 30s 自动单飞 Refresh，并完成首次 TOFU 钉扎 + Noise NK 建连
      currentNowMs += 40_000;
      const conn1 = await adapter.hub.connectNode('daemon-home-mac');
      expect(refreshCount).toBe(1);
      expect(conn1.ok).toBe(true);
      if (conn1.ok) {
        expect(conn1.firstTimePinned).toBe(true);
        expect(conn1.pubKeyFingerprint).toBe(formatPubKeyFingerprint(daemonA.publicKey));
        expect(conn1.connectionState.status).toBe('connected');
        expect(conn1.connectionState.handshake?.daemonId).toBe('daemon-home-mac');
      }

      // 3. 现有工作台业务 RPC 零改动直接走 Noise NK + Yamux 隧道
      const identity = await adapter.getIdentity();
      expect(identity.daemonId).toBe('daemon-home-mac');
      expect(identity.hostname).toBe('home-mac');

      // 4. 模拟远端公钥篡改：TOFU 立即硬阻断并返回结构化 mismatch
      activeDaemonPubKey = daemonB.publicKey;
      activeDaemonPrivKey = daemonB.secretKey;
      const mismatchRes = await adapter.hub.connectNode('daemon-home-mac');
      expect(mismatchRes.ok).toBe(false);
      if (!mismatchRes.ok) {
        expect(mismatchRes.mismatch?.code).toBe('PUBKEY_MISMATCH');
        expect(mismatchRes.mismatch?.expectedFingerprint).toBe(
          formatPubKeyFingerprint(daemonA.publicKey),
        );
        expect(mismatchRes.mismatch?.actualFingerprint).toBe(
          formatPubKeyFingerprint(daemonB.publicKey),
        );
      }

      // 5. TOCTOU 保护：trustNewPubKey 但 expectedPubKeyB64 与实际不符时拒绝覆盖
      const wrongConfirm = await adapter.hub.connectNode('daemon-home-mac', {
        trustNewPubKey: true,
        expectedPubKeyB64: bytesToBase64(daemonA.publicKey),
      });
      expect(wrongConfirm.ok).toBe(false);

      // 6. 传入匹配的 expectedPubKeyB64 完成二次确认，成功覆盖信任并切入新隧道
      const trustedRes = await adapter.hub.connectNode('daemon-home-mac', {
        trustNewPubKey: true,
        expectedPubKeyB64: bytesToBase64(daemonB.publicKey),
      });
      expect(trustedRes.ok).toBe(true);

      // 7. 解除配对立即断开隧道并清除 sessionStorage
      await adapter.hub.unpair();
      expect(sessionStorageMock.getItem(WEB_HUB_SESSION_STORAGE_KEY)).toBeNull();
      const afterUnpairState = await adapter.getConnectionState();
      expect(afterUnpairState.status).toBe('disconnected');
    } finally {
      adapter.dispose();
      for (const fn of cleanups) fn();
    }
  });

  it('unpair 同步推进代际拦截迟到 OAuth 刷新，拒绝非回环 http:// 登录地址，且 RevokeOAuthGrant 立即置为 expired', async () => {
    const currentNowMs = 1_700_000_000_000;
    const sessionStorageMock = createMemoryStorage();
    sessionStorageMock.setItem(
      WEB_HUB_SESSION_STORAGE_KEY,
      JSON.stringify({
        hubUrl: 'https://hub.example.com',
        grantId: 'grant-1',
        clientName: 'Browser-1',
        userId: 'u-1',
        username: 'owner',
        role: 'owner',
        refreshToken: 'rt-initial',
        refreshExpiresMs: currentNowMs + 86_400_000,
      }),
    );

    let releaseRefresh!: (res: Response) => void;
    const pendingRefresh = new Promise<Response>((resolve) => {
      releaseRefresh = resolve;
    });
    let failRevoked = false;
    let authUrl2 = '';

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/oauth/token')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          return new Response(
            JSON.stringify({
              access_token: 'access-new',
              access_expires_ms: String(currentNowMs + 900_000),
              refresh_token: 'refresh-new',
              refresh_expires_ms: String(currentNowMs + 86_400_000),
              grant_id: 'grant-2',
              user_id: 'u-1',
              username: 'owner',
              role: 'owner',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (failRevoked) {
          return new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'revoked' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return pendingRefresh;
      }
      if (url.endsWith('/oauth/revoke')) {
        return new Response('{"revoked":true}', { status: 200 });
      }
      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        return new Response(
          JSON.stringify({ code: 'unauthenticated', message: 'verdor hub: token revoked' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: mockFetch,
      hubSessionStorage: sessionStorageMock,
      hubOAuthRedirectUri: 'https://app.example.com/oauth/callback',
      hubOpenAuthorizeUrl: (u) => {
        authUrl2 = u;
      },
      now: () => currentNowMs,
    });

    try {
      // 发起依赖 /oauth/token refresh 的请求，在返回前执行 unpair()
      const inflightList = adapter.hub.listMyNodes();
      await Promise.resolve();
      await Promise.resolve();

      await adapter.hub.unpair();
      expect((await adapter.hub.getSession()).status).toBe('unauthenticated');
      expect(sessionStorageMock.getItem(WEB_HUB_SESSION_STORAGE_KEY)).toBeNull();

      // 迟到的 OAuth 刷新返回后必须被丢弃，绝不可写回内存或 sessionStorage
      releaseRefresh(
        new Response(
          JSON.stringify({
            access_token: 'stale-access',
            access_expires_ms: String(currentNowMs + 900_000),
            refresh_token: 'stale-refresh',
            refresh_expires_ms: String(currentNowMs + 86_400_000),
            user_id: 'u-1',
            username: 'owner',
            role: 'owner',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      await expect(inflightList).rejects.toThrow();
      expect((await adapter.hub.getSession()).status).toBe('unauthenticated');
      expect(sessionStorageMock.getItem(WEB_HUB_SESSION_STORAGE_KEY)).toBeNull();

      // 拒绝非回环明文 http:// OAuth2 登录地址（发包前阻断）
      const callsBeforeInsecure = mockFetch.mock.calls.length;
      await expect(
        adapter.hub.loginWithOAuth('http://hub.example.com'),
      ).rejects.toMatchObject({ code: 'INSECURE_HUB_URL' });
      expect(mockFetch.mock.calls.length).toBe(callsBeforeInsecure);

      // 正常 OAuth2 回调登录后遭遇 RevokeOAuthGrant -> 清理凭证并进入 expired 状态
      await adapter.hub.loginWithOAuth('https://hub.example.com', 'Browser-2');
      const state2 = new URL(authUrl2).searchParams.get('state')!;
      (globalThis as { window?: unknown }).window = {
        location: {
          pathname: '/oauth/callback',
          search: `?code=vhuba_web_2&state=${encodeURIComponent(state2)}`,
          origin: 'https://app.example.com',
        },
        history: { replaceState: vi.fn() },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      // 新建 WebHubClient 实例以验证真实浏览器重定向加载时通过 getSession() 自动完成 OAuth2 兑换
      const adapterAfterRedirect = createWebAdapter({
        fetchImpl: mockFetch,
        hubSessionStorage: sessionStorageMock,
        now: () => currentNowMs,
      });
      try {
        expect((await adapterAfterRedirect.hub.getSession()).paired).toBe(true);
        failRevoked = true;
        await expect(adapterAfterRedirect.hub.listMyNodes()).rejects.toThrow();
        const expired = await adapterAfterRedirect.hub.getSession();
        expect(expired.paired).toBe(false);
        expect(expired.status).toBe('expired');
        expect(sessionStorageMock.getItem(WEB_HUB_SESSION_STORAGE_KEY)).toBeNull();
      } finally {
        adapterAfterRedirect.dispose();
      }
    } finally {
      adapter.dispose();
    }
  });

  it('WebHubClient 支持多 Hub 并行 OAuth2 会话、replaceHubUrl 替换与精准 unpair(hubUrl)', async () => {
    const nowMs = 1_700_000_000_000;
    const sessionStorageMock = createMemoryStorage();
    // 预置 v2 多 Hub 会话（hub-a 与 hub-b）
    sessionStorageMock.setItem(
      WEB_HUB_SESSION_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        sessions: [
          {
            hubUrl: 'https://hub-a.example.com',
            grantId: 'grant-a',
            clientName: 'Web-A',
            userId: 'u-a',
            username: 'alice',
            role: 'owner',
            refreshToken: 'rt-a',
            refreshExpiresMs: nowMs + 86_400_000,
          },
          {
            hubUrl: 'https://hub-b.example.com',
            grantId: 'grant-b',
            clientName: 'Web-B',
            userId: 'u-b',
            username: 'bob',
            role: 'owner',
            refreshToken: 'rt-b',
            refreshExpiresMs: nowMs + 86_400_000,
          },
        ],
      }),
    );

    const revokedTokens: string[] = [];
    let authUrlCapture = '';
    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/oauth/token')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'refresh_token') {
          const rt = params.get('refresh_token');
          const tag = rt === 'rt-a' ? 'a' : 'b';
          return new Response(
            JSON.stringify({
              access_token: `access-${tag}`,
              access_expires_ms: String(nowMs + 900_000),
              refresh_token: `rt-${tag}-2`,
              refresh_expires_ms: String(nowMs + 86_400_000),
              grant_id: `grant-${tag}`,
              user_id: `u-${tag}`,
              username: tag === 'a' ? 'alice' : 'bob',
              role: 'owner',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: 'access-c',
            access_expires_ms: String(nowMs + 900_000),
            refresh_token: 'rt-c',
            refresh_expires_ms: String(nowMs + 86_400_000),
            grant_id: 'grant-c',
            user_id: 'u-c',
            username: 'carol',
            role: 'owner',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/oauth/revoke')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        revokedTokens.push(params.get('token') ?? '');
        return new Response('{"revoked":true}', { status: 200 });
      }
      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        const prefix = url.startsWith('https://hub-a.example.com') ? 'a' : 'b';
        return new Response(
          JSON.stringify({
            nodes: [
              {
                daemonId: `daemon-${prefix}`,
                hostname: `Host-${prefix.toUpperCase()}`,
                osArch: 'linux/amd64',
                daemonStaticPubkey: bytesToBase64(x25519.keygen().publicKey),
                online: true,
                lastSeenUnixMs: String(nowMs),
                relayTokenId: `tok-${prefix}`,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: mockFetch,
      hubSessionStorage: sessionStorageMock,
      hubOAuthRedirectUri: 'https://app.example.com/oauth/callback',
      hubOpenAuthorizeUrl: (u) => {
        authUrlCapture = u;
      },
      now: () => nowMs,
    });

    try {
      const sessions = await adapter.hub.listSessions();
      expect(sessions.map((s) => s.hubUrl)).toEqual([
        'https://hub-a.example.com',
        'https://hub-b.example.com',
      ]);

      const aggregatedNodes = await adapter.hub.listMyNodes();
      expect(aggregatedNodes.map((n) => [n.hubUrl, n.daemonId])).toEqual([
        ['https://hub-a.example.com', 'daemon-a'],
        ['https://hub-b.example.com', 'daemon-b'],
      ]);

      const onlyB = await adapter.hub.listMyNodes('https://hub-b.example.com');
      expect(onlyB).toHaveLength(1);
      expect(onlyB[0].daemonId).toBe('daemon-b');

      // 精准解绑 hub-a，hub-b 必须保留
      await adapter.hub.unpair('https://hub-a.example.com');
      expect(revokedTokens).toContain('rt-a-2');
      const remaining = await adapter.hub.listSessions();
      expect(remaining.map((s) => s.hubUrl)).toEqual(['https://hub-b.example.com']);

      // 使用 replaceHubUrl 替换 hub-b -> hub-c
      await adapter.hub.loginWithOAuth('https://hub-c.example.com', 'Web-C', 'https://hub-b.example.com');
      const stateC = new URL(authUrlCapture).searchParams.get('state')!;
      (globalThis as { window?: unknown }).window = {
        location: {
          pathname: '/oauth/callback',
          search: `?code=vhuba_c&state=${encodeURIComponent(stateC)}`,
          origin: 'https://app.example.com',
        },
        history: { replaceState: vi.fn() },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      const replacedAdapter = createWebAdapter({
        fetchImpl: mockFetch,
        hubSessionStorage: sessionStorageMock,
        now: () => nowMs,
      });
      try {
        const afterReplace = await replacedAdapter.hub.listSessions();
        expect(afterReplace.map((s) => s.hubUrl)).toEqual(['https://hub-c.example.com']);
      } finally {
        replacedAdapter.dispose();
      }
    } finally {
      adapter.dispose();
    }
  });

  it('verdor-relay.internal 缺失专属加密 fetchImpl 时立即抛错拒绝回落明网 globalThis.fetch (P1.6)', async () => {
    const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('should never hit globalThis.fetch');
    });

    try {
      await expect(
        invokeConnectUnary(
          {
            baseUrl: 'http://verdor-relay.internal',
            bearerToken: null,
            fetchImpl: undefined,
          },
          'verdor.core.v1.ConfigService',
          'GetIdentity',
          {},
        ),
      ).rejects.toThrow('连接已关闭');

      await expect(
        invokeConnectUnary(
          {
            baseUrl: 'http://verdor-relay.internal',
            bearerToken: null,
            fetchImpl: globalThis.fetch,
          },
          'verdor.core.v1.ConfigService',
          'GetIdentity',
          {},
        ),
      ).rejects.toThrow('连接已关闭');

      expect(globalFetchSpy).not.toHaveBeenCalled();
    } finally {
      globalFetchSpy.mockRestore();
    }
  });

  it('WatchSession 与 WatchNotices 优先发送 application/connect+json 5 字节 Envelope，首帧后 EndStream.error 抛出真实流错误 (P1.10)', async () => {
    const capturedRequests: Array<{ url: string; contentType: string | null; bodyBytes: Uint8Array }> = [];

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const rawBody = init?.body;
      const bodyBytes =
        rawBody instanceof Uint8Array
          ? rawBody
          : typeof rawBody === 'string'
            ? UTF8_ENC.encode(rawBody)
            : new Uint8Array(0);
      capturedRequests.push({
        url,
        contentType: headers.get('content-type'),
        bodyBytes,
      });

      if (url.endsWith('/verdor.core.v1.NodeService/Handshake')) {
        return new Response(
          JSON.stringify({ protocolVersion: 1, daemonId: 'd-env-1', daemonEpoch: 'ep-1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.NodeService/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/verdor.core.v1.SessionService/WatchSession')) {
        const frame1 = encodeEnvelope(
          0,
          UTF8_ENC.encode(
            JSON.stringify({
              sessionId: 'sess-env-1',
              seq: '1',
              textDelta: { itemId: 'i1', delta: 'hello' },
            }),
          ),
        );
        const endErrFrame = encodeEnvelope(
          endStreamFlag,
          UTF8_ENC.encode(
            JSON.stringify({
              error: { code: 'internal', message: 'session backend crashed after first frame' },
            }),
          ),
        );
        const streamBody = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(frame1);
            controller.enqueue(endErrFrame);
            controller.close();
          },
        });
        return new Response(streamBody, {
          status: 200,
          headers: { 'Content-Type': 'application/connect+json' },
        });
      }

      if (url.endsWith('/verdor.core.v1.NoticeService/WatchNotices')) {
        const notice1 = encodeEnvelope(
          0,
          UTF8_ENC.encode(JSON.stringify({ noticeId: '7', heartbeat: { daemonEpoch: 'ep-1' } })),
        );
        const endErrFrame = encodeEnvelope(
          endStreamFlag,
          UTF8_ENC.encode(
            JSON.stringify({
              error: { code: 'unavailable', message: 'notice stream interrupted post-first-frame' },
            }),
          ),
        );
        const streamBody = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(notice1);
            controller.enqueue(endErrFrame);
            controller.close();
          },
        });
        return new Response(streamBody, {
          status: 200,
          headers: { 'Content-Type': 'application/connect+json' },
        });
      }

      return new Response('{}', { status: 404 });
    });

    const adapter = createWebAdapter({
      fetchImpl: mockFetch,
      hubSessionStorage: null,
      streamBatchWindowMs: 16,
    });

    const receivedSessionFrames: unknown[] = [];
    const receivedNotices: unknown[] = [];
    const streamErrors: Array<{ stream: string; key?: string; error: string }> = [];

    adapter.onSessionFrame((f) => receivedSessionFrames.push(f));
    adapter.onNotice((n) => receivedNotices.push(n));
    adapter.onStreamError((e) => streamErrors.push(e));

    try {
      await adapter.connect({
        mode: 'remote',
        profileName: 'test-env',
        remote: {
          transport: 'connect_https',
          baseUrl: 'https://daemon.example.com',
          bearerToken: '',
        },
      });
      await adapter.watchSession('sess-env-1', 0);

      // 等待异步流消费完毕
      await new Promise((resolve) => setTimeout(resolve, 40));

      const watchSessionReq = capturedRequests.find((r) => r.url.endsWith('/WatchSession'));
      const watchNoticesReq = capturedRequests.find((r) => r.url.endsWith('/WatchNotices'));
      expect(watchSessionReq?.contentType).toBe('application/connect+json');
      expect(watchSessionReq?.bodyBytes[0]).toBe(0); // 5-byte Connect Envelope flags=0
      expect(watchNoticesReq?.contentType).toBe('application/connect+json');
      expect(watchNoticesReq?.bodyBytes[0]).toBe(0);

      // 首帧正常送达，且紧随其后的 EndStream.error 均被上报为 streamError（绝不误作正常 EOF）
      expect(receivedSessionFrames.length).toBe(1);
      expect(receivedNotices.length).toBe(1);
      expect(streamErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            stream: 'session',
            key: 'sess-env-1',
            error: expect.stringContaining('session backend crashed after first frame'),
          }),
          expect.objectContaining({
            stream: 'notices',
            error: expect.stringContaining('notice stream interrupted post-first-frame'),
          }),
        ]),
      );
    } finally {
      adapter.dispose();
    }
  });
});
