/**
 * `[Main]` VerdorHub 零知识端到端中继（`WSS → Noise NK → yamux → 本机 0600 UDS / Named Pipe`）传输层实现。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`，
 * 直接复用 `src/shared/relay/` 中与 Go `VerdorDaemon` 及
 * Rust `VerdorCLI` 字节级互通的 {@link NoiseNKInitiator}、{@link YamuxClient} 与 {@link verifyTofuPubKey}：
 * 1. 先执行 TOFU 32 字节静态公钥校验（遇 {@link PubKeyMismatchError} 立即阻断，绝不建立隧道）；
 * 2. 通过 Node 22 / Electron 45 原生 `WebSocket` 接入 `{wsOrigin}{relayWsPath}?ticket={clientTicket}`；
 * 3. 在 1:1 WebSocket Binary 密文管道上完成 `Noise_NK_25519_ChaChaPoly_SHA256` 2 步握手并启动 `YamuxClient`；
 * 4. 在 `0700` 专用临时目录创建唯一随机名 `0600` UDS（Windows 为隔离 Named Pipe，**绝不监听 `0.0.0.0` 或 TCP 端口**），
 *    将每条入站 `@grpc/grpc-js` 本地连接 1:1 双向管道桥接至一条新的 `YamuxStream`（含完整背压、半关闭与断链清理）；
 * 5. 返回 `DialedTransport` 供 `GrpcClientPool` 零改动复用全套 `verdor.core.v1` gRPC 业务服务，并在 `cleanup()` 释放隧道与 `.sock` 文件。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import {
  base64ToBytes,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  NoiseNKInitiator,
  normalizeHubUrl,
  verifyTofuPubKey,
  YamuxClient,
  YamuxGoAwayCode,
  type BinaryTransport,
  type NoiseNKSession,
  type TofuStore,
  type YamuxClientOptions,
  type YamuxStream,
} from '../../shared/relay';
import type { HubZkRelayRemoteConfig } from '../../shared/types';
import {
  assertSocketPathWithinLimit,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
} from '../daemon/paths';
import type { HubRpcService } from '../rpc/services/hub.service';
import { createBaseChannelOptions, type DialedTransport } from './types';

// ==============================
// 导出常量、传输依赖与隧道句柄契约
// ==============================

/** 默认 WebSocket 建连与握手超时（15 秒）。 */
export const DEFAULT_HUB_RELAY_CONNECT_TIMEOUT_MS = 15_000;

/** 默认中继数据面 WebSocket 相对路径。 */
export const DEFAULT_HUB_RELAY_WS_PATH = '/bridge/v1/relay/client';

/**
 * 兼容标准 WHATWG `WebSocket`（Node 22+ / Electron 45 原生内置）的最小接口，便于测试注入。
 */
