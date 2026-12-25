import { describe, expect, it } from 'vitest';
import {
  canMergeAdjacentFrames,
  createRendererStreamBatcher,
  type BatchableSessionFrame,
} from '@/entities/timeline/batcher';

function makeTextDeltaFrame(overrides: {
  nodeId?: string;
  sessionId?: string;
  turnId?: string;
  seq?: string;
  itemId?: string;
  subagentId?: string;
  delta: string;
}): BatchableSessionFrame {
  return {
    ...(overrides.nodeId !== undefined ? { nodeId: overrides.nodeId } : {}),
    sessionId: overrides.sessionId ?? 'sess-shared',
    seq: overrides.seq ?? '1',
    timestampUnixMs: '1700000000000',
    turnId: overrides.turnId ?? 'turn-1',
    event: 'textDelta',
    textDelta: {
      itemId: overrides.itemId ?? 'item-1',
      delta: overrides.delta,
      subagentId: overrides.subagentId ?? '',
    },
  };
}

function makeThinkingDeltaFrame(overrides: {
  nodeId?: string;
  sessionId?: string;
  turnId?: string;
  seq?: string;
  itemId?: string;
  delta: string;
}): BatchableSessionFrame {
  return {
    ...(overrides.nodeId !== undefined ? { nodeId: overrides.nodeId } : {}),
    sessionId: overrides.sessionId ?? 'sess-shared',
    seq: overrides.seq ?? '1',
    timestampUnixMs: '1700000000000',
    turnId: overrides.turnId ?? 'turn-1',
    event: 'thinkingDelta',
    thinkingDelta: {
      itemId: overrides.itemId ?? 'think-1',
      delta: overrides.delta,
      subagentId: '',
    },
  };
}

describe('Stage 2C · RendererStreamBatcher 多设备 nodeId 隔离守卫', () => {
  it('canMergeAdjacentFrames 合并同 (nodeId, sessionId) 增量帧并严格阻断跨 nodeId 合并', () => {
    const a1 = makeTextDeltaFrame({ nodeId: 'node-a', seq: '1', delta: 'hello ' });
    const a2 = makeTextDeltaFrame({ nodeId: 'node-a', seq: '2', delta: 'world' });
    const b1 = makeTextDeltaFrame({ nodeId: 'node-b', seq: '1', delta: 'from-b' });
    const noNode = makeTextDeltaFrame({ seq: '1', delta: 'legacy' });

    expect(canMergeAdjacentFrames(a1, a2)).toBe(true);
    expect(canMergeAdjacentFrames(a1, b1)).toBe(false);
    expect(canMergeAdjacentFrames(a1, noNode)).toBe(false);
    expect(canMergeAdjacentFrames(noNode, makeTextDeltaFrame({ seq: '2', delta: '2' }))).toBe(true);

    const thinkA = makeThinkingDeltaFrame({ nodeId: 'node-a', seq: '1', delta: 'step1' });
    const thinkA2 = makeThinkingDeltaFrame({ nodeId: 'node-a', seq: '2', delta: 'step2' });
    const thinkB = makeThinkingDeltaFrame({ nodeId: 'node-b', seq: '1', delta: 'other' });
    expect(canMergeAdjacentFrames(thinkA, thinkA2)).toBe(true);
    expect(canMergeAdjacentFrames(thinkA, thinkB)).toBe(false);
  });

  it('RendererStreamBatcher 合批同节点文本并保留 nodeId，同时严格切分不同节点的同 sessionId 帧', () => {
    const flushed: BatchableSessionFrame[][] = [];
    let scheduledFn: (() => void) | null = null;
    const batcher = createRendererStreamBatcher({
      windowMs: 20,
      onFlush: (frames) => flushed.push(frames),
      setTimer: (fn) => {
        scheduledFn = fn;
        return 1;
      },
      clearTimer: () => {
        scheduledFn = null;
      },
    });

    try {
      batcher.push(makeTextDeltaFrame({ nodeId: 'node-a', seq: '1', delta: 'Alpha-' }));
      batcher.push(makeTextDeltaFrame({ nodeId: 'node-a', seq: '2', delta: 'One' }));
      batcher.push(makeTextDeltaFrame({ nodeId: 'node-b', seq: '1', delta: 'Beta-' }));
      batcher.push(makeTextDeltaFrame({ nodeId: 'node-b', seq: '2', delta: 'Two' }));
      batcher.push(makeTextDeltaFrame({ nodeId: 'node-a', seq: '3', delta: '-Tail' }));

      expect(batcher.pendingCount()).toBe(3);
      expect(scheduledFn).not.toBeNull();
      scheduledFn!();

      expect(flushed).toHaveLength(1);
      expect(flushed[0]).toHaveLength(3);
      expect(flushed[0][0]).toMatchObject({
        nodeId: 'node-a',
        sessionId: 'sess-shared',
        seq: '2',
        textDelta: { delta: 'Alpha-One' },
      });
      expect(flushed[0][1]).toMatchObject({
        nodeId: 'node-b',
        sessionId: 'sess-shared',
        seq: '2',
        textDelta: { delta: 'Beta-Two' },
      });
      expect(flushed[0][2]).toMatchObject({
        nodeId: 'node-a',
        sessionId: 'sess-shared',
        seq: '3',
        textDelta: { delta: '-Tail' },
      });
    } finally {
      batcher.dispose();
    }
  });

  it('thinkingDelta 与关键控制帧直通时均保留原始 nodeId 且互不串帧', () => {
    const flushed: BatchableSessionFrame[][] = [];
    const batcher = createRendererStreamBatcher({
      windowMs: 20,
      onFlush: (frames) => flushed.push(frames),
      setTimer: () => 1,
      clearTimer: () => {},
    });

    try {
      batcher.push(makeThinkingDeltaFrame({ nodeId: 'node-a', seq: '10', delta: 'plan:' }));
      batcher.push(makeThinkingDeltaFrame({ nodeId: 'node-a', seq: '11', delta: 'A' }));
      batcher.push(makeThinkingDeltaFrame({ nodeId: 'node-b', seq: '10', delta: 'plan:B' }));
      // 非增量关键帧立即直通刷新全部积压
      batcher.push({
        nodeId: 'node-a',
        sessionId: 'sess-shared',
        seq: '12',
        timestampUnixMs: '1700000000100',
        turnId: 'turn-1',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          turnUsage: null,
          undoCount: 0,
          contextWindow: null,
          errorReason: '',
          errorMetadata: {},
        },
      });

      expect(flushed).toHaveLength(1);
      expect(flushed[0]).toHaveLength(3);
      expect(flushed[0][0]).toMatchObject({
        nodeId: 'node-a',
        thinkingDelta: { delta: 'plan:A' },
      });
      expect(flushed[0][1]).toMatchObject({
        nodeId: 'node-b',
        thinkingDelta: { delta: 'plan:B' },
      });
      expect(flushed[0][2]).toMatchObject({
        nodeId: 'node-a',
        event: 'turnSettled',
      });
    } finally {
      batcher.dispose();
    }
  });
});
