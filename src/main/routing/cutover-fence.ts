/**
 * `[Main]` 单路代次围栏（Cutover Fence）无损切流控制器（`design/0085`）。
 *
 * @remarks
 * 严格按以下五步完成单台设备的底层物理链路无缝升迁（如 `hub_zk_relay` → `lan` / `tailscale`），
 * 彻底杜绝双流并发导致的流式文本双倍拼接损坏（`"HelloHello"`）与浏览器指令竞态：
 * 1. **静默预热**：仅建立候选通道并执行 `NodeService.Handshake` 核验 `daemon_id` 与 RTT，绝不提前开启任何观测流；
 * 2. **Browser Use 安全窗口协调**：若目标节点存在在途未回执的 `executeCommand`，最多等待 `5,000ms` 待其收口；
 * 3. **原子代次围栏切换**：递增该节点 `channelGen` → 先摘除并取消旧通道全部观测流（保留精确游标）→
 *    原子替换 `GrpcClientPool` 出站连接句柄 → 在新通道上凭精确游标单路重挂观测流与 `AttachBrowserClient`（携带 `initial_tabs`）；
 * 4. **旧通道分层排空**：保持旧通道打开直至其上引用计数的在途 Unary RPC 与 6 类不可重放动作流自然结束
 *    （硬兜底上限 `5 min`）后再 `close()`；
 * 5. **滞回冷却保护**：单台设备两次切流之间强制保持 `15,000ms` 冷却期，防抖动震荡。
 */

import type {
  DeviceActiveLinkKind,
  HandshakeResponse__Output,
} from '../../shared/types/connection';
import type { GrpcClientPool, NodeRpcConnection } from '../rpc/client-pool';
import type { NodeStreamCutoverSnapshot, RpcStreamHub } from '../rpc/stream-hub';

// ==============================
// 导出切流常量、依赖与结果契约
// ==============================

/** 单台设备两次切链之间的强制冷却时长（15 秒）。 */
export const CUTOVER_COOLDOWN_MS = 15_000;

/** 切流前等待在途 Browser Use 指令完成的最长安全窗口（5 秒）。 */
export const BROWSER_SAFE_WINDOW_TIMEOUT_MS = 5_000;

/** 旧通道排空在途 Unary RPC 与 6 类不可重放动作流的硬超时上限（5 分钟）。 */
export const OLD_CHANNEL_DRAIN_CAP_MS = 5 * 60_000;

/** 切流控制器外部协作依赖接口。 */
export interface CutoverFenceDeps {
  readonly pool: Pick<
    GrpcClientPool,
    'swapConnection' | 'waitForConnectionDrain' | 'getClientId' | 'getClientVersion'
  >;
  readonly streams: Pick<
    RpcStreamHub,
    'detachNodeStreamsForCutover' | 'reattachNodeStreams'
  > & {
    readonly clearCutoverSuspended?: (nodeId: string) => void;
  };
  readonly hasInFlightBrowserCommand: (nodeId: string) => boolean;
  readonly waitForBrowserCommandIdle?: (nodeId: string, timeoutMs: number) => Promise<boolean>;
  readonly detachBrowserBridge?: (nodeId: string) => void;
  readonly reattachBrowserBridge?: (nodeId: string) => void;
  /** 可选自定义握手函数（默认调用候选连接自身的 `conn.node.handshake`）。 */
  readonly handshakeConnection?: (conn: NodeRpcConnection) => Promise<HandshakeResponse__Output>;
  readonly now?: () => number;
  readonly cooldownMs?: number;
  readonly browserWaitTimeoutMs?: number;
  readonly drainCapMs?: number;
}

/** 发起一次单路代次切流的入参。 */
export interface ExecuteCutoverParams {
  /** 目标节点在 `GrpcClientPool` 中的 `nodeId`。 */
  readonly nodeId: string;
  /** 期望匹配的权威 `daemon_id`；握手返回不一致时立即中止切流并关闭候选连接。 */
  readonly expectedDaemonId?: string;
  /** 目标链路类别（用于记录与返回摘要）。 */
  readonly targetLinkKind: DeviceActiveLinkKind;
  /** 静默预热回调：仅拨号并返回尚未注册到连接池、未挂观测流的候选 {@link NodeRpcConnection}。 */
  readonly dialCandidate: () => Promise<NodeRpcConnection>;
  /** 可选切流原因（供 L3 诊断记录）。 */
  readonly reason?: string;
  /** 是否忽略 15 秒冷却（仅用于用户手动点击强制探测切链）。 */
  readonly force?: boolean;
}

