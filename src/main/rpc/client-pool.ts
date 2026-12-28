/**
 * `[Main]` 多设备并行 `verdor.core.v1` gRPC 通道与全量领域服务 Stub 连接池（`design/0001`、`design/0085`、`design/0089`）。
 *
 * @remarks
 * 按 `nodeId` 维护各已连节点的底层通道、传输清理句柄、请求超时元数据（含 `x-verdor-locale`）与全套 gRPC Stub；
 * 支持多设备并行槽位接入/单节点断开与结构化错误格式化。
 */

import * as grpc from '@grpc/grpc-js';
import type { ArtifactServiceClient } from '../../shared/gen/verdor/core/v1/ArtifactService';
import type { AutomationServiceClient } from '../../shared/gen/verdor/core/v1/AutomationService';
import type { BrowserServiceClient } from '../../shared/gen/verdor/core/v1/BrowserService';
import type { ComputerServiceClient } from '../../shared/gen/verdor/core/v1/ComputerService';
import type { PluginServiceClient } from '../../shared/gen/verdor/core/v1/PluginService';
import type { UsageServiceClient } from '../../shared/gen/verdor/core/v1/UsageService';
import {
  VERDOR_METADATA_KEYS,
  type BackgroundServiceClient,
  type CallbackServiceClient,
  type ConfigServiceClient,
  type NodeServiceClient,
  type NoticeServiceClient,
  type ProjectServiceClient,
  type SessionServiceClient,
  type WorkspaceServiceClient,
} from '../../shared/proto-types';
import {
  decodeGrpcStatusDetails,
  redactErrorDetailSummary,
  serializeStructuredIpcError,
  type ErrorWithStructuredInfo,
} from '../../shared/types/error-info';
import { resolveLocale, type SupportedLocale } from '../../shared/i18n/index';
import type { DesktopRuntimeProfile } from '../app/runtime-isolation';
import { getMainLocale } from '../i18n';
import { resolveProtoRootDir } from '../daemon/locator';
import {
  dialDirectTlsTransport,
  type DirectTlsProxyResolver,
} from '../transport/direct-tls';
import { dialHubE2eeTransport, type HubE2eeDialDeps } from '../transport/hub-e2ee';
import { dialSshTunnelTransport } from '../transport/ssh-tunnel';
import type { DialedTransport, TransportTarget } from '../transport/types';
import { dialUdsTransport } from '../transport/uds';
import { loadVerdorCorePackage, type VerdorCoreGrpcPackage } from './proto-loader';

// ==============================
// 导出常量、错误处理与连接契约
// ==============================

/** 默认节点标识，用于单节点桌面直连与缺省 `nodeId` 参数回退。 */
export const DEFAULT_NODE_ID = 'default';

/** 常规 Unary gRPC 请求默认超时时间（毫秒）。 */
export const DEFAULT_RPC_TIMEOUT_MS = 15_000;

/** 节点协议握手（`NodeService.Handshake`）默认超时时间（毫秒）。 */
export const HANDSHAKE_TIMEOUT_MS = 5_000;

let mainRuntimeProfile: DesktopRuntimeProfile = 'production';

/** `[Main]` 冻结或更新主进程当前运行态档位（决定错误信封是否附带脱敏 `rd` 摘要）。 */
export function setMainRuntimeProfile(profile: DesktopRuntimeProfile): void {
  mainRuntimeProfile = profile === 'isolated' ? 'isolated' : 'production';
}

/** `[Main]` 读取主进程当前运行态档位。 */
export function getMainRuntimeProfile(): DesktopRuntimeProfile {
  return mainRuntimeProfile;
}

/**
 * `[Main]` 将底层 gRPC `ServiceError` 格式化为附带可读状态前缀与完整结构化信封的标准 `Error`。
 *
 * @remarks
 * - 完整解码 `grpc-status-details-bin` 中的 `ErrorInfo`、`LocalizedMessage` 与 `BadRequest`；
 * - 单点调用 {@link serializeStructuredIpcError} 编码跨 IPC 信封，确保全部 18 个 IPC 模块无损透传；
 * - 仅在主进程 `runtimeProfile === 'isolated'` 时写入经脱敏的 `rd` 工程摘要，正式态绝不写入。
 *
 * @param err - gRPC 回调错误对象或标准 `Error` 实例
 * @returns 格式化并编码结构化信封后的 `Error` 实例
 */
