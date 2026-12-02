import type { SessionServerFrame__Output } from '@shared/types/index';

export interface RendererStreamBatcherOptions {
  /** Coalescing window in milliseconds (design/0006 §5.1: 16-32ms). Defaults to 20ms. */
  readonly windowMs?: number;
  /** Immediate flush byte budget (design/0006 §5.1: 64KB). Defaults to 65536. */
  readonly maxBatchBytes?: number;
  /** Invoked with each coalesced batch of frames. */
  readonly onFlush: (frames: SessionServerFrame__Output[]) => void;
  /** Optional timer injection for pure deterministic tests without DOM timers. */
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface RendererStreamBatcher {
  push(frame: SessionServerFrame__Output): void;
  flush(): void;
  pendingCount(): number;
  dispose(): void;
}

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

function canMergeAdjacentFrames(
  prev: SessionServerFrame__Output,
  next: SessionServerFrame__Output,
): boolean {
  if (prev.sessionId !== next.sessionId) return false;
  if (prev.turnId !== next.turnId) return false;
  if (prev.event !== next.event) return false;

  if (prev.event === 'textDelta' && prev.textDelta && next.textDelta) {
    return (prev.textDelta.itemId || '') === (next.textDelta.itemId || '');
  }
  if (prev.event === 'thinkingDelta' && prev.thinkingDelta && next.thinkingDelta) {
    return (prev.thinkingDelta.itemId || '') === (next.thinkingDelta.itemId || '');
  }
  return false;
}

function mergeFrames(
  prev: SessionServerFrame__Output,
  next: SessionServerFrame__Output,
): SessionServerFrame__Output {
  if (prev.event === 'textDelta' && prev.textDelta && next.textDelta) {
    return {
      ...next,
      textDelta: {
        ...next.textDelta,
        delta: prev.textDelta.delta + next.textDelta.delta,
      },
    };
  }
  if (prev.event === 'thinkingDelta' && prev.thinkingDelta && next.thinkingDelta) {
    return {
      ...next,
      thinkingDelta: {
        ...next.thinkingDelta,
        delta: prev.thinkingDelta.delta + next.thinkingDelta.delta,
      },
    };
  }
  return next;
}

/**
 * Pure 16-32ms / 64KB micro-batch frame coalescer for renderer & WebConnectAdapter.
 * - Adjacent `textDelta` / `thinkingDelta` frames for the same (sessionId, turnId, itemId)
 *   are concatenated into a single frame per window.
 * - Approval requests/resolutions, turn terminal states, errors, tool boundaries, and all
 *   other non-delta frames flush pending deltas immediately and pass through with zero delay.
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

  let queue: SessionServerFrame__Output[] = [];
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

  const push = (frame: SessionServerFrame__Output): void => {
    if (disposed) return;

    if (!isCoalescableDelta(frame)) {
      // Zero-latency passthrough for approvals, turnSettled, tool events, errors, etc.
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