/** 单路代次切流执行结果。 */
export type CutoverResult =
  | {
      readonly ok: true;
      readonly nodeId: string;
      readonly channelGen: number;
      readonly handshake: HandshakeResponse__Output;
      readonly latencyMs: number;
      readonly targetLinkKind: DeviceActiveLinkKind;
      readonly endpointAddress: string;
      readonly drainedPromise: Promise<void>;
    }
  | {
      readonly ok: false;
      readonly nodeId: string;
      readonly deferred?: boolean;
      readonly reason:
        | 'cooldown_active'
        | 'cutover_in_progress'
        | 'prewarm_failed'
        | 'daemon_id_mismatch'
        | 'browser_command_in_flight';
      readonly remainingCooldownMs?: number;
      readonly error?: string;
    };

// ==============================
// 导出单路代次围栏控制器
// ==============================

interface PerNodeCutoverState {
  channelGen: number;
  lastCutoverAtMs: number;
  inProgress: boolean;
}

/**
 * `[Main]` 管理每台设备单路代次围栏切流、Browser Use 安全窗口协调与旧通道排空的控制器。
 */
export class CutoverFenceController {
  private readonly deps: CutoverFenceDeps;
  private readonly now: () => number;
  private readonly cooldownMs: number;
  private readonly browserWaitTimeoutMs: number;
  private readonly drainCapMs: number;
  private readonly nodeState = new Map<string, PerNodeCutoverState>();
  private readonly activeDrains = new Set<Promise<void>>();

  constructor(deps: CutoverFenceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.cooldownMs = deps.cooldownMs ?? CUTOVER_COOLDOWN_MS;
    this.browserWaitTimeoutMs = deps.browserWaitTimeoutMs ?? BROWSER_SAFE_WINDOW_TIMEOUT_MS;
    this.drainCapMs = deps.drainCapMs ?? OLD_CHANNEL_DRAIN_CAP_MS;
  }

  /** 获取指定节点当前的单调通道代次编号。 */
  public getChannelGen(nodeId: string): number {
    return this.nodeState.get(nodeId)?.channelGen ?? 0;
  }

  /** 检查目标节点当前是否允许发起切流（校验并发锁与 15 秒冷却窗口）。 */
  public canCutover(
    nodeId: string,
    force = false,
  ): { readonly allowed: boolean; readonly remainingCooldownMs: number } {
    const st = this.nodeState.get(nodeId);
    if (!st) {
      return { allowed: true, remainingCooldownMs: 0 };
    }
    if (st.inProgress) {
      return { allowed: false, remainingCooldownMs: 0 };
    }
    if (force || st.lastCutoverAtMs <= 0) {
      return { allowed: true, remainingCooldownMs: 0 };
    }
    const elapsed = this.now() - st.lastCutoverAtMs;
    if (elapsed < this.cooldownMs) {
      return {
        allowed: false,
        remainingCooldownMs: Math.max(0, this.cooldownMs - elapsed),
      };
    }
    return { allowed: true, remainingCooldownMs: 0 };
  }

  /** 返回当前尚在后台排空中的旧通道数量。 */
  public getDrainingCount(): number {
    return this.activeDrains.size;
  }

  /** 等待所有后台排空中的旧通道完成关闭（供应用退出或单元测试收口使用）。 */
  public async waitForAllDrains(): Promise<void> {
    if (this.activeDrains.size === 0) return;
    await Promise.allSettled(Array.from(this.activeDrains));
  }

  /** 清理指定节点的切流状态记录（节点彻底断开时调用）。 */
  public clearNode(nodeId: string): void {
    this.nodeState.delete(nodeId);
    this.deps.streams.clearCutoverSuspended?.(nodeId);
  }

