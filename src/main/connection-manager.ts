/**
 * `[Main]` 协调桌面端连接生命周期、三模式拨号、本地节点探测与 RPC 流事件透传的核心门面。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，编排 `daemon/`、`storage/`、`transport/` 与 `rpc/`
 * 四层子系统，支撑 VerdorDesktop 三种官方连接模式：
 * 1. **`persistent`**：发现并握手本地常驻 VerdorDaemon（支持可选 `detached` 自动拉起，桌面退出不连带终止）；
 * 2. **`ephemeral`**：启动隔离的 `verdor daemon --ephemeral --socket <tmp.sock>` 临时边车，
 *    不触碰 `daemon.lock` 与 `endpoint.json`，并在断开或退出时自动回收进程与临时目录；
 * 3. **`remote`**：支持 Direct TLS 1.3 + SHA-256 指纹钉扎 TCP、受管 SSH UDS 转发隧道，以及
 *    预留的 Hub E2EE 中继（抛出 `HUB_E2EE_NOT_IMPLEMENTED`）。
 *
 * ## 核心导出
 *
 * - {@link ConnectionManager}：主进程连接状态机与服务总线；
 * - {@link ConnectionManagerOptions}：路径覆写、二进制提示、Proto 路径与流合并参数配置。
 *
 * ## 错误恢复与资源释放契约
 *
 * {@link ConnectionManager.connect} 内部捕获一切拨号与握手异常，在回滚断开 RPC 与边车后
 * 返回 `status: 'error'` 的 {@link ConnectionState}（而非直接向外 reject）；应用退出前由
 * 生命周期钩子调用 {@link ConnectionManager.shutdown} 释放全部句柄。
 *
 * @packageDocumentation
 */

import { EventEmitter } from 'node:events';

import type {
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  HarnessInfo__Output,
  LocalDaemonProbeResult,
} from '../shared/types';
import {
  dialEphemeralSidecar,
  dialPersistentDaemon,
  dialRemoteNode,
  getConnectionModeDisplayName,
  type ConnectionDialContext,
} from './connection-dialers';
import { findVerdorDaemonBinary, readEndpointRecord } from './daemon/locator';
import { resolveVerdorPaths, type ResolvedVerdorPaths } from './daemon/paths';
import { EphemeralSidecar } from './daemon/sidecar';
import { VerdorRpcFacade } from './rpc';
import { DesktopStore } from './storage/desktop-store';

// ==============================
// 导出配置接口与主进程连接管理器
// ==============================

/**
 * `[Main]` {@link ConnectionManager} 初始化配置选项。
 */
export interface ConnectionManagerOptions {
  /**
   * 覆盖用户主目录（用于定位 `~/.verdor` 隔离目录，常用于集成测试）。
   *
   * @defaultValue `os.homedir()`
   */
  homeDir?: string;

  /**
   * 覆盖主机机器标识（用于计算确定性 16 位 `hostHash`）。
   *
   * @defaultValue 自动检测平台 machine-id 或回退 `hostname:goos:goarch`
   */
  machineId?: string;

  /**
   * 显式指定本地 `verdor` 可执行文件路径（将作为最高优先级候选插入自动发现流程）。
   */
  daemonBinaryPath?: string;

  /**
   * 显式指定包含 `verdor/core/v1/*.proto` 的 Proto 根目录。
   *
   * @defaultValue 由 `resolveProtoRootDir` 按内置相对路径与 `process.resourcesPath` 自动探测
   */
  protoRootDir?: string;

  /**
   * 覆盖桌面客户端唯一标识；未传或为空时从持久化 `preferences.json` 读取或自动生成。
   */
  clientId?: string;

  /**
   * RPC 流事件微批合并的时间窗口（毫秒）。
   *
   * @defaultValue 由底层 `RpcStreamHub` 默认配置决定
   */
  coalesceWindowMs?: number;

  /**
   * RPC 流事件微批合并的最大字节阈值。
   *
   * @defaultValue 由底层 `RpcStreamHub` 默认配置决定
   */
  coalesceMaxBytes?: number;
}

/**
 * `[Main]` 统一管理 VerdorDesktop 主进程连接状态机、本地探测、三模式切换与流事件转发。
 *
 * @remarks
 * 继承自 Node `EventEmitter`，对外派发以下事件供 `ipc/` 与系统托盘订阅：
 * - `'stateChanged'`：每次连接状态变更时派发深拷贝后的 {@link ConnectionState}；
 * - `'notice'`、`'sessionFrame'`、`'sessionSnapshotRefresh'`、`'backgroundFrame'`、`'streamError'`：
 *   直接透传底层 {@link VerdorRpcFacade} 的流式帧与错误通知。
 */
