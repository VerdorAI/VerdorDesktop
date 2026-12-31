/**
 * `[Renderer]` 纯 Web 适配器的守护进程连接建立、能力拦截与状态迁移模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部连接流程辅助（`@internal`）：
 * - 对浏览器不可用的模式（`persistent`、`ephemeral`、`ssh_tunnel`、`direct_tcp`）
 *   同步/异步抛出 {@link UnsupportedInWebRuntimeError}；
 * - 完整实现浏览器端 `hub_zk_relay`（TOFU 校验 → WSS → Noise NK → YamuxClient → HTTP/1.1 `fetchImpl`）
 *   与 `connect_https` 两种远端传输通道的握手与 Harness 列表探测。
 */

import type { Transport } from '@connectrpc/connect';
import {
  assertSafeHubControlUrl,
  base64ToBytes,
  CURVE25519_PUBKEY_BYTES,
  verifyTofuPubKey,
  YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS,
  type BinaryTransport,
  type TofuStore,
  type YamuxClientOptions,
} from '@shared/relay';
import type {
  ConnectionConfig,
  ConnectionState,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  HubZkRelayRemoteConfig,
} from '@shared/types/index';
import { UnsupportedInWebRuntimeError } from '../capabilities';
import type { WebHubOpenRelaySessionTicket } from './hub-client';
import {
  buildBrowserRelayWsUrl,
  HUB_RELAY_VIRTUAL_BASE_URL,
  openBrowserHubRelaySession,
  type BrowserHubRelaySession,
  type BrowserWebSocketFactory,
} from './hub-relay-fetch';
import {
  createAuthTransport,
  invokeConnectUnary,
  normalizeBaseUrl,
} from './rpc';

// ==============================
// 内部连接建立上下文与中继依赖接口（@internal）
// ==============================

/**
 * 浏览器端 `hub_zk_relay` 零知识隧道建连依赖集合。
 *
 * @internal
 */
export interface WebHubRelayConnectDeps {
  /** 浏览器本地 TOFU 公钥信任库（防御性二次核验，阻止公钥篡改）。 */
  readonly tofuStore?: TofuStore;
  /** 当连接配置未自带一次性票据或静态公钥时，通过已登录 Hub 客户端申请票据。 */
  readonly openRelaySession?: (
    daemonId: string,
    hubUrl?: string,
  ) => Promise<WebHubOpenRelaySessionTicket>;
  /** 可选自定义浏览器 `WebSocket` 构造工厂（测试注入用）。 */
  readonly webSocketFactory?: BrowserWebSocketFactory;
  /** 可选自定义 `BinaryTransport` 创建器（离线单元测试注入用）。 */
  readonly createBinaryTransport?: (wsUrl: string, timeoutMs: number) => Promise<BinaryTransport>;
  /** 可选 `YamuxClient` 参数覆盖。 */
  readonly yamuxOptions?: YamuxClientOptions;
  /** 可选建连与握手超时毫秒数。 */
  readonly connectTimeoutMs?: number;
  /** 每次收到隧道 Yamux Ping RTT 采样时触发的回调（毫秒）。 */
  readonly onRelayPingRtt?: (session: BrowserHubRelaySession, rawRttMs: number) => void;
  /** 当活跃中继隧道意外断开或收到 `GoAway` 时的清理与状态通知回调。 */
  readonly onRelaySessionClosed?: (session: BrowserHubRelaySession, error?: Error) => void;
}

/**
 * 执行 Web 连接握手时由 `WebConnectAdapter` 注入的状态与钩子上下文。
 *
 * @internal
 */
