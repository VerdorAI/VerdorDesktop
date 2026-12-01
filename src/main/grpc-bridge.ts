import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import * as grpc from '@grpc/grpc-js';

import {
  loadZephyrCorePackage,
  ZEPHYR_METADATA_KEYS,
  ZEPHYR_PROTOCOL_VERSION,
  type BackgroundServerFrame__Output,
  type BackgroundServiceClient,
  type ConfigServiceClient,
  type NodeServiceClient,
  type NoticeFrame__Output,
  type NoticeServiceClient,
  type SendSessionCommandRequest,
  type SessionServerFrame__Output,
  type SessionServiceClient,
  type WorkspaceServiceClient,
  type ZephyrCoreGrpcPackage,
} from '../shared/proto-types';
import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  DeleteSessionResponse__Output,
  DirectTcpRemoteConfig,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetSessionSnapshotResponse__Output,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  MentionCandidate__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundFrame,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  SshTunnelRemoteConfig,
  TaskScope,
  WorktreeInfo__Output,
} from '../shared/types';
import { MAX_SOCKET_PATH_BYTES, resolveProtoRootDir } from './discovery';

export type GrpcBridgeTarget =
  | { kind: 'uds'; socketPath: string }
  | { kind: 'direct_tcp'; config: DirectTcpRemoteConfig }
  | { kind: 'ssh_tunnel'; config: SshTunnelRemoteConfig };

export interface GrpcBridgeOptions {
  clientId: string;
  clientVersion?: string;
  protoRootDir?: string;
}

export interface GrpcBridgeEvents {
  notice: (frame: NoticeFrame__Output) => void;
  sessionFrame: (frame: SessionServerFrame__Output) => void;
  sessionSnapshotRefresh: (payload: SessionSnapshotRefreshEvent) => void;
  backgroundFrame: (frame: SerializedBackgroundFrame) => void;
  streamError: (info: { stream: string; key?: string; error: string }) => void;
}

const DEFAULT_RPC_TIMEOUT_MS = 15_000;
const HANDSHAKE_TIMEOUT_MS = 5_000;

export function normalizeSha256Hex(raw: string): string {
  return raw.trim().toLowerCase().replace(/:/g, '').replace(/\s+/g, '');
}

function derToPemCertificate(der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

export function verifyPeerCertificateFingerprint(
  cert: tls.PeerCertificate | tls.DetailedPeerCertificate,
  expectedHex: string,
): Error | undefined {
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

function parseHostPort(address: string): { host: string; port: number } {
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
async function probeAndPinTlsCertificates(
  address: string,
  expectedSha256Raw: string,
  serverName?: string,
  timeoutMs = 5_000,
): Promise<{ pinnedRootCerts: Buffer; expectedHex: string; sslTargetName: string }> {
  const expectedHex = normalizeSha256Hex(expectedSha256Raw);
  if (!/^[0-9a-f]{64}$/.test(expectedHex)) {
    throw new Error(
      `Invalid certSha256 fingerprint "${expectedSha256Raw}": expected 64 lowercase hex characters`,
    );
  }

  const { host, port } = parseHostPort(address);
  const sslTargetName =
    serverName?.trim() || (net.isIP(host) !== 0 ? 'localhost' : host);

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
      finish(() => reject(new Error(`Direct TLS connection to ${address} failed: ${err.message}`)));
    });
  });
}

function serializeBackgroundFrame(
  frame: BackgroundServerFrame__Output,
): SerializedBackgroundFrame {
  return {
    taskId: frame.taskId,
    offset: frame.offset,
    timestampUnixMs: frame.timestampUnixMs,
    event: frame.event,
    ptyOutput: frame.ptyOutput
      ? {
          data:
            frame.ptyOutput.data instanceof Uint8Array
              ? new Uint8Array(
                  frame.ptyOutput.data.buffer,
                  frame.ptyOutput.data.byteOffset,
                  frame.ptyOutput.data.byteLength,
                )
              : new Uint8Array(Buffer.from(frame.ptyOutput.data)),
        }
      : null,
    ptyResized: frame.ptyResized ?? null,
    taskStateChanged: frame.taskStateChanged ?? null,
    viewportOwnerChanged: frame.viewportOwnerChanged ?? null,
    heartbeat: frame.heartbeat ?? null,
  };
}

