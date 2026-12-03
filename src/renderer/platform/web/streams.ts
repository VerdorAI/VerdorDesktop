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

import type {
  ConnectionState,
  NoticeFrame__Output,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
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
  private readonly snapshotRefreshListeners = new Set<
    (payload: SessionSnapshotRefreshEvent) => void
  >();
  private readonly backgroundFrameListeners = new Set<
    (frame: SerializedBackgroundFrame) => void
  >();

  private readonly sessionStreams = new Map<string, AbortController>();
  private readonly backgroundStreams = new Map<string, AbortController>();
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

  /** 将原始会话帧压入内置微批合并器；非增量关键帧将立即直通刷新。 */
  ingestSessionFrame(frame: SessionServerFrame__Output): void {
    this.frameBatcher.push(frame);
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

  /** 注册守护进程通知帧监听器并返回幂等注销函数。 */
  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void {
    this.noticeListeners.add(cb);
    return () => {
      this.noticeListeners.delete(cb);
    };
  }

  /** 注册会话增量帧监听器并返回幂等注销函数。 */
  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void {
    this.sessionFrameListeners.add(cb);
    return () => {
      this.sessionFrameListeners.delete(cb);
    };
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

  /** 断开连接时中止全部活动流并冲刷微批队列中剩余帧。 */
  abortAllStreamsAndFlush(): void {
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.backgroundStreams.clear();
    this.frameBatcher.flush();
  }

  /** 销毁批处理器并中止所有后台与会话流订阅（重复调用幂等）。 */
  dispose(): void {
    this.frameBatcher.dispose();
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    this.backgroundStreams.clear();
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

      if (!response.ok || !response.body) return;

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
    } catch {
      // 主动中止或瞬时断流由上层连接/快照重拉生命周期接管处理
    }
  }
}
