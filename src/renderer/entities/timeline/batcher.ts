/**
 * `[Renderer]` 60fps（16–32ms / 64KB）流式增量帧微批合并节流器模块。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程（同时被 `session.store` 与 `WebConnectAdapter` 复用），
 * 无强制 DOM 依赖，支持注入虚拟定时器在 Vitest Fake Timers 下执行确定性压测。
 */

import type { SessionServerFrame__Output } from '@shared/types/index';

/**
 * 支持携带多设备来源 `nodeId` 标签的会话事件帧类型（`design/0082`）。
 */
export type BatchableSessionFrame = SessionServerFrame__Output & {
  readonly nodeId?: string;
};

// ==============================
// 批处理器配置与控制句柄接口
// ==============================

/**
 * {@link createRendererStreamBatcher} 的配置参数。
 */
export interface RendererStreamBatcherOptions {
  /**
   * 增量帧合并时间窗（毫秒，对应 `design/0006 §5.1` 的 16–32ms 节流区间）。
   * 传入值会被钳位在 `[16, 32]` 区间内。
   * @defaultValue 20
   */
  readonly windowMs?: number;
  /**
   * 触发立即刷新的增量字节上限（字节，对应 `design/0006 §5.1` 的 64KB 预算）。
   * 按合并中增量文本 UTF-16 字符数 `* 2` 估算。
   * @defaultValue 65536
   */
  readonly maxBatchBytes?: number;
  /** 当批次到期、超字节阈值或遇到关键控制帧直通时触发的刷新回调。 */
  readonly onFlush: (frames: BatchableSessionFrame[]) => void;
  /** 可选自定义定时器调度函数，用于无 DOM 环境的纯确定性单元测试。 */
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  /** 可选自定义定时器取消函数，需与 `setTimer` 成对传入。 */
  readonly clearTimer?: (handle: unknown) => void;
}

/**
 * 流式会话事件微批合并器实例控制接口。
 */
export interface RendererStreamBatcher {
  /** 压入一条待合批或需直通的会话事件帧；实例已销毁后静默忽略。 */
  push(frame: BatchableSessionFrame): void;
  /** 立即取消挂起定时器并同步刷新当前队列中全部待处理帧。 */
  flush(): void;
  /** 返回当前尚未刷新的缓冲队列帧数。 */
  pendingCount(): number;
  /** 销毁批处理器、取消未触发定时器并清空积压队列；重复调用幂等。 */
  dispose(): void;
}

// ==============================
// 私有常量与邻接增量合并辅助
// ==============================

const DEFAULT_WINDOW_MS = 20;
const DEFAULT_MAX_BATCH_BYTES = 64 * 1024;

function isCoalescableDelta(frame: SessionServerFrame__Output): boolean {
  return frame.event === 'textDelta' || frame.event === 'thinkingDelta';
}

function estimateFrameDeltaBytes(frame: SessionServerFrame__Output): number {
  if (frame.event === 'textDelta' && frame.textDelta) {
    return frame.textDelta.delta.length * 2;
  }
  if (frame.event === 'thinkingDelta' && frame.thinkingDelta) {
    return frame.thinkingDelta.delta.length * 2;
  }
  return 0;
}

/**
 * 判断两条相邻流式增量帧是否允许合并。
 *
 * @remarks
 * 严格按 `(nodeId, sessionId, turnId, event, itemId, subagentId)` 隔离，
 * 防止多设备并行池中相同 `sessionId` 的文本增量帧发生跨机错拼（`design/0082`）。
 */
export function canMergeAdjacentFrames(
  prev: BatchableSessionFrame,
  next: BatchableSessionFrame,
): boolean {
  if ((prev.nodeId ?? '') !== (next.nodeId ?? '')) return false;
  if (prev.sessionId !== next.sessionId) return false;
  if (prev.turnId !== next.turnId) return false;
  if (prev.event !== next.event) return false;

  if (prev.event === 'textDelta' && prev.textDelta && next.textDelta) {
    return (
      (prev.textDelta.itemId || '') === (next.textDelta.itemId || '') &&
      (prev.textDelta.subagentId || '') === (next.textDelta.subagentId || '')
    );
  }
  if (prev.event === 'thinkingDelta' && prev.thinkingDelta && next.thinkingDelta) {
    return (
      (prev.thinkingDelta.itemId || '') === (next.thinkingDelta.itemId || '') &&
      (prev.thinkingDelta.subagentId || '') === (next.thinkingDelta.subagentId || '')
    );
  }
  return false;
}