function formatGrpcError(err: grpc.ServiceError | Error): Error {
  if ('code' in err && typeof err.code === 'number') {
    const details = err.details || err.message;
    const wrapped = new Error(`[gRPC ${grpc.status[err.code] ?? err.code}] ${details}`);
    (wrapped as Error & { grpcCode?: number }).grpcCode = err.code;
    return wrapped;
  }
  return err;
}

/**
 * Unified `@grpc/grpc-js` client bridge for all 6 `zephyr.core.v1` services
 * and 3 server-streaming channels (Notices, Sessions, Background PTYs).
 */
export class ZephyrGrpcBridge extends EventEmitter {
  private readonly clientId: string;
  private readonly clientVersion: string;
  private readonly pkg: ZephyrCoreGrpcPackage;

  private nodeClient: NodeServiceClient | null = null;
  private noticeClient: NoticeServiceClient | null = null;
  private sessionClient: SessionServiceClient | null = null;
  private backgroundClient: BackgroundServiceClient | null = null;
  private workspaceClient: WorkspaceServiceClient | null = null;
  private configClient: ConfigServiceClient | null = null;

  private connected = false;
  private endpointAddress = '';
  private transportLabel = '';

  // Managed SSH tunnel state (only populated for ssh_tunnel target)
  private sshProcess: ChildProcess | null = null;
  private sshTempDir: string | null = null;

  // Active server streams
  private noticesStream: grpc.ClientReadableStream<NoticeFrame__Output> | null = null;
  private readonly sessionStreams = new Map<
    string,
    { stream: grpc.ClientReadableStream<SessionServerFrame__Output>; lastSeq: bigint }
  >();
  private readonly backgroundStreams = new Map<
    string,
    grpc.ClientReadableStream<BackgroundServerFrame__Output>
  >();

  constructor(options: GrpcBridgeOptions) {
    super();
    this.clientId = options.clientId;
    this.clientVersion = options.clientVersion ?? '0.1.0';
    const protoRoot = resolveProtoRootDir(options.protoRootDir);
    this.pkg = loadZephyrCorePackage(protoRoot);
  }

  public get isConnected(): boolean {
    return this.connected;
  }

  public get currentEndpoint(): string {
    return this.endpointAddress;
  }

  public get currentTransportLabel(): string {
    return this.transportLabel;
  }

  public getClientId(): string {
    return this.clientId;
  }

