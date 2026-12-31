/**
 * `[Renderer]` 纯 Web 适配器的流式订阅管理、Connect 流消费与微批帧分发中心。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部流管理模块（`@internal`），统一管理：
 * - 5 类渲染层事件监听器集合与幂等注销函数；
 * - 会话与后台流订阅的 `AbortController` 生命周期映射；
 * - 内置 16–32ms / 64KB {@link RendererStreamBatcher} 节流合并；
 * - 基于 `fetch` 可读流的 `WatchSession` NDJSON 增量帧消费循环。
 */

import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import {
  DEFAULT_TASK_MANAGER_INTERVAL_MS,
  normalizeApprovalExecution,
  normalizeBackgroundTaskSummary,
  normalizeContinuationMarkerProto,
  normalizeContinuationOperationProto,
  normalizeContinuationSummaryFrame,
  normalizeContextWindowMetrics,
  normalizeCreateSessionStreamFrame,
  normalizeExternalSubagentSnapshot,
  normalizeDeliveryQueue,
  normalizeExternalSubagentSnapshots,
  normalizeHarnessCapabilities,
  normalizeInstallHarnessResponse,
  normalizePendingApproval,
  normalizePlanUpdatedEvent,
  normalizePluginToolProgressCallback,
  normalizeQuickShellUpdatedEvent,
  normalizeRuntimeMonitorSnapshot,
  normalizeSessionConfigOptions,
  normalizeSessionEditDiff,
  normalizeSessionPlanSnapshots,
  normalizeSessionRuntimeState,
  normalizeSessionSummary,
  normalizeSessionUsageMetrics,
  normalizeSlashCommands,
  normalizeStartHarnessAuthResponse,
  normalizeTaskScope,
  normalizeTaskStatus,
  normalizeTempCloneProgressNotice,
  normalizeToolInvocationMeta,
  normalizeWorktreeDiscoveredNotice,
  parseConnectJsonErrorDetails,
  serializeStructuredIpcError,
  toWireProjectMountSpec,
  type ArtifactEventFrameDto,
  type CallbackFrame__Output,
  type ConnectionState,
  type ContinuationSummaryStreamEnvelope,
  type CreateSessionInput,
  type CreateSessionStreamEnvelope,
  type ErrorWithStructuredInfo,
  type GenerateContinuationSummaryInput,
  type GetSessionSnapshotResponse__Output,
  type InstallHarnessInput,
  type InstallHarnessStreamEnvelope,
  type NoticeFrame__Output,
  type RuntimeMonitorSnapshotDto,
  type SerializedBackgroundFrame,
  type SessionServerFrame__Output,
  type SessionSnapshotRefreshEvent,
  type StartHarnessAuthInput,
  type StartHarnessAuthStreamEnvelope,
  type StreamErrorEvent,
  type WithNodeId,
} from '@shared/types/index';
import {
  createRendererStreamBatcher,
  type BatchableSessionFrame,
  type RendererStreamBatcher,
} from '@/entities/timeline/batcher';
import { getRuntimeProfile } from '../runtime';
import { consumeArtifactEventsStream } from './artifact-rpc';
import { consumeBackgroundStream } from './background-stream';
import {
  buildConnectBaseHeaders,
  getEndpointHostCacheKey,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';

// ==============================
// 导出 Web 节点保活看门狗常量与事件类型（design/0094）
// ==============================

/** 纯 Web SPA `WatchNotices` 软看门狗超时（22 秒：15s 心跳 + 7s 抖动余量）。 */
export const WEB_NOTICE_WATCHDOG_SOFT_MS = 22_000;
/** 旧版 25s Daemon 自适应软看门狗超时（32 秒）。 */
export const WEB_NOTICE_WATCHDOG_LEGACY_SOFT_MS = 32_000;
/** 纯 Web SPA `WatchNotices` 硬超时（35 秒）。 */
export const WEB_NOTICE_WATCHDOG_HARD_MS = 35_000;
/** 旧版 25s Daemon 自适应硬超时（45 秒）。 */
export const WEB_NOTICE_WATCHDOG_LEGACY_HARD_MS = 45_000;
/** 旧版 25s Daemon 心跳间隔自适应判定下界（22 秒）。 */
export const WEB_LEGACY_HEARTBEAT_INTERVAL_MIN_MS = 22_000;
/** 旧版 25s Daemon 心跳间隔自适应判定上界（35 秒）。 */
export const WEB_LEGACY_HEARTBEAT_INTERVAL_MAX_MS = 35_000;

/**
 * 纯 Web 端按 `nodeId` 发射的同构节点保活遥测事件（与主进程 `NodeNoticeLivenessEvent` 对齐）。
 *
 * @internal
 */
export type WebNodeNoticeLivenessEvent =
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
      readonly httpStatus?: number;
      readonly error: string;
      readonly fatal: boolean;
    };

// ==============================
// 内部流管理中心类（@internal）
// ==============================

interface NodeNoticeStreamState {
  controller: AbortController | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
  watchdogStage: 'soft' | 'hard' | null;
  rearmWatchdog: (() => void) | null;
  reconnectGen: number;
  active: boolean;
  lastHeartbeatFrameAtMs: number | null;
  lastLivenessConfirmedAtMs: number | null;
  adaptiveSoftMs: number;
  adaptiveHardMs: number;
  lastNoticeId: string;
  lastNoticeDaemonEpoch: string;
}

interface NodeCallbackStreamState {
  controller: AbortController | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectGen: number;
}

interface NodeArtifactStreamState {
  controller: AbortController | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectGen: number;
}

const DEFAULT_NODE_BUCKET = '__default__';

function resolveStreamNodeId(explicit?: string, endpoint?: ConnectEndpointConfig): string | undefined {
  const clean = explicit?.trim() || endpoint?.nodeId?.trim() || '';
  return clean || undefined;
}

function toNodeBucketKey(nodeId?: string): string {
  return nodeId?.trim() || DEFAULT_NODE_BUCKET;
}

function makeScopedEntityKey(nodeId: string | undefined, entityId: string): string {
  return `${toNodeBucketKey(nodeId)}::${entityId}`;
}

/**
 * 封装纯 Web 运行时所有推流订阅、中止控制器与按 `(nodeId, sessionId)` 隔离微批合并器的内部协调器。
 *
 * @internal
 */
