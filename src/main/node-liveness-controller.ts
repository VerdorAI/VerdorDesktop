/**
 * `[Main]` 按 `(deviceId, transportGen)` 物理隔离的节点级独立保活状态机控制器（`design/0094`）。
 *
 * @remarks
 * 本模块运行于 Electron `[Main]` 主进程，将节点存活监控与单会话活跃态彻底解耦，统一仲裁：
 * 1. `WatchNotices` 保活流遥测事件（`alive` / `soft_timeout` / `stream_dropped`）；
 * 2. 软超时与系统休眠唤醒（`powerMonitor('resume')`）触发的单飞 `Handshake(5s)` 主动探活；
 * 3. `hub_zk_relay` 双源仲裁（`HubE2eeTunnel` 隧道重连期间暂停 `WatchNotices` 独立 60s 计时，避免双源竞态）；
 * 4. `ssh_tunnel` 子进程意外退出时的传输级重拨号循环（避免在死 UDS 上无效重试流）；
 * 5. 60 秒有界重连窗口（退避 `[500, 1000, 2000, 4000, 8000]ms`）与致命错误 / 临时边车退出快败收敛。
 *
 * @packageDocumentation
 */

import type {
  ConnectionMode,
  ConnectionStatus,
  DeviceActiveLinkKind,
  HandshakeResponse__Output,
} from '../shared/types';
import type { NodeNoticeLivenessEvent } from './rpc/stream-hub';

// ==============================
// 导出保活时间常量与类型契约
// ==============================

/** 软看门狗与系统唤醒触发的单飞 `Handshake` 主动探活超时预算（5 秒）。 */
export const NODE_LIVENESS_PROBE_TIMEOUT_MS = 5_000;

/** 节点 `reconnecting` 状态最大自动重试窗口（60 秒，超限收敛为终态 `error`）。 */
export const NODE_RECONNECT_MAX_WINDOW_MS = 60_000;

/** 节点保活重连与 SSH 传输重拨号固定指数退避序列（毫秒，末档封顶 `8000ms`）。 */
export const NODE_RECONNECT_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000] as const;

/** 保活控制器向 `ConnectionManager` 查询单个节点槽位的最小只读快照。 */
export interface NodeLivenessSlotView {
  readonly transportGen: number;
  readonly status: ConnectionStatus;
  readonly mode: ConnectionMode;
  readonly activeLinkKind: DeviceActiveLinkKind;
  readonly daemonEpoch: string;
  readonly isEphemeralSidecarExited: boolean;
}

/** 节点保活重连状态变化通知载荷。 */
export interface NodeLivenessReconnectUpdate {
  readonly reconnecting: boolean;
  readonly attempt: number;
  readonly reconnectSinceUnixMs: number | null;
  readonly lastHeartbeatUnixMs?: number | null;
  readonly error?: string | null;
}

/** {@link NodeLivenessController} 外部依赖注入契约。 */
export interface NodeLivenessControllerDeps {
  readonly now?: () => number;
  readonly probeTimeoutMs?: number;
  readonly maxReconnectWindowMs?: number;
  readonly retryDelaysMs?: readonly number[];
  readonly getSlotView: (deviceId: string) => NodeLivenessSlotView | null;
  readonly probeHandshake: (
    deviceId: string,
    timeoutMs: number,
  ) => Promise<HandshakeResponse__Output>;
  readonly confirmLivenessProbe: (deviceId: string, noticeGen?: number) => boolean;
  readonly stopWatchNotices: (deviceId: string) => void;
  readonly restartWatchNotices: (deviceId: string) => void;
  readonly redialSshTransport?: (deviceId: string) => Promise<HandshakeResponse__Output>;
  readonly refreshAfterEpochChange: (
    deviceId: string,
    freshHandshake?: HandshakeResponse__Output,
  ) => Promise<void>;
  readonly onHeartbeatConfirmed: (deviceId: string, receivedAtUnixMs: number) => void;
  readonly onReconnectingChanged: (
    deviceId: string,
    update: NodeLivenessReconnectUpdate,
  ) => void;
  readonly onTerminalFailure: (deviceId: string, errorMessage: string) => Promise<void> | void;
}