export interface EstablishWebConnectionContext {
  /** 当前浏览器生成的稳定客户端标识。 */
  readonly clientId: string;
  /** 可选自定义 `fetch` 实现。 */
  readonly fetchImpl?: typeof globalThis.fetch;
  /** 可选外部覆写的 VerdorHub 零知识中继连接扩展钩子（优先于内置浏览器隧道，供测试定制）。 */
  readonly hubZkRelayConnector?: (
    config: HubZkRelayRemoteConfig,
  ) => Promise<HandshakeResponse__Output>;
  /** 内置纯浏览器 `hub_zk_relay` 隧道建连依赖。 */
  readonly hubRelayDeps?: WebHubRelayConnectDeps;
  /** 读取适配器当前持有的连接状态快照。 */
  readonly getConnectionState: () => ConnectionState;
  /** 发射最新连接状态给所有订阅者。 */
  readonly emitConnectionState: (next: ConnectionState) => void;
  /** 在发起 Connect 握手前写入激活传输配置（含可选隧道专属 `activeFetchImpl` 与会话句柄）。 */
  readonly onTransportReady: (info: {
    connectBaseUrl: string;
    bearerToken: string | null;
    connectTransport: Transport;
    activeFetchImpl?: typeof globalThis.fetch | null;
    relaySession?: BrowserHubRelaySession | null;
  }) => void;
  /** 当握手失败时清空已创建的传输配置。 */
  readonly onTransportCleared: () => void;
}

// ==============================
// 内部 Web 连接握手执行入口（@internal）
// ==============================

/**
 * 按连接配置执行纯 Web 运行时的连接校验、传输初始化与握手流程。
 *
 * @internal
 * @param config - 守护进程连接配置
 * @param ctx - 由适配器传入的状态读写与回调上下文
 * @returns 握手完成并处于 `'connected'` 的最新 {@link ConnectionState}
 * @throws {@link UnsupportedInWebRuntimeError} 当请求桌面独占模式或传输通道时抛出
 */
export async function establishWebConnection(
  config: ConnectionConfig,
  ctx: EstablishWebConnectionContext,
): Promise<ConnectionState> {
  if (config.mode === 'persistent') {
    throw new UnsupportedInWebRuntimeError(
      'connect(persistent)',
      '网页端暂不支持直接连接本机服务，请连接远端设备或使用桌面端应用',
    );
  }

  if (config.mode === 'ephemeral') {
    throw new UnsupportedInWebRuntimeError(
      'connect(ephemeral)',
      '网页端暂不支持直接启动本机服务，请连接远端设备或使用桌面端应用',
    );
  }

  const remote = config.remote;
  if (remote.transport === 'ssh_tunnel') {
    throw new UnsupportedInWebRuntimeError(
      'connect(ssh_tunnel)',
      '网页端暂不支持通过本机 SSH 隧道转发连接，请改用 HTTPS 直连或中继加密连接',
    );
  }

  if (remote.transport === 'direct_tcp') {
    throw new UnsupportedInWebRuntimeError(
      'connect(direct_tcp)',
      '网页端暂不支持 TLS 直连方式，请改用 HTTPS 直连或中继加密连接',
    );
  }

  if (remote.transport === 'hub_zk_relay') {
    return establishHubZkRelayConnection(remote, ctx);
  }

  // connect_https 直连分支
  const baseUrl = normalizeBaseUrl(remote.baseUrl);
  if (!baseUrl) {
    throw new Error('Connect HTTPS 节点地址不能为空');
  }

  const transport = createAuthTransport(remote, ctx.fetchImpl, ctx.clientId);
  ctx.onTransportReady({
    connectBaseUrl: baseUrl,
    bearerToken: remote.bearerToken,
    connectTransport: transport,
    activeFetchImpl: null,
    relaySession: null,
  });

  ctx.emitConnectionState({
    ...ctx.getConnectionState(),
    status: 'connecting',
    mode: 'remote',
    transportLabel: 'Connect HTTPS',
    endpointAddress: baseUrl,
    error: null,
  });

  const endpoint = {
    baseUrl,
    bearerToken: remote.bearerToken,
    clientId: ctx.clientId,
    fetchImpl: ctx.fetchImpl,
  };

  try {
    const rawHandshake = await invokeConnectUnary<
      { clientKind: string; clientId: string; clientName: string; protocolVersion: number },
      HandshakeResponse__Output
    >(endpoint, 'verdor.core.v1.NodeService', 'Handshake', {
      clientKind: 'web',
      clientId: ctx.clientId,
      clientName: 'VerdorWeb',
      protocolVersion: 1,
    });
    const handshake = normalizeHandshakeResponse(rawHandshake);

    const harnesses = await probeHarnesses(endpoint);

    const nextState: ConnectionState = {
      status: 'connected',
      mode: 'remote',
      transportLabel: 'Connect HTTPS',
      endpointAddress: baseUrl,
      clientId: ctx.clientId,
      handshake,
      harnesses,
      error: null,
      connectedAtUnixMs: Date.now(),
    };
    ctx.emitConnectionState(nextState);
    return nextState;
  } catch (err) {
    ctx.onTransportCleared();
    const message = err instanceof Error ? err.message : String(err);
    ctx.emitConnectionState({
      ...ctx.getConnectionState(),
      status: 'error',
      error: message,
    });
    throw err;
  }
}

