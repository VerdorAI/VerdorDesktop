/**
 * `[Renderer]` 纯浏览器端 `WSS → Noise NK → yamux → HTTP/1.1 fetch` 零知识加密隧道桥接模块。
 *
 * @remarks
 * 本模块运行于纯静态浏览器环境（零 Node、零 Electron 依赖），复用 `src/shared/relay/` 的
 * {@link NoiseNKInitiator} 与 {@link YamuxClient}，将浏览器原生 `WebSocket` 密文盲管道提升为
 * 标准 WHATWG `fetch` 函数，直接注入既有 `WebConnectAdapter`（零重写任何工作台业务 RPC）：
 * - 每条 `fetch(input, init)` 独立打开一条 `yamux` 逻辑流并发送精简 HTTP/1.1 请求（`Connection: close`）；
 * - 流式解析响应状态行与响应头（完整支持 `Content-Length`、跨分片 `Transfer-Encoding: chunked` 与 EOF 结束），
 *   将响应正文暴露为标准 `ReadableStream<Uint8Array>`，确保 `WatchNotices` / `WatchSession` /
 *   `CreateSessionStream` / `WatchBackground` 首帧到达即刻实时吐出、绝不缓冲整包；
 * - 响应读取期间保持写端开启（避免 Go `net/http` 后台读探测误将半关闭视为客户端断连提前取消长流）；
 *   响应正常读毕后自动半关闭写端回收流资源；
 * - 当 `init.signal`（`AbortSignal`）触发或 `ReadableStream.cancel()` 调用时，立即调用 `stream.reset()`
 *   发送 `yamux` `RST` 毫秒级取消远端 `VerdorDaemon` `r.Context()`，不影响同隧道上的其他并发流。
 */

import {
  NoiseNKInitiator,
  YamuxClient,
  YamuxGoAwayCode,
  type BinaryTransport,
  type NoiseNKSession,
  type YamuxClientOptions,
  type YamuxStream,
} from '@shared/relay';

// ==============================
// 导出常量、类型接口与浏览器 WebSocket 适配器
// ==============================

/** 浏览器端中继 WebSocket 建连与 Noise 握手默认超时（15 秒）。 */
export const DEFAULT_BROWSER_RELAY_CONNECT_TIMEOUT_MS = 15_000;

/** 浏览器端中继逻辑虚拟 Host 名称（仅在 Noise 加密隧道内部 HTTP/1.1 报文中使用）。 */
export const HUB_RELAY_VIRTUAL_HOST = 'verdor-relay.internal';

/** 浏览器端中继逻辑虚拟基础 URL（供 `WebConnectAdapter` 的 `ConnectEndpointConfig.baseUrl` 使用）。 */
export const HUB_RELAY_VIRTUAL_BASE_URL = `http://${HUB_RELAY_VIRTUAL_HOST}`;

/** HTTP/1.1 响应头解析允许的最大字节数（64 KiB），防止畸形响应耗尽内存。 */
const MAX_RESPONSE_HEADER_BYTES = 64 * 1024;

