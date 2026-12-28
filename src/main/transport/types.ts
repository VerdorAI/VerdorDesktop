/**
 * `[Main]` 传输层统一目标描述符、拨号结果与 gRPC HTTP/2 Keepalive 通道基线配置（`design/0001`、`design/0089`、`design/0094`）。
 */

import type * as grpc from '@grpc/grpc-js';
import type {
  DirectTcpRemoteConfig,
  HubZkRelayRemoteConfig,
  SshTunnelRemoteConfig,
} from '../../shared/types';
import type { ResolvedProxyHop } from '../network/proxy-tunnel';

// ==============================
// 导出传输目标与拨号结果类型
// ==============================

/**
 * gRPC 客户端可拨号的传输目标联合类型。
 *
 * @remarks
 * 本类型用于 `[Main]` 进程传输层与 RPC 连接池之间传递连接目标，通过判别字段 `kind`
 * 区分四类传输通道：
 * - `'uds'`：本地 Unix Domain Socket 或 Windows 命名管道；
 * - `'direct_tcp'`：远程 Direct TLS 1.3 TCP 直连（强制证书指纹钉扎）；
 * - `'ssh_tunnel'`：受管 SSH 本地 UDS 转发隧道；
 * - `'hub_zk_relay'`：预留的 VerdorHub 零知识中继 E2EE 通道。
 */
export type TransportTarget =
  | {
      /** 本地 Unix Domain Socket 或命名管道传输标识。 */
      kind: 'uds';
      /** 本地 Socket 文件路径或 Windows 命名管道路径。 */
      socketPath: string;
    }
  | {
      /** Direct TLS 1.3 直连传输标识。 */
      kind: 'direct_tcp';
      /** Direct TLS 远端连接配置。 */
      config: DirectTcpRemoteConfig;
    }
  | {
      /** 受管 SSH UDS 转发隧道传输标识。 */
      kind: 'ssh_tunnel';
      /** SSH 隧道连接配置。 */
      config: SshTunnelRemoteConfig;
    }
  | {
      /** 预留的 VerdorHub 零知识中继传输标识。 */
      kind: 'hub_zk_relay';
      /** Hub 中继连接配置。 */
      config: HubZkRelayRemoteConfig;
    };

/**
 * `[Main]` TLS 1.3 叶证书指纹探测与钉扎的入参配置。
 */
export interface TlsPinningParams {
  /** 远端节点 `host:port` 地址（支持 IPv6 `[host]:port` 写法）。 */
  address: string;

  /** 预期的服务端叶证书 SHA-256 十六进制指纹（允许带 `sha256:` 前缀或冒号分隔）。 */
  certSha256: string;

  /**
   * 可选 TLS SNI 服务器名称覆盖值。
   *
   * @defaultValue 当目标主机为 IP 地址时回退为 `'localhost'`，否则使用解析出的主机名
   */
  serverName?: string;

  /**
   * 探测握手的超时时间（毫秒）。
   *
   * @defaultValue 5000
   */
  timeoutMs?: number;

  /** 可选已解析的上游代理跳点（`null` 表示强制直连；`undefined` 时可由 `proxyResolver` 解析）。 */
  proxy?: ResolvedProxyHop | null;

  /** 可选动态代理路由解析器（由主进程 {@link ProxyManager.resolveDirectTlsProxy} 注入）。 */
  proxyResolver?: (host: string, port: number) => Promise<ResolvedProxyHop | null>;
}

/**
 * `[Main]` TLS 证书指纹探测成功后的钉扎凭据结果。
 */
export interface TlsPinningResult {
  /** 从对端握手提取并拼装的 PEM 证书链缓冲区，用于注入安全上下文信任根。 */
  pinnedRootCerts: Buffer;

  /** 规范化后的 64 位小写十六进制 SHA-256 指纹。 */
  expectedHex: string;

  /** 实际用于 TLS SNI 校验与 gRPC `ssl_target_name_override` 的目标服务器名。 */
  sslTargetName: string;
}

/**
 * `[Main]` 活跃传输通道（如 VerdorHub E2EE 中继隧道）的运行期遥测、无感热重连与终态断连回调集合（BUG 0184）。
 */
export interface TransportLifecycleHandlers {
  /** 收到新的协议层 Ping RTT 采样时触发（`latencyMs` 为 EWMA 平滑后的毫秒整数）。 */
  readonly onLatencySample?: (info: {
    readonly latencyMs: number;
    readonly rawRttMs: number;
    readonly sampledAtUnixMs: number;
  }) => void;
  /** 底层隧道进入后台无感换票重连或重连恢复成功时触发。 */
  readonly onReconnectStateChange?: (info: {
    readonly reconnecting: boolean;
    readonly attempt: number;
    readonly lastError?: string;
  }) => void;
  /** 底层隧道发生不可恢复的终态断开（如 TOFU 公钥不匹配、凭证失效或重试耗尽）时触发。 */
  readonly onTerminalDisconnect?: (error?: Error) => void;
}