export class ConnectionManager extends EventEmitter {
  private readonly paths: ResolvedVerdorPaths;
  private readonly store: DesktopStore;
  private readonly rpc: VerdorRpcFacade;
  private readonly sidecar: EphemeralSidecar;
  private readonly explicitDaemonBinary?: string;
  private readonly protoRootDir?: string;

  private state: ConnectionState;

  /**
   * 创建主进程连接管理器并绑定 RPC 流事件转发。
   *
   * @param options - 可选路径、二进制提示、Proto 目录与流聚合参数配置
   */
  constructor(options: ConnectionManagerOptions = {}) {
    super();
    this.paths = resolveVerdorPaths({
      homeDir: options.homeDir,
      machineId: options.machineId,
    });
    this.store = new DesktopStore(this.paths);
    this.sidecar = new EphemeralSidecar();
    this.explicitDaemonBinary = options.daemonBinaryPath;
    this.protoRootDir = options.protoRootDir;

    const clientId = options.clientId || this.store.loadPreferences().clientId;
    this.rpc = new VerdorRpcFacade({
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

    // 将底层 RPC StreamHub 事件向上透传给 IPC 广播器与其他监听方
    this.rpc.on('notice', (frame) => this.emit('notice', frame));
    this.rpc.on('sessionFrame', (frame) => this.emit('sessionFrame', frame));
    this.rpc.on('sessionSnapshotRefresh', (payload) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.rpc.on('backgroundFrame', (frame) => this.emit('backgroundFrame', frame));
    this.rpc.on('streamError', (info) => this.emit('streamError', info));
  }

  /**
   * 获取底层 RPC 门面实例。
   *
   * @returns 当前管理周期内唯一复用的 {@link VerdorRpcFacade}
   */
  public getBridge(): VerdorRpcFacade {
    return this.rpc;
  }

  /**
   * 获取桌面端非密本地持久化存储实例。
   *
   * @returns 绑定到当前解析路径的 {@link DesktopStore}
   */
  public getStore(): DesktopStore {
    return this.store;
  }

  /**
   * 获取当前实例解析后的 `~/.verdor` 目录及文件绝对路径集合。
   *
   * @returns 只读的 {@link ResolvedVerdorPaths}
   */
  public getPaths(): ResolvedVerdorPaths {
    return this.paths;
  }

  /**
   * 返回当前连接状态的防御性浅拷贝快照（同时克隆 `harnesses` 数组）。
   *
   * @returns 避免外部意外修改内部成员引用的 {@link ConnectionState} 快照
   */
  public getState(): ConnectionState {
    return {
      ...this.state,
      harnesses: [...this.state.harnesses],
    };
  }

  /**
   * 获取当前运行中的隔离临时边车子进程 PID。
   *
   * @returns 若处于已拉起的 `ephemeral` 边车会话返回数字 PID，否则返回 `null`
   */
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

  private createDialContext(): ConnectionDialContext {
    return {
      rpc: this.rpc,
      paths: this.paths,
      sidecar: this.sidecar,
      resolveDaemonBinary: () => this.resolveDaemonBinary(),
    };
  }

  /**
   * 按构造选项与系统环境定位本地 `verdor` 守护进程可执行文件。
   *
   * @returns 找到时返回可执行文件绝对路径，未找到时返回 `null`
   */
  public resolveDaemonBinary(): string | null {
    return findVerdorDaemonBinary(
      this.explicitDaemonBinary ? [this.explicitDaemonBinary] : [],
    );
  }

  /**
   * 探测本地常驻 VerdorDaemon 是否已通过 `endpoint.json` 发布端点且能够完成 gRPC 握手。
   *
   * @remarks
   * 本方法绝不改变主连接的既有状态，也不会向外抛出异常：
   * - 若 `endpoint.json` 不存在，返回 `endpointFound: false`、`alive: false`、`error: null`；
   * - 若 `endpoint.json` 读取/校验失败（如符号链接劫持或格式损坏），将错误信息写入 `error`；
   * - 若端点存在，使用独立临时探测门面尝试 UDS 连接并握手，最后在 `finally` 中安全断开释放。
   *
   * @returns 包含主机哈希、端点记录、二进制路径与握手结果的 {@link LocalDaemonProbeResult}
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

    const probeRpc = new VerdorRpcFacade({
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

  /**
   * 按给定配置连接到常驻 Daemon、临时边车或远端节点。
   *
   * @remarks
   * 执行流程与异常降级保证：
   * 1. 首先调用 {@link ConnectionManager.disconnect} 彻底清理先前残留的连接、流订阅与临时边车；
   * 2. 将状态置为 `'connecting'` 并触发 `'stateChanged'`；
   * 3. 分发对应模式拨号并握手，成功后尝试拉取可用 Harness 列表（失败静默回退为空数组）、
   *    打开全局公告流（`startWatchNotices(0)`）并静默持久化非密 `lastMode` 偏好；
   * 4. 任何拨号或握手失败都会被捕获并回滚清理 RPC 与边车，最终返回 `status: 'error'` 且携带
   *    `error` 消息的状态快照，**不向调用方 reject**。
   *
   * @param config - 三模式之一的联合连接配置 {@link ConnectionConfig}
   * @returns 更新后的最新 {@link ConnectionState}（`status` 为 `'connected'` 或 `'error'`）
   */
  public async connect(config: ConnectionConfig): Promise<ConnectionState> {
    // 切换任何连接前先彻底断开旧传输、停止流监听并回收既有临时边车
    await this.disconnect();

    this.updateState({
      status: 'connecting',
      mode: config.mode,
      error: null,
      handshake: null,
      harnesses: [],
    });

    try {
      const ctx = this.createDialContext();
      let handshake;
      let transportLabel: string;

      if (config.mode === 'persistent') {
        handshake = await dialPersistentDaemon(ctx, config);
        transportLabel = '本机后台运行';
      } else if (config.mode === 'ephemeral') {
        handshake = await dialEphemeralSidecar(ctx, config);
        transportLabel = '本机随应用运行';
      } else {
        handshake = await dialRemoteNode(ctx, config);
        transportLabel =
          config.remote.transport === 'direct_tcp'
            ? 'TLS 直连'
            : config.remote.transport === 'connect_https'
              ? 'HTTPS 直连'
              : config.remote.transport === 'ssh_tunnel'
                ? 'SSH 连接'
                : '中继加密连接';
      }

      let harnesses: HarnessInfo__Output[] = [];
      try {
        harnesses = await this.rpc.listHarnesses(false);
      } catch {
        harnesses = [];
      }

      // 打开守护进程级全局公告流
      this.rpc.startWatchNotices(0);

      // 仅记录非密 UI 偏好 lastMode（失败不阻断正常连接流）
      try {
        this.store.updatePreferences({ lastMode: config.mode });
      } catch {
        // 忽略非致命的偏好写入错误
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

  /**
   * 断开当前 gRPC 通道、停止全部流订阅与受管边车/SSH 隧道，并重置状态为 `'disconnected'`。
   *
   * @returns 重置为断开状态的最新 {@link ConnectionState} 快照
   */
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

  /**
   * 在应用退出阶段优雅关闭连接与后台边车资源（内部委托 {@link ConnectionManager.disconnect}）。
   */
  public async shutdown(): Promise<void> {
    await this.disconnect();
  }

  /**
   * 从当前已连接节点重新拉取 Harness 能力列表，并同步更新连接状态与 `'stateChanged'` 事件。
   *
   * @param forceProbe - 是否通知守护进程强制重新探测本地工具链环境，默认 `true`
   * @returns 最新的 {@link HarnessInfo__Output} 数组
   * @throws `Error` 当尚未建立有效连接时由底层 RPC 客户端池抛出
   */
  public async refreshHarnesses(forceProbe = true): Promise<HarnessInfo__Output[]> {
    const harnesses = await this.rpc.listHarnesses(forceProbe);
    this.updateState({ harnesses });
    return harnesses;
  }

  /**
   * 建会前对指定 Harness 执行无副作用预热探测，获取实时可用模型列表与可选 Effort。
   */
  public warmupHarness(
    req: import('../shared/types').WarmupHarnessInput,
  ): Promise<import('../shared/types').WarmupHarnessResponse__Output> {
    return this.rpc.warmupHarness(req);
  }

  /**
   * 获取连接模式的中文可读名称。
   *
   * @param mode - 官方连接模式标识
   * @returns 对应的中文展示文本
   */
  public static getModeDisplayName(mode: ConnectionMode): string {
    return getConnectionModeDisplayName(mode);
  }
}