/** 兼容浏览器原生 `WebSocket` 的最小事件驱动接口，便于单元测试注入。 */
export interface BrowserWebSocketLike {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  binaryType: string;
  send(data: Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

/** 构造浏览器中继 WebSocket 实例的工厂函数签名。 */
export type BrowserWebSocketFactory = (url: string) => BrowserWebSocketLike;

/**
 * 打开浏览器端零知识中继会话的配置参数。
 */
export interface OpenBrowserHubRelaySessionOptions {
  /** 完整中继数据面 WebSocket 地址（含一次性 `ticket` 查询参数）。 */
  readonly wsUrl: string;
  /** 已通过本地 TOFU 校验的 32 字节 Curve25519 目标守护进程静态公钥。 */
  readonly remoteStaticPubKey: Uint8Array;
  /** 当底层隧道正常关闭、收到 `GoAway` 或异常断链时触发的回调。 */
  readonly onDisconnect?: (error?: Error) => void;
  /** 建连与握手超时毫秒数（默认 `15_000`）。 */
  readonly connectTimeoutMs?: number;
  /** 可选自定义 `WebSocket` 构造工厂（默认使用 `globalThis.WebSocket`）。 */
  readonly webSocketFactory?: BrowserWebSocketFactory;
  /** 可选自定义 `BinaryTransport` 创建器（供离线单元测试直接注入内存双工管道）。 */
  readonly createBinaryTransport?: (wsUrl: string, timeoutMs: number) => Promise<BinaryTransport>;
  /** 可选 `YamuxClient` 参数覆盖。 */
  readonly yamuxOptions?: YamuxClientOptions;
}

/**
 * 已完成 Noise NK 握手与 Yamux 初始化的浏览器端零知识中继会话句柄。
 */
export interface BrowserHubRelaySession {
  /** 活跃的 Yamux v0 多路复用客户端实例。 */
  readonly yamux: YamuxClient;
  /** 底层已完成握手的 Noise NK 加密会话。 */
  readonly noiseSession: NoiseNKSession;
  /** 绑定至本隧道的标准 `fetch` 实现，可直接注入 `WebConnectAdapter`。 */
  readonly fetch: typeof globalThis.fetch;
  /** 当前隧道是否已关闭。 */
  readonly closed: boolean;
  /** 幂等关闭隧道（发送 `GoAway`、销毁 Noise 会话密钥并关闭 WebSocket）。 */
  close(): Promise<void>;
}

/**
 * 将浏览器原生 `WebSocket`（`binaryType = 'arraybuffer'`）封装为 `src/shared/relay` {@link BinaryTransport}。
 *
 * @remarks
 * 通过串行 `decodeChain` 保证即使收到 `Blob` 异步帧也严格保持 1:1 WebSocket Binary 帧到达顺序，
 * 避免并发解码导致 Noise 64 位 Nonce 失步。
 */
export class BrowserWebSocketBinaryTransport implements BinaryTransport {
  private readonly ws: BrowserWebSocketLike;
  private readonly frameQueue: Uint8Array[] = [];
  private readonly waiters: Array<{
    resolve: (frame: Uint8Array | null) => void;
    reject: (err: Error) => void;
  }> = [];
  private closed = false;
  private fatalError: Error | null = null;
  private decodeChain: Promise<void> = Promise.resolve();
  private sendChain: Promise<void> = Promise.resolve();

  private constructor(ws: BrowserWebSocketLike) {
    this.ws = ws;
    this.ws.addEventListener('message', this.onMessage);
    this.ws.addEventListener('close', this.onClose);
    this.ws.addEventListener('error', this.onError);
  }

  /**
   * 拨号中继数据面 WSS URL 并等待 `open` 就绪后返回 {@link BrowserWebSocketBinaryTransport}。
   *
   * @param wsUrl - 完整 WSS URL（含一次性 `ticket`）
   * @param timeoutMs - 建连超时毫秒数
   * @param factory - 可选自定义 `WebSocket` 构造工厂
   */
  public static async connect(
    wsUrl: string,
    timeoutMs: number = DEFAULT_BROWSER_RELAY_CONNECT_TIMEOUT_MS,
    factory?: BrowserWebSocketFactory,
  ): Promise<BrowserWebSocketBinaryTransport> {
    const createWs: BrowserWebSocketFactory =
      factory ??
      ((url) => {
        const GlobalWs = globalThis.WebSocket as unknown as
          | (new (url: string) => BrowserWebSocketLike)
          | undefined;
        if (typeof GlobalWs !== 'function') {
          throw new Error('当前浏览器环境缺少原生 WebSocket 支持，无法建立加密中继连接');
        }
        return new GlobalWs(url);
      });

    const ws = createWs(wsUrl);
    ws.binaryType = 'arraybuffer';

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanupListeners = () => {
        clearTimeout(timer);
        ws.removeEventListener('open', handleOpen);
        ws.removeEventListener('error', handleError);
        ws.removeEventListener('close', handleClose);
      };
      const finish = (err?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupListeners();
        if (err) {
          try {
            ws.close(1000, 'connect_aborted');
          } catch {
            // 忽略关闭异常
          }
          reject(err);
        } else {
          resolve();
        }
      };

      const handleOpen = () => finish();
      const handleError = () =>
        finish(new Error('中继加密 WebSocket 建连失败，请检查网络连接或中继服务状态'));
      const handleClose = (evt: unknown) => {
        const code =
          evt && typeof evt === 'object' && 'code' in evt ? (evt as { code?: unknown }).code : '';
        finish(new Error(`中继加密 WebSocket 在建连完成前已关闭（code=${String(code)}）`));
      };

      const timer = setTimeout(() => {
        finish(new Error(`中继加密 WebSocket 连接超时（>${timeoutMs}ms）`));
      }, timeoutMs);

      ws.addEventListener('open', handleOpen);
      ws.addEventListener('error', handleError);
      ws.addEventListener('close', handleClose);

      if (ws.readyState === WS_READY_STATE_OPEN) {
        finish();
      }
    });

    return new BrowserWebSocketBinaryTransport(ws);
  }