/**
 * `[Main]` 传输拨号完成后返回给 gRPC 客户端池的统一通道描述符。
 */
export interface DialedTransport {
  /** 拨号采用的传输协议判别标识（用于区分本机 `'uds'` 与经本地套接字转发的隧道通道）。 */
  readonly targetKind: TransportTarget['kind'];

  /** 传递给 `@grpc/grpc-js` 客户端构造函数的目标 URI（如 `unix://...` 或 `host:port`）。 */
  dialTarget: string;

  /** 已构造的 gRPC 通道凭据（含传输层安全凭据与可选 CallCredentials）。 */
  credentials: grpc.ChannelCredentials;

  /** 合并基础 Keepalive 与传输特有配置后的 gRPC 通道参数。 */
  channelOptions: grpc.ChannelOptions;

  /** 用于界面展示与连接标识的规范化端点地址文本。 */
  endpointAddress: string;

  /** 用于界面展示的传输通道人类可读标签。 */
  transportLabel: string;

  /**
   * 可选：将上层 `ConnectionManager` 状态机绑定至当前已晋升传输通道的遥测与生命周期事件；
   * 绑定时若已有首包 RTT 采样会立即同步回放一次，返回幂等解绑函数。
   */
  bindLifecycle?: (handlers: TransportLifecycleHandlers) => () => void;

  /**
   * 可选：在网络代理或网络接口变化时立即唤醒正处于退避等待中的自动重连循环。
   */
  wakeReconnect?: () => void;

  /**
   * 可选的传输层资源回收回调（例如停止受管 SSH 隧道进程并删除临时套接字目录）。
   * 未定义时表示该传输无需额外清理除 gRPC 通道外的外部资源。
   */
  cleanup?: () => Promise<void> | void;
}

// ==============================
// 默认 gRPC 通道策略与构造辅助
// ==============================

/**
 * `[Main]` gRPC 单条消息默认收发字节上限（64 MiB）。
 *
 * @remarks
 * 必须不低于 VerdorDaemon `DefaultServerOptions` 的单消息上限（64 MiB），
 * 防止 `@grpc/grpc-js` 沿用默认 4 MiB 导致长上下文会话的 `GetSessionSnapshot`
 * 或重型工具输出帧触发 `RESOURCE_EXHAUSTED`。
 */
export const DEFAULT_GRPC_MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

/**
 * `[Main]` 默认的 HTTP/2 Keepalive 与单消息体积通道参数配置（`design/0094`）。
 *
 * @remarks
 * - Keepalive：采用 15 秒发送 Ping（满足 Daemon `KeepaliveEnforcementPolicy.MinTime = 10s`）、
 *   10 秒等待 ACK 且允许无活跃调用时发送探测的策略，配合节点级 15 秒 `WatchNotices` 心跳在 25–27s
 *   内确证静默网络黑洞，并防止 `frps` 或家用 NAT 网关因空闲超时静默掐断长流连接；
 * - 消息上限：将 `grpc.max_receive_message_length` 与 `grpc.max_send_message_length`
 *   对齐为 {@link DEFAULT_GRPC_MAX_MESSAGE_BYTES}（64 MiB）。
 */
export const DEFAULT_GRPC_CHANNEL_OPTIONS: grpc.ChannelOptions = {
  'grpc.enable_http_proxy': 0,
  'grpc.keepalive_time_ms': 15_000,
  'grpc.keepalive_timeout_ms': 10_000,
  'grpc.keepalive_permit_without_calls': 1,
  'grpc.max_receive_message_length': DEFAULT_GRPC_MAX_MESSAGE_BYTES,
  'grpc.max_send_message_length': DEFAULT_GRPC_MAX_MESSAGE_BYTES,
};

/**
 * `[Main]` 基于 {@link DEFAULT_GRPC_CHANNEL_OPTIONS} 合并生成 gRPC 通道选项。
 *
 * @param overrides - 可选的传输特有通道选项覆盖项（如 `grpc.ssl_target_name_override`）
 * @returns 合并后的新 `grpc.ChannelOptions` 对象
 */
export function createBaseChannelOptions(
  overrides: grpc.ChannelOptions = {},
): grpc.ChannelOptions {
  return {
    ...DEFAULT_GRPC_CHANNEL_OPTIONS,
    ...overrides,
  };
}
