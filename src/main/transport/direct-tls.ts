import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import * as grpc from '@grpc/grpc-js';
import { ZEPHYR_METADATA_KEYS } from '../../shared/proto-types';
import type { DirectTcpRemoteConfig } from '../../shared/types';
import {
  createBaseChannelOptions,
  type DialedTransport,
  type TlsPinningParams,
  type TlsPinningResult,
} from './types';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/**
 * Normalizes a SHA-256 certificate fingerprint string into lowercase bare hex
 * by stripping colons, optional `sha256:` prefix, and whitespace.
 */
export function normalizeSha256Hex(raw: string): string {
  const stripped = raw.trim().replace(/^sha-?256[:=]/i, '');
  return stripped.toLowerCase().replace(/:/g, '').replace(/\s+/g, '');
}

export function isValidSha256Hex(normalizedHex: string): boolean {
  return SHA256_HEX_RE.test(normalizedHex);
}

function derToPemCertificate(der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * Verifies a TLS peer certificate's raw DER bytes against a pinned SHA-256 hex fingerprint
 * using constant-time comparison. Returns `undefined` when matched, or an `Error` on mismatch.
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

export function parseHostPort(address: string): { host: string; port: number } {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new Error('Remote Direct TLS address is empty');
  }
  // Handle IPv6 [::1]:7443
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
 * Performs a TLS 1.3 leaf-certificate fingerprint verification before creating the gRPC channel
 * and extracts the verified PEM chain so OpenSSL trusts the pinned self-signed cert while
 * `checkServerIdentity` re-verifies the exact SHA-256 fingerprint on every gRPC handshake.
 */
export async function probeAndPinTlsCertificates(
  params: TlsPinningParams,
): Promise<TlsPinningResult> {
  const { address, certSha256, serverName, timeoutMs = 5_000 } = params;
  const expectedHex = normalizeSha256Hex(certSha256);
  if (!isValidSha256Hex(expectedHex)) {
    throw new Error(
      `Invalid certSha256 fingerprint "${certSha256}": expected 64 lowercase hex characters`,
    );
  }

  const { host, port } = parseHostPort(address);
  const sslTargetName = serverName?.trim() || (net.isIP(host) !== 0 ? 'localhost' : host);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const socket = tls.connect({
      host,
      port,
      minVersion: 'TLSv1.3',
      ALPNProtocols: ['h2'],
      rejectUnauthorized: false,
      servername: sslTargetName,
    });

    const timer = setTimeout(() => {
      socket.destroy();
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
 * ChannelCredentials enforcing TLS 1.3 + mandatory constant-time SHA-256 leaf-certificate
 * pinning on every handshake/reconnect.
 *
 * Electron ships BoringSSL, which rejects non-CA self-signed leaf certificates before
 * `checkServerIdentity` runs even when passed in `rootCerts`. By performing TLS 1.3
 * handshake and verifying `leaf.raw` SHA-256 before releasing the socket to gRPC HTTP/2,
 * pinning remains cryptographically strict across both Node OpenSSL and Electron BoringSSL.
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

/**
 * Dials a remote Daemon via mandatory TLS 1.3 + SHA-256 leaf-cert pinning + Bearer token metadata.
 */
export async function dialDirectTlsTransport(
  config: DirectTcpRemoteConfig,
): Promise<DialedTransport> {
  const { address, certSha256, bearerToken, serverName } = config;
  const { pinnedRootCerts, expectedHex, sslTargetName } = await probeAndPinTlsCertificates({
    address,
    certSha256,
    serverName,
  });

  const sslCreds = new PinnedTlsChannelCredentials(expectedHex, sslTargetName, pinnedRootCerts);
  const trimmedToken = bearerToken.trim();

  const callCreds = grpc.credentials.createFromMetadataGenerator((_params, callback) => {
    const md = new grpc.Metadata();
    if (trimmedToken) {
      md.set(ZEPHYR_METADATA_KEYS.authorization, `Bearer ${trimmedToken}`);
    }
    callback(null, md);
  });

  const credentials = grpc.credentials.combineChannelCredentials(sslCreds, callCreds);
  const dialTarget = address.trim();

  return {
    dialTarget,
    credentials,
    channelOptions: createBaseChannelOptions({
      'grpc.ssl_target_name_override': sslTargetName,
    }),
    endpointAddress: dialTarget,
    transportLabel: 'Direct TLS TCP',
  };
}
