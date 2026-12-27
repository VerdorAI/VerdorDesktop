/**
 * `[Main]` 零依赖纯 Node.js 网络代理隧道与本地短路径 `0600` UDS / Windows Named Pipe TCP 转发桥（`design/0089`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，服务于两条关键链路：
 * 1. **Direct TLS 1.3 证书指纹探测与 gRPC 通道穿透代理**：
 *    先经 HTTP/HTTPS CONNECT（支持可选 `Proxy-Authorization: Basic`）或 RFC 1928 / RFC 1929
 *    SOCKS5 CONNECT（支持 `0x00` 无认证、`0x02` 用户名/密码认证及 `ATYP 0x03` 远端域名 DNS 解析）
 *    建立原始透明字节流，再在其上执行端到端 TLS 1.3 + SHA-256 叶证书钉扎；
 * 2. **本地短路径 `0600` UDS / Named Pipe 转发监听**：
 *    复用 `ssh-tunnel.ts` 的短目录分配策略（严格 `< 100` UTF-8 字节），将 `@grpc/grpc-js`
 *    本地连接透明桥接至代理隧道，避免修改 `@grpc/grpc-js` 内部连接器且零新增第三方依赖。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { NetworkProxyProtocol } from '../../shared/types/proxy';
import {
  assertSocketPathWithinLimit,
  buildWindowsNamedPipePath,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
} from '../daemon/paths';

// ==============================
// 导出代理跳点类型、隧道错误与拨号/桥接函数
// ==============================

/** 已解析的单跳上游代理服务器描述（仅驻留进程内存，绝不记录日志）。 */
export interface ResolvedProxyHop {
  readonly protocol: NetworkProxyProtocol;
  readonly host: string;
  readonly port: number;
  readonly username?: string;
  readonly password?: string;
}

/** 代理隧道建连阶段的结构化错误，区分 407/鉴权失败、代理不可达与超时。 */
export class ProxyTunnelError extends Error {
  public readonly reason: 'PROXY_AUTH_REQUIRED' | 'PROXY_UNREACHABLE' | 'PROXY_TIMEOUT';
  public readonly httpStatus: number;

  constructor(
    reason: 'PROXY_AUTH_REQUIRED' | 'PROXY_UNREACHABLE' | 'PROXY_TIMEOUT',
    message: string,
    httpStatus = 0,
  ) {
    super(message);
    this.name = 'ProxyTunnelError';
    this.reason = reason;
    this.httpStatus = httpStatus;
  }
}

/** 本地短路径 UDS / Named Pipe 代理转发桥句柄。 */
export interface LocalProxyForwardBridge {
  /** 本地监听套接字路径（Unix `0600` UDS 或 Windows Named Pipe）。 */
  readonly localSocketPath: string;
  /** 供 `@grpc/grpc-js` 拨号的标准 `unix://` / `unix:` URI。 */
  readonly dialTarget: string;
  /** 幂等关闭本地监听、销毁活跃转发套接字并清理临时套接字目录。 */
  close(): Promise<void>;
}

/**
 * `[Main]` 经 HTTP/HTTPS CONNECT 或 RFC 1928 SOCKS5 CONNECT 代理打开通往 `targetHost:targetPort` 的原始双工套接字。
 *
 * @param proxy - 已解析的上游代理跳点与可选认证凭据
 * @param targetHost - 目标主机名或 IP（IPv6 不含外层方括号亦可）
 * @param targetPort - 目标端口（`1..65535`）
 * @param timeoutMs - 建连与握手总超时毫秒数（默认 `8000`）
 */
export async function openSocketViaProxy(
  proxy: ResolvedProxyHop,
  targetHost: string,
  targetPort: number,
  timeoutMs = 8_000,
): Promise<net.Socket> {
  const cleanTargetHost = targetHost.trim().replace(/^\[|\]$/g, '');
  if (!cleanTargetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new ProxyTunnelError('PROXY_UNREACHABLE', `Invalid tunnel target ${targetHost}:${targetPort}`);
  }
  const effectiveTimeoutMs = Math.max(500, Math.min(30_000, Math.round(timeoutMs)));
  if (proxy.protocol === 'socks5') {
    return openSocketViaSocks5(proxy, cleanTargetHost, targetPort, effectiveTimeoutMs);
  }
  return openSocketViaHttpConnect(proxy, cleanTargetHost, targetPort, effectiveTimeoutMs);
}