export function formatGrpcError(err: grpc.ServiceError | Error): Error {
  if ('code' in err && typeof err.code === 'number') {
    const details = err.details || err.message;
    const wrapped = new Error(`[gRPC ${grpc.status[err.code] ?? err.code}] ${details}`) as ErrorWithStructuredInfo;
    wrapped.grpcCode = err.code;
    const binValues = err.metadata?.get('grpc-status-details-bin');
    const firstBin = Array.isArray(binValues) ? binValues[0] : undefined;
    if (firstBin instanceof Uint8Array) {
      const info = decodeGrpcStatusDetails(firstBin);
      if (info) {
        if (info.reason) wrapped.errorReason = info.reason;
        if (info.domain) wrapped.errorDomain = info.domain;
        if (info.metadata) wrapped.errorMetadata = info.metadata;
        if (info.localizedMessage) wrapped.localizedMessage = info.localizedMessage;
        if (info.localizedLocale) wrapped.localizedLocale = info.localizedLocale;
        if (info.fieldViolations) wrapped.fieldViolations = info.fieldViolations;
      }
    }
    const isIsolated = mainRuntimeProfile === 'isolated';
    return serializeStructuredIpcError(wrapped, {
      includeRedactedDetail: isIsolated,
      redactedDetail: isIsolated ? redactErrorDetailSummary(details) : undefined,
    });
  }
  return err;
}

/**
 * `[Main]` 单个节点上已建立的完整 `verdor.core.v1` gRPC 通道与服务 Stub 集合。
 */
export interface NodeRpcConnection {
  /** 节点连接唯一标识，默认由 {@link DEFAULT_NODE_ID} 指定。 */
  readonly nodeId: string;

  /** 已完成拨号的底层传输描述与资源清理句柄。 */
  readonly dialed: DialedTransport;

  /** `NodeService` gRPC 客户端 Stub。 */
  readonly node: NodeServiceClient;

  /** `NoticeService` gRPC 客户端 Stub。 */
  readonly notice: NoticeServiceClient;

  /** `CallbackService` gRPC 客户端 Stub（纯内存瞬时回调流）。 */
  readonly callback: CallbackServiceClient;

  /** `SessionService` gRPC 客户端 Stub。 */
  readonly session: SessionServiceClient;

  /** `BackgroundService` gRPC 客户端 Stub。 */
  readonly background: BackgroundServiceClient;

  /** `WorkspaceService` gRPC 客户端 Stub。 */
  readonly workspace: WorkspaceServiceClient;

  /** `ConfigService` gRPC 客户端 Stub。 */
  readonly config: ConfigServiceClient;

  /** `PluginService` gRPC 客户端 Stub。 */
  readonly plugin: PluginServiceClient;

  /** `ProjectService` gRPC 客户端 Stub。 */
  readonly project: ProjectServiceClient;

  /** `UsageService` gRPC 客户端 Stub。 */
  readonly usage: UsageServiceClient;

  /** `BrowserService` gRPC 客户端 Stub（Browser Use 双向控制流与状态查询）。 */
  readonly browser: BrowserServiceClient;

  /** `ComputerService` gRPC 客户端 Stub（仅限本机 UDS / Named Pipe 的 Computer Use 控制流）。 */
  readonly computer: ComputerServiceClient;

  /** `AutomationService` gRPC 客户端 Stub（常驻 Daemon 自动化计划与运行记录管理）。 */
  readonly automation: AutomationServiceClient;

  /** `ArtifactService` gRPC 客户端 Stub（产物版本库、分块同步与统一评论线程）。 */
  readonly artifact: ArtifactServiceClient;

  /**
   * 构造带有 `x-verdor-client-kind` 与 `x-verdor-client-id` 标识的请求元数据。
   *
   * @returns 新的 `grpc.Metadata` 实例
   */
  buildMetadata(): grpc.Metadata;

