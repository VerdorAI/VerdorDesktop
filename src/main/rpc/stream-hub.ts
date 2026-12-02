import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import type {
  BackgroundServerFrame__Output,
  NoticeFrame__Output,
  SessionServerFrame__Output,
} from '../../shared/proto-types';
import type {
  GetSessionSnapshotResponse__Output,
  SerializedBackgroundFrame,
  SessionSnapshotRefreshEvent,
} from '../../shared/types';
import { formatGrpcError, type GrpcClientPool } from './client-pool';

export const MIN_COALESCE_WINDOW_MS = 16;
export const DEFAULT_COALESCE_WINDOW_MS = 24;
export const MAX_COALESCE_WINDOW_MS = 32;
export const DEFAULT_COALESCE_MAX_BYTES = 64 * 1024; // 64 KiB

export interface SessionStreamCoalescerOptions {
  /** Micro-batch flush window in ms (recommended 16–32ms; defaults to 24ms). */
  windowMs?: number;
  /** Immediate flush threshold in UTF-8 bytes (defaults to 64 KiB). */
  maxBytes?: number;
  /** Sink invoked for every emitted (coalesced or immediate) session frame. */
  onEmit: (frame: SessionServerFrame__Output) => void;
}

type CoalescableEventKind = 'textDelta' | 'thinkingDelta';

interface PendingDeltaBucket {
  sessionId: string;
  turnId: string;
  event: CoalescableEventKind;
  itemId: string;
  frame: SessionServerFrame__Output;
  bufferedBytes: number;
  timer: ReturnType<typeof setTimeout> | null;
}

function extractCoalescableDelta(
  frame: SessionServerFrame__Output,
): { event: CoalescableEventKind; itemId: string; delta: string } | null {
  if (frame.event === 'textDelta' && frame.textDelta) {
    return {
      event: 'textDelta',
      itemId: frame.textDelta.itemId ?? '',
      delta: frame.textDelta.delta ?? '',
    };
  }
  if (frame.event === 'thinkingDelta' && frame.thinkingDelta) {
    return {
      event: 'thinkingDelta',
      itemId: frame.thinkingDelta.itemId ?? '',
      delta: frame.thinkingDelta.delta ?? '',
    };
  }
  return null;
}

function cloneDeltaFrame(
  frame: SessionServerFrame__Output,
  event: CoalescableEventKind,
  itemId: string,
  delta: string,
): SessionServerFrame__Output {
  if (event === 'textDelta') {
    return {
      ...frame,
      event: 'textDelta',
      textDelta: { itemId, delta },
    };
  }
  return {
    ...frame,
    event: 'thinkingDelta',
    thinkingDelta: { itemId, delta },
  };
}

/**
 * Per-session micro-batch coalescer (design/0006 §5.1):
 * - Coalesces consecutive `textDelta` or `thinkingDelta` frames sharing the same
 *   `(sessionId, turnId, event, itemId)` within a 16–32ms window or up to 64 KiB.
 * - Any non-delta frame (`approvalRequested`, `approvalResolved`, `turnSettled`,
 *   `turnAborted`, tool calls, `streamGap`, errors, heartbeats, etc.) flushes pending
 *   deltas for that session synchronously first and then passes through with zero delay,
 *   strictly preserving frame ordering.
 */
export class SessionStreamCoalescer {
  private readonly windowMs: number;
  private readonly maxBytes: number;
  private readonly onEmit: (frame: SessionServerFrame__Output) => void;
  private readonly buckets = new Map<string, PendingDeltaBucket>();

  constructor(options: SessionStreamCoalescerOptions) {
    const requestedWindow = options.windowMs ?? DEFAULT_COALESCE_WINDOW_MS;
    this.windowMs = Math.max(1, Math.round(requestedWindow));
    this.maxBytes = Math.max(1, Math.round(options.maxBytes ?? DEFAULT_COALESCE_MAX_BYTES));
    this.onEmit = options.onEmit;
  }

  public getWindowMs(): number {
    return this.windowMs;
  }

