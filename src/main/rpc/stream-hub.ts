/**
 * `[Main]` 多节点并行流订阅编排中心（按 `nodeId` 隔离 `PerNodeStreamController`，支持单路代次切流重挂）。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0001`、`design/0006`、`design/0085`、`design/0094`、`BUG 0099`、`BUG 0109` 与 `BUG 0165`。
 * 所有对外发射事件（`'notice'`、`'callbackFrame'`、`'sessionFrame'`、`'sessionSnapshotRefresh'`、
 * `'backgroundFrame'`、`'artifactEvent'`、`'streamError'`）统一附带所属 `nodeId`。
 */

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
  type WithNodeId,
} from '../../shared/types';
import { logMainWarn } from '../app/logger';
import {
  DEFAULT_NODE_ID,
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
// 导出帧序列化辅助、切流快照与配置接口
// ==============================

/**
 * `[Main]` 将后台 PTY 服务端帧转换为可跨 Electron IPC 安全传输的结构化纯对象。
 */
export function serializeBackgroundFrame(
  frame: BackgroundServerFrame__Output,
  nodeId?: string,
): SerializedBackgroundFrame {
  return {
    ...(nodeId ? { nodeId } : {}),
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
 * `[Main]` 单台设备在单路代次围栏切流（`CutoverFenceController`）期间捕获的精确流游标快照。
 */
export interface NodeStreamCutoverSnapshot {
  readonly nodeId: string;
  readonly hadNotices: boolean;
  readonly lastNoticeId: string;
  readonly lastNoticeDaemonEpoch: string;
  readonly hadCallbacks: boolean;
  readonly hadArtifactEvents: boolean;
  readonly artifactEventsReq: WatchArtifactEventsInputDto | null;
  readonly sessions: ReadonlyArray<{ readonly sessionId: string; readonly lastSeq: string }>;
  readonly backgrounds: ReadonlyArray<{ readonly taskId: string; readonly lastOffset: string }>;
}

/** `[Main]` 新版 15s 心跳 Daemon 的 `WatchNotices` 软看门狗静默阈值（22s，超时后触发 `Handshake(5s)` 主动探活，`design/0094`）。 */
export const NOTICE_WATCHDOG_SOFT_MS = 22_000;
/** `[Main]` 自适应旧版 25s 心跳 Daemon 的 `WatchNotices` 软看门狗静默阈值（32s，`design/0094`）。 */
export const NOTICE_WATCHDOG_LEGACY_SOFT_MS = 32_000;
/** `[Main]` 新版 15s 心跳 Daemon 的 `WatchNotices` 硬超时阈值（35s，强制重建流，`design/0094`）。 */
export const NOTICE_WATCHDOG_HARD_MS = 35_000;
/** `[Main]` 自适应旧版 25s 心跳 Daemon 的 `WatchNotices` 硬超时阈值（45s，`design/0094`）。 */
export const NOTICE_WATCHDOG_LEGACY_HARD_MS = 45_000;
/** `[Main]` 判定远端为旧版 25s 心跳 Daemon 的观测心跳最小间隔下限（22s，`design/0094`）。 */
export const LEGACY_HEARTBEAT_INTERVAL_MIN_MS = 22_000;
/** `[Main]` 判定远端为旧版 25s 心跳 Daemon 的观测心跳最大间隔上限（35s，`design/0094`）。 */
export const LEGACY_HEARTBEAT_INTERVAL_MAX_MS = 35_000;

/**
 * `[Main]` 由 {@link RpcStreamHub} 按 `nodeId` 发射的结构化节点保活遥测事件（`design/0094`）。
 */
export type NodeNoticeLivenessEvent =
  | {
      readonly nodeId: string;
      readonly kind: 'alive';
      readonly receivedAtUnixMs: number;
      readonly daemonEpoch: string;
      readonly epochChanged: boolean;
      readonly observedHeartbeatIntervalMs?: number;
    }
  | {
      readonly nodeId: string;
      readonly kind: 'soft_timeout';
      readonly silenceMs: number;
      readonly gen: number;
    }
  | {
      readonly nodeId: string;
      readonly kind: 'stream_dropped';
      readonly attempt: number;
      readonly grpcCode?: number;
      readonly error: string;
      readonly fatal: boolean;
    };

/**
 * `[Main]` {@link RpcStreamHub} 初始化配置参数。
 */
export interface RpcStreamHubOptions {
  /** 提供 gRPC 连接查询与服务校验的多节点连接池。 */
  pool: GrpcClientPool;

  /**
   * 在会话流发生 `STREAM_GAP` 背压断流事件时用于拉取最新完整会话快照的异步回调。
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
// 私有每节点流控制器状态定义
// ==============================

const STREAM_GAP_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000] as const;
const QUICK_RECONNECT_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000, 8_000] as const;

interface SessionStreamEntry {
  stream: grpc.ClientReadableStream<SessionServerFrame__Output>;
  lastSeq: bigint;
  nodeId: string;
  receivedData: boolean;
  isRecovery: boolean;
}

interface GapRecoveryState {
  generation: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

interface PerNodeStreamController {
  readonly nodeId: string;
  noticesStream: grpc.ClientReadableStream<NoticeFrame__Output> | null;
  noticesRetryTimer: ReturnType<typeof setTimeout> | null;
  noticeWatchdogTimer: ReturnType<typeof setTimeout> | null;
  noticeWatchdogStage: 'soft' | 'hard' | null;
  noticeRearmWatchdog: (() => void) | null;
  noticesGen: number;
  noticesActive: boolean;
  cutoverSuspended: boolean;
  lastHeartbeatFrameAtMs: number | null;
  lastLivenessConfirmedAtMs: number | null;
  adaptiveSoftMs: number;
  adaptiveHardMs: number;
  lastNoticeId: string;
  lastNoticeDaemonEpoch: string;
  callbacksStream: grpc.ClientReadableStream<CallbackFrame__Output> | null;
  callbacksRetryTimer: ReturnType<typeof setTimeout> | null;
  callbacksGen: number;
  callbacksActive: boolean;
  artifactEventsStream: grpc.ClientReadableStream<WatchArtifactEventsResponse__Output> | null;
  artifactEventsRetryTimer: ReturnType<typeof setTimeout> | null;
  artifactEventsGen: number;
  artifactEventsActive: boolean;
  artifactEventsReq: WatchArtifactEventsInputDto | null;
  readonly sessionStreams: Map<string, SessionStreamEntry>;
  readonly sessionLastSeqs: Map<string, bigint>;
  readonly gapRecoveryBySession: Map<string, GapRecoveryState>;
  readonly sessionReconnectStep: Map<string, number>;
  readonly backgroundStreams: Map<
    string,
    grpc.ClientReadableStream<BackgroundServerFrame__Output>
  >;
  readonly backgroundOffsets: Map<string, string>;
  readonly backgroundRetryTimers: Map<string, ReturnType<typeof setTimeout>>;
  readonly backgroundReconnectSteps: Map<string, number>;
}

function createNodeController(nodeId: string): PerNodeStreamController {
  return {
    nodeId,
    noticesStream: null,
    noticesRetryTimer: null,
    noticeWatchdogTimer: null,
    noticeWatchdogStage: null,
    noticeRearmWatchdog: null,
    noticesGen: 0,
    noticesActive: false,
    cutoverSuspended: false,
    lastHeartbeatFrameAtMs: null,
    lastLivenessConfirmedAtMs: null,
    adaptiveSoftMs: NOTICE_WATCHDOG_SOFT_MS,
    adaptiveHardMs: NOTICE_WATCHDOG_HARD_MS,
    lastNoticeId: '0',
    lastNoticeDaemonEpoch: '',
    callbacksStream: null,
    callbacksRetryTimer: null,
    callbacksGen: 0,
    callbacksActive: false,
    artifactEventsStream: null,
    artifactEventsRetryTimer: null,
    artifactEventsGen: 0,
    artifactEventsActive: false,
    artifactEventsReq: null,
    sessionStreams: new Map(),
    sessionLastSeqs: new Map(),
    gapRecoveryBySession: new Map(),
    sessionReconnectStep: new Map(),
    backgroundStreams: new Map(),
    backgroundOffsets: new Map(),
    backgroundRetryTimers: new Map(),
    backgroundReconnectSteps: new Map(),
  };
}

// ==============================
// 导出多节点多路流订阅中心
// ==============================

/**
 * `[Main]` 按 `nodeId` 隔离管理 Notice、Callback、Artifact、Session（含微批合并与 `STREAM_GAP` 自动恢复）
 * 与 Background PTY 服务端流订阅的中心控制器。
 */
export class RpcStreamHub extends EventEmitter {
  private readonly pool: GrpcClientPool;
  private readonly fetchSessionSnapshot: RpcStreamHubOptions['fetchSessionSnapshot'];
  private readonly coalescer: SessionStreamCoalescer;
  private readonly controllers = new Map<string, PerNodeStreamController>();
  private gapRecoverySeq = 0;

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

  // ==============================
  // 通知、瞬时回调与产物事件流（按 nodeId 隔离）
  // ==============================

  /**
   * 启动或重启指定节点的守护进程全局通知流订阅（`NoticeService.watchNotices`），并挂载节点级保活看门狗（`design/0094`）。
   */
  public startWatchNotices(
    afterNoticeId: string | number = 0,
    nodeId?: string,
    attempt = 0,
  ): void {
    const conn = this.pool.require('NoticeService', nodeId);
    const ctrl = this.getOrCreateController(conn.nodeId);
    this.stopWatchNotices(conn.nodeId);
    const gen = ++ctrl.noticesGen;
    ctrl.noticesActive = true;
    ctrl.cutoverSuspended = false;

    const effectiveAfter =
      String(afterNoticeId || '0') !== '0' ? String(afterNoticeId) : ctrl.lastNoticeId || '0';

    const stream = conn.notice.watchNotices(
      {
        afterNoticeId: effectiveAfter,
        ...(ctrl.lastNoticeDaemonEpoch ? { expectedDaemonEpoch: ctrl.lastNoticeDaemonEpoch } : {}),
      },
      conn.buildMetadata(),
    );
    ctrl.noticesStream = stream;
    const streamStartedAtMs = Date.now();
    ctrl.lastLivenessConfirmedAtMs = streamStartedAtMs;
    let receivedAnyFrame = false;

    const currentAttempt = () => (receivedAnyFrame ? 0 : attempt);

    const scheduleNoticeReconnect = (retryStep: number) => {
      if (
        ctrl.noticesGen !== gen ||
        !ctrl.noticesActive ||
        ctrl.cutoverSuspended ||
        !this.pool.has(conn.nodeId)
      ) {
        return;
      }
      if (ctrl.noticesRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(retryStep, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      ctrl.noticesRetryTimer = setTimeout(() => {
        ctrl.noticesRetryTimer = null;
        if (
          ctrl.noticesGen !== gen ||
          !ctrl.noticesActive ||
          ctrl.cutoverSuspended ||
          !this.pool.has(conn.nodeId)
        ) {
          return;
        }
        try {
          this.startWatchNotices(ctrl.lastNoticeId || '0', conn.nodeId, retryStep + 1);
        } catch {
          // 节点已断开时停止自动重连
        }
      }, delayMs);
    };

    const armWatchdog = () => {
      this.clearNoticeWatchdog(ctrl);
      if (
        ctrl.noticesGen !== gen ||
        ctrl.noticesStream !== stream ||
        !ctrl.noticesActive ||
        ctrl.cutoverSuspended ||
        !this.pool.has(conn.nodeId)
      ) {
        return;
      }
      ctrl.noticeWatchdogStage = 'soft';
      const softDelayMs = ctrl.adaptiveSoftMs;
      ctrl.noticeWatchdogTimer = setTimeout(() => {
        ctrl.noticeWatchdogTimer = null;
        if (
          ctrl.noticesGen !== gen ||
          ctrl.noticesStream !== stream ||
          !ctrl.noticesActive ||
          ctrl.cutoverSuspended ||
          !this.pool.has(conn.nodeId)
        ) {
          ctrl.noticeWatchdogStage = null;
          return;
        }
        const now = Date.now();
        const silenceMs = Math.max(0, now - (ctrl.lastLivenessConfirmedAtMs ?? streamStartedAtMs));
        // 先武装剩余硬超时窗口，避免同步监听 soft_timeout 立即调 confirmNodeLivenessProbe 时被后写覆盖
        const hardRemainMs = Math.max(1, ctrl.adaptiveHardMs - ctrl.adaptiveSoftMs);
        ctrl.noticeWatchdogStage = 'hard';
        ctrl.noticeWatchdogTimer = setTimeout(() => {
          ctrl.noticeWatchdogTimer = null;
          ctrl.noticeWatchdogStage = null;
          if (
            ctrl.noticesGen !== gen ||
            ctrl.noticesStream !== stream ||
            !ctrl.noticesActive ||
            ctrl.cutoverSuspended ||
            !this.pool.has(conn.nodeId)
          ) {
            return;
          }
          ctrl.noticesStream = null;
          ctrl.noticeRearmWatchdog = null;
          safeCancelStream(stream);
          const step = currentAttempt();
          logMainWarn('stream-hub', 'Notice stream keepalive hard timeout, tearing down hung stream', {
            nodeId: conn.nodeId,
            attempt: step,
            hardMs: ctrl.adaptiveHardMs,
          });
          this.emit('nodeLiveness', {
            nodeId: conn.nodeId,
            kind: 'stream_dropped',
            attempt: step + 1,
            grpcCode: grpc.status.DEADLINE_EXCEEDED,
            error: 'Notice stream keepalive hard timeout',
            fatal: false,
          } satisfies NodeNoticeLivenessEvent);
          scheduleNoticeReconnect(step);
        }, hardRemainMs);

        this.emit('nodeLiveness', {
          nodeId: conn.nodeId,
          kind: 'soft_timeout',
          silenceMs,
          gen,
        } satisfies NodeNoticeLivenessEvent);
      }, softDelayMs);
    };

    ctrl.noticeRearmWatchdog = armWatchdog;
    armWatchdog();

    stream.on('data', (frame: NoticeFrame__Output) => {
      if (ctrl.noticesGen !== gen || ctrl.noticesStream !== stream) return;
      const now = Date.now();
      receivedAnyFrame = true;
      if (frame.noticeId && frame.noticeId !== '0') {
        try {
          if (BigInt(frame.noticeId) > BigInt(ctrl.lastNoticeId || '0')) {
            ctrl.lastNoticeId = frame.noticeId;
          }
        } catch {
          ctrl.lastNoticeId = frame.noticeId;
        }
      }

      let epochChanged = false;
      let observedHeartbeatIntervalMs: number | undefined;
      if (frame.payload === 'heartbeat') {
        // 物理隔离：仅收到真实 NoticeHeartbeat 帧时测算间隔并更新 lastHeartbeatFrameAtMs，
        // 绝不被 Handshake 探活成功戳冲刷而阻断旧版 25s Daemon 的 32s 自适应升档。
        if (ctrl.lastHeartbeatFrameAtMs !== null) {
          const interval = now - ctrl.lastHeartbeatFrameAtMs;
          if (interval > 0) {
            observedHeartbeatIntervalMs = interval;
          }
          if (
            interval >= LEGACY_HEARTBEAT_INTERVAL_MIN_MS &&
            interval <= LEGACY_HEARTBEAT_INTERVAL_MAX_MS
          ) {
            ctrl.adaptiveSoftMs = NOTICE_WATCHDOG_LEGACY_SOFT_MS;
            ctrl.adaptiveHardMs = NOTICE_WATCHDOG_LEGACY_HARD_MS;
          }
        }
        ctrl.lastHeartbeatFrameAtMs = now;
        if (frame.heartbeat?.daemonEpoch) {
          const incomingEpoch = frame.heartbeat.daemonEpoch;
          if (ctrl.lastNoticeDaemonEpoch && ctrl.lastNoticeDaemonEpoch !== incomingEpoch) {
            epochChanged = true;
          }
          ctrl.lastNoticeDaemonEpoch = incomingEpoch;
        }
      }

      ctrl.lastLivenessConfirmedAtMs = now;
      armWatchdog();

      this.emit('nodeLiveness', {
        nodeId: conn.nodeId,
        kind: 'alive',
        receivedAtUnixMs: now,
        daemonEpoch: ctrl.lastNoticeDaemonEpoch,
        epochChanged,
        ...(observedHeartbeatIntervalMs !== undefined ? { observedHeartbeatIntervalMs } : {}),
      } satisfies NodeNoticeLivenessEvent);

      const tagged: WithNodeId<NoticeFrame__Output> = {
        ...frame,
        nodeId: conn.nodeId,
      };
      this.emit('notice', tagged);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED || ctrl.noticesGen !== gen) {
        return;
      }
      if (ctrl.noticesStream === stream) {
        ctrl.noticesStream = null;
        ctrl.noticeRearmWatchdog = null;
      }
      this.clearNoticeWatchdog(ctrl);
      if (ctrl.cutoverSuspended) {
        return;
      }
      const formattedErr = serializeStructuredIpcError(formatGrpcError(err), {
        includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
      });
      const message = formattedErr.message;
      const fatal = isFatalNoticeStreamError(err, message);
      const step = currentAttempt();
      logMainWarn('stream-hub', 'Notice stream error, scheduling reconnect', {
        nodeId: conn.nodeId,
        code: err.code,
        attempt: step,
        fatal,
        error: message,
      });
      this.emit('streamError', { nodeId: conn.nodeId, stream: 'notices', error: message });
      this.emit('nodeLiveness', {
        nodeId: conn.nodeId,
        kind: 'stream_dropped',
        attempt: step + 1,
        grpcCode: err.code,
        error: message,
        fatal,
      } satisfies NodeNoticeLivenessEvent);
      if (!fatal) {
        scheduleNoticeReconnect(step);
      }
    });
    stream.on('end', () => {
      if (ctrl.noticesGen === gen && ctrl.noticesStream === stream) {
        ctrl.noticesStream = null;
        ctrl.noticeRearmWatchdog = null;
        this.clearNoticeWatchdog(ctrl);
        if (ctrl.cutoverSuspended) {
          return;
        }
        const step = currentAttempt();
        logMainWarn('stream-hub', 'Notice stream ended unexpectedly, scheduling reconnect', {
          nodeId: conn.nodeId,
          attempt: step,
        });
        this.emit('nodeLiveness', {
          nodeId: conn.nodeId,
          kind: 'stream_dropped',
          attempt: step + 1,
          error: 'Notice stream ended unexpectedly',
          fatal: false,
        } satisfies NodeNoticeLivenessEvent);
        scheduleNoticeReconnect(step);
      }
    });
  }

  /**
   * 软超时或休眠唤醒单飞 `Handshake(5s)` 探活成功后调用，刷新 `lastLivenessConfirmedAtMs`
   * 并重装看门狗定时器，**绝不覆写 `lastHeartbeatFrameAtMs`**（保护旧版 25s Daemon 自适应升档，`design/0094`）。
   */
  public confirmNodeLivenessProbe(nodeId: string, gen?: number): boolean {
    const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
    if (!ctrl || !ctrl.noticesActive || ctrl.cutoverSuspended || !ctrl.noticesStream) {
      return false;
    }
    if (gen !== undefined && ctrl.noticesGen !== gen) {
      return false;
    }
    ctrl.lastLivenessConfirmedAtMs = Date.now();
    ctrl.noticeRearmWatchdog?.();
    return true;
  }

  /** 复位切流暂停标记（用于切流异常回滚或围栏清理时防止永久抑制故障事件）。 */
  public clearCutoverSuspended(nodeId: string): void {
    const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
    if (!ctrl) return;
    ctrl.cutoverSuspended = false;
  }

  /**
   * 当节点保活恢复且检测到 `daemon_epoch` 变更时，对该节点全部正在观察的会话触发快照自愈校准。
   */
  public refreshNodeSessionSnapshots(nodeId: string): void {
    const key = this.resolveNodeId(nodeId);
    const ctrl = this.controllers.get(key);
    if (!ctrl || !this.pool.has(key)) return;
    const sessionIds = new Set<string>([
      ...ctrl.sessionStreams.keys(),
      ...ctrl.gapRecoveryBySession.keys(),
    ]);
    for (const sessionId of sessionIds) {
      this.beginStreamGapRecovery(ctrl, sessionId, 'reconnect', 0);
    }
  }

  /** 幂等取消指定节点（省略时为当前活跃节点）的全局通知流订阅。 */
  public stopWatchNotices(nodeId?: string): void {
    const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
    if (!ctrl) return;
    ctrl.noticesGen += 1;
    ctrl.noticesActive = false;
    ctrl.noticeRearmWatchdog = null;
    this.clearNoticeWatchdog(ctrl);
    if (ctrl.noticesRetryTimer !== null) {
      clearTimeout(ctrl.noticesRetryTimer);
      ctrl.noticesRetryTimer = null;
    }
    if (ctrl.noticesStream) {
      const current = ctrl.noticesStream;
      ctrl.noticesStream = null;
      safeCancelStream(current);
    }
  }

  /**
   * 启动或重启指定节点的守护进程瞬时回调流订阅（`CallbackService.subscribeCallbacks`）。
   */
  public startSubscribeCallbacks(nodeId?: string, attempt = 0): void {
    const conn = this.pool.require('CallbackService', nodeId);
    const ctrl = this.getOrCreateController(conn.nodeId);
    this.stopSubscribeCallbacks(conn.nodeId);
    const gen = ++ctrl.callbacksGen;
    ctrl.callbacksActive = true;

    const stream = conn.callback.subscribeCallbacks(
      { clientId: this.pool.getClientId() },
      conn.buildMetadata(),
    );
    ctrl.callbacksStream = stream;

    const scheduleCallbackReconnect = () => {
      if (ctrl.callbacksGen !== gen || !this.pool.has(conn.nodeId)) return;
      if (ctrl.callbacksRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(attempt, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      ctrl.callbacksRetryTimer = setTimeout(() => {
        ctrl.callbacksRetryTimer = null;
        if (ctrl.callbacksGen !== gen || !this.pool.has(conn.nodeId)) return;
        try {
          this.startSubscribeCallbacks(conn.nodeId, attempt + 1);
        } catch {
          // 节点已断开时停止自动重连
        }
      }, delayMs);
    };

    stream.on('data', (frame: CallbackFrame__Output) => {
      if (ctrl.callbacksGen !== gen || ctrl.callbacksStream !== stream) return;
      const tagged: WithNodeId<CallbackFrame__Output> = {
        ...frame,
        nodeId: conn.nodeId,
      };
      this.emit('callbackFrame', tagged);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED || ctrl.callbacksGen !== gen) {
        return;
      }
      if (ctrl.callbacksStream === stream) {
        ctrl.callbacksStream = null;
      }
      if (err.code === grpc.status.UNIMPLEMENTED) {
        ctrl.callbacksActive = false;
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
      if (ctrl.callbacksGen === gen && ctrl.callbacksStream === stream) {
        ctrl.callbacksStream = null;
        logMainWarn('stream-hub', 'Callback stream ended unexpectedly, scheduling reconnect', {
          nodeId: conn.nodeId,
          attempt,
        });
        scheduleCallbackReconnect();
      }
    });
  }

  /** 幂等取消指定节点的瞬时回调流订阅。 */
  public stopSubscribeCallbacks(nodeId?: string): void {
    const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
    if (!ctrl) return;
    ctrl.callbacksGen += 1;
    ctrl.callbacksActive = false;
    if (ctrl.callbacksRetryTimer !== null) {
      clearTimeout(ctrl.callbacksRetryTimer);
      ctrl.callbacksRetryTimer = null;
    }
    if (ctrl.callbacksStream) {
      const current = ctrl.callbacksStream;
      ctrl.callbacksStream = null;
      safeCancelStream(current);
    }
  }

  /**
   * 订阅指定节点的产物实时事件流（`ArtifactService.WatchArtifactEvents`）。
   */
  public startWatchArtifactEvents(
    req: WatchArtifactEventsInputDto = {},
    nodeId?: string,
    attempt = 0,
  ): void {
    const conn = this.pool.require('ArtifactService', nodeId);
    const ctrl = this.getOrCreateController(conn.nodeId);
    this.stopWatchArtifactEvents(conn.nodeId);
    const gen = ++ctrl.artifactEventsGen;
    ctrl.artifactEventsActive = true;
    ctrl.artifactEventsReq = { ...req };

    const stream = conn.artifact.watchArtifactEvents(
      {
        projectId: req.projectId?.trim() ?? '',
        sessionId: req.sessionId?.trim() ?? '',
        artifactId: req.artifactId?.trim() ?? '',
      },
      conn.buildMetadata(),
    );
    ctrl.artifactEventsStream = stream;

    const scheduleReconnect = () => {
      if (ctrl.artifactEventsGen !== gen || !this.pool.has(conn.nodeId)) return;
      if (ctrl.artifactEventsRetryTimer !== null) return;
      const delayMs =
        STREAM_GAP_RETRY_DELAYS_MS[Math.min(attempt, STREAM_GAP_RETRY_DELAYS_MS.length - 1)];
      ctrl.artifactEventsRetryTimer = setTimeout(() => {
        ctrl.artifactEventsRetryTimer = null;
        if (ctrl.artifactEventsGen !== gen || !this.pool.has(conn.nodeId)) return;
        try {
          this.startWatchArtifactEvents(req, conn.nodeId, attempt + 1);
        } catch {
          // 节点已断开时停止重连
        }
      }, delayMs);
    };

    stream.on('data', (frame: WatchArtifactEventsResponse__Output) => {
      if (ctrl.artifactEventsGen !== gen || ctrl.artifactEventsStream !== stream) return;
      const serialized: WithNodeId<ArtifactEventFrameDto> = {
        ...normalizeArtifactEventFrame(frame),
        nodeId: conn.nodeId,
      };
      this.emit('artifactEvent', serialized);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED || ctrl.artifactEventsGen !== gen) {
        return;
      }
      if (ctrl.artifactEventsStream === stream) {
        ctrl.artifactEventsStream = null;
      }
      if (err.code === grpc.status.UNIMPLEMENTED) {
        ctrl.artifactEventsActive = false;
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
      if (ctrl.artifactEventsGen === gen && ctrl.artifactEventsStream === stream) {
        ctrl.artifactEventsStream = null;
        scheduleReconnect();
      }
    });
  }

  /** 幂等停止指定节点的产物实时事件流订阅。 */
  public stopWatchArtifactEvents(nodeId?: string): void {
    const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
    if (!ctrl) return;
    ctrl.artifactEventsGen += 1;
    ctrl.artifactEventsActive = false;
    if (ctrl.artifactEventsRetryTimer !== null) {
      clearTimeout(ctrl.artifactEventsRetryTimer);
      ctrl.artifactEventsRetryTimer = null;
    }
    if (ctrl.artifactEventsStream) {
      const current = ctrl.artifactEventsStream;
      ctrl.artifactEventsStream = null;
      safeCancelStream(current);
    }
  }

  /** {@link startWatchArtifactEvents} 的规范命名别名。 */
  public watchArtifactEvents(req: WatchArtifactEventsInputDto = {}, nodeId?: string): void {
    this.startWatchArtifactEvents(req, nodeId);
  }

  /** {@link stopWatchArtifactEvents} 的规范命名别名。 */
  public unwatchArtifactEvents(nodeId?: string): void {
    this.stopWatchArtifactEvents(nodeId);
  }

  // ==============================
  // 会话事件流与后台 PTY 流（按 nodeId 隔离）
  // ==============================

  /**
   * 订阅指定节点上目标会话的事件推送流（`SessionService.watchSession`）。
   */
  public watchSession(
    sessionId: string,
    afterSeq: string | number = 0,
    nodeId?: string,
  ): void {
    const conn = this.pool.require('SessionService', nodeId);
    const ctrl = this.getOrCreateController(conn.nodeId);
    ctrl.sessionReconnectStep.delete(sessionId);
    this.openSessionWatchStream(ctrl, sessionId, afterSeq, false, false);
  }

  /**
   * 幂等取消指定会话的推送流订阅并清除该会话微批缓冲。
   */
  public unwatchSession(sessionId: string, nodeId?: string): void {
    if (nodeId !== undefined) {
      const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
      if (!ctrl) return;
      ctrl.sessionReconnectStep.delete(sessionId);
      ctrl.sessionLastSeqs.delete(sessionId);
      this.detachSessionStream(ctrl, sessionId, true);
      return;
    }
    // 兼容旧单节点调用：优先当前活跃节点，否则按 sessionId 清理全部归属节点
    const activeId = this.resolveNodeId(undefined);
    const activeCtrl = this.controllers.get(activeId);
    if (
      activeCtrl &&
      (activeCtrl.sessionStreams.has(sessionId) ||
        activeCtrl.gapRecoveryBySession.has(sessionId) ||
        activeCtrl.sessionLastSeqs.has(sessionId))
    ) {
      activeCtrl.sessionReconnectStep.delete(sessionId);
      activeCtrl.sessionLastSeqs.delete(sessionId);
      this.detachSessionStream(activeCtrl, sessionId, true);
      return;
    }
    for (const ctrl of this.controllers.values()) {
      if (
        ctrl.sessionStreams.has(sessionId) ||
        ctrl.gapRecoveryBySession.has(sessionId) ||
        ctrl.sessionLastSeqs.has(sessionId)
      ) {
        ctrl.sessionReconnectStep.delete(sessionId);
        ctrl.sessionLastSeqs.delete(sessionId);
        this.detachSessionStream(ctrl, sessionId, true);
      }
    }
  }

  /**
   * 订阅指定节点上后台任务或终端 PTY 的输出推送流（`BackgroundService.watchBackground`）。
   */
  public watchBackground(
    taskId: string,
    afterOffset: string | number = 0,
    nodeId?: string,
    isRecovery = false,
  ): void {
    const conn = this.pool.require('BackgroundService', nodeId);
    const ctrl = this.getOrCreateController(conn.nodeId);
    this.cancelBackgroundStreamOnly(ctrl, taskId);
    if (!isRecovery) {
      ctrl.backgroundReconnectSteps.delete(taskId);
    }
    const resumeOffset = String(afterOffset || 0);
    ctrl.backgroundOffsets.set(taskId, resumeOffset);

    const stream = conn.background.watchBackground(
      { taskId, afterOffset: resumeOffset },
      conn.buildMetadata(),
    );
    ctrl.backgroundStreams.set(taskId, stream);
    let sawTerminalError = false;

    stream.on('data', (frame: BackgroundServerFrame__Output) => {
      if (ctrl.backgroundStreams.get(taskId) !== stream) return;
      ctrl.backgroundReconnectSteps.delete(taskId);
      const serialized = serializeBackgroundFrame(frame, conn.nodeId);
      if (serialized.offset) {
        const prev = ctrl.backgroundOffsets.get(taskId) ?? '0';
        try {
          if (BigInt(serialized.offset) > BigInt(prev)) {
            ctrl.backgroundOffsets.set(taskId, serialized.offset);
          }
        } catch {
          ctrl.backgroundOffsets.set(taskId, serialized.offset);
        }
      }
      this.emit('backgroundFrame', serialized);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      if (ctrl.backgroundStreams.get(taskId) !== stream) {
        return;
      }
      sawTerminalError = true;
      ctrl.backgroundStreams.delete(taskId);

      const isNonRetryable =
        err.code === grpc.status.NOT_FOUND ||
        err.code === grpc.status.INVALID_ARGUMENT ||
        err.code === grpc.status.UNAUTHENTICATED ||
        err.code === grpc.status.PERMISSION_DENIED ||
        err.code === grpc.status.FAILED_PRECONDITION;

      if (!isNonRetryable && this.pool.has(conn.nodeId)) {
        const step = ctrl.backgroundReconnectSteps.get(taskId) ?? 0;
        ctrl.backgroundReconnectSteps.set(taskId, step + 1);
        const delayMs =
          QUICK_RECONNECT_RETRY_DELAYS_MS[
            Math.min(step, QUICK_RECONNECT_RETRY_DELAYS_MS.length - 1)
          ];
        const latestOffset = ctrl.backgroundOffsets.get(taskId) ?? resumeOffset;
        logMainWarn('stream-hub', 'Background watch stream interrupted; scheduling fast resume', {
          taskId,
          nodeId: conn.nodeId,
          code: err.code,
          delayMs,
          latestOffset,
        });
        const timer = setTimeout(() => {
          if (ctrl.backgroundRetryTimers.get(taskId) !== timer) {
            return;
          }
          ctrl.backgroundRetryTimers.delete(taskId);
          if (!this.pool.has(conn.nodeId)) {
            return;
          }
          try {
            this.watchBackground(taskId, latestOffset, conn.nodeId, true);
          } catch {
            // 连接已销毁时放弃重连
          }
        }, delayMs);
        ctrl.backgroundRetryTimers.set(taskId, timer);
        return;
      }

      ctrl.backgroundOffsets.delete(taskId);
      ctrl.backgroundReconnectSteps.delete(taskId);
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
        nodeId: conn.nodeId,
        stream: 'background',
        key: taskId,
        error: message,
      });
    });
    stream.on('end', () => {
      if (ctrl.backgroundStreams.get(taskId) === stream) {
        ctrl.backgroundStreams.delete(taskId);
      }
      if (!sawTerminalError) {
        ctrl.backgroundOffsets.delete(taskId);
        ctrl.backgroundReconnectSteps.delete(taskId);
      }
    });
  }

  /**
   * 幂等取消指定后台任务的推送流订阅。
   */
  public unwatchBackground(taskId: string, nodeId?: string): void {
    if (nodeId !== undefined) {
      const ctrl = this.controllers.get(this.resolveNodeId(nodeId));
      if (!ctrl) return;
      this.cancelBackgroundStreamOnly(ctrl, taskId);
      ctrl.backgroundOffsets.delete(taskId);
      ctrl.backgroundReconnectSteps.delete(taskId);
      return;
    }
    const activeCtrl = this.controllers.get(this.resolveNodeId(undefined));
    if (
      activeCtrl &&
      (activeCtrl.backgroundStreams.has(taskId) || activeCtrl.backgroundOffsets.has(taskId))
    ) {
      this.cancelBackgroundStreamOnly(activeCtrl, taskId);
      activeCtrl.backgroundOffsets.delete(taskId);
      activeCtrl.backgroundReconnectSteps.delete(taskId);
      return;
    }
    for (const ctrl of this.controllers.values()) {
      if (ctrl.backgroundStreams.has(taskId) || ctrl.backgroundOffsets.has(taskId)) {
        this.cancelBackgroundStreamOnly(ctrl, taskId);
        ctrl.backgroundOffsets.delete(taskId);
        ctrl.backgroundReconnectSteps.delete(taskId);
      }
    }
  }

  // ==============================
  // 单节点停机与单路代次围栏切流重挂接口
  // ==============================

  /**
   * 采集指定节点全部活跃观测流的精确水位快照（不中断流）。
   */
  public getNodeStreamSnapshot(nodeId: string): NodeStreamCutoverSnapshot {
    const key = this.resolveNodeId(nodeId);
    const ctrl = this.controllers.get(key);
    if (!ctrl) {
      return {
        nodeId: key,
        hadNotices: false,
        lastNoticeId: '0',
        lastNoticeDaemonEpoch: '',
        hadCallbacks: false,
        hadArtifactEvents: false,
        artifactEventsReq: null,
        sessions: [],
        backgrounds: [],
      };
    }

    const sessions: Array<{ sessionId: string; lastSeq: string }> = [];
    const seenSessions = new Set<string>();
    for (const [sessionId, entry] of ctrl.sessionStreams.entries()) {
      seenSessions.add(sessionId);
      const coalescerHigh = this.coalescer.getLastEmittedSeq(key, sessionId);
      const maxSeq = entry.lastSeq > coalescerHigh ? entry.lastSeq : coalescerHigh;
      sessions.push({ sessionId, lastSeq: maxSeq.toString() });
    }
    for (const [sessionId] of ctrl.gapRecoveryBySession.entries()) {
      if (seenSessions.has(sessionId)) continue;
      seenSessions.add(sessionId);
      const saved = ctrl.sessionLastSeqs.get(sessionId) ?? 0n;
      const coalescerHigh = this.coalescer.getLastEmittedSeq(key, sessionId);
      const maxSeq = saved > coalescerHigh ? saved : coalescerHigh;
      sessions.push({ sessionId, lastSeq: maxSeq.toString() });
    }

    const backgrounds: Array<{ taskId: string; lastOffset: string }> = [];
    for (const [taskId, lastOffset] of ctrl.backgroundOffsets.entries()) {
      if (ctrl.backgroundStreams.has(taskId) || ctrl.backgroundRetryTimers.has(taskId)) {
        backgrounds.push({ taskId, lastOffset });
      }
    }

    return {
      nodeId: key,
      hadNotices: ctrl.noticesActive || ctrl.noticesStream !== null,
      lastNoticeId: ctrl.lastNoticeId || '0',
      lastNoticeDaemonEpoch: ctrl.lastNoticeDaemonEpoch,
      hadCallbacks: ctrl.callbacksActive || ctrl.callbacksStream !== null,
      hadArtifactEvents: ctrl.artifactEventsActive || ctrl.artifactEventsStream !== null,
      artifactEventsReq: ctrl.artifactEventsReq ? { ...ctrl.artifactEventsReq } : null,
      sessions,
      backgrounds,
    };
  }

  /**
   * 单路代次围栏切流步骤 3a：先冲刷该节点微批桶（保留 `lastEmittedSeq` 幂等水位！），
   * 再立刻摘除监听器并取消旧通道上全部观测流，返回供新通道单路重挂的精确水位快照。
   */
  public detachNodeStreamsForCutover(nodeId: string): NodeStreamCutoverSnapshot {
    const key = this.resolveNodeId(nodeId);
    this.coalescer.flushNode(key);
    const snapshot = this.getNodeStreamSnapshot(key);
    const ctrl = this.controllers.get(key);
    if (!ctrl) {
      return snapshot;
    }

    // 1. 置位切流暂停标记并摘除旧通知流（保留 lastNoticeId 与 lastNoticeDaemonEpoch，禁发故障事件）
    ctrl.cutoverSuspended = true;
    ctrl.noticesGen += 1;
    ctrl.noticesActive = false;
    ctrl.noticeRearmWatchdog = null;
    this.clearNoticeWatchdog(ctrl);
    if (ctrl.noticesRetryTimer !== null) {
      clearTimeout(ctrl.noticesRetryTimer);
      ctrl.noticesRetryTimer = null;
    }
    if (ctrl.noticesStream) {
      const s = ctrl.noticesStream;
      ctrl.noticesStream = null;
      safeCancelStream(s);
    }

    // 2. 摘除旧回调流
    ctrl.callbacksGen += 1;
    ctrl.callbacksActive = false;
    if (ctrl.callbacksRetryTimer !== null) {
      clearTimeout(ctrl.callbacksRetryTimer);
      ctrl.callbacksRetryTimer = null;
    }
    if (ctrl.callbacksStream) {
      const s = ctrl.callbacksStream;
      ctrl.callbacksStream = null;
      safeCancelStream(s);
    }

    // 3. 摘除旧产物事件流
    ctrl.artifactEventsGen += 1;
    ctrl.artifactEventsActive = false;
    if (ctrl.artifactEventsRetryTimer !== null) {
      clearTimeout(ctrl.artifactEventsRetryTimer);
      ctrl.artifactEventsRetryTimer = null;
    }
    if (ctrl.artifactEventsStream) {
      const s = ctrl.artifactEventsStream;
      ctrl.artifactEventsStream = null;
      safeCancelStream(s);
    }

    // 4. 摘除旧会话流（严禁清空 coalescer.lastEmittedSeq，确保新旧边界 0 重复帧）
    for (const [sid] of Array.from(ctrl.gapRecoveryBySession.entries())) {
      this.cancelGapRecovery(ctrl, sid);
    }
    for (const [sid, entry] of Array.from(ctrl.sessionStreams.entries())) {
      ctrl.sessionLastSeqs.set(sid, entry.lastSeq);
      ctrl.sessionStreams.delete(sid);
      safeCancelStream(entry.stream);
    }

    // 5. 摘除旧后台流（保留偏移量）
    for (const [tid] of Array.from(ctrl.backgroundStreams.entries())) {
      this.cancelBackgroundStreamOnly(ctrl, tid);
    }
    for (const [tid, timer] of Array.from(ctrl.backgroundRetryTimers.entries())) {
      clearTimeout(timer);
      ctrl.backgroundRetryTimers.delete(tid);
    }

    return snapshot;
  }

  /**
   * 单路代次围栏切流步骤 3c：在已替换的 `nodeId` 新连接上凭精确水位单路重挂全部观测流。
   */
  public reattachNodeStreams(nodeId: string, snapshot?: NodeStreamCutoverSnapshot): void {
    const key = this.resolveNodeId(nodeId);
    const snap = snapshot ?? this.getNodeStreamSnapshot(key);
    const ctrl = this.getOrCreateController(key);
    ctrl.cutoverSuspended = false;
    ctrl.lastNoticeId = snap.lastNoticeId || '0';
    ctrl.lastNoticeDaemonEpoch = snap.lastNoticeDaemonEpoch || '';

    if (snap.hadNotices) {
      this.startWatchNotices(snap.lastNoticeId || '0', key, 0);
    }
    if (snap.hadCallbacks) {
      try {
        this.startSubscribeCallbacks(key, 0);
      } catch {
        // 可选回调通道异常时不阻断主切流
      }
    }
    if (snap.hadArtifactEvents) {
      try {
        this.startWatchArtifactEvents(snap.artifactEventsReq ?? {}, key, 0);
      } catch {
        // 可选产物事件流异常时不阻断主切流
      }
    }
    for (const sess of snap.sessions) {
      ctrl.sessionReconnectStep.delete(sess.sessionId);
      this.openSessionWatchStream(ctrl, sess.sessionId, sess.lastSeq || '0', false, true);
    }
    for (const bg of snap.backgrounds) {
      this.watchBackground(bg.taskId, bg.lastOffset || '0', key, true);
    }
  }

  /**
   * 仅停止并彻底清理单个节点的全部流订阅与微批状态（绝不影响其他并行在线节点）。
   */
  public stopNode(nodeId: string): void {
    const key = this.resolveNodeId(nodeId);
    this.coalescer.clearNode(key);
    const ctrl = this.controllers.get(key);
    if (!ctrl) {
      return;
    }

    ctrl.cutoverSuspended = false;
    this.stopWatchNotices(key);
    this.stopSubscribeCallbacks(key);
    this.stopWatchArtifactEvents(key);

    for (const [, entry] of ctrl.sessionStreams) {
      safeCancelStream(entry.stream);
    }
    for (const [sid] of Array.from(ctrl.gapRecoveryBySession.entries())) {
      this.cancelGapRecovery(ctrl, sid);
    }
    ctrl.sessionReconnectStep.clear();
    ctrl.sessionLastSeqs.clear();
    ctrl.sessionStreams.clear();

    for (const timer of ctrl.backgroundRetryTimers.values()) {
      clearTimeout(timer);
    }
    ctrl.backgroundRetryTimers.clear();
    ctrl.backgroundOffsets.clear();
    ctrl.backgroundReconnectSteps.clear();
    for (const [, stream] of ctrl.backgroundStreams) {
      safeCancelStream(stream);
    }
    ctrl.backgroundStreams.clear();
    this.controllers.delete(key);
  }

  /**
   * 幂等停止并取消所有节点的全部活跃流订阅，并清空微批合并器。
   */
  public stopAll(): void {
    const nodeIds = Array.from(this.controllers.keys());
    for (const id of nodeIds) {
      this.stopNode(id);
    }
    this.coalescer.clear();
  }

  // ==============================
  // 私有会话流与断流恢复编排辅助
  // ==============================

  private clearNoticeWatchdog(ctrl: PerNodeStreamController): void {
    if (ctrl.noticeWatchdogTimer !== null) {
      clearTimeout(ctrl.noticeWatchdogTimer);
      ctrl.noticeWatchdogTimer = null;
    }
    ctrl.noticeWatchdogStage = null;
  }

  private resolveNodeId(nodeId?: string): string {
    const trimmed = typeof nodeId === 'string' ? nodeId.trim() : '';
    if (trimmed) return trimmed;
    return typeof this.pool.getActiveNodeId === 'function'
      ? this.pool.getActiveNodeId() || DEFAULT_NODE_ID
      : DEFAULT_NODE_ID;
  }

  private getOrCreateController(nodeId: string): PerNodeStreamController {
    let ctrl = this.controllers.get(nodeId);
    if (!ctrl) {
      ctrl = createNodeController(nodeId);
      this.controllers.set(nodeId, ctrl);
    }
    return ctrl;
  }

  private detachSessionStream(
    ctrl: PerNodeStreamController,
    sessionId: string,
    clearCoalescerSeq: boolean,
  ): void {
    this.cancelGapRecovery(ctrl, sessionId);
    if (clearCoalescerSeq) {
      this.coalescer.clear(sessionId, ctrl.nodeId);
    } else {
      this.coalescer.flush(sessionId, ctrl.nodeId);
    }
    const existing = ctrl.sessionStreams.get(sessionId);
    if (existing) {
      ctrl.sessionStreams.delete(sessionId);
      safeCancelStream(existing.stream);
    }
  }

  private nextSessionReconnectDelayMs(
    ctrl: PerNodeStreamController,
    sessionId: string,
    delays: readonly number[],
  ): number {
    const step = ctrl.sessionReconnectStep.get(sessionId) ?? 0;
    ctrl.sessionReconnectStep.set(sessionId, step + 1);
    return delays[Math.min(step, delays.length - 1)];
  }

  private openSessionWatchStream(
    ctrl: PerNodeStreamController,
    sessionId: string,
    afterSeq: string | number,
    isRecovery: boolean,
    preserveCoalescerSeq: boolean,
  ): void {
    const conn = this.pool.require('SessionService', ctrl.nodeId);
    this.detachSessionStream(ctrl, sessionId, !preserveCoalescerSeq);

    const initialSeq = BigInt(afterSeq || 0);
    ctrl.sessionLastSeqs.set(sessionId, initialSeq);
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
    ctrl.sessionStreams.set(sessionId, entry);

    stream.on('data', (frame: SessionServerFrame__Output) => {
      if (ctrl.sessionStreams.get(sessionId) !== entry) {
        return;
      }
      if (!entry.receivedData) {
        entry.receivedData = true;
        ctrl.sessionReconnectStep.delete(sessionId);
      }
      const seqNum = BigInt(frame.seq || '0');
      if (seqNum > entry.lastSeq) {
        entry.lastSeq = seqNum;
        ctrl.sessionLastSeqs.set(sessionId, seqNum);
      }

      const taggedFrame: WithNodeId<SessionServerFrame__Output> = {
        ...frame,
        nodeId: entry.nodeId,
      };
      this.coalescer.push(taggedFrame);

      if (frame.event === 'streamGap' && frame.streamGap) {
        logMainWarn('stream-hub', 'Session stream gap detected, starting snapshot recovery', {
          sessionId,
          nodeId: entry.nodeId,
          lastSeq: entry.lastSeq.toString(),
        });
        this.beginStreamGapRecovery(ctrl, sessionId);
      }
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      if (ctrl.sessionStreams.get(sessionId) !== entry) {
        return;
      }
      this.coalescer.flush(sessionId, entry.nodeId);
      if (
        err.code === grpc.status.RESOURCE_EXHAUSTED &&
        ctrl.gapRecoveryBySession.has(sessionId)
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
          nodeId: entry.nodeId,
          stream: 'session',
          key: sessionId,
          error: message,
        });
      }

      const active = ctrl.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        ctrl.sessionStreams.delete(sessionId);
        if (!ctrl.gapRecoveryBySession.has(sessionId) && this.pool.has(entry.nodeId)) {
          const delayMs = isLifecycleLockAborted
            ? this.nextSessionReconnectDelayMs(ctrl, sessionId, STREAM_GAP_RETRY_DELAYS_MS)
            : entry.isRecovery && !entry.receivedData
              ? this.nextSessionReconnectDelayMs(ctrl, sessionId, QUICK_RECONNECT_RETRY_DELAYS_MS)
              : 0;
          this.beginStreamGapRecovery(ctrl, sessionId, 'reconnect', delayMs);
        }
      }
    });

    stream.on('end', () => {
      if (ctrl.sessionStreams.get(sessionId) !== entry) {
        return;
      }
      this.coalescer.flush(sessionId, entry.nodeId);
      const active = ctrl.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        ctrl.sessionStreams.delete(sessionId);
        logMainWarn('stream-hub', 'Session watch stream ended unexpectedly, scheduling recovery', {
          sessionId,
          nodeId: entry.nodeId,
          lastSeq: entry.lastSeq.toString(),
          isRecovery: entry.isRecovery,
          receivedData: entry.receivedData,
        });
        if (!ctrl.gapRecoveryBySession.has(sessionId) && this.pool.has(entry.nodeId)) {
          const delayMs =
            entry.isRecovery && !entry.receivedData
              ? this.nextSessionReconnectDelayMs(ctrl, sessionId, QUICK_RECONNECT_RETRY_DELAYS_MS)
              : 0;
          this.beginStreamGapRecovery(ctrl, sessionId, 'reconnect', delayMs);
        }
      }
    });
  }

  private cancelBackgroundStreamOnly(ctrl: PerNodeStreamController, taskId: string): void {
    const timer = ctrl.backgroundRetryTimers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      ctrl.backgroundRetryTimers.delete(taskId);
    }
    const existing = ctrl.backgroundStreams.get(taskId);
    if (existing) {
      ctrl.backgroundStreams.delete(taskId);
      safeCancelStream(existing);
    }
  }

  private cancelGapRecovery(ctrl: PerNodeStreamController, sessionId: string): void {
    const state = ctrl.gapRecoveryBySession.get(sessionId);
    if (state?.retryTimer) {
      clearTimeout(state.retryTimer);
    }
    ctrl.gapRecoveryBySession.delete(sessionId);
  }

  private beginStreamGapRecovery(
    ctrl: PerNodeStreamController,
    sessionId: string,
    reason: 'stream_gap' | 'reconnect' = 'stream_gap',
    initialDelayMs = 0,
  ): void {
    this.cancelGapRecovery(ctrl, sessionId);
    const generation = ++this.gapRecoverySeq;
    const state: GapRecoveryState = { generation, retryTimer: null };
    ctrl.gapRecoveryBySession.set(sessionId, state);
    if (initialDelayMs > 0) {
      state.retryTimer = setTimeout(() => {
        const current = ctrl.gapRecoveryBySession.get(sessionId);
        if (!current || current.generation !== generation) return;
        current.retryTimer = null;
        void this.recoverSessionFromStreamGap(ctrl, sessionId, generation, 0, reason);
      }, initialDelayMs);
      return;
    }
    void this.recoverSessionFromStreamGap(ctrl, sessionId, generation, 0, reason);
  }

  private async recoverSessionFromStreamGap(
    ctrl: PerNodeStreamController,
    sessionId: string,
    generation: number,
    attempt: number,
    reason: 'stream_gap' | 'reconnect' = 'stream_gap',
  ): Promise<void> {
    const nodeId = ctrl.nodeId;
    const current = ctrl.gapRecoveryBySession.get(sessionId);
    if (!current || current.generation !== generation || !this.pool.has(nodeId)) {
      return;
    }
    try {
      const snapshot = await this.fetchSessionSnapshot(sessionId, 200, nodeId);
      const latest = ctrl.gapRecoveryBySession.get(sessionId);
      if (!latest || latest.generation !== generation || !this.pool.has(nodeId)) {
        return;
      }
      this.cancelGapRecovery(ctrl, sessionId);
      const payload: WithNodeId<SessionSnapshotRefreshEvent> = {
        nodeId,
        sessionId,
        snapshot,
        reason,
      };
      this.emit('sessionSnapshotRefresh', payload);
      if (Number(snapshot.session?.archivedUnixMs ?? 0) > 0) {
        ctrl.sessionReconnectStep.delete(sessionId);
        return;
      }
      if (this.pool.has(nodeId)) {
        this.coalescer.resetSessionSeq(nodeId, sessionId);
        this.openSessionWatchStream(ctrl, sessionId, snapshot.latestSeq || '0', true, false);
      }
    } catch (err) {
      const latest = ctrl.gapRecoveryBySession.get(sessionId);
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
          const state = ctrl.gapRecoveryBySession.get(sessionId);
          if (!state || state.generation !== generation) return;
          state.retryTimer = null;
          void this.recoverSessionFromStreamGap(ctrl, sessionId, generation, attempt + 1, reason);
        }, delayMs);
        return;
      }
      this.cancelGapRecovery(ctrl, sessionId);
      this.emit('streamError', {
        nodeId,
        stream: 'session',
        key: sessionId,
        error: `Stream recovery (${reason}) failed after ${attempt + 1} attempts: ${errMessage}`,
      });
    }
  }
}

function isFatalNoticeStreamError(err: grpc.ServiceError, message: string): boolean {
  if (
    err.code === grpc.status.UNAUTHENTICATED ||
    err.code === grpc.status.PERMISSION_DENIED
  ) {
    return true;
  }
  return /cert(?:ificate)?[\s_-]*fingerprint|fingerprint[\s_-]*mismatch|tls[\s_-]*pin|tofu[\s_-]*mismatch|pubkey[\s_-]*mismatch|public[\s_-]*key[\s_-]*mismatch/i.test(
    message,
  );
}

function safeCancelStream(stream: {
  removeAllListeners?: () => unknown;
  on?: (ev: string, fn: () => void) => unknown;
  cancel: () => void;
}): void {
  try {
    stream.removeAllListeners?.();
    stream.on?.('error', () => {});
    stream.cancel();
  } catch {
    // 忽略主动取消流时可能出现的并发关闭异常
  }
}
