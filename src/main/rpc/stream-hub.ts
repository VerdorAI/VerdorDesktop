import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import type {
  BackgroundServerFrame__Output,
  CallbackFrame__Output,
  NoticeFrame__Output,
  SessionServerFrame__Output,
} from '../../shared/proto-types';
import type { WatchArtifactEventsResponse__Output } from '../../shared/gen/verdor/core/v1/WatchArtifactEventsResponse';
import {
  normalizeArtifactEventFrame,
  normalizeTaskTimelineEvent,
  type ArtifactEventFrameDto,
  type GetSessionSnapshotResponse__Output,
  type SerializedBackgroundFrame,
  type SessionSnapshotRefreshEvent,
  type WatchArtifactEventsInputDto,
} from '../../shared/types';
import { logMainWarn } from '../app/logger';
import {
  formatGrpcError,
  getMainRuntimeProfile,
  type GrpcClientPool,
} from './client-pool';
import { serializeStructuredIpcError } from '../../shared/types/error-info';
import {
  DEFAULT_COALESCE_MAX_BYTES,
  DEFAULT_COALESCE_WINDOW_MS,
  SessionStreamCoalescer,
} from './stream-coalescer';

// ==============================
// 重导出微批合并器公共契约
// ==============================

export {
  DEFAULT_COALESCE_MAX_BYTES,
  DEFAULT_COALESCE_WINDOW_MS,
  MAX_COALESCE_WINDOW_MS,
  MIN_COALESCE_WINDOW_MS,
  SessionStreamCoalescer,
} from './stream-coalescer';
export type { SessionStreamCoalescerOptions } from './stream-coalescer';

// ==============================
// 导出帧序列化辅助与配置接口
// ==============================

/**
 * `[Main]` 将后台 PTY 服务端帧转换为可跨 Electron IPC 安全传输的结构化纯对象。
 *
 * @remarks
 * 会为 `ptyOutput.data` 构造独立视图或字节拷贝，并将缺省的联合分支统一显式归一化为 `null`，
 * 避免 `webContents.send` 结构化克隆或渲染进程反序列化出现原型污染或 `undefined` 差异。
 *
 * @param frame - 原始 gRPC `BackgroundServerFrame__Output` 消息
 * @returns 序列化后的 {@link SerializedBackgroundFrame} 对象
 */
export function serializeBackgroundFrame(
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
    taskTimelineEvent: frame.taskTimelineEvent
      ? normalizeTaskTimelineEvent(frame.taskTimelineEvent)
      : null,
  };
}

/**
 * `[Main]` {@link RpcStreamHub} 初始化配置参数。
 */
export interface RpcStreamHubOptions {
  /** 提供 gRPC 连接查询与服务校验的多节点连接池。 */
  pool: GrpcClientPool;

  /**
   * 在会话流发生 `STREAM_GAP` 背压断流事件时用于拉取最新完整会话快照的异步回调。
   *
   * @param sessionId - 发生序号缺口的会话 ID
   * @param recentEventLimit - 期望随快照一并返回的最近事件条数上限
   * @param nodeId - 所属节点标识
   * @returns 最新会话快照响应
   */
  fetchSessionSnapshot: (
    sessionId: string,
    recentEventLimit?: number,
    nodeId?: string,
  ) => Promise<GetSessionSnapshotResponse__Output>;

  /**
   * 透传给内部 {@link SessionStreamCoalescer} 的合并窗口时长（毫秒）。
   * @defaultValue {@link DEFAULT_COALESCE_WINDOW_MS} (24)
   */
  coalesceWindowMs?: number;

  /**
   * 透传给内部 {@link SessionStreamCoalescer} 的单桶字节立即刷新上限。
   * @defaultValue {@link DEFAULT_COALESCE_MAX_BYTES} (65536)
   */
  coalesceMaxBytes?: number;
}

// ==============================
// 私有流订阅状态定义
// ==============================

// 单个活跃会话流订阅的运行态记录。
interface SessionStreamEntry {
  stream: grpc.ClientReadableStream<SessionServerFrame__Output>; // 底层 gRPC 只读服务端流句柄
  lastSeq: bigint;                                               // 当前已观察到的最大帧序号
  nodeId: string;                                                // 订阅所在节点的 pool 键名
  receivedData: boolean;                                         // 是否已收到至少一帧有效服务端推送
  isRecovery: boolean;                                           // 是否为断流恢复自动重建的流
}

