import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_COALESCE_MAX_BYTES,
  DEFAULT_COALESCE_WINDOW_MS,
  SessionStreamCoalescer,
} from '../../../src/main/rpc/stream-hub';
import type { SessionServerFrame__Output } from '../../../src/shared/types';

function makeTextDelta(
  seq: number,
  delta: string,
  opts: { sessionId?: string; turnId?: string; itemId?: string; ts?: number } = {},
): SessionServerFrame__Output {
  return {
    sessionId: opts.sessionId ?? 'sess-1',
    seq: String(seq),
    timestampUnixMs: String(opts.ts ?? 1_700_000_000_000 + seq),
    turnId: opts.turnId ?? 'turn-1',
    event: 'textDelta',
    textDelta: {
      itemId: opts.itemId ?? 'item-text-1',
      delta,
    },
  };
}

function makeThinkingDelta(
  seq: number,
  delta: string,
  opts: { sessionId?: string; turnId?: string; itemId?: string; ts?: number } = {},
): SessionServerFrame__Output {
  return {
    sessionId: opts.sessionId ?? 'sess-1',
    seq: String(seq),
    timestampUnixMs: String(opts.ts ?? 1_700_000_000_000 + seq),
    turnId: opts.turnId ?? 'turn-1',
    event: 'thinkingDelta',
    thinkingDelta: {
      itemId: opts.itemId ?? 'item-think-1',
      delta,
    },
  };
}