function mergeFrames(
  prev: BatchableSessionFrame,
  next: BatchableSessionFrame,
): BatchableSessionFrame {
  const preservedNodeId = next.nodeId ?? prev.nodeId;
  if (prev.event === 'textDelta' && prev.textDelta && next.textDelta) {
    return {
      ...next,
      ...(preservedNodeId !== undefined ? { nodeId: preservedNodeId } : {}),
      textDelta: {
        ...next.textDelta,
        delta: prev.textDelta.delta + next.textDelta.delta,
      },
    };
  }
  if (prev.event === 'thinkingDelta' && prev.thinkingDelta && next.thinkingDelta) {
    return {
      ...next,
      ...(preservedNodeId !== undefined ? { nodeId: preservedNodeId } : {}),
      thinkingDelta: {
        ...next.thinkingDelta,
        delta: prev.thinkingDelta.delta + next.thinkingDelta.delta,
      },
    };
  }
  return preservedNodeId !== undefined ? { ...next, nodeId: preservedNodeId } : next;
}

// ==============================
// 公开微批合并器工厂函数
// ==============================

/**
 * 创建符合 60fps（16–32ms / 64KB）渲染预算的流式帧微批合并器。
 *
 * @remarks
 * 工作契约：
 * - **增量合并**：同一 `(sessionId, turnId, itemId)` 的相邻 `textDelta` 与 `thinkingDelta`
 *   帧在时间窗内自动拼接文本并保留最新一帧的 `seq` 与时间戳，确保零字符丢失；
 * - **关键帧零延迟直通**：审批请求/决策（`approvalRequested` / `approvalResolved`）、
 *   回合结算（`turnSettled` / `turnAborted`）、工具边界与错误等所有非增量帧到达时，
 *   会同步先将此前积压增量并入同一批次立即 `onFlush`，绝不引入 16–32ms 等待；
 * - **内存与定时器清理**：页面销毁、断开连接或测试清理时必须调用返回对象的 `dispose()`
 *   释放定时器与内存缓冲。
 *
 * @param options - 批处理器窗口、字节上限与刷新回调配置
 * @returns {@link RendererStreamBatcher} 实例
 *
 * @example
 * ```ts
 * const batcher = createRendererStreamBatcher({
 *   windowMs: 20,
 *   onFlush: (frames) => applyFrames(frames),
 * });
 * batcher.push(deltaFrame);
 * // 组件卸载或连接关闭时清理
 * batcher.dispose();
 * ```
 */
export function createRendererStreamBatcher(
  options: RendererStreamBatcherOptions,
): RendererStreamBatcher {
  const windowMs = Math.max(16, Math.min(32, options.windowMs ?? DEFAULT_WINDOW_MS));
  const maxBatchBytes = options.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES;
  const setTimer =
    options.setTimer ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));

  let queue: BatchableSessionFrame[] = [];
  let bufferedBytes = 0;
  let timerHandle: unknown = null;
  let disposed = false;

  const cancelTimer = (): void => {
    if (timerHandle !== null) {
      clearTimer(timerHandle);
      timerHandle = null;
    }
  };

  const flush = (): void => {
    cancelTimer();
    if (queue.length === 0) return;
    const batch = queue;
    queue = [];
    bufferedBytes = 0;
    options.onFlush(batch);
  };

  const ensureTimer = (): void => {
    if (timerHandle === null) {
      timerHandle = setTimer(() => {
        timerHandle = null;
        flush();
      }, windowMs);
    }
  };

  const push = (frame: BatchableSessionFrame): void => {
    if (disposed) return;

    if (!isCoalescableDelta(frame)) {
      // 审批、回合结束、工具调用与错误帧需零延迟直通，并顺带冲刷此前排队的增量分片
      if (queue.length > 0) {
        const batch = queue;
        queue = [];
        bufferedBytes = 0;
        cancelTimer();
        batch.push(frame);
        options.onFlush(batch);
      } else {
        options.onFlush([frame]);
      }
      return;
    }

    const lastIdx = queue.length - 1;
    if (lastIdx >= 0 && canMergeAdjacentFrames(queue[lastIdx], frame)) {
      queue[lastIdx] = mergeFrames(queue[lastIdx], frame);
    } else {
      queue.push(frame);
    }

    bufferedBytes += estimateFrameDeltaBytes(frame);
    if (bufferedBytes >= maxBatchBytes) {
      flush();
    } else {
      ensureTimer();
    }
  };

  const dispose = (): void => {
    disposed = true;
    cancelTimer();
    queue = [];
    bufferedBytes = 0;
  };

  return {
    push,
    flush,
    pendingCount: () => queue.length,
    dispose,
  };
}