  public getMaxBytes(): number {
    return this.maxBytes;
  }

  public hasPending(sessionId?: string): boolean {
    if (sessionId !== undefined) {
      return this.buckets.has(sessionId);
    }
    return this.buckets.size > 0;
  }

  public push(frame: SessionServerFrame__Output): void {
    const sessionId = frame.sessionId;
    const deltaInfo = extractCoalescableDelta(frame);

    // Non-delta frames (approvals, terminal turn events, tool calls, errors, streamGap, etc.)
    // flush any pending delta for this session first, then emit immediately with zero latency.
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
          existing.itemId,
          mergedDelta,
        );
        existing.bufferedBytes += deltaBytes;

        if (existing.bufferedBytes >= this.maxBytes) {
          this.flush(sessionId);
        }
        return;
      }

      // Different turnId / event / itemId: flush previous bucket first to preserve strict order
      this.flush(sessionId);
    }

    // If a single delta chunk already reaches or exceeds maxBytes, emit immediately
    const cloned = cloneDeltaFrame(frame, deltaInfo.event, deltaInfo.itemId, deltaInfo.delta);
    if (deltaBytes >= this.maxBytes) {
      this.onEmit(cloned);
      return;
    }

    const bucket: PendingDeltaBucket = {
      sessionId,
      turnId: frame.turnId,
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

  public flushAll(): void {
    const keys = Array.from(this.buckets.keys());
    for (const sessionId of keys) {
      this.flush(sessionId);
    }
  }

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

  public dispose(): void {
    this.clear();
  }
}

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
  };
}

export interface RpcStreamHubOptions {
  pool: GrpcClientPool;
  fetchSessionSnapshot: (
    sessionId: string,
    recentEventLimit?: number,
    nodeId?: string,
  ) => Promise<GetSessionSnapshotResponse__Output>;
  coalesceWindowMs?: number;
  coalesceMaxBytes?: number;
}

/**
 * Manages Notice, Session (with micro-batch delta coalescing + StreamGap recovery),
 * and Background PTY server-streaming subscriptions.
 */
export class RpcStreamHub extends EventEmitter {
  private readonly pool: GrpcClientPool;
  private readonly fetchSessionSnapshot: RpcStreamHubOptions['fetchSessionSnapshot'];
  private readonly coalescer: SessionStreamCoalescer;

  private noticesStream: grpc.ClientReadableStream<NoticeFrame__Output> | null = null;
  private readonly sessionStreams = new Map<
    string,
    { stream: grpc.ClientReadableStream<SessionServerFrame__Output>; lastSeq: bigint; nodeId: string }
  >();
  private readonly backgroundStreams = new Map<
    string,
    grpc.ClientReadableStream<BackgroundServerFrame__Output>
  >();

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

  public getCoalescer(): SessionStreamCoalescer {
    return this.coalescer;
  }

  public startWatchNotices(afterNoticeId: string | number = 0, nodeId?: string): void {
    const conn = this.pool.require('NoticeService', nodeId);
    this.stopWatchNotices();

    const stream = conn.notice.watchNotices({ afterNoticeId }, conn.buildMetadata());
    this.noticesStream = stream;

    stream.on('data', (frame: NoticeFrame__Output) => {
      this.emit('notice', frame);
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.emit('streamError', { stream: 'notices', error: formatGrpcError(err).message });
    });
    stream.on('end', () => {
      if (this.noticesStream === stream) {
        this.noticesStream = null;
      }
    });
  }

  public stopWatchNotices(): void {
    if (this.noticesStream) {
      const current = this.noticesStream;
      this.noticesStream = null;
      try {
        current.cancel();
      } catch {
        // ignore cancel errors
      }
    }
  }