  /**
   * 构造包含 `deadline` 截止时间的 gRPC 调用选项。
   *
   * @param timeoutMs - 超时时长（毫秒），默认取 {@link DEFAULT_RPC_TIMEOUT_MS}
   * @returns 包含 `deadline` 的 `grpc.CallOptions` 对象
   */
  buildCallOptions(timeoutMs?: number): grpc.CallOptions;

  /**
   * 幂等关闭本连接关联的 7 个 gRPC Client Stub 并触发底层传输清理（如 SSH 隧道回收）。
   *
   * @returns 异步关闭完成 Promise；多次调用仅首次执行实际清理
   */
  close(): Promise<void>;
}

/**
 * `[Main]` {@link GrpcClientPool} 初始化配置项。
 */
export interface GrpcClientPoolOptions {
  /** 桌面客户端实例唯一标识，写入每次 RPC 请求的 Metadata。 */
  clientId: string;

  /**
   * 桌面客户端版本号，在节点握手时上报给守护进程。
   * @defaultValue '0.1.0'
   */
  clientVersion?: string;

  /**
   * 包含 `verdor/core/v1/*.proto` 的目录路径；未传时由 `resolveProtoRootDir` 自动探测。
   */
  protoRootDir?: string;

  /**
   * 拨号 `hub_zk_relay` 零知识中继隧道时注入的 Hub 服务与本地 TOFU 信任库依赖。
   */
  hubDialDeps?: HubE2eeDialDeps;

  /**
   * 拨号 `direct_tcp`（Direct TLS 1.3）时解析上游代理跳点的可选回调（`design/0089`）。
   */
  directTlsProxyResolver?: DirectTlsProxyResolver;
}

// ==============================
// 私有传输拨号辅助
// ==============================

// 根据目标传输类型分派对应的主进程传输层实现（UDS / 直连 TLS / SSH 隧道 / Hub 零知识中继）。
async function dialTransport(
  target: TransportTarget,
  hubDialDeps?: HubE2eeDialDeps,
  opts?: { readonly timeoutMs?: number; readonly directTlsProxyResolver?: DirectTlsProxyResolver },
): Promise<DialedTransport> {
  switch (target.kind) {
    case 'uds':
      return dialUdsTransport(target.socketPath);
    case 'direct_tcp':
      return dialDirectTlsTransport(target.config, {
        timeoutMs: opts?.timeoutMs,
        proxyResolver: opts?.directTlsProxyResolver,
      });
    case 'ssh_tunnel':
      return dialSshTunnelTransport(target.config);
    case 'hub_zk_relay':
      return dialHubE2eeTransport(target.config, hubDialDeps);
  }
}

interface ConnectionInFlightState {
  count: number;
  waiters: Set<() => void>;
}

// ==============================
// 导出多节点连接池
// ==============================

/**
 * `[Main]` 按 `nodeId` 索引的多节点 gRPC 通道与 Client Stub 连接池。
 *
 * @remarks
 * 负责加载 `verdor.core.v1` 协议定义、维护活跃节点标识（默认 {@link DEFAULT_NODE_ID}），
 * 并通过内部节点级操作队列保证同 `nodeId` 的 `connect` 与 `disconnect` 严格串行执行，
 * 防止并发切连或退连导致传输句柄泄漏。
 */
export class GrpcClientPool {
  private readonly clientId: string;
  private readonly clientVersion: string;
  private readonly pkg: VerdorCoreGrpcPackage;
  private readonly hubDialDeps?: HubE2eeDialDeps;
  private readonly directTlsProxyResolver?: DirectTlsProxyResolver;
  private readonly connections = new Map<string, NodeRpcConnection>();
  private readonly pendingOps = new Map<string, Promise<unknown>>();
  private readonly inFlightByConn = new WeakMap<NodeRpcConnection, ConnectionInFlightState>();
  private activeNodeId: string = DEFAULT_NODE_ID;
  private clientLocale: SupportedLocale | null = null;