/**
 * `[Main]` 创建本机 `0600` 短路径 UDS（Windows 为 Named Pipe）TCP 转发监听，
 * 将每条本地入站连接透明经 {@link openSocketViaProxy} 转发至远端目标。
 */
export async function createLocalProxyForwardBridge(params: {
  readonly proxy: ResolvedProxyHop;
  readonly targetHost: string;
  readonly targetPort: number;
  readonly connectTimeoutMs?: number;
}): Promise<LocalProxyForwardBridge> {
  const endpoint = allocateShortProxyBridgeEndpoint();
  const activeSockets = new Set<net.Socket>();
  let closed = false;

  const server = net.createServer((localSocket) => {
    if (closed) {
      localSocket.destroy();
      return;
    }
    activeSockets.add(localSocket);
    localSocket.pause();

    let upstreamSocket: net.Socket | null = null;
    const cleanupPair = () => {
      activeSockets.delete(localSocket);
      if (upstreamSocket) {
        activeSockets.delete(upstreamSocket);
      }
      if (!localSocket.destroyed) {
        localSocket.destroy();
      }
      if (upstreamSocket && !upstreamSocket.destroyed) {
        upstreamSocket.destroy();
      }
    };

    localSocket.once('error', cleanupPair);
    localSocket.once('close', cleanupPair);

    void openSocketViaProxy(
      params.proxy,
      params.targetHost,
      params.targetPort,
      params.connectTimeoutMs ?? 8_000,
    )
      .then((upstream) => {
        if (closed || localSocket.destroyed) {
          upstream.destroy();
          return;
        }
        upstreamSocket = upstream;
        activeSockets.add(upstream);
        upstream.once('error', cleanupPair);
        upstream.once('close', cleanupPair);
        localSocket.pipe(upstream);
        upstream.pipe(localSocket);
        localSocket.resume();
      })
      .catch(() => {
        cleanupPair();
      });
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => {
        server.removeListener('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        server.removeListener('error', onErr);
        resolve();
      };
      server.once('error', onErr);
      server.once('listening', onListen);
      server.listen(endpoint.localSocketPath);
    });

    if (process.platform !== 'win32') {
      fs.chmodSync(endpoint.localSocketPath, 0o600);
    }
  } catch (err) {
    try {
      server.close();
    } catch {
      // 忽略启动失败回滚异常
    }
    cleanupBridgeEndpoint(endpoint);
    throw err;
  }

  return {
    localSocketPath: endpoint.localSocketPath,
    dialTarget: endpoint.dialTarget,
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      for (const sock of activeSockets) {
        try {
          sock.destroy();
        } catch {
          // 忽略销毁异常
        }
      }
      activeSockets.clear();
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
      cleanupBridgeEndpoint(endpoint);
    },
  };
}

// ==============================
// 私有 HTTP CONNECT 握手实现
// ==============================

const MAX_CONNECT_HEADER_BYTES = 16 * 1024;
const HEADER_TERMINATOR = Buffer.from('\r\n\r\n', 'ascii');