/**
 * 判断底层 RPC / 传输异常是否属于不可通过自动重试恢复的致命故障（立即跳过 60s 窗口快败）。
 */
export function isFatalLivenessError(err: unknown): boolean {
  if (!err) return false;
  const code =
    typeof err === 'object' &&
    'grpcCode' in err &&
    typeof (err as { grpcCode?: unknown }).grpcCode === 'number'
      ? (err as { grpcCode: number }).grpcCode
      : typeof err === 'object' &&
          'code' in err &&
          typeof (err as { code?: unknown }).code === 'number'
        ? (err as { code: number }).code
        : undefined;
  // gRPC UNAUTHENTICATED (16) / PERMISSION_DENIED (7)
  if (code === 16 || code === 7) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    /\b(?:unauthenticated|permission_denied)\b/i.test(msg) ||
    /cert(?:ificate)?[\s_-]*fingerprint|fingerprint[\s_-]*mismatch|tls[\s_-]*pin|tofu[\s_-]*mismatch|pubkey[\s_-]*mismatch|public[\s_-]*key[\s_-]*mismatch/i.test(
      msg,
    )
  );
}

// ==============================
// 导出每节点隔离保活控制器类
// ==============================

interface NodeLivenessEntry {
  readonly deviceId: string;
  transportGen: number;
  tunnelReconnecting: boolean;
  reconnectSinceUnixMs: number | null;
  reconnectAttempt: number;
  reconnectBudgetTimer: ReturnType<typeof setTimeout> | null;
  lastError: string | null;
  probeInFlight: Promise<boolean> | null;
  epochRefreshInFlight: boolean;
  sshRedialTimer: ReturnType<typeof setTimeout> | null;
  sshRedialInFlight: boolean;
  sshRedialAttempt: number;
  disposed: boolean;
}

/**
 * `[Main]` 管理多设备池全部在线节点独立保活看门狗、双源仲裁与 60s 收敛的核心控制器。
 */
export class NodeLivenessController {
  private readonly deps: NodeLivenessControllerDeps;
  private readonly now: () => number;
  private readonly probeTimeoutMs: number;
  private readonly maxReconnectWindowMs: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly entries = new Map<string, NodeLivenessEntry>();

  constructor(deps: NodeLivenessControllerDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.probeTimeoutMs = deps.probeTimeoutMs ?? NODE_LIVENESS_PROBE_TIMEOUT_MS;
    this.maxReconnectWindowMs = deps.maxReconnectWindowMs ?? NODE_RECONNECT_MAX_WINDOW_MS;
    this.retryDelaysMs = deps.retryDelaysMs ?? NODE_RECONNECT_RETRY_DELAYS_MS;
  }

  /** 为已连接设备槽位注册或重置按 `(deviceId, transportGen)` 隔离的保活状态。 */
  public attachNode(deviceId: string, transportGen: number): void {
    const key = deviceId.trim();
    if (!key) return;
    this.detachNode(key);
    this.entries.set(key, {
      deviceId: key,
      transportGen,
      tunnelReconnecting: false,
      reconnectSinceUnixMs: null,
      reconnectAttempt: 0,
      reconnectBudgetTimer: null,
      lastError: null,
      probeInFlight: null,
      epochRefreshInFlight: false,
      sshRedialTimer: null,
      sshRedialInFlight: false,
      sshRedialAttempt: 0,
      disposed: false,
    });
  }

  /** 在不中断保活状态机的前提下更新该节点的新 `transportGen`（用于 SSH 重拨号或切链换绑）。 */
  public updateNodeTransportGen(deviceId: string, nextTransportGen: number): void {
    const entry = this.entries.get(deviceId.trim());
    if (!entry || entry.disposed) return;
    entry.transportGen = nextTransportGen;
  }

  /** 清理指定节点的全部保活定时器并摘除跟踪记录（幂等，不影响其余健康设备）。 */
  public detachNode(deviceId: string): void {
    const key = deviceId.trim();
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.disposed = true;
    this.clearTimers(entry);
    this.entries.delete(key);
  }