export class WebStreamHub {
  private readonly streamBatchWindowMs: number;
  private readonly connectionListeners = new Set<(state: ConnectionState) => void>();
  private readonly noticeListeners = new Set<(frame: WithNodeId<NoticeFrame__Output>) => void>();
  private readonly sessionFrameListeners = new Set<
    (frame: WithNodeId<SessionServerFrame__Output>) => void
  >();
  private readonly bootstrapFrameListeners = new Set<
    (envelope: CreateSessionStreamEnvelope) => void
  >();
  private readonly harnessInstallFrameListeners = new Set<
    (envelope: InstallHarnessStreamEnvelope) => void
  >();
  private readonly harnessAuthFrameListeners = new Set<
    (envelope: StartHarnessAuthStreamEnvelope) => void
  >();
  private readonly continuationSummaryFrameListeners = new Set<
    (envelope: ContinuationSummaryStreamEnvelope) => void
  >();
  private readonly snapshotRefreshListeners = new Set<
    (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void
  >();
  private readonly backgroundFrameListeners = new Set<
    (frame: WithNodeId<SerializedBackgroundFrame>) => void
  >();
  private readonly streamErrorListeners = new Set<(info: WithNodeId<StreamErrorEvent>) => void>();

  private readonly sessionStreams = new Map<
    string,
    { nodeId?: string; sessionId: string; controller: AbortController }
  >();
  private readonly sessionBatchers = new Map<
    string,
    { nodeId?: string; batcher: RendererStreamBatcher }
  >();
  private readonly bootstrapStreams = new Map<
    string,
    { nodeId?: string; controller: AbortController }
  >();
  private readonly harnessInstallStreams = new Map<
    string,
    { nodeId?: string; controller: AbortController }
  >();
  private readonly harnessAuthStreams = new Map<
    string,
    { nodeId?: string; controller: AbortController }
  >();
  private readonly continuationSummaryStreams = new Map<
    string,
    { nodeId?: string; controller: AbortController }
  >();
  private readonly backgroundStreams = new Map<
    string,
    { nodeId?: string; taskId: string; controller: AbortController }
  >();
  private readonly runtimeMonitorStreams = new Map<
    string,
    { nodeId?: string; controller: AbortController }
  >();
  private runtimeMonitorStreamSeq = 0;
  private readonly backgroundOffsets = new Map<string, string>();
  private readonly backgroundRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly backgroundReconnectSteps = new Map<string, number>();
  private readonly sessionRecoveryBySession = new Map<
    string,
    { nodeId?: string; generation: number; retryTimer: ReturnType<typeof setTimeout> | null }
  >();
  // 跨重建流保留连续退避步数，仅在新流真正收到首帧或显式取消订阅时清零（BUG 0165）。
  private readonly sessionReconnectStep = new Map<string, number>();
  private sessionRecoverySeq = 0;
  private sessionSnapshotFetcher:
    | ((sessionId: string, nodeId?: string) => Promise<GetSessionSnapshotResponse__Output>)
    | null = null;
  private readonly noticeStreamsByNode = new Map<string, NodeNoticeStreamState>();
  private readonly callbackListeners = new Set<(frame: WithNodeId<CallbackFrame__Output>) => void>();
  private readonly callbackStreamsByNode = new Map<string, NodeCallbackStreamState>();
  private readonly callbackUnsupportedHostKeys = new Set<string>();
  private readonly artifactEventListeners = new Set<
    (frame: WithNodeId<ArtifactEventFrameDto>) => void
  >();
  private readonly artifactStreamsByNode = new Map<string, NodeArtifactStreamState>();
  private readonly artifactUnsupportedHostKeys = new Set<string>();
  private internalNoticeObserver: ((frame: WithNodeId<NoticeFrame__Output>) => void) | null = null;
  private nodeLivenessObserver: ((event: WebNodeNoticeLivenessEvent) => void) | null = null;
  private nodeAlivePredicate: ((nodeId: string) => boolean) | null = null;
  private visibilityWatchdogPaused = false;
  private readonly nowFn: () => number;

  /**
   * 构造流管理中心并配置 16–32ms / 64KB 微批合并窗口。
   *
   * @param streamBatchWindowMs - 可选微批时间窗（毫秒，默认 `20`）
   * @param now - 可选时钟函数（供单元测试与保活看门狗对齐）
   */
  constructor(streamBatchWindowMs = 20, now?: () => number) {
    this.streamBatchWindowMs = streamBatchWindowMs;
    this.nowFn = now ?? (() => Date.now());
  }

  private getOrCreateSessionBatcher(
    sessionId: string,
    nodeId?: string,
  ): RendererStreamBatcher {
    const key = makeScopedEntityKey(nodeId, sessionId);
    const existing = this.sessionBatchers.get(key);
    if (existing) {
      return existing.batcher;
    }
    const batcher = createRendererStreamBatcher({
      windowMs: this.streamBatchWindowMs,
      onFlush: (frames) => {
        const fallbackNodeId = nodeId?.trim() || 'default';
        for (const frame of frames) {
          const tagged: WithNodeId<SessionServerFrame__Output> =
            typeof frame.nodeId === 'string' && frame.nodeId.trim()
              ? (frame as WithNodeId<SessionServerFrame__Output>)
              : { ...frame, nodeId: fallbackNodeId };
          for (const listener of this.sessionFrameListeners) {
            listener(tagged);
          }
        }
      },
    });
    this.sessionBatchers.set(key, { nodeId, batcher });
    return batcher;
  }

  private getOrCreateNoticeState(nodeId?: string): NodeNoticeStreamState {
    const bucket = toNodeBucketKey(nodeId);
    let state = this.noticeStreamsByNode.get(bucket);
    if (!state) {
      state = {
        controller: null,
        reconnectTimer: null,
        watchdogTimer: null,
        watchdogStage: null,
        rearmWatchdog: null,
        reconnectGen: 0,
        active: false,
        lastHeartbeatFrameAtMs: null,
        lastLivenessConfirmedAtMs: null,
        adaptiveSoftMs: WEB_NOTICE_WATCHDOG_SOFT_MS,
        adaptiveHardMs: WEB_NOTICE_WATCHDOG_HARD_MS,
        lastNoticeId: '0',
        lastNoticeDaemonEpoch: '',
      };
      this.noticeStreamsByNode.set(bucket, state);
    }
    return state;
  }

  private clearNoticeWatchdog(state: NodeNoticeStreamState): void {
    if (state.watchdogTimer !== null) {
      clearTimeout(state.watchdogTimer);
      state.watchdogTimer = null;
    }
    state.watchdogStage = null;
  }

  private getOrCreateCallbackState(nodeId?: string): NodeCallbackStreamState {
    const bucket = toNodeBucketKey(nodeId);
    let state = this.callbackStreamsByNode.get(bucket);
    if (!state) {
      state = {
        controller: null,
        reconnectTimer: null,
        reconnectGen: 0,
      };
      this.callbackStreamsByNode.set(bucket, state);
    }
    return state;
  }

  private getOrCreateArtifactState(nodeId?: string): NodeArtifactStreamState {
    const bucket = toNodeBucketKey(nodeId);
    let state = this.artifactStreamsByNode.get(bucket);
    if (!state) {
      state = {
        controller: null,
        reconnectTimer: null,
        reconnectGen: 0,
      };
      this.artifactStreamsByNode.set(bucket, state);
    }
    return state;
  }

  /** 向所有已注册的连接状态监听器广播最新状态。 */
  emitConnectionState(next: ConnectionState): void {
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }

  /** 设置内部通知观察者（不计入外部监听器计数，用于更新桥接等内部子系统消费归一化公告帧）。 */
  setInternalNoticeObserver(
    observer: ((frame: WithNodeId<NoticeFrame__Output>) => void) | null,
  ): void {
    this.internalNoticeObserver = observer;
  }

  /** 注册节点级保活看门狗事件观察者（供 `WebConnectAdapter` 驱动节点重连状态机，`design/0094`）。 */
  setNodeLivenessObserver(
    observer: ((event: WebNodeNoticeLivenessEvent) => void) | null,
  ): void {
    this.nodeLivenessObserver = observer;
  }

  /** 注册节点槽位存活判定回调（替代 `noticeListeners.size > 0` 作为 `WatchNotices` 保活重连门控）。 */
  setNodeAlivePredicate(predicate: ((nodeId: string) => boolean) | null): void {
    this.nodeAlivePredicate = predicate;
  }

  /** 查询指定节点当前是否已启动 `WatchNotices` 保活流或重连调度。 */
  isWatchingNotices(nodeId?: string): boolean {
    const state = this.noticeStreamsByNode.get(toNodeBucketKey(nodeId));
    return Boolean(state && state.active && (state.controller !== null || state.reconnectTimer !== null));
  }

  /**
   * 主动 `Handshake(5s)` 探活成功后确认保活并重装看门狗，**绝不覆写 `lastHeartbeatFrameAtMs`**
   * （确保旧版 25s Daemon 的 32s 自适应升档不被阻断）。
   */
  confirmNodeLivenessProbe(nodeId: string, gen?: number): boolean {
    const state = this.noticeStreamsByNode.get(toNodeBucketKey(nodeId));
    if (!state || !state.active || !state.controller) {
      return false;
    }
    if (gen !== undefined && state.reconnectGen !== gen) {
      return false;
    }
    state.lastLivenessConfirmedAtMs = this.nowFn();
    state.rearmWatchdog?.();
    return true;
  }

  /**
   * 响应浏览器标签页可见性变化：后台隐藏时暂缓纯计时器看门狗防节流误杀，恢复可见后重装看门狗。
   */
  setVisibilityWatchdogPaused(paused: boolean): void {
    this.visibilityWatchdogPaused = paused;
    for (const state of this.noticeStreamsByNode.values()) {
      if (paused) {
        this.clearNoticeWatchdog(state);
      } else if (state.active && state.controller) {
        state.rearmWatchdog?.();
      }
    }
  }

  /** 当节点重启恢复且 `daemon_epoch` 变更时，对指定节点所有正在观察的会话触发快照自愈校准。 */
  refreshNodeSessionSnapshots(nodeId: string, endpoint: ConnectEndpointConfig): void {
    const target = nodeId.trim();
    if (!target || !endpoint.baseUrl) return;
    const sessionIds = new Set<string>();
    for (const entry of this.sessionStreams.values()) {
      if (entry.nodeId === target) {
        sessionIds.add(entry.sessionId);
      }
    }
    for (const [scopedKey, rec] of this.sessionRecoveryBySession.entries()) {
      if (rec.nodeId === target) {
        const sep = scopedKey.indexOf('::');
        if (sep >= 0) sessionIds.add(scopedKey.slice(sep + 2));
      }
    }
    for (const sessionId of sessionIds) {
      this.beginSessionRecovery(sessionId, endpoint, 'reconnect', 0, target);
    }
  }

  /** 设置会话快照拉取器（供 Web `streamGap`/断流/解析异常自愈闭环复用，BUG 0109）。 */
  setSessionSnapshotFetcher(
    fetcher:
      | ((sessionId: string, nodeId?: string) => Promise<GetSessionSnapshotResponse__Output>)
      | null,
  ): void {
    this.sessionSnapshotFetcher = fetcher;
  }

  /** 将守护进程通知帧归一化并注入来源 `nodeId` 后分发给全部通知监听器。 */
  ingestNoticeFrame(
    raw: NoticeFrame__Output | Record<string, unknown>,
    nodeId?: string,
  ): void {
    const normalized = normalizeNoticeFrame(raw);
    const explicitNodeId =
      nodeId?.trim() ||
      (typeof (raw as { nodeId?: unknown }).nodeId === 'string'
        ? String((raw as { nodeId?: string }).nodeId).trim()
        : '') ||
      undefined;
    const noticeState = this.getOrCreateNoticeState(explicitNodeId);
    const nowMs = this.nowFn();
    if (normalized.noticeId && normalized.noticeId !== '0') {
      try {
        if (BigInt(normalized.noticeId) > BigInt(noticeState.lastNoticeId || '0')) {
          noticeState.lastNoticeId = normalized.noticeId;
        }
      } catch {
        noticeState.lastNoticeId = normalized.noticeId;
      }
    }

    let epochChanged = false;
    let observedHeartbeatIntervalMs: number | undefined;
    if (normalized.payload === 'heartbeat') {
      // 物理分离：仅收到真实 NoticeHeartbeat 帧时测算相邻心跳间隔，支持旧版 25s Daemon 自适应至 32s/45s
      if (noticeState.lastHeartbeatFrameAtMs !== null) {
        const interval = nowMs - noticeState.lastHeartbeatFrameAtMs;
        if (interval > 0) {
          observedHeartbeatIntervalMs = interval;
        }
        if (
          interval >= WEB_LEGACY_HEARTBEAT_INTERVAL_MIN_MS &&
          interval <= WEB_LEGACY_HEARTBEAT_INTERVAL_MAX_MS
        ) {
          noticeState.adaptiveSoftMs = WEB_NOTICE_WATCHDOG_LEGACY_SOFT_MS;
          noticeState.adaptiveHardMs = WEB_NOTICE_WATCHDOG_LEGACY_HARD_MS;
        }
      }
      noticeState.lastHeartbeatFrameAtMs = nowMs;
      if (normalized.heartbeat?.daemonEpoch) {
        const incomingEpoch = normalized.heartbeat.daemonEpoch;
        if (noticeState.lastNoticeDaemonEpoch && noticeState.lastNoticeDaemonEpoch !== incomingEpoch) {
          epochChanged = true;
        }
        noticeState.lastNoticeDaemonEpoch = incomingEpoch;
      }
    }

    noticeState.lastLivenessConfirmedAtMs = nowMs;
    if (noticeState.active && noticeState.controller) {
      noticeState.rearmWatchdog?.();
    }

    const effectiveNodeKey = explicitNodeId || 'default';
    this.nodeLivenessObserver?.({
      nodeId: effectiveNodeKey,
      kind: 'alive',
      receivedAtUnixMs: nowMs,
      daemonEpoch: noticeState.lastNoticeDaemonEpoch,
      epochChanged,
      ...(observedHeartbeatIntervalMs !== undefined ? { observedHeartbeatIntervalMs } : {}),
    });

    const tagged: WithNodeId<NoticeFrame__Output> = {
      ...normalized,
      nodeId: effectiveNodeKey,
    };
    this.internalNoticeObserver?.(tagged);
    for (const listener of this.noticeListeners) {
      listener(tagged);
    }
  }

  /** 启动或重启指定节点的全局通知保活流订阅（`NoticeService/WatchNotices`，由节点槽位驱动，不再受 `noticeListeners.size` 门控，`design/0094`）。 */
  startWatchNotices(
    endpoint: ConnectEndpointConfig,
    afterNoticeId: string | number = 0,
    attempt = 0,
    nodeId?: string,
  ): void {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    this.stopWatchNotices(effectiveNodeId);
    if (!endpoint.baseUrl) return;
    const state = this.getOrCreateNoticeState(effectiveNodeId);
    const gen = ++state.reconnectGen;
    state.active = true;
    const controller = new AbortController();
    state.controller = controller;
    const streamStartedAtMs = this.nowFn();
    state.lastLivenessConfirmedAtMs = streamStartedAtMs;
    const effectiveAfter =
      String(afterNoticeId || '0') !== '0' ? String(afterNoticeId) : state.lastNoticeId || '0';
    const nodeKey = effectiveNodeId || 'default';

    const canContinueKeepalive = (): boolean => {
      if (!state.active || state.reconnectGen !== gen || !endpoint.baseUrl) {
        return false;
      }
      if (this.nodeAlivePredicate && effectiveNodeId) {
        return this.nodeAlivePredicate(effectiveNodeId);
      }
      return true;
    };

    const scheduleReconnect = (retryStep: number) => {
      if (!canContinueKeepalive() || state.reconnectTimer !== null) return;
      const delays = [500, 1_000, 2_000, 4_000, 8_000];
      const delayMs = delays[Math.min(retryStep, delays.length - 1)]!;
      state.reconnectTimer = setTimeout(() => {
        state.reconnectTimer = null;
        if (!canContinueKeepalive()) return;
        this.startWatchNotices(endpoint, state.lastNoticeId || '0', retryStep + 1, effectiveNodeId);
      }, delayMs);
    };

    const armWatchdog = () => {
      this.clearNoticeWatchdog(state);
      if (
        this.visibilityWatchdogPaused ||
        !state.active ||
        state.reconnectGen !== gen ||
        state.controller !== controller ||
        controller.signal.aborted
      ) {
        return;
      }
      state.watchdogStage = 'soft';
      const softDelayMs = state.adaptiveSoftMs;
      state.watchdogTimer = setTimeout(() => {
        state.watchdogTimer = null;
        if (
          this.visibilityWatchdogPaused ||
          !state.active ||
          state.reconnectGen !== gen ||
          state.controller !== controller ||
          controller.signal.aborted
        ) {
          state.watchdogStage = null;
          return;
        }
        const silenceMs = Math.max(
          0,
          this.nowFn() - (state.lastLivenessConfirmedAtMs ?? streamStartedAtMs),
        );
        const hardRemainMs = Math.max(1, state.adaptiveHardMs - state.adaptiveSoftMs);
        state.watchdogStage = 'hard';
        state.watchdogTimer = setTimeout(() => {
          state.watchdogTimer = null;
          state.watchdogStage = null;
          if (
            this.visibilityWatchdogPaused ||
            !state.active ||
            state.reconnectGen !== gen ||
            state.controller !== controller ||
            controller.signal.aborted
          ) {
            return;
          }
          state.controller = null;
          state.rearmWatchdog = null;
          controller.abort();
          this.nodeLivenessObserver?.({
            nodeId: nodeKey,
            kind: 'stream_dropped',
            attempt: attempt + 1,
            error: 'Notice stream keepalive hard timeout',
            fatal: false,
          });
          scheduleReconnect(attempt);
        }, hardRemainMs);

        this.nodeLivenessObserver?.({
          nodeId: nodeKey,
          kind: 'soft_timeout',
          silenceMs,
          gen,
        });
      }, softDelayMs);
    };

    state.rearmWatchdog = armWatchdog;
    armWatchdog();

    void this.consumeNoticeStream(
      effectiveAfter,
      state.lastNoticeDaemonEpoch,
      endpoint,
      controller.signal,
      effectiveNodeId,
    ).then((outcome) => {
      if (state.controller === controller) {
        state.controller = null;
        state.rearmWatchdog = null;
      }
      this.clearNoticeWatchdog(state);
      if (controller.signal.aborted || state.reconnectGen !== gen || !state.active) {
        return;
      }
      const effectiveAttempt = outcome.receivedAnyFrame ? 0 : attempt;
      if (outcome.shouldReconnect || outcome.fatal) {
        this.nodeLivenessObserver?.({
          nodeId: nodeKey,
          kind: 'stream_dropped',
          attempt: effectiveAttempt + 1,
          ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
          error: outcome.error || 'WatchNotices stream ended unexpectedly',
          fatal: outcome.fatal,
        });
      }
      if (!outcome.fatal && outcome.shouldReconnect && canContinueKeepalive()) {
        scheduleReconnect(effectiveAttempt);
      }
    });
  }

  /** 幂等停止指定或全部节点的全局通知流订阅。 */
  stopWatchNotices(nodeId?: string): void {
    if (nodeId !== undefined) {
      const bucket = toNodeBucketKey(nodeId);
      const state = this.noticeStreamsByNode.get(bucket);
      if (!state) return;
      state.reconnectGen += 1;
      state.active = false;
      state.rearmWatchdog = null;
      this.clearNoticeWatchdog(state);
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
      return;
    }
    for (const state of this.noticeStreamsByNode.values()) {
      state.reconnectGen += 1;
      state.active = false;
      state.rearmWatchdog = null;
      this.clearNoticeWatchdog(state);
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
    }
  }

  /** 将守护进程瞬时回调帧归一化并注入 `nodeId` 后分发给全部回调监听器。 */
  ingestCallbackFrame(
    raw: CallbackFrame__Output | Record<string, unknown>,
    nodeId?: string,
  ): void {
    const normalized = normalizeCallbackFrame(raw);
    const explicitNodeId =
      nodeId?.trim() ||
      (typeof (raw as { nodeId?: unknown }).nodeId === 'string'
        ? String((raw as { nodeId?: string }).nodeId).trim()
        : '') ||
      undefined;
    const tagged: WithNodeId<CallbackFrame__Output> = {
      ...normalized,
      nodeId: explicitNodeId || 'default',
    };
    for (const listener of this.callbackListeners) {
      listener(tagged);
    }
  }

  /** 当前是否存在已注册的瞬时回调流监听器。 */
  hasCallbackListeners(): boolean {
    return this.callbackListeners.size > 0;
  }

  /** 注册守护进程瞬时回调帧监听器并返回幂等注销函数。 */
  onCallbackFrame(cb: (frame: WithNodeId<CallbackFrame__Output>) => void): () => void {
    this.callbackListeners.add(cb);
    return () => {
      this.callbackListeners.delete(cb);
      if (this.callbackListeners.size === 0) {
        this.stopSubscribeCallbacks();
      }
    };
  }

  /** 启动或重启指定节点的守护进程瞬时回调流订阅（`CallbackService/SubscribeCallbacks`）。 */
  startSubscribeCallbacks(
    endpoint: ConnectEndpointConfig,
    attempt = 0,
    nodeId?: string,
  ): void {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    this.stopSubscribeCallbacks(effectiveNodeId);
    if (!endpoint.baseUrl) return;
    const hostKey = getEndpointHostCacheKey(
      effectiveNodeId ? { ...endpoint, nodeId: effectiveNodeId } : endpoint,
    );
    if (hostKey && this.callbackUnsupportedHostKeys.has(hostKey)) return;
    const state = this.getOrCreateCallbackState(effectiveNodeId);
    const gen = ++state.reconnectGen;
    const controller = new AbortController();
    state.controller = controller;
    void this.consumeCallbackStream(endpoint, controller.signal, effectiveNodeId).then((outcome) => {
      if (state.controller === controller) {
        state.controller = null;
      }
      if (outcome === 'unimplemented') {
        if (hostKey) this.callbackUnsupportedHostKeys.add(hostKey);
        return;
      }
      if (
        outcome === 'reconnect' &&
        !controller.signal.aborted &&
        state.reconnectGen === gen &&
        this.callbackListeners.size > 0 &&
        endpoint.baseUrl
      ) {
        const delays = [500, 1_000, 2_000, 4_000, 8_000];
        const delayMs = delays[Math.min(attempt, delays.length - 1)];
        state.reconnectTimer = setTimeout(() => {
          state.reconnectTimer = null;
          if (state.reconnectGen !== gen || this.callbackListeners.size === 0) return;
          this.startSubscribeCallbacks(endpoint, attempt + 1, effectiveNodeId);
        }, delayMs);
      }
    });
  }

  /** 幂等停止指定或全部节点的瞬时回调流订阅。 */
  stopSubscribeCallbacks(nodeId?: string): void {
    if (nodeId !== undefined) {
      const bucket = toNodeBucketKey(nodeId);
      const state = this.callbackStreamsByNode.get(bucket);
      if (!state) return;
      state.reconnectGen += 1;
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
      return;
    }
    for (const state of this.callbackStreamsByNode.values()) {
      state.reconnectGen += 1;
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
    }
  }

  /** 注册产物实时事件流监听器并返回幂等注销函数。 */
  onArtifactEvent(cb: (frame: WithNodeId<ArtifactEventFrameDto>) => void): () => void {
    this.artifactEventListeners.add(cb);
    return () => {
      this.artifactEventListeners.delete(cb);
    };
  }

  /** 启动或重启指定节点的 `ArtifactService/WatchArtifactEvents` 实时事件流订阅。 */
  startWatchArtifactEvents(
    req: { projectId?: string; sessionId?: string; artifactId?: string } | undefined,
    endpoint: ConnectEndpointConfig,
    attempt = 0,
    nodeId?: string,
  ): { watching: boolean } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    this.stopWatchArtifactEvents(effectiveNodeId);
    if (!endpoint.baseUrl) return { watching: false };
    const hostKey = getEndpointHostCacheKey(
      effectiveNodeId ? { ...endpoint, nodeId: effectiveNodeId } : endpoint,
    );
    if (hostKey && this.artifactUnsupportedHostKeys.has(hostKey)) {
      return { watching: false };
    }
    const state = this.getOrCreateArtifactState(effectiveNodeId);
    const gen = ++state.reconnectGen;
    const controller = new AbortController();
    state.controller = controller;

    void consumeArtifactEventsStream(
      req,
      endpoint,
      controller.signal,
      (frame) => {
        if (controller.signal.aborted) return;
        const tagged: WithNodeId<ArtifactEventFrameDto> = {
          ...frame,
          nodeId: effectiveNodeId || 'default',
        };
        for (const listener of this.artifactEventListeners) {
          listener(tagged);
        }
      },
      effectiveNodeId,
    ).then((outcome) => {
      if (state.controller === controller) {
        state.controller = null;
      }
      if (outcome === 'unimplemented') {
        if (hostKey) this.artifactUnsupportedHostKeys.add(hostKey);
        return;
      }
      if (
        outcome === 'reconnect' &&
        !controller.signal.aborted &&
        state.reconnectGen === gen &&
        endpoint.baseUrl
      ) {
        const delays = [500, 1_000, 2_000, 4_000, 8_000];
        const delayMs = delays[Math.min(attempt, delays.length - 1)]!;
        state.reconnectTimer = setTimeout(() => {
          state.reconnectTimer = null;
          if (state.reconnectGen !== gen) return;
          this.startWatchArtifactEvents(req, endpoint, attempt + 1, effectiveNodeId);
        }, delayMs);
      }
    });

    return { watching: true };
  }

