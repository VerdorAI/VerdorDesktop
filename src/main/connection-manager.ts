import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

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
import { findZephyrDaemonBinary, readEndpointRecord } from './daemon/locator';
import { resolveZephyrPaths, type ResolvedZephyrPaths } from './daemon/paths';
import { EphemeralSidecar } from './daemon/sidecar';
import { ZephyrRpcFacade } from './rpc';
import { DesktopStore } from './storage/desktop-store';

export interface ConnectionManagerOptions {
  homeDir?: string;
  machineId?: string;
  daemonBinaryPath?: string;
  protoRootDir?: string;
  clientId?: string;
  coalesceWindowMs?: number;
  coalesceMaxBytes?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Thin orchestration layer composing `daemon/`, `storage/`, `transport/`, and `rpc/`
 * to support the official ZephyrDesktop operating modes:
 * 1. `persistent`: Discover & handshake local persistent Daemon (optional detached auto-start)
 * 2. `ephemeral`: Spawn isolated `zephyr daemon --ephemeral --socket <tmp.sock>` sidecar
 *                 without touching daemon.lock or endpoint.json; teardown on disconnect/quit
 * 3. `remote`: Direct TLS TCP (pinned certSha256 + Bearer), managed SSH UDS tunnel,
 *              or reserved Hub E2EE relay (`HUB_E2EE_NOT_IMPLEMENTED`).
 */
export class ConnectionManager extends EventEmitter {
  private readonly paths: ResolvedZephyrPaths;
  private readonly store: DesktopStore;
  private readonly rpc: ZephyrRpcFacade;
  private readonly sidecar: EphemeralSidecar;
  private readonly explicitDaemonBinary?: string;
  private readonly protoRootDir?: string;

  private state: ConnectionState;

  constructor(options: ConnectionManagerOptions = {}) {
    super();
    this.paths = resolveZephyrPaths({
      homeDir: options.homeDir,
      machineId: options.machineId,
    });
    this.store = new DesktopStore(this.paths);
    this.sidecar = new EphemeralSidecar();
    this.explicitDaemonBinary = options.daemonBinaryPath;
    this.protoRootDir = options.protoRootDir;

    const clientId = options.clientId || this.store.loadPreferences().clientId;
    this.rpc = new ZephyrRpcFacade({
      clientId,
      protoRootDir: options.protoRootDir,
      coalesceWindowMs: options.coalesceWindowMs,
      coalesceMaxBytes: options.coalesceMaxBytes,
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

    // Re-emit RPC stream hub events for IPC / consumers
    this.rpc.on('notice', (frame) => this.emit('notice', frame));
    this.rpc.on('sessionFrame', (frame) => this.emit('sessionFrame', frame));
    this.rpc.on('sessionSnapshotRefresh', (payload) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.rpc.on('backgroundFrame', (frame) => this.emit('backgroundFrame', frame));
    this.rpc.on('streamError', (info) => this.emit('streamError', info));
  }

  public getBridge(): ZephyrRpcFacade {
    return this.rpc;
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
    return this.sidecar.getPid();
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

    const probeRpc = new ZephyrRpcFacade({
      clientId: `${this.state.clientId}-probe`,
      protoRootDir: this.protoRootDir,
    });
    try {
      const hs = await probeRpc.connect({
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
      await probeRpc.disconnect();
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
            : config.remote.transport === 'ssh_tunnel'
              ? '纯远控 (SSH UDS Tunnel)'
              : '纯远控 (Hub E2EE)';
      }

      let harnesses: HarnessInfo__Output[] = [];
      try {
        harnesses = await this.rpc.listHarnesses(false);
      } catch {
        harnesses = [];
      }

      // Open daemon-wide notice stream
      this.rpc.startWatchNotices(0);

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
        endpointAddress: this.rpc.currentEndpoint,
        handshake,
        harnesses,
        error: null,
        connectedAtUnixMs: Date.now(),
      });
    } catch (err) {
      await this.rpc.disconnect();
      await this.sidecar.stop();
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
    await this.rpc.disconnect();
    await this.sidecar.stop();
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
    const harnesses = await this.rpc.listHarnesses(forceProbe);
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
      return this.rpc.connect({
        kind: 'uds',
        socketPath: config.socketPathOverride.trim(),
      });
    }

    // 1. Try existing endpoint.json first
    const existing = readEndpointRecord(this.paths.endpointFile);
    if (existing && existing.address) {
      try {
        const hs = await this.rpc.connect({
          kind: 'uds',
          socketPath: existing.address,
        });
        if (hs.ephemeral) {
          throw new Error(
            'Discovered endpoint reports ephemeral=true; expected persistent daemon',
          );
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
          return await this.rpc.connect({
            kind: 'uds',
            socketPath: ep.address,
          });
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

    return this.sidecar.start(
      {
        binaryPath: bin,
        homeDir: this.paths.homeDir,
        socketPathOverride: config.socketPathOverride,
      },
      async (socketPath) => {
        const hs = await this.rpc.connect({
          kind: 'uds',
          socketPath,
        });
        if (!hs.ephemeral) {
          throw new Error('临时边车握手校验失败: 期望 handshake.ephemeral === true');
        }
        return hs;
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Mode 3: Pure Remote (Direct TLS TCP / SSH UDS tunnel / Hub E2EE)
  // ---------------------------------------------------------------------------

  private async connectRemote(
    config: RemoteConnectionConfig,
  ): Promise<HandshakeResponse__Output> {
    if (config.remote.transport === 'direct_tcp') {
      return this.rpc.connect({
        kind: 'direct_tcp',
        config: config.remote,
      });
    }
    if (config.remote.transport === 'ssh_tunnel') {
      return this.rpc.connect({
        kind: 'ssh_tunnel',
        config: config.remote,
      });
    }
    if (config.remote.transport === 'hub_zk_relay') {
      return this.rpc.connect({
        kind: 'hub_zk_relay',
        config: config.remote,
      });
    }
    throw new Error(
      `Transport ${config.remote.transport} is not implemented in desktop main process yet`,
    );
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