// ==============================
// 导出多路流订阅中心
// ==============================

/**
 * `[Main]` 统一管理 Notice、Session（含微批合并与 `STREAM_GAP` 自动恢复）及 Background PTY 服务端流订阅。
 *
 * @remarks
 * 继承自 `EventEmitter`，对外派发以下事件：
 * - `'notice'`: `(frame: NoticeFrame__Output)` — 守护进程全局通知帧；
 * - `'sessionFrame'`: `(frame: SessionServerFrame__Output)` — 经过 {@link SessionStreamCoalescer} 合并后的会话帧；
 * - `'sessionSnapshotRefresh'`: `(payload: SessionSnapshotRefreshEvent)` — 触发 `streamGap` 恢复后拉取的完整快照；
 * - `'backgroundFrame'`: `(frame: SerializedBackgroundFrame)` — 经 {@link serializeBackgroundFrame} 规范化的 PTY 帧；
 * - `'streamError'`: `({ stream, key?, error })` — 非 `CANCELLED` 类流异常或快照恢复失败通知。
 *
 * 断开连接或退出应用时应调用 {@link stopAll}，幂等取消全部底层 gRPC 流并清理合并器定时器。
 */
const STREAM_GAP_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000] as const;
const QUICK_RECONNECT_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000, 8_000] as const;

interface GapRecoveryState {
  generation: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

export class RpcStreamHub extends EventEmitter {
  private readonly pool: GrpcClientPool;
  private readonly fetchSessionSnapshot: RpcStreamHubOptions['fetchSessionSnapshot'];
  private readonly coalescer: SessionStreamCoalescer;
  private readonly gapRecoveryBySession = new Map<string, GapRecoveryState>();
  // 跨重建流保留连续退避步数，仅在新流真正收到首帧或显式取消订阅时清零，避免遇 ABORTED 独占锁零退避风暴（BUG 0165）。
  private readonly sessionReconnectStep = new Map<string, number>();
  private gapRecoverySeq = 0;

  private noticesStream: grpc.ClientReadableStream<NoticeFrame__Output> | null = null;
  private noticesRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private noticesGen = 0;
  private lastNoticeId = '0';
  private lastNoticeDaemonEpoch = '';
  private callbacksStream: grpc.ClientReadableStream<CallbackFrame__Output> | null = null;
  private callbacksRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private callbacksGen = 0;
  private artifactEventsStream: grpc.ClientReadableStream<WatchArtifactEventsResponse__Output> | null =
    null;
  private artifactEventsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private artifactEventsGen = 0;
  private readonly sessionStreams = new Map<string, SessionStreamEntry>();
  private readonly backgroundStreams = new Map<
    string,
    grpc.ClientReadableStream<BackgroundServerFrame__Output>
  >();
  private readonly backgroundOffsets = new Map<string, string>();
  private readonly backgroundRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly backgroundReconnectSteps = new Map<string, number>();

  /**
   * 初始化多路流订阅编排中心与内部 {@link SessionStreamCoalescer}。
   *
   * @param options - 连接池、快照恢复回调与合并参数配置
   */
  constructor(options: RpcStreamHubOptions) {
    super();
    this.pool = options.pool;
    this.fetchSessionSnapshot = options.fetchSessionSnapshot;
    this.coalescer = new SessionStreamCoalescer({
      windowMs: options.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS,
      maxBytes: options.coalesceMaxBytes ?? DEFAULT_COALESCE_MAX_BYTES,
      onEmit: (frame) => {
        this.emit('sessionFrame', frame);
      },
    });
  }

  /** 获取内部使用的 {@link SessionStreamCoalescer} 实例（主要用于诊断或单测检查）。 */
  public getCoalescer(): SessionStreamCoalescer {
    return this.coalescer;
  }