  /** 幂等停止指定或全部节点的 `ArtifactService/WatchArtifactEvents` 实时事件流订阅。 */
  stopWatchArtifactEvents(nodeId?: string): void {
    if (nodeId !== undefined) {
      const bucket = toNodeBucketKey(nodeId);
      const state = this.artifactStreamsByNode.get(bucket);
      if (!state) return;
      state.reconnectGen += 1;
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
      return;
    }
    for (const state of this.artifactStreamsByNode.values()) {
      state.reconnectGen += 1;
      if (state.reconnectTimer !== null) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.controller) {
        state.controller.abort();
        state.controller = null;
      }
    }
  }

  /** 将原始会话帧归一化并注入 `nodeId` 后压入按 `${nodeId}::${sessionId}` 隔离的微批合并器。 */
  ingestSessionFrame(frame: BatchableSessionFrame, nodeId?: string): void {
    const normalized = normalizeSessionServerFrame(frame);
    const effectiveNodeId = nodeId?.trim() || frame.nodeId?.trim() || undefined;
    const tagged: BatchableSessionFrame = effectiveNodeId
      ? { ...normalized, nodeId: effectiveNodeId }
      : normalized;
    this.getOrCreateSessionBatcher(tagged.sessionId, effectiveNodeId).push(tagged);
  }

  /** 立即冲刷指定节点（或全部节点）尚未派发的待合并会话增量帧。 */
  flushPendingSessionFrames(nodeId?: string): void {
    const filterNode = nodeId?.trim();
    for (const entry of this.sessionBatchers.values()) {
      if (filterNode && entry.nodeId !== filterNode) continue;
      entry.batcher.flush();
    }
  }

  /**
   * 启动或重启指定节点与会话的服务端流式消费循环；同一 `(nodeId, sessionId)` 会先中止旧流避免重复消费。
   */
  watchSession(
    sessionId: string,
    afterSeq: string | number,
    endpoint: ConnectEndpointConfig,
    nodeId?: string,
  ): { watching: boolean } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, sessionId);
    this.sessionReconnectStep.delete(scopedKey);
    return this.openSessionStream(sessionId, afterSeq, endpoint, false, effectiveNodeId);
  }

  private openSessionStream(
    sessionId: string,
    afterSeq: string | number,
    endpoint: ConnectEndpointConfig,
    isRecovery: boolean,
    nodeId?: string,
  ): { watching: boolean } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, sessionId);
    const existing = this.sessionStreams.get(scopedKey);
    if (existing) existing.controller.abort();

    const controller = new AbortController();
    this.sessionStreams.set(scopedKey, { nodeId: effectiveNodeId, sessionId, controller });

    if (endpoint.baseUrl) {
      void this.consumeSessionStream(
        sessionId,
        String(afterSeq),
        endpoint,
        controller.signal,
        isRecovery,
        effectiveNodeId,
      );
    }

    return { watching: true };
  }

  /** 停止并移除指定会话（可按 `nodeId` 限定）的流订阅控制器、批处理器与挂起恢复定时器。 */
  unwatchSession(sessionId: string, nodeId?: string): void {
    if (nodeId !== undefined) {
      const scopedKey = makeScopedEntityKey(nodeId, sessionId);
      this.sessionReconnectStep.delete(scopedKey);
      this.cancelSessionRecovery(scopedKey);
      const entry = this.sessionStreams.get(scopedKey);
      if (entry) {
        entry.controller.abort();
        this.sessionStreams.delete(scopedKey);
      }
      const batchEntry = this.sessionBatchers.get(scopedKey);
      if (batchEntry) {
        batchEntry.batcher.flush();
        batchEntry.batcher.dispose();
        this.sessionBatchers.delete(scopedKey);
      }
      return;
    }

    for (const [scopedKey, entry] of Array.from(this.sessionStreams.entries())) {
      if (entry.sessionId === sessionId) {
        this.sessionReconnectStep.delete(scopedKey);
        this.cancelSessionRecovery(scopedKey);
        entry.controller.abort();
        this.sessionStreams.delete(scopedKey);
        const batchEntry = this.sessionBatchers.get(scopedKey);
        if (batchEntry) {
          batchEntry.batcher.flush();
          batchEntry.batcher.dispose();
          this.sessionBatchers.delete(scopedKey);
        }
      }
    }
  }

  /** 从指定偏移量开始订阅后台任务，按 `(nodeId, taskId)` 独立隔离；瞬时断流后自动指数退避速愈（BUG 0184）。 */
  watchBackground(
    taskId: string,
    afterOffset: string | number,
    endpoint: ConnectEndpointConfig,
    isRecovery = false,
    nodeId?: string,
  ): { watching: boolean } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, taskId);
    this.cancelBackgroundStreamOnly(scopedKey);
    if (!endpoint.baseUrl) return { watching: false };
    if (!isRecovery) {
      this.backgroundReconnectSteps.delete(scopedKey);
    }
    const resumeOffset = String(afterOffset || 0);
    this.backgroundOffsets.set(scopedKey, resumeOffset);

    const controller = new AbortController();
    this.backgroundStreams.set(scopedKey, { nodeId: effectiveNodeId, taskId, controller });
    let sawError = false;
    void consumeBackgroundStream(
      taskId,
      resumeOffset,
      endpoint,
      controller.signal,
      (frame) => {
        this.backgroundReconnectSteps.delete(scopedKey);
        if (frame.offset) {
          const prev = this.backgroundOffsets.get(scopedKey) ?? '0';
          try {
            if (BigInt(frame.offset) > BigInt(prev)) {
              this.backgroundOffsets.set(scopedKey, frame.offset);
            }
          } catch {
            this.backgroundOffsets.set(scopedKey, frame.offset);
          }
        }
        const tagged: WithNodeId<SerializedBackgroundFrame> = {
          ...frame,
          nodeId: effectiveNodeId || 'default',
        };
        for (const listener of this.backgroundFrameListeners) {
          if (controller.signal.aborted) break;
          listener(tagged);
        }
      },
      (error) => {
        if (controller.signal.aborted) return;
        sawError = true;
        const nonRetryable =
          /\b(not_found|invalid_argument|unauthenticated|permission_denied|failed_precondition)\b/i.test(
            error,
          );
        if (!nonRetryable && endpoint.baseUrl) {
          const delays = [250, 500, 1_000, 2_000, 4_000, 8_000] as const;
          const step = this.backgroundReconnectSteps.get(scopedKey) ?? 0;
          this.backgroundReconnectSteps.set(scopedKey, step + 1);
          const delayMs = delays[Math.min(step, delays.length - 1)];
          const latestOffset = this.backgroundOffsets.get(scopedKey) ?? resumeOffset;
          const timer = setTimeout(() => {
            if (this.backgroundRetryTimers.get(scopedKey) !== timer) {
              return;
            }
            this.backgroundRetryTimers.delete(scopedKey);
            if (!endpoint.baseUrl) {
              return;
            }
            this.watchBackground(taskId, latestOffset, endpoint, true, effectiveNodeId);
          }, delayMs);
          this.backgroundRetryTimers.set(scopedKey, timer);
          return;
        }
        this.backgroundOffsets.delete(scopedKey);
        this.backgroundReconnectSteps.delete(scopedKey);
        this.emitStreamError({
          nodeId: effectiveNodeId || 'default',
          stream: 'background',
          key: taskId,
          error,
        });
      },
      effectiveNodeId,
    ).finally(() => {
      if (this.backgroundStreams.get(scopedKey)?.controller === controller) {
        this.backgroundStreams.delete(scopedKey);
      }
      if (!sawError && !controller.signal.aborted) {
        this.backgroundOffsets.delete(scopedKey);
        this.backgroundReconnectSteps.delete(scopedKey);
      }
    });
    return { watching: true };
  }

  /** 停止并移除指定后台任务（可按 `nodeId` 限定）的流订阅控制器与挂起重连定时器。 */
  unwatchBackground(taskId: string, nodeId?: string): void {
    if (nodeId !== undefined) {
      const scopedKey = makeScopedEntityKey(nodeId, taskId);
      this.cancelBackgroundStreamOnly(scopedKey);
      this.backgroundOffsets.delete(scopedKey);
      this.backgroundReconnectSteps.delete(scopedKey);
      return;
    }
    for (const [scopedKey, entry] of Array.from(this.backgroundStreams.entries())) {
      if (entry.taskId === taskId) {
        this.cancelBackgroundStreamOnly(scopedKey);
        this.backgroundOffsets.delete(scopedKey);
        this.backgroundReconnectSteps.delete(scopedKey);
      }
    }
  }

  private cancelBackgroundStreamOnly(scopedKey: string): void {
    const timer = this.backgroundRetryTimers.get(scopedKey);
    if (timer) {
      clearTimeout(timer);
      this.backgroundRetryTimers.delete(scopedKey);
    }
    const entry = this.backgroundStreams.get(scopedKey);
    if (entry) {
      entry.controller.abort();
      this.backgroundStreams.delete(scopedKey);
    }
  }

  /** 注册连接状态变更监听器并返回幂等注销函数。 */
  onConnectionState(cb: (state: ConnectionState) => void): () => void {
    this.connectionListeners.add(cb);
    return () => {
      this.connectionListeners.delete(cb);
    };
  }

  /** 当前是否存在已注册的全局通知流监听器。 */
  hasNoticeListeners(): boolean {
    return this.noticeListeners.size > 0;
  }

  /** 注册守护进程通知帧监听器并返回幂等注销函数（取消外部订阅不停止节点级保活流）。 */
  onNotice(cb: (frame: WithNodeId<NoticeFrame__Output>) => void): () => void {
    this.noticeListeners.add(cb);
    return () => {
      this.noticeListeners.delete(cb);
    };
  }

  /** 注册会话增量帧监听器并返回幂等注销函数。 */
  onSessionFrame(cb: (frame: WithNodeId<SessionServerFrame__Output>) => void): () => void {
    this.sessionFrameListeners.add(cb);
    return () => {
      this.sessionFrameListeners.delete(cb);
    };
  }

  /** 注册流式冷启动建会事件监听器并返回幂等注销函数。 */
  onSessionBootstrapFrame(cb: (envelope: CreateSessionStreamEnvelope) => void): () => void {
    this.bootstrapFrameListeners.add(cb);
    return () => {
      this.bootstrapFrameListeners.delete(cb);
    };
  }

  /** 发起远端 Connect-Web `SessionService/CreateSessionStream` 冷启动流。 */
  startCreateSessionStream(
    req: CreateSessionInput,
    endpoint: ConnectEndpointConfig,
    clientRequestId?: string,
    nodeId?: string,
  ): { requestId: string } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const requestId =
      clientRequestId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-bs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    this.cancelCreateSessionStream(requestId);

    const controller = new AbortController();
    this.bootstrapStreams.set(requestId, { nodeId: effectiveNodeId, controller });
    void this.consumeBootstrapStream(requestId, req, endpoint, controller.signal).finally(() => {
      if (this.bootstrapStreams.get(requestId)?.controller === controller) {
        this.bootstrapStreams.delete(requestId);
      }
    });
    return { requestId };
  }

  /** 主动中止指定 `requestId` 的流式冷启动建会请求。 */
  cancelCreateSessionStream(requestId: string): void {
    const entry = this.bootstrapStreams.get(requestId);
    if (entry) {
      this.bootstrapStreams.delete(requestId);
      entry.controller.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'cancelled by client',
      });
    }
  }

  /** 注册外部编码助手托管安装进度流监听器。 */
  onHarnessInstallFrame(cb: (envelope: InstallHarnessStreamEnvelope) => void): () => void {
    this.harnessInstallFrameListeners.add(cb);
    return () => {
      this.harnessInstallFrameListeners.delete(cb);
    };
  }

  /** 发起远端 Connect-Web `NodeService/InstallHarness` 托管安装进度流。 */
  startInstallHarnessStream(
    req: InstallHarnessInput,
    endpoint: ConnectEndpointConfig,
    clientRequestId?: string,
    nodeId?: string,
  ): { requestId: string } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const requestId =
      clientRequestId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    this.cancelInstallHarnessStream(requestId);

    const controller = new AbortController();
    this.harnessInstallStreams.set(requestId, { nodeId: effectiveNodeId, controller });
    void this.consumeConnectJsonStream(
      `${endpoint.baseUrl}/verdor.core.v1.NodeService/InstallHarness`,
      {
        providerId: req.providerId,
        forceReinstall: Boolean(req.forceReinstall),
        allowUnverified: Boolean(req.allowUnverified),
      },
      endpoint,
      controller.signal,
      (parsed) => {
        this.emitHarnessInstallEnvelope({
          requestId,
          frame: normalizeInstallHarnessResponse(parsed),
        });
      },
      (doneInfo) => {
        this.emitHarnessInstallEnvelope({ requestId, ...doneInfo });
      },
    ).finally(() => {
      if (this.harnessInstallStreams.get(requestId)?.controller === controller) {
        this.harnessInstallStreams.delete(requestId);
      }
    });
    return { requestId };
  }

  /** 中止指定 `requestId` 的托管安装进度流。 */
  cancelInstallHarnessStream(requestId: string): void {
    const entry = this.harnessInstallStreams.get(requestId);
    if (entry) {
      this.harnessInstallStreams.delete(requestId);
      entry.controller.abort();
      this.emitHarnessInstallEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'cancelled by client',
      });
    }
  }

  /** 注册外部编码助手流式认证监听器。 */
  onHarnessAuthFrame(cb: (envelope: StartHarnessAuthStreamEnvelope) => void): () => void {
    this.harnessAuthFrameListeners.add(cb);
    return () => {
      this.harnessAuthFrameListeners.delete(cb);
    };
  }

  /** 发起远端 Connect-Web `NodeService/StartHarnessAuth` 流式认证。 */
  startHarnessAuthStream(
    req: StartHarnessAuthInput,
    endpoint: ConnectEndpointConfig,
    clientRequestId?: string,
    nodeId?: string,
  ): { requestId: string } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const requestId =
      clientRequestId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-auth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    this.cancelHarnessAuthStream(requestId);

    const controller = new AbortController();
    this.harnessAuthStreams.set(requestId, { nodeId: effectiveNodeId, controller });
    void this.consumeConnectJsonStream(
      `${endpoint.baseUrl}/verdor.core.v1.NodeService/StartHarnessAuth`,
      {
        providerId: req.providerId,
        methodId: req.methodId ?? '',
        ...(req.accountId ? { accountId: req.accountId } : {}),
      },
      endpoint,
      controller.signal,
      (parsed) => {
        this.emitHarnessAuthEnvelope({
          requestId,
          frame: normalizeStartHarnessAuthResponse(parsed),
        });
      },
      (doneInfo) => {
        this.emitHarnessAuthEnvelope({ requestId, ...doneInfo });
      },
    ).finally(() => {
      if (this.harnessAuthStreams.get(requestId)?.controller === controller) {
        this.harnessAuthStreams.delete(requestId);
      }
    });
    return { requestId };
  }

  /** 中止指定 `requestId` 的流式认证请求。 */
  cancelHarnessAuthStream(requestId: string): void {
    const entry = this.harnessAuthStreams.get(requestId);
    if (entry) {
      this.harnessAuthStreams.delete(requestId);
      entry.controller.abort();
      this.emitHarnessAuthEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'cancelled by client',
      });
    }
  }

  /** 注册跨渠道对话接续流式摘要监听器并返回幂等注销函数。 */
  onContinuationSummaryFrame(cb: (envelope: ContinuationSummaryStreamEnvelope) => void): () => void {
    this.continuationSummaryFrameListeners.add(cb);
    return () => {
      this.continuationSummaryFrameListeners.delete(cb);
    };
  }

  /** 发起远端 Connect-Web `SessionService/GenerateContinuationSummary` 流式摘要生成。 */
  startGenerateContinuationSummaryStream(
    req: GenerateContinuationSummaryInput,
    endpoint: ConnectEndpointConfig,
    clientRequestId?: string,
    nodeId?: string,
  ): { requestId: string } {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const requestId =
      clientRequestId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-cont-summary-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    this.cancelGenerateContinuationSummaryStream(requestId);

    const controller = new AbortController();
    this.continuationSummaryStreams.set(requestId, { nodeId: effectiveNodeId, controller });
    void this.consumeConnectJsonStream(
      `${endpoint.baseUrl}/verdor.core.v1.SessionService/GenerateContinuationSummary`,
      {
        previewId: req.previewId,
        summaryRequestId: req.summaryRequestId || requestId,
        confirmedSummaryRecipientFingerprint: req.confirmedSummaryRecipientFingerprint ?? '',
      },
      endpoint,
      controller.signal,
      (parsed) => {
        this.emitContinuationSummaryEnvelope({
          requestId,
          frame: normalizeContinuationSummaryFrame(parsed),
        });
      },
      (doneInfo) => {
        this.emitContinuationSummaryEnvelope({ requestId, ...doneInfo });
      },
    ).finally(() => {
      if (this.continuationSummaryStreams.get(requestId)?.controller === controller) {
        this.continuationSummaryStreams.delete(requestId);
      }
    });
    return { requestId };
  }

  /** 中止指定 `requestId` 的跨渠道对话接续流式摘要生成请求。 */
  cancelGenerateContinuationSummaryStream(requestId: string): void {
    const entry = this.continuationSummaryStreams.get(requestId);
    if (entry) {
      this.continuationSummaryStreams.delete(requestId);
      entry.controller.abort();
      this.emitContinuationSummaryEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'cancelled by client',
      });
    }
  }

  /** 注册快照刷新通知监听器并返回幂等注销函数。 */
  onSessionSnapshotRefresh(
    cb: (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void,
  ): () => void {
    this.snapshotRefreshListeners.add(cb);
    return () => {
      this.snapshotRefreshListeners.delete(cb);
    };
  }

  /** 注册后台任务输出帧监听器并返回幂等注销函数。 */
  onBackgroundFrame(cb: (frame: WithNodeId<SerializedBackgroundFrame>) => void): () => void {
    this.backgroundFrameListeners.add(cb);
    return () => {
      this.backgroundFrameListeners.delete(cb);
    };
  }

  /** 注册流异常事件监听器并返回幂等注销函数。 */
  onStreamError(cb: (info: WithNodeId<StreamErrorEvent>) => void): () => void {
    this.streamErrorListeners.add(cb);
    return () => {
      this.streamErrorListeners.delete(cb);
    };
  }

  /** 仅中止并清理单个指定节点 `nodeId` 的全部活动流与微批队列，绝不影响其余并行节点。 */
  abortNodeStreamsAndFlush(nodeId: string): void {
    const target = nodeId.trim();
    if (!target) return;
    const prefix = `${target}::`;

    this.stopWatchNotices(target);
    this.noticeStreamsByNode.delete(target);
    this.stopSubscribeCallbacks(target);
    this.callbackStreamsByNode.delete(target);
    this.stopWatchArtifactEvents(target);
    this.artifactStreamsByNode.delete(target);

    for (const hostKey of Array.from(this.callbackUnsupportedHostKeys)) {
      if (hostKey.startsWith(prefix)) this.callbackUnsupportedHostKeys.delete(hostKey);
    }
    for (const hostKey of Array.from(this.artifactUnsupportedHostKeys)) {
      if (hostKey.startsWith(prefix)) this.artifactUnsupportedHostKeys.delete(hostKey);
    }

    for (const [scopedKey, rec] of Array.from(this.sessionRecoveryBySession.entries())) {
      if (rec.nodeId === target || scopedKey.startsWith(prefix)) {
        this.cancelSessionRecovery(scopedKey);
      }
    }
    for (const scopedKey of Array.from(this.sessionReconnectStep.keys())) {
      if (scopedKey.startsWith(prefix)) this.sessionReconnectStep.delete(scopedKey);
    }
    for (const [scopedKey, entry] of Array.from(this.sessionStreams.entries())) {
      if (entry.nodeId === target || scopedKey.startsWith(prefix)) {
        entry.controller.abort();
        this.sessionStreams.delete(scopedKey);
      }
    }
    for (const [scopedKey, entry] of Array.from(this.sessionBatchers.entries())) {
      if (entry.nodeId === target || scopedKey.startsWith(prefix)) {
        entry.batcher.flush();
        entry.batcher.dispose();
        this.sessionBatchers.delete(scopedKey);
      }
    }
    for (const [requestId, entry] of Array.from(this.bootstrapStreams.entries())) {
      if (entry.nodeId === target) {
        entry.controller.abort();
        this.bootstrapStreams.delete(requestId);
        this.emitBootstrapEnvelope({
          requestId,
          done: true,
          errorCode: 'CANCELLED',
          error: 'connection closed',
        });
      }
    }
    for (const [requestId, entry] of Array.from(this.harnessInstallStreams.entries())) {
      if (entry.nodeId === target) {
        entry.controller.abort();
        this.harnessInstallStreams.delete(requestId);
        this.emitHarnessInstallEnvelope({
          requestId,
          done: true,
          errorCode: 'CANCELLED',
          error: 'connection closed',
        });
      }
    }
    for (const [requestId, entry] of Array.from(this.harnessAuthStreams.entries())) {
      if (entry.nodeId === target) {
        entry.controller.abort();
        this.harnessAuthStreams.delete(requestId);
        this.emitHarnessAuthEnvelope({
          requestId,
          done: true,
          errorCode: 'CANCELLED',
          error: 'connection closed',
        });
      }
    }
    for (const [requestId, entry] of Array.from(this.continuationSummaryStreams.entries())) {
      if (entry.nodeId === target) {
        entry.controller.abort();
        this.continuationSummaryStreams.delete(requestId);
        this.emitContinuationSummaryEnvelope({
          requestId,
          done: true,
          errorCode: 'CANCELLED',
          error: 'connection closed',
        });
      }
    }
    for (const [scopedKey, timer] of Array.from(this.backgroundRetryTimers.entries())) {
      if (scopedKey.startsWith(prefix)) {
        clearTimeout(timer);
        this.backgroundRetryTimers.delete(scopedKey);
      }
    }
    for (const scopedKey of Array.from(this.backgroundOffsets.keys())) {
      if (scopedKey.startsWith(prefix)) this.backgroundOffsets.delete(scopedKey);
    }
    for (const scopedKey of Array.from(this.backgroundReconnectSteps.keys())) {
      if (scopedKey.startsWith(prefix)) this.backgroundReconnectSteps.delete(scopedKey);
    }
    for (const [scopedKey, entry] of Array.from(this.backgroundStreams.entries())) {
      if (entry.nodeId === target || scopedKey.startsWith(prefix)) {
        entry.controller.abort();
        this.backgroundStreams.delete(scopedKey);
      }
    }
    for (const [streamKey, entry] of Array.from(this.runtimeMonitorStreams.entries())) {
      if (entry.nodeId === target) {
        entry.controller.abort();
        this.runtimeMonitorStreams.delete(streamKey);
      }
    }
  }

  /** 断开连接时中止全部活动流并冲刷微批队列中剩余帧。 */
  abortAllStreamsAndFlush(): void {
    this.stopWatchNotices();
    this.noticeStreamsByNode.clear();
    this.stopSubscribeCallbacks();
    this.callbackStreamsByNode.clear();
    this.stopWatchArtifactEvents();
    this.artifactStreamsByNode.clear();
    this.callbackUnsupportedHostKeys.clear();
    this.artifactUnsupportedHostKeys.clear();
    for (const sid of Array.from(this.sessionRecoveryBySession.keys())) {
      this.cancelSessionRecovery(sid);
    }
    this.sessionReconnectStep.clear();
    for (const entry of this.sessionStreams.values()) {
      entry.controller.abort();
    }
    this.sessionStreams.clear();
    for (const [requestId, entry] of this.bootstrapStreams.entries()) {
      entry.controller.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'connection closed',
      });
    }
    this.bootstrapStreams.clear();
    for (const [requestId, entry] of this.harnessInstallStreams.entries()) {
      entry.controller.abort();
      this.emitHarnessInstallEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'connection closed',
      });
    }
    this.harnessInstallStreams.clear();
    for (const [requestId, entry] of this.harnessAuthStreams.entries()) {
      entry.controller.abort();
      this.emitHarnessAuthEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'connection closed',
      });
    }
    this.harnessAuthStreams.clear();
    for (const [requestId, entry] of this.continuationSummaryStreams.entries()) {
      entry.controller.abort();
      this.emitContinuationSummaryEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'connection closed',
      });
    }
    this.continuationSummaryStreams.clear();
    for (const timer of this.backgroundRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.backgroundRetryTimers.clear();
    this.backgroundOffsets.clear();
    this.backgroundReconnectSteps.clear();
    for (const entry of this.backgroundStreams.values()) {
      entry.controller.abort();
    }
    this.backgroundStreams.clear();
    for (const entry of this.runtimeMonitorStreams.values()) {
      entry.controller.abort();
    }
    this.runtimeMonitorStreams.clear();
    for (const entry of this.sessionBatchers.values()) {
      entry.batcher.flush();
      entry.batcher.dispose();
    }
    this.sessionBatchers.clear();
  }

  /** 销毁批处理器并中止所有后台与会话流订阅（重复调用幂等）。 */
  dispose(): void {
    this.stopWatchNotices();
    this.noticeStreamsByNode.clear();
    this.stopSubscribeCallbacks();
    this.callbackStreamsByNode.clear();
    this.stopWatchArtifactEvents();
    this.artifactStreamsByNode.clear();
    for (const entry of this.sessionBatchers.values()) {
      entry.batcher.dispose();
    }
    this.sessionBatchers.clear();
    for (const sid of Array.from(this.sessionRecoveryBySession.keys())) {
      this.cancelSessionRecovery(sid);
    }
    for (const entry of this.sessionStreams.values()) {
      entry.controller.abort();
    }
    for (const [requestId, entry] of this.bootstrapStreams.entries()) {
      entry.controller.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'disposed',
      });
    }
    for (const [requestId, entry] of this.harnessInstallStreams.entries()) {
      entry.controller.abort();
      this.emitHarnessInstallEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'disposed',
      });
    }
    for (const [requestId, entry] of this.harnessAuthStreams.entries()) {
      entry.controller.abort();
      this.emitHarnessAuthEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'disposed',
      });
    }
    for (const [requestId, entry] of this.continuationSummaryStreams.entries()) {
      entry.controller.abort();
      this.emitContinuationSummaryEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'disposed',
      });
    }
    for (const timer of this.backgroundRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.backgroundRetryTimers.clear();
    this.backgroundOffsets.clear();
    this.backgroundReconnectSteps.clear();
    for (const entry of this.backgroundStreams.values()) {
      entry.controller.abort();
    }
    for (const entry of this.runtimeMonitorStreams.values()) {
      entry.controller.abort();
    }
    this.sessionStreams.clear();
    this.bootstrapStreams.clear();
    this.harnessInstallStreams.clear();
    this.harnessAuthStreams.clear();
    this.continuationSummaryStreams.clear();
    this.backgroundStreams.clear();
    this.runtimeMonitorStreams.clear();
  }

  /**
   * 订阅远端节点只读运行时观测流（`NodeService/WatchRuntimeMonitor`，兼容 Connect Envelope 与 NDJSON，`design/0101`）。
   */
  startWatchRuntimeMonitor(
    endpoint: ConnectEndpointConfig,
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: unknown) => void,
    nodeId?: string,
  ): () => void {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const streamKey = `rm-${++this.runtimeMonitorStreamSeq}`;
    const controller = new AbortController();
    this.runtimeMonitorStreams.set(streamKey, { nodeId: effectiveNodeId, controller });

    const intervalMs =
      typeof opts.intervalMs === 'number' && Number.isFinite(opts.intervalMs) && opts.intervalMs > 0
        ? Math.round(opts.intervalMs)
        : DEFAULT_TASK_MANAGER_INTERVAL_MS;
    const includeChildProcesses = opts.includeChildProcesses ?? true;

    void this.consumeRuntimeMonitorStream(
      endpoint,
      { intervalMs, includeChildProcesses },
      controller.signal,
      onSnapshot,
      onError,
    ).finally(() => {
      const current = this.runtimeMonitorStreams.get(streamKey);
      if (current?.controller === controller) {
        this.runtimeMonitorStreams.delete(streamKey);
      }
    });

    let cancelled = false;
    return () => {
      if (cancelled) return;
      cancelled = true;
      this.runtimeMonitorStreams.delete(streamKey);
      controller.abort();
    };
  }

  private async consumeRuntimeMonitorStream(
    endpoint: ConnectEndpointConfig,
    req: { readonly intervalMs: number; readonly includeChildProcesses: boolean },
    signal: AbortSignal,
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: unknown) => void,
  ): Promise<void> {
    if (!endpoint.baseUrl) {
      if (!signal.aborted) {
        onError?.(new Error('WatchRuntimeMonitor: node is not connected'));
      }
      return;
    }

    const url = `${endpoint.baseUrl}/verdor.core.v1.NodeService/WatchRuntimeMonitor`;
    const bodyJson = JSON.stringify({
      intervalMs: req.intervalMs,
      includeChildProcesses: req.includeChildProcesses,
    });

    try {
      const fetcher = resolveEndpointFetcher(endpoint, url);
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      const reqEnvelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
        body: new Uint8Array(reqEnvelope),
        signal,
      });

      if ((response.status === 415 || response.status === 400) && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: bodyJson,
          signal,
        });
      }

      if (!response.ok || !response.body) {
        if (!signal.aborted) {
          const rawErrBody = await response.text().catch(() => '');
          const isUnimpl =
            response.status === 404 ||
            response.status === 501 ||
            /\bunimplemented\b/i.test(rawErrBody);
          const err = new Error(
            isUnimpl
              ? `UNIMPLEMENTED: WatchRuntimeMonitor HTTP ${response.status}`
              : `WatchRuntimeMonitor HTTP ${response.status}${rawErrBody ? `: ${rawErrBody.slice(0, 160)}` : ''}`,
          ) as ErrorWithStructuredInfo;
          if (isUnimpl) {
            err.grpcCode = 12;
          }
          onError?.(err);
        }
        return;
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const endErr = parseConnectEndStreamError(
                  decoder.decode(env.data),
                  'WatchRuntimeMonitor stream ended with error',
                );
                if (endErr) {
                  throw endErr;
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              const parsed = JSON.parse(jsonLine) as unknown;
              onSnapshot(normalizeRuntimeMonitorSnapshot(parsed));
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                const parsed = JSON.parse(trimmed) as unknown;
                onSnapshot(normalizeRuntimeMonitorSnapshot(parsed));
              }
            };
            flushLines();
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            buffer += decoder.decode();
            if (buffer.trim() && !signal.aborted) {
              const parsed = JSON.parse(buffer.trim()) as unknown;
              onSnapshot(normalizeRuntimeMonitorSnapshot(parsed));
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
      }

      if (!signal.aborted) {
        onError?.(new Error('WatchRuntimeMonitor stream ended'));
      }
    } catch (err) {
      if (!signal.aborted) {
        onError?.(err);
      }
    }
  }

  private emitBootstrapEnvelope(envelope: CreateSessionStreamEnvelope): void {
    for (const listener of this.bootstrapFrameListeners) {
      listener(envelope);
    }
  }

  private emitHarnessInstallEnvelope(envelope: InstallHarnessStreamEnvelope): void {
    for (const listener of this.harnessInstallFrameListeners) {
      listener(envelope);
    }
  }

  private emitHarnessAuthEnvelope(envelope: StartHarnessAuthStreamEnvelope): void {
    for (const listener of this.harnessAuthFrameListeners) {
      listener(envelope);
    }
  }

  private emitContinuationSummaryEnvelope(envelope: ContinuationSummaryStreamEnvelope): void {
    for (const listener of this.continuationSummaryFrameListeners) {
      listener(envelope);
    }
  }

  private async consumeConnectJsonStream(
    url: string,
    payload: Record<string, unknown>,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
    onFrame: (parsed: Record<string, unknown>) => void,
    onDone: (info: { done: true; error?: string; errorCode?: string }) => void,
  ): Promise<void> {
    if (!endpoint.baseUrl) {
      onDone({
        done: true,
        errorCode: 'UNAVAILABLE',
        error: '当前 Web 客户端尚未连接至远端设备服务',
      });
      return;
    }

    let fetcher: typeof globalThis.fetch;
    try {
      fetcher = resolveEndpointFetcher(endpoint, url);
    } catch (err) {
      onDone({
        done: true,
        errorCode: 'UNAVAILABLE',
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const bodyJson = JSON.stringify(payload);
    try {
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      const envelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
        body: new Uint8Array(envelope),
        signal,
      });

      if (response.status === 415 && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: bodyJson,
          signal,
        });
      }

      if (!response.ok) {
        const rawErr = await response.text().catch(() => '');
        let code = response.status === 404 || response.status === 501 ? 'UNIMPLEMENTED' : '';
        let msg = rawErr || `HTTP ${response.status}`;
        if (rawErr) {
          try {
            const parsed = JSON.parse(rawErr) as { code?: string; message?: string };
            if (typeof parsed.code === 'string' && parsed.code.trim()) {
              code = parsed.code.trim().toUpperCase();
            }
            if (typeof parsed.message === 'string' && parsed.message.trim()) {
              msg = parsed.message.trim();
            }
          } catch {
            // 保留原始文本错误
          }
        }
        if (!signal.aborted) {
          onDone({ done: true, errorCode: code || undefined, error: msg });
        }
        return;
      }

      if (!response.body) {
        if (!signal.aborted) {
          onDone({ done: true, errorCode: 'UNIMPLEMENTED', error: '响应流为空' });
        }
        return;
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const endRaw = decoder.decode(env.data).trim();
                if (endRaw) {
                  try {
                    const parsedEnd = JSON.parse(endRaw) as {
                      error?: { code?: string; message?: string };
                    };
                    if (parsedEnd.error) {
                      const errCode = parsedEnd.error.code?.trim().toUpperCase();
                      const endErr = parseConnectEndStreamError(endRaw, '流式调用失败');
                      const serializedMsg = endErr
                        ? serializeStructuredIpcError(endErr, {
                            includeRedactedDetail: getRuntimeProfile() === 'isolated',
                          }).message
                        : parsedEnd.error.message || '流式调用失败';
                      onDone({
                        done: true,
                        errorCode: errCode || undefined,
                        error: serializedMsg,
                      });
                      return;
                    }
                  } catch {
                    // 忽略无 error 字段的 EndStreamResponse
                  }
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              try {
                onFrame(JSON.parse(jsonLine) as Record<string, unknown>);
              } catch {
                // 跳过不可解析分帧
              }
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                try {
                  onFrame(JSON.parse(trimmed) as Record<string, unknown>);
                } catch {
                  // 跳过半包
                }
              }
            };
            flushLines();
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            buffer += decoder.decode();
            if (buffer.trim()) {
              try {
                onFrame(JSON.parse(buffer.trim()) as Record<string, unknown>);
              } catch {
                // 忽略尾包残片
              }
            }
          }
        }
        if (!signal.aborted) {
          onDone({ done: true });
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
        reader.releaseLock();
      }
    } catch (err) {
      if (!signal.aborted) {
        onDone({
          done: true,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async consumeBootstrapStream(
    requestId: string,
    req: CreateSessionInput,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
  ): Promise<void> {
    if (!endpoint.baseUrl) {
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'UNAVAILABLE',
        error: '当前 Web 客户端尚未连接至远端 Daemon 节点',
      });
      return;
    }

    const url = `${endpoint.baseUrl}/verdor.core.v1.SessionService/CreateSessionStream`;
    let fetcher: typeof globalThis.fetch;
    try {
      fetcher = resolveEndpointFetcher(endpoint, url);
    } catch (err) {
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'UNAVAILABLE',
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    const bodyJson = JSON.stringify({
      workspaceRoot: req.workspaceRoot ?? '',
      harnessKind: req.harnessKind,
      title: req.title ?? '',
      ...(req.titleIsPreview ? { titleIsPreview: true } : {}),
      worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
      worktreeBranch: req.worktreeBranch ?? '',
      modelProvider: req.modelProvider ?? '',
      modelId: req.modelId ?? '',
      harnessOptions: req.harnessOptions ? { ...req.harnessOptions } : {},
      projectId: req.projectId ?? '',
      repoIds: req.repoIds ? [...req.repoIds] : [],
      parentSessionId: req.parentSessionId ?? '',
      spawnPurpose: req.spawnPurpose ?? '',
      ...(req.providerId ? { providerId: req.providerId } : {}),
      ...(req.accountId ? { accountId: req.accountId } : {}),
      ...(req.workspaceId ? { workspaceId: req.workspaceId } : {}),
      ...(req.deferHarnessOpen ? { deferHarnessOpen: true } : {}),
      ...(req.initialTagIds && req.initialTagIds.length > 0
        ? { initialTagIds: [...req.initialTagIds] }
        : {}),
      ...(req.initialMounts && req.initialMounts.length > 0
        ? { initialMounts: req.initialMounts.map(toWireProjectMountSpec) }
        : {}),
    });

    try {
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: bodyJson,
        signal,
      });

      // 兼容严格要求 5 字节 Connect envelope 的服务端流端点（HTTP 415 回退重发）
      if (response.status === 415 && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        const envelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
          body: new Uint8Array(envelope),
          signal,
        });
      }

      if (!response.ok) {
        const rawErr = await response.text().catch(() => '');
        let code = response.status === 404 || response.status === 501 ? 'UNIMPLEMENTED' : '';
        let msg = rawErr || `HTTP ${response.status}`;
        if (rawErr) {
          try {
            const parsed = JSON.parse(rawErr) as { code?: string; message?: string };
            if (typeof parsed.code === 'string' && parsed.code.toLowerCase() === 'unimplemented') {
              code = 'UNIMPLEMENTED';
            } else if (typeof parsed.code === 'string' && parsed.code.trim()) {
              code = parsed.code.trim().toUpperCase();
            }
            if (typeof parsed.message === 'string' && parsed.message.trim()) {
              msg = parsed.message.trim();
            }
          } catch {
            // 保留原始文本错误
          }
        }
        if (!signal.aborted) {
          this.emitBootstrapEnvelope({
            requestId,
            done: true,
            errorCode: code || undefined,
            error: msg,
          });
        }
        return;
      }

      if (!response.body) {
        if (!signal.aborted) {
          this.emitBootstrapEnvelope({
            requestId,
            done: true,
            errorCode: 'UNIMPLEMENTED',
            error: 'CreateSessionStream response body missing',
          });
        }
        return;
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const endRaw = decoder.decode(env.data).trim();
                if (endRaw) {
                  try {
                    const parsedEnd = JSON.parse(endRaw) as {
                      error?: { code?: string; message?: string };
                    };
                    if (parsedEnd.error) {
                      const errCode = parsedEnd.error.code?.trim().toUpperCase();
                      const endErr = parseConnectEndStreamError(endRaw, 'CreateSessionStream failed');
                      const serializedMsg = endErr
                        ? serializeStructuredIpcError(endErr, {
                            includeRedactedDetail: getRuntimeProfile() === 'isolated',
                          }).message
                        : parsedEnd.error.message || 'CreateSessionStream failed';
                      this.emitBootstrapEnvelope({
                        requestId,
                        done: true,
                        errorCode: errCode || undefined,
                        error: serializedMsg,
                      });
                      return;
                    }
                  } catch {
                    // 忽略无 error 字段的 EndStreamResponse
                  }
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              try {
                const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
                this.emitBootstrapEnvelope({
                  requestId,
                  frame: normalizeCreateSessionStreamFrame(parsed),
                });
              } catch {
                // 跳过不可解析分帧
              }
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                try {
                  const parsed = JSON.parse(trimmed) as Record<string, unknown>;
                  this.emitBootstrapEnvelope({
                    requestId,
                    frame: normalizeCreateSessionStreamFrame(parsed),
                  });
                } catch {
                  // 跳过半包或保活心跳封包
                }
              }
            };
            flushLines();
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            if (buffer.trim() && !signal.aborted) {
              try {
                const parsed = JSON.parse(buffer.trim()) as Record<string, unknown>;
                this.emitBootstrapEnvelope({
                  requestId,
                  frame: normalizeCreateSessionStreamFrame(parsed),
                });
              } catch {
                // 忽略末尾不完整切片
              }
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
      }

      if (!signal.aborted) {
        this.emitBootstrapEnvelope({ requestId, done: true });
      }
    } catch (err) {
      if (signal.aborted) return;
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async consumeNoticeStream(
    afterNoticeId: string,
    expectedDaemonEpoch: string,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
    nodeId?: string,
  ): Promise<{
    readonly shouldReconnect: boolean;
    readonly fatal: boolean;
    readonly httpStatus?: number;
    readonly error?: string;
    readonly receivedAnyFrame: boolean;
  }> {
    if (!endpoint.baseUrl) {
      return { shouldReconnect: false, fatal: false, receivedAnyFrame: false };
    }
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    let receivedAnyFrame = false;

    const url = `${endpoint.baseUrl}/verdor.core.v1.NoticeService/WatchNotices`;
    const bodyJson = JSON.stringify({
      afterNoticeId,
      ...(expectedDaemonEpoch ? { expectedDaemonEpoch } : {}),
    });

    try {
      const fetcher = resolveEndpointFetcher(endpoint, url);
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      const reqEnvelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
        body: new Uint8Array(reqEnvelope),
        signal,
      });

      if ((response.status === 415 || response.status === 400) && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: bodyJson,
          signal,
        });
      }

      if (!response.ok || !response.body) {
        if (!signal.aborted) {
          const fatal = response.status === 401 || response.status === 403;
          const errMsg = `WatchNotices HTTP ${response.status}`;
          this.emitStreamError({
            nodeId: effectiveNodeId || 'default',
            stream: 'notices',
            error: errMsg,
          });
          return {
            shouldReconnect: !fatal,
            fatal,
            httpStatus: response.status,
            error: errMsg,
            receivedAnyFrame,
          };
        }
        return { shouldReconnect: false, fatal: false, receivedAnyFrame };
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const endErr = parseConnectEndStreamError(
                  decoder.decode(env.data),
                  'WatchNotices 流异常结束',
                );
                if (endErr) {
                  throw endErr;
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
              receivedAnyFrame = true;
              this.ingestNoticeFrame(parsed, effectiveNodeId);
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                const parsed = JSON.parse(trimmed) as Record<string, unknown>;
                receivedAnyFrame = true;
                this.ingestNoticeFrame(parsed, effectiveNodeId);
              }
            };
            flushLines();
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            buffer += decoder.decode();
            if (buffer.trim() && !signal.aborted) {
              const parsed = JSON.parse(buffer.trim()) as Record<string, unknown>;
              receivedAnyFrame = true;
              this.ingestNoticeFrame(parsed, effectiveNodeId);
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
      }
      return {
        shouldReconnect: !signal.aborted,
        fatal: false,
        error: 'WatchNotices stream ended unexpectedly',
        receivedAnyFrame,
      };
    } catch (err) {
      if (!signal.aborted) {
        const message = serializeStructuredIpcError(err, {
          includeRedactedDetail: getRuntimeProfile() === 'isolated',
        }).message;
        const fatal = isFatalWebNoticeError(err, message);
        this.emitStreamError({
          nodeId: effectiveNodeId || 'default',
          stream: 'notices',
          error: message,
        });
        return {
          shouldReconnect: !fatal,
          fatal,
          error: message,
          receivedAnyFrame,
        };
      }
      return { shouldReconnect: false, fatal: false, receivedAnyFrame };
    }
  }

  private async consumeCallbackStream(
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
    nodeId?: string,
  ): Promise<'stop' | 'reconnect' | 'unimplemented'> {
    if (!endpoint.baseUrl) return 'stop';
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);

    const url = `${endpoint.baseUrl}/verdor.core.v1.CallbackService/SubscribeCallbacks`;
    const bodyJson = JSON.stringify({
      clientId: endpoint.clientId || '',
    });

    try {
      const fetcher = resolveEndpointFetcher(endpoint, url);
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      const reqEnvelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
        body: new Uint8Array(reqEnvelope),
        signal,
      });

      if ((response.status === 415 || response.status === 400) && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: bodyJson,
          signal,
        });
      }

      if (response.status === 404 || response.status === 501) {
        await response.body?.cancel().catch(() => undefined);
        return 'unimplemented';
      }
      if (!response.ok || !response.body) {
        return signal.aborted ? 'stop' : 'reconnect';
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const rawEnd = decoder.decode(env.data);
                if (rawEnd.includes('"unimplemented"')) {
                  return 'unimplemented';
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
              this.ingestCallbackFrame(parsed, effectiveNodeId);
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                const parsed = JSON.parse(trimmed) as Record<string, unknown>;
                this.ingestCallbackFrame(parsed, effectiveNodeId);
              }
            };
            flushLines();
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            buffer += decoder.decode();
            if (buffer.trim() && !signal.aborted) {
              const parsed = JSON.parse(buffer.trim()) as Record<string, unknown>;
              this.ingestCallbackFrame(parsed, effectiveNodeId);
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
      }
      return signal.aborted ? 'stop' : 'reconnect';
    } catch {
      return signal.aborted ? 'stop' : 'reconnect';
    }
  }

  private cancelSessionRecovery(scopedKey: string): void {
    const state = this.sessionRecoveryBySession.get(scopedKey);
    if (state?.retryTimer !== null && state?.retryTimer !== undefined) {
      clearTimeout(state.retryTimer);
    }
    this.sessionRecoveryBySession.delete(scopedKey);
  }

  private nextSessionReconnectDelayMs(
    scopedKey: string,
    delays: readonly number[],
  ): number {
    const step = this.sessionReconnectStep.get(scopedKey) ?? 0;
    this.sessionReconnectStep.set(scopedKey, step + 1);
    return delays[Math.min(step, delays.length - 1)];
  }

  private beginSessionRecovery(
    sessionId: string,
    endpoint: ConnectEndpointConfig,
    reason: 'stream_gap' | 'reconnect',
    initialDelayMs = 0,
    nodeId?: string,
  ): void {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, sessionId);
    if (!this.sessionSnapshotFetcher || !endpoint.baseUrl) return;
    if (this.sessionRecoveryBySession.has(scopedKey)) return;
    const existing = this.sessionStreams.get(scopedKey);
    if (existing) {
      existing.controller.abort();
      this.sessionStreams.delete(scopedKey);
    }
    const generation = ++this.sessionRecoverySeq;
    const state = {
      nodeId: effectiveNodeId,
      generation,
      retryTimer: null as ReturnType<typeof setTimeout> | null,
    };
    this.sessionRecoveryBySession.set(scopedKey, state);
    if (initialDelayMs > 0) {
      state.retryTimer = setTimeout(() => {
        const cur = this.sessionRecoveryBySession.get(scopedKey);
        if (!cur || cur.generation !== generation) return;
        cur.retryTimer = null;
        void this.runSessionRecovery(sessionId, endpoint, reason, generation, 0, effectiveNodeId);
      }, initialDelayMs);
      return;
    }
    void this.runSessionRecovery(sessionId, endpoint, reason, generation, 0, effectiveNodeId);
  }

  private async runSessionRecovery(
    sessionId: string,
    endpoint: ConnectEndpointConfig,
    reason: 'stream_gap' | 'reconnect',
    generation: number,
    attempt: number,
    nodeId?: string,
  ): Promise<void> {
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, sessionId);
    const state = this.sessionRecoveryBySession.get(scopedKey);
    if (!state || state.generation !== generation || !this.sessionSnapshotFetcher) return;
    const delays = [500, 1_000, 2_000, 4_000, 8_000];
    try {
      const snapshot = await this.sessionSnapshotFetcher(sessionId, effectiveNodeId);
      const latest = this.sessionRecoveryBySession.get(scopedKey);
      if (!latest || latest.generation !== generation) return;
      this.cancelSessionRecovery(scopedKey);
      const payload: WithNodeId<SessionSnapshotRefreshEvent> = {
        nodeId: effectiveNodeId || 'default',
        sessionId,
        snapshot,
        reason,
      };
      for (const listener of this.snapshotRefreshListeners) {
        listener(payload);
      }
      if (Number(snapshot.session?.archivedUnixMs ?? 0) > 0) {
        this.sessionReconnectStep.delete(scopedKey);
        return;
      }
      this.openSessionStream(sessionId, snapshot.latestSeq || '0', endpoint, true, effectiveNodeId);
    } catch (err) {
      const latest = this.sessionRecoveryBySession.get(scopedKey);
      if (!latest || latest.generation !== generation) return;
      if (attempt < delays.length) {
        const delayMs = delays[attempt];
        latest.retryTimer = setTimeout(() => {
          const cur = this.sessionRecoveryBySession.get(scopedKey);
          if (!cur || cur.generation !== generation) return;
          cur.retryTimer = null;
          void this.runSessionRecovery(
            sessionId,
            endpoint,
            reason,
            generation,
            attempt + 1,
            effectiveNodeId,
          );
        }, delayMs);
        return;
      }
      this.cancelSessionRecovery(scopedKey);
      this.emitStreamError({
        nodeId: effectiveNodeId || 'default',
        stream: 'session',
        key: sessionId,
        error: `会话流恢复失败（已重试 ${attempt + 1} 次）：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  private async consumeSessionStream(
    sessionId: string,
    afterSeq: string,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
    isRecovery = false,
    nodeId?: string,
  ): Promise<void> {
    if (!endpoint.baseUrl) return;
    const effectiveNodeId = resolveStreamNodeId(nodeId, endpoint);
    const scopedKey = makeScopedEntityKey(effectiveNodeId, sessionId);
    const batcher = this.getOrCreateSessionBatcher(sessionId, effectiveNodeId);

    const url = `${endpoint.baseUrl}/verdor.core.v1.SessionService/WatchSession`;
    const bodyJson = JSON.stringify({ sessionId, afterSeq });
    let sawStreamGap = false;
    let receivedAnyFrame = false;
    const abortedBackoff = [500, 1_000, 2_000, 4_000, 8_000] as const;
    const quickReconnectBackoff = [250, 500, 1_000, 2_000, 4_000, 8_000] as const;

    try {
      const fetcher = resolveEndpointFetcher(endpoint, url);
      const baseHeaders = buildConnectBaseHeaders(endpoint);

      const reqEnvelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
      let response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
        body: new Uint8Array(reqEnvelope),
        signal,
      });

      if ((response.status === 415 || response.status === 400) && !signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        response = await fetcher(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: bodyJson,
          signal,
        });
      }

      if (!response.ok || !response.body) {
        if (!signal.aborted) {
          const isLifecycleLockAborted = response.status === 409;
          if (!isLifecycleLockAborted) {
            this.emitStreamError({
              nodeId: effectiveNodeId || 'default',
              stream: 'session',
              key: sessionId,
              error: `WatchSession HTTP ${response.status}`,
            });
          }
          if (this.sessionSnapshotFetcher) {
            const delayMs = isLifecycleLockAborted
              ? this.nextSessionReconnectDelayMs(scopedKey, abortedBackoff)
              : isRecovery
                ? this.nextSessionReconnectDelayMs(scopedKey, quickReconnectBackoff)
                : 0;
            this.beginSessionRecovery(sessionId, endpoint, 'reconnect', delayMs, effectiveNodeId);
          }
        }
        return;
      }

      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', cancelReader, { once: true });

      const decoder = new TextDecoder();
      const contentType = response.headers.get('Content-Type');
      const handleParsedFrame = (rawFrame: SessionServerFrame__Output) => {
        if (!receivedAnyFrame) {
          receivedAnyFrame = true;
          this.sessionReconnectStep.delete(scopedKey);
        }
        const normalized = normalizeSessionServerFrame(rawFrame);
        const tagged: BatchableSessionFrame = effectiveNodeId
          ? { ...normalized, nodeId: effectiveNodeId }
          : normalized;
        batcher.push(tagged);
        if (normalized.event === 'streamGap' && normalized.streamGap) {
          sawStreamGap = true;
          batcher.flush();
          this.beginSessionRecovery(sessionId, endpoint, 'stream_gap', 0, effectiveNodeId);
        }
      };

      try {
        let first = await reader.read();
        while (!first.done && first.value.length === 0) {
          first = await reader.read();
        }
        if (!first.done && !signal.aborted) {
          const firstChunk = first.value;
          const isFramed =
            contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;

          if (isFramed) {
            async function* framedChunks(): AsyncGenerator<Uint8Array> {
              yield firstChunk;
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            }
            const envelopes = transformSplitEnvelope(64 * 1024 * 1024)(framedChunks());
            for await (const env of envelopes) {
              if (signal.aborted) break;
              if ((env.flags & endStreamFlag) !== 0) {
                const endErr = parseConnectEndStreamError(
                  decoder.decode(env.data),
                  'WatchSession failed',
                );
                if (endErr) {
                  throw endErr;
                }
                break;
              }
              if (env.flags !== 0) continue;
              const jsonLine = decoder.decode(env.data).trim();
              if (!jsonLine) continue;
              let frame: SessionServerFrame__Output;
              try {
                frame = JSON.parse(jsonLine) as SessionServerFrame__Output;
              } catch {
                throw new Error('会话流帧解析失败，需通过快照校验状态连续性');
              }
              handleParsedFrame(frame);
              if (sawStreamGap) break;
            }
          } else {
            let buffer = decoder.decode(firstChunk, { stream: true });
            const flushLines = () => {
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const trimmed = rawLine.trim();
                if (!trimmed) continue;
                let frame: SessionServerFrame__Output;
                try {
                  frame = JSON.parse(trimmed) as SessionServerFrame__Output;
                } catch {
                  throw new Error('会话流帧解析失败，需通过快照校验状态连续性');
                }
                handleParsedFrame(frame);
                if (sawStreamGap) return;
              }
            };
            flushLines();
            while (!signal.aborted && !sawStreamGap) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              flushLines();
            }
            buffer += decoder.decode();
            if (buffer.trim() && !signal.aborted && !sawStreamGap) {
              let frame: SessionServerFrame__Output;
              try {
                frame = JSON.parse(buffer.trim()) as SessionServerFrame__Output;
              } catch {
                throw new Error('会话流尾帧解析失败，需通过快照校验状态连续性');
              }
              handleParsedFrame(frame);
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
        batcher.flush();
      }
      if (!signal.aborted && !sawStreamGap && this.sessionSnapshotFetcher) {
        const delayMs =
          isRecovery && !receivedAnyFrame
            ? this.nextSessionReconnectDelayMs(scopedKey, quickReconnectBackoff)
            : 0;
        this.beginSessionRecovery(sessionId, endpoint, 'reconnect', delayMs, effectiveNodeId);
      }
    } catch (err) {
      if (!signal.aborted && !sawStreamGap) {
        const msg = serializeStructuredIpcError(err, {
          includeRedactedDetail: getRuntimeProfile() === 'isolated',
        }).message;
        const isLifecycleLockAborted =
          /\baborted\b|session lifecycle operation in progress/i.test(msg);
        if (!isLifecycleLockAborted) {
          this.emitStreamError({
            nodeId: effectiveNodeId || 'default',
            stream: 'session',
            key: sessionId,
            error: msg,
          });
        }
        if (this.sessionSnapshotFetcher) {
          const delayMs = isLifecycleLockAborted
            ? this.nextSessionReconnectDelayMs(scopedKey, abortedBackoff)
            : isRecovery && !receivedAnyFrame
              ? this.nextSessionReconnectDelayMs(scopedKey, quickReconnectBackoff)
              : 0;
          this.beginSessionRecovery(sessionId, endpoint, 'reconnect', delayMs, effectiveNodeId);
        }
      }
    }
  }

  private emitStreamError(info: WithNodeId<StreamErrorEvent>): void {
    for (const listener of this.streamErrorListeners) {
      listener(info);
    }
  }
}

// ==============================
// 内部与导出通知/会话帧归一化辅助
// ==============================

/**
 * 解析 Connect 流式协议 `EndStream`（`flags=0x02`）帧体中的结构化业务错误对象。
 *
 * @internal
 */
export function parseConnectEndStreamError(endRaw: string, fallbackMessage: string): Error | null {
  const trimmed = endRaw.trim();
  if (!trimmed) {
    return null;
  }
  let parsed: { error?: { code?: unknown; message?: unknown } } | null = null;
  try {
    parsed = JSON.parse(trimmed) as { error?: { code?: unknown; message?: unknown } } | null;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.error || typeof parsed.error !== 'object') {
    return null;
  }
  const code =
    typeof parsed.error.code === 'string' && parsed.error.code.trim()
      ? parsed.error.code.trim()
      : '';
  const message =
    typeof parsed.error.message === 'string' && parsed.error.message.trim()
      ? parsed.error.message.trim()
      : fallbackMessage;
  const err = new Error(code ? `[${code}] ${message}` : message) as ErrorWithStructuredInfo;
  const details = parseConnectJsonErrorDetails(trimmed);
  if (details) {
    if (details.reason) err.errorReason = details.reason;
    if (details.domain) err.errorDomain = details.domain;
    if (details.metadata) err.errorMetadata = details.metadata;
    if (details.localizedMessage) err.localizedMessage = details.localizedMessage;
    if (details.localizedLocale) err.localizedLocale = details.localizedLocale;
    if (details.fieldViolations) err.fieldViolations = details.fieldViolations;
  }
  return err;
}

const NOTICE_PAYLOAD_MAPPINGS: ReadonlyArray<
  readonly [NonNullable<NoticeFrame__Output['payload']>, string]
> = [
  ['heartbeat', 'heartbeat'],
  ['sessionChanged', 'session_changed'],
  ['approvalPending', 'approval_pending'],
  ['approvalResolved', 'approval_resolved'],
  ['backgroundTask', 'background_task'],
  ['daemonStatus', 'daemon_status'],
  ['pluginStateChanged', 'plugin_state_changed'],
  ['pluginActionApproval', 'plugin_action_approval'],
  ['pluginUiEffect', 'plugin_ui_effect'],
  ['pluginViewPatched', 'plugin_view_patched'],
  ['workspaceFsChanged', 'workspace_fs_changed'],
  ['repoRenameProposal', 'repo_rename_proposal'],
  ['repoDescription', 'repo_description'],
  ['projectTopologyChanged', 'project_topology_changed'],
  ['subSessionChanged', 'sub_session_changed'],
  ['daemonUpdate', 'daemon_update'],
  ['quotaThreshold', 'quota_threshold'],
  ['noticeGap', 'notice_gap'],
  ['configChanged', 'config_changed'],
  ['harnessCatalogChanged', 'harness_catalog_changed'],
  ['repoLibraryChanged', 'repo_library_changed'],
  ['automationChanged', 'automation_changed'],
  ['artifactChanged', 'artifact_changed'],
  ['directEndpointsChanged', 'direct_endpoints_changed'],
  ['pluginWindowCommand', 'plugin_window_command'],
  ['tempCloneProgress', 'temp_clone_progress'],
  ['worktreeDiscovered', 'worktree_discovered'],
];

const SESSION_EVENT_MAPPINGS: ReadonlyArray<
  readonly [NonNullable<SessionServerFrame__Output['event']>, string]
> = [
  ['watchAttached', 'watch_attached'],
  ['heartbeat', 'heartbeat'],
  ['streamGap', 'stream_gap'],
  ['userTurnCommitted', 'user_turn_committed'],
  ['steerCommitted', 'steer_committed'],
  ['followUpCommitted', 'follow_up_committed'],
  ['turnAborted', 'turn_aborted'],
  ['textDelta', 'text_delta'],
  ['thinkingDelta', 'thinking_delta'],
  ['toolCallStarted', 'tool_call_started'],
  ['toolCallDelta', 'tool_call_delta'],
  ['toolCallCompleted', 'tool_call_completed'],
  ['approvalRequested', 'approval_requested'],
  ['approvalResolved', 'approval_resolved'],
  ['usageUpdated', 'usage_updated'],
  ['turnSettled', 'turn_settled'],
  ['slashCommandOutput', 'slash_command_output'],
  ['systemNotice', 'system_notice'],
  ['configOptionsUpdated', 'config_options_updated'],
  ['queueUpdated', 'queue_updated'],
  ['subagentUpdated', 'subagent_updated'],
  ['subagentMessage', 'subagent_message'],
  ['compactionUpdated', 'compaction_updated'],
  ['availableCommandsUpdated', 'available_commands_updated'],
  ['sessionRolledBack', 'session_rolled_back'],
  ['sessionRedone', 'session_redone'],
  ['controlChanged', 'control_changed'],
  ['continuationUpdated', 'continuation_updated'],
  ['continuationCommitted', 'continuation_committed'],
  ['approvalExecutionChanged', 'approval_execution_changed'],
  ['runtimeStateChanged', 'runtime_state_changed'],
  ['planUpdated', 'plan_updated'],
  ['backgroundTaskUpdated', 'background_task_updated'],
  ['nativeToolUpdated', 'native_tool_updated'],
  ['quickShellUpdated', 'quick_shell_updated'],
];

export { normalizeContextWindowMetrics };

/**
 * 归一化 Connect-Web / Proto3 JSON `SessionServerFrame`（兼容 camelCase 与 snake_case 载荷，
 * 自动补齐 `oneof` 判别字段 `event` 及 `watchAttached` / `approvalRequested` / `usageUpdated` / `turnSettled` 等嵌套默认字段）。
 */
export function normalizeSessionServerFrame(
  raw: SessionServerFrame__Output | Record<string, unknown>,
): SessionServerFrame__Output {
  const rec = raw as Record<string, unknown>;
  const normalized: Record<string, unknown> = {
    ...rec,
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    seq: String(rec.seq ?? '0'),
    timestampUnixMs: String(rec.timestampUnixMs ?? rec.timestamp_unix_ms ?? '0'),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
  };

  let detectedEvent =
    typeof rec.event === 'string' && rec.event.length > 0
      ? (rec.event as NonNullable<SessionServerFrame__Output['event']>)
      : undefined;

  for (const [camelKey, snakeKey] of SESSION_EVENT_MAPPINGS) {
    const val = rec[camelKey] ?? rec[snakeKey];
    if (val && typeof val === 'object') {
      if (camelKey === 'approvalRequested') {
        const reqObj = val as Record<string, unknown>;
        const rawApproval = reqObj.approval;
        normalized.approvalRequested = rawApproval
          ? {
              ...reqObj,
              approval: normalizePendingApproval(
                rawApproval as Parameters<typeof normalizePendingApproval>[0],
              ),
            }
          : reqObj;
      } else if (camelKey === 'watchAttached') {
        const wa = val as Record<string, unknown>;
        const rawApprovals = wa.pendingApprovals ?? wa.pending_approvals;
        const rawCaps = wa.harnessCapabilities ?? wa.harness_capabilities;
        normalized.watchAttached = {
          ...wa,
          deliveryQueue: normalizeDeliveryQueue(wa.deliveryQueue ?? wa.delivery_queue),
          daemonEpoch: String(wa.daemonEpoch ?? wa.daemon_epoch ?? ''),
          latestSeq: String(wa.latestSeq ?? wa.latest_seq ?? '0'),
          replayFromSeq: String(wa.replayFromSeq ?? wa.replay_from_seq ?? '0'),
          harnessKind: wa.harnessKind ?? wa.harness_kind ?? 'HARNESS_KIND_UNSPECIFIED',
          harnessCapabilities:
            rawCaps !== undefined
              ? normalizeHarnessCapabilities(
                  rawCaps as Parameters<typeof normalizeHarnessCapabilities>[0],
                )
              : null,
          activeTurnId: String(wa.activeTurnId ?? wa.active_turn_id ?? ''),
          turnStatus: wa.turnStatus ?? wa.turn_status ?? 'TURN_STATUS_UNSPECIFIED',
          pendingApprovals: Array.isArray(rawApprovals)
            ? rawApprovals.map((item) =>
                normalizePendingApproval(item as Parameters<typeof normalizePendingApproval>[0]),
              )
            : [],
          configOptions: normalizeSessionConfigOptions(wa.configOptions ?? wa.config_options),
          externalSubagents: normalizeExternalSubagentSnapshots(
            wa.externalSubagents ?? wa.external_subagents,
          ),
          availableCommands: normalizeSlashCommands(
            wa.availableCommands ?? wa.available_commands,
          ),
          controlMode: wa.controlMode ?? wa.control_mode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
          providerId: String(wa.providerId ?? wa.provider_id ?? ''),
          runtimeState: normalizeSessionRuntimeState(wa.runtimeState ?? wa.runtime_state),
          plans: normalizeSessionPlanSnapshots(wa.plans),
          sessionTasks: Array.isArray(wa.sessionTasks ?? wa.session_tasks)
            ? ((wa.sessionTasks ?? wa.session_tasks) as unknown[]).map((item) =>
                normalizeBackgroundTaskSummary(item),
              )
            : [],
          latestContextWindow: normalizeContextWindowMetrics(
            wa.latestContextWindow ?? wa.latest_context_window,
          ),
        };
      } else if (camelKey === 'usageUpdated') {
        const uu = val as Record<string, unknown>;
        normalized.usageUpdated = {
          turnUsage: normalizeSessionUsageMetrics(uu.turnUsage ?? uu.turn_usage),
          sessionTotal: normalizeSessionUsageMetrics(uu.sessionTotal ?? uu.session_total),
          contextWindow: normalizeContextWindowMetrics(uu.contextWindow ?? uu.context_window),
        };
      } else if (camelKey === 'planUpdated') {
        normalized.planUpdated = normalizePlanUpdatedEvent(val);
      } else if (camelKey === 'backgroundTaskUpdated') {
        normalized.backgroundTaskUpdated = normalizeBackgroundTaskSummary(val);
      } else if (camelKey === 'subagentUpdated') {
        const su = val as Record<string, unknown>;
        normalized.subagentUpdated = {
          subagent: su.subagent ? normalizeExternalSubagentSnapshot(su.subagent as Record<string, unknown>) : null,
        };
      } else if (camelKey === 'subagentMessage') {
        const sm = val as Record<string, unknown>;
        normalized.subagentMessage = {
          messageId: String(sm.messageId ?? sm.message_id ?? ''),
          senderSubagentId: String(sm.senderSubagentId ?? sm.sender_subagent_id ?? ''),
          recipientSubagentId: String(sm.recipientSubagentId ?? sm.recipient_subagent_id ?? ''),
          content: String(sm.content ?? ''),
          isChunk: Boolean(sm.isChunk ?? sm.is_chunk),
        };
      } else if (camelKey === 'turnSettled') {
        const ts = val as Record<string, unknown>;
        const rawMeta = ts.errorMetadata ?? ts.error_metadata;
        normalized.turnSettled = {
          ...ts,
          status: ts.status ?? 'TURN_STATUS_UNSPECIFIED',
          errorMessage: String(ts.errorMessage ?? ts.error_message ?? ''),
          turnUsage: normalizeSessionUsageMetrics(ts.turnUsage ?? ts.turn_usage),
          undoCount: Number(ts.undoCount ?? ts.undo_count ?? 0) || 0,
          contextWindow: normalizeContextWindowMetrics(ts.contextWindow ?? ts.context_window),
          errorReason: String(ts.errorReason ?? ts.error_reason ?? ''),
          errorMetadata:
            rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
              ? Object.fromEntries(
                  Object.entries(rawMeta as Record<string, unknown>).filter(
                    (entry): entry is [string, string] => typeof entry[1] === 'string',
                  ),
                )
              : {},
        };
      } else if (camelKey === 'systemNotice') {
        const sn = val as Record<string, unknown>;
        const rawParams = sn.params;
        normalized.systemNotice = {
          level: String(sn.level ?? ''),
          code: String(sn.code ?? ''),
          message: String(sn.message ?? ''),
          params:
            rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
              ? Object.fromEntries(
                  Object.entries(rawParams as Record<string, unknown>).filter(
                    (entry): entry is [string, string] => typeof entry[1] === 'string',
                  ),
                )
              : {},
        };
      } else if (camelKey === 'compactionUpdated') {
        const cu = val as Record<string, unknown>;
        const rawReason = String(cu.errorReason ?? cu.error_reason ?? '').trim();
        const rawMeta = cu.errorMetadata ?? cu.error_metadata;
        const parsedMeta =
          rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
            ? Object.fromEntries(
                Object.entries(rawMeta as Record<string, unknown>).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string',
                ),
              )
            : undefined;
        normalized.compactionUpdated = {
          compactionId: String(cu.compactionId ?? cu.compaction_id ?? ''),
          status: String(cu.status ?? ''),
          summary: String(cu.summary ?? ''),
          errorMessage: String(cu.errorMessage ?? cu.error_message ?? ''),
          ...(rawReason ? { errorReason: rawReason } : {}),
          ...(parsedMeta && Object.keys(parsedMeta).length > 0
            ? { errorMetadata: parsedMeta }
            : {}),
        };
      } else if (camelKey === 'availableCommandsUpdated') {
        const acu = val as Record<string, unknown>;
        normalized.availableCommandsUpdated = {
          commands: normalizeSlashCommands(acu.commands),
        };
      } else if (camelKey === 'sessionRolledBack') {
        const rb = val as Record<string, unknown>;
        const rawTurns = rb.rolledBackTurnIds ?? rb.rolled_back_turn_ids;
        const rawMentions = rb.restoredMentions ?? rb.restored_mentions;
        const rawAttachments = rb.restoredAttachments ?? rb.restored_attachments;
        const rawSkipped = rb.skippedLargeFiles ?? rb.skipped_large_files;
        normalized.sessionRolledBack = {
          mode: rb.mode ?? 'ROLLBACK_MODE_CONVERSATION_ONLY',
          targetTurnId: String(rb.targetTurnId ?? rb.target_turn_id ?? ''),
          rolledBackTurnIds: Array.isArray(rawTurns)
            ? rawTurns.filter((v): v is string => typeof v === 'string')
            : [],
          undoCount: Number(rb.undoCount ?? rb.undo_count ?? 0) || 0,
          redoCount: Number(rb.redoCount ?? rb.redo_count ?? 0) || 0,
          restoredPrompt: String(rb.restoredPrompt ?? rb.restored_prompt ?? ''),
          restoredMentions: Array.isArray(rawMentions)
            ? rawMentions.filter((v): v is string => typeof v === 'string')
            : [],
          restoredAttachments: Array.isArray(rawAttachments) ? rawAttachments : [],
          restoredFilesCount: Number(rb.restoredFilesCount ?? rb.restored_files_count ?? 0) || 0,
          skippedLargeFiles: Array.isArray(rawSkipped)
            ? rawSkipped.filter((v): v is string => typeof v === 'string')
            : [],
        };
      } else if (camelKey === 'sessionRedone') {
        const rd = val as Record<string, unknown>;
        const rawMsgs = rd.restoredMessages ?? rd.restored_messages;
        normalized.sessionRedone = {
          restoredMessages: Array.isArray(rawMsgs) ? rawMsgs : [],
          undoCount: Number(rd.undoCount ?? rd.undo_count ?? 0) || 0,
          redoCount: Number(rd.redoCount ?? rd.redo_count ?? 0) || 0,
          mode: rd.mode ?? 'ROLLBACK_MODE_UNSPECIFIED',
          restoredFilesCount: Number(rd.restoredFilesCount ?? rd.restored_files_count ?? 0) || 0,
        };
      } else if (camelKey === 'controlChanged') {
        const cc = val as Record<string, unknown>;
        normalized.controlChanged = {
          previousMode: cc.previousMode ?? cc.previous_mode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
          currentMode: cc.currentMode ?? cc.current_mode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
          changedByClientId: String(cc.changedByClientId ?? cc.changed_by_client_id ?? ''),
          handbackSummary: String(cc.handbackSummary ?? cc.handback_summary ?? ''),
        };
      } else if (camelKey === 'continuationUpdated') {
        const cu = val as Record<string, unknown>;
        normalized.continuationUpdated = {
          operation: normalizeContinuationOperationProto(cu.operation),
        };
      } else if (camelKey === 'continuationCommitted') {
        const cc = val as Record<string, unknown>;
        const rawUpdatedSession = cc.updatedSession ?? cc.updated_session;
        normalized.continuationCommitted = {
          marker:
            cc.marker && typeof cc.marker === 'object'
              ? normalizeContinuationMarkerProto(cc.marker)
              : null,
          updatedSession:
            rawUpdatedSession && typeof rawUpdatedSession === 'object'
              ? normalizeSessionSummary(rawUpdatedSession as Record<string, unknown>)
              : null,
        };
      } else if (camelKey === 'approvalExecutionChanged') {
        const aec = val as Record<string, unknown>;
        normalized.approvalExecutionChanged = {
          execution: normalizeApprovalExecution(aec.execution),
        };
      } else if (camelKey === 'runtimeStateChanged') {
        const rsc = val as Record<string, unknown>;
        normalized.runtimeStateChanged = {
          runtimeState: normalizeSessionRuntimeState(rsc.runtimeState ?? rsc.runtime_state),
        };
      } else if (camelKey === 'configOptionsUpdated') {
        const updatedObj = val as Record<string, unknown>;
        normalized.configOptionsUpdated = {
          configOptions: normalizeSessionConfigOptions(
            updatedObj.configOptions ?? updatedObj.config_options,
          ),
        };
      } else if (camelKey === 'queueUpdated') {
        const qObj = val as Record<string, unknown>;
        const queue = normalizeDeliveryQueue(qObj);
        normalized.queueUpdated = queue && (queue.paused || queue.deliveryId ||
          queue.issuesComplete || queue.issues.length || queue.steeringIds.length ||
          queue.deliveryState || queue.reason || queue.followUpIds.length)
          ? queue : { steering: queue?.steering ?? [], followUp: queue?.followUp ?? [] };
      } else if (camelKey === 'userTurnCommitted') {
        const utc = val as Record<string, unknown>;
        const sourceIds = utc.sourceDeliveryIds ?? utc.source_delivery_ids;
        normalized.userTurnCommitted = {
          ...utc,
          sourceDeliveryIds: Array.isArray(sourceIds) ? sourceIds : [],
          messageId: String(utc.messageId ?? utc.message_id ?? ''),
          clientCmdId: String(utc.clientCmdId ?? utc.client_cmd_id ?? ''),
          clientId: String(utc.clientId ?? utc.client_id ?? ''),
          prompt: String(utc.prompt ?? ''),
          mentions: Array.isArray(utc.mentions)
            ? utc.mentions.filter((v): v is string => typeof v === 'string')
            : [],
          attachments: Array.isArray(utc.attachments) ? utc.attachments : [],
        };
      } else if (camelKey === 'textDelta' || camelKey === 'thinkingDelta') {
        const d = val as Record<string, unknown>;
        normalized[camelKey] = {
          ...d,
          itemId: String(d.itemId ?? d.item_id ?? ''),
          delta: String(d.delta ?? ''),
          subagentId: String(d.subagentId ?? d.subagent_id ?? ''),
        };
      } else if (camelKey === 'toolCallStarted') {
        const tc = val as Record<string, unknown>;
        normalized.toolCallStarted = {
          ...tc,
          toolCallId: String(tc.toolCallId ?? tc.tool_call_id ?? ''),
          toolName: String(tc.toolName ?? tc.tool_name ?? ''),
          inputJson: String(tc.inputJson ?? tc.input_json ?? ''),
          subagentId: String(tc.subagentId ?? tc.subagent_id ?? ''),
          parentToolCallId: String(tc.parentToolCallId ?? tc.parent_tool_call_id ?? ''),
          linkedSubagentId: String(tc.linkedSubagentId ?? tc.linked_subagent_id ?? ''),
          recognitionTier: String(tc.recognitionTier ?? tc.recognition_tier ?? ''),
          toolMeta: normalizeToolInvocationMeta(tc.toolMeta ?? tc.tool_meta) ?? null,
        };
      } else if (camelKey === 'toolCallDelta') {
        const tc = val as Record<string, unknown>;
        normalized.toolCallDelta = {
          ...tc,
          toolCallId: String(tc.toolCallId ?? tc.tool_call_id ?? ''),
          toolName: String(tc.toolName ?? tc.tool_name ?? ''),
          outputDelta: String(tc.outputDelta ?? tc.output_delta ?? ''),
          isStderr: Boolean(tc.isStderr ?? tc.is_stderr),
          subagentId: String(tc.subagentId ?? tc.subagent_id ?? ''),
        };
      } else if (camelKey === 'toolCallCompleted') {
        const tc = val as Record<string, unknown>;
        normalized.toolCallCompleted = {
          ...tc,
          toolCallId: String(tc.toolCallId ?? tc.tool_call_id ?? ''),
          toolName: String(tc.toolName ?? tc.tool_name ?? ''),
          output: String(tc.output ?? ''),
          isError: Boolean(tc.isError ?? tc.is_error),
          durationMs: String(tc.durationMs ?? tc.duration_ms ?? '0'),
          subagentId: String(tc.subagentId ?? tc.subagent_id ?? ''),
          linkedSubagentId: String(tc.linkedSubagentId ?? tc.linked_subagent_id ?? ''),
          toolMeta: normalizeToolInvocationMeta(tc.toolMeta ?? tc.tool_meta) ?? null,
        };
      } else if (camelKey === 'nativeToolUpdated') {
        const ntu = val as Record<string, unknown>;
        const rawMeta = normalizeToolInvocationMeta(ntu.toolMeta ?? ntu.tool_meta) ?? null;
        const synthetic = Boolean(ntu.synthetic ?? rawMeta?.synthetic);
        const toolMeta =
          rawMeta && synthetic && !rawMeta.synthetic ? { ...rawMeta, synthetic: true } : rawMeta;
        normalized.nativeToolUpdated = {
          toolCallId: String(ntu.toolCallId ?? ntu.tool_call_id ?? ''),
          nativeExecutionId: String(
            ntu.nativeExecutionId ?? ntu.native_execution_id ?? toolMeta?.nativeExecutionId ?? '',
          ),
          subagentId: String(ntu.subagentId ?? ntu.subagent_id ?? ''),
          toolMeta,
          synthetic,
        };
      } else if (camelKey === 'quickShellUpdated') {
        normalized.quickShellUpdated = normalizeQuickShellUpdatedEvent(val);
      } else {
        normalized[camelKey] = val;
      }

      if (!detectedEvent) {
        detectedEvent = camelKey;
      }
    }
  }

  if (detectedEvent) {
    normalized.event = detectedEvent;
  }

  return normalized as unknown as SessionServerFrame__Output;
}

/**
 * 兼容 Connect-Web JSON 返回的 camelCase / snake_case 通知帧并补齐 oneof 判别字段 `payload`。
 *
 * @remarks
 * 显式归一化 `subSessionChanged`（`sub_session_changed`）、`approvalPending`（含 `originSessionId`、
 * `parentSessionId`、`expandsParentScope`）、`approvalResolved` 与 `projectTopologyChanged`。
 */
export function normalizeNoticeFrame(
  raw: NoticeFrame__Output | Record<string, unknown>,
): NoticeFrame__Output {
  const rec = raw as Record<string, unknown>;
  const normalized: Record<string, unknown> = {
    ...rec,
    noticeId: String(rec.noticeId ?? rec.notice_id ?? '0'),
    timestampUnixMs: String(rec.timestampUnixMs ?? rec.timestamp_unix_ms ?? '0'),
  };

  const rawPayloadTag = typeof rec.payload === 'string' ? rec.payload : undefined;
  let detectedPayload: string | undefined = rawPayloadTag;
  if (rawPayloadTag) {
    const mapped = NOTICE_PAYLOAD_MAPPINGS.find(([, snake]) => snake === rawPayloadTag);
    if (mapped) {
      detectedPayload = mapped[0];
    }
  }
  for (const [camelKey, snakeKey] of NOTICE_PAYLOAD_MAPPINGS) {
    const val = rec[camelKey] ?? rec[snakeKey];
    if (val && typeof val === 'object') {
      if (camelKey === 'daemonStatus') {
        const ds = val as Record<string, unknown>;
        const rawMeta = ds.errorMetadata ?? ds.error_metadata;
        normalized.daemonStatus = {
          daemonEpoch: String(ds.daemonEpoch ?? ds.daemon_epoch ?? ''),
          level: String(ds.level ?? ''),
          message: String(ds.message ?? ''),
          errorReason: String(ds.errorReason ?? ds.error_reason ?? ''),
          errorMetadata:
            rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
              ? Object.fromEntries(
                  Object.entries(rawMeta as Record<string, unknown>).filter(
                    (entry): entry is [string, string] => typeof entry[1] === 'string',
                  ),
                )
              : {},
        };
      } else if (camelKey === 'repoRenameProposal') {
        const proposal = val as Record<string, unknown>;
        normalized.repoRenameProposal = {
          sessionId: String(proposal.sessionId ?? proposal.session_id ?? ''),
          repoId: String(proposal.repoId ?? proposal.repo_id ?? ''),
          proposalId: String(proposal.proposalId ?? proposal.proposal_id ?? ''),
          currentName: String(proposal.currentName ?? proposal.current_name ?? ''),
          suggestedName: String(proposal.suggestedName ?? proposal.suggested_name ?? ''),
          revision: String(proposal.revision ?? '0'),
          expiresUnixMs: String(proposal.expiresUnixMs ?? proposal.expires_unix_ms ?? '0'),
        };
      } else if (camelKey === 'repoDescription') {
        const description = val as Record<string, unknown>;
        normalized.repoDescription = {
          repoId: String(description.repoId ?? description.repo_id ?? ''),
          updated: description.updated === true,
        };
      } else if (camelKey === 'projectTopologyChanged') {
        const topo = val as Record<string, unknown>;
        normalized.projectTopologyChanged = {
          projectId: String(topo.projectId ?? topo.project_id ?? ''),
          action: String(topo.action ?? ''),
          mountId: String(topo.mountId ?? topo.mount_id ?? ''),
          mountAlias: String(topo.mountAlias ?? topo.mount_alias ?? ''),
          activeTargetPath: String(topo.activeTargetPath ?? topo.active_target_path ?? ''),
          activeWorktreeBranch: String(
            topo.activeWorktreeBranch ?? topo.active_worktree_branch ?? '',
          ),
          layoutMode: String(topo.layoutMode ?? topo.layout_mode ?? ''),
          isWorktree: Boolean(topo.isWorktree ?? topo.is_worktree),
          mountKind: String(topo.mountKind ?? topo.mount_kind ?? ''),
          remoteUrl: String(topo.remoteUrl ?? topo.remote_url ?? ''),
        };
      } else if (camelKey === 'tempCloneProgress') {
        normalized.tempCloneProgress = normalizeTempCloneProgressNotice(
          val as Record<string, unknown>,
        );
      } else if (camelKey === 'worktreeDiscovered') {
        normalized.worktreeDiscovered = normalizeWorktreeDiscoveredNotice(
          val as Record<string, unknown>,
        );
      } else if (camelKey === 'sessionChanged') {
        const changed = val as Record<string, unknown>;
        normalized.sessionChanged = {
          ...changed,
          sessionId: String(changed.sessionId ?? changed.session_id ?? ''),
          spawnedBySessionId: String(changed.spawnedBySessionId ?? changed.spawned_by_session_id ?? ''),
          turnStatus: changed.turnStatus ?? changed.turn_status ?? 'TURN_STATUS_UNSPECIFIED',
          latestSeq: String(changed.latestSeq ?? changed.latest_seq ?? '0'),
          previewSummary: String(changed.previewSummary ?? changed.preview_summary ?? ''),
          errorSummary: String(changed.errorSummary ?? changed.error_summary ?? ''),
          waitingForDecision: Boolean(changed.waitingForDecision ?? changed.waiting_for_decision),
          editDiff: normalizeSessionEditDiff(changed.editDiff ?? changed.edit_diff),
        };
      } else if (camelKey === 'subSessionChanged') {
        const sub = val as Record<string, unknown>;
        normalized.subSessionChanged = {
          sessionId: String(sub.sessionId ?? sub.session_id ?? ''),
          parentSessionId: String(sub.parentSessionId ?? sub.parent_session_id ?? ''),
          action: String(sub.action ?? ''),
          subsessionState: String(sub.subsessionState ?? sub.subsession_state ?? ''),
          title: String(sub.title ?? ''),
          controlMode: sub.controlMode ?? sub.control_mode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
          harnessKind: sub.harnessKind ?? sub.harness_kind ?? 'HARNESS_KIND_UNSPECIFIED',
          modelId: String(sub.modelId ?? sub.model_id ?? ''),
        };
      } else if (camelKey === 'approvalPending') {
        const ap = val as Record<string, unknown>;
        normalized.approvalPending = {
          sessionId: String(ap.sessionId ?? ap.session_id ?? ''),
          approvalId: String(ap.approvalId ?? ap.approval_id ?? ''),
          toolCallId: String(ap.toolCallId ?? ap.tool_call_id ?? ''),
          toolName: String(ap.toolName ?? ap.tool_name ?? ''),
          summary: String(ap.summary ?? ''),
          originSessionId: String(ap.originSessionId ?? ap.origin_session_id ?? ''),
          parentSessionId: String(ap.parentSessionId ?? ap.parent_session_id ?? ''),
          expandsParentScope: Boolean(ap.expandsParentScope ?? ap.expands_parent_scope),
          subagentId: String(ap.subagentId ?? ap.subagent_id ?? ''),
          subagentTitle: String(ap.subagentTitle ?? ap.subagent_title ?? ''),
          interactionKind: String(ap.interactionKind ?? ap.interaction_kind ?? ''),
          originHarnessKind: ap.originHarnessKind ?? ap.origin_harness_kind ?? 'HARNESS_KIND_UNSPECIFIED',
          originModelId: String(ap.originModelId ?? ap.origin_model_id ?? ''),
          originTitle: String(ap.originTitle ?? ap.origin_title ?? ''),
          decisionContext: String(ap.decisionContext ?? ap.decision_context ?? ''),
        };
      } else if (camelKey === 'approvalResolved') {
        const ar = val as Record<string, unknown>;
        normalized.approvalResolved = {
          sessionId: String(ar.sessionId ?? ar.session_id ?? ''),
          approvalId: String(ar.approvalId ?? ar.approval_id ?? ''),
          decision: ar.decision ?? 'APPROVAL_DECISION_KIND_UNSPECIFIED',
          resolvedByClientId: String(ar.resolvedByClientId ?? ar.resolved_by_client_id ?? ''),
        };
      } else if (camelKey === 'daemonUpdate') {
        const du = val as Record<string, unknown>;
        normalized.daemonUpdate = {
          daemonEpoch: String(du.daemonEpoch ?? du.daemon_epoch ?? ''),
          stage: du.stage ?? 'DAEMON_UPDATE_STAGE_UNSPECIFIED',
          targetVersion: String(du.targetVersion ?? du.target_version ?? ''),
          triggeredByClientId: String(du.triggeredByClientId ?? du.triggered_by_client_id ?? ''),
          message: String(du.message ?? ''),
        };
      } else if (camelKey === 'quotaThreshold') {
        const qt = val as Record<string, unknown>;
        const rawUsed = Number(qt.usedPercent ?? qt.used_percent ?? 0);
        normalized.quotaThreshold = {
          providerId: String(qt.providerId ?? qt.provider_id ?? ''),
          displayName: String(qt.displayName ?? qt.display_name ?? ''),
          windowId: String(qt.windowId ?? qt.window_id ?? ''),
          usedPercent: Number.isFinite(rawUsed) ? rawUsed : 0,
          resetsAtUnixMs: String(qt.resetsAtUnixMs ?? qt.resets_at_unix_ms ?? '0'),
          level: String(qt.level ?? ''),
        };
      } else if (camelKey === 'noticeGap') {
        const ng = val as Record<string, unknown>;
        const rawDomains = ng.requiredResyncDomains ?? ng.required_resync_domains;
        const recov = ng.recovery as Record<string, unknown> | undefined;
        normalized.noticeGap = {
          requestedAfterNoticeId: String(
            ng.requestedAfterNoticeId ?? ng.requested_after_notice_id ?? '0',
          ),
          earliestAvailableNoticeId: String(
            ng.earliestAvailableNoticeId ?? ng.earliest_available_notice_id ?? '0',
          ),
          latestNoticeId: String(ng.latestNoticeId ?? ng.latest_notice_id ?? '0'),
          reason: String(ng.reason ?? ''),
          requiredResyncDomains: Array.isArray(rawDomains)
            ? rawDomains.filter((item): item is string => typeof item === 'string')
            : [],
          recovery: recov
            ? {
                daemonEpoch: String(recov.daemonEpoch ?? recov.daemon_epoch ?? ''),
                earliestAvailableSeq: String(
                  recov.earliestAvailableSeq ?? recov.earliest_available_seq ?? '0',
                ),
                latestSeq: String(recov.latestSeq ?? recov.latest_seq ?? '0'),
                replayComplete: Boolean(recov.replayComplete ?? recov.replay_complete),
                snapshotRequired: Boolean(recov.snapshotRequired ?? recov.snapshot_required),
              }
            : null,
        };
      } else if (camelKey === 'configChanged') {
        const cc = val as Record<string, unknown>;
        normalized.configChanged = {
          scope: String(cc.scope ?? 'all'),
          revision: String(cc.revision ?? '0'),
        };
      } else if (camelKey === 'harnessCatalogChanged') {
        const hc = val as Record<string, unknown>;
        normalized.harnessCatalogChanged = {
          providerId: String(hc.providerId ?? hc.provider_id ?? ''),
          action: String(hc.action ?? ''),
        };
      } else if (camelKey === 'repoLibraryChanged') {
        const rc = val as Record<string, unknown>;
        normalized.repoLibraryChanged = {
          repoId: String(rc.repoId ?? rc.repo_id ?? ''),
          action: String(rc.action ?? ''),
        };
      } else if (camelKey === 'backgroundTask') {
        const bt = val as Record<string, unknown>;
        normalized.backgroundTask = {
          taskId: String(bt.taskId ?? bt.task_id ?? ''),
          sessionId: String(bt.sessionId ?? bt.session_id ?? ''),
          workspaceRoot: String(bt.workspaceRoot ?? bt.workspace_root ?? ''),
          scope: normalizeTaskScope(bt.scope),
          status: normalizeTaskStatus(bt.status),
          title: String(bt.title ?? ''),
        };
      } else if (camelKey === 'automationChanged') {
        const ac = val as Record<string, unknown>;
        normalized.automationChanged = {
          scheduleId: String(ac.scheduleId ?? ac.schedule_id ?? ''),
          runId: String(ac.runId ?? ac.run_id ?? ''),
          action: String(ac.action ?? ''),
          revision: String(ac.revision ?? '0'),
          state: String(ac.state ?? ''),
        };
      } else if (camelKey === 'artifactChanged') {
        const art = val as Record<string, unknown>;
        normalized.artifactChanged = {
          artifactId: String(art.artifactId ?? art.artifact_id ?? ''),
          projectId: String(art.projectId ?? art.project_id ?? ''),
          sessionId: String(art.sessionId ?? art.session_id ?? ''),
          action: String(art.action ?? ''),
          typeName: String(art.typeName ?? art.type_name ?? ''),
          title: String(art.title ?? ''),
          headVersion: String(art.headVersion ?? art.head_version ?? '0'),
          seenVersion: String(art.seenVersion ?? art.seen_version ?? '0'),
        };
      } else if (camelKey === 'directEndpointsChanged') {
        const dec = val as Record<string, unknown>;
        const rawEps = dec.directEndpoints ?? dec.direct_endpoints;
        normalized.directEndpointsChanged = {
          directEndpoints: Array.isArray(rawEps)
            ? rawEps
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .map((item) => ({
                  kind: String(item.kind ?? ''),
                  addr: String(item.addr ?? ''),
                }))
            : [],
          certSha256: String(dec.certSha256 ?? dec.cert_sha256 ?? ''),
          updatedUnixMs: String(dec.updatedUnixMs ?? dec.updated_unix_ms ?? '0'),
        };
      } else if (camelKey === 'pluginWindowCommand') {
        const pwc = val as Record<string, unknown>;
        const rawAlwaysOnTop = pwc.alwaysOnTop ?? pwc.always_on_top;
        const rawResizable = pwc.resizable;
        const rawVisible = pwc.visible;
        const rawSummary = pwc.summary;
        const summaryObj =
          rawSummary && typeof rawSummary === 'object'
            ? (rawSummary as Record<string, unknown>)
            : null;
        normalized.pluginWindowCommand = {
          pluginId: String(pwc.pluginId ?? pwc.plugin_id ?? ''),
          workspaceRoot: String(pwc.workspaceRoot ?? pwc.workspace_root ?? ''),
          sessionId: String(pwc.sessionId ?? pwc.session_id ?? ''),
          op: String(pwc.op ?? 'open'),
          windowKey: String(pwc.windowKey ?? pwc.window_key ?? ''),
          preset: String(pwc.preset ?? 'panel'),
          blueprintKey: String(pwc.blueprintKey ?? pwc.blueprint_key ?? ''),
          title: String(pwc.title ?? ''),
          viewId: String(pwc.viewId ?? pwc.view_id ?? ''),
          entry: String(pwc.entry ?? ''),
          stateJson: String(pwc.stateJson ?? pwc.state_json ?? ''),
          preferredWidth: Number(pwc.preferredWidth ?? pwc.preferred_width ?? 0) || 0,
          preferredHeight: Number(pwc.preferredHeight ?? pwc.preferred_height ?? 0) || 0,
          ...(typeof rawAlwaysOnTop === 'boolean' ? { alwaysOnTop: rawAlwaysOnTop } : {}),
          ...(typeof rawResizable === 'boolean' ? { resizable: rawResizable } : {}),
          userInitiated: Boolean(pwc.userInitiated ?? pwc.user_initiated),
          ...(typeof rawVisible === 'boolean' ? { visible: rawVisible } : {}),
          summary: summaryObj
            ? {
                tone: String(summaryObj.tone ?? 'default'),
                title: String(summaryObj.title ?? ''),
                subtitle: String(summaryObj.subtitle ?? ''),
                badgeCount: Number(summaryObj.badgeCount ?? summaryObj.badge_count ?? 0) || 0,
                targetSessionId: String(
                  summaryObj.targetSessionId ?? summaryObj.target_session_id ?? '',
                ),
              }
            : null,
          refreshView: Boolean(pwc.refreshView ?? pwc.refresh_view),
        };
      } else {
        normalized[camelKey] = val;
      }
      if (!detectedPayload) {
        detectedPayload = camelKey;
      }
    }
  }

  if (detectedPayload) {
    normalized.payload = detectedPayload;
  }
  return normalized as unknown as NoticeFrame__Output;
}

const CALLBACK_TOPIC_BY_NUM = [
  'CALLBACK_TOPIC_UNSPECIFIED',
  'CALLBACK_TOPIC_TOOL_EDIT_PROGRESS',
  'CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED',
  'CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS',
] as const;

/** 将 Connect JSON 或 Proto 形态的瞬时回调帧归一化为标准 {@link CallbackFrame__Output}。 */
export function normalizeCallbackFrame(
  raw: CallbackFrame__Output | Record<string, unknown>,
): CallbackFrame__Output {
  const src = raw as Record<string, unknown>;
  const heartbeatRaw = (src.heartbeat ?? null) as Record<string, unknown> | null;
  const toolEditRaw = (src.toolEditProgress ?? src.tool_edit_progress ?? null) as Record<
    string,
    unknown
  > | null;
  const workspaceDiffRaw = (src.workspaceDiffChanged ??
    src.workspace_diff_changed ??
    null) as Record<string, unknown> | null;
  const pluginToolProgressRaw = src.pluginToolProgress ?? src.plugin_tool_progress ?? null;
  const normalizedPluginToolProgress = pluginToolProgressRaw
    ? normalizePluginToolProgressCallback(pluginToolProgressRaw)
    : null;
  const normalizedTopic: CallbackFrame__Output['topic'] =
    typeof src.topic === 'number' && src.topic >= 0 && src.topic < CALLBACK_TOPIC_BY_NUM.length
      ? CALLBACK_TOPIC_BY_NUM[src.topic]!
      : (String(src.topic ?? 'CALLBACK_TOPIC_UNSPECIFIED') as CallbackFrame__Output['topic']);

  const normalizeGitChange = (item: Record<string, unknown>) => ({
    path: String(item.path ?? ''),
    status: String(item.status ?? ''),
    staged: Boolean(item.staged ?? false),
    oldPath: String(item.oldPath ?? item.old_path ?? ''),
    additions: Number(item.additions ?? 0) || 0,
    deletions: Number(item.deletions ?? 0) || 0,
    hasStats: Boolean(item.hasStats ?? item.has_stats ?? false),
    isBinary: Boolean(item.isBinary ?? item.is_binary ?? false),
    stagedAdditions: Number(item.stagedAdditions ?? item.staged_additions ?? 0) || 0,
    stagedDeletions: Number(item.stagedDeletions ?? item.staged_deletions ?? 0) || 0,
    hasStagedStats: Boolean(item.hasStagedStats ?? item.has_staged_stats ?? false),
    stagedIsBinary: Boolean(item.stagedIsBinary ?? item.staged_is_binary ?? false),
  });

  const normalizeFileDiff = (item: Record<string, unknown>) => ({
    unifiedDiff: String(item.unifiedDiff ?? item.unified_diff ?? ''),
    additions: Number(item.additions ?? 0) || 0,
    deletions: Number(item.deletions ?? 0) || 0,
    hunkCount: Number(item.hunkCount ?? item.hunk_count ?? 0) || 0,
    isBinary: Boolean(item.isBinary ?? item.is_binary ?? false),
    truncated: Boolean(item.truncated ?? false),
  });

  const normalizedWorkspaceDiff = workspaceDiffRaw
    ? {
        workspaceRoot: String(
          workspaceDiffRaw.workspaceRoot ?? workspaceDiffRaw.workspace_root ?? '',
        ),
        revision: String(workspaceDiffRaw.revision ?? '0'),
        gitMetaChanged: Boolean(
          workspaceDiffRaw.gitMetaChanged ?? workspaceDiffRaw.git_meta_changed ?? false,
        ),
        changedPaths: Array.isArray(
          workspaceDiffRaw.changedPaths ?? workspaceDiffRaw.changed_paths,
        )
          ? (
              (workspaceDiffRaw.changedPaths ?? workspaceDiffRaw.changed_paths) as unknown[]
            ).map((p) => String(p ?? ''))
          : [],
        fileUpdates: Array.isArray(
          workspaceDiffRaw.fileUpdates ?? workspaceDiffRaw.file_updates,
        )
          ? ((workspaceDiffRaw.fileUpdates ?? workspaceDiffRaw.file_updates) as Record<
              string,
              unknown
            >[]).map((u) => {
              const changeRaw = (u.change ?? null) as Record<string, unknown> | null;
              const diffRaw = (u.diff ?? null) as Record<string, unknown> | null;
              return {
                relativePath: String(u.relativePath ?? u.relative_path ?? ''),
                staged: Boolean(u.staged ?? false),
                removed: Boolean(u.removed ?? false),
                change: changeRaw ? normalizeGitChange(changeRaw) : null,
                diff: diffRaw ? normalizeFileDiff(diffRaw) : null,
                diffOmitted: Boolean(u.diffOmitted ?? u.diff_omitted ?? false),
              };
            })
          : [],
        overflow: Boolean(workspaceDiffRaw.overflow ?? false),
        branch: String(workspaceDiffRaw.branch ?? ''),
        headCommit: String(workspaceDiffRaw.headCommit ?? workspaceDiffRaw.head_commit ?? ''),
        ahead: Number(workspaceDiffRaw.ahead ?? 0) || 0,
        behind: Number(workspaceDiffRaw.behind ?? 0) || 0,
        hasGitSummary: Boolean(
          workspaceDiffRaw.hasGitSummary ?? workspaceDiffRaw.has_git_summary ?? false,
        ),
      }
    : null;

  const normalized: CallbackFrame__Output = {
    callbackId: String(src.callbackId ?? src.callback_id ?? '0'),
    timestampUnixMs: String(src.timestampUnixMs ?? src.timestamp_unix_ms ?? '0'),
    sessionId: String(src.sessionId ?? src.session_id ?? ''),
    turnId: String(src.turnId ?? src.turn_id ?? ''),
    topic: normalizedTopic,
    heartbeat: heartbeatRaw
      ? {
          daemonEpoch: String(heartbeatRaw.daemonEpoch ?? heartbeatRaw.daemon_epoch ?? ''),
        }
      : null,
    toolEditProgress: toolEditRaw
      ? {
          toolCallId: String(toolEditRaw.toolCallId ?? toolEditRaw.tool_call_id ?? ''),
          toolName: String(toolEditRaw.toolName ?? toolEditRaw.tool_name ?? ''),
          subagentId: String(toolEditRaw.subagentId ?? toolEditRaw.subagent_id ?? ''),
          targetPath: String(toolEditRaw.targetPath ?? toolEditRaw.target_path ?? ''),
          addedLines: Number(toolEditRaw.addedLines ?? toolEditRaw.added_lines ?? 0) || 0,
          removedLines: Number(toolEditRaw.removedLines ?? toolEditRaw.removed_lines ?? 0) || 0,
          streamedBytes: String(toolEditRaw.streamedBytes ?? toolEditRaw.streamed_bytes ?? '0'),
          elapsedMs: String(toolEditRaw.elapsedMs ?? toolEditRaw.elapsed_ms ?? '0'),
          previewSnippet: String(toolEditRaw.previewSnippet ?? toolEditRaw.preview_snippet ?? ''),
          previewTruncated: Boolean(
            toolEditRaw.previewTruncated ?? toolEditRaw.preview_truncated ?? false,
          ),
        }
      : null,
    workspaceDiffChanged: normalizedWorkspaceDiff,
    pluginToolProgress: normalizedPluginToolProgress,
  };

  if (normalized.pluginToolProgress) {
    normalized.payload = 'pluginToolProgress';
  } else if (normalized.workspaceDiffChanged) {
    normalized.payload = 'workspaceDiffChanged';
  } else if (normalized.toolEditProgress) {
    normalized.payload = 'toolEditProgress';
  } else if (normalized.heartbeat) {
    normalized.payload = 'heartbeat';
  }
  return normalized;
}

function isFatalWebNoticeError(err: unknown, message: string): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  if (
    code === 'unauthenticated' ||
    code === 'permission_denied' ||
    code === 'pubkey_mismatch' ||
    code === 'tofu_storage_error'
  ) {
    return true;
  }
  return /\b(?:unauthenticated|permission_denied|401|403)\b|cert(?:ificate)?[\s_-]*fingerprint|tofu[\s_-]*mismatch|pubkey[\s_-]*mismatch/i.test(
    message,
  );
}
