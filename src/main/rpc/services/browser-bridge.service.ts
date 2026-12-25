/**
 * `[Main]` `BrowserService.AttachBrowserClient` 独立双向控制流桥接服务（`design/0061`、`design/0082`）。
 *
 * @remarks
 * 将 Electron 桌面端注册为指定 `nodeId` 的 VerdorDaemon 在线内置浏览器执行后端，独立管理无截止期限的双向流、
 * 单调 `connectionGeneration`、按 `nodeId` 严格过滤的标签心跳与 `BrowserClientHello.initialTabs` 无损切流交接、
 * 在途指令安全窗口计数（供 `CutoverFenceController` 协调）、指数退避重连与有界背压写入。
 */

import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import type { BrowserClientFrame } from '../../../shared/gen/verdor/core/v1/BrowserClientFrame';
import type { BrowserControlState as ProtoBrowserControlState } from '../../../shared/gen/verdor/core/v1/BrowserControlState';
import type { BrowserDaemonFrame__Output } from '../../../shared/gen/verdor/core/v1/BrowserDaemonFrame';
import type { BrowserTabBinding } from '../../../shared/gen/verdor/core/v1/BrowserTabBinding';
import type { BrowserControlState, BrowserControlStateEvent } from '../../../shared/types/browser';
import type { BrowserAutomationController } from '../../browser';
import { DEFAULT_NODE_ID, type GrpcClientPool } from '../client-pool';

// ==============================
// 导出 BrowserBridgeService 与过滤回调类型
// ==============================

const HEARTBEAT_INTERVAL_MS = 20_000;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

/** 带可选 `nodeId` 归属标签的运行期浏览器受控状态扩展类型。 */
export type NodeTaggedBrowserControlStateEvent = BrowserControlStateEvent & {
  readonly nodeId?: string;
};

/** 判定某条浏览器标签快照是否归属指定 `nodeId` 的过滤函数签名。 */
export type BrowserTabNodeFilter = (
  event: NodeTaggedBrowserControlStateEvent,
  targetNodeId: string,
) => boolean;

/**
 * `[Main]` 管理桌面端与单台节点 Daemon 之间 `AttachBrowserClient` 双向控制流的全生命周期。
 */
export class BrowserBridgeService {
  private readonly clientId = `desktop_${randomUUID().slice(0, 12)}`;
  private controller: BrowserAutomationController | null = null;
  private tabFilter: BrowserTabNodeFilter | null = null;
  private activeSessionId = '';
  private generation = 0;
  private running = false;
  private nodeId = DEFAULT_NODE_ID;
  private stream: grpc.ClientDuplexStream<BrowserClientFrame, BrowserDaemonFrame__Output> | null =
    null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private tabSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private writeQueue: BrowserClientFrame[] = [];
  private waitingDrain = false;
  private inFlightCommandCount = 0;
  private readonly idleWaiters = new Set<() => void>();

  constructor(
    private readonly pool: GrpcClientPool,
    options?: { readonly tabFilter?: BrowserTabNodeFilter },
  ) {
    this.tabFilter = options?.tabFilter ?? null;
  }

  /** 获取当前桥接服务的目标节点 `nodeId`。 */
  public getNodeId(): string {
    return this.nodeId;
  }

  /** 判断当前桥接是否存在未回执的在途 `executeCommand` 指令（供 `CutoverFenceController` 安全窗口判断）。 */
  public hasInFlightCommand(): boolean {
    return this.inFlightCommandCount > 0;
  }