  /** 清理全部节点的保活状态与定时器（应用退出或 `shutdown` 时调用）。 */
  public dispose(): void {
    for (const key of Array.from(this.entries.keys())) {
      this.detachNode(key);
    }
  }

  /** 检查指定节点当前是否处于隧道主导重连期（供外部诊断与测试验证）。 */
  public isTunnelReconnecting(deviceId: string): boolean {
    return Boolean(this.entries.get(deviceId.trim())?.tunnelReconnecting);
  }

  /**
   * 消费来自 {@link RpcStreamHub} 的 `'nodeLiveness'` 结构化事件。
   */
  public handleNoticeLivenessEvent(event: NodeNoticeLivenessEvent): void {
    const entry = this.getValidEntry(event.nodeId);
    if (!entry) return;
    const slot = this.deps.getSlotView(entry.deviceId);
    if (!slot || slot.status !== 'connected' || slot.transportGen !== entry.transportGen) {
      return;
    }

    if (event.kind === 'alive') {
      this.deps.onHeartbeatConfirmed(entry.deviceId, event.receivedAtUnixMs);
      if (!entry.tunnelReconnecting && entry.reconnectSinceUnixMs !== null) {
        this.clearReconnectState(entry);
        this.deps.onReconnectingChanged(entry.deviceId, {
          reconnecting: false,
          attempt: 0,
          reconnectSinceUnixMs: null,
          lastHeartbeatUnixMs: event.receivedAtUnixMs,
          error: null,
        });
      }
      const epochChanged =
        event.epochChanged ||
        Boolean(slot.daemonEpoch && event.daemonEpoch && slot.daemonEpoch !== event.daemonEpoch);
      if (epochChanged) {
        this.triggerEpochRefresh(entry);
      }
      return;
    }

    if (event.kind === 'soft_timeout') {
      if (entry.tunnelReconnecting || entry.sshRedialInFlight || entry.sshRedialTimer !== null) {
        return;
      }
      void this.runSingleFlightProbe(entry, event.gen, 'soft_timeout');
      return;
    }

    // event.kind === 'stream_dropped'
    if (entry.tunnelReconnecting || entry.sshRedialInFlight || entry.sshRedialTimer !== null) {
      return;
    }
    if (event.fatal || slot.isEphemeralSidecarExited) {
      this.deps.stopWatchNotices(entry.deviceId);
      this.triggerTerminalFailure(entry, event.error);
      return;
    }
    this.enterOrUpdateReconnecting(entry, event.error, event.attempt);
  }

  /**
   * 处理 `HubE2eeTunnel.bindLifecycle` 上报的隧道重连态变更，实施与 `WatchNotices` 的双源仲裁。
   */
  public handleTunnelReconnectStateChange(
    deviceId: string,
    info: { readonly reconnecting: boolean; readonly attempt: number; readonly lastError?: string },
  ): void {
    const entry = this.getValidEntry(deviceId);
    if (!entry) return;

    if (info.reconnecting) {
      entry.tunnelReconnecting = true;
      // 隧道主导期：立即暂停 WatchNotices 独立 60s 计时与独立流重试，避免双源重连风暴
      if (entry.reconnectBudgetTimer !== null) {
        clearTimeout(entry.reconnectBudgetTimer);
        entry.reconnectBudgetTimer = null;
      }
      this.deps.stopWatchNotices(entry.deviceId);
      if (entry.reconnectSinceUnixMs === null) {
        entry.reconnectSinceUnixMs = this.now();
      }
      entry.reconnectAttempt = Math.max(1, info.attempt);
      entry.lastError = info.lastError ?? entry.lastError;
      this.deps.onReconnectingChanged(entry.deviceId, {
        reconnecting: true,
        attempt: entry.reconnectAttempt,
        reconnectSinceUnixMs: entry.reconnectSinceUnixMs,
        error: entry.lastError,
      });
      return;
    }

    entry.tunnelReconnecting = false;
    this.clearReconnectState(entry);
    const nowMs = this.now();
    this.deps.onReconnectingChanged(entry.deviceId, {
      reconnecting: false,
      attempt: 0,
      reconnectSinceUnixMs: null,
      lastHeartbeatUnixMs: nowMs,
      error: null,
    });
  }

