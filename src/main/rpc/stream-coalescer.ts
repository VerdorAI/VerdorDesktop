/**
 * `[Main]` 多节点会话下行流 16–32ms Delta 帧微批合并器（64 KiB 阈值、`${nodeId}::${sessionId}`
 * 隔离桶与 `lastEmittedSeq` 幂等去重守卫）。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0006`（§5.1 帧合并）、`design/0001`、`design/0082` 与 `incidents/0008`。
 */

import type { SessionServerFrame__Output } from '../../shared/proto-types';
import type { WithNodeId } from '../../shared/types/connection';

// ==============================
// 导出常量与选项契约
// ==============================

/** 推荐的最小会话流微批合并时间窗口（毫秒）。 */
export const MIN_COALESCE_WINDOW_MS = 16;

/** 默认的会话流微批合并时间窗口（毫秒）。 */
export const DEFAULT_COALESCE_WINDOW_MS = 24;

/** 推荐的最大会话流微批合并时间窗口（毫秒）。 */
export const MAX_COALESCE_WINDOW_MS = 32;

/** 触发同步立即刷新的单会话单桶 UTF-8 累积字节上限（64 KiB）。 */
export const DEFAULT_COALESCE_MAX_BYTES = 64 * 1024;

/**
 * `[Main]` {@link SessionStreamCoalescer} 构造配置选项。
 */
export interface SessionStreamCoalescerOptions {
  /**
   * 微批合并刷新窗口时长（毫秒，推荐 16–32ms；最小钳制为 1ms）。
   * @defaultValue {@link DEFAULT_COALESCE_WINDOW_MS} (24)
   */
  windowMs?: number;

  /**
   * 触发立即同步刷新的单桶 UTF-8 累积字节数上限（最小钳制为 1）。
   * @defaultValue {@link DEFAULT_COALESCE_MAX_BYTES} (65536)
   */
  maxBytes?: number;

  /** 每当合并帧或非合并帧准备输出时同步触发的下游派发回调。 */
  onEmit: (frame: WithNodeId<SessionServerFrame__Output>) => void;
}

// ==============================
// 私有类型与帧合并辅助函数
// ==============================

type CoalescableEventKind = 'textDelta' | 'thinkingDelta';

interface PendingDeltaBucket {
  bucketKey: string;
  nodeId: string;
  sessionId: string;
  turnId: string;
  subagentId: string;
  event: CoalescableEventKind;
  itemId: string;
  frame: WithNodeId<SessionServerFrame__Output>;
  bufferedBytes: number;
  timer: ReturnType<typeof setTimeout> | null;
}

function normalizeNodeId(nodeId?: string): string {
  const trimmed = typeof nodeId === 'string' ? nodeId.trim() : '';
  return trimmed || 'default';
}

function makeBucketKey(nodeId: string | undefined, sessionId: string): string {
  return `${normalizeNodeId(nodeId)}::${sessionId}`;
}

function parseFrameSeq(raw: string | number | undefined): bigint {
  if (raw === undefined || raw === null || raw === '') {
    return 0n;
  }
  try {
    const val = BigInt(raw);
    return val > 0n ? val : 0n;
  } catch {
    return 0n;
  }
}

function extractCoalescableDelta(
  frame: WithNodeId<SessionServerFrame__Output>,
): { event: CoalescableEventKind; subagentId: string; itemId: string; delta: string } | null {
  if (frame.event === 'textDelta' && frame.textDelta) {
    return {
      event: 'textDelta',
      subagentId: frame.textDelta.subagentId ?? '',
      itemId: frame.textDelta.itemId ?? '',
      delta: frame.textDelta.delta ?? '',
    };
  }
  if (frame.event === 'thinkingDelta' && frame.thinkingDelta) {
    return {
      event: 'thinkingDelta',
      subagentId: frame.thinkingDelta.subagentId ?? '',
      itemId: frame.thinkingDelta.itemId ?? '',
      delta: frame.thinkingDelta.delta ?? '',
    };
  }
  return null;
}

