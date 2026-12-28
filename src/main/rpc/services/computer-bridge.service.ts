/**
 * `[Main]` `ComputerService.AttachComputerClient` 仅限本机通道双向控制流桥接服务（`design/0062`）。
 *
 * @remarks
 * 本服务严格校验底层传输层归属：仅在当前活跃连接属于本地 UDS / Named Pipe 且未进入远程模式时启动，
 * 绝不向 SSH 隧道、Direct TLS 或 VerdorHub 零知识中继节点发起附着。负责维护 `2000ms` 心跳、
 * 单调 `connectionGeneration`、同流 `PrepareTurn -> StartTurn` 事务关联、有界背压写入以及将
 * Daemon 下发的动作指令、取消与租约撤销精准投递至 {@link ComputerController}。
 */

import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import type { ComputerCancelCommand__Output } from '../../../shared/gen/verdor/core/v1/ComputerCancelCommand';
import type { ComputerCapabilities } from '../../../shared/gen/verdor/core/v1/ComputerCapabilities';
import type { ComputerClientFrame } from '../../../shared/gen/verdor/core/v1/ComputerClientFrame';
import type { ComputerCommandRequest__Output } from '../../../shared/gen/verdor/core/v1/ComputerCommandRequest';
import type { ComputerCommandResponse } from '../../../shared/gen/verdor/core/v1/ComputerCommandResponse';
import type { ComputerControlState as ProtoComputerControlState } from '../../../shared/gen/verdor/core/v1/ComputerControlState';
import type { ComputerDaemonFrame__Output } from '../../../shared/gen/verdor/core/v1/ComputerDaemonFrame';
import type { ComputerLeaseStateUpdate } from '../../../shared/gen/verdor/core/v1/ComputerLeaseStateUpdate';
import type { ComputerPrepareTurnResponse__Output } from '../../../shared/gen/verdor/core/v1/ComputerPrepareTurnResponse';
import type { ComputerRevokeLease__Output } from '../../../shared/gen/verdor/core/v1/ComputerRevokeLease';
import type { ComputerStartTurnResponse__Output } from '../../../shared/gen/verdor/core/v1/ComputerStartTurnResponse';
import type { GetComputerControlStatusResponse__Output } from '../../../shared/gen/verdor/core/v1/GetComputerControlStatusResponse';
import type { SubmitTurnCommand } from '../../../shared/gen/verdor/core/v1/SubmitTurnCommand';
import type { ComputerControlState } from '../../../shared/types/computer';
import { logMainInfo, logMainWarn } from '../../app/logger';
import { DEFAULT_NODE_ID, type GrpcClientPool } from '../client-pool';

// ==============================
// 导出 ComputerBridgeService 与契约接口
// ==============================

const COMPUTER_HEARTBEAT_INTERVAL_MS = 2_000;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;
const PREPARE_TURN_TIMEOUT_MS = 10_000;
const START_TURN_TIMEOUT_MS = 25_000;

/** `[Main]` 本机向 Daemon 注册电脑控制桥接流时上报的客户端元数据与能力集合。 */
export interface ComputerBridgeHelloMetadata {
  readonly capabilities: ComputerCapabilities;
  readonly desktopExecutablePath: string;
  readonly desktopVersion: string;
}

/** `[Main]` 电脑控制双向流 2 秒周期心跳中携带的当前租约与锁屏状态摘要。 */
export interface ComputerBridgeHeartbeatState {
  readonly activeLeaseId: string;
  readonly controlEpoch: number;
  readonly state: ComputerControlState;
  readonly independentStopReady: boolean;
  readonly screenLocked: boolean;
}

/** `[Main]` 接收 Daemon 下行电脑控制命令、取消与租约撤销事件的宿主处理器契约。 */
export interface ComputerBridgeDaemonHandler {
  getHelloMetadata(): Promise<ComputerBridgeHelloMetadata>;
  getHeartbeatState(): ComputerBridgeHeartbeatState;
  handleDaemonCommand(req: ComputerCommandRequest__Output): Promise<ComputerCommandResponse>;
  handleDaemonCancel(cmd: ComputerCancelCommand__Output): void;
  handleDaemonRevoke(revoke: ComputerRevokeLease__Output): void;
  handleBridgeDisconnected(reason: string): void;
  handleBridgeAttached?(): void;
}

