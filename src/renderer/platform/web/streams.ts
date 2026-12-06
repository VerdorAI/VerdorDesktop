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
  normalizeCreateSessionStreamFrame,
  normalizePendingApproval,
  normalizeSessionConfigOptions,
  type ConnectionState,
  type CreateSessionInput,
  type CreateSessionStreamEnvelope,
  type NoticeFrame__Output,
  type SerializedBackgroundFrame,
  type SessionServerFrame__Output,
  type SessionSnapshotRefreshEvent,
  type StreamErrorEvent,
} from '@shared/types/index';
import {
  createRendererStreamBatcher,
  type RendererStreamBatcher,
} from '@/entities/timeline/batcher';
import { consumeBackgroundStream } from './background-stream';
import type { ConnectEndpointConfig } from './rpc';

// ==============================
// 内部流管理中心类（@internal）
// ==============================

/**
 * 封装纯 Web 运行时所有推流订阅、中止控制器与微批帧合并器的内部协调器。
 *
 * @internal
 */
export class WebStreamHub {
  private readonly connectionListeners = new Set<(state: ConnectionState) => void>();
  private readonly noticeListeners = new Set<(frame: NoticeFrame__Output) => void>();
  private readonly sessionFrameListeners = new Set<(frame: SessionServerFrame__Output) => void>();
  private readonly bootstrapFrameListeners = new Set<
    (envelope: CreateSessionStreamEnvelope) => void
  >();
  private readonly snapshotRefreshListeners = new Set<
    (payload: SessionSnapshotRefreshEvent) => void
  >();
  private readonly backgroundFrameListeners = new Set<
    (frame: SerializedBackgroundFrame) => void
  >();
  private readonly streamErrorListeners = new Set<(info: StreamErrorEvent) => void>();

  private readonly sessionStreams = new Map<string, AbortController>();
  private readonly bootstrapStreams = new Map<string, AbortController>();
  private readonly backgroundStreams = new Map<string, AbortController>();
  private noticeStream: AbortController | null = null;
  private readonly frameBatcher: RendererStreamBatcher;

  /**
   * 构造流管理中心并初始化 16–32ms / 64KB 微批合并器。
   *
   * @param streamBatchWindowMs - 可选微批时间窗（毫秒，默认 `20`）
   */
  constructor(streamBatchWindowMs = 20) {
    this.frameBatcher = createRendererStreamBatcher({
      windowMs: streamBatchWindowMs,
      onFlush: (frames) => {
        for (const frame of frames) {
          for (const listener of this.sessionFrameListeners) {
            listener(frame);
          }
        }
      },
    });
  }

  /** 向所有已注册的连接状态监听器广播最新状态。 */
  emitConnectionState(next: ConnectionState): void {
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }

  /** 将守护进程通知帧归一化后分发给全部通知监听器（兼容 camelCase 与 snake_case 载荷）。 */
  ingestNoticeFrame(raw: NoticeFrame__Output | Record<string, unknown>): void {
    const normalized = normalizeNoticeFrame(raw);
    for (const listener of this.noticeListeners) {
      listener(normalized);
    }
  }

  /** 启动或重启全局通知流订阅（`NoticeService/WatchNotices`）。 */
  startWatchNotices(endpoint: ConnectEndpointConfig, afterNoticeId: string | number = 0): void {
    this.stopWatchNotices();
    if (!endpoint.baseUrl) return;
    const controller = new AbortController();
    this.noticeStream = controller;
    void this.consumeNoticeStream(String(afterNoticeId), endpoint, controller.signal).finally(() => {
      if (this.noticeStream === controller) {
        this.noticeStream = null;
      }
    });
  }

  /** 幂等停止当前全局通知流订阅。 */
  stopWatchNotices(): void {
    if (this.noticeStream) {
      this.noticeStream.abort();
      this.noticeStream = null;
    }
  }

  /** 将原始会话帧归一化后压入内置微批合并器；非增量关键帧将立即直通刷新。 */
  ingestSessionFrame(frame: SessionServerFrame__Output): void {
    this.frameBatcher.push(normalizeSessionServerFrame(frame));
  }

  /** 立即冲刷尚未派发的待合并会话增量帧。 */
  flushPendingSessionFrames(): void {
    this.frameBatcher.flush();
  }

