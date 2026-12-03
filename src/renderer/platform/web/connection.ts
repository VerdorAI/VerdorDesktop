/**
 * `[Renderer]` 纯 Web 适配器的守护进程连接建立、能力拦截与状态迁移模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部连接流程辅助（`@internal`）：
 * - 对浏览器不可用的模式（`persistent`、`ephemeral`、`ssh_tunnel`、`direct_tcp`）
 *   同步/异步抛出 {@link UnsupportedInWebRuntimeError}；
 * - 处理 `hub_zk_relay` 预留中继扩展点与 `connect_https` 握手 + Harness 列表探测。
 */

import type { Transport } from '@connectrpc/connect';
import type {
  ConnectionConfig,
  ConnectionState,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  HubZkRelayRemoteConfig,
} from '@shared/types/index';
import { UnsupportedInWebRuntimeError } from '../capabilities';
import {
  createAuthTransport,
  invokeConnectUnary,
  normalizeBaseUrl,
} from './rpc';

// ==============================
// 内部连接建立上下文与结果接口（@internal）
// ==============================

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
  /** 可选 VerdorHub 零知识中继连接扩展钩子。 */
  readonly hubZkRelayConnector?: (
    config: HubZkRelayRemoteConfig,
  ) => Promise<HandshakeResponse__Output>;
  /** 读取适配器当前持有的连接状态快照。 */
  readonly getConnectionState: () => ConnectionState;
  /** 发射最新连接状态给所有订阅者。 */
  readonly emitConnectionState: (next: ConnectionState) => void;
  /** 在发起 Connect HTTPS 握手前写入激活传输配置。 */
  readonly onTransportReady: (info: {
    connectBaseUrl: string;
    bearerToken: string | null;
    connectTransport: Transport;
  }) => void;
  /** 当 Connect HTTPS 握手失败时清空已创建的传输配置。 */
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
      '纯浏览器环境不支持连接本机常驻 UDS Daemon',
    );
  }

  if (config.mode === 'ephemeral') {
    throw new UnsupportedInWebRuntimeError(
      'connect(ephemeral)',
      '纯浏览器环境无法启动 --ephemeral 本地边车进程',
    );
  }

  const remote = config.remote;
  if (remote.transport === 'ssh_tunnel') {
    throw new UnsupportedInWebRuntimeError(
      'connect(ssh_tunnel)',
      '纯浏览器环境无法创建本地 SSH 端口/UDS 转发子进程',
    );
  }

  if (remote.transport === 'direct_tcp') {
    throw new UnsupportedInWebRuntimeError(
      'connect(direct_tcp)',
      '浏览器沙箱无法执行原始 gRPC TLS 指纹钉扎，请改用 connect_https 或 hub_zk_relay',
    );
  }

  if (remote.transport === 'hub_zk_relay') {
    ctx.emitConnectionState({
      ...ctx.getConnectionState(),
      status: 'connecting',
      mode: 'remote',
      transportLabel: 'VerdorHub ZK Relay',
      endpointAddress: `${remote.hubUrl}#${remote.nodeId}`,
      error: null,
    });

    if (!ctx.hubZkRelayConnector) {
      const message =
        'VerdorHub 零知识中继（WSS + Noise NK + yamux）尚未启用，请待 Hub 中继服务就绪或改用 Connect HTTPS 直连';
      ctx.emitConnectionState({
        ...ctx.getConnectionState(),
        status: 'error',
        error: message,
      });
      throw new Error(message);
    }

    try {
      const handshake = await ctx.hubZkRelayConnector(remote);
      const connected: ConnectionState = {
        status: 'connected',
        mode: 'remote',
        transportLabel: 'VerdorHub ZK Relay',
        endpointAddress: `${remote.hubUrl}#${remote.nodeId}`,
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

  // connect_https 直连分支
  const baseUrl = normalizeBaseUrl(remote.baseUrl);
  if (!baseUrl) {
    throw new Error('Connect HTTPS 节点地址不能为空');
  }

  const transport = createAuthTransport(remote, ctx.fetchImpl);
  ctx.onTransportReady({
    connectBaseUrl: baseUrl,
    bearerToken: remote.bearerToken,
    connectTransport: transport,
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
    fetchImpl: ctx.fetchImpl,
  };

  try {
    const handshake = await invokeConnectUnary<
      { clientId: string; clientName: string; protocolVersion: number },
      HandshakeResponse__Output
    >(endpoint, 'verdor.core.v1.NodeService', 'Handshake', {
      clientId: ctx.clientId,
      clientName: 'VerdorWeb',
      protocolVersion: 1,
    });

    let harnesses: HarnessInfo__Output[] = [];
    try {
      const res = await invokeConnectUnary<
        { forceProbe: boolean },
        { harnesses?: HarnessInfo__Output[] }
      >(endpoint, 'verdor.core.v1.NodeService', 'ListHarnesses', { forceProbe: false });
      harnesses = res.harnesses ?? [];
    } catch {
      harnesses = [];
    }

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