/** `[Main]` 同流两阶段提交中 `PrepareTurn` 阶段的请求载荷（携带内容摘要与超时预算）。 */
export interface ComputerBridgePrepareTurnParams {
  readonly sessionId: string;
  readonly clientCmdId: string;
  readonly targetAlias: string;
  readonly targetFingerprint: string;
  readonly contentDigestSha256: string;
  readonly idleTimeoutMs?: number;
  readonly hardTimeoutMs?: number;
}

/** `[Main]` 同流两阶段提交中 `StartTurn` 阶段的确认提交载荷。 */
export interface ComputerBridgeStartTurnParams {
  readonly sessionId: string;
  readonly clientCmdId: string;
  readonly commitTicket: string;
  readonly submitTurn: SubmitTurnCommand;
  readonly localLockAcquired: boolean;
  readonly independentStopReady: boolean;
  readonly visibleIndicatorReady: boolean;
}

/** 供 `ComputerController` 使用的最小桥接接口，便于端到端单测无缝注入替身。 */
export interface ComputerBridgeClient {
  isAttached(): boolean;
  prepareTurn(params: ComputerBridgePrepareTurnParams): Promise<ComputerPrepareTurnResponse__Output>;
  startTurn(params: ComputerBridgeStartTurnParams): Promise<ComputerStartTurnResponse__Output>;
  sendLeaseState(update: ComputerLeaseStateUpdate): void;
  getControlStatus(sessionId?: string): Promise<GetComputerControlStatusResponse__Output>;
  reportScreenLocked(screenLocked: boolean): void;
}

interface PendingRpcPromise<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly generation: number;
}

/**
 * `[Main]` 管理桌面端与本机 Daemon 之间 `AttachComputerClient` 双向控制流的全生命周期。
 */
export class ComputerBridgeService implements ComputerBridgeClient {
  private readonly clientId = `desktop_cu_${randomUUID().slice(0, 12)}`;
  private controller: ComputerBridgeDaemonHandler | null = null;
  private generation = 0;
  private running = false;
  private attached = false;
  private screenLocked = false;
  private nodeId = DEFAULT_NODE_ID;
  private stream: grpc.ClientDuplexStream<ComputerClientFrame, ComputerDaemonFrame__Output> | null =
    null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private writeQueue: ComputerClientFrame[] = [];
  private waitingDrain = false;
  private readonly pendingPrepares = new Map<
    string,
    PendingRpcPromise<ComputerPrepareTurnResponse__Output>
  >();
  private readonly pendingStarts = new Map<
    string,
    PendingRpcPromise<ComputerStartTurnResponse__Output>
  >();

  public constructor(private readonly pool: GrpcClientPool) {}

  /** 绑定主进程电脑控制协调器。 */
  public setController(controller: ComputerBridgeDaemonHandler | null): void {
    this.controller = controller;
  }

  /** 判断当前本机控制流是否已处于就绪在线态。 */
  public isAttached(): boolean {
    return this.running && this.attached && this.stream !== null;
  }

  /**
   * 仅当 `isLocalTransport === true` 且底层目标明确为本机 `uds` 时建立控制流。
   * 对 SSH 隧道、Direct TLS 或 Hub 中继连接严格拒绝。
   */
  public start(nodeId = DEFAULT_NODE_ID, isLocalTransport = false): void {
    if (!isLocalTransport) {
      this.stop('non_local_transport');
      return;
    }
    const conn = this.pool.get(nodeId);
    if (!conn || conn.dialed.targetKind !== 'uds') {
      this.stop('non_uds_transport');
      return;
    }

    this.stop();
    this.running = true;
    this.nodeId = nodeId;
    this.reconnectAttempt = 0;
    void this.openStream();
  }