function formatAuthorityHost(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function openSocketViaHttpConnect(
  proxy: ResolvedProxyHop,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    const proxyHost = proxy.host.trim().replace(/^\[|\]$/g, '');
    const socket: net.Socket =
      proxy.protocol === 'https'
        ? tls.connect({
            host: proxyHost,
            port: proxy.port,
            servername: net.isIP(proxyHost) !== 0 ? undefined : proxyHost,
          })
        : net.connect({
            host: proxyHost,
            port: proxy.port,
          });

    let settled = false;
    let buffered: Buffer = Buffer.alloc(0);

    const cleanupListeners = () => {
      clearTimeout(timer);
      socket.removeListener('connect', onConnected);
      socket.removeListener('secureConnect', onConnected);
      socket.removeListener('readable', onReadable);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
      socket.removeListener('end', onEnd);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      socket.destroy();
      reject(err);
    };

    const succeed = (leftover: Buffer) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (leftover.length > 0) {
        socket.unshift(leftover);
      }
      resolve(socket);
    };

    const timer = setTimeout(() => {
      fail(
        new ProxyTunnelError(
          'PROXY_TIMEOUT',
          `HTTP CONNECT proxy handshake timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);

    const onConnected = () => {
      const authority = `${formatAuthorityHost(targetHost)}:${targetPort}`;
      const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        'Proxy-Connection: Keep-Alive',
      ];
      if (proxy.username || proxy.password) {
        const token = Buffer.from(`${proxy.username ?? ''}:${proxy.password ?? ''}`, 'utf8').toString(
          'base64',
        );
        lines.push(`Proxy-Authorization: Basic ${token}`);
      }
      lines.push('', '');
      socket.write(lines.join('\r\n'));
    };

    const onReadable = () => {
      while (!settled) {
        const chunk = socket.read() as Buffer | null;
        if (chunk === null) {
          return;
        }
        buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
        const endIdx = buffered.indexOf(HEADER_TERMINATOR);
        if (endIdx === -1) {
          if (buffered.length > MAX_CONNECT_HEADER_BYTES) {
            fail(
              new ProxyTunnelError(
                'PROXY_UNREACHABLE',
                'HTTP CONNECT proxy response header exceeded 16 KiB limit',
              ),
            );
            return;
          }
          continue;
        }

        const headerText = buffered.subarray(0, endIdx).toString('latin1');
        const leftover = buffered.subarray(endIdx + HEADER_TERMINATOR.length);
        const statusLine = headerText.split('\r\n', 1)[0] ?? '';
        const match = /^HTTP\/\d\.\d\s+(\d{3})(?:\s+(.*))?$/i.exec(statusLine.trim());
        if (!match) {
          fail(
            new ProxyTunnelError(
              'PROXY_UNREACHABLE',
              'Malformed HTTP CONNECT response from proxy server',
            ),
          );
          return;
        }

        const statusCode = Number.parseInt(match[1]!, 10);
        if (statusCode === 407) {
          fail(
            new ProxyTunnelError(
              'PROXY_AUTH_REQUIRED',
              'Proxy server rejected credentials (HTTP 407 Proxy Authentication Required)',
              407,
            ),
          );
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          fail(
            new ProxyTunnelError(
              'PROXY_UNREACHABLE',
              `Proxy server rejected CONNECT tunnel with HTTP ${statusCode}`,
              statusCode,
            ),
          );
          return;
        }
        succeed(leftover);
        return;
      }
    };

    const onError = (err: Error) => {
      fail(new ProxyTunnelError('PROXY_UNREACHABLE', `Proxy connection failed: ${err.message}`));
    };
    const onClose = () => {
      fail(new ProxyTunnelError('PROXY_UNREACHABLE', 'Proxy socket closed during CONNECT handshake'));
    };
    const onEnd = () => {
      fail(new ProxyTunnelError('PROXY_UNREACHABLE', 'Proxy socket ended during CONNECT handshake'));
    };

    socket.once(proxy.protocol === 'https' ? 'secureConnect' : 'connect', onConnected);
    socket.on('readable', onReadable);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.once('end', onEnd);
  });
}

// ==============================
// 私有 RFC 1928 / RFC 1929 SOCKS5 握手实现
// ==============================

class SocketExactReader {
  private buf: Buffer = Buffer.alloc(0);
  private waiter: {
    need: number;
    resolve: (chunk: Buffer) => void;
    reject: (err: Error) => void;
  } | null = null;
  private endedErr: Error | null = null;

  constructor(private readonly socket: net.Socket) {
    this.socket.on('readable', this.onReadable);
    this.socket.once('error', this.onError);
    this.socket.once('close', this.onClose);
    this.socket.once('end', this.onEnd);
  }

  public readExact(length: number): Promise<Buffer> {
    if (length === 0) {
      return Promise.resolve(Buffer.alloc(0));
    }
    this.drainReadable();
    if (this.buf.length >= length) {
      const out = this.buf.subarray(0, length);
      this.buf = this.buf.subarray(length);
      return Promise.resolve(out);
    }
    if (this.endedErr) {
      return Promise.reject(this.endedErr);
    }
    return new Promise<Buffer>((resolve, reject) => {
      this.waiter = { need: length, resolve, reject };
    });
  }

  public detachAndUnshift(): void {
    this.socket.removeListener('readable', this.onReadable);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('close', this.onClose);
    this.socket.removeListener('end', this.onEnd);
    if (this.buf.length > 0) {
      const rest = this.buf;
      this.buf = Buffer.alloc(0);
      this.socket.unshift(rest);
    }
  }

  private drainReadable(): void {
    while (true) {
      const chunk = this.socket.read() as Buffer | null;
      if (chunk === null) {
        return;
      }
      this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    }
  }

  private readonly onReadable = () => {
    this.drainReadable();
    if (this.waiter && this.buf.length >= this.waiter.need) {
      const { need, resolve } = this.waiter;
      this.waiter = null;
      const out = this.buf.subarray(0, need);
      this.buf = this.buf.subarray(need);
      resolve(out);
    }
  };

  private fail(err: Error): void {
    if (!this.endedErr) {
      this.endedErr = err;
    }
    if (this.waiter) {
      const { reject } = this.waiter;
      this.waiter = null;
      reject(this.endedErr);
    }
  }

  private readonly onError = (err: Error) => {
    this.fail(new ProxyTunnelError('PROXY_UNREACHABLE', `SOCKS5 proxy error: ${err.message}`));
  };

  private readonly onClose = () => {
    this.fail(new ProxyTunnelError('PROXY_UNREACHABLE', 'SOCKS5 proxy closed during handshake'));
  };

  private readonly onEnd = () => {
    this.fail(new ProxyTunnelError('PROXY_UNREACHABLE', 'SOCKS5 proxy ended during handshake'));
  };
}

async function openSocketViaSocks5(
  proxy: ResolvedProxyHop,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
): Promise<net.Socket> {
  const proxyHost = proxy.host.trim().replace(/^\[|\]$/g, '');
  const socket = net.connect({ host: proxyHost, port: proxy.port });
  const reader = new SocketExactReader(socket);

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new ProxyTunnelError(
          'PROXY_TIMEOUT',
          `SOCKS5 proxy handshake timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);
  });

  try {
    await Promise.race([
      (async () => {
        await new Promise<void>((resolve, reject) => {
          const onConnect = () => {
            socket.removeListener('error', onErr);
            resolve();
          };
          const onErr = (err: Error) => {
            socket.removeListener('connect', onConnect);
            reject(
              new ProxyTunnelError('PROXY_UNREACHABLE', `SOCKS5 connect failed: ${err.message}`),
            );
          };
          socket.once('connect', onConnect);
          socket.once('error', onErr);
        });

        const hasAuth = Boolean(proxy.username || proxy.password);
        const greeting = hasAuth
          ? Buffer.from([0x05, 0x02, 0x00, 0x02])
          : Buffer.from([0x05, 0x01, 0x00]);
        socket.write(greeting);

        const methodResp = await reader.readExact(2);
        if (methodResp[0] !== 0x05) {
          throw new ProxyTunnelError(
            'PROXY_UNREACHABLE',
            `Invalid SOCKS5 version byte: 0x${methodResp[0]!.toString(16)}`,
          );
        }
        const chosenMethod = methodResp[1]!;
        if (chosenMethod === 0xff) {
          throw new ProxyTunnelError(
            hasAuth ? 'PROXY_AUTH_REQUIRED' : 'PROXY_AUTH_REQUIRED',
            'SOCKS5 proxy requires authentication or rejected offered auth methods',
            407,
          );
        }
        if (chosenMethod === 0x02) {
          const userBytes = Buffer.from(proxy.username ?? '', 'utf8');
          const passBytes = Buffer.from(proxy.password ?? '', 'utf8');
          if (userBytes.length > 255 || passBytes.length > 255) {
            throw new ProxyTunnelError(
              'PROXY_AUTH_REQUIRED',
              'SOCKS5 username or password exceeds 255-byte RFC 1929 limit',
              407,
            );
          }
          const authFrame = Buffer.concat([
            Buffer.from([0x01, userBytes.length]),
            userBytes,
            Buffer.from([passBytes.length]),
            passBytes,
          ]);
          socket.write(authFrame);

          const authResp = await reader.readExact(2);
          if (authResp[0] !== 0x01 || authResp[1] !== 0x00) {
            throw new ProxyTunnelError(
              'PROXY_AUTH_REQUIRED',
              'SOCKS5 proxy rejected username/password credentials',
              407,
            );
          }
        } else if (chosenMethod !== 0x00) {
          throw new ProxyTunnelError(
            'PROXY_UNREACHABLE',
            `Unsupported SOCKS5 auth method: 0x${chosenMethod.toString(16)}`,
          );
        }

        // 构造 RFC 1928 CONNECT 请求（域名走 ATYP 0x03 交由远端代理解析 DNS，防 DNS 泄漏）
        const addrPart = encodeSocks5Address(targetHost);
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        const connectReq = Buffer.concat([
          Buffer.from([0x05, 0x01, 0x00]),
          addrPart,
          portBuf,
        ]);
        socket.write(connectReq);

        const repHeader = await reader.readExact(4);
        if (repHeader[0] !== 0x05) {
          throw new ProxyTunnelError('PROXY_UNREACHABLE', 'Invalid SOCKS5 reply version');
        }
        const repCode = repHeader[1]!;
        if (repCode !== 0x00) {
          throw new ProxyTunnelError(
            'PROXY_UNREACHABLE',
            `SOCKS5 CONNECT failed (reply code 0x${repCode.toString(16)})`,
          );
        }
        const atyp = repHeader[3]!;
        if (atyp === 0x01) {
          await reader.readExact(4 + 2);
        } else if (atyp === 0x04) {
          await reader.readExact(16 + 2);
        } else if (atyp === 0x03) {
          const lenBuf = await reader.readExact(1);
          await reader.readExact(lenBuf[0]! + 2);
        } else {
          throw new ProxyTunnelError(
            'PROXY_UNREACHABLE',
            `Unknown SOCKS5 reply ATYP: 0x${atyp.toString(16)}`,
          );
        }
      })(),
      timeoutPromise,
    ]);

    reader.detachAndUnshift();
    return socket;
  } catch (err) {
    reader.detachAndUnshift();
    socket.destroy();
    throw err;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function encodeSocks5Address(host: string): Buffer {
  if (net.isIPv4(host)) {
    const octets = host.split('.').map((part) => Number.parseInt(part, 10));
    return Buffer.from([0x01, octets[0]!, octets[1]!, octets[2]!, octets[3]!]);
  }
  if (net.isIPv6(host)) {
    return Buffer.concat([Buffer.from([0x04]), parseIpv6Bytes(host)]);
  }
  const domainBytes = Buffer.from(host, 'utf8');
  if (domainBytes.length === 0 || domainBytes.length > 255) {
    throw new ProxyTunnelError('PROXY_UNREACHABLE', `Invalid SOCKS5 target hostname: ${host}`);
  }
  return Buffer.concat([Buffer.from([0x03, domainBytes.length]), domainBytes]);
}

function parseIpv6Bytes(ipv6: string): Buffer {
  const clean = ipv6.split('%', 1)[0]!.toLowerCase();
  const [headStr, tailStr] = clean.split('::');
  const parsePart = (segment: string): number[] => {
    if (!segment) return [];
    const groups: number[] = [];
    for (const piece of segment.split(':')) {
      if (piece.includes('.')) {
        const octets = piece.split('.').map((n) => Number.parseInt(n, 10));
        groups.push(((octets[0]! & 0xff) << 8) | (octets[1]! & 0xff));
        groups.push(((octets[2]! & 0xff) << 8) | (octets[3]! & 0xff));
      } else {
        groups.push(Number.parseInt(piece, 16) & 0xffff);
      }
    }
    return groups;
  };
  const head = parsePart(headStr ?? '');
  const tail = tailStr !== undefined ? parsePart(tailStr) : [];
  const zerosCount = tailStr !== undefined ? Math.max(0, 8 - head.length - tail.length) : 0;
  const full = [...head, ...new Array<number>(zerosCount).fill(0), ...tail];
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) {
    out.writeUInt16BE(full[i] ?? 0, i * 2);
  }
  return out;
}

// ==============================
// 私有短路径 0600 UDS / Named Pipe 端点分配辅助
// ==============================

interface AllocatedBridgeEndpoint {
  readonly tmpDir: string | null;
  readonly localSocketPath: string;
  readonly dialTarget: string;
}

function allocateShortProxyBridgeEndpoint(): AllocatedBridgeEndpoint {
  if (process.platform === 'win32') {
    const rand = crypto.randomBytes(6).toString('hex');
    const pipePath = buildWindowsNamedPipePath(`verdor-pt-${process.pid}-${rand}`);
    assertSocketPathWithinLimit(pipePath);
    return {
      tmpDir: null,
      localSocketPath: pipePath,
      dialTarget: `unix:${pipePath}`,
    };
  }

  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const tmpDir = fs.mkdtempSync(path.join(base, 'zprx-'));
      fs.chmodSync(tmpDir, 0o700);
      const localSocketPath = path.join(tmpDir, 'p.sock');
      if (isSocketPathWithinLimit(localSocketPath)) {
        return {
          tmpDir,
          localSocketPath,
          dialTarget: `unix://${localSocketPath}`,
        };
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // 尝试下一个候选临时目录
    }
  }
  throw new Error(
    `Local proxy bridge socket path exceeds ${MAX_SOCKET_PATH_BYTES} bytes in all temp candidates`,
  );
}

function cleanupBridgeEndpoint(endpoint: AllocatedBridgeEndpoint): void {
  if (endpoint.tmpDir) {
    try {
      fs.rmSync(endpoint.tmpDir, { recursive: true, force: true });
    } catch {
      // 忽略清理异常
    }
  }
}