  public watchSession(
    sessionId: string,
    afterSeq: string | number = 0,
    nodeId?: string,
  ): void {
    const conn = this.pool.require('SessionService', nodeId);
    this.unwatchSession(sessionId);

    const initialSeq = BigInt(afterSeq || 0);
    const stream = conn.session.watchSession(
      { sessionId, afterSeq: initialSeq.toString() },
      conn.buildMetadata(),
    );
    const entry = { stream, lastSeq: initialSeq, nodeId: conn.nodeId };
    this.sessionStreams.set(sessionId, entry);

    stream.on('data', (frame: SessionServerFrame__Output) => {
      const seqNum = BigInt(frame.seq || '0');
      if (seqNum > entry.lastSeq) {
        entry.lastSeq = seqNum;
      }

      // Push through micro-batch coalescer (non-delta frames flush pending deltas & emit immediately)
      this.coalescer.push(frame);

      // Automatic StreamGapEvent recovery: fetch full snapshot & re-subscribe from latest_seq
      if (frame.event === 'streamGap' && frame.streamGap) {
        void this.recoverSessionFromStreamGap(sessionId, entry.nodeId);
      }
    });

    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.coalescer.flush(sessionId);
      this.emit('streamError', {
        stream: 'session',
        key: sessionId,
        error: formatGrpcError(err).message,
      });
    });

    stream.on('end', () => {
      this.coalescer.flush(sessionId);
      const active = this.sessionStreams.get(sessionId);
      if (active?.stream === stream) {
        this.sessionStreams.delete(sessionId);
      }
    });
  }

  private async recoverSessionFromStreamGap(sessionId: string, nodeId: string): Promise<void> {
    if (!this.pool.has(nodeId)) {
      return;
    }
    try {
      const snapshot = await this.fetchSessionSnapshot(sessionId, 200, nodeId);
      const payload: SessionSnapshotRefreshEvent = {
        sessionId,
        snapshot,
        reason: 'stream_gap',
      };
      this.emit('sessionSnapshotRefresh', payload);
      if (this.pool.has(nodeId)) {
        this.watchSession(sessionId, snapshot.latestSeq || '0', nodeId);
      }
    } catch (err) {
      this.emit('streamError', {
        stream: 'session',
        key: sessionId,
        error: `StreamGap snapshot recovery failed: ${(err as Error).message}`,
      });
    }
  }

  public unwatchSession(sessionId: string): void {
    this.coalescer.clear(sessionId);
    const existing = this.sessionStreams.get(sessionId);
    if (existing) {
      this.sessionStreams.delete(sessionId);
      try {
        existing.stream.cancel();
      } catch {
        // ignore
      }
    }
  }

  public watchBackground(
    taskId: string,
    afterOffset: string | number = 0,
    nodeId?: string,
  ): void {
    const conn = this.pool.require('BackgroundService', nodeId);
    this.unwatchBackground(taskId);

    const stream = conn.background.watchBackground(
      { taskId, afterOffset: String(afterOffset || 0) },
      conn.buildMetadata(),
    );
    this.backgroundStreams.set(taskId, stream);

    stream.on('data', (frame: BackgroundServerFrame__Output) => {
      this.emit('backgroundFrame', serializeBackgroundFrame(frame));
    });
    stream.on('error', (err: grpc.ServiceError) => {
      if (err.code === grpc.status.CANCELLED) {
        return;
      }
      this.emit('streamError', {
        stream: 'background',
        key: taskId,
        error: formatGrpcError(err).message,
      });
    });
    stream.on('end', () => {
      if (this.backgroundStreams.get(taskId) === stream) {
        this.backgroundStreams.delete(taskId);
      }
    });
  }

  public unwatchBackground(taskId: string): void {
    const existing = this.backgroundStreams.get(taskId);
    if (existing) {
      this.backgroundStreams.delete(taskId);
      try {
        existing.cancel();
      } catch {
        // ignore
      }
    }
  }

  public stopAll(): void {
    this.coalescer.clear();
    this.stopWatchNotices();

    for (const [, entry] of this.sessionStreams) {
      try {
        entry.stream.cancel();
      } catch {
        // ignore
      }
    }
    this.sessionStreams.clear();

    for (const [, stream] of this.backgroundStreams) {
      try {
        stream.cancel();
      } catch {
        // ignore
      }
    }
    this.backgroundStreams.clear();
  }
}
