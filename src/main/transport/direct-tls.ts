/**
 * `[Main]` Direct TLS 1.3 + SHA-256 证书指纹钉扎与 Bearer Token gRPC 拨号模块。
 *
 * @remarks
 * 对应设计与规范见 `design/0001` 与 `spec/0004`。
 */

import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import * as grpc from '@grpc/grpc-js';
import { VERDOR_METADATA_KEYS } from '../../shared/proto-types';
import type { DirectTcpRemoteConfig } from '../../shared/types';
import {
  createLocalProxyForwardBridge,
  openSocketViaProxy,
  type ResolvedProxyHop,
} from '../network/proxy-tunnel';
import {
  createBaseChannelOptions,
  type DialedTransport,
  type TlsPinningParams,
  type TlsPinningResult,
} from './types';

/** `[Main]` 按 Direct TLS 目标解析上游代理跳点的回调签名。 */
export type DirectTlsProxyResolver = (
  host: string,
  port: number,
) => Promise<ResolvedProxyHop | null>;

// ==============================
// 导出指纹校验与 Direct TLS 拨号接口
// ==============================

/**
 * `[Main]` 将 SHA-256 证书指纹规范化为纯小写 64 位十六进制形式。
 *
 * @remarks
 * 自动移除首尾空白、可选的 `sha256:` / `sha-256:` / `sha256=` 前缀、
 * 冒号分隔符与内部空格，并统一转为小写。
 *
 * @param raw - 原始证书指纹字符串（支持冒号分隔或带前缀格式）
 * @returns 规范化后的十六进制字符串（若输入本身不合法，调用方需配合 {@link isValidSha256Hex} 校验）
 */
export function normalizeSha256Hex(raw: string): string {
  const stripped = raw.trim().replace(/^sha-?256[:=]/i, '');
  return stripped.toLowerCase().replace(/:/g, '').replace(/\s+/g, '');
}

/**
 * `[Main]` 校验规范化后的指纹字符串是否为合法的 64 位小写十六进制 SHA-256 值。
 *
 * @param normalizedHex - 经 {@link normalizeSha256Hex} 处理后的指纹字符串
 * @returns 满足 64 位 `[0-9a-f]` 格式时返回 `true`，否则返回 `false`
 */
export function isValidSha256Hex(normalizedHex: string): boolean {
  return SHA256_HEX_RE.test(normalizedHex);
}

/**
 * `[Main]` 使用常量时间比较校验对端 TLS 叶证书的原始 DER 字节指纹。
 *
 * @remarks
 * 内部对 `cert.raw` 计算 SHA-256 并使用 `crypto.timingSafeEqual` 与预期指纹比对，
 * 以防范时序侧信道；若 `expectedHexRaw` 格式非法、`cert.raw` 缺失或指纹不一致，
 * 返回对应描述的 `Error` 对象而非直接抛出，便于在 TLS 回调与测试中直接判定。
 *
 * @param cert - Node TLS 握手返回的对端证书对象
 * @param expectedHexRaw - 预期的 SHA-256 指纹字符串（内部会先做规范化）
 * @returns 指纹匹配时返回 `undefined`；不匹配或入参无效时返回 `Error` 实例
 */
export function verifyPeerCertificateFingerprint(
  cert: tls.PeerCertificate | tls.DetailedPeerCertificate,
  expectedHexRaw: string,
): Error | undefined {
  const expectedHex = normalizeSha256Hex(expectedHexRaw);
  if (!isValidSha256Hex(expectedHex)) {
    return new Error(
      `Invalid expected TLS SHA-256 fingerprint "${expectedHexRaw}": expected 64 hex characters`,
    );
  }
  if (!cert || !cert.raw || cert.raw.length === 0) {
    return new Error('TLS peer certificate missing raw DER bytes');
  }
  const actualHex = crypto.createHash('sha256').update(cert.raw).digest('hex').toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(actualHex, 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return new Error(
      `TLS certificate SHA-256 fingerprint mismatch: got ${actualHex}, expected ${expectedHex}`,
    );
  }
  return undefined;
}