function cloneDeltaFrame(
  frame: WithNodeId<SessionServerFrame__Output>,
  event: CoalescableEventKind,
  subagentId: string,
  itemId: string,
  delta: string,
): WithNodeId<SessionServerFrame__Output> {
  if (event === 'textDelta') {
    return {
      ...frame,
      event: 'textDelta',
      textDelta: { itemId, delta, subagentId },
    };
  }
  return {
    ...frame,
    event: 'thinkingDelta',
    thinkingDelta: { itemId, delta, subagentId },
  };
}

// ==============================
// 导出多节点会话增量帧合并器
// ==============================

/**
 * `[Main]` 按 `${nodeId}::${sessionId}` 隔离的微批 Delta 帧合并器与 `lastEmittedSeq` 幂等守卫。
 *
 * @remarks
 * - 使用 `${nodeId || 'default'}::${sessionId}` 复合键隔离不同设备上相同 `sessionId` 的流；
 * - 维护每个复合键的 `lastEmittedSeq`：对 `seq > 0n && seq <= lastEmittedSeq` 的重复/乱序回放帧直接丢弃，
 *   彻底根治切流重挂瞬间产生 `"HelloHello"` 双倍正文损坏；
 * - 遇到 `streamGap`、{@link clear} 或 {@link resetSessionSeq} 时自动重置 `lastEmittedSeq`；
 * - 完整保持省略 `nodeId` 参数时的单节点向后兼容语义。
 */
export class SessionStreamCoalescer {
  private readonly windowMs: number;
  private readonly maxBytes: number;
  private readonly onEmit: (frame: WithNodeId<SessionServerFrame__Output>) => void;
  private readonly buckets = new Map<string, PendingDeltaBucket>();
  private readonly lastEmittedSeq = new Map<string, bigint>();

  constructor(options: SessionStreamCoalescerOptions) {
    const requestedWindow = options.windowMs ?? DEFAULT_COALESCE_WINDOW_MS;
    this.windowMs = Math.max(1, Math.round(requestedWindow));
    this.maxBytes = Math.max(1, Math.round(options.maxBytes ?? DEFAULT_COALESCE_MAX_BYTES));
    this.onEmit = options.onEmit;
  }

  /** 获取生效后的合并时间窗口时长（毫秒）。 */
  public getWindowMs(): number {
    return this.windowMs;
  }

  /** 获取生效后的单桶最大累积字节阈值（字节）。 */
  public getMaxBytes(): number {
    return this.maxBytes;
  }

  /** 获取指定 `${nodeId}::${sessionId}` 最近已发射的最大帧序号。 */
  public getLastEmittedSeq(nodeId: string | undefined, sessionId: string): bigint {
    return this.lastEmittedSeq.get(makeBucketKey(nodeId, sessionId)) ?? 0n;
  }

  /** 显式重置指定 `${nodeId}::${sessionId}` 的幂等序号水位（如快照重同步后调用）。 */
  public resetSessionSeq(nodeId: string | undefined, sessionId: string): void {
    this.lastEmittedSeq.delete(makeBucketKey(nodeId, sessionId));
  }

  /**
   * 判断指定会话（可选限定 `nodeId`）或全局是否存在尚未刷新的待发射增量帧。
   */
  public hasPending(sessionId?: string, nodeId?: string): boolean {
    if (sessionId === undefined) {
      return this.buckets.size > 0;
    }
    if (nodeId !== undefined) {
      return this.buckets.has(makeBucketKey(nodeId, sessionId));
    }
    if (this.buckets.has(makeBucketKey('default', sessionId))) {
      return true;
    }
    for (const bucket of this.buckets.values()) {
      if (bucket.sessionId === sessionId) {
        return true;
      }
    }
    return false;
  }