describe('main/rpc/stream-hub SessionStreamCoalescer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces high-frequency textDelta and thinkingDelta frames within the 16-32ms window', () => {
    const emitted: SessionServerFrame__Output[] = [];
    const coalescer = new SessionStreamCoalescer({
      windowMs: DEFAULT_COALESCE_WINDOW_MS, // 24ms (within 16-32ms)
      onEmit: (frame) => emitted.push(frame),
    });

    expect(coalescer.getWindowMs()).toBeGreaterThanOrEqual(16);
    expect(coalescer.getWindowMs()).toBeLessThanOrEqual(32);

    // Push 50 rapid textDelta frames in a single burst
    for (let i = 1; i <= 50; i += 1) {
      coalescer.push(makeTextDelta(i, `w${i} `));
    }

    // Nothing emitted yet before window expires
    expect(emitted).toHaveLength(0);
    expect(coalescer.hasPending('sess-1')).toBe(true);

    vi.advanceTimersByTime(DEFAULT_COALESCE_WINDOW_MS);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].event).toBe('textDelta');
    expect(emitted[0].seq).toBe('50');
    expect(emitted[0].textDelta?.itemId).toBe('item-text-1');
    expect(emitted[0].textDelta?.delta).toBe(
      Array.from({ length: 50 }, (_, idx) => `w${idx + 1} `).join(''),
    );

    // Next burst: thinkingDelta frames
    coalescer.push(makeThinkingDelta(51, 'step 1 -> '));
    coalescer.push(makeThinkingDelta(52, 'step 2'));
    expect(emitted).toHaveLength(1);

    vi.advanceTimersByTime(DEFAULT_COALESCE_WINDOW_MS);
    expect(emitted).toHaveLength(2);
    expect(emitted[1].event).toBe('thinkingDelta');
    expect(emitted[1].seq).toBe('52');
    expect(emitted[1].thinkingDelta?.delta).toBe('step 1 -> step 2');

    coalescer.dispose();
  });

  it('flushes immediately when accumulated UTF-8 delta size reaches 64KB without waiting for timer', () => {
    const emitted: SessionServerFrame__Output[] = [];
    const coalescer = new SessionStreamCoalescer({
      windowMs: 24,
      maxBytes: DEFAULT_COALESCE_MAX_BYTES,
      onEmit: (frame) => emitted.push(frame),
    });

    const chunk32k = 'a'.repeat(32 * 1024);
    coalescer.push(makeTextDelta(1, chunk32k));
    expect(emitted).toHaveLength(0);

    // Second 32KB pushes buffer to exactly 64KB -> immediate synchronous flush
    coalescer.push(makeTextDelta(2, chunk32k));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].seq).toBe('2');
    expect(Buffer.byteLength(emitted[0].textDelta?.delta ?? '', 'utf8')).toBe(64 * 1024);
    expect(coalescer.hasPending('sess-1')).toBe(false);

    // Advancing timer must not emit duplicate frames
    vi.advanceTimersByTime(100);
    expect(emitted).toHaveLength(1);
    coalescer.dispose();
  });

  it('passes approvalRequested, turnSettled, turnAborted, tool calls, and streamGap with zero latency while preserving strict order', () => {
    const emitted: SessionServerFrame__Output[] = [];
    const coalescer = new SessionStreamCoalescer({
      windowMs: 32,
      onEmit: (frame) => emitted.push(frame),
    });

    // 1. Buffer two text deltas
    coalescer.push(makeTextDelta(1, 'Let me run '));
    coalescer.push(makeTextDelta(2, 'this command.'));
    expect(emitted).toHaveLength(0);

    // 2. Approval request arrives -> must synchronously flush buffered delta FIRST, then emit approval immediately
    const approvalFrame: SessionServerFrame__Output = {
      sessionId: 'sess-1',
      seq: '3',
      timestampUnixMs: String(Date.now()),
      turnId: 'turn-1',
      event: 'approvalRequested',
      approvalRequested: {
        approval: {
          approvalId: 'appr-99',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          toolCallId: 'tc-99',
          toolName: 'bash',
          inputJson: '{"cmd":"ls"}',
          reason: 'needs approval',
          supportsRewrite: false,
          createdUnixMs: String(Date.now()),
        },
      },
    };
    coalescer.push(approvalFrame);

    // Zero timer advance! Both frames already emitted in strict order [textDelta(1+2), approvalRequested(3)]
    expect(emitted).toHaveLength(2);
    expect(emitted[0].event).toBe('textDelta');
    expect(emitted[0].seq).toBe('2');
    expect(emitted[0].textDelta?.delta).toBe('Let me run this command.');
    expect(emitted[1].event).toBe('approvalRequested');
    expect(emitted[1].seq).toBe('3');

    // 3. Another text delta followed immediately by turnSettled terminal frame
    coalescer.push(makeTextDelta(4, 'Done!'));
    expect(emitted).toHaveLength(2);

    const settledFrame: SessionServerFrame__Output = {
      sessionId: 'sess-1',
      seq: '5',
      timestampUnixMs: String(Date.now()),
      turnId: 'turn-1',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_COMPLETED',
        errorMessage: '',
        turnUsage: null,
        undoCount: 0,
      },
    };
    coalescer.push(settledFrame);

    expect(emitted).toHaveLength(4);
    expect(emitted[2].event).toBe('textDelta');
    expect(emitted[2].textDelta?.delta).toBe('Done!');
    expect(emitted[3].event).toBe('turnSettled');
    expect(emitted[3].seq).toBe('5');

    // 4. Error / streamGap frame passes immediately too
    const gapFrame: SessionServerFrame__Output = {
      sessionId: 'sess-1',
      seq: '6',
      timestampUnixMs: String(Date.now()),
      turnId: '',
      event: 'streamGap',
      streamGap: {
        requestedAfterSeq: '5',
        earliestAvailableSeq: '10',
        latestSeq: '12',
        reason: 'slow_consumer',
      },
    };
    coalescer.push(gapFrame);
    expect(emitted).toHaveLength(5);
    expect(emitted[4].event).toBe('streamGap');

    coalescer.dispose();
  });

  it('never merges across different turnId, event kind, itemId, or sessionId boundaries', () => {
    const emitted: SessionServerFrame__Output[] = [];
    const coalescer = new SessionStreamCoalescer({
      windowMs: 24,
      onEmit: (frame) => emitted.push(frame),
    });

    coalescer.push(makeThinkingDelta(1, 'thinking...', { sessionId: 'sess-a', turnId: 't1', itemId: 'i1' }));
    // Switching from thinkingDelta to textDelta in same session flushes thinkingDelta synchronously
    coalescer.push(makeTextDelta(2, 'answer ', { sessionId: 'sess-a', turnId: 't1', itemId: 'i2' }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].event).toBe('thinkingDelta');

    // Different session buffers independently without flushing sess-a
    coalescer.push(makeTextDelta(1, 'other-sess', { sessionId: 'sess-b', turnId: 't1', itemId: 'i1' }));
    expect(emitted).toHaveLength(1);

    // Switching turnId on sess-a flushes prior textDelta
    coalescer.push(makeTextDelta(3, 'next-turn', { sessionId: 'sess-a', turnId: 't2', itemId: 'i2' }));
    expect(emitted).toHaveLength(2);
    expect(emitted[1].turnId).toBe('t1');
    expect(emitted[1].textDelta?.delta).toBe('answer ');

    vi.advanceTimersByTime(24);
    expect(emitted).toHaveLength(4);
    expect(emitted.map((f) => `${f.sessionId}:${f.turnId}:${f.event}`)).toEqual([
      'sess-a:t1:thinkingDelta',
      'sess-a:t1:textDelta',
      'sess-b:t1:textDelta',
      'sess-a:t2:textDelta',
    ]);

    coalescer.dispose();
  });
});