  /** 发送单条 WebSocket Binary 帧（内部串行化保序，并对 `bufferedAmount > 512 KiB` 施加水位背压，防止发送缓冲膨胀或并发乱序，BUG 0184）。 */
  public sendFrame(frame: Uint8Array): Promise<void> {
    const snapshot = new Uint8Array(frame);
    const task = this.sendChain.then(async () => {
      if (this.fatalError) {
        throw this.fatalError;
      }
      if (this.closed || this.ws.readyState !== WS_READY_STATE_OPEN) {
        throw new Error('中继加密 WebSocket 已关闭，无法发送密文帧');
      }
      if (
        typeof this.ws.bufferedAmount === 'number' &&
        this.ws.bufferedAmount > BROWSER_WS_HIGH_WATER_BYTES
      ) {
        await this.waitForSendBufferDrain();
        if (this.fatalError) {
          throw this.fatalError;
        }
        if (this.closed || this.ws.readyState !== WS_READY_STATE_OPEN) {
          throw new Error('中继加密 WebSocket 已关闭，无法发送密文帧');
        }
      }
      this.ws.send(snapshot);
    });
    this.sendChain = task.catch(() => undefined);
    return task;
  }

  private async waitForSendBufferDrain(): Promise<void> {
    const deadline = Date.now() + BROWSER_WS_DRAIN_MAX_WAIT_MS;
    while (
      !this.closed &&
      !this.fatalError &&
      this.ws.readyState === WS_READY_STATE_OPEN &&
      typeof this.ws.bufferedAmount === 'number' &&
      this.ws.bufferedAmount > BROWSER_WS_LOW_WATER_BYTES
    ) {
      if (Date.now() >= deadline) {
        const stallErr = new Error(
          `中继加密 WebSocket 发送缓冲排空超时（>${BROWSER_WS_DRAIN_MAX_WAIT_MS}ms），底层连接已失联`,
        );
        this.failTransport(stallErr);
        throw stallErr;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, BROWSER_WS_DRAIN_POLL_MS));
    }
  }

  /** 按严格到达顺序读取下一条 WebSocket Binary 帧；对端正常关闭时返回 `null`。 */
  public recvFrame(): Promise<Uint8Array | null> {
    if (this.frameQueue.length > 0) {
      return Promise.resolve(this.frameQueue.shift()!);
    }
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }
    if (this.closed) {
      return Promise.resolve(null);
    }
    return new Promise<Uint8Array | null>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  /** 幂等关闭底层 WebSocket 并唤醒所有等待中的接收者。 */
  public close(reason?: string): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.detachListeners();
    try {
      if (
        this.ws.readyState === WS_READY_STATE_CONNECTING ||
        this.ws.readyState === WS_READY_STATE_OPEN
      ) {
        this.ws.close(1000, reason?.slice(0, 80) || 'normal_closure');
      }
    } catch {
      // 忽略关闭状态异常
    }
    const pending = this.waiters.splice(0, this.waiters.length);
    for (const waiter of pending) {
      waiter.resolve(null);
    }
  }

  private detachListeners(): void {
    this.ws.removeEventListener('message', this.onMessage);
    this.ws.removeEventListener('close', this.onClose);
    this.ws.removeEventListener('error', this.onError);
  }

  private readonly onMessage = (evt: unknown): void => {
    const data =
      evt && typeof evt === 'object' && 'data' in evt ? (evt as { data?: unknown }).data : undefined;

    this.decodeChain = this.decodeChain
      .then(async () => {
        if (this.closed) {
          return;
        }
        const bytes = await extractBinaryMessage(data);
        if (!bytes) {
          return;
        }
        const waiter = this.waiters.shift();
        if (waiter) {
          waiter.resolve(bytes);
        } else {
          this.frameQueue.push(bytes);
        }
      })
      .catch((err) => {
        this.failTransport(err instanceof Error ? err : new Error(String(err)));
      });
  };

  private readonly onClose = (): void => {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.detachListeners();
    void this.decodeChain.finally(() => {
      const pending = this.waiters.splice(0, this.waiters.length);
      for (const waiter of pending) {
        waiter.resolve(null);
      }
    });
  };

  private readonly onError = (): void => {
    this.failTransport(new Error('中继加密 WebSocket 发生传输错误'));
  };

  private failTransport(err: Error): void {
    if (!this.fatalError) {
      this.fatalError = err;
    }
    this.closed = true;
    this.detachListeners();
    const pending = this.waiters.splice(0, this.waiters.length);
    for (const waiter of pending) {
      waiter.reject(this.fatalError);
    }
  }
}