  /**
   * 等待当前节点在途的 Browser Use 指令全部完成回执；超时返回 `false`。
   */
  public waitForIdle(timeoutMs = 5_000): Promise<boolean> {
    if (this.inFlightCommandCount <= 0) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const wake = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.idleWaiters.delete(wake);
        resolve(false);
      }, Math.max(1, timeoutMs));
      timer.unref?.();
      this.idleWaiters.add(wake);
    });
  }

  /** 绑定主进程自动化控制器实例。 */
  public setController(controller: BrowserAutomationController | null): void {
    this.controller = controller;
  }

  /** 配置按 `nodeId` 归属隔离标签上报的过滤回调。 */
  public setTabFilter(filter: BrowserTabNodeFilter | null): void {
    this.tabFilter = filter;
  }

  /** 上报当前渲染层激活会话 ID，并在流在线时立即推送一次轻量心跳。 */
  public reportActiveSession(sessionId: string): void {
    const trimmed = sessionId.trim();
    if (trimmed === this.activeSessionId) return;
    this.activeSessionId = trimmed;
    this.sendHeartbeat();
  }

  /** 将主进程自动化控制器发出的单标签状态变更推送至归属节点 Daemon（跨节点标签严格丢弃）。 */
  public publishTabState(event: NodeTaggedBrowserControlStateEvent): void {
    if (!this.belongsToNode(event)) {
      return;
    }
    this.enqueueFrame({
      tabStateChanged: toProtoBinding(event),
    });
  }

  /** 当用户打开、关闭或导航浏览器标签页时防抖推送心跳，确保 Daemon 及时感知全部空闲与受控标签。 */
  public notifyTabsChanged(): void {
    if (!this.stream || !this.running) return;
    if (this.tabSyncDebounceTimer !== null) {
      clearTimeout(this.tabSyncDebounceTimer);
    }
    this.tabSyncDebounceTimer = setTimeout(() => {
      this.tabSyncDebounceTimer = null;
      this.sendHeartbeat();
    }, 150);
  }

  /** 启动与目标节点 Daemon 的 `AttachBrowserClient` 双向控制流（重复调用先清理旧流）。 */
  public start(nodeId = DEFAULT_NODE_ID): void {
    this.stop();
    this.running = true;
    this.nodeId = nodeId;
    this.reconnectAttempt = 0;
    this.openStream();
  }

  /**
   * 仅摘除旧通道上的 `AttachBrowserClient` 双向流（用于单路代次围栏切流），
   * **不撤销任何受控标签租约**且保留单调递增的 `generation`，以便切流后由 {@link reattachAfterCutover} 无损接力。
   */
  public detachForCutover(): void {
    this.clearTimers();
    this.writeQueue = [];
    this.waitingDrain = false;
    if (this.stream) {
      const current = this.stream;
      this.stream = null;
      current.removeAllListeners();
      current.on('error', () => {});
      try {
        current.cancel();
      } catch {
        // ignore cancel error
      }
    }
  }

  /**
   * 单路代次围栏切流后在新通道上以更高 `connectionGeneration` 重挂双向控制流，
   * 并在首帧 `BrowserClientHello.initialTabs` 携带本节点全部活跃标签完成无损交接。
   */
  public reattachAfterCutover(): void {
    if (!this.running) return;
    this.detachForCutover();
    this.reconnectAttempt = 0;
    this.openStream();
  }

  /** 停止双向控制流、取消重连定时器；传入 `revokeReason` 时同步撤销受控标签绑定。 */
  public stop(revokeReason?: string): void {
    this.running = false;
    this.detachForCutover();
    if (revokeReason) {
      this.controller?.revokeAll(revokeReason);
    }
  }

  // ==============================
  // 私有双向流建立、节点标签过滤、背压队列与重连
  // ==============================

  private belongsToNode(event: NodeTaggedBrowserControlStateEvent): boolean {
    const explicitNodeId = typeof event.nodeId === 'string' ? event.nodeId.trim() : '';
    if (explicitNodeId) {
      return explicitNodeId === this.nodeId;
    }
    if (this.tabFilter) {
      return this.tabFilter(event, this.nodeId);
    }
    // 兼容旧版未标记 nodeId 的标签：仅归属当前活跃/默认节点
    return this.nodeId === this.pool.getActiveNodeId() || this.nodeId === DEFAULT_NODE_ID;
  }

  private collectFilteredTabBindings(): BrowserTabBinding[] {
    const states: NodeTaggedBrowserControlStateEvent[] =
      typeof this.controller?.listReportedStates === 'function'
        ? (this.controller.listReportedStates() as NodeTaggedBrowserControlStateEvent[])
        : ((this.controller?.listBoundStates() ?? []) as NodeTaggedBrowserControlStateEvent[]);
    return states.filter((ev) => this.belongsToNode(ev)).map(toProtoBinding);
  }

  private openStream(): void {
    if (!this.running) return;
    const conn = this.pool.get(this.nodeId);
    if (!conn) {
      this.scheduleReconnect();
      return;
    }

    const gen = ++this.generation;
    const metadata = conn.buildMetadata();
    // 双向控制流严禁设置 unary deadline。
    const stream = conn.browser.attachBrowserClient(metadata);
    this.stream = stream;
    this.writeQueue = [];
    this.waitingDrain = false;

    stream.on('drain', () => {
      if (this.stream !== stream) return;
      this.waitingDrain = false;
      this.flushQueue();
    });

    stream.on('data', (frame: BrowserDaemonFrame__Output) => {
      if (this.stream !== stream || !this.running) return;
      this.handleDaemonFrame(frame, gen, stream);
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (this.stream !== stream) return;
      this.cleanupStreamRef(stream);
      if (err?.code === grpc.status.UNIMPLEMENTED) {
        // 目标 Daemon 尚未实现 BrowserService，永久停止重连以免刷屏。
        this.running = false;
        return;
      }
      if (this.running) this.scheduleReconnect();
    });

    stream.on('end', () => {
      if (this.stream !== stream) return;
      this.cleanupStreamRef(stream);
      if (this.running) this.scheduleReconnect();
    });

    // 首帧发送 BrowserClientHello（附带严格按 nodeId 过滤的 initialTabs，支撑热切流无损交接）。
    const initialTabs = this.collectFilteredTabBindings();
    this.reconnectAttempt = 0;
    this.enqueueFrame({
      hello: {
        clientId: this.clientId,
        clientKind: 'desktop_electron',
        activeSessionId: this.activeSessionId,
        capabilities: [
          'ax_snapshot',
          'screenshot_png',
          'human_takeover',
          'element_annotation',
          'cdp_allowlist',
        ],
        maxSurfaces: 16,
        connectionGeneration: String(gen),
        initialTabs,
      },
    });
    // 重连后同步当前已绑定的受控标签页。
    this.sendHeartbeat();

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private handleDaemonFrame(
    frame: BrowserDaemonFrame__Output,
    streamGen: number,
    originStream: grpc.ClientDuplexStream<BrowserClientFrame, BrowserDaemonFrame__Output>,
  ): void {
    const controller = this.controller;
    if (!controller) return;

    if (frame.commandRequest) {
      const req = frame.commandRequest;
      const requestId = req.requestId || '';
      this.inFlightCommandCount += 1;
      void controller
        .executeCommand({
          requestId,
          sessionId: req.sessionId || '',
          tabId: req.tabId || '',
          action: req.action || '',
          payloadJson: req.payloadJson || '',
          timeoutMs: req.timeoutMs || 30_000,
          expectedControlEpoch: Number(req.expectedControlEpoch || 0),
        })
        .then((res) => {
          // 防跨代次串流：仅当前活跃流代次一致时回写响应。
          if (!this.running || this.generation !== streamGen || this.stream !== originStream) {
            return;
          }
          this.enqueueFrame({
            commandResponse: {
              requestId: res.requestId,
              ok: res.ok,
              errorCode: res.errorCode ?? '',
              errorMessage: res.errorMessage ?? '',
              resultJson: res.resultJson ?? '',
              imagePng: res.imagePng ? Buffer.from(res.imagePng) : Buffer.alloc(0),
            },
          });
        })
        .finally(() => {
          this.inFlightCommandCount = Math.max(0, this.inFlightCommandCount - 1);
          if (this.inFlightCommandCount === 0 && this.idleWaiters.size > 0) {
            const pending = Array.from(this.idleWaiters);
            this.idleWaiters.clear();
            for (const wake of pending) {
              wake();
            }
          }
        });
      return;
    }

    if (frame.controlDirective) {
      const dir = frame.controlDirective;
      void controller.handleDaemonDirective(
        dir.sessionId || '',
        dir.tabId || '',
        dir.action || '',
      );
      return;
    }

    if (frame.cancelCommand) {
      controller.cancelCommand(
        frame.cancelCommand.requestId || '',
        frame.cancelCommand.reason || 'cancelled',
      );
    }
  }

  private sendHeartbeat(): void {
    if (!this.stream || !this.running) return;
    const tabs = this.collectFilteredTabBindings();
    this.enqueueFrame({
      heartbeat: {
        activeSessionId: this.activeSessionId,
        tabs,
        connectionGeneration: String(this.generation),
      },
    });
  }

  private enqueueFrame(frame: BrowserClientFrame): void {
    if (!this.stream || !this.running) return;
    if (this.writeQueue.length >= 128) {
      // 丢弃队列中最早的心跳帧防止内存堆积。
      const hbIdx = this.writeQueue.findIndex((f) => Boolean(f.heartbeat));
      if (hbIdx >= 0) this.writeQueue.splice(hbIdx, 1);
      else return;
    }
    this.writeQueue.push(frame);
    this.flushQueue();
  }

  private flushQueue(): void {
    if (!this.stream || this.waitingDrain) return;
    while (this.writeQueue.length > 0 && this.stream) {
      const next = this.writeQueue.shift()!;
      const currentStream = this.stream;
      try {
        const ok = currentStream.write(next);
        if (!ok) {
          this.waitingDrain = true;
          return;
        }
      } catch {
        this.cleanupStreamRef(currentStream);
        if (this.running) this.scheduleReconnect();
        return;
      }
    }
  }

  private cleanupStreamRef(
    stream: grpc.ClientDuplexStream<BrowserClientFrame, BrowserDaemonFrame__Output>,
  ): void {
    if (this.stream === stream) this.stream = null;
    this.clearTimers();
    this.writeQueue = [];
    this.waitingDrain = false;
  }

  private clearTimers(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.tabSyncDebounceTimer !== null) {
      clearTimeout(this.tabSyncDebounceTimer);
      this.tabSyncDebounceTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer !== null) return;
    const delayMs = Math.min(
      MAX_RECONNECT_DELAY_MS,
      INITIAL_RECONNECT_DELAY_MS * Math.pow(2, Math.min(this.reconnectAttempt, 4)),
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openStream();
    }, delayMs);
  }
}

// ==============================
// 私有枚举转换辅助
// ==============================

function toProtoControlState(state: BrowserControlState): ProtoBrowserControlState {
  switch (state) {
    case 'agent_controlled':
      return 'BROWSER_CONTROL_STATE_AGENT_CONTROLLED';
    case 'agent_standby':
      return 'BROWSER_CONTROL_STATE_AGENT_STANDBY';
    case 'paused_by_human':
      return 'BROWSER_CONTROL_STATE_PAUSED_BY_HUMAN';
    case 'paused_by_devtools':
      return 'BROWSER_CONTROL_STATE_PAUSED_BY_DEVTOOLS';
    default:
      return 'BROWSER_CONTROL_STATE_IDLE';
  }
}

function toProtoBinding(ev: BrowserControlStateEvent): BrowserTabBinding {
  return {
    tabId: ev.tabId,
    ownerSessionId: ev.ownerSessionId,
    handedOffFromUser: ev.handedOffFromUser,
    controlState: toProtoControlState(ev.controlState),
    controlEpoch: String(ev.controlEpoch),
    displayHost: ev.displayHost,
    title: ev.title ?? '',
    pauseReason: ev.pauseReason ?? '',
  };
}
