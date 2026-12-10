/**
 * `[Main]` 会话下行流 16–32ms Delta 帧微批合并器（64 KiB 阈值与非增量帧保序刷盘）。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0006`（§5.1 帧合并）、`design/0001` 与 `incidents/0008`。
 */

import type { SessionServerFrame__Output } from '../../shared/proto-types';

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
  onEmit: (frame: SessionServerFrame__Output) => void;
}

// ==============================
// 私有类型与帧合并辅助函数
// ==============================

// 支持微批合并的会话流增量事件类型。
type CoalescableEventKind = 'textDelta' | 'thinkingDelta';

// 单会话当前积压中的增量合并桶。
interface PendingDeltaBucket {
  sessionId: string;                     // 所属会话 ID
  turnId: string;                        // 所属轮次 ID
  subagentId: string;                    // 所属外部子代理 ID（空表示父会话）
  event: CoalescableEventKind;           // 增量事件种类（textDelta 或 thinkingDelta）
  itemId: string;                        // 目标输出条目 ID
  frame: SessionServerFrame__Output;     // 累积更新后的最新输出帧快照
  bufferedBytes: number;                 // 当前桶已累计的 UTF-8 字节数
  timer: ReturnType<typeof setTimeout> | null; // 窗口到期自动刷新的定时器句柄
}

// 提取可合并的增量载荷；非 textDelta / thinkingDelta 帧返回 null。
function extractCoalescableDelta(
  frame: SessionServerFrame__Output,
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

// 构造带有新文本分片的不可变 SessionServerFrame__Output 浅拷贝。
function cloneDeltaFrame(
  frame: SessionServerFrame__Output,
  event: CoalescableEventKind,
  subagentId: string,
  itemId: string,
  delta: string,
): SessionServerFrame__Output {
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
// 导出会话增量帧合并器
// ==============================

/**
 * `[Main]` 按会话隔离的微批 Delta 帧合并器（支持 16–32ms 时间窗口与 64 KiB 背压上限）。
 *
 * @remarks
 * - 仅合并同属一个 `(sessionId, turnId, event, itemId)` 的连续 `textDelta` 或 `thinkingDelta` 帧，
 *   合并后保留最新分片的 `seq` 与 `timestampUnixMs` 并拼接文本。
 * - 遇到任意非增量帧（如 `approvalRequested`、`approvalResolved`、`turnSettled`、`turnAborted`、
 *   工具调用、`streamGap`、错误或心跳）或跨轮次/跨条目切换时，会先同步刷新同会话已有桶再
 *   零延迟透传当前帧，严格保证单会话帧序不被破坏。
 * - 内部定时器调用 `unref?.()`，避免残留窗口阻止主进程优雅退出；调用 {@link dispose} 可释放全部定时器。
 */
export class SessionStreamCoalescer {
  private readonly windowMs: number;
  private readonly maxBytes: number;
  private readonly onEmit: (frame: SessionServerFrame__Output) => void;
  private readonly buckets = new Map<string, PendingDeltaBucket>();

  /**
   * 创建会话流帧合并器实例。
   *
   * @param options - 合并窗口、字节阈值与下游帧发射回调
   */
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

  /**
   * 判断指定会话或全局是否存在尚未刷新的待发射增量帧。
   *
   * @param sessionId - 可选会话 ID；省略时检查所有会话是否存在积压桶
   * @returns 存在待刷新缓冲时返回 `true`
   */
  public hasPending(sessionId?: string): boolean {
    if (sessionId !== undefined) {
      return this.buckets.has(sessionId);
    }
    return this.buckets.size > 0;
  }

  /**
   * 推入一条会话服务端推送帧，按规则进入微批桶或同步保序刷新输出。
   *
   * @remarks
   * - 非增量帧：先调用 {@link flush} 同步排出该会话已有积压，再立即触发 `onEmit(frame)`。
   * - 同 `(sessionId, turnId, event, itemId)` 增量帧：拼接内容并累加字节计数；达到 `maxBytes` 时立即同步刷新。
   * - 跨维度增量帧：先刷新旧桶，若单分片字节数已达 `maxBytes` 则直接透传，否则开启新桶并设定窗口定时器。
   *
   * @param frame - 原始 gRPC 会话服务端帧
   */
  public push(frame: SessionServerFrame__Output): void {
    const sessionId = frame.sessionId;
    const deltaInfo = extractCoalescableDelta(frame);

    // 非增量帧必须先同步排出该会话已有缓存再立即发射，确保审批/终态/断流告警零延迟且严格有序。
    if (!deltaInfo) {
      this.flush(sessionId);
      this.onEmit(frame);
      return;
    }

    const deltaBytes = Buffer.byteLength(deltaInfo.delta, 'utf8');
    const existing = this.buckets.get(sessionId);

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
          this.flush(sessionId);
        }
        return;
      }

      // turnId、subagentId、event 或 itemId 发生变化时先同步冲刷前序桶，避免跨内容块乱序。
      this.flush(sessionId);
    }

    // 单个分片本身已达到字节阈值时无需创建定时器，直接同步发出。
    const cloned = cloneDeltaFrame(
      frame,
      deltaInfo.event,
      deltaInfo.subagentId,
      deltaInfo.itemId,
      deltaInfo.delta,
    );
    if (deltaBytes >= this.maxBytes) {
      this.onEmit(cloned);
      return;
    }

    const bucket: PendingDeltaBucket = {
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
      this.flush(sessionId);
    }, this.windowMs);
    bucket.timer.unref?.();

    this.buckets.set(sessionId, bucket);
  }

  /**
   * 立即同步刷新并清除指定会话当前积压的合并增量帧。
   *
   * @param sessionId - 目标会话 ID；无积压时安全空操作
   */
  public flush(sessionId: string): void {
    const bucket = this.buckets.get(sessionId);
    if (!bucket) {
      return;
    }
    this.buckets.delete(sessionId);
    if (bucket.timer !== null) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }
    this.onEmit(bucket.frame);
  }

  /** 立即同步刷新当前所有存在积压的会话增量桶。 */
  public flushAll(): void {
    const keys = Array.from(this.buckets.keys());
    for (const sessionId of keys) {
      this.flush(sessionId);
    }
  }

  /**
   * 丢弃指定会话或全部会话的未发射积压缓冲并清理关联定时器（不触发 `onEmit`）。
   *
   * @param sessionId - 可选会话 ID；省略时清空全部会话缓冲
   */
  public clear(sessionId?: string): void {
    if (sessionId !== undefined) {
      const bucket = this.buckets.get(sessionId);
      if (bucket) {
        if (bucket.timer !== null) {
          clearTimeout(bucket.timer);
        }
        this.buckets.delete(sessionId);
      }
      return;
    }

    for (const bucket of this.buckets.values()) {
      if (bucket.timer !== null) {
        clearTimeout(bucket.timer);
      }
    }
    this.buckets.clear();
  }

  /**
   * 释放合并器持有的全部定时器和内存缓冲（幂等；直接丢弃未发送积压，不触发刷新）。
   */
  public dispose(): void {
    this.clear();
  }
}