  public async connect(target: GrpcBridgeTarget): Promise<HandshakeResponse__Output> {
    await this.disconnect();

    let dialTarget: string;
    let credentials: grpc.ChannelCredentials;
    const channelOptions: grpc.ChannelOptions = {
      'grpc.keepalive_time_ms': 20_000,
      'grpc.keepalive_timeout_ms': 10_000,
      'grpc.keepalive_permit_without_calls': 1,
    };

    try {
      if (target.kind === 'uds') {
        const sockPath = path.resolve(target.socketPath);
        dialTarget = `unix://${sockPath}`;
        credentials = grpc.credentials.createInsecure();
        this.endpointAddress = sockPath;
        this.transportLabel = 'Local UDS';
      } else if (target.kind === 'direct_tcp') {
        const { address, certSha256, bearerToken, serverName } = target.config;
        const { pinnedRootCerts, expectedHex, sslTargetName } =
          await probeAndPinTlsCertificates(address, certSha256, serverName);

        const sslCreds = grpc.credentials.createSsl(pinnedRootCerts, null, null, {
          checkServerIdentity: (_host, cert) =>
            verifyPeerCertificateFingerprint(cert, expectedHex),
        });
        const trimmedToken = bearerToken.trim();

        const callCreds = grpc.credentials.createFromMetadataGenerator((_params, callback) => {
          const md = new grpc.Metadata();
          if (trimmedToken) {
            md.set(ZEPHYR_METADATA_KEYS.authorization, `Bearer ${trimmedToken}`);
          }
          callback(null, md);
        });
        credentials = grpc.credentials.combineChannelCredentials(sslCreds, callCreds);
        channelOptions['grpc.ssl_target_name_override'] = sslTargetName;
        dialTarget = address.trim();
        this.endpointAddress = dialTarget;
        this.transportLabel = 'Direct TLS TCP';
      } else {
        const localSock = await this.startSshTunnel(target.config);
        dialTarget = `unix://${localSock}`;
        credentials = grpc.credentials.createInsecure();
        this.endpointAddress = `${target.config.sshTarget} -> ${target.config.remoteSocketPath}`;
        this.transportLabel = 'SSH UDS Tunnel';
      }

      const v1 = this.pkg.zephyr.core.v1;
      this.nodeClient = new v1.NodeService(dialTarget, credentials, channelOptions);
      this.noticeClient = new v1.NoticeService(dialTarget, credentials, channelOptions);
      this.sessionClient = new v1.SessionService(dialTarget, credentials, channelOptions);
      this.backgroundClient = new v1.BackgroundService(dialTarget, credentials, channelOptions);
      this.workspaceClient = new v1.WorkspaceService(dialTarget, credentials, channelOptions);
      this.configClient = new v1.ConfigService(dialTarget, credentials, channelOptions);

      const handshake = await this.handshake();
      this.connected = true;
      return handshake;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  public async disconnect(): Promise<void> {
    this.connected = false;

    if (this.noticesStream) {
      try {
        this.noticesStream.cancel();
      } catch {
        // ignore cancel errors
      }
      this.noticesStream = null;
    }

    for (const [, entry] of this.sessionStreams) {
      try {
        entry.stream.cancel();
      } catch {
        // ignore
      }
    }
    this.sessionStreams.clear();

    for (const [, stream] of this.backgroundStreams) {
      try {
        stream.cancel();
      } catch {
        // ignore
      }
    }
    this.backgroundStreams.clear();

    const clients = [
      this.nodeClient,
      this.noticeClient,
      this.sessionClient,
      this.backgroundClient,
      this.workspaceClient,
      this.configClient,
    ];
    this.nodeClient = null;
    this.noticeClient = null;
    this.sessionClient = null;
    this.backgroundClient = null;
    this.workspaceClient = null;
    this.configClient = null;

    for (const client of clients) {
      if (client) {
        try {
          client.close();
        } catch {
          // ignore
        }
      }
    }

    await this.stopSshTunnel();
    this.endpointAddress = '';
    this.transportLabel = '';
  }

  private async startSshTunnel(cfg: SshTunnelRemoteConfig): Promise<string> {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zssh-'));
    const localSock = path.join(tmpDir, 't.sock');
    if (Buffer.byteLength(localSock, 'utf8') >= MAX_SOCKET_PATH_BYTES) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw new Error(`SSH tunnel local socket path exceeds ${MAX_SOCKET_PATH_BYTES} bytes: ${localSock}`);
    }

    const args = [
      '-N',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'BatchMode=yes',
      '-o',
      'ServerAliveInterval=15',
      '-L',
      `${localSock}:${cfg.remoteSocketPath}`,
    ];
    if (cfg.sshPort && cfg.sshPort > 0) {
      args.push('-p', String(cfg.sshPort));
    }
    if (cfg.identityFile?.trim()) {
      args.push('-i', cfg.identityFile.trim());
    }
    args.push(cfg.sshTarget.trim());

    this.sshTempDir = tmpDir;
    const child = spawn('ssh', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.sshProcess = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 2048) {
        stderrBuf = stderrBuf.slice(-2048);
      }
    });

    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearInterval(poll);
        clearTimeout(timeout);
        if (err) reject(err);
        else resolve();
      };

      child.once('error', (err) => {
        finish(new Error(`Failed to spawn ssh tunnel: ${err.message}`));
      });
      child.once('exit', (code, signal) => {
        finish(
          new Error(
            `SSH tunnel exited prematurely (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${stderrBuf.trim()}`,
          ),
        );
      });

      const poll = setInterval(() => {
        if (fs.existsSync(localSock)) {
          finish();
        }
      }, 50);

      const timeout = setTimeout(() => {
        finish(new Error(`Timed out waiting for SSH tunnel socket ${localSock}: ${stderrBuf.trim()}`));
      }, 10_000);
    });

    return localSock;
  }

  private async stopSshTunnel(): Promise<void> {
    const proc = this.sshProcess;
    this.sshProcess = null;
    if (proc && !proc.killed && proc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 2_000);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          proc.kill('SIGTERM');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    const tmpDir = this.sshTempDir;
    this.sshTempDir = null;
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private buildMetadata(): grpc.Metadata {
    const md = new grpc.Metadata();
    md.set(ZEPHYR_METADATA_KEYS.clientKind, 'desktop');
    md.set(ZEPHYR_METADATA_KEYS.clientId, this.clientId);
    return md;
  }

  private buildCallOptions(timeoutMs = DEFAULT_RPC_TIMEOUT_MS): grpc.CallOptions {
    return {
      deadline: new Date(Date.now() + timeoutMs),
    };
  }

  private requireClient<T>(client: T | null, name: string): T {
    if (!client) {
      throw new Error(`Not connected to ZephyrDaemon (${name} unavailable)`);
    }
    return client;
  }

  // ---------------------------------------------------------------------------
  // NodeService
  // ---------------------------------------------------------------------------

  public handshake(): Promise<HandshakeResponse__Output> {
    const client = this.requireClient(this.nodeClient, 'NodeService');
    return new Promise((resolve, reject) => {
      client.handshake(
        {
          clientKind: 'desktop',
          clientId: this.clientId,
          clientVersion: this.clientVersion,
          protocolVersion: ZEPHYR_PROTOCOL_VERSION,
        },
        this.buildMetadata(),
        this.buildCallOptions(HANDSHAKE_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty HandshakeResponse from ZephyrDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public listHarnesses(forceProbe = false): Promise<HarnessInfo__Output[]> {
    const client = this.requireClient(this.nodeClient, 'NodeService');
    return new Promise((resolve, reject) => {
      client.listHarnesses(
        { forceProbe },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.harnesses ?? []);
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // NoticeService
  // ---------------------------------------------------------------------------

  public startWatchNotices(afterNoticeId: string | number = 0): void {
    const client = this.requireClient(this.noticeClient, 'NoticeService');
    if (this.noticesStream) {
      try {
        this.noticesStream.cancel();
      } catch {
        // ignore
      }
      this.noticesStream = null;
    }

    const stream = client.watchNotices({ afterNoticeId }, this.buildMetadata());
    this.noticesStream = stream;

    stream.on('data', (frame: NoticeFrame__Output) => {
      this.emit('notice', frame);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.emit('streamError', { stream: 'notices', error: formatGrpcError(err).message });
    });
    stream.on('end', () => {
      if (this.noticesStream === stream) {
        this.noticesStream = null;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // SessionService
  // ---------------------------------------------------------------------------

  public createSession(req: CreateSessionInput): Promise<SessionSummary__Output> {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    return new Promise((resolve, reject) => {
      client.createSession(
        {
          workspaceRoot: req.workspaceRoot,
          harnessKind: req.harnessKind,
          title: req.title ?? '',
          worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
          worktreeBranch: req.worktreeBranch ?? '',
          modelProvider: req.modelProvider ?? '',
          modelId: req.modelId ?? '',
        },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('CreateSession returned empty session'));
            return;
          }
          resolve(res.session);
        },
      );
    });
  }

  public listSessions(workspaceRoot = ''): Promise<SessionSummary__Output[]> {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    return new Promise((resolve, reject) => {
      client.listSessions(
        { workspaceRoot, limit: 200, offset: 0 },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.sessions ?? []);
        },
      );
    });
  }

  public getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
  ): Promise<GetSessionSnapshotResponse__Output> {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    return new Promise((resolve, reject) => {
      client.getSessionSnapshot(
        { sessionId, recentEventLimit },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error(`Empty snapshot for session ${sessionId}`));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public deleteSession(req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output> {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    this.unwatchSession(req.sessionId);
    return new Promise((resolve, reject) => {
      client.deleteSession(
        {
          sessionId: req.sessionId,
          cleanupWorktree: Boolean(req.cleanupWorktree),
          forceDirtyWorktree: Boolean(req.forceDirtyWorktree),
        },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              deleted: false,
              worktreeRemoved: false,
              killedTaskCount: 0,
            },
          );
        },
      );
    });
  }

  public watchSession(sessionId: string, afterSeq: string | number = 0): void {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    this.unwatchSession(sessionId);

    const initialSeq = BigInt(afterSeq || 0);
    const stream = client.watchSession(
      { sessionId, afterSeq: initialSeq.toString() },
      this.buildMetadata(),
    );
    const entry = { stream, lastSeq: initialSeq };
    this.sessionStreams.set(sessionId, entry);

    stream.on('data', (frame: SessionServerFrame__Output) => {
      const seqNum = BigInt(frame.seq || '0');
      if (seqNum > entry.lastSeq) {
        entry.lastSeq = seqNum;
      }
      this.emit('sessionFrame', frame);

      // Automatic StreamGapEvent recovery: fetch full snapshot & re-subscribe from latest_seq
      if (frame.event === 'streamGap' && frame.streamGap) {
        void this.recoverSessionFromStreamGap(sessionId);
      }
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.emit('streamError', {
        stream: 'session',
        key: sessionId,
        error: formatGrpcError(err).message,
      });
    });

    stream.on('end', () => {
      const active = this.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        this.sessionStreams.delete(sessionId);
      }
    });
  }

  private async recoverSessionFromStreamGap(sessionId: string): Promise<void> {
    if (!this.connected) {
      return;
    }
    try {
      const snapshot = await this.getSessionSnapshot(sessionId, 200);
      const payload: SessionSnapshotRefreshEvent = {
        sessionId,
        snapshot,
        reason: 'stream_gap',
      };
      this.emit('sessionSnapshotRefresh', payload);
      if (this.connected) {
        this.watchSession(sessionId, snapshot.latestSeq || '0');
      }
    } catch (err) {
      this.emit('streamError', {
        stream: 'session',
        key: sessionId,
        error: `StreamGap snapshot recovery failed: ${(err as Error).message}`,
      });
    }
  }

  public unwatchSession(sessionId: string): void {
    const existing = this.sessionStreams.get(sessionId);
    if (existing) {
      this.sessionStreams.delete(sessionId);
      try {
        existing.stream.cancel();
      } catch {
        // ignore
      }
    }
  }

  public sendSessionCommand(
    req: SendSessionCommandInput,
  ): Promise<SendSessionCommandResponse__Output> {
    const client = this.requireClient(this.sessionClient, 'SessionService');
    const payload: SendSessionCommandRequest = {
      sessionId: req.sessionId,
      clientCmdId: req.clientCmdId || crypto.randomUUID(),
    };
    if (req.submitTurn) {
      payload.submitTurn = {
        prompt: req.submitTurn.prompt,
        mentions: req.submitTurn.mentions ?? [],
        modelProvider: req.submitTurn.modelProvider ?? '',
        modelId: req.submitTurn.modelId ?? '',
      };
    } else if (req.steer) {
      payload.steer = { text: req.steer.text };
    } else if (req.followUp) {
      payload.followUp = { text: req.followUp.text };
    } else if (req.interrupt) {
      payload.interrupt = {
        turnId: req.interrupt.turnId ?? '',
        reason: req.interrupt.reason ?? 'user_interrupt',
      };
    } else if (req.resolveApproval) {
      payload.resolveApproval = {
        approvalId: req.resolveApproval.approvalId,
        decision: req.resolveApproval.decision,
        updatedInputJson: req.resolveApproval.updatedInputJson ?? '',
        reason: req.resolveApproval.reason ?? '',
      };
    } else if (req.slashCommand) {
      payload.slashCommand = {
        name: req.slashCommand.name,
        args: req.slashCommand.args ?? [],
        rawInput: req.slashCommand.rawInput ?? '',
      };
    }

    return new Promise((resolve, reject) => {
      client.sendSessionCommand(
        payload,
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty SendSessionCommandResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // BackgroundService (User Interactive PTY & background tasks)
  // ---------------------------------------------------------------------------

  public createUserTerminal(req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }): Promise<BackgroundTaskSummary__Output> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    return new Promise((resolve, reject) => {
      client.createUserTerminal(
        {
          workspaceRoot: req.workspaceRoot,
          shell: req.shell ?? '',
          cols: req.cols,
          rows: req.rows,
          title: req.title ?? '',
        },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.task) {
            reject(new Error('CreateUserTerminal returned empty task'));
            return;
          }
          resolve(res.task);
        },
      );
    });
  }

  public listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }): Promise<BackgroundTaskSummary__Output[]> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    return new Promise((resolve, reject) => {
      client.listBackgroundTasks(
        {
          sessionId: req?.sessionId ?? '',
          workspaceRoot: req?.workspaceRoot ?? '',
          scope: req?.scope ?? 'TASK_SCOPE_UNSPECIFIED',
        },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.tasks ?? []);
        },
      );
    });
  }

  public watchBackground(taskId: string, afterOffset: string | number = 0): void {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    this.unwatchBackground(taskId);

    const stream = client.watchBackground(
      { taskId, afterOffset: String(afterOffset || 0) },
      this.buildMetadata(),
    );
    this.backgroundStreams.set(taskId, stream);

    stream.on('data', (frame: BackgroundServerFrame__Output) => {
      this.emit('backgroundFrame', serializeBackgroundFrame(frame));
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.emit('streamError', {
        stream: 'background',
        key: taskId,
        error: formatGrpcError(err).message,
      });
    });
    stream.on('end', () => {
      if (this.backgroundStreams.get(taskId) === stream) {
        this.backgroundStreams.delete(taskId);
      }
    });
  }

  public unwatchBackground(taskId: string): void {
    const existing = this.backgroundStreams.get(taskId);
    if (existing) {
      this.backgroundStreams.delete(taskId);
      try {
        existing.cancel();
      } catch {
        // ignore
      }
    }
  }

  public writePtyInput(
    taskId: string,
    data: string | Uint8Array,
  ): Promise<ControlBackgroundResponse__Output> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    return new Promise((resolve, reject) => {
      client.controlBackground(
        { taskId, writePtyInput: { data: buf } },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public resizePty(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    return new Promise((resolve, reject) => {
      client.controlBackground(
        { taskId, resizePty: { cols, rows } },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    return new Promise((resolve, reject) => {
      client.controlBackground(
        { taskId, claimViewport: { cols, rows } },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public killBackgroundTask(
    taskId: string,
    force = false,
  ): Promise<ControlBackgroundResponse__Output> {
    const client = this.requireClient(this.backgroundClient, 'BackgroundService');
    this.unwatchBackground(taskId);
    return new Promise((resolve, reject) => {
      client.controlBackground(
        { taskId, killTask: { force } },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // WorkspaceService
  // ---------------------------------------------------------------------------

  public completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
  ): Promise<MentionCandidate__Output[]> {
    const client = this.requireClient(this.workspaceClient, 'WorkspaceService');
    return new Promise((resolve, reject) => {
      client.completeMention(
        { workspaceRoot, query, limit },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.candidates ?? []);
        },
      );
    });
  }

  public getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output> {
    const client = this.requireClient(this.workspaceClient, 'WorkspaceService');
    return new Promise((resolve, reject) => {
      client.getGitStatus(
        { workspaceRoot },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              isGitRepo: false,
              branch: '',
              headCommit: '',
              dirty: false,
              ahead: 0,
              behind: 0,
              changes: [],
            },
          );
        },
      );
    });
  }

  public listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]> {
    const client = this.requireClient(this.workspaceClient, 'WorkspaceService');
    return new Promise((resolve, reject) => {
      client.listWorktrees(
        { workspaceRoot },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.worktrees ?? []);
        },
      );
    });
  }

  public listSkills(workspaceRoot: string): Promise<SkillInfo__Output[]> {
    const client = this.requireClient(this.workspaceClient, 'WorkspaceService');
    return new Promise((resolve, reject) => {
      client.listSkills(
        { workspaceRoot },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.skills ?? []);
        },
      );
    });
  }

  public listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]> {
    const client = this.requireClient(this.workspaceClient, 'WorkspaceService');
    return new Promise((resolve, reject) => {
      client.listCommands(
        { sessionId },
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.commands ?? []);
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // ConfigService (strictly redacted)
  // ---------------------------------------------------------------------------

  public getConfigSummary(): Promise<GetConfigSummaryResponse__Output> {
    const client = this.requireClient(this.configClient, 'ConfigService');
    return new Promise((resolve, reject) => {
      client.getConfigSummary(
        {},
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetConfigSummaryResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public getIdentity(): Promise<GetIdentityResponse__Output> {
    const client = this.requireClient(this.configClient, 'ConfigService');
    return new Promise((resolve, reject) => {
      client.getIdentity(
        {},
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetIdentityResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public getDiagnostics(): Promise<GetDiagnosticsResponse__Output> {
    const client = this.requireClient(this.configClient, 'ConfigService');
    return new Promise((resolve, reject) => {
      client.getDiagnostics(
        {},
        this.buildMetadata(),
        this.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetDiagnosticsResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }
}