  /**
   * 启动或重启守护进程全局通知流订阅（`NoticeService.watchNotices`）。
   *
   * @remarks
   * 启动新流前会先调用 {@link stopWatchNotices} 取消已有订阅；底层收到 `grpc.status.CANCELLED`
   * 时静默忽略，其余错误通过 `'streamError'` 事件上报。
   *
   * @param afterNoticeId - 断点续订起始通知 ID（游标），默认为 `0`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @throws Error 当指定节点未连接时由 `pool.require` 同步抛出
   */
  public startWatchNotices(
    afterNoticeId: string | number = 0,
    nodeId?: string,
    attempt = 0,
  ): void {
    const conn = this.pool.require('NoticeService', nodeId);
    this.stopWatchNotices();
    const gen = ++this.noticesGen;
    const effectiveAfter =
      String(afterNoticeId || '0') !== '0' ? String(afterNoticeId) : this.lastNoticeId || '0';

    const stream = conn.notice.watchNotices(
      {
        afterNoticeId: effectiveAfter,
        ...(this.lastNoticeDaemonEpoch ? { expectedDaemonEpoch: this.lastNoticeDaemonEpoch } : {}),
      },
      conn.buildMetadata(),
    );
    this.noticesStream = stream;

    const scheduleNoticeReconnect = () => {
      if (this.noticesGen !== gen || !this.pool.has(conn.nodeId)) return;
      if (this.noticesRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(attempt, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      this.noticesRetryTimer = setTimeout(() => {
        this.noticesRetryTimer = null;
        if (this.noticesGen !== gen || !this.pool.has(conn.nodeId)) return;
        try {
          this.startWatchNotices(this.lastNoticeId || '0', conn.nodeId, attempt + 1);
        } catch {
          // 节点已断开时停止自动重连
        }
      }, delayMs);
    };

    stream.on('data', (frame: NoticeFrame__Output) => {
      if (frame.noticeId && frame.noticeId !== '0') {
        try {
          if (BigInt(frame.noticeId) > BigInt(this.lastNoticeId || '0')) {
            this.lastNoticeId = frame.noticeId;
          }
        } catch {
          this.lastNoticeId = frame.noticeId;
        }
      }
      if (frame.payload === 'heartbeat' && frame.heartbeat?.daemonEpoch) {
        this.lastNoticeDaemonEpoch = frame.heartbeat.daemonEpoch;
      }
      this.emit('notice', frame);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      if (this.noticesStream === stream) {
        this.noticesStream = null;
      }
      const formattedErr = serializeStructuredIpcError(formatGrpcError(err), {
        includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
      });
      const message = formattedErr.message;
      logMainWarn('stream-hub', 'Notice stream error, scheduling reconnect', {
        nodeId: conn.nodeId,
        code: err.code,
        attempt,
        error: message,
      });
      this.emit('streamError', { stream: 'notices', error: message });
      scheduleNoticeReconnect();
    });
    stream.on('end', () => {
      if (this.noticesStream === stream) {
        this.noticesStream = null;
        logMainWarn('stream-hub', 'Notice stream ended unexpectedly, scheduling reconnect', {
          nodeId: conn.nodeId,
          attempt,
        });
        scheduleNoticeReconnect();
      }
    });
  }

  /** 幂等取消当前活跃的全局通知流订阅。 */
  public stopWatchNotices(): void {
    this.noticesGen += 1;
    if (this.noticesRetryTimer !== null) {
      clearTimeout(this.noticesRetryTimer);
      this.noticesRetryTimer = null;
    }
    if (this.noticesStream) {
      const current = this.noticesStream;
      this.noticesStream = null;
      try {
        current.cancel();
      } catch {
        // 忽略主动取消流时可能出现的竞态异常
      }
    }
  }

  /**
   * 启动或重启守护进程瞬时回调流订阅（`CallbackService.subscribeCallbacks`）。
   *
   * @remarks
   * 若远端为不支持 `CallbackService` 的旧版守护进程（返回 `UNIMPLEMENTED`），将静默停止重连且不上报错误。
   */
  public startSubscribeCallbacks(nodeId?: string, attempt = 0): void {
    const conn = this.pool.require('CallbackService', nodeId);
    this.stopSubscribeCallbacks();
    const gen = ++this.callbacksGen;

    const stream = conn.callback.subscribeCallbacks(
      { clientId: this.pool.getClientId() },
      conn.buildMetadata(),
    );
    this.callbacksStream = stream;

    const scheduleCallbackReconnect = () => {
      if (this.callbacksGen !== gen || !this.pool.has(conn.nodeId)) return;
      if (this.callbacksRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(attempt, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      this.callbacksRetryTimer = setTimeout(() => {
        this.callbacksRetryTimer = null;
        if (this.callbacksGen !== gen || !this.pool.has(conn.nodeId)) return;
        try {
          this.startSubscribeCallbacks(conn.nodeId, attempt + 1);
        } catch {
          // 节点已断开时停止自动重连
        }
      }, delayMs);
    };

    stream.on('data', (frame: CallbackFrame__Output) => {
      this.emit('callbackFrame', frame);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      if (this.callbacksStream === stream) {
        this.callbacksStream = null;
      }
      if (err.code === grpc.status.UNIMPLEMENTED) {
        // 兼容未实现 CallbackService 的旧版 Daemon：静默停用回调流，不干扰主连接。
        return;
      }
      logMainWarn('stream-hub', 'Callback stream error, scheduling reconnect', {
        nodeId: conn.nodeId,
        code: err.code,
        attempt,
        error: formatGrpcError(err).message,
      });
      scheduleCallbackReconnect();
    });
    stream.on('end', () => {
      if (this.callbacksStream === stream) {
        this.callbacksStream = null;
        logMainWarn('stream-hub', 'Callback stream ended unexpectedly, scheduling reconnect', {
          nodeId: conn.nodeId,
          attempt,
        });
        scheduleCallbackReconnect();
      }
    });
  }

  /** 幂等取消当前活跃的瞬时回调流订阅。 */
  public stopSubscribeCallbacks(): void {
    this.callbacksGen += 1;
    if (this.callbacksRetryTimer !== null) {
      clearTimeout(this.callbacksRetryTimer);
      this.callbacksRetryTimer = null;
    }
    if (this.callbacksStream) {
      const current = this.callbacksStream;
      this.callbacksStream = null;
      try {
        current.cancel();
      } catch {
        // 忽略主动取消流时可能出现的竞态异常
      }
    }
  }

  /**
   * 订阅产物实时事件流（`ArtifactService.WatchArtifactEvents`），经白名单序列化后广播 `'artifactEvent'`。
   *
   * @remarks
   * 若远端为不支持 `ArtifactService` 的旧版守护进程（返回 `UNIMPLEMENTED`），将静默停止重连且不上报错误。
   */
  public startWatchArtifactEvents(
    req: WatchArtifactEventsInputDto = {},
    nodeId?: string,
    attempt = 0,
  ): void {
    const conn = this.pool.require('ArtifactService', nodeId);
    this.stopWatchArtifactEvents();
    const gen = ++this.artifactEventsGen;

    const stream = conn.artifact.watchArtifactEvents(
      {
        projectId: req.projectId?.trim() ?? '',
        sessionId: req.sessionId?.trim() ?? '',
        artifactId: req.artifactId?.trim() ?? '',
      },
      conn.buildMetadata(),
    );
    this.artifactEventsStream = stream;

    const scheduleReconnect = () => {
      if (this.artifactEventsGen !== gen || !this.pool.has(conn.nodeId)) return;
      if (this.artifactEventsRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(attempt, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      this.artifactEventsRetryTimer = setTimeout(() => {
        this.artifactEventsRetryTimer = null;
        if (this.artifactEventsGen !== gen || !this.pool.has(conn.nodeId)) return;
        try {
          this.startWatchArtifactEvents(req, conn.nodeId, attempt + 1);
        } catch {
          // 节点已断开时停止重连
        }
      }, delayMs);
    };

    stream.on('data', (frame: WatchArtifactEventsResponse__Output) => {
      const serialized: ArtifactEventFrameDto = normalizeArtifactEventFrame(frame);
      this.emit('artifactEvent', serialized);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      if (this.artifactEventsStream === stream) {
        this.artifactEventsStream = null;
      }
      if (err.code === grpc.status.UNIMPLEMENTED) {
        return;
      }
      logMainWarn('stream-hub', 'Artifact events stream error, scheduling reconnect', {
        nodeId: conn.nodeId,
        code: err.code,
        attempt,
        error: formatGrpcError(err).message,
      });
      scheduleReconnect();
    });
    stream.on('end', () => {
      if (this.artifactEventsStream === stream) {
        this.artifactEventsStream = null;
        scheduleReconnect();
      }
    });
  }

  /** 幂等停止当前产物实时事件流订阅。 */
  public stopWatchArtifactEvents(): void {
    this.artifactEventsGen += 1;
    if (this.artifactEventsRetryTimer !== null) {
      clearTimeout(this.artifactEventsRetryTimer);
      this.artifactEventsRetryTimer = null;
    }
    if (this.artifactEventsStream) {
      const current = this.artifactEventsStream;
      this.artifactEventsStream = null;
      try {
        current.cancel();
      } catch {
        // 忽略取消底层流时的竞态异常
      }
    }
  }

  /**
   * 订阅指定会话的事件推送流（`SessionService.watchSession`），并接入增量合并与断流恢复。
   *
   * @remarks
   * - 同会话存在旧订阅时先调用 {@link unwatchSession} 取消旧流并清除残留合并缓冲。
   * - 收到 `streamGap`（背压断路器触发）事件时，先由合并器冲刷先序帧，再异步触发快照拉取与
   *   `sessionSnapshotRefresh`（`reason: 'stream_gap'`）事件并从 `snapshot.latestSeq || '0'` 重建订阅。
   * - 流报错或正常结束时都会先冲刷当前会话合并缓冲，避免末尾未满窗口的文本增量丢失。
   *
   * @param sessionId - 目标会话 ID
   * @param afterSeq - 断点续订起始事件序号，默认为 `0`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @throws Error 当指定节点未连接时由 `pool.require` 同步抛出
   */
  public watchSession(
    sessionId: string,
    afterSeq: string | number = 0,
    nodeId?: string,
  ): void {
    this.sessionReconnectStep.delete(sessionId);
    this.openSessionWatchStream(sessionId, afterSeq, nodeId, false);
  }

  private detachSessionStream(sessionId: string): void {
    this.cancelGapRecovery(sessionId);
    this.coalescer.clear(sessionId);
    const existing = this.sessionStreams.get(sessionId);
    if (existing) {
      this.sessionStreams.delete(sessionId);
      try {
        existing.stream.cancel();
      } catch {
        // 忽略取消底层流时可能出现的并发关闭异常
      }
    }
  }

  private nextSessionReconnectDelayMs(
    sessionId: string,
    delays: readonly number[],
  ): number {
    const step = this.sessionReconnectStep.get(sessionId) ?? 0;
    this.sessionReconnectStep.set(sessionId, step + 1);
    return delays[Math.min(step, delays.length - 1)];
  }

  private openSessionWatchStream(
    sessionId: string,
    afterSeq: string | number,
    nodeId: string | undefined,
    isRecovery: boolean,
  ): void {
    const conn = this.pool.require('SessionService', nodeId);
    this.detachSessionStream(sessionId);

    const initialSeq = BigInt(afterSeq || 0);
    const stream = conn.session.watchSession(
      { sessionId, afterSeq: initialSeq.toString() },
      conn.buildMetadata(),
    );
    const entry: SessionStreamEntry = {
      stream,
      lastSeq: initialSeq,
      nodeId: conn.nodeId,
      receivedData: false,
      isRecovery,
    };
    this.sessionStreams.set(sessionId, entry);

    stream.on('data', (frame: SessionServerFrame__Output) => {
      if (!entry.receivedData) {
        entry.receivedData = true;
        this.sessionReconnectStep.delete(sessionId);
      }
      const seqNum = BigInt(frame.seq || '0');
      if (seqNum > entry.lastSeq) {
        entry.lastSeq = seqNum;
      }

      // 经由微批合并器处理：非增量帧会同步刷新积压增量并零延迟透传。
      this.coalescer.push(frame);

      // 服务端触发 STREAM_GAP 时拉取全量快照并基于最新序号重建流订阅。
      if (frame.event === 'streamGap' && frame.streamGap) {
        logMainWarn('stream-hub', 'Session stream gap detected, starting snapshot recovery', {
          sessionId,
          nodeId: entry.nodeId,
          lastSeq: entry.lastSeq.toString(),
        });
        this.beginStreamGapRecovery(sessionId, entry.nodeId);
      }
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.coalescer.flush(sessionId);
      // BUG 0099: 若当前会话已进入 StreamGap 恢复流程，吞掉伴随的 ResourceExhausted 断流错误，
      // 绝不误发 streamError 污染 view.lastError 或意外暂停用户待发队列。
      if (
        err.code === grpc.status.RESOURCE_EXHAUSTED &&
        this.gapRecoveryBySession.has(sessionId)
      ) {
        return;
      }
      const isLifecycleLockAborted = err.code === grpc.status.ABORTED;
      const formattedErr = serializeStructuredIpcError(formatGrpcError(err), {
        includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
      });
      const message = formattedErr.message;
      logMainWarn('stream-hub', 'Session watch stream error', {
        sessionId,
        nodeId: entry.nodeId,
        code: err.code,
        lastSeq: entry.lastSeq.toString(),
        isRecovery: entry.isRecovery,
        receivedData: entry.receivedData,
        lifecycleLockAborted: isLifecycleLockAborted,
        error: message,
      });
      if (!isLifecycleLockAborted) {
        this.emit('streamError', {
          stream: 'session',
          key: sessionId,
          error: message,
        });
      }
      // BUG 0109 / BUG 0165: 非 CANCELLED 的普通断流自动走快照重同步与重连；
      // 遇 ABORTED（归档/删除生命周期独占锁）或恢复流未收首帧即连续断开时强制施加指数退避，
      // 杜绝因只读 GetSessionSnapshot 立即成功而清零退避形成的 150ms 高频重连风暴。
      const active = this.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        this.sessionStreams.delete(sessionId);
        if (!this.gapRecoveryBySession.has(sessionId) && this.pool.has(entry.nodeId)) {
          const delayMs = isLifecycleLockAborted
            ? this.nextSessionReconnectDelayMs(sessionId, STREAM_GAP_RETRY_DELAYS_MS)
            : entry.isRecovery && !entry.receivedData
              ? this.nextSessionReconnectDelayMs(sessionId, QUICK_RECONNECT_RETRY_DELAYS_MS)
              : 0;
          this.beginStreamGapRecovery(sessionId, entry.nodeId, 'reconnect', delayMs);
        }
      }
    });

    stream.on('end', () => {
      this.coalescer.flush(sessionId);
      const active = this.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        this.sessionStreams.delete(sessionId);
        logMainWarn('stream-hub', 'Session watch stream ended unexpectedly, scheduling recovery', {
          sessionId,
          nodeId: entry.nodeId,
          lastSeq: entry.lastSeq.toString(),
          isRecovery: entry.isRecovery,
          receivedData: entry.receivedData,
        });
        if (!this.gapRecoveryBySession.has(sessionId) && this.pool.has(entry.nodeId)) {
          const delayMs =
            entry.isRecovery && !entry.receivedData
              ? this.nextSessionReconnectDelayMs(sessionId, QUICK_RECONNECT_RETRY_DELAYS_MS)
              : 0;
          this.beginStreamGapRecovery(sessionId, entry.nodeId, 'reconnect', delayMs);
        }
      }
    });
  }

  /**
   * 幂等取消指定会话的推送流订阅，并清除该会话尚未刷新的微批缓冲与定时器。
   *
   * @param sessionId - 目标会话 ID
   */
  public unwatchSession(sessionId: string): void {
    this.sessionReconnectStep.delete(sessionId);
    this.detachSessionStream(sessionId);
  }

  /**
   * 订阅指定后台任务或终端 PTY 的输出推送流（`BackgroundService.watchBackground`）。
   *
   * @remarks
   * 启动新流前会先调用 {@link unwatchBackground} 替换旧订阅；每帧输出均经
   * {@link serializeBackgroundFrame} 转换后通过 `'backgroundFrame'` 事件派发。
   *
   * @param taskId - 后台任务唯一 ID
   * @param afterOffset - 字节流断点续订偏移量，默认为 `0`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @throws Error 当指定节点未连接时由 `pool.require` 同步抛出
   */
  public watchBackground(
    taskId: string,
    afterOffset: string | number = 0,
    nodeId?: string,
    isRecovery = false,
  ): void {
    const conn = this.pool.require('BackgroundService', nodeId);
    this.cancelBackgroundStreamOnly(taskId);
    if (!isRecovery) {
      this.backgroundReconnectSteps.delete(taskId);
    }
    const resumeOffset = String(afterOffset || 0);
    this.backgroundOffsets.set(taskId, resumeOffset);

    const stream = conn.background.watchBackground(
      { taskId, afterOffset: resumeOffset },
      conn.buildMetadata(),
    );
    this.backgroundStreams.set(taskId, stream);
    let sawTerminalError = false;

    stream.on('data', (frame: BackgroundServerFrame__Output) => {
      this.backgroundReconnectSteps.delete(taskId);
      const serialized = serializeBackgroundFrame(frame);
      if (serialized.offset) {
        const prev = this.backgroundOffsets.get(taskId) ?? '0';
        try {
          if (BigInt(serialized.offset) > BigInt(prev)) {
            this.backgroundOffsets.set(taskId, serialized.offset);
          }
        } catch {
          this.backgroundOffsets.set(taskId, serialized.offset);
        }
      }
      this.emit('backgroundFrame', serialized);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      sawTerminalError = true;
      if (this.backgroundStreams.get(taskId) === stream) {
        this.backgroundStreams.delete(taskId);
      }
      const isNonRetryable =
        err.code === grpc.status.NOT_FOUND ||
        err.code === grpc.status.INVALID_ARGUMENT ||
        err.code === grpc.status.UNAUTHENTICATED ||
        err.code === grpc.status.PERMISSION_DENIED ||
        err.code === grpc.status.FAILED_PRECONDITION;

      if (!isNonRetryable && this.pool.has(conn.nodeId)) {
        const step = this.backgroundReconnectSteps.get(taskId) ?? 0;
        this.backgroundReconnectSteps.set(taskId, step + 1);
        const delayMs =
          QUICK_RECONNECT_RETRY_DELAYS_MS[
            Math.min(step, QUICK_RECONNECT_RETRY_DELAYS_MS.length - 1)
          ];
        const latestOffset = this.backgroundOffsets.get(taskId) ?? resumeOffset;
        logMainWarn('stream-hub', 'Background watch stream interrupted; scheduling fast resume', {
          taskId,
          nodeId: conn.nodeId,
          code: err.code,
          delayMs,
          latestOffset,
        });
        const timer = setTimeout(() => {
          if (this.backgroundRetryTimers.get(taskId) !== timer) {
            return;
          }
          this.backgroundRetryTimers.delete(taskId);
          if (!this.pool.has(conn.nodeId)) {
            return;
          }
          try {
            this.watchBackground(taskId, latestOffset, conn.nodeId, true);
          } catch {
            // 连接已销毁时放弃重连
          }
        }, delayMs);
        this.backgroundRetryTimers.set(taskId, timer);
        return;
      }

      this.backgroundOffsets.delete(taskId);
      this.backgroundReconnectSteps.delete(taskId);
      const formattedErr = serializeStructuredIpcError(formatGrpcError(err), {
        includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
      });
      const message = formattedErr.message;
      logMainWarn('stream-hub', 'Background watch stream error', {
        taskId,
        nodeId: conn.nodeId,
        code: err.code,
        error: message,
      });
      this.emit('streamError', {
        stream: 'background',
        key: taskId,
        error: message,
      });
    });
    stream.on('end', () => {
      if (this.backgroundStreams.get(taskId) === stream) {
        this.backgroundStreams.delete(taskId);
      }
      if (!sawTerminalError) {
        this.backgroundOffsets.delete(taskId);
        this.backgroundReconnectSteps.delete(taskId);
      }
    });
  }

  /**
   * 幂等取消指定后台任务的推送流订阅。
   *
   * @param taskId - 目标后台任务 ID
   */
  public unwatchBackground(taskId: string): void {
    this.cancelBackgroundStreamOnly(taskId);
    this.backgroundOffsets.delete(taskId);
    this.backgroundReconnectSteps.delete(taskId);
  }

  private cancelBackgroundStreamOnly(taskId: string): void {
    const timer = this.backgroundRetryTimers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      this.backgroundRetryTimers.delete(taskId);
    }
    const existing = this.backgroundStreams.get(taskId);
    if (existing) {
      this.backgroundStreams.delete(taskId);
      try {
        existing.cancel();
      } catch {
        // 忽略取消底层流时可能出现的并发关闭异常
      }
    }
  }

  /**
   * 幂等停止并取消所有活跃的通知流、会话流与后台 PTY 流，同时清理微批合并器定时器。
   */
  public stopAll(): void {
    this.coalescer.clear();
    this.stopWatchNotices();
    this.stopSubscribeCallbacks();
    this.stopWatchArtifactEvents();

    for (const [, entry] of this.sessionStreams) {
      try {
        entry.stream.cancel();
      } catch {
        // 忽略批量清理时的取消异常
      }
    }
    for (const [sid] of this.gapRecoveryBySession) {
      this.cancelGapRecovery(sid);
    }
    this.sessionReconnectStep.clear();
    this.sessionStreams.clear();

    for (const timer of this.backgroundRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.backgroundRetryTimers.clear();
    this.backgroundOffsets.clear();
    this.backgroundReconnectSteps.clear();
    for (const [, stream] of this.backgroundStreams) {
      try {
        stream.cancel();
      } catch {
        // 忽略批量清理时的取消异常
      }
    }
    this.backgroundStreams.clear();
  }

  private cancelGapRecovery(sessionId: string): void {
    const state = this.gapRecoveryBySession.get(sessionId);
    if (state?.retryTimer) {
      clearTimeout(state.retryTimer);
    }
    this.gapRecoveryBySession.delete(sessionId);
  }

  private beginStreamGapRecovery(
    sessionId: string,
    nodeId: string,
    reason: 'stream_gap' | 'reconnect' = 'stream_gap',
    initialDelayMs = 0,
  ): void {
    this.cancelGapRecovery(sessionId);
    const generation = ++this.gapRecoverySeq;
    const state: GapRecoveryState = { generation, retryTimer: null };
    this.gapRecoveryBySession.set(sessionId, state);
    if (initialDelayMs > 0) {
      state.retryTimer = setTimeout(() => {
        const current = this.gapRecoveryBySession.get(sessionId);
        if (!current || current.generation !== generation) return;
        current.retryTimer = null;
        void this.recoverSessionFromStreamGap(sessionId, nodeId, generation, 0, reason);
      }, initialDelayMs);
      return;
    }
    void this.recoverSessionFromStreamGap(sessionId, nodeId, generation, 0, reason);
  }

  // BUG 0099 / BUG 0109: 收到 streamGap 或普通断流后带取消守卫与指数退避重试拉取快照并重建 watchSession，
  // 杜绝高负载或网络抖动导致实时事件流永久死亡。
  private async recoverSessionFromStreamGap(
    sessionId: string,
    nodeId: string,
    generation: number,
    attempt: number,
    reason: 'stream_gap' | 'reconnect' = 'stream_gap',
  ): Promise<void> {
    const current = this.gapRecoveryBySession.get(sessionId);
    if (!current || current.generation !== generation || !this.pool.has(nodeId)) {
      return;
    }
    try {
      const snapshot = await this.fetchSessionSnapshot(sessionId, 200, nodeId);
      const latest = this.gapRecoveryBySession.get(sessionId);
      if (!latest || latest.generation !== generation || !this.pool.has(nodeId)) {
        return;
      }
      this.cancelGapRecovery(sessionId);
      const payload: SessionSnapshotRefreshEvent = {
        sessionId,
        snapshot,
        reason,
      };
      this.emit('sessionSnapshotRefresh', payload);
      // 若快照显示会话已完成归档，停止重连实时流，避免对只读归档会话空转订阅（BUG 0165）。
      if (Number(snapshot.session?.archivedUnixMs ?? 0) > 0) {
        this.sessionReconnectStep.delete(sessionId);
        return;
      }
      if (this.pool.has(nodeId)) {
        this.openSessionWatchStream(sessionId, snapshot.latestSeq || '0', nodeId, true);
      }
    } catch (err) {
      const latest = this.gapRecoveryBySession.get(sessionId);
      if (!latest || latest.generation !== generation || !this.pool.has(nodeId)) {
        return;
      }
      const errMessage = err instanceof Error ? err.message : String(err);
      logMainWarn('stream-hub', 'Session stream recovery snapshot attempt failed', {
        sessionId,
        nodeId,
        reason,
        attempt: attempt + 1,
        maxAttempts: STREAM_GAP_RETRY_DELAYS_MS.length,
        error: errMessage,
      });
      if (attempt < STREAM_GAP_RETRY_DELAYS_MS.length) {
        const delayMs = STREAM_GAP_RETRY_DELAYS_MS[attempt];
        latest.retryTimer = setTimeout(() => {
          const state = this.gapRecoveryBySession.get(sessionId);
          if (!state || state.generation !== generation) return;
          state.retryTimer = null;
          void this.recoverSessionFromStreamGap(sessionId, nodeId, generation, attempt + 1, reason);
        }, delayMs);
        return;
      }
      this.cancelGapRecovery(sessionId);
      this.emit('streamError', {
        stream: 'session',
        key: sessionId,
        error: `Stream recovery (${reason}) failed after ${attempt + 1} attempts: ${errMessage}`,
      });
    }
  }
}