  /**
   * 启动或重启指定会话的服务端流式消费循环；同一 `sessionId` 会先中止旧流避免重复消费。
   */
  watchSession(
    sessionId: string,
    afterSeq: string | number,
    endpoint: ConnectEndpointConfig,
  ): { watching: boolean } {
    const existing = this.sessionStreams.get(sessionId);
    if (existing) existing.abort();

    const controller = new AbortController();
    this.sessionStreams.set(sessionId, controller);

    // Connect-Web 服务端流入口（连接未建立或服务端关闭流时安全结束）
    if (endpoint.baseUrl) {
      void this.consumeSessionStream(sessionId, String(afterSeq), endpoint, controller.signal);
    }

    return { watching: true };
  }

  /** 停止并移除指定会话的流订阅控制器。 */
  unwatchSession(sessionId: string): void {
    const ctrl = this.sessionStreams.get(sessionId);
    if (ctrl) {
      ctrl.abort();
      this.sessionStreams.delete(sessionId);
    }
  }

  /** 从指定偏移量开始订阅后台任务，同一任务的新订阅替换旧订阅。 */
  watchBackground(
    taskId: string,
    afterOffset: string | number,
    endpoint: ConnectEndpointConfig,
  ): { watching: boolean } {
    this.unwatchBackground(taskId);
    if (!endpoint.baseUrl) return { watching: false };

    const controller = new AbortController();
    this.backgroundStreams.set(taskId, controller);
    void consumeBackgroundStream(taskId, String(afterOffset), endpoint, controller.signal, (frame) => {
      for (const listener of this.backgroundFrameListeners) {
        if (controller.signal.aborted) break;
        listener(frame);
      }
    }).finally(() => {
      if (this.backgroundStreams.get(taskId) === controller) this.backgroundStreams.delete(taskId);
    });
    return { watching: true };
  }

  /** 停止并移除指定后台任务的流订阅控制器。 */
  unwatchBackground(taskId: string): void {
    const ctrl = this.backgroundStreams.get(taskId);
    if (ctrl) {
      ctrl.abort();
      this.backgroundStreams.delete(taskId);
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

  /** 注册守护进程通知帧监听器并返回幂等注销函数。 */
  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void {
    this.noticeListeners.add(cb);
    return () => {
      this.noticeListeners.delete(cb);
      if (this.noticeListeners.size === 0) {
        this.stopWatchNotices();
      }
    };
  }

  /** 注册会话增量帧监听器并返回幂等注销函数。 */
  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void {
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
  ): { requestId: string } {
    const requestId =
      clientRequestId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-bs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    this.cancelCreateSessionStream(requestId);

    const controller = new AbortController();
    this.bootstrapStreams.set(requestId, controller);
    void this.consumeBootstrapStream(requestId, req, endpoint, controller.signal).finally(() => {
      if (this.bootstrapStreams.get(requestId) === controller) {
        this.bootstrapStreams.delete(requestId);
      }
    });
    return { requestId };
  }

  /** 主动中止指定 `requestId` 的流式冷启动建会请求。 */
  cancelCreateSessionStream(requestId: string): void {
    const ctrl = this.bootstrapStreams.get(requestId);
    if (ctrl) {
      this.bootstrapStreams.delete(requestId);
      ctrl.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'cancelled by client',
      });
    }
  }

  /** 注册快照刷新通知监听器并返回幂等注销函数。 */
  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void {
    this.snapshotRefreshListeners.add(cb);
    return () => {
      this.snapshotRefreshListeners.delete(cb);
    };
  }

  /** 注册后台任务输出帧监听器并返回幂等注销函数。 */
  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void {
    this.backgroundFrameListeners.add(cb);
    return () => {
      this.backgroundFrameListeners.delete(cb);
    };
  }

  /** 注册流异常事件监听器并返回幂等注销函数。 */
  onStreamError(cb: (info: StreamErrorEvent) => void): () => void {
    this.streamErrorListeners.add(cb);
    return () => {
      this.streamErrorListeners.delete(cb);
    };
  }