  /**
   * 处理受管 SSH 转发子进程运行期意外退出，启动受 60s 预算约束的传输级重拨号循环。
   */
  public handleSshTunnelExited(deviceId: string, err?: Error): void {
    const entry = this.getValidEntry(deviceId);
    if (!entry) return;
    const message = err?.message || 'SSH tunnel exited unexpectedly';
    this.deps.stopWatchNotices(entry.deviceId);
    if (isFatalLivenessError(err)) {
      this.triggerTerminalFailure(entry, message);
      return;
    }
    if (entry.sshRedialInFlight || entry.sshRedialTimer !== null) {
      return;
    }
    entry.sshRedialAttempt = 0;
    this.enterOrUpdateReconnecting(entry, message, 1);
    if (!entry.disposed) {
      this.scheduleNextSshRedial(entry, true);
    }
  }

  /**
   * 在用户手动重连或 `UpdateDaemon` 轮询唤醒 `reconnecting` 节点时，立即执行一次即时探活/重拨。
   */
  public async wakeProbeForNode(deviceId: string): Promise<boolean> {
    const entry = this.getValidEntry(deviceId);
    if (!entry) return false;

    if (entry.sshRedialTimer !== null && this.deps.redialSshTransport) {
      clearTimeout(entry.sshRedialTimer);
      entry.sshRedialTimer = null;
      return this.executeSshRedialAttempt(entry);
    }
    if (entry.tunnelReconnecting) {
      return false;
    }
    return this.runSingleFlightProbe(entry, undefined, 'manual_wake');
  }

  /**
   * 宿主机休眠唤醒（`powerMonitor('resume')`）后，对全部在线且非隧道重连态设备执行单飞 `Handshake(5s)` 探活。
   */
  public handlePowerResume(): void {
    for (const entry of Array.from(this.entries.values())) {
      if (entry.disposed || entry.tunnelReconnecting || entry.sshRedialInFlight) {
        continue;
      }
      const slot = this.deps.getSlotView(entry.deviceId);
      if (!slot || slot.status !== 'connected' || slot.transportGen !== entry.transportGen) {
        continue;
      }
      void this.runSingleFlightProbe(entry, undefined, 'power_resume');
    }
  }

  // ==============================
  // 私有单飞探活、重连预算窗与 SSH 重拨号编排
  // ==============================

  private getValidEntry(deviceId: string): NodeLivenessEntry | null {
    const entry = this.entries.get(deviceId.trim());
    if (!entry || entry.disposed) return null;
    return entry;
  }

  private clearTimers(entry: NodeLivenessEntry): void {
    if (entry.reconnectBudgetTimer !== null) {
      clearTimeout(entry.reconnectBudgetTimer);
      entry.reconnectBudgetTimer = null;
    }
    if (entry.sshRedialTimer !== null) {
      clearTimeout(entry.sshRedialTimer);
      entry.sshRedialTimer = null;
    }
  }

  private clearReconnectState(entry: NodeLivenessEntry): void {
    this.clearTimers(entry);
    entry.reconnectSinceUnixMs = null;
    entry.reconnectAttempt = 0;
    entry.lastError = null;
    entry.sshRedialAttempt = 0;
  }

  private isEntryStillCurrent(entry: NodeLivenessEntry, expectedGen: number): boolean {
    if (entry.disposed || this.entries.get(entry.deviceId) !== entry) {
      return false;
    }
    const slot = this.deps.getSlotView(entry.deviceId);
    return Boolean(slot && slot.status === 'connected' && slot.transportGen === expectedGen);
  }