// ==============================
// 导出浏览器隧道会话建立与 fetchImpl 构造器
// ==============================

/**
 * 依据归一化后的 Hub 地址、中继相对路径与一次性票据构造数据面 WSS URL。
 *
 * @param normalizedHubUrl - 归一化后的 VerdorHub 基础地址（`https://` 或 `http://`）
 * @param relayWsPath - 中继 WebSocket 相对路径（如 `/bridge/v1/relay/client`）
 * @param clientTicket - `OpenRelaySession` 返回的一次性票据
 * @returns 完整 `wss://` 或 `ws://` 连接 URL
 */
export function buildBrowserRelayWsUrl(
  normalizedHubUrl: string,
  relayWsPath: string,
  clientTicket: string,
): string {
  const parsed = new URL(normalizedHubUrl);
  const wsProtocol =
    parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 'wss:' : 'ws:';
  const cleanPath = relayWsPath.startsWith('/') ? relayWsPath : `/${relayWsPath}`;
  const target = new URL(`${wsProtocol}//${parsed.host}${cleanPath}`);
  target.searchParams.set('ticket', clientTicket);
  return target.toString();
}

/**
 * 在浏览器内建立完整的 `WSS → Noise NK → YamuxClient` 端到端加密隧道会话并返回对应的 `fetch` 适配器。
 *
 * @param options - 中继 WSS 地址、目标守护进程 32 字节静态公钥与生命周期回调
 * @returns 已就绪的 {@link BrowserHubRelaySession}
 */
export async function openBrowserHubRelaySession(
  options: OpenBrowserHubRelaySessionOptions,
): Promise<BrowserHubRelaySession> {
  const timeoutMs = options.connectTimeoutMs ?? DEFAULT_BROWSER_RELAY_CONNECT_TIMEOUT_MS;
  const transport = options.createBinaryTransport
    ? await options.createBinaryTransport(options.wsUrl, timeoutMs)
    : await BrowserWebSocketBinaryTransport.connect(
        options.wsUrl,
        timeoutMs,
        options.webSocketFactory,
      );

  let noiseSession: NoiseNKSession;
  try {
    noiseSession = await NoiseNKInitiator.handshake(transport, options.remoteStaticPubKey);
  } catch (err) {
    await transport.close('noise_handshake_failed');
    throw err;
  }

  let closed = false;
  let disconnectNotified = false;
  const notifyDisconnect = (err?: Error) => {
    if (disconnectNotified) {
      return;
    }
    disconnectNotified = true;
    closed = true;
    options.onDisconnect?.(err);
  };

  const yamux = new YamuxClient(noiseSession, {
    ...options.yamuxOptions,
    onClose: (err) => {
      options.yamuxOptions?.onClose?.(err);
      notifyDisconnect(err);
    },
  });

  const relayFetch = createHubRelayFetch(yamux);

  return {
    yamux,
    noiseSession,
    fetch: relayFetch,
    get closed() {
      return closed || yamux.closed;
    },
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      try {
        await yamux.close(YamuxGoAwayCode.Normal);
      } catch {
        // 忽略底层断链导致的关闭错误
      }
      try {
        await noiseSession.close('browser_relay_closed');
      } catch {
        // 忽略重复关闭
      }
    },
  };
}

/**
 * 将已建立的 {@link YamuxClient} 封装为符合 WHATWG Fetch 契约的 HTTP/1.1 传输函数。
 *
 * @remarks
 * - 每次 `fetch(input, init)` 独占开启一条新的 `yamux` 逻辑流，序列化精简 HTTP/1.1 请求并发送；
 * - 响应体按 `Transfer-Encoding: chunked`、`Content-Length` 或连接关闭（EOF）三种模式实时流式解帧，
 *   以标准 `ReadableStream<Uint8Array>` 构造 `Response` 返回，首帧即刻送达调用方；
 * - 若调用方通过 `init.signal` 中止请求或取消 `Response.body` 读取，立即向对应逻辑流发送 `yamux` `RST`
 *   通知远端 `VerdorDaemon` 取消下游业务上下文，且绝不干扰同一隧道上其他并发流。
 *
 * @param yamuxSession - 已握手的 `YamuxClient` 会话实例
 * @returns 可直接注入 `WebConnectAdapter` 的标准 `fetch` 函数
 */