// ==============================
// 私有 Hub ZK Relay 浏览器隧道建立与握手辅助
// ==============================

const DEFAULT_HUB_RELAY_WS_PATH = '/bridge/v1/relay/client';

async function establishHubZkRelayConnection(
  remote: HubZkRelayRemoteConfig,
  ctx: EstablishWebConnectionContext,
): Promise<ConnectionState> {
  const daemonId = remote.nodeId?.trim() ?? '';
  const initialAddress = remote.hubUrl
    ? `hub://${safeExtractHost(remote.hubUrl)}/${daemonId}`
    : daemonId;

  ctx.emitConnectionState({
    ...ctx.getConnectionState(),
    status: 'connecting',
    mode: 'remote',
    transportLabel: '中继加密连接',
    endpointAddress: initialAddress,
    error: null,
  });

  // 兼容外部显式注入的自定义 hubZkRelayConnector 钩子（如单元测试自定义桩）
  if (ctx.hubZkRelayConnector) {
    try {
      const handshake = normalizeHandshakeResponse(await ctx.hubZkRelayConnector(remote));
      const connected: ConnectionState = {
        status: 'connected',
        mode: 'remote',
        transportLabel: '中继加密连接',
        endpointAddress: initialAddress,
        clientId: ctx.clientId,
        handshake,
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      };
      ctx.emitConnectionState(connected);
      return connected;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      ctx.emitConnectionState({
        ...ctx.getConnectionState(),
        status: 'error',
        error: message,
      });
      throw err;
    }
  }

  let relaySession: BrowserHubRelaySession | null = null;
  try {
    if (!daemonId) {
      throw new Error('中继加密连接缺少目标设备 ID（nodeId）');
    }

    let normalizedHubUrl = remote.hubUrl?.trim() ? assertSafeHubControlUrl(remote.hubUrl) : '';
    let clientTicket = remote.relayToken?.trim() ?? '';
    let relayWsPath = remote.relayWsPath?.trim() || DEFAULT_HUB_RELAY_WS_PATH;
    let daemonPubKeyBytes: Uint8Array | null = null;

    if (remote.daemonStaticPubKey?.trim()) {
      daemonPubKeyBytes = decodeDaemonStaticPubKey(remote.daemonStaticPubKey.trim());
    }

    if (!clientTicket || !daemonPubKeyBytes) {
      if (!ctx.hubRelayDeps?.openRelaySession) {
        throw new Error('中继加密连接缺少一次性会话票据或目标设备公钥，请先登录 VerdorHub 账号');
      }
      const ticket = await ctx.hubRelayDeps.openRelaySession(
        daemonId,
        normalizedHubUrl || undefined,
      );
      normalizedHubUrl = assertSafeHubControlUrl(ticket.hubUrl);
      clientTicket = ticket.clientTicket;
      daemonPubKeyBytes = ticket.daemonStaticPubKeyBytes;
      relayWsPath = ticket.relayWsPath || DEFAULT_HUB_RELAY_WS_PATH;
    }

    if (!normalizedHubUrl) {
      throw new Error('中继加密连接缺少有效的 VerdorHub 服务地址');
    }
    normalizedHubUrl = assertSafeHubControlUrl(normalizedHubUrl);

    // 防御性 TOFU 校验：即使绕过 connectNode 直接调用 adapter.connect 也绝不跳过公钥钉扎防线
    if (ctx.hubRelayDeps?.tofuStore) {
      await verifyTofuPubKey(
        ctx.hubRelayDeps.tofuStore,
        normalizedHubUrl,
        daemonId,
        daemonPubKeyBytes,
      );
    }

    const wsUrl = buildBrowserRelayWsUrl(normalizedHubUrl, relayWsPath, clientTicket);
    let sessionRef: BrowserHubRelaySession | null = null;
    let earlyDisconnect: { fired: boolean; error?: Error } | null = null;
    let earlyPingRtt: number | null = null;

    relaySession = await openBrowserHubRelaySession({
      wsUrl,
      remoteStaticPubKey: daemonPubKeyBytes,
      connectTimeoutMs: ctx.hubRelayDeps?.connectTimeoutMs,
      webSocketFactory: ctx.hubRelayDeps?.webSocketFactory,
      createBinaryTransport: ctx.hubRelayDeps?.createBinaryTransport,
      yamuxOptions: {
        ...ctx.hubRelayDeps?.yamuxOptions,
        onPingRtt: (rttMs) => {
          ctx.hubRelayDeps?.yamuxOptions?.onPingRtt?.(rttMs);
          if (sessionRef) {
            ctx.hubRelayDeps?.onRelayPingRtt?.(sessionRef, rttMs);
          } else {
            earlyPingRtt = rttMs;
          }
        },
      },
      onDisconnect: (err) => {
        if (sessionRef) {
          ctx.hubRelayDeps?.onRelaySessionClosed?.(sessionRef, err);
        } else {
          earlyDisconnect = { fired: true, error: err };
        }
      },
    });
    sessionRef = relaySession;

    const connectTransport = createAuthTransport(
      {
        transport: 'connect_https',
        baseUrl: HUB_RELAY_VIRTUAL_BASE_URL,
        bearerToken: '',
      },
      relaySession.fetch,
      ctx.clientId,
    );

    ctx.onTransportReady({
      connectBaseUrl: HUB_RELAY_VIRTUAL_BASE_URL,
      bearerToken: null,
      connectTransport,
      activeFetchImpl: relaySession.fetch,
      relaySession,
    });

    if (earlyDisconnect) {
      const captured: { fired: boolean; error?: Error } = earlyDisconnect;
      ctx.hubRelayDeps?.onRelaySessionClosed?.(sessionRef, captured.error);
      throw captured.error ?? new Error('中继加密隧道在初始化阶段意外断开');
    }

    const endpoint = {
      baseUrl: HUB_RELAY_VIRTUAL_BASE_URL,
      bearerToken: null,
      clientId: ctx.clientId,
      fetchImpl: relaySession.fetch,
    };

    const rawHandshake = await invokeConnectUnary<
      { clientKind: string; clientId: string; clientVersion: string; protocolVersion: number },
      HandshakeResponse__Output
    >(endpoint, 'verdor.core.v1.NodeService', 'Handshake', {
      clientKind: 'web',
      clientId: ctx.clientId,
      clientVersion: 'web',
      protocolVersion: 1,
    });
    const handshake = normalizeHandshakeResponse(rawHandshake);
    const harnesses = await probeHarnesses(endpoint);

    const endpointAddress = `hub://${safeExtractHost(normalizedHubUrl)}/${daemonId}`;
    const connected: ConnectionState = {
      status: 'connected',
      mode: 'remote',
      transportLabel: '中继加密连接',
      endpointAddress,
      clientId: ctx.clientId,
      handshake,
      harnesses,
      error: null,
      connectedAtUnixMs: Date.now(),
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      lastPingUnixMs: null,
    };
    ctx.emitConnectionState(connected);
    if (earlyPingRtt !== null) {
      ctx.hubRelayDeps?.onRelayPingRtt?.(relaySession, earlyPingRtt);
    }
    const keepAliveMs =
      ctx.hubRelayDeps?.yamuxOptions?.keepAliveIntervalMs ?? YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS;
    if (keepAliveMs > 0 && !relaySession.closed) {
      void relaySession.yamux.ping().catch(() => undefined);
    }
    return connected;
  } catch (err) {
    if (relaySession) {
      await relaySession.close().catch(() => undefined);
    }
    ctx.onTransportCleared();
    const message = err instanceof Error ? err.message : String(err);
    ctx.emitConnectionState({
      ...ctx.getConnectionState(),
      status: 'error',
      error: message,
    });
    throw err;
  }
}