  /** 断开连接时中止全部活动流并冲刷微批队列中剩余帧。 */
  abortAllStreamsAndFlush(): void {
    this.stopWatchNotices();
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    for (const [requestId, ctrl] of this.bootstrapStreams.entries()) {
      ctrl.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'connection closed',
      });
    }
    this.bootstrapStreams.clear();
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.backgroundStreams.clear();
    this.frameBatcher.flush();
  }

  /** 销毁批处理器并中止所有后台与会话流订阅（重复调用幂等）。 */
  dispose(): void {
    this.stopWatchNotices();
    this.frameBatcher.dispose();
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    for (const [requestId, ctrl] of this.bootstrapStreams.entries()) {
      ctrl.abort();
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'CANCELLED',
        error: 'disposed',
      });
    }
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    this.bootstrapStreams.clear();
    this.backgroundStreams.clear();
  }

  private emitBootstrapEnvelope(envelope: CreateSessionStreamEnvelope): void {
    for (const listener of this.bootstrapFrameListeners) {
      listener(envelope);
    }
  }

  private async consumeBootstrapStream(
    requestId: string,
    req: CreateSessionInput,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
  ): Promise<void> {
    const fetcher = endpoint.fetchImpl ?? globalThis.fetch;
    if (!endpoint.baseUrl || typeof fetcher !== 'function') {
      this.emitBootstrapEnvelope({
        requestId,
        done: true,
        errorCode: 'UNAVAILABLE',
        error: '当前 Web 客户端尚未连接至远端 Daemon 节点',
      });
      return;
    }

    const url = `${endpoint.baseUrl}/verdor.core.v1.SessionService/CreateSessionStream`;
    const bodyJson = JSON.stringify({
      workspaceRoot: req.workspaceRoot ?? '',
      harnessKind: req.harnessKind,
      title: req.title ?? '',
      worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
      worktreeBranch: req.worktreeBranch ?? '',
      modelProvider: req.modelProvider ?? '',
      modelId: req.modelId ?? '',
      harnessOptions: req.harnessOptions ? { ...req.harnessOptions } : {},
      projectId: req.projectId ?? '',
      repoIds: req.repoIds ? [...req.repoIds] : [],
      parentSessionId: req.parentSessionId ?? '',
      spawnPurpose: req.spawnPurpose ?? '',
    });

    try {
      const baseHeaders: Record<string, string> = {
        'Connect-Protocol-Version': '1',
      };
      if (endpoint.bearerToken) {
        baseHeaders.Authorization = `Bearer ${endpoint.bearerToken}`;
      }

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
                      this.emitBootstrapEnvelope({
                        requestId,
                        done: true,
                        errorCode: errCode || undefined,
                        error: parsedEnd.error.message || 'CreateSessionStream failed',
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
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
  ): Promise<void> {
    const fetcher = endpoint.fetchImpl ?? globalThis.fetch;
    if (!endpoint.baseUrl || typeof fetcher !== 'function') return;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      };
      if (endpoint.bearerToken) {
        headers.Authorization = `Bearer ${endpoint.bearerToken}`;
      }

      const response = await fetcher(
        `${endpoint.baseUrl}/verdor.core.v1.NoticeService/WatchNotices`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ afterNoticeId }),
          signal,
        },
      );

      if (!response.ok || !response.body) {
        if (!signal.aborted) {
          this.emitStreamError({
            stream: 'notices',
            error: `WatchNotices HTTP ${response.status}`,
          });
        }
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            this.ingestNoticeFrame(parsed);
          } catch {
            // 跳过半包或 Connect 结尾封装帧
          }
        }
      }
    } catch {
      // 主动中止或断流时安全退出
    }
  }

  private async consumeSessionStream(
    sessionId: string,
    afterSeq: string,
    endpoint: ConnectEndpointConfig,
    signal: AbortSignal,
  ): Promise<void> {
    const fetcher = endpoint.fetchImpl ?? globalThis.fetch;
    if (!endpoint.baseUrl || typeof fetcher !== 'function') return;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      };
      if (endpoint.bearerToken) {
        headers.Authorization = `Bearer ${endpoint.bearerToken}`;
      }

      const response = await fetcher(
        `${endpoint.baseUrl}/verdor.core.v1.SessionService/WatchSession`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ sessionId, afterSeq }),
          signal,
        },
      );

      if (!response.ok || !response.body) {
        if (!signal.aborted) {
          this.emitStreamError({
            stream: 'session',
            key: sessionId,
            error: `WatchSession HTTP ${response.status}`,
          });
        }
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const frame = JSON.parse(trimmed) as SessionServerFrame__Output;
            this.ingestSessionFrame(frame);
          } catch {
            // 跳过半包或保活心跳封包
          }
        }
      }
      this.frameBatcher.flush();
    } catch (err) {
      if (!signal.aborted) {
        this.emitStreamError({
          stream: 'session',
          key: sessionId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private emitStreamError(info: StreamErrorEvent): void {
    for (const listener of this.streamErrorListeners) {
      listener(info);
    }
  }
}

// ==============================
// 内部与导出通知/会话帧归一化辅助
// ==============================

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
  ['pluginUiEffect', 'plugin_ui_effect'],
  ['pluginViewPatched', 'plugin_view_patched'],
  ['workspaceFsChanged', 'workspace_fs_changed'],
  ['projectTopologyChanged', 'project_topology_changed'],
  ['subSessionChanged', 'sub_session_changed'],
];

/**
 * 归一化 Connect-Web `SessionServerFrame` 中的 `PendingApproval`（补齐 `syncProjectIds ?? []` 等字段）。
 */
export function normalizeSessionServerFrame(
  raw: SessionServerFrame__Output,
): SessionServerFrame__Output {
  if (raw.event === 'approvalRequested' && raw.approvalRequested?.approval) {
    return {
      ...raw,
      approvalRequested: {
        ...raw.approvalRequested,
        approval: normalizePendingApproval(raw.approvalRequested.approval),
      },
    };
  }
  if (raw.event === 'watchAttached' && raw.watchAttached) {
    return {
      ...raw,
      watchAttached: {
        ...raw.watchAttached,
        pendingApprovals: Array.isArray(raw.watchAttached.pendingApprovals)
          ? raw.watchAttached.pendingApprovals.map((item) => normalizePendingApproval(item))
          : [],
        configOptions: normalizeSessionConfigOptions(raw.watchAttached.configOptions),
      },
    };
  }
  const rec = raw as unknown as Record<string, unknown>;
  const rawConfigUpdated = rec.configOptionsUpdated ?? rec.config_options_updated;
  if (
    (raw.event === 'configOptionsUpdated' || (!raw.event && rawConfigUpdated)) &&
    rawConfigUpdated &&
    typeof rawConfigUpdated === 'object'
  ) {
    const updatedObj = rawConfigUpdated as Record<string, unknown>;
    return {
      ...raw,
      event: 'configOptionsUpdated',
      configOptionsUpdated: {
        configOptions: normalizeSessionConfigOptions(
          updatedObj.configOptions ?? updatedObj.config_options,
        ),
      },
    };
  }
  const rawQueueUpdated = rec.queueUpdated ?? rec.queue_updated;
  if (
    (raw.event === 'queueUpdated' || (!raw.event && rawQueueUpdated)) &&
    rawQueueUpdated &&
    typeof rawQueueUpdated === 'object'
  ) {
    const qObj = rawQueueUpdated as Record<string, unknown>;
    const rawSteer = qObj.steering;
    const rawFollow = qObj.followUp ?? qObj.follow_up;
    return {
      ...raw,
      event: 'queueUpdated',
      queueUpdated: {
        steering: Array.isArray(rawSteer) ? rawSteer.filter((v): v is string => typeof v === 'string') : [],
        followUp: Array.isArray(rawFollow) ? rawFollow.filter((v): v is string => typeof v === 'string') : [],
      },
    };
  }
  return raw;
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

  let detectedPayload = typeof rec.payload === 'string' ? rec.payload : undefined;
  for (const [camelKey, snakeKey] of NOTICE_PAYLOAD_MAPPINGS) {
    const val = rec[camelKey] ?? rec[snakeKey];
    if (val && typeof val === 'object') {
      if (camelKey === 'projectTopologyChanged') {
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
        };
      } else if (camelKey === 'subSessionChanged') {
        const sub = val as Record<string, unknown>;
        normalized.subSessionChanged = {
          sessionId: String(sub.sessionId ?? sub.session_id ?? ''),
          parentSessionId: String(sub.parentSessionId ?? sub.parent_session_id ?? ''),
          action: String(sub.action ?? ''),
          subsessionState: String(sub.subsessionState ?? sub.subsession_state ?? ''),
          title: String(sub.title ?? ''),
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
        };
      } else if (camelKey === 'approvalResolved') {
        const ar = val as Record<string, unknown>;
        normalized.approvalResolved = {
          sessionId: String(ar.sessionId ?? ar.session_id ?? ''),
          approvalId: String(ar.approvalId ?? ar.approval_id ?? ''),
          decision: ar.decision ?? 'APPROVAL_DECISION_KIND_UNSPECIFIED',
          resolvedByClientId: String(ar.resolvedByClientId ?? ar.resolved_by_client_id ?? ''),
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
