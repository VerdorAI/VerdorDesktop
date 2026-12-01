import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type {
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  EphemeralConnectionConfig,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  LocalDaemonProbeResult,
  PersistentConnectionConfig,
  RemoteConnectionConfig,
} from '../shared/types';
import {
  DesktopStore,
  findZephyrDaemonBinary,
  MAX_SOCKET_PATH_BYTES,
  readEndpointRecord,
  resolveZephyrPaths,
  type ResolvedZephyrPaths,
} from './discovery';
import { ZephyrGrpcBridge } from './grpc-bridge';

export interface ConnectionManagerOptions {
  homeDir?: string;
  machineId?: string;
  daemonBinaryPath?: string;
  protoRootDir?: string;
  clientId?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createShortSidecarSocketDir(): { dir: string; socketPath: string } {
  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const dir = fs.mkdtempSync(path.join(base, 'zeph-'));
      if (process.platform !== 'win32') {
        fs.chmodSync(dir, 0o700);
      }
      const socketPath = path.join(dir, 's.sock');
      // Leave margin for ZephyrDaemon's `<socket>.tmp.<pid>` takeover path (< 100 bytes)
      if (Buffer.byteLength(`${socketPath}.tmp.9999999`, 'utf8') < MAX_SOCKET_PATH_BYTES) {
        return { dir, socketPath };
      }
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // try next candidate
    }
  }
  throw new Error('Unable to allocate a temporary Unix socket path under 100 bytes');
}

/**
 * Orchestrates the three official ZephyrDesktop connection modes:
 * 1. `persistent`: Discover & handshake local persistent Daemon (optional detached auto-start)
 * 2. `ephemeral`: Spawn isolated `zephyr daemon --ephemeral --socket <tmp.sock>` sidecar
 *                 without touching daemon.lock or endpoint.json; teardown on disconnect/quit
 * 3. `remote`: Connect directly to remote Daemon via Direct TLS TCP (pinned certSha256 + Bearer)
 *              or managed SSH UDS tunnel without spawning any local daemon
 */
export class ConnectionManager extends EventEmitter {
  private readonly paths: ResolvedZephyrPaths;
  private readonly store: DesktopStore;
  private readonly bridge: ZephyrGrpcBridge;
  private readonly explicitDaemonBinary?: string;

  private state: ConnectionState;
  private ephemeralProc: ChildProcess | null = null;
  private ephemeralTmpDir: string | null = null;
  private ephemeralPid: number | null = null;

  constructor(options: ConnectionManagerOptions = {}) {
    super();
    this.paths = resolveZephyrPaths({
      homeDir: options.homeDir,
      machineId: options.machineId,
    });
    this.store = new DesktopStore(this.paths);
    this.explicitDaemonBinary = options.daemonBinaryPath;

    const clientId = options.clientId || this.store.loadPreferences().clientId;
    this.bridge = new ZephyrGrpcBridge({
      clientId,
      protoRootDir: options.protoRootDir,
    });

    this.state = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };

    // Re-emit bridge streaming events for IPC / consumers
    this.bridge.on('notice', (frame) => this.emit('notice', frame));
    this.bridge.on('sessionFrame', (frame) => this.emit('sessionFrame', frame));
    this.bridge.on('sessionSnapshotRefresh', (payload) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.bridge.on('backgroundFrame', (frame) => this.emit('backgroundFrame', frame));
    this.bridge.on('streamError', (info) => this.emit('streamError', info));
  }

  public getBridge(): ZephyrGrpcBridge {
    return this.bridge;
  }

  public getStore(): DesktopStore {
    return this.store;
  }

  public getPaths(): ResolvedZephyrPaths {
    return this.paths;
  }

  public getState(): ConnectionState {
    return {
      ...this.state,
      harnesses: [...this.state.harnesses],
    };
  }

  public getEphemeralSidecarPid(): number | null {
    return this.ephemeralPid;
  }

  private updateState(patch: Partial<ConnectionState>): ConnectionState {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    this.emit('stateChanged', snapshot);
    return snapshot;
  }

  public resolveDaemonBinary(): string | null {
    return findZephyrDaemonBinary(
      this.explicitDaemonBinary ? [this.explicitDaemonBinary] : [],
    );
  }

  /**
   * Probes whether a local persistent ZephyrDaemon is advertised and responsive via endpoint.json.
   */
  public async probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    const daemonBinaryPath = this.resolveDaemonBinary();
    const base: LocalDaemonProbeResult = {
      hostHash: this.paths.hostHash,
      endpointFile: this.paths.endpointFile,
      endpointFound: false,
      endpoint: null,
      daemonBinaryPath,
      alive: false,
      handshake: null,
      error: null,
    };

    let endpoint;
    try {
      endpoint = readEndpointRecord(this.paths.endpointFile);
    } catch (err) {
      return {
        ...base,
        error: (err as Error).message,
      };
    }

    if (!endpoint) {
      return base;
    }

    base.endpointFound = true;
    base.endpoint = endpoint;