  private enterOrUpdateReconnecting(
    entry: NodeLivenessEntry,
    errorMessage: string,
    attemptHint?: number,
  ): void {
    const nowMs = this.now();
    entry.lastError = errorMessage || entry.lastError;
    if (entry.reconnectSinceUnixMs === null) {
      entry.reconnectSinceUnixMs = nowMs;
      entry.reconnectAttempt = Math.max(1, attemptHint ?? 1);
      this.armReconnectBudgetTimer(entry);
    } else {
      const elapsed = nowMs - entry.reconnectSinceUnixMs;
      if (elapsed >= this.maxReconnectWindowMs) {
        this.deps.stopWatchNotices(entry.deviceId);
        this.triggerTerminalFailure(entry, entry.lastError || errorMessage);
        return;
      }
      entry.reconnectAttempt = Math.max(entry.reconnectAttempt + 1, attemptHint ?? 1);
      if (entry.reconnectBudgetTimer === null) {
        this.armReconnectBudgetTimer(entry);
      }
    }

    this.deps.onReconnectingChanged(entry.deviceId, {
      reconnecting: true,
      attempt: entry.reconnectAttempt,
      reconnectSinceUnixMs: entry.reconnectSinceUnixMs,
      error: entry.lastError,
    });
  }

  private armReconnectBudgetTimer(entry: NodeLivenessEntry): void {
    if (entry.reconnectBudgetTimer !== null) {
      clearTimeout(entry.reconnectBudgetTimer);
      entry.reconnectBudgetTimer = null;
    }
    const since = entry.reconnectSinceUnixMs ?? this.now();
    const remainMs = Math.max(0, this.maxReconnectWindowMs - (this.now() - since));
    const expectedGen = entry.transportGen;
    entry.reconnectBudgetTimer = setTimeout(() => {
      entry.reconnectBudgetTimer = null;
      if (!this.isEntryStillCurrent(entry, expectedGen) || entry.tunnelReconnecting) {
        return;
      }
      this.deps.stopWatchNotices(entry.deviceId);
      this.triggerTerminalFailure(
        entry,
        entry.lastError || 'Node keepalive reconnect timed out after 60s',
      );
    }, remainMs);
  }