export function createHubRelayFetch(yamuxSession: YamuxClient): typeof globalThis.fetch {
  const relayFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const reqInfo = await normalizeFetchInput(input, init);
    const { signal } = reqInfo;

    if (signal?.aborted) {
      throw createAbortError(signal.reason);
    }

    let stream: YamuxStream;
    try {
      stream = await yamuxSession.openStream();
    } catch (openErr) {
      if (openErr && typeof openErr === 'object') {
        (openErr as { relayPreSend?: boolean }).relayPreSend = true;
      }
      throw openErr;
    }
    let aborted = false;
    let streamCompleted = false;

    const onAbort = () => {
      aborted = true;
      void stream.reset();
    };
    const detachAbort = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    if (signal) {
      if (signal.aborted) {
        await stream.reset();
        throw createAbortError(signal.reason);
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const requestBytes = encodeHttp1Request(
        reqInfo.method,
        reqInfo.requestTarget,
        reqInfo.headers,
        reqInfo.body,
      );
      await stream.write(requestBytes);

      // 读取并解析 HTTP/1.1 响应状态行与响应头（保留写端开启，避免 Go net/http 误判客户端已断开）
      const parsedHead = await readHttp1ResponseHead(stream);

      if (aborted || signal?.aborted) {
        detachAbort();
        await stream.reset();
        throw createAbortError(signal?.reason);
      }

      const status = parsedHead.status;
      const statusText = parsedHead.statusText;
      const headers = parsedHead.headers;

      // 无正文的响应状态或 HEAD 请求直接收尾并释放写端
      if (reqInfo.method === 'HEAD' || status === 204 || status === 304) {
        streamCompleted = true;
        detachAbort();
        void stream.closeWrite().catch(() => undefined);
        return new Response(null, { status, statusText, headers });
      }

      const bodyStream = createHttp1ResponseBodyStream({
        stream,
        initialRemainder: parsedHead.remainder,
        headers,
        signal,
        isAborted: () => aborted || Boolean(signal?.aborted),
        onComplete: () => {
          streamCompleted = true;
          detachAbort();
          void stream.closeWrite().catch(() => undefined);
        },
        onCancelOrError: () => {
          detachAbort();
          if (!streamCompleted) {
            void stream.reset();
          }
        },
      });

      return new Response(bodyStream, {
        status,
        statusText,
        headers,
      });
    } catch (err) {
      detachAbort();
      if (!streamCompleted) {
        await stream.reset();
      }
      if (aborted || signal?.aborted) {
        throw createAbortError(signal?.reason);
      }
      throw err;
    }
  };

  return relayFetch as typeof globalThis.fetch;
}

// ==============================
// 私有 HTTP/1.1 请求编码与流式响应解析辅助
// ==============================

const WS_READY_STATE_CONNECTING = 0;
const WS_READY_STATE_OPEN = 1;
const BROWSER_WS_HIGH_WATER_BYTES = 512 * 1024;
const BROWSER_WS_LOW_WATER_BYTES = 256 * 1024;
const BROWSER_WS_DRAIN_POLL_MS = 8;
const BROWSER_WS_DRAIN_MAX_WAIT_MS = 30_000;
const UTF8_ENCODER = new TextEncoder();
const ASCII_DECODER = new TextDecoder('latin1');

interface NormalizedFetchInput {
  method: string;
  requestTarget: string;
  headers: Headers;
  body: Uint8Array;
  signal?: AbortSignal | null;
}

async function normalizeFetchInput(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<NormalizedFetchInput> {
  const isRequest = typeof Request !== 'undefined' && input instanceof Request;
  const rawUrl = isRequest ? input.url : input instanceof URL ? input.toString() : String(input);
  const parsedUrl = new URL(rawUrl, HUB_RELAY_VIRTUAL_BASE_URL);
  const requestTarget = `${parsedUrl.pathname || '/'}${parsedUrl.search || ''}`;

  const method = (init?.method ?? (isRequest ? input.method : 'GET')).trim().toUpperCase() || 'GET';
  const headers = new Headers(isRequest ? input.headers : undefined);
  if (init?.headers) {
    const override = new Headers(init.headers);
    override.forEach((value, key) => {
      headers.set(key, value);
    });
  }

  let body: Uint8Array;
  if (init?.body !== undefined) {
    body = await readBodyInitBytes(init.body);
  } else if (isRequest && method !== 'GET' && method !== 'HEAD') {
    const ab = await input.arrayBuffer();
    body = new Uint8Array(ab);
  } else {
    body = new Uint8Array(0);
  }

  const signal = init?.signal !== undefined ? init.signal : isRequest ? input.signal : undefined;
  return { method, requestTarget, headers, body, signal };
}

async function readBodyInitBytes(body: BodyInit | null): Promise<Uint8Array> {
  if (body == null) {
    return new Uint8Array(0);
  }
  if (typeof body === 'string') {
    return UTF8_ENCODER.encode(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body);
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return UTF8_ENCODER.encode(body.toString());
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer());
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value instanceof Uint8Array) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    return concatUint8Arrays(chunks, total);
  }
  return UTF8_ENCODER.encode(String(body));
}