export interface WebSocketLike {
  readonly readyState: number;
  binaryType: string;
  send(data: Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

/** 构造中继数据面 WebSocket 实例的工厂函数签名。 */
export type WebSocketFactory = (url: string) => WebSocketLike;

/**
 * `[Main]` 拨号 VerdorHub E2EE 隧道时的可选外部协作依赖。
 */
export interface HubE2eeDialDeps {
  /** 可选主进程 Hub RPC 服务：当配置未自带一次性票据时自动调用 `openRelaySession`。 */
  readonly hubService?: HubRpcService;
  /** 可选本地 TOFU 公钥信任库；提供时会在 Noise 握手前强制执行 {@link verifyTofuPubKey}。 */
  readonly tofuStore?: TofuStore;
  /** 可选自定义 `BinaryTransport` 创建器（用于离线单元测试直接注入内存双工管道）。 */
  readonly createBinaryTransport?: (wsUrl: string, timeoutMs: number) => Promise<BinaryTransport>;
  /** 可选自定义 `WebSocket` 工厂函数（默认使用 Node 22 / Electron 原生 `globalThis.WebSocket`）。 */
  readonly webSocketFactory?: WebSocketFactory;
  /** 可选 Yamux 客户端参数覆盖（例如测试中调整保活间隔）。 */
  readonly yamuxOptions?: YamuxClientOptions;
  /** 可选本机 UDS 存放目录覆盖（必须为 `0700` 目录且确保路径 `< 100` UTF-8 字节）。 */
  readonly socketBaseDir?: string;
  /** 连接与握手超时毫秒数，默认 {@link DEFAULT_HUB_RELAY_CONNECT_TIMEOUT_MS}。 */
  readonly connectTimeoutMs?: number;
  /** 当底层 Yamux 隧道意外断开时触发的可选回调。 */
  readonly onTunnelClosed?: (error?: Error) => void;
}

/**
 * `[Main]` 已建立的 VerdorHub E2EE 隧道运行期句柄契约。
 */
export interface HubE2eeTransportHandle {
  /** 目标远端守护进程节点 ID。 */
  readonly nodeId: string;
  /** 归一化后的 VerdorHub 服务地址。 */
  readonly hubUrl: string;
  /** 已校验通过的目标节点 8 位公钥短指纹（`XXXX-XXXX`）。 */
  readonly pubKeyFingerprint: string;
  /** 本地暴露给 `@grpc/grpc-js` 拨号的 `0600` UDS 路径或 Windows Named Pipe 路径。 */
  readonly localBridgeSocketPath: string;
  /** 关闭 E2EE 隧道（发 `GoAway`、关 WSS、停本地监听并 `unlink` 套接字文件）。 */
  close(): Promise<void>;
}

// ==============================
// 导出 WebSocket BinaryTransport 适配器
// ==============================

/**
 * `[Main]` 将 Node 22 / Electron 原生 `WebSocket` 封装为 `src/shared/relay` {@link BinaryTransport}。
 *
 * @remarks
 * 严格保持 1:1 WebSocket Binary 帧边界与严格到达顺序，避免并发转换导致 Noise Nonce 错位。
 */
export class WebSocketBinaryTransport implements BinaryTransport {
  private readonly ws: WebSocketLike;
  private readonly frameQueue: Uint8Array[] = [];
  private readonly waiters: Array<{
    resolve: (frame: Uint8Array | null) => void;
    reject: (err: Error) => void;
  }> = [];
  private closed = false;
  private fatalError: Error | null = null;
  private decodeChain: Promise<void> = Promise.resolve();

  private constructor(ws: WebSocketLike) {
    this.ws = ws;
    this.ws.addEventListener('message', this.onMessage);
    this.ws.addEventListener('close', this.onClose);
    this.ws.addEventListener('error', this.onError);
  }

  /**
   * 拨号目标中继 WSS URL 并等待 `open` 事件就绪后返回 {@link WebSocketBinaryTransport}。
   *
   * @param wsUrl - 完整中继 WebSocket URL（含一次性 `ticket` 查询参数）
   * @param timeoutMs - 等待建连打开的超时毫秒数
   * @param factory - 可选自定义 `WebSocket` 构造器
   */
  public static async connect(
    wsUrl: string,
    timeoutMs = DEFAULT_HUB_RELAY_CONNECT_TIMEOUT_MS,
    factory?: WebSocketFactory,
  ): Promise<WebSocketBinaryTransport> {
    const createWs: WebSocketFactory =
      factory ??
      ((url) => {
        const GlobalWs = globalThis.WebSocket as unknown as
          | (new (url: string) => WebSocketLike)
          | undefined;
        if (typeof GlobalWs !== 'function') {
          throw new Error('当前运行时缺少原生 WebSocket 支持，无法建立 VerdorHub 中继连接');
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
        finish(new Error('VerdorHub 中继 WebSocket 建连失败（请检查网络、证书或一次性票据有效性）'));
      const handleClose = (evt: unknown) => {
        const code =
          evt && typeof evt === 'object' && 'code' in evt ? (evt as { code?: unknown }).code : '';
        finish(new Error(`VerdorHub 中继 WebSocket 在握手打开前关闭（code=${String(code)}）`));
      };

      const timer = setTimeout(() => {
        finish(new Error(`VerdorHub 中继 WebSocket 连接超时（>${timeoutMs}ms）`));
      }, timeoutMs);

      ws.addEventListener('open', handleOpen);
      ws.addEventListener('error', handleError);
      ws.addEventListener('close', handleClose);

      // 若工厂返回已处于 OPEN 状态的 mock socket，立即完成
      if (ws.readyState === WS_READY_STATE_OPEN) {
        finish();
      }
    });

    return new WebSocketBinaryTransport(ws);
  }

  /** 发送单条 WebSocket Binary 帧。 */
  public async sendFrame(frame: Uint8Array): Promise<void> {
    if (this.fatalError) {
      throw this.fatalError;
    }
    if (this.closed || this.ws.readyState !== WS_READY_STATE_OPEN) {
      throw new Error('VerdorHub 中继 WebSocket 已关闭，无法发送密文帧');
    }
    this.ws.send(frame);
  }

  /** 按严格到达顺序读取下一条 WebSocket Binary 帧；对端关闭时返回 `null`。 */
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

  /** 幂等关闭 WebSocket 并唤醒全部等待中的接收者。 */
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
      // 忽略已关闭状态下的关闭异常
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

    // 串行化帧解码，保证即使遇到 Blob 异步读取也严格维持入站帧序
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
    // 等待已入队的 decodeChain 交付完最后一个消息后再返回 EOF
    void this.decodeChain.finally(() => {
      const pending = this.waiters.splice(0, this.waiters.length);
      for (const waiter of pending) {
        waiter.resolve(null);
      }
    });
  };

  private readonly onError = (): void => {
    this.failTransport(new Error('VerdorHub 中继 WebSocket 发生传输错误'));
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
// 导出本地 UDS 桥接隧道与孤儿套接字清扫
// ==============================

/**
 * `[Main]` 管理单条已握手的 `Noise NK + Yamux` 加密隧道及其本机 `0600` UDS / Named Pipe 桥接监听。
 */
export class HubE2eeTunnel implements HubE2eeTransportHandle {
  public readonly nodeId: string;
  public readonly hubUrl: string;
  public readonly pubKeyFingerprint: string;
  public readonly localBridgeSocketPath: string;

  private readonly server: net.Server;
  private readonly yamux: YamuxClient;
  private readonly noiseSession: NoiseNKSession;
  private readonly activeSockets = new Set<net.Socket>();
  private closed = false;

  private constructor(params: {
    nodeId: string;
    hubUrl: string;
    pubKeyFingerprint: string;
    localBridgeSocketPath: string;
    server: net.Server;
    yamux: YamuxClient;
    noiseSession: NoiseNKSession;
  }) {
    this.nodeId = params.nodeId;
    this.hubUrl = params.hubUrl;
    this.pubKeyFingerprint = params.pubKeyFingerprint;
    this.localBridgeSocketPath = params.localBridgeSocketPath;
    this.server = params.server;
    this.yamux = params.yamux;
    this.noiseSession = params.noiseSession;
  }

  /**
   * 在已建立的 {@link NoiseNKSession} 上启动 {@link YamuxClient} 与本机 `0600` UDS / Named Pipe 桥接服务。
   */
  public static async createFromNoiseSession(params: {
    nodeId: string;
    hubUrl: string;
    pubKeyFingerprint: string;
    noiseSession: NoiseNKSession;
    yamuxOptions?: YamuxClientOptions;
    socketBaseDir?: string;
    onTunnelClosed?: (error?: Error) => void;
  }): Promise<HubE2eeTunnel> {
    const localBridgeSocketPath = allocateBridgeSocketPath(params.socketBaseDir);
    let tunnelRef: HubE2eeTunnel | null = null;

    const yamux = new YamuxClient(params.noiseSession, {
      ...params.yamuxOptions,
      onClose: (err) => {
        params.yamuxOptions?.onClose?.(err);
        params.onTunnelClosed?.(err);
        if (tunnelRef) {
          void tunnelRef.close();
        }
      },
    });

    const server = net.createServer((socket) => {
      if (!tunnelRef || tunnelRef.closed) {
        socket.destroy();
        return;
      }
      tunnelRef.handleLocalConnection(socket);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(localBridgeSocketPath);
      });

      // 非 Windows 平台立即收紧本地桥接套接字文件权限为 0600，杜绝同机他用户连接窃听
      if (process.platform !== 'win32') {
        fs.chmodSync(localBridgeSocketPath, 0o600);
      }

      tunnelRef = new HubE2eeTunnel({
        nodeId: params.nodeId,
        hubUrl: params.hubUrl,
        pubKeyFingerprint: params.pubKeyFingerprint,
        localBridgeSocketPath,
        server,
        yamux,
        noiseSession: params.noiseSession,
      });
      return tunnelRef;
    } catch (err) {
      try {
        server.close();
      } catch {
        // 忽略启动失败回滚异常
      }
      unlinkSocketIfPosix(localBridgeSocketPath);
      await yamux.close(YamuxGoAwayCode.InternalError).catch(() => undefined);
      throw err;
    }
  }

  /**
   * 幂等关闭隧道：断开所有本地桥接 socket、关闭本地监听、发送 Yamux `GoAway`、
   * 销毁 Noise 会话密钥并 `unlink` 本地 `.sock` 文件。
   */
  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;

    for (const sock of this.activeSockets) {
      try {
        sock.destroy();
      } catch {
        // 忽略单条连接销毁异常
      }
    }
    this.activeSockets.clear();

    await new Promise<void>((resolve) => {
      try {
        this.server.close(() => resolve());
      } catch {
        resolve();
      }
    });

    try {
      await this.yamux.close(YamuxGoAwayCode.Normal);
    } catch {
      // 忽略底层连接已断开导致的关闭错误
    }
    try {
      await this.noiseSession.close('tunnel_closed');
    } catch {
      // 忽略重复关闭异常
    }

    unlinkSocketIfPosix(this.localBridgeSocketPath);
  }

  private handleLocalConnection(socket: net.Socket): void {
    // 在 yamux openStream 就绪前暂停读取，避免丢失 gRPC HTTP/2 Client Preface 首字节
    socket.pause();
    this.activeSockets.add(socket);

    socket.once('close', () => {
      this.activeSockets.delete(socket);
    });

    void this.yamux
      .openStream()
      .then((stream) => {
        if (this.closed || socket.destroyed) {
          void stream.reset();
          socket.destroy();
          return;
        }
        bridgeLocalSocketAndYamuxStream(socket, stream);
      })
      .catch(() => {
        socket.destroy();
      });
  }
}

/**
 * `[Main]` 拨号 Tier-5 VerdorHub 零知识 `WSS → Noise NK → yamux → 本机 0600 UDS` 隧道，
 * 并返回可直接注入 `GrpcClientPool` 的 {@link DialedTransport}。
 *
 * @remarks
 * - 若 `config` 未自带 `relayToken` / `daemonStaticPubKey`，会通过 `deps.hubService.openRelaySession` 自动申请；
 * - 若提供了 `deps.tofuStore`，在发起 Noise 握手前强制执行 {@link verifyTofuPubKey}，遇公钥变更立即抛出
 *   {@link PubKeyMismatchError} 阻断；
 * - 返回的 {@link DialedTransport.cleanup} 绑定 {@link HubE2eeTunnel.close}，确保断连、切节点或退出时
 *   自动发 `GoAway`、关 WSS 并删除 `.sock` 文件。
 *
 * @param config - Hub 中继远端连接配置
 * @param deps - 可选 Hub RPC 服务、TOFU 信任库及测试注入工厂
 * @returns 已就绪的本地 UDS / Named Pipe gRPC 传输描述符
 */
export async function dialHubE2eeTransport(
  config: HubZkRelayRemoteConfig,
  deps: HubE2eeDialDeps = {},
): Promise<DialedTransport> {
  const daemonId = config.nodeId?.trim();
  if (!daemonId) {
    throw new Error('VerdorHub 中继连接缺少目标设备 ID（nodeId）');
  }

  let normalizedHubUrl = config.hubUrl?.trim() ? normalizeHubUrl(config.hubUrl) : '';
  let clientTicket = config.relayToken?.trim() ?? '';
  let relayWsPath = config.relayWsPath?.trim() || DEFAULT_HUB_RELAY_WS_PATH;
  let daemonPubKeyBytes: Uint8Array | null = null;

  if (config.daemonStaticPubKey?.trim()) {
    daemonPubKeyBytes = decodeDaemonStaticPubKey(config.daemonStaticPubKey.trim());
  }

  // 若未预携带完整一次性票据与目标公钥，自动经已登录 HubRpcService 申请 OpenRelaySession
  if (!clientTicket || !daemonPubKeyBytes) {
    if (!deps.hubService) {
      throw new Error(
        'VerdorHub 中继连接缺少一次性会话票据或目标节点静态公钥，请先登录 VerdorHub 账号后发起连接',
      );
    }
    const ticket = await deps.hubService.openRelaySession(daemonId);
    normalizedHubUrl = ticket.hubUrl;
    clientTicket = ticket.clientTicket;
    daemonPubKeyBytes = ticket.daemonStaticPubKeyBytes;
    relayWsPath = ticket.relayWsPath || DEFAULT_HUB_RELAY_WS_PATH;
  }

  if (!normalizedHubUrl) {
    throw new Error('VerdorHub 中继连接缺少有效的 Hub 服务地址');
  }

  const pubKeyFingerprint = formatPubKeyFingerprint(daemonPubKeyBytes);

  // 1. 先执行 TOFU 静态公钥钉扎校验：公钥不匹配立即抛 PubKeyMismatchError 阻断，绝不发握手包
  if (deps.tofuStore) {
    await verifyTofuPubKey(deps.tofuStore, normalizedHubUrl, daemonId, daemonPubKeyBytes);
  }

  // 2. 构造中继数据面 WSS URL 并建立 BinaryTransport
  const wsUrl = buildRelayClientWsUrl(normalizedHubUrl, relayWsPath, clientTicket);
  const timeoutMs = deps.connectTimeoutMs ?? DEFAULT_HUB_RELAY_CONNECT_TIMEOUT_MS;
  const binaryTransport = deps.createBinaryTransport
    ? await deps.createBinaryTransport(wsUrl, timeoutMs)
    : await WebSocketBinaryTransport.connect(wsUrl, timeoutMs, deps.webSocketFactory);

  // 3. 在 1:1 密文通道上执行 Noise_NK_25519_ChaChaPoly_SHA256 2 步握手
  let noiseSession: NoiseNKSession;
  try {
    noiseSession = await NoiseNKInitiator.handshake(binaryTransport, daemonPubKeyBytes);
  } catch (err) {
    await binaryTransport.close('handshake_failed');
    throw err;
  }

  // 4. 启动 YamuxClient 与本机 0600 UDS / Named Pipe 桥接
  const tunnel = await HubE2eeTunnel.createFromNoiseSession({
    nodeId: daemonId,
    hubUrl: normalizedHubUrl,
    pubKeyFingerprint,
    noiseSession,
    yamuxOptions: deps.yamuxOptions,
    socketBaseDir: deps.socketBaseDir,
    onTunnelClosed: deps.onTunnelClosed,
  });

  const isWinPipe = process.platform === 'win32';
  const dialTarget = isWinPipe
    ? `unix:${tunnel.localBridgeSocketPath}`
    : `unix://${tunnel.localBridgeSocketPath}`;
  const hubHost = safeExtractHost(normalizedHubUrl);

  return {
    targetKind: 'hub_zk_relay',
    dialTarget,
    credentials: grpc.credentials.createInsecure(),
    channelOptions: createBaseChannelOptions(),
    endpointAddress: `hub://${hubHost}/${daemonId}`,
    transportLabel: '中继加密连接',
    cleanup: () => tunnel.close(),
  };
}

/**
 * `[Main]` 解析并确保用于存放本机 `0600` Hub 中继桥接 UDS 的 `0700` 专用临时目录。
 *
 * @remarks
 * macOS 的 `os.tmpdir()`（`/var/folders/...`）路径较长，为严守 UDS `sun_path < 100` UTF-8 字节红线，
 * 会先试探 `os.tmpdir()/vhub`，超长时自动回退至 `/tmp/vhub`，同时严格拒绝符号链接目录。
 *
 * @param overrideDir - 可选自定义目录路径（用于单元测试隔离）
 * @returns 已创建且收紧为 `0700` 的目录绝对路径
 */
export function resolveRelaySocketBaseDir(overrideDir?: string): string {
  if (overrideDir?.trim()) {
    const resolved = path.resolve(overrideDir.trim());
    ensurePrivateRelayDir(resolved);
    return resolved;
  }

  const uidSuffix =
    typeof process.getuid === 'function' ? `vhub-${process.getuid()}` : 'vhub';
  const candidates = [path.join(os.tmpdir(), uidSuffix), path.join('/tmp', uidSuffix)];

  for (const dir of candidates) {
    const samplePath = path.join(dir, 'r-9999999-0123456789ab.sock');
    if (!isSocketPathWithinLimit(samplePath)) {
      continue;
    }
    try {
      ensurePrivateRelayDir(dir);
      return dir;
    } catch {
      // 尝试下一个候选目录
    }
  }

  throw new Error(
    `无法为 VerdorHub 中继 UDS 分配满足 ${MAX_SOCKET_PATH_BYTES} 字节上限的私有临时目录`,
  );
}

/**
 * `[Main]` 启动期清扫由已退出进程遗留的孤儿 Hub 中继 `.sock` 文件。
 *
 * @remarks
 * 仅处理匹配 `r-<pid>-<hex>.sock` 命名规则的普通非符号链接条目，且通过 `process.kill(pid, 0)`
 * 确认属主进程已不再存活后才执行 `unlink`，避免误删同用户并行运行实例的活跃桥接套接字。
 *
 * @param baseDir - 可选清扫目录（缺省自动定位默认中继临时目录）
 * @returns 成功清理的孤儿套接字数量
 */
export function cleanupStaleRelaySockets(baseDir?: string): number {
  if (process.platform === 'win32') {
    return 0;
  }

  let targetDir: string;
  try {
    targetDir = baseDir?.trim() ? path.resolve(baseDir.trim()) : resolveRelaySocketBaseDir();
  } catch {
    return 0;
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetDir);
  } catch {
    return 0;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return 0;
  }

  let removed = 0;
  let entries: string[];
  try {
    entries = fs.readdirSync(targetDir);
  } catch {
    return 0;
  }

  for (const name of entries) {
    const match = RELAY_SOCKET_FILENAME_RE.exec(name);
    if (!match) {
      continue;
    }
    const ownerPid = Number(match[1]);
    if (!Number.isInteger(ownerPid) || ownerPid <= 0 || isProcessAlive(ownerPid)) {
      continue;
    }

    const fullPath = path.join(targetDir, name);
    try {
      const entryStat = fs.lstatSync(fullPath);
      if (entryStat.isSymbolicLink() || entryStat.isDirectory()) {
        continue;
      }
      fs.unlinkSync(fullPath);
      removed += 1;
    } catch {
      // 忽略并发清理或权限变化导致的单条移除失败
    }
  }

  return removed;
}

// ==============================
// 私有桥接泵、地址构造与路径守卫
// ==============================

const WS_READY_STATE_CONNECTING = 0;
const WS_READY_STATE_OPEN = 1;
const RELAY_SOCKET_FILENAME_RE = /^r-(\d+)-[0-9a-f]+\.sock$/;

function allocateBridgeSocketPath(overrideDir?: string): string {
  const randHex = crypto.randomBytes(6).toString('hex');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\verdor-hub-${process.pid}-${randHex}`;
  }
  const baseDir = resolveRelaySocketBaseDir(overrideDir);
  const socketPath = path.join(baseDir, `r-${process.pid}-${randHex}.sock`);
  assertSocketPathWithinLimit(socketPath);
  return socketPath;
}

function ensurePrivateRelayDir(dirPath: string): void {
  let stat: fs.Stats | null = null;
  try {
    stat = fs.lstatSync(dirPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  if (stat) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`拒绝使用符号链接或非目录路径作为中继 UDS 目录: ${dirPath}`);
    }
  } else {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }

  if (process.platform !== 'win32') {
    fs.chmodSync(dirPath, 0o700);
  }
}

function unlinkSocketIfPosix(socketPath: string): void {
  if (process.platform === 'win32') {
    return;
  }
  try {
    const stat = fs.lstatSync(socketPath);
    if (!stat.isSymbolicLink() && !stat.isDirectory()) {
      fs.unlinkSync(socketPath);
    }
  } catch {
    // 文件不存在或已被清理时忽略
  }
}

function isProcessAlive(pid: number): boolean {
  if (pid === process.pid) {
    return true;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function buildRelayClientWsUrl(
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

function decodeDaemonStaticPubKey(raw: string): Uint8Array {
  // 支持标准 Base64 或 64 位十六进制公钥编码
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const buf = Buffer.from(raw, 'hex');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const decoded = base64ToBytes(raw);
  if (decoded.length !== CURVE25519_PUBKEY_BYTES) {
    throw new Error(
      `目标节点静态公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${decoded.length} 字节`,
    );
  }
  return decoded;
}

function safeExtractHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'hub';
  }
}

async function extractBinaryMessage(data: unknown): Promise<Uint8Array | null> {
  if (data instanceof Uint8Array) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const ab = await data.arrayBuffer();
    return new Uint8Array(ab);
  }
  return null;
}

/**
 * 将本地 `@grpc/grpc-js` `net.Socket` 与单条 `YamuxStream` 进行双向零丢包、带完整背压的流管道桥接。
 */
function bridgeLocalSocketAndYamuxStream(socket: net.Socket, stream: YamuxStream): void {
  let writeChain: Promise<void> = Promise.resolve();
  let socketEnded = false;
  let cleanedUp = false;

  const abortBoth = () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    void stream.reset();
    if (!socket.destroyed) {
      socket.destroy();
    }
  };

  // 1. 本地 Socket -> YamuxStream（严格背压：写入期间暂停读，完成后恢复）
  socket.on('data', (chunk: Buffer) => {
    socket.pause();
    const bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    writeChain = writeChain
      .then(async () => {
        if (cleanedUp || stream.isLocalClosed()) {
          return;
        }
        await stream.write(bytes);
        if (!cleanedUp && !socket.destroyed && !socketEnded) {
          socket.resume();
        }
      })
      .catch(() => {
        abortBoth();
      });
  });

  socket.once('end', () => {
    socketEnded = true;
    writeChain = writeChain
      .then(async () => {
        if (!cleanedUp) {
          await stream.closeWrite();
        }
      })
      .catch(() => {
        abortBoth();
      });
  });

  socket.once('error', () => {
    abortBoth();
  });

  socket.once('close', (hadError) => {
    if (hadError || !socketEnded) {
      abortBoth();
    }
  });

  // 2. YamuxStream -> 本地 Socket（遵循 socket.write 返回值与 drain 背压）
  void (async () => {
    try {
      while (!cleanedUp && !socket.destroyed) {
        const chunk = await stream.read();
        if (chunk === null) {
          if (!socket.destroyed) {
            socket.end();
          }
          return;
        }
        if (socket.destroyed) {
          void stream.reset();
          return;
        }
        const canContinue = socket.write(chunk);
        if (!canContinue) {
          await waitForSocketDrainOrClose(socket);
        }
      }
    } catch {
      abortBoth();
    }
  })();

  socket.resume();
}

function waitForSocketDrainOrClose(socket: net.Socket): Promise<void> {
  if (socket.destroyed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const done = () => {
      socket.removeListener('drain', done);
      socket.removeListener('close', done);
      socket.removeListener('error', done);
      resolve();
    };
    socket.once('drain', done);
    socket.once('close', done);
    socket.once('error', done);
  });
}