  private runSingleFlightProbe(
    entry: NodeLivenessEntry,
    noticeGen: number | undefined,
    trigger: 'soft_timeout' | 'power_resume' | 'manual_wake',
  ): Promise<boolean> {
    if (entry.probeInFlight) {
      return entry.probeInFlight;
    }
    const expectedGen = entry.transportGen;
    let task: Promise<boolean> | null = null;
    task = (async (): Promise<boolean> => {
      try {
        const freshHs = await this.deps.probeHandshake(entry.deviceId, this.probeTimeoutMs);
        if (!this.isEntryStillCurrent(entry, expectedGen)) {
          return false;
        }
        const nowMs = this.now();
        const confirmed = this.deps.confirmLivenessProbe(entry.deviceId, noticeGen);
        this.deps.onHeartbeatConfirmed(entry.deviceId, nowMs);

        const wasReconnecting = entry.reconnectSinceUnixMs !== null;
        if (wasReconnecting && !entry.tunnelReconnecting) {
          this.clearReconnectState(entry);
          this.deps.onReconnectingChanged(entry.deviceId, {
            reconnecting: false,
            attempt: 0,
            reconnectSinceUnixMs: null,
            lastHeartbeatUnixMs: nowMs,
            error: null,
          });
        }
        // 若此前流已断开（如休眠后流死或重连期探活先通），立即补齐 WatchNotices 流
        if (!confirmed || wasReconnecting) {
          try {
            this.deps.restartWatchNotices(entry.deviceId);
          } catch {
            // 忽略补齐异常
          }
        }

        const slot = this.deps.getSlotView(entry.deviceId);
        const epochChanged = Boolean(
          slot?.daemonEpoch && freshHs.daemonEpoch && slot.daemonEpoch !== freshHs.daemonEpoch,
        );
        if (epochChanged) {
          this.triggerEpochRefresh(entry, freshHs);
        }
        return true;
      } catch (err) {
        if (!this.isEntryStillCurrent(entry, expectedGen) || entry.tunnelReconnecting) {
          return false;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        const slot = this.deps.getSlotView(entry.deviceId);
        if (isFatalLivenessError(err) || slot?.isEphemeralSidecarExited) {
          this.deps.stopWatchNotices(entry.deviceId);
          this.triggerTerminalFailure(entry, errMsg);
          return false;
        }
        this.enterOrUpdateReconnecting(entry, errMsg);
        if (!entry.disposed && (trigger === 'soft_timeout' || trigger === 'power_resume')) {
          try {
            this.deps.restartWatchNotices(entry.deviceId);
          } catch {
            // 节点已不可用时交由预算定时器兜底收敛
          }
        }
        return false;
      } finally {
        if (entry.probeInFlight === task) {
          entry.probeInFlight = null;
        }
      }
    })();

    entry.probeInFlight = task;
    return task;
  }

  private scheduleNextSshRedial(entry: NodeLivenessEntry, immediateFirstDelay = false): void {
    if (entry.disposed || !this.deps.redialSshTransport) {
      return;
    }
    const since = entry.reconnectSinceUnixMs ?? this.now();
    if (this.now() - since >= this.maxReconnectWindowMs) {
      this.triggerTerminalFailure(entry, entry.lastError || 'SSH tunnel reconnect timed out');
      return;
    }
    const step = entry.sshRedialAttempt;
    const delayMs = immediateFirstDelay
      ? this.retryDelaysMs[0] ?? 500
      : this.retryDelaysMs[Math.min(step, this.retryDelaysMs.length - 1)] ?? 8_000;
    const expectedGen = entry.transportGen;
    entry.sshRedialTimer = setTimeout(() => {
      entry.sshRedialTimer = null;
      if (!this.isEntryStillCurrent(entry, expectedGen)) {
        return;
      }
      void this.executeSshRedialAttempt(entry);
    }, delayMs);
  }

  private async executeSshRedialAttempt(entry: NodeLivenessEntry): Promise<boolean> {
    if (entry.disposed || entry.sshRedialInFlight || !this.deps.redialSshTransport) {
      return false;
    }
    const expectedGen = entry.transportGen;
    const prevEpoch = this.deps.getSlotView(entry.deviceId)?.daemonEpoch ?? '';
    entry.sshRedialInFlight = true;
    entry.sshRedialAttempt += 1;
    try {
      const freshHs = await this.deps.redialSshTransport(entry.deviceId);
      if (entry.disposed || this.entries.get(entry.deviceId) !== entry) {
        return false;
      }
      const epochChanged = Boolean(
        prevEpoch && freshHs.daemonEpoch && prevEpoch !== freshHs.daemonEpoch,
      );
      this.clearReconnectState(entry);
      const nowMs = this.now();
      this.deps.onReconnectingChanged(entry.deviceId, {
        reconnecting: false,
        attempt: 0,
        reconnectSinceUnixMs: null,
        lastHeartbeatUnixMs: nowMs,
        error: null,
      });
      if (epochChanged) {
        this.triggerEpochRefresh(entry, freshHs);
      }
      return true;
    } catch (err) {
      if (!this.isEntryStillCurrent(entry, expectedGen)) {
        return false;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isFatalLivenessError(err)) {
        this.triggerTerminalFailure(entry, errMsg);
        return false;
      }
      this.enterOrUpdateReconnecting(entry, errMsg, entry.sshRedialAttempt);
      if (!entry.disposed) {
        this.scheduleNextSshRedial(entry, false);
      }
      return false;
    } finally {
      entry.sshRedialInFlight = false;
    }
  }

  private triggerEpochRefresh(
    entry: NodeLivenessEntry,
    freshHandshake?: HandshakeResponse__Output,
  ): void {
    if (entry.epochRefreshInFlight || entry.disposed) {
      return;
    }
    entry.epochRefreshInFlight = true;
    void this.deps
      .refreshAfterEpochChange(entry.deviceId, freshHandshake)
      .catch(() => undefined)
      .finally(() => {
        entry.epochRefreshInFlight = false;
      });
  }

  private triggerTerminalFailure(entry: NodeLivenessEntry, errorMessage: string): void {
    if (entry.disposed) return;
    const deviceId = entry.deviceId;
    this.detachNode(deviceId);
    void Promise.resolve(this.deps.onTerminalFailure(deviceId, errorMessage)).catch(() => undefined);
  }
}