  /**
   * 推入一条会话服务端推送帧，经 `lastEmittedSeq` 幂等守卫后按规则合批或零延迟透传。
   */
  public push(frame: WithNodeId<SessionServerFrame__Output>): void {
    const nodeId = normalizeNodeId(frame.nodeId);
    const sessionId = frame.sessionId;
    const key = makeBucketKey(nodeId, sessionId);
    const seq = parseFrameSeq(frame.seq);

    // 收到 streamGap 时先刷出前置缓存，并清空 lastEmittedSeq 以便后续快照恢复放行新序列
    if (frame.event === 'streamGap') {
      this.flushBucketByKey(key);
      this.lastEmittedSeq.delete(key);
      this.onEmit(frame);
      return;
    }

    // 幂等去重守卫：拒绝已发射或已在当前桶合并过的重复序号帧
    if (seq > 0n) {
      const emittedHighWater = this.lastEmittedSeq.get(key) ?? 0n;
      if (seq <= emittedHighWater) {
        return;
      }
      const buffered = this.buckets.get(key);
      if (buffered) {
        const bufferedSeq = parseFrameSeq(buffered.frame.seq);
        if (bufferedSeq > 0n && seq <= bufferedSeq) {
          return;
        }
      }
    }

    const deltaInfo = extractCoalescableDelta(frame);

    // 非增量帧必须先同步排出该桶已有缓存再立即发射，确保审批/终态/错误零延迟且严格有序
    if (!deltaInfo) {
      this.flushBucketByKey(key);
      this.emitAndRecordSeq(key, frame);
      return;
    }

    const deltaBytes = Buffer.byteLength(deltaInfo.delta, 'utf8');
    const existing = this.buckets.get(key);

    if (existing) {
      const sameStreamBlock =
        existing.turnId === frame.turnId &&
        existing.subagentId === deltaInfo.subagentId &&
        existing.event === deltaInfo.event &&
        existing.itemId === deltaInfo.itemId;

      if (sameStreamBlock) {
        const mergedDelta =
          existing.event === 'textDelta'
            ? `${existing.frame.textDelta?.delta ?? ''}${deltaInfo.delta}`
            : `${existing.frame.thinkingDelta?.delta ?? ''}${deltaInfo.delta}`;

        existing.frame = cloneDeltaFrame(
          {
            ...existing.frame,
            seq: frame.seq,
            timestampUnixMs: frame.timestampUnixMs,
          },
          existing.event,
          existing.subagentId,
          existing.itemId,
          mergedDelta,
        );
        existing.bufferedBytes += deltaBytes;

        if (existing.bufferedBytes >= this.maxBytes) {
          this.flushBucketByKey(key);
        }
        return;
      }

      // turnId、subagentId、event 或 itemId 发生变化时先同步冲刷前序桶，避免跨内容块乱序
      this.flushBucketByKey(key);
    }

    const cloned = cloneDeltaFrame(
      frame,
      deltaInfo.event,
      deltaInfo.subagentId,
      deltaInfo.itemId,
      deltaInfo.delta,
    );
    if (deltaBytes >= this.maxBytes) {
      this.emitAndRecordSeq(key, cloned);
      return;
    }

    const bucket: PendingDeltaBucket = {
      bucketKey: key,
      nodeId,
      sessionId,
      turnId: frame.turnId,
      subagentId: deltaInfo.subagentId,
      event: deltaInfo.event,
      itemId: deltaInfo.itemId,
      frame: cloned,
      bufferedBytes: deltaBytes,
      timer: null,
    };

    bucket.timer = setTimeout(() => {
      this.flushBucketByKey(key);
    }, this.windowMs);
    bucket.timer.unref?.();

    this.buckets.set(key, bucket);
  }

