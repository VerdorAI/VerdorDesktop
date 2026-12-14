import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';

function makeMockStream() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    cancel: vi.fn(),
  });
}

describe('BUG 0099: RpcStreamHub StreamGap recovery suppresses ResourceExhausted error and retries snapshot with backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('suppresses accompanied ResourceExhausted streamError and re-watches after transient snapshot timeout', async () => {
    const streams: ReturnType<typeof makeMockStream>[] = [];
    const watchSession = vi.fn(() => {
      const s = makeMockStream();
      streams.push(s);
      return s;
    });
    const pool = {
      has: vi.fn(() => true),
      require: vi.fn(() => ({
        nodeId: 'local',
        session: { watchSession },
        buildMetadata: () => new grpc.Metadata(),
      })),
    } as unknown as GrpcClientPool;

    let attempts = 0;
    const fetchSessionSnapshot = vi.fn(async (): Promise<GetSessionSnapshotResponse__Output> => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Deadline exceeded after 15.002s');
      }
      return { latestSeq: '42' } as GetSessionSnapshotResponse__Output;
    });

    const hub = new RpcStreamHub({
      pool,
      fetchSessionSnapshot,
    });

    const errors: unknown[] = [];
    const refreshes: unknown[] = [];
    hub.on('streamError', (e) => errors.push(e));
    hub.on('sessionSnapshotRefresh', (r) => refreshes.push(r));

    hub.watchSession('sess-gap', '10', 'local');
    expect(watchSession).toHaveBeenCalledTimes(1);

    // 模拟背压触发 streamGap 后底层流以 RESOURCE_EXHAUSTED 结束
    streams[0].emit('data', {
      sessionId: 'sess-gap',
      seq: '11',
      event: 'streamGap',
      streamGap: { requestedAfterSeq: '10', earliestAvailableSeq: '20', latestSeq: '40', reason: 'slow' },
    });
    streams[0].emit('error', Object.assign(new Error('backpressure'), { code: grpc.status.RESOURCE_EXHAUSTED }));

    // 不得误派发 streamError 污染队列状态
    expect(errors).toHaveLength(0);

    // 推进指数退避定时器：第 1 次失败后自动重试第 2 次成功并重建 watchSession
    await vi.runAllTimersAsync();

    expect(fetchSessionSnapshot).toHaveBeenCalledTimes(2);
    expect(refreshes).toHaveLength(1);
    expect(watchSession).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(0);

    hub.stopAll();
  });
});