  /**
   * 严格按五步单路代次围栏协议将 `nodeId` 切换至候选物理链路。
   */
  public async executeCutover(params: ExecuteCutoverParams): Promise<CutoverResult> {
    const nodeId = params.nodeId.trim();
    const state = this.getOrCreateState(nodeId);

    if (state.inProgress) {
      return {
        ok: false,
        nodeId,
        reason: 'cutover_in_progress',
      };
    }

    const check = this.canCutover(nodeId, Boolean(params.force));
    if (!check.allowed) {
      return {
        ok: false,
        nodeId,
        reason: 'cooldown_active',
        remainingCooldownMs: check.remainingCooldownMs,
      };
    }

    state.inProgress = true;
    let candidateConn: NodeRpcConnection | null = null;

    try {
      // 步骤 1：静默预热候选链路 — 仅执行拨号与 NodeService.Handshake，绝不开启任何观测流
      const startMs = this.now();
      try {
        candidateConn = await params.dialCandidate();
      } catch (err) {
        return {
          ok: false,
          nodeId,
          reason: 'prewarm_failed',
          error: err instanceof Error ? err.message : String(err),
        };
      }

      let handshake: HandshakeResponse__Output;
      try {
        handshake = await this.performHandshake(candidateConn);
      } catch (err) {
        await candidateConn.close().catch(() => {});
        candidateConn = null;
        return {
          ok: false,
          nodeId,
          reason: 'prewarm_failed',
          error: err instanceof Error ? err.message : String(err),
        };
      }
      const latencyMs = Math.max(0, Math.round(this.now() - startMs));

      const expectedDaemonId = params.expectedDaemonId?.trim();
      if (expectedDaemonId && handshake.daemonId && handshake.daemonId !== expectedDaemonId) {
        await candidateConn.close().catch(() => {});
        candidateConn = null;
        return {
          ok: false,
          nodeId,
          reason: 'daemon_id_mismatch',
          error: `Expected daemon_id=${expectedDaemonId}, got ${handshake.daemonId}`,
        };
      }

      // 步骤 2：Browser Use 安全窗口协调 — 若存在在途未回执的浏览器指令，最多延迟等待 5s
      if (this.deps.hasInFlightBrowserCommand(nodeId)) {
        const becameIdle = await this.waitForBrowserSafeWindow(nodeId);
        if (!becameIdle) {
          await candidateConn.close().catch(() => {});
          candidateConn = null;
          return {
            ok: false,
            nodeId,
            deferred: true,
            reason: 'browser_command_in_flight',
          };
        }
      }

      // 步骤 3：原子代次围栏切换
      // 3a. 递增 channelGen；先摘除并取消旧观测流（保留精确游标与去重水位）
      state.channelGen += 1;
      const channelGen = state.channelGen;
      let oldConn: NodeRpcConnection | null = null;
      let committedConn!: NodeRpcConnection;
      try {
        const streamSnapshot: NodeStreamCutoverSnapshot =
          this.deps.streams.detachNodeStreamsForCutover(nodeId);
        this.deps.detachBrowserBridge?.(nodeId);

        // 3b. 原子替换 GrpcClientPool 中该节点的出站连接句柄
        committedConn = candidateConn;
        candidateConn = null;
        oldConn = this.deps.pool.swapConnection(nodeId, committedConn);

        // 3c. 立即在新通道上凭精确游标单路重挂观测流与浏览器控制流（携带 initial_tabs）
        this.deps.streams.reattachNodeStreams(nodeId, streamSnapshot);
        this.deps.reattachBrowserBridge?.(nodeId);
      } catch (err) {
        this.deps.streams.clearCutoverSuspended?.(nodeId);
        throw err;
      }

      state.lastCutoverAtMs = this.now();

      // 步骤 4：旧通道异步分层排空（等待引用计数在途 Unary RPC 与 6 类动作流完成后关闭，硬上限 5 分钟）
      const drainedPromise = this.scheduleOldConnectionDrain(oldConn);

      return {
        ok: true,
        nodeId,
        channelGen,
        handshake,
        latencyMs,
        targetLinkKind: params.targetLinkKind,
        endpointAddress: committedConn.dialed.endpointAddress,
        drainedPromise,
      };
    } finally {
      state.inProgress = false;
      if (candidateConn) {
        await candidateConn.close().catch(() => {});
      }
    }
  }

  // ==============================
  // 私有握手、Browser Use 等待与旧通道排空辅助
  // ==============================

  private getOrCreateState(nodeId: string): PerNodeCutoverState {
    let st = this.nodeState.get(nodeId);
    if (!st) {
      st = { channelGen: 0, lastCutoverAtMs: 0, inProgress: false };
      this.nodeState.set(nodeId, st);
    }
    return st;
  }

  private performHandshake(conn: NodeRpcConnection): Promise<HandshakeResponse__Output> {
    if (this.deps.handshakeConnection) {
      return this.deps.handshakeConnection(conn);
    }
    return new Promise((resolve, reject) => {
      conn.node.handshake(
        {
          clientKind: 'desktop',
          clientId: this.deps.pool.getClientId(),
          clientVersion: this.deps.pool.getClientVersion(),
          protocolVersion: 1,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(5_000),
        (err, res) => {
          if (err) {
            reject(err);
            return;
          }
          if (!res) {
            reject(new Error('Empty HandshakeResponse during cutover pre-warm'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  private async waitForBrowserSafeWindow(nodeId: string): Promise<boolean> {
    if (this.deps.waitForBrowserCommandIdle) {
      return this.deps.waitForBrowserCommandIdle(nodeId, this.browserWaitTimeoutMs);
    }
    const deadline = this.now() + this.browserWaitTimeoutMs;
    while (this.deps.hasInFlightBrowserCommand(nodeId)) {
      if (this.now() >= deadline) {
        return false;
      }
      await delayMs(25);
    }
    return true;
  }

  private scheduleOldConnectionDrain(oldConn: NodeRpcConnection | null): Promise<void> {
    if (!oldConn) {
      return Promise.resolve();
    }
    let drainTask!: Promise<void>;
    drainTask = (async () => {
      try {
        await this.deps.pool.waitForConnectionDrain(oldConn, this.drainCapMs);
      } finally {
        await oldConn.close().catch(() => {});
        this.activeDrains.delete(drainTask);
      }
    })();
    this.activeDrains.add(drainTask);
    return drainTask;
  }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}