function encodeHttp1Request(
  method: string,
  requestTarget: string,
  headers: Headers,
  body: Uint8Array,
): Uint8Array {
  const safeMethod = sanitizeHeaderValue(method) || 'POST';
  const safeTarget = sanitizeHeaderValue(requestTarget) || '/';
  const hostValue = sanitizeHeaderValue(headers.get('host') || HUB_RELAY_VIRTUAL_HOST);

  const lines: string[] = [
    `${safeMethod} ${safeTarget} HTTP/1.1`,
    `Host: ${hostValue}`,
    'Connection: close',
    `Content-Length: ${body.byteLength}`,
  ];

  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'connection' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding'
    ) {
      return;
    }
    const cleanName = sanitizeHeaderName(name);
    if (!cleanName) {
      return;
    }
    lines.push(`${cleanName}: ${sanitizeHeaderValue(value)}`);
  });

  const headBytes = UTF8_ENCODER.encode(`${lines.join('\r\n')}\r\n\r\n`);
  if (body.byteLength === 0) {
    return headBytes;
  }
  const combined = new Uint8Array(headBytes.byteLength + body.byteLength);
  combined.set(headBytes, 0);
  combined.set(body, headBytes.byteLength);
  return combined;
}

interface ParsedHttp1Head {
  status: number;
  statusText: string;
  headers: Headers;
  remainder: Uint8Array;
}

async function readHttp1ResponseHead(stream: YamuxStream): Promise<ParsedHttp1Head> {
  let buffer: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

  while (true) {
    const sepIdx = findHeaderEnd(buffer);
    if (sepIdx >= 0) {
      const headText = ASCII_DECODER.decode(buffer.subarray(0, sepIdx));
      const remainder = buffer.slice(sepIdx + 4);
      return parseHttp1HeadText(headText, remainder);
    }

    if (buffer.byteLength > MAX_RESPONSE_HEADER_BYTES) {
      throw new Error('HTTP/1.1 响应头超出最大允许长度（64 KiB）');
    }

    const chunk = await stream.read();
    if (chunk === null) {
      throw new Error('HTTP/1.1 响应在头部结束前意外断开（EOF）');
    }
    buffer = appendBytes(buffer, chunk);
  }
}

function parseHttp1HeadText(headText: string, remainder: Uint8Array): ParsedHttp1Head {
  const lines = headText.split('\r\n');
  const statusLine = lines[0] ?? '';
  const match = /^HTTP\/1\.[01]\s+(\d{3})(?:\s+(.*))?$/i.exec(statusLine);
  if (!match) {
    throw new Error(`无法解析 HTTP/1.1 响应状态行：${statusLine.slice(0, 80)}`);
  }

  const status = Number(match[1]);
  const statusText = match[2] ?? '';
  const headers = new Headers();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    if (key) {
      headers.append(key, val);
    }
  }

  return { status, statusText, headers, remainder };
}

interface ResponseBodyStreamParams {
  stream: YamuxStream;
  initialRemainder: Uint8Array;
  headers: Headers;
  signal?: AbortSignal | null;
  isAborted: () => boolean;
  onComplete: () => void;
  onCancelOrError: () => void;
}