async function probeHarnesses(endpoint: {
  baseUrl: string;
  bearerToken: string | null;
  clientId?: string | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<HarnessInfo__Output[]> {
  try {
    const res = await invokeConnectUnary<
      { forceProbe: boolean },
      { harnesses?: HarnessInfo__Output[] }
    >(endpoint, 'verdor.core.v1.NodeService', 'ListHarnesses', { forceProbe: false });
    return Array.isArray(res.harnesses) ? res.harnesses : [];
  } catch {
    return [];
  }
}

export function normalizeHandshakeResponse(
  raw: Partial<HandshakeResponse__Output>,
): HandshakeResponse__Output {
  const rawRecord = raw as Record<string, unknown>;
  const rawHomeDir = raw.homeDir ?? rawRecord.home_dir;
  return {
    protocolVersion: typeof raw.protocolVersion === 'number' ? raw.protocolVersion : 1,
    daemonId: typeof raw.daemonId === 'string' ? raw.daemonId : '',
    daemonEpoch: typeof raw.daemonEpoch === 'string' ? raw.daemonEpoch : '',
    hostname: typeof raw.hostname === 'string' ? raw.hostname : '',
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities : [],
    ephemeral: Boolean(raw.ephemeral),
    daemonVersion: typeof raw.daemonVersion === 'string' ? raw.daemonVersion : '',
    daemonOs: typeof raw.daemonOs === 'string' ? raw.daemonOs : '',
    daemonArch: typeof raw.daemonArch === 'string' ? raw.daemonArch : '',
    releaseChannel: typeof raw.releaseChannel === 'string' ? raw.releaseChannel : '',
    installKind: raw.installKind ?? 'DAEMON_INSTALL_KIND_UNSPECIFIED',
    updatable: Boolean(raw.updatable),
    updateBlockedReason: typeof raw.updateBlockedReason === 'string' ? raw.updateBlockedReason : '',
    remoteUpdateAllowed: Boolean(raw.remoteUpdateAllowed),
    activeTurnCount: typeof raw.activeTurnCount === 'number' ? raw.activeTurnCount : 0,
    runningTaskCount: typeof raw.runningTaskCount === 'number' ? raw.runningTaskCount : 0,
    homeDir: typeof rawHomeDir === 'string' ? rawHomeDir : '',
  };
}

function decodeDaemonStaticPubKey(raw: string): Uint8Array {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const out = new Uint8Array(CURVE25519_PUBKEY_BYTES);
    for (let i = 0; i < CURVE25519_PUBKEY_BYTES; i++) {
      out[i] = Number.parseInt(raw.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  const bytes = base64ToBytes(raw);
  if (bytes.length !== CURVE25519_PUBKEY_BYTES) {
    throw new Error(
      `目标设备静态公钥长度非法（期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${bytes.length} 字节）`,
    );
  }
  return bytes;
}

function safeExtractHost(urlStr: string): string {
  try {
    return new URL(urlStr).host || urlStr;
  } catch {
    return urlStr;
  }
}

/**
 * 浏览器端中继后台无感热重连单轮拨号辅助：申请新一次性票据、强制复验 TOFU、建立新 Noise NK + Yamux 会话并校验 Handshake（`@internal`，BUG 0184）。
 */
export async function redialWebHubRelaySession(params: {
  readonly daemonId: string;
  readonly hubUrl?: string;
  readonly clientId: string;
  readonly deps: WebHubRelayConnectDeps;
}): Promise<{
  readonly relaySession: BrowserHubRelaySession;
  readonly connectTransport: Transport;
  readonly handshake: HandshakeResponse__Output;
  readonly normalizedHubUrl: string;
}> {
  if (!params.deps.openRelaySession) {
    throw new Error('中继加密连接缺少会话换票能力');
  }
  const ticket = await params.deps.openRelaySession(params.daemonId, params.hubUrl);
  const normalizedHubUrl = assertSafeHubControlUrl(ticket.hubUrl);
  if (params.deps.tofuStore) {
    await verifyTofuPubKey(
      params.deps.tofuStore,
      normalizedHubUrl,
      params.daemonId,
      ticket.daemonStaticPubKeyBytes,
    );
  }

  const wsUrl = buildBrowserRelayWsUrl(
    normalizedHubUrl,
    ticket.relayWsPath || DEFAULT_HUB_RELAY_WS_PATH,
    ticket.clientTicket,
  );

  let sessionRef: BrowserHubRelaySession | null = null;
  let earlyDisconnect: { fired: boolean; error?: Error } | null = null;
  let earlyPingRtt: number | null = null;

  const relaySession = await openBrowserHubRelaySession({
    wsUrl,
    remoteStaticPubKey: ticket.daemonStaticPubKeyBytes,
    connectTimeoutMs: params.deps.connectTimeoutMs,
    webSocketFactory: params.deps.webSocketFactory,
    createBinaryTransport: params.deps.createBinaryTransport,
    yamuxOptions: {
      ...params.deps.yamuxOptions,
      onPingRtt: (rttMs) => {
        params.deps.yamuxOptions?.onPingRtt?.(rttMs);
        if (sessionRef) {
          params.deps.onRelayPingRtt?.(sessionRef, rttMs);
        } else {
          earlyPingRtt = rttMs;
        }
      },
    },
    onDisconnect: (err) => {
      if (sessionRef) {
        params.deps.onRelaySessionClosed?.(sessionRef, err);
      } else {
        earlyDisconnect = { fired: true, error: err };
      }
    },
  });
  sessionRef = relaySession;

  try {
    if (earlyDisconnect) {
      const captured: { fired: boolean; error?: Error } = earlyDisconnect;
      throw captured.error ?? new Error('中继加密隧道在重连握手阶段意外断开');
    }

    const endpoint = {
      baseUrl: HUB_RELAY_VIRTUAL_BASE_URL,
      bearerToken: null,
      clientId: params.clientId,
      fetchImpl: relaySession.fetch,
    };
    const rawHandshake = await invokeConnectUnary<
      { clientKind: string; clientId: string; clientVersion: string; protocolVersion: number },
      HandshakeResponse__Output
    >(endpoint, 'verdor.core.v1.NodeService', 'Handshake', {
      clientKind: 'web',
      clientId: params.clientId,
      clientVersion: 'web',
      protocolVersion: 1,
    });
    const handshake = normalizeHandshakeResponse(rawHandshake);
    const connectTransport = createAuthTransport(
      {
        transport: 'connect_https',
        baseUrl: HUB_RELAY_VIRTUAL_BASE_URL,
        bearerToken: '',
      },
      relaySession.fetch,
      params.clientId,
    );

    if (earlyPingRtt !== null) {
      params.deps.onRelayPingRtt?.(relaySession, earlyPingRtt);
    }
    const keepAliveMs =
      params.deps.yamuxOptions?.keepAliveIntervalMs ?? YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS;
    if (keepAliveMs > 0 && !relaySession.closed) {
      void relaySession.yamux.ping().catch(() => undefined);
    }

    return {
      relaySession,
      connectTransport,
      handshake,
      normalizedHubUrl,
    };
  } catch (err) {
    await relaySession.close().catch(() => undefined);
    throw err;
  }
}