  /**
   * 创建 gRPC 连接池并同步加载 `verdor.core.v1` 协议包定义。
   *
   * @param options - 客户端标识与可选的 Proto 根目录配置
   * @throws Error 当无法定位或加载 `verdor/core/v1/*.proto` 目录时同步抛出
   */
  constructor(options: GrpcClientPoolOptions) {
    this.clientId = options.clientId;
    this.clientVersion = options.clientVersion ?? '0.1.0';
    this.hubDialDeps = options.hubDialDeps;
    this.directTlsProxyResolver = options.directTlsProxyResolver;
    const protoRoot = resolveProtoRootDir(options.protoRootDir);
    this.pkg = loadVerdorCorePackage(protoRoot);
  }

  /** 获取当前客户端标识（`clientId`）。 */
  public getClientId(): string {
    return this.clientId;
  }

  /** 获取握手时上报的桌面端版本号。 */
  public getClientVersion(): string {
    return this.clientVersion;
  }

  /** 更新全部出站 gRPC 请求动态附加的 `x-verdor-locale` 语言头。 */
  public setClientLocale(rawLocale: string): SupportedLocale {
    const next = resolveLocale(rawLocale);
    this.clientLocale = next;
    return next;
  }

  /** 读取当前出站 gRPC 请求生效的 `x-verdor-locale` 语言头（未显式设置时回落主进程当前语言）。 */
  public getClientLocale(): SupportedLocale {
    return this.clientLocale ?? getMainLocale();
  }

  /** 获取当前默认活跃节点标识。 */
  public getActiveNodeId(): string {
    return this.activeNodeId;
  }

  /**
   * 切换当前默认活跃节点标识。
   *
   * @param nodeId - 目标节点标识；传入空字符串时回退为 {@link DEFAULT_NODE_ID}
   */
  public setActiveNodeId(nodeId: string): void {
    this.activeNodeId = nodeId || DEFAULT_NODE_ID;
  }

  /** 列出当前已建立连接的所有 `nodeId`。 */
  public listNodeIds(): string[] {
    return Array.from(this.connections.keys());
  }

  /** 列出当前已建立连接的所有 `nodeId`（语义别名，供多设备连接管理器与切流控制器调用）。 */
  public listConnectedNodeIds(): string[] {
    return this.listNodeIds();
  }

  private resolveConnection(nodeId?: string): NodeRpcConnection | null {
    const requested = (nodeId ?? '').trim();
    if (!requested || requested === DEFAULT_NODE_ID) {
      return (
        this.connections.get(DEFAULT_NODE_ID) ??
        this.connections.get(this.activeNodeId) ??
        (this.connections.size === 1 ? Array.from(this.connections.values())[0]! : null)
      );
    }
    return this.connections.get(requested) ?? null;
  }

  /**
   * 判断指定节点是否存在已建立的 RPC 连接。
   *
   * @param nodeId - 目标节点标识，默认使用当前活跃节点
   * @returns 存在连接返回 `true`，否则返回 `false`
   */
  public has(nodeId = this.activeNodeId): boolean {
    return this.resolveConnection(nodeId) !== null;
  }

  /**
   * 获取指定节点的 RPC 连接句柄，不存在时返回 `null`。
   *
   * @param nodeId - 目标节点标识，默认使用当前活跃节点
   * @returns 连接句柄或 `null`
   */
  public get(nodeId = this.activeNodeId): NodeRpcConnection | null {
    return this.resolveConnection(nodeId);
  }

  /** 获取指定节点的 RPC 连接句柄（{@link get} 的显式语义别名）。 */
  public getConnection(nodeId = this.activeNodeId): NodeRpcConnection | null {
    return this.get(nodeId);
  }