function createHttp1ResponseBodyStream(
  params: ResponseBodyStreamParams,
): ReadableStream<Uint8Array> {
  const transferEncoding = (params.headers.get('transfer-encoding') ?? '').toLowerCase();
  const isChunked = transferEncoding.split(',').some((part) => part.trim() === 'chunked');
  const rawContentLength = params.headers.get('content-length');
  const contentLength =
    !isChunked && rawContentLength !== null && /^\d+$/.test(rawContentLength.trim())
      ? Number(rawContentLength.trim())
      : null;

  let pendingInitial: Uint8Array | null =
    params.initialRemainder.byteLength > 0 ? params.initialRemainder : null;
  let finished = false;

  const finishClean = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (finished) {
      return;
    }
    finished = true;
    params.onComplete();
    controller.close();
  };

  const failStream = (controller: ReadableStreamDefaultController<Uint8Array>, err: unknown) => {
    if (finished) {
      return;
    }
    finished = true;
    params.onCancelOrError();
    controller.error(
      params.isAborted()
        ? createAbortError(params.signal?.reason)
        : err instanceof Error
          ? err
          : new Error(String(err)),
    );
  };

  const readNextRawChunk = async (): Promise<Uint8Array | null> => {
    if (pendingInitial) {
      const first = pendingInitial;
      pendingInitial = null;
      return first;
    }
    return params.stream.read();
  };

  if (isChunked) {
    const decoder = new ChunkedBodyDecoder();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          while (!finished) {
            if (params.isAborted()) {
              failStream(controller, createAbortError(params.signal?.reason));
              return;
            }
            const raw = await readNextRawChunk();
            if (raw === null) {
              if (decoder.done) {
                finishClean(controller);
              } else {
                failStream(controller, new Error('HTTP/1.1 Chunked 响应在结束块到达前意外断开'));
              }
              return;
            }
            const pieces = decoder.push(raw);
            let emitted = false;
            for (const piece of pieces) {
              if (piece.byteLength > 0) {
                controller.enqueue(piece);
                emitted = true;
              }
            }
            if (decoder.done) {
              finishClean(controller);
              return;
            }
            if (emitted) {
              return;
            }
          }
        } catch (err) {
          failStream(controller, err);
        }
      },
      cancel() {
        if (!finished) {
          finished = true;
          params.onCancelOrError();
        }
      },
    });
  }

  if (contentLength !== null) {
    let remaining = contentLength;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          if (remaining <= 0) {
            finishClean(controller);
            return;
          }
          while (!finished) {
            if (params.isAborted()) {
              failStream(controller, createAbortError(params.signal?.reason));
              return;
            }
            const raw = await readNextRawChunk();
            if (raw === null) {
              if (remaining <= 0) {
                finishClean(controller);
              } else {
                failStream(
                  controller,
                  new Error(`HTTP/1.1 响应正文提前结束（仍缺少 ${remaining} 字节）`),
                );
              }
              return;
            }
            if (raw.byteLength === 0) {
              continue;
            }
            if (raw.byteLength <= remaining) {
              remaining -= raw.byteLength;
              controller.enqueue(raw);
            } else {
              const slice = raw.slice(0, remaining);
              remaining = 0;
              controller.enqueue(slice);
            }
            if (remaining <= 0) {
              finishClean(controller);
            }
            return;
          }
        } catch (err) {
          failStream(controller, err);
        }
      },
      cancel() {
        if (!finished) {
          finished = true;
          params.onCancelOrError();
        }
      },
    });
  }

  // Close-delimited（无 Content-Length 且非 chunked）：读取直至服务端关闭流
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!finished) {
          if (params.isAborted()) {
            failStream(controller, createAbortError(params.signal?.reason));
            return;
          }
          const raw = await readNextRawChunk();
          if (raw === null) {
            finishClean(controller);
            return;
          }
          if (raw.byteLength > 0) {
            controller.enqueue(raw);
            return;
          }
        }
      } catch (err) {
        failStream(controller, err);
      }
    },
    cancel() {
      if (!finished) {
        finished = true;
        params.onCancelOrError();
      }
    },
  });
}

/**
 * 增量 HTTP/1.1 `Transfer-Encoding: chunked` 解码状态机。
 *
 * @remarks
 * 支持任意字节级拆分（包括十六进制长度行、`CRLF` 分隔符与 `0\r\n\r\n` 终止块跨分片），
 * 在每个数据块字节到达时立即输出分片而不等待整块或整包结束，保障长流零额外延迟。
 */
class ChunkedBodyDecoder {
  private state: 'size_line' | 'chunk_data' | 'chunk_crlf' | 'trailer' | 'done' = 'size_line';
  private pending: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  private remainingChunkBytes = 0;

  get done(): boolean {
    return this.state === 'done';
  }