  /** 停止双向控制流、拒绝在途事务并在传入 `revokeReason` 时触发协调器快速收尾。 */
  public stop(revokeReason?: string): void {
    this.running = false;
    this.attached = false;
    this.clearTimers();
    this.rejectAllPending(new Error(revokeReason || 'computer_bridge_stopped'));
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
        // 忽略重复取消错误
      }
    }
    if (revokeReason) {
      this.controller?.handleBridgeDisconnected(revokeReason);
    }
  }

  /** 同步本机锁屏/休眠状态并在在线时立即发送一帧高优先级心跳。 */
  public reportScreenLocked(locked: boolean): void {
    this.screenLocked = locked;
    if (this.isAttached()) {
      this.sendHeartbeat();
    }
  }

  /** 向本机 Daemon 发起同流两阶段预登记请求，返回含 30s 摘要绑定票据的响应。 */
  public prepareTurn(
    params: ComputerBridgePrepareTurnParams,
  ): Promise<ComputerPrepareTurnResponse__Output> {
    if (!this.isAttached() || !this.stream) {
      return Promise.reject(new Error('本机电脑控制服务尚未就绪'));
    }
    const prepareId = `prep_${randomUUID()}`;
    const streamGen = this.generation;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrepares.delete(prepareId);
        reject(new Error('电脑控制预登记超时，请稍后重试'));
      }, PREPARE_TURN_TIMEOUT_MS);

      this.pendingPrepares.set(prepareId, {
        resolve,
        reject,
        timer,
        generation: streamGen,
      });
      this.enqueueFrame({
        prepareTurn: {
          prepareId,
          sessionId: params.sessionId,
          clientCmdId: params.clientCmdId,
          targetAlias: params.targetAlias,
          targetFingerprint: params.targetFingerprint,
          contentDigestSha256: params.contentDigestSha256,
          idleTimeoutMs: params.idleTimeoutMs ?? 120_000,
          hardTimeoutMs: params.hardTimeoutMs ?? 600_000,
        },
      });
    });
  }

  /** 凭一次性票据在同流发起正式控制回合，分配租约 ID 与逐轮令牌。 */
  public startTurn(
    params: ComputerBridgeStartTurnParams,
  ): Promise<ComputerStartTurnResponse__Output> {
    if (!this.isAttached() || !this.stream) {
      return Promise.reject(new Error('本机电脑控制服务尚未就绪'));
    }
    const startId = `start_${randomUUID()}`;
    const streamGen = this.generation;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingStarts.delete(startId);
        reject(new Error('启动电脑控制回合超时，请稍后重试'));
      }, START_TURN_TIMEOUT_MS);

      this.pendingStarts.set(startId, {
        resolve,
        reject,
        timer,
        generation: streamGen,
      });
      this.enqueueFrame({
        startTurn: {
          startId,
          sessionId: params.sessionId,
          clientCmdId: params.clientCmdId,
          commitTicket: params.commitTicket,
          submitTurn: params.submitTurn,
          localLockAcquired: params.localLockAcquired,
          independentStopReady: params.independentStopReady,
          visibleIndicatorReady: params.visibleIndicatorReady,
        },
      });
    });
  }

  /** 向本机 Daemon 上报租约状态迁移（如人工接管暂停或目标窗口失活）。 */
  public sendLeaseState(update: ComputerLeaseStateUpdate): void {
    this.enqueueFrame({
      leaseState: update,
    });
  }

  /** 通过只读本机 UDS 查询 Daemon 侧总开关与当前活跃租约状态。 */
  public getControlStatus(
    sessionId = '',
    nodeId = this.nodeId,
  ): Promise<GetComputerControlStatusResponse__Output> {
    const conn = this.pool.get(nodeId);
    if (!conn || conn.dialed.targetKind !== 'uds') {
      return Promise.reject(new Error('非本地安全连接，拒绝查询电脑控制状态'));
    }
    return new Promise((resolve, reject) => {
      conn.computer.getComputerControlStatus(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(5_000),
        (err, resp) => {
          if (err || !resp) {
            reject(err ?? new Error('empty GetComputerControlStatus response'));
            return;
          }
          resolve(resp);
        },
      );
    });
  }

  // ==============================
  // 私有双向流建立、背压队列与重连
  // ==============================

  private async openStream(): Promise<void> {
    if (!this.running) return;
    const conn = this.pool.get(this.nodeId);
    if (!conn || conn.dialed.targetKind !== 'uds') {
      this.stop('non_uds_transport');
      return;
    }

    const gen = ++this.generation;
    let helloMeta: ComputerBridgeHelloMetadata;
    try {
      helloMeta = (await this.controller?.getHelloMetadata()) ?? {
        capabilities: {
          platform: process.platform,
          arch: process.arch,
          semanticRead: false,
          semanticWrite: false,
          singleWindowImage: false,
          overlayPositioning: false,
          independentStopReady: true,
          humanInputDetection: false,
        },
        desktopExecutablePath: process.execPath,
        desktopVersion: '',
      };
    } catch {
      helloMeta = {
        capabilities: {
          platform: process.platform,
          arch: process.arch,
          semanticRead: false,
          semanticWrite: false,
          singleWindowImage: false,
          overlayPositioning: false,
          independentStopReady: true,
          humanInputDetection: false,
        },
        desktopExecutablePath: process.execPath,
        desktopVersion: '',
      };
    }

    if (!this.running || this.generation !== gen) {
      return;
    }

    const latestConn = this.pool.get(this.nodeId);
    if (!latestConn || latestConn.dialed.targetKind !== 'uds') {
      this.stop('non_uds_transport');
      return;
    }

    const stream = latestConn.computer.attachComputerClient(latestConn.buildMetadata());
    this.stream = stream;
    this.writeQueue = [];
    this.waitingDrain = false;

    stream.on('drain', () => {
      if (this.stream !== stream) return;
      this.waitingDrain = false;
      this.flushQueue();
    });

    stream.on('data', (frame: ComputerDaemonFrame__Output) => {
      if (this.stream !== stream || !this.running) return;
      this.handleDaemonFrame(frame, gen, stream);
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (this.stream !== stream) return;
      logMainWarn('computer-bridge', 'AttachComputerClient stream failed', {
        code: err?.code,
        details: err?.details || err?.message || 'unknown',
        generation: gen,
      });
      this.cleanupStreamRef(stream, 'computer_stream_error');
      if (
        err?.code === grpc.status.UNIMPLEMENTED ||
        err?.code === grpc.status.PERMISSION_DENIED
      ) {
        this.running = false;
        this.controller?.handleBridgeDisconnected(err.message || 'computer_stream_denied');
        return;
      }
      this.controller?.handleBridgeDisconnected('computer_stream_error');
      if (this.running) this.scheduleReconnect();
    });

    stream.on('end', () => {
      if (this.stream !== stream) return;
      logMainInfo('computer-bridge', 'AttachComputerClient stream ended', { generation: gen });
      this.cleanupStreamRef(stream, 'computer_stream_ended');
      this.controller?.handleBridgeDisconnected('computer_stream_ended');
      if (this.running) this.scheduleReconnect();
    });

    this.reconnectAttempt = 0;
    this.attached = true;
    logMainInfo('computer-bridge', 'AttachComputerClient stream attached', {
      generation: gen,
      platform: helloMeta.capabilities.platform,
      sessionType: helloMeta.capabilities.sessionType,
    });
    this.enqueueFrame({
      hello: {
        protocolVersion: 1,
        clientId: this.clientId,
        connectionGeneration: String(gen),
        capabilities: helloMeta.capabilities,
        desktopExecutablePath: helloMeta.desktopExecutablePath,
        desktopVersion: helloMeta.desktopVersion,
      },
    });
    this.sendHeartbeat();
    this.controller?.handleBridgeAttached?.();

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, COMPUTER_HEARTBEAT_INTERVAL_MS);
  }

  private handleDaemonFrame(
    frame: ComputerDaemonFrame__Output,
    streamGen: number,
    originStream: grpc.ClientDuplexStream<ComputerClientFrame, ComputerDaemonFrame__Output>,
  ): void {
    if (frame.prepareTurnResponse) {
      const resp = frame.prepareTurnResponse;
      const entry = this.pendingPrepares.get(resp.prepareId);
      if (entry && entry.generation === streamGen) {
        this.pendingPrepares.delete(resp.prepareId);
        clearTimeout(entry.timer);
        entry.resolve(resp);
      }
      return;
    }

    if (frame.startTurnResponse) {
      const resp = frame.startTurnResponse;
      const entry = this.pendingStarts.get(resp.startId);
      if (entry && entry.generation === streamGen) {
        this.pendingStarts.delete(resp.startId);
        clearTimeout(entry.timer);
        entry.resolve(resp);
      }
      return;
    }

    const controller = this.controller;
    if (!controller) return;

    if (frame.commandRequest) {
      void controller.handleDaemonCommand(frame.commandRequest).then((resp) => {
        if (!this.running || this.generation !== streamGen || this.stream !== originStream) {
          return;
        }
        this.enqueueFrame({ commandResponse: resp });
      });
      return;
    }

    if (frame.cancelCommand) {
      controller.handleDaemonCancel(frame.cancelCommand);
      return;
    }

    if (frame.revokeLease) {
      controller.handleDaemonRevoke(frame.revokeLease);
    }
  }

  private sendHeartbeat(): void {
    if (!this.stream || !this.running) return;
    const hb = this.controller?.getHeartbeatState() ?? {
      activeLeaseId: '',
      controlEpoch: 0,
      state: 'idle' as ComputerControlState,
      independentStopReady: true,
      screenLocked: this.screenLocked,
    };
    this.enqueueFrame({
      heartbeat: {
        connectionGeneration: String(this.generation),
        activeLeaseId: hb.activeLeaseId,
        controlEpoch: String(hb.controlEpoch),
        state: toProtoControlState(hb.state),
        independentStopReady: hb.independentStopReady,
        screenLocked: this.screenLocked || hb.screenLocked,
      },
    });
  }

  private enqueueFrame(frame: ComputerClientFrame): void {
    if (!this.stream || !this.running) return;
    if (this.writeQueue.length >= 128) {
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
        this.cleanupStreamRef(currentStream, 'computer_stream_write_failed');
        this.controller?.handleBridgeDisconnected('computer_stream_write_failed');
        if (this.running) this.scheduleReconnect();
        return;
      }
    }
  }

  private cleanupStreamRef(
    stream: grpc.ClientDuplexStream<ComputerClientFrame, ComputerDaemonFrame__Output>,
    reason: string,
  ): void {
    if (this.stream === stream) {
      this.stream = null;
      this.attached = false;
    }
    this.clearTimers();
    this.rejectAllPending(new Error(reason));
    this.writeQueue = [];
    this.waitingDrain = false;
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pendingPrepares.entries()) {
      this.pendingPrepares.delete(id);
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    for (const [id, entry] of this.pendingStarts.entries()) {
      this.pendingStarts.delete(id);
      clearTimeout(entry.timer);
      entry.reject(err);
    }
  }

  private clearTimers(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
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
      void this.openStream();
    }, delayMs);
  }
}

