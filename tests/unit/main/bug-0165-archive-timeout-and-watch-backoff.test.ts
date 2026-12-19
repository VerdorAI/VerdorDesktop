import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';

function makeMockStream() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    cancel: vi.fn(),
  });
}

describe('BUG 0165 · Electron 归档 RPC 超时放宽与 WatchSession 遇 ABORTED 退避防风暴', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('archiveSession / unarchiveSession / reclaimArchivedWorktree 使用 120s 超时，快照读取使用 60s 超时', async () => {
    const buildCallOptions = vi.fn((timeoutMs?: number) => ({ timeoutMs }));
    const unary = (response: unknown) =>
      vi.fn(
        (
          _req: unknown,
          _md: unknown,
          _opts: unknown,
          done: (err: null, value: unknown) => void,
        ) => done(null, response),
      );
    const session = {
      archiveSession: unary({ worktreeReclaimed: false }),
      unarchiveSession: unary({ conflictFiles: [] }),
      reclaimArchivedWorktree: unary({ reclaimed: false }),
      getSessionArchiveSnapshot: unary({ committedPatches: {} }),
    };
    const pool = {
      require: vi.fn(() => ({ session, buildMetadata: () => ({}), buildCallOptions })),
    };

    const service = new SessionRpcService(pool as unknown as GrpcClientPool);
    await service.archiveSession({ sessionId: 'sess-1' });
    await service.unarchiveSession({ sessionId: 'sess-1' });
    await service.reclaimArchivedWorktree({ sessionId: 'sess-1' });
    await service.getSessionArchiveSnapshot({ sessionId: 'sess-1' });

    expect(buildCallOptions.mock.calls.map((c) => c[0])).toEqual([
      120_000,
      120_000,
      120_000,
      60_000,
    ]);
  });

  it('WatchSession 在归档独占锁期间持续遇 ABORTED 时严格按指数退避重连，不派发误导 streamError 且归档后停连', async () => {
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

    let archived = false;
    const fetchSessionSnapshot = vi.fn(
      async (): Promise<GetSessionSnapshotResponse__Output> =>
        ({
          latestSeq: '2227',
          session: archived ? { archivedUnixMs: '1797665000000' } : { archivedUnixMs: '0' },
        }) as unknown as GetSessionSnapshotResponse__Output,
    );

    const hub = new RpcStreamHub({ pool, fetchSessionSnapshot });
    const streamErrors: unknown[] = [];
    hub.on('streamError', (ev) => streamErrors.push(ev));

    hub.watchSession('sess-archive-lock', '2227', 'local');
    expect(watchSession).toHaveBeenCalledTimes(1);

    // 1. 归档关闭 Actor，首流触发 UNAVAILABLE (session closed) -> 立即恢复建立第 2 条流。
    streams[0].emit('error', Object.assign(new Error('session closed'), { code: grpc.status.UNAVAILABLE }));
    await vi.advanceTimersByTimeAsync(0);
    expect(watchSession).toHaveBeenCalledTimes(2);
    expect(streamErrors).toHaveLength(1);

    // 2. 第 2、3、4 条流立刻撞上 Daemon archiveGate 返回 ABORTED -> 必须依次退避 500ms / 1000ms / 2000ms，不新增 streamError。
    const abortedErr = Object.assign(
      new Error('session lifecycle operation in progress; retry'),
      { code: grpc.status.ABORTED },
    );
    streams[1].emit('error', abortedErr);
    expect(streamErrors).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(watchSession).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(watchSession).toHaveBeenCalledTimes(3);

    streams[2].emit('error', abortedErr);
    await vi.advanceTimersByTimeAsync(999);
    expect(watchSession).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(watchSession).toHaveBeenCalledTimes(4);

    // 3. 第 4 条流遇 ABORTED 后，在 2000ms 退避期间归档完成 -> 拉快照看到 archivedUnixMs > 0 即停止重连。
    archived = true;
    streams[3].emit('error', abortedErr);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(watchSession).toHaveBeenCalledTimes(4);
    expect(streamErrors).toHaveLength(1);

    hub.stopAll();
  });

  it('WatchSession 在归档失败解锁后收到真实数据帧时清零退避计数，恢复正常秒级断流恢复', async () => {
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
    const fetchSessionSnapshot = vi.fn(
      async (): Promise<GetSessionSnapshotResponse__Output> =>
        ({
          latestSeq: '10',
          session: { archivedUnixMs: '0' },
        }) as unknown as GetSessionSnapshotResponse__Output,
    );

    const hub = new RpcStreamHub({ pool, fetchSessionSnapshot });
    hub.watchSession('sess-recover', '10', 'local');

    // 先触发 2 次 ABORTED 累加退避至 1000ms
    const abortedErr = Object.assign(new Error('lifecycle lock'), { code: grpc.status.ABORTED });
    streams[0].emit('error', abortedErr);
    await vi.advanceTimersByTimeAsync(500);
    expect(watchSession).toHaveBeenCalledTimes(2);

    // 归档失败释放锁后，恢复流收到首帧 data -> 清零退避步数
    streams[1].emit('data', { sessionId: 'sess-recover', seq: '11', event: 'watchAttached' });

    // 后续再次遇到普通断流应立即 0ms 恢复
    streams[1].emit('error', Object.assign(new Error('reset'), { code: grpc.status.UNAVAILABLE }));
    await vi.advanceTimersByTimeAsync(0);
    expect(watchSession).toHaveBeenCalledTimes(3);

    hub.stopAll();
  });
});