/**
 * `[Main]` 严格解析远程 Direct TLS 地址中的主机名与端口号。
 *
 * @remarks
 * 支持普通域名/IPv4（`host:port`）及带方括号的 IPv6（`[::1]:7443`）格式，
 * 并校验端口必须为 `1..65535` 范围内的整数。
 *
 * @param address - 待解析的 `host:port` 地址字符串
 * @returns 包含 `host` 与整数 `port` 的解析结果
 * @throws `Error` 当地址为空、缺少端口、IPv6 方括号格式错误或端口超出 `1..65535` 范围时抛出
 */
export function parseHostPort(address: string): { host: string; port: number } {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new Error('Remote Direct TLS address is empty');
  }
  // 单独处理带方括号的 IPv6 字面量格式（如 [::1]:7443）
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    if (endBracket === -1 || trimmed[endBracket + 1] !== ':') {
      throw new Error(`Invalid IPv6 host:port address "${address}"`);
    }
    const host = trimmed.slice(1, endBracket);
    const port = Number.parseInt(trimmed.slice(endBracket + 2), 10);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`Invalid port in address "${address}"`);
    }
    return { host, port };
  }

  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0) {
    throw new Error(`Address "${address}" must be in host:port format`);
  }
  const host = trimmed.slice(0, lastColon);
  const port = Number.parseInt(trimmed.slice(lastColon + 1), 10);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port in address "${address}"`);
  }
  return { host, port };
}

/**
 * `[Main]` 在建立 gRPC 通道前执行一次 TLS 1.3 探活握手，校验叶证书指纹并提取 PEM 证书链。
 *
 * @remarks
 * 该预探测流程用于：
 * 1. 在创建长连接 gRPC 信道前尽早阻断指纹不匹配或证书格式错误的连接；
 * 2. 提取服务端完整证书链并转码为 PEM，注入后续自定义 {@link PinnedTlsChannelCredentials}
 *    的 `SecureContext`；即便如此，每次 gRPC 真正建立底层 HTTP/2 TLS 会话时仍会再次执行
 *    叶证书 DER SHA-256 强制核对。
 *
 * @param params - 包含目标地址、预期指纹、可选 SNI 与超时时间的探测参数
 * @returns 包含 PEM 证书链、规范化指纹及实际 SNI 目标名的 {@link TlsPinningResult}
 * @throws `Error` 当指纹格式非法、地址无效、连接超时、网络失败或证书指纹不匹配时 reject
 */
export async function probeAndPinTlsCertificates(
  params: TlsPinningParams,
): Promise<TlsPinningResult> {
  const { address, certSha256, serverName, timeoutMs = 5_000, proxy, proxyResolver } = params;
  const expectedHex = normalizeSha256Hex(certSha256);
  if (!isValidSha256Hex(expectedHex)) {
    throw new Error(
      `Invalid certSha256 fingerprint "${certSha256}": expected 64 lowercase hex characters`,
    );
  }

  const { host, port } = parseHostPort(address);
  const sslTargetName = serverName?.trim() || (net.isIP(host) !== 0 ? 'localhost' : host);

  const effectiveProxy =
    proxy !== undefined ? proxy : proxyResolver ? await proxyResolver(host, port) : null;
  let tunneledRawSocket: net.Socket | undefined;
  if (effectiveProxy) {
    tunneledRawSocket = await openSocketViaProxy(effectiveProxy, host, port, timeoutMs);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const socket = tunneledRawSocket
      ? tls.connect({
          socket: tunneledRawSocket,
          minVersion: 'TLSv1.3',
          ALPNProtocols: ['h2'],
          rejectUnauthorized: false,
          servername: sslTargetName,
        })
      : tls.connect({
          host,
          port,
          minVersion: 'TLSv1.3',
          ALPNProtocols: ['h2'],
          rejectUnauthorized: false,
          servername: sslTargetName,
        });

    const timer = setTimeout(() => {
      socket.destroy();
      tunneledRawSocket?.destroy();
      finish(() => reject(new Error(`TLS fingerprint probe timed out for ${address}`)));
    }, timeoutMs);

    socket.once('secureConnect', () => {
      try {
        const leaf = socket.getPeerCertificate(true);
        const mismatch = verifyPeerCertificateFingerprint(leaf, expectedHex);
        if (mismatch) {
          socket.destroy();
          finish(() => reject(mismatch));
          return;
        }

        const pemBlocks: string[] = [];
        const seen = new Set<string>();
        let current: tls.DetailedPeerCertificate | undefined = leaf;
        while (current && current.raw && current.raw.length > 0) {
          const fp = crypto.createHash('sha256').update(current.raw).digest('hex');
          if (seen.has(fp)) {
            break;
          }
          seen.add(fp);
          pemBlocks.push(derToPemCertificate(current.raw));
          if (!current.issuerCertificate || current.issuerCertificate === current) {
            break;
          }
          current = current.issuerCertificate;
        }

        socket.end();
        finish(() =>
          resolve({
            pinnedRootCerts: Buffer.from(pemBlocks.join('\n'), 'utf8'),
            expectedHex,
            sslTargetName,
          }),
        );
      } catch (err) {
        socket.destroy();
        finish(() => reject(err));
      }
    });

    socket.once('error', (err) => {
      socket.destroy();
      finish(() =>
        reject(new Error(`Direct TLS connection to ${address} failed: ${err.message}`)),
      );
    });
  });
}

/**
 * `[Main]` 通过强制 TLS 1.3 + SHA-256 叶证书钉扎 + Bearer Token 元数据拨号远端 Daemon。
 *
 * @remarks
 * 先通过 {@link probeAndPinTlsCertificates} 完成一次证书指纹验证并获取证书链，随后
 * 组合自定义 {@link PinnedTlsChannelCredentials} 与 Metadata Bearer 认证凭据，确保
 * 每次握手与断线重连均校验相同的叶证书指纹并在每次 RPC 请求头注入 `authorization`。
 *
 * @param config - Direct TLS 远端连接配置（包含地址、预期 SHA-256 指纹、Bearer Token 与可选 SNI）
 * @returns 已完成 TLS 凭据组装与 Keepalive 选项配置的 {@link DialedTransport}
 * @throws `Error` 当预探测握手超时、指纹校验失败或地址格式无效时 reject
 */
export async function dialDirectTlsTransport(
  config: DirectTcpRemoteConfig,
  opts?: { readonly timeoutMs?: number; readonly proxyResolver?: DirectTlsProxyResolver },
): Promise<DialedTransport> {
  const { address, certSha256, bearerToken, serverName } = config;
  const { host, port } = parseHostPort(address);
  const proxyHop = opts?.proxyResolver ? await opts.proxyResolver(host, port) : null;

  const { pinnedRootCerts, expectedHex, sslTargetName } = await probeAndPinTlsCertificates({
    address,
    certSha256,
    serverName,
    timeoutMs: opts?.timeoutMs,
    proxy: proxyHop,
  });

  const sslCreds = new PinnedTlsChannelCredentials(expectedHex, sslTargetName, pinnedRootCerts);
  const trimmedToken = bearerToken.trim();

  const callCreds = grpc.credentials.createFromMetadataGenerator((_params, callback) => {
    const md = new grpc.Metadata();
    if (trimmedToken) {
      md.set(VERDOR_METADATA_KEYS.authorization, `Bearer ${trimmedToken}`);
    }
    callback(null, md);
  });

  const credentials = grpc.credentials.combineChannelCredentials(sslCreds, callCreds);
  const endpointAddress = address.trim();

  if (proxyHop) {
    const bridge = await createLocalProxyForwardBridge({
      proxy: proxyHop,
      targetHost: host,
      targetPort: port,
      connectTimeoutMs: opts?.timeoutMs,
    });
    return {
      targetKind: 'direct_tcp',
      dialTarget: bridge.dialTarget,
      credentials,
      channelOptions: createBaseChannelOptions({
        'grpc.default_authority': endpointAddress,
        'grpc.ssl_target_name_override': sslTargetName,
      }),
      endpointAddress,
      transportLabel: 'Direct TLS TCP (Proxy)',
      cleanup: () => bridge.close(),
    };
  }

  return {
    targetKind: 'direct_tcp',
    dialTarget: endpointAddress,
    credentials,
    channelOptions: createBaseChannelOptions({
      'grpc.ssl_target_name_override': sslTargetName,
    }),
    endpointAddress,
    transportLabel: 'Direct TLS TCP',
  };
}

// ==============================
// 私有证书转码与钉扎凭据实现
// ==============================

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function derToPemCertificate(der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * 强制在每次 TLS 1.3 握手及重连阶段执行常量时间 SHA-256 叶证书指纹钉扎的 gRPC 凭据实现。
 *
 * 原因说明：Electron 运行时携带的 BoringSSL 会在 `checkServerIdentity` 回调运行前拒绝
 * 非 CA 的自签名叶证书（即便该证书已填入 `rootCerts`）；因此此处在 `_createSecureConnector`
 * 内先完成 `minVersion: 'TLSv1.3'` 与 ALPN `h2` 握手，再显式对 `getPeerCertificate(true)`
 * 原始 DER 字节执行 SHA-256 指纹核对后才把 socket 交还 gRPC HTTP/2 层，从而在 Node OpenSSL
 * 与 Electron BoringSSL 环境下均维持同等强度的密码学钉扎。
 */
class PinnedTlsChannelCredentials extends grpc.ChannelCredentials {
  private readonly expectedHex: string;
  private readonly sslTargetName: string;
  private readonly secureContext: tls.SecureContext;

  constructor(expectedHex: string, sslTargetName: string, pinnedRootCerts: Buffer) {
    super();
    this.expectedHex = expectedHex;
    this.sslTargetName = sslTargetName;
    this.secureContext = tls.createSecureContext({
      ca: pinnedRootCerts,
      minVersion: 'TLSv1.3',
    });
  }

  override _isSecure(): boolean {
    return true;
  }

  override _equals(other: grpc.ChannelCredentials): boolean {
    return (
      other instanceof PinnedTlsChannelCredentials &&
      other.expectedHex === this.expectedHex &&
      other.sslTargetName === this.sslTargetName
    );
  }

  override _createSecureConnector(
    _channelTarget: Parameters<grpc.ChannelCredentials['_createSecureConnector']>[0],
    options: grpc.ChannelOptions,
    callCredentials?: grpc.CallCredentials,
  ): ReturnType<grpc.ChannelCredentials['_createSecureConnector']> {
    const credentials = callCredentials ?? grpc.CallCredentials.createEmpty();
    const servername =
      typeof options['grpc.ssl_target_name_override'] === 'string' &&
      options['grpc.ssl_target_name_override'].length > 0
        ? options['grpc.ssl_target_name_override']
        : this.sslTargetName;
    const expectedHex = this.expectedHex;
    const secureContext = this.secureContext;

    return {
      connect(socket: net.Socket) {
        return new Promise((resolve, reject) => {
          const tlsSocket = tls.connect(
            {
              socket,
              secureContext,
              minVersion: 'TLSv1.3',
              ALPNProtocols: ['h2'],
              servername,
              rejectUnauthorized: false,
            },
            () => {
              const leaf = tlsSocket.getPeerCertificate(true);
              const mismatch = verifyPeerCertificateFingerprint(leaf, expectedHex);
              if (mismatch) {
                tlsSocket.destroy(mismatch);
                reject(mismatch);
                return;
              }
              resolve({ socket: tlsSocket, secure: true });
            },
          );
          tlsSocket.once('error', (err) => {
            reject(err);
          });
        });
      },
      waitForReady: () => Promise.resolve(),
      getCallCredentials: () => credentials,
      destroy() {},
    };
  }
}