// ==============================
// 导出 Proto 电脑控制状态枚举双向映射工具
// ==============================

/** `[Main]` 将前端/共享语义电脑控制状态转换为 `verdor.core.v1.ComputerControlState` Proto 枚举名。 */
export function toProtoControlState(state: ComputerControlState): ProtoComputerControlState {
  switch (state) {
    case 'active':
      return 'COMPUTER_CONTROL_STATE_ACTIVE';
    case 'awaiting_confirmation':
      return 'COMPUTER_CONTROL_STATE_AWAITING_CONFIRMATION';
    case 'paused_by_human':
      return 'COMPUTER_CONTROL_STATE_PAUSED_BY_HUMAN';
    case 'stopped':
      return 'COMPUTER_CONTROL_STATE_STOPPED';
    case 'unknown':
      return 'COMPUTER_CONTROL_STATE_UNKNOWN';
    default:
      return 'COMPUTER_CONTROL_STATE_IDLE';
  }
}

/** `[Main]` 将 `verdor.core.v1.ComputerControlState` Proto 枚举（字符串或数字）归一化为 {@link ComputerControlState}。 */
export function fromProtoControlState(
  state: ProtoComputerControlState | number | undefined,
): ComputerControlState {
  switch (state) {
    case 'COMPUTER_CONTROL_STATE_ACTIVE':
    case 2:
      return 'active';
    case 'COMPUTER_CONTROL_STATE_AWAITING_CONFIRMATION':
    case 3:
      return 'awaiting_confirmation';
    case 'COMPUTER_CONTROL_STATE_PAUSED_BY_HUMAN':
    case 4:
      return 'paused_by_human';
    case 'COMPUTER_CONTROL_STATE_STOPPED':
    case 5:
      return 'stopped';
    case 'COMPUTER_CONTROL_STATE_UNKNOWN':
    case 6:
      return 'unknown';
    default:
      return 'idle';
  }
}