  push(input: Uint8Array): Uint8Array[] {
    if (this.state === 'done' || input.byteLength === 0) {
      return [];
    }

    const out: Uint8Array[] = [];
    this.pending = this.pending.byteLength > 0 ? appendBytes(this.pending, input) : input;

    while (this.pending.byteLength > 0 && this.state !== 'done') {
      if (this.state === 'size_line') {
        const crlfIdx = findCrlf(this.pending);
        if (crlfIdx < 0) {
          if (this.pending.byteLength > 4096) {
            throw new Error('HTTP/1.1 Chunked 块长度行过长');
          }
          break;
        }
        const rawLine = ASCII_DECODER.decode(this.pending.subarray(0, crlfIdx));
        this.pending = this.pending.subarray(crlfIdx + 2);

        const semiIdx = rawLine.indexOf(';');
        const hexStr = (semiIdx >= 0 ? rawLine.slice(0, semiIdx) : rawLine).trim();
        if (!/^[0-9a-fA-F]+$/.test(hexStr)) {
          throw new Error(`HTTP/1.1 Chunked 块长度非法：${hexStr.slice(0, 32)}`);
        }
        const chunkSize = Number.parseInt(hexStr, 16);
        if (!Number.isSafeInteger(chunkSize) || chunkSize < 0) {
          throw new Error(`HTTP/1.1 Chunked 块长度越界：${hexStr.slice(0, 32)}`);
        }
        if (chunkSize === 0) {
          this.state = 'trailer';
        } else {
          this.remainingChunkBytes = chunkSize;
          this.state = 'chunk_data';
        }
        continue;
      }

      if (this.state === 'chunk_data') {
        const take = Math.min(this.pending.byteLength, this.remainingChunkBytes);
        if (take > 0) {
          out.push(this.pending.slice(0, take));
          this.pending = this.pending.subarray(take);
          this.remainingChunkBytes -= take;
        }
        if (this.remainingChunkBytes === 0) {
          this.state = 'chunk_crlf';
        }
        continue;
      }

      if (this.state === 'chunk_crlf') {
        if (this.pending.byteLength < 2) {
          break;
        }
        if (this.pending[0] !== 0x0d || this.pending[1] !== 0x0a) {
          throw new Error('HTTP/1.1 Chunked 数据块缺少结尾 CRLF 分隔符');
        }
        this.pending = this.pending.subarray(2);
        this.state = 'size_line';
        continue;
      }

      if (this.state === 'trailer') {
        // 紧跟 0\r\n 的空行即 \r\n，或读取至任意 trailer 行后的空行 \r\n
        const crlfIdx = findCrlf(this.pending);
        if (crlfIdx < 0) {
          if (this.pending.byteLength > MAX_RESPONSE_HEADER_BYTES) {
            throw new Error('HTTP/1.1 Chunked Trailer 区域过长');
          }
          break;
        }
        this.pending = this.pending.subarray(crlfIdx + 2);
        if (crlfIdx === 0) {
          this.state = 'done';
        }
      }
    }

    if (this.pending.byteLength > 0 && this.pending.byteOffset > 0) {
      // 避免长流持有大底层 ArrayBuffer 切片引用导致内存滞留
      this.pending = this.pending.slice();
    }

    return out;
  }
}

function findHeaderEnd(buf: Uint8Array): number {
  for (let i = 0; i + 3 < buf.byteLength; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a && buf[i + 2] === 0x0d && buf[i + 3] === 0x0a) {
      return i;
    }
  }
  return -1;
}

function findCrlf(buf: Uint8Array): number {
  for (let i = 0; i + 1 < buf.byteLength; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) {
      return i;
    }
  }
  return -1;
}

function appendBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) {
    return b;
  }
  if (b.byteLength === 0) {
    return a;
  }
  const merged = new Uint8Array(a.byteLength + b.byteLength);
  merged.set(a, 0);
  merged.set(b, a.byteLength);
  return merged;
}

function concatUint8Arrays(chunks: Uint8Array[], total: number): Uint8Array {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

function sanitizeHeaderName(raw: string): string {
  return raw.replace(/[^!#$%&'*+\-.^_`|~0-9A-Za-z]/g, '');
}

function sanitizeHeaderValue(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof DOMException === 'function') {
    return new DOMException(
      typeof reason === 'string' && reason ? reason : '请求已中止',
      'AbortError',
    );
  }
  const err = new Error(typeof reason === 'string' && reason ? reason : '请求已中止');
  err.name = 'AbortError';
  return err;
}

async function extractBinaryMessage(data: unknown): Promise<Uint8Array | null> {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  return null;
}