    const probeBridge = new ZephyrGrpcBridge({
      clientId: `${this.state.clientId}-probe`,
    });
    try {
      const hs = await probeBridge.connect({
        kind: 'uds',
        socketPath: endpoint.address,
      });
      return {
        ...base,
        alive: true,
        handshake: hs,
      };
    } catch (err) {
      return {
        ...base,
        alive: false,
        error: (err as Error).message,
      };
    } finally {
      await probeBridge.disconnect();
    }
  }

  public async connect(config: ConnectionConfig): Promise<ConnectionState> {
    // Always cleanly tear down previous connection and any previous ephemeral sidecar first
    await this.disconnect();

    this.updateState({
      status: 'connecting',
      mode: config.mode,
      error: null,
      handshake: null,
      harnesses: [],
    });

    try {
      let handshake: HandshakeResponse__Output;
      let transportLabel: string;

      if (config.mode === 'persistent') {
        handshake = await this.connectPersistent(config);
        transportLabel = '常驻 Daemon (UDS)';
      } else if (config.mode === 'ephemeral') {
        handshake = await this.connectEphemeral(config);
        transportLabel = '临时边车 (--ephemeral UDS)';
      } else {
        handshake = await this.connectRemote(config);
        transportLabel =
          config.remote.transport === 'direct_tcp'
            ? '纯远控 (Direct TLS + Pin)'
            : '纯远控 (SSH UDS Tunnel)';
      }

      let harnesses: HarnessInfo__Output[] = [];
      try {
        harnesses = await this.bridge.listHarnesses(false);
      } catch {
        harnesses = [];
      }

      // Open daemon-wide notice stream
      this.bridge.startWatchNotices(0);

      // Persist lastMode UI preference (non-secret)
      try {
        this.store.updatePreferences({ lastMode: config.mode });
      } catch {
        // non-fatal preference persistence failure
      }

      return this.updateState({
        status: 'connected',
        mode: config.mode,
        transportLabel,
        endpointAddress: this.bridge.currentEndpoint,
        handshake,
        harnesses,
        error: null,
        connectedAtUnixMs: Date.now(),
      });
    } catch (err) {
      await this.bridge.disconnect();
      await this.stopEphemeralSidecar();
      return this.updateState({
        status: 'error',
        mode: config.mode,
        transportLabel: '',
        endpointAddress: '',
        handshake: null,
        harnesses: [],
        error: (err as Error).message,
        connectedAtUnixMs: null,
      });
    }
  }

  public async disconnect(): Promise<ConnectionState> {
    await this.bridge.disconnect();
    await this.stopEphemeralSidecar();
    return this.updateState({
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    });
  }

  public async shutdown(): Promise<void> {
    await this.disconnect();
  }

  public async refreshHarnesses(forceProbe = true): Promise<HarnessInfo__Output[]> {
    const harnesses = await this.bridge.listHarnesses(forceProbe);
    this.updateState({ harnesses });
    return harnesses;
  }

  // ---------------------------------------------------------------------------
  // Mode 1: Persistent Daemon
  // ---------------------------------------------------------------------------

  private async connectPersistent(
    config: PersistentConnectionConfig,
  ): Promise<HandshakeResponse__Output> {
    if (config.socketPathOverride?.trim()) {
      return this.bridge.connect({
        kind: 'uds',
        socketPath: config.socketPathOverride.trim(),
      });
    }

    // 1. Try existing endpoint.json first
    const existing = readEndpointRecord(this.paths.endpointFile);
    if (existing && existing.address) {
      try {
        const hs = await this.bridge.connect({
          kind: 'uds',
          socketPath: existing.address,
        });
        if (hs.ephemeral) {
          throw new Error('Discovered endpoint reports ephemeral=true; expected persistent daemon');
        }
        return hs;
      } catch (err) {
        if (!config.autoStart) {
          throw new Error(
            `本机常驻 Daemon 不可达 (${existing.address}): ${(err as Error).message}`,
          );
        }
      }
    } else if (!config.autoStart) {
      throw new Error(
        `未检测到运行中的本机常驻 Daemon (${this.paths.endpointFile} 不存在)。请先启动 zephyr daemon 或勾选自动拉起。`,
      );
    }

    // 2. Auto-start detached persistent daemon (closing Electron does NOT terminate it)
    const bin = this.resolveDaemonBinary();
    if (!bin) {
      throw new Error(
        '未找到 zephyr 可执行文件。请设置 ZEPHYR_DAEMON_BIN 或将 zephyr 加入 PATH。',
      );
    }

    const child = spawn(bin, ['daemon', '--foreground', '--home', this.paths.homeDir], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        HOME: this.paths.homeDir,
      },
    });
    child.unref();

    // 3. Poll endpoint.json + Handshake until ready
    const deadline = Date.now() + 10_000;
    let lastError = '等待常驻 Daemon 发布 endpoint.json 超时';
    while (Date.now() < deadline) {
      try {
        const ep = readEndpointRecord(this.paths.endpointFile);
        if (ep && ep.address) {
          const hs = await this.bridge.connect({
            kind: 'uds',
            socketPath: ep.address,
          });
          return hs;
        }
      } catch (err) {
        lastError = (err as Error).message;
      }
      await sleep(120);
    }
    throw new Error(`自动拉起常驻 Daemon 失败: ${lastError}`);
  }

  // ---------------------------------------------------------------------------
  // Mode 2: Ephemeral Sidecar (--ephemeral --socket <tmp.sock>)
  // ---------------------------------------------------------------------------

  private async connectEphemeral(
    config: EphemeralConnectionConfig,
  ): Promise<HandshakeResponse__Output> {
    const bin = this.resolveDaemonBinary();
    if (!bin) {
      throw new Error(
        '未找到 zephyr 可执行文件，无法启动临时边车模式。请设置 ZEPHYR_DAEMON_BIN 或将 zephyr 加入 PATH。',
      );
    }

    let socketPath: string;
    let tmpDir: string | null = null;
    if (config.socketPathOverride?.trim()) {
      socketPath = path.resolve(config.socketPathOverride.trim());
    } else {
      const allocated = createShortSidecarSocketDir();
      tmpDir = allocated.dir;
      socketPath = allocated.socketPath;
    }

    if (Buffer.byteLength(socketPath, 'utf8') >= MAX_SOCKET_PATH_BYTES) {
      if (tmpDir) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      throw new Error(`临时边车 Socket 路径超长 (>= ${MAX_SOCKET_PATH_BYTES} 字节): ${socketPath}`);
    }

    // Keep stdin open as a pipe so ZephyrDaemon's watchEphemeralParent() tears down automatically
    // when Electron closes stdin or exits!
    const child = spawn(
      bin,
      ['daemon', '--ephemeral', '--socket', socketPath, '--home', this.paths.homeDir],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        env: {
          ...process.env,
          HOME: this.paths.homeDir,
        },
      },
    );

    this.ephemeralProc = child;
    this.ephemeralTmpDir = tmpDir;
    this.ephemeralPid = child.pid ?? null;

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 2048) {
        stderrTail = stderrTail.slice(-2048);
      }
    });

    let earlyExitErr: Error | null = null;
    child.once('error', (err) => {
      earlyExitErr = new Error(`临时边车启动失败: ${err.message}`);
    });
    child.once('exit', (code, signal) => {
      if (this.ephemeralProc === child) {
        this.ephemeralProc = null;
        this.ephemeralPid = null;
      }
      earlyExitErr = new Error(
        `临时边车提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${stderrTail.trim()}`,
      );
    });

    const deadline = Date.now() + 10_000;
    let lastError = '等待临时边车就绪超时';
    while (Date.now() < deadline) {
      if (earlyExitErr) {
        throw earlyExitErr;
      }
      if (fs.existsSync(socketPath)) {
        try {
          const hs = await this.bridge.connect({
            kind: 'uds',
            socketPath,
          });
          if (!hs.ephemeral) {
            throw new Error('临时边车握手校验失败: 期望 handshake.ephemeral === true');
          }
          return hs;
        } catch (err) {
          lastError = (err as Error).message;
        }
      }
      await sleep(80);
    }

    throw new Error(`连接临时边车超时: ${lastError} ${stderrTail.trim()}`.trim());
  }

  private async stopEphemeralSidecar(): Promise<void> {
    const proc = this.ephemeralProc;
    this.ephemeralProc = null;

    if (proc && proc.exitCode === null && !proc.killed) {
      await new Promise<void>((resolve) => {
        let resolved = false;
        const done = () => {
          if (resolved) return;
          resolved = true;
          clearTimeout(termTimer);
          clearTimeout(killTimer);
          resolve();
        };

        proc.once('exit', done);

        // Step 1: Close stdin pipe -> triggers ZephyrDaemon's watchEphemeralParent() graceful shutdown
        try {
          proc.stdin?.end();
          proc.stdin?.destroy();
        } catch {
          // ignore
        }

        // Step 2: Fallback SIGTERM after 2.5s if stdin EOF didn't finish teardown
        const termTimer = setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGTERM');
            } catch {
              // ignore
            }
          }
        }, 2_500);

        // Step 3: Last-resort SIGKILL after 5s
        const killTimer = setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
          done();
        }, 5_000);
      });
    }

    this.ephemeralPid = null;

    const tmpDir = this.ephemeralTmpDir;
    this.ephemeralTmpDir = null;
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Mode 3: Pure Remote (Direct TLS TCP w/ certSha256 pin OR SSH UDS tunnel)
  // ---------------------------------------------------------------------------

  private async connectRemote(
    config: RemoteConnectionConfig,
  ): Promise<HandshakeResponse__Output> {
    if (config.remote.transport === 'direct_tcp') {
      return this.bridge.connect({
        kind: 'direct_tcp',
        config: config.remote,
      });
    }
    return this.bridge.connect({
      kind: 'ssh_tunnel',
      config: config.remote,
    });
  }

  public static getModeDisplayName(mode: ConnectionMode): string {
    switch (mode) {
      case 'persistent':
        return '常驻 Daemon';
      case 'ephemeral':
        return '临时边车';
      case 'remote':
        return '纯远控节点';
    }
  }
}
