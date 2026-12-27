/**
 * `[Main]` 提供主进程 gRPC 传输层拨号、TLS 1.3 指纹钉扎、SSH 本地 UDS 转发与 Hub 零知识中继隧道入口。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，依赖 Node.js 原生网络与子进程能力（`node:tls`、
 * `node:crypto`、`node:child_process`），严禁在 `preload` 或 `renderer` 进程导入。
 * 对应设计与规范见 `design/0001`、`design/0004`、`design/0033` 与 `spec/0004`。
 *
 * ## 核心能力分组
 *
 * - **公共契约与 Keepalive 策略**：{@link TransportTarget}、{@link DialedTransport}、
 *   {@link DEFAULT_GRPC_MAX_MESSAGE_BYTES}、{@link DEFAULT_GRPC_CHANNEL_OPTIONS}、{@link createBaseChannelOptions}；
 * - **本地进程间传输**：{@link dialUdsTransport} 支持 Unix Domain Socket 与 Windows 命名管道；
 * - **直连安全传输**：{@link dialDirectTlsTransport}、{@link probeAndPinTlsCertificates}、
 *   {@link verifyPeerCertificateFingerprint}、{@link normalizeSha256Hex}、{@link isValidSha256Hex}、
 *   {@link parseHostPort} 实现 TLS 1.3 + 常量时间 SHA-256 叶证书钉扎与 Bearer Token 认证；
 * - **受管 SSH 隧道**：{@link ManagedSshTunnel} 与 {@link dialSshTunnelTransport} 管理
 *   `ssh -N -L` 本地 UDS 转发与子进程退出回收；
 * - **VerdorHub 零知识中继**：{@link dialHubE2eeTransport}、{@link HubE2eeTunnel}、
 *   {@link WebSocketBinaryTransport}、{@link cleanupStaleRelaySockets} 与
 *   {@link resolveRelaySocketBaseDir} 提供 `WSS → Noise NK → yamux → 本机 0600 UDS` 隧道。
 *
 * ## 资源与安全边界
 *
 * 所有通过 {@link dialSshTunnelTransport} 等建立外部系统资源的传输，都会在返回对象
 * {@link DialedTransport.cleanup} 中提供清理回调；调用方（如 gRPC 连接池）在断开或替换连接时
 * 必须执行该清理逻辑，以释放受管 `ssh` 子进程和私有（`0700`）临时套接字目录。
 *
 * @packageDocumentation
 */

export {
  createBaseChannelOptions,
  DEFAULT_GRPC_CHANNEL_OPTIONS,
  DEFAULT_GRPC_MAX_MESSAGE_BYTES,
  type DialedTransport,
  type TlsPinningParams,
  type TlsPinningResult,
  type TransportTarget,
} from './types';
export { dialUdsTransport } from './uds';
export {
  dialDirectTlsTransport,
  isValidSha256Hex,
  normalizeSha256Hex,
  parseHostPort,
  probeAndPinTlsCertificates,
  verifyPeerCertificateFingerprint,
  type DirectTlsProxyResolver,
} from './direct-tls';
export { dialSshTunnelTransport, ManagedSshTunnel } from './ssh-tunnel';
export {
  cleanupStaleRelaySockets,
  DEFAULT_HUB_RELAY_CONNECT_TIMEOUT_MS,
  DEFAULT_HUB_RELAY_WS_PATH,
  dialHubE2eeTransport,
  HubE2eeTunnel,
  resolveDefaultWebSocketFactory,
  resolveRelaySocketBaseDir,
  WebSocketBinaryTransport,
  type HubE2eeDialDeps,
  type HubE2eeTransportHandle,
  type WebSocketFactory,
  type WebSocketLike,
} from './hub-e2ee';