  /**
   * 立即同步刷新并清除指定会话（可选限定 `nodeId`）当前积压的合并增量帧。
   */
  public flush(sessionId: string, nodeId?: string): void {
    if (nodeId !== undefined) {
      this.flushBucketByKey(makeBucketKey(nodeId, sessionId));
      return;
    }
    const keysToFlush: string[] = [];
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.sessionId === sessionId) {
        keysToFlush.push(key);
      }
    }
    for (const key of keysToFlush) {
      this.flushBucketByKey(key);
    }
  }

  /** 立即同步刷新指定节点下全部积压桶（保留 `lastEmittedSeq` 供切流防重放）。 */
  public flushNode(nodeId: string): void {
    const norm = normalizeNodeId(nodeId);
    const keysToFlush: string[] = [];
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.nodeId === norm) {
        keysToFlush.push(key);
      }
    }
    for (const key of keysToFlush) {
      this.flushBucketByKey(key);
    }
  }

  /** 立即同步刷新当前所有存在积压的会话增量桶。 */
  public flushAll(): void {
    const keys = Array.from(this.buckets.keys());
    for (const key of keys) {
      this.flushBucketByKey(key);
    }
  }

  /**
   * 丢弃指定会话（可选限定 `nodeId`）或全部会话的未发射积压缓冲、定时器及去重水位（不触发 `onEmit`）。
   */
  public clear(sessionId?: string, nodeId?: string): void {
    if (sessionId === undefined) {
      for (const bucket of this.buckets.values()) {
        if (bucket.timer !== null) {
          clearTimeout(bucket.timer);
        }
      }
      this.buckets.clear();
      this.lastEmittedSeq.clear();
      return;
    }

    if (nodeId !== undefined) {
      const key = makeBucketKey(nodeId, sessionId);
      const bucket = this.buckets.get(key);
      if (bucket) {
        if (bucket.timer !== null) {
          clearTimeout(bucket.timer);
        }
        this.buckets.delete(key);
      }
      this.lastEmittedSeq.delete(key);
      return;
    }

    for (const [key, bucket] of Array.from(this.buckets.entries())) {
      if (bucket.sessionId === sessionId) {
        if (bucket.timer !== null) {
          clearTimeout(bucket.timer);
        }
        this.buckets.delete(key);
      }
    }
    const suffix = `::${sessionId}`;
    for (const key of Array.from(this.lastEmittedSeq.keys())) {
      if (key.endsWith(suffix)) {
        this.lastEmittedSeq.delete(key);
      }
    }
  }

  /** 清除指定节点下的全部积压桶与去重水位（单机断连时调用，绝不影响其他节点）。 */
  public clearNode(nodeId: string): void {
    const norm = normalizeNodeId(nodeId);
    const prefix = `${norm}::`;
    for (const [key, bucket] of Array.from(this.buckets.entries())) {
      if (bucket.nodeId === norm) {
        if (bucket.timer !== null) {
          clearTimeout(bucket.timer);
        }
        this.buckets.delete(key);
      }
    }
    for (const key of Array.from(this.lastEmittedSeq.keys())) {
      if (key.startsWith(prefix)) {
        this.lastEmittedSeq.delete(key);
      }
    }
  }

  /** 释放合并器持有的全部定时器和内存缓冲（幂等；直接丢弃未发送积压，不触发刷新）。 */
  public dispose(): void {
    this.clear();
  }

  // ==============================
  // 私有桶刷盘与序号水位记录辅助
  // ==============================

  private flushBucketByKey(key: string): void {
    const bucket = this.buckets.get(key);
    if (!bucket) {
      return;
    }
    this.buckets.delete(key);
    if (bucket.timer !== null) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }
    this.emitAndRecordSeq(key, bucket.frame);
  }

  private emitAndRecordSeq(key: string, frame: WithNodeId<SessionServerFrame__Output>): void {
    const seq = parseFrameSeq(frame.seq);
    if (seq > 0n) {
      const prev = this.lastEmittedSeq.get(key) ?? 0n;
      if (seq > prev) {
        this.lastEmittedSeq.set(key, seq);
      }
    }
    this.onEmit(frame);
  }
}