  /**
   * 登记目标节点或连接句柄上的一笔在途请求/动作流引用计数，并返回幂等释放闭包。
   *
   * @remarks
   * 供 Unary RPC 与 6 类不可重放动作流在单路代次切流（`CutoverFenceController`）期间追踪旧通道排空。
   */
  public trackInFlight(target: string | NodeRpcConnection = this.activeNodeId): () => void {
    const conn = typeof target === 'string' ? this.resolveConnection(target) : target;
    if (!conn) {
      return () => undefined;
    }
    let state = this.inFlightByConn.get(conn);
    if (!state) {
      state = { count: 0, waiters: new Set() };
      this.inFlightByConn.set(conn, state);
    }
    state.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseInFlight(conn);
    };
  }

  /** 释放指定节点或连接句柄上的一笔在途请求计数；归零时唤醒全部排空等待方。 */
  public releaseInFlight(target: string | NodeRpcConnection = this.activeNodeId): void {
    const conn = typeof target === 'string' ? this.connections.get(target) ?? null : target;
    if (!conn) {
      return;
    }
    const state = this.inFlightByConn.get(conn);
    if (!state || state.count <= 0) {
      return;
    }
    state.count -= 1;
    if (state.count === 0 && state.waiters.size > 0) {
      const pending = Array.from(state.waiters);
      state.waiters.clear();
      for (const wake of pending) {
        wake();
      }
    }
  }

  /** 获取指定节点或连接句柄当前在途请求/动作流引用计数。 */
  public getInFlightCount(target: string | NodeRpcConnection = this.activeNodeId): number {
    const conn = typeof target === 'string' ? this.connections.get(target) ?? null : target;
    if (!conn) return 0;
    return this.inFlightByConn.get(conn)?.count ?? 0;
  }

  /**
   * 等待指定旧连接上的全部在途请求/动作流引用计数归零，或在达到 `timeoutMs` 硬上限时返回 `false`。
   */
  public waitForConnectionDrain(conn: NodeRpcConnection, timeoutMs = 5 * 60_000): Promise<boolean> {
    const state = this.inFlightByConn.get(conn);
    if (!state || state.count <= 0) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const onDrained = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        state.waiters.delete(onDrained);
        resolve(false);
      }, Math.max(1, timeoutMs));
      timer.unref?.();
      state.waiters.add(onDrained);
    });
  }

  /**
   * 原子替换 `nodeId` 对应的出站连接句柄并返回被替换的旧连接（**不立即关闭旧连接**），
   * 供 `CutoverFenceController` 接管旧通道在途排空后再安全关闭。
   */
  public swapConnection(nodeId: string, newConn: NodeRpcConnection): NodeRpcConnection | null {
    // 若 newConn 此前挂在某个临时 staging 键下，先摘除避免重复引用
    for (const [k, existing] of this.connections.entries()) {
      if (existing === newConn && k !== nodeId) {
        this.connections.delete(k);
      }
    }
    const previous = this.connections.get(nodeId) ?? null;
    const normalized: NodeRpcConnection =
      newConn.nodeId === nodeId ? newConn : Object.assign(newConn, { nodeId });
    this.connections.set(nodeId, normalized);
    return previous === normalized ? null : previous;
  }

  /**
   * 拨号并构造一个尚未注册进连接池的独立 {@link NodeRpcConnection}，绝不干扰任何既有节点，
   * 供多路径 Happy-Eyeballs 竞速与单路代次切流预热使用。
   */
  public async dialUnregistered(
    target: TransportTarget,
    nodeId: string,
    opts?: { readonly timeoutMs?: number },
  ): Promise<NodeRpcConnection> {
    const dialed = await dialTransport(target, this.hubDialDeps, {
      ...opts,
      directTlsProxyResolver: this.directTlsProxyResolver,
    });
    try {
      return this.buildNodeConnection(nodeId, dialed);
    } catch (err) {
      if (dialed.cleanup) {
        try {
          await dialed.cleanup();
        } catch {
          // 忽略回滚清理异常
        }
      }
      throw err;
    }
  }

  /**
   * 获取指定节点的必选 RPC 连接句柄，未连接时同步抛出异常。
   *
   * @param serviceName - 调用方服务名，用于构造更明确的未连接错误信息
   * @param nodeId - 目标节点标识，默认使用当前活跃节点
   * @returns 可用的 {@link NodeRpcConnection}
   * @throws Error 当目标节点尚未连接时同步抛出
   */
  public require(serviceName: string, nodeId = this.activeNodeId): NodeRpcConnection {
    const conn = this.resolveConnection(nodeId);
    if (!conn) {
      throw new Error(`Not connected to VerdorDaemon (${serviceName} unavailable, node=${nodeId})`);
    }
    return conn;
  }

  /**
   * 快捷获取指定节点的 `PluginServiceClient` Stub。
   *
   * @param nodeId - 目标节点标识，默认使用当前活跃节点
   * @returns `PluginService` gRPC 客户端 Stub
   * @throws Error 当目标节点尚未连接时同步抛出
   */
  public getPluginClient(nodeId = this.activeNodeId): PluginServiceClient {
    return this.require('PluginService', nodeId).plugin;
  }

  /**
   * 拨号目标传输并在 `nodeId` 下注册全套 `verdor.core.v1` 服务 Stub。
   *
   * @remarks
   * 同一 `nodeId` 的连接操作会按队列串行执行，并在拨号前先关闭既有旧连接；
   * 若服务 Stub 实例化过程中发生异常，会自动触发 `dialed.cleanup()` 回滚传输资源后重新抛出；
   * 连接成功后同步将该 `nodeId` 设为活跃节点。
   *
   * @param target - 传输目标配置（UDS、Direct TLS、SSH 隧道或预留 Hub 中继）
   * @param nodeId - 注册键名，默认为 {@link DEFAULT_NODE_ID}
   * @returns 已注册的 {@link NodeRpcConnection} 连接句柄
   */
  public connect(
    target: TransportTarget,
    nodeId = DEFAULT_NODE_ID,
  ): Promise<NodeRpcConnection> {
    return this.connectInternal(target, nodeId, true);
  }

  /**
   * 拨号目标传输并在独立暂存键 `stagingNodeId` 下注册 Stub，绝不修改 `activeNodeId` 或影响既有连接。
   *
   * @remarks
   * 供 `ConnectionManager` 实现「先建新连再切旧连（Make-Before-Break）」非破坏性节点切换：
   * 暂存连接握手验证通过后可调用 {@link promoteNode} 原子晋升为目标活跃节点，失败时调用
   * {@link disconnect} 仅释放暂存通道，确保原有健康节点会话零中断。
   */
  public connectDetached(
    target: TransportTarget,
    stagingNodeId: string,
  ): Promise<NodeRpcConnection> {
    return this.connectInternal(target, stagingNodeId, false);
  }

  /**
   * 将已完成握手的暂存连接 `stagingNodeId` 原子晋升并覆盖至 `targetNodeId`（同时关闭旧目标连接）。
   *
   * @returns 晋升后的连接句柄
   * @throws Error 当 `stagingNodeId` 对应连接已不存在时抛出
   */
  public promoteNode(
    stagingNodeId: string,
    targetNodeId = DEFAULT_NODE_ID,
    activate = true,
  ): Promise<NodeRpcConnection> {
    return this.runSerialized(targetNodeId, async () => {
      const staged = this.connections.get(stagingNodeId);
      if (!staged) {
        throw new Error(`Staged RPC connection not found: ${stagingNodeId}`);
      }
      this.connections.delete(stagingNodeId);

      const previous = this.connections.get(targetNodeId);
      const promoted: NodeRpcConnection = {
        ...staged,
        nodeId: targetNodeId,
      };
      this.connections.set(targetNodeId, promoted);
      if (activate) {
        this.activeNodeId = targetNodeId;
      }

      if (previous && previous !== staged) {
        await previous.close();
      }
      return promoted;
    });
  }

  private buildNodeConnection(nodeId: string, dialed: DialedTransport): NodeRpcConnection {
    const v1 = this.pkg.verdor.core.v1;
    const { dialTarget, credentials, channelOptions } = dialed;

    const node = new v1.NodeService(dialTarget, credentials, channelOptions);
    const notice = new v1.NoticeService(dialTarget, credentials, channelOptions);
    const callback = new v1.CallbackService(dialTarget, credentials, channelOptions);
    const session = new v1.SessionService(dialTarget, credentials, channelOptions);
    const background = new v1.BackgroundService(dialTarget, credentials, channelOptions);
    const workspace = new v1.WorkspaceService(dialTarget, credentials, channelOptions);
    const config = new v1.ConfigService(dialTarget, credentials, channelOptions);
    const plugin = new v1.PluginService(dialTarget, credentials, channelOptions);
    const project = new v1.ProjectService(dialTarget, credentials, channelOptions);
    const usage = new v1.UsageService(dialTarget, credentials, channelOptions);
    const browser = new v1.BrowserService(dialTarget, credentials, channelOptions);
    const computer = new v1.ComputerService(dialTarget, credentials, channelOptions);
    const automation = new v1.AutomationService(dialTarget, credentials, channelOptions);
    const artifact = new v1.ArtifactService(dialTarget, credentials, channelOptions);

    let closed = false;
    return {
      nodeId,
      dialed,
      node,
      notice,
      callback,
      session,
      background,
      workspace,
      config,
      plugin,
      project,
      usage,
      browser,
      computer,
      automation,
      artifact,
      buildMetadata: () => {
        const md = new grpc.Metadata();
        md.set(VERDOR_METADATA_KEYS.clientKind, 'desktop');
        md.set(VERDOR_METADATA_KEYS.clientId, this.clientId);
        md.set(VERDOR_METADATA_KEYS.clientLocale, this.getClientLocale());
        return md;
      },
      buildCallOptions: (timeoutMs = DEFAULT_RPC_TIMEOUT_MS) => ({
        deadline: new Date(Date.now() + timeoutMs),
      }),
      close: async () => {
        if (closed) {
          return;
        }
        closed = true;
        for (const client of [
          node,
          notice,
          callback,
          session,
          background,
          workspace,
          config,
          plugin,
          project,
          usage,
          browser,
          computer,
          automation,
          artifact,
        ]) {
          try {
            client.close();
          } catch {
            // 忽略通道关闭阶段的非致命异常，确保其余 Stub 与传输句柄继续释放
          }
        }
        if (dialed.cleanup) {
          await dialed.cleanup();
        }
      },
    };
  }

  private connectInternal(
    target: TransportTarget,
    nodeId: string,
    activate: boolean,
  ): Promise<NodeRpcConnection> {
    return this.runSerialized(nodeId, async () => {
      await this.closeNodeInternal(nodeId);

      const dialed = await dialTransport(target, this.hubDialDeps, {
        directTlsProxyResolver: this.directTlsProxyResolver,
      });
      try {
        const connection = this.buildNodeConnection(nodeId, dialed);
        this.connections.set(nodeId, connection);
        if (activate) {
          this.activeNodeId = nodeId;
        }
        return connection;
      } catch (err) {
        if (dialed.cleanup) {
          try {
            await dialed.cleanup();
          } catch {
            // 忽略失败回滚阶段的清理错误，避免掩盖原始拨号/构造异常
          }
        }
        throw err;
      }
    });
  }

  /**
   * 串行断开指定节点的 gRPC 连接并回收其底层传输资源。
   *
   * @param nodeId - 目标节点标识，默认使用当前活跃节点
   * @returns 节点连接与传输资源关闭完成 Promise
   */
  public disconnect(nodeId = this.activeNodeId): Promise<void> {
    return this.runSerialized(nodeId, () => this.closeNodeInternal(nodeId));
  }

  /**
   * 并发断开所有已连接节点及排队挂起中的节点操作并释放全部通道与传输句柄。
   *
   * @returns 全部节点清理完成 Promise
   */
  public async disconnectAll(): Promise<void> {
    const ids = Array.from(new Set([...this.connections.keys(), ...this.pendingOps.keys()]));
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  // 将同一 nodeId 上的连接与断开任务串行排队，避免并发竞态。
  private runSerialized<T>(nodeId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.pendingOps.get(nodeId) ?? Promise.resolve();
    const next = prev.then(task, task);
    this.pendingOps.set(
      nodeId,
      next.finally(() => {
        if (this.pendingOps.get(nodeId) === next) {
          this.pendingOps.delete(nodeId);
        }
      }),
    );
    return next;
  }

  // 从映射表移除指定节点连接并执行异步关闭。
  private async closeNodeInternal(nodeId: string): Promise<void> {
    const existing = this.connections.get(nodeId);
    if (!existing) {
      return;
    }
    this.connections.delete(nodeId);
    await existing.close();
  }
}
