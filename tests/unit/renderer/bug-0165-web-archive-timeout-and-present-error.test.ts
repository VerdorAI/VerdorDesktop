import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_CONNECT_RPC_TIMEOUT_MS,
  ARCHIVE_SNAPSHOT_READ_CONNECT_TIMEOUT_MS,
  archiveSessionViaConnect,
  getSessionArchiveSnapshotViaConnect,
  reclaimArchivedWorktreeViaConnect,
  unarchiveSessionViaConnect,
} from '@/platform/web/service-rpc';
import { WebStreamHub } from '@/platform/web/streams';
import { presentError } from '@/lib/presentError';

describe('BUG 0165 · Web 归档超时预算、ARCHIVE_BATCH_TIMEOUT 文案与 WebStreamHub ABORTED 退避', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('Web Connect 归档与恢复 RPC 脱离 15s 默认超时，按 120s / 60s 预算等待响应', async () => {
    expect(ARCHIVE_CONNECT_RPC_TIMEOUT_MS).toBe(120_000);
    expect(ARCHIVE_SNAPSHOT_READ_CONNECT_TIMEOUT_MS).toBe(60_000);

    const makeSlowFetch = (delayMs: number, body: Record<string, unknown>): typeof globalThis.fetch =>
      (_url, init) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve(new Response(JSON.stringify(body), { status: 200 }));
          }, delayMs);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });

    const ep = (delayMs: number, body: Record<string, unknown>) => ({
      baseUrl: 'https://daemon.test.invalid',
      bearerToken: 'tok',
      fetchImpl: makeSlowFetch(delayMs, body),
    });

    // 25s 返回在旧 15s 默认超时下必败，新 120s / 60s 预算下应平稳成功
    const p1 = archiveSessionViaConnect(ep(25_000, { worktreeReclaimed: false }), { sessionId: 's-1' });
    const p2 = unarchiveSessionViaConnect(ep(25_000, { conflictFiles: [] }), { sessionId: 's-1' });
    const p3 = reclaimArchivedWorktreeViaConnect(ep(25_000, { reclaimed: true }), { sessionId: 's-1' });
    const p4 = getSessionArchiveSnapshotViaConnect(ep(25_000, { reclaimSupported: true }), { sessionId: 's-1' });

    await vi.advanceTimersByTimeAsync(25_000);
    await expect(p1).resolves.toMatchObject({ worktreeReclaimed: false });
    await expect(p2).resolves.toMatchObject({ conflictFiles: [] });
    await expect(p3).resolves.toMatchObject({ reclaimed: true });
    await expect(p4).resolves.toMatchObject({ reclaimSupported: true });
  });

  it('presentError 清晰区分整批归档超时 ARCHIVE_BATCH_TIMEOUT 与单仓超时', () => {
    const batchErr = Object.assign(new Error('archive session timed out'), {
      grpcCode: 4,
      errorReason: 'ARCHIVE_BATCH_TIMEOUT',
      errorDomain: 'verdor.dev',
    });
    expect(presentError(batchErr)).toEqual({
      message: '归档耗时过长已超时，请稍后重试',
      detail: 'gRPC DEADLINE_EXCEEDED · ARCHIVE_BATCH_TIMEOUT',
      reason: 'ARCHIVE_BATCH_TIMEOUT',
    });

    const singleErr = Object.assign(new Error('snapshot VerdorDocument timed out'), {
      grpcCode: 4,
      errorReason: 'ARCHIVE_SNAPSHOT_TIMEOUT',
      errorDomain: 'verdor.dev',
      errorMetadata: { mount_alias: 'VerdorDocument' },
    });
    expect(presentError(singleErr).message).toBe(
      '保存工作区快照超时：「VerdorDocument」响应过慢，请稍后重试或减少大改动',
    );
  });

  it('WebStreamHub 遇 HTTP 409 (ABORTED) 生命周期锁时按阶梯退避且不刷屏 streamError，归档后停连', async () => {
    const hub = new WebStreamHub(5);
    const errors: unknown[] = [];
    hub.onStreamError((e) => errors.push(e));

    let archived = false;
    const fetchSnapshot = vi.fn(
      async () =>
        ({
          latestSeq: '42',
          session: { archivedUnixMs: archived ? '1797665000000' : '0' },
          messages: [],
          pendingApprovals: [],
          recentEvents: [],
          hasMoreMessages: false,
          oldestMessageSeq: '0',
          externalSubagents: [],
          availableCommands: [],
          recap: null,
          deliveryQueue: null,
          continuationMarkers: [],
          activeContinuation: null,
          approvalExecutions: [],
        }) as unknown as Awaited<
          ReturnType<NonNullable<Parameters<WebStreamHub['setSessionSnapshotFetcher']>[0]>>
        >,
    );
    hub.setSessionSnapshotFetcher(fetchSnapshot);

    const mockFetch = vi.fn<typeof globalThis.fetch>(async () => new Response('aborted', { status: 409 }));
    hub.watchSession('sess-web-lock', '42', {
      baseUrl: 'https://daemon.test.invalid',
      bearerToken: null,
      fetchImpl: mockFetch,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(0);

    // 第 1 次退避 500ms
    await vi.advanceTimersByTimeAsync(499);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(0);

    // 第 2 次退避 1000ms，期间归档完成 -> 拉快照看到 archivedUnixMs > 0 后不再重建 WatchSession
    archived = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(0);

    hub.abortAllStreamsAndFlush();
  });
});
