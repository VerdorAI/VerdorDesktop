import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import { initDesktopMainLogger } from '../../../src/main/app/logger';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { RpcStreamHub } from '../../../src/main/rpc/stream-hub';

function makeMockStream() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    cancel: vi.fn(),
  });
}

describe('RpcStreamHub error & disconnect logging to desktop.log', () => {
  let tmpDir: string;
  let logFile: string;

  beforeEach(() => {
    vi.useFakeTimers();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-stream-hub-log-'));
    logFile = path.join(tmpDir, 'desktop.log');
    initDesktopMainLogger(logFile);
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes structured WARN entries to desktop.log on stream errors and unexpected disconnects, ignoring CANCELLED', async () => {
    const sessionStreams: ReturnType<typeof makeMockStream>[] = [];
    const noticeStreams: ReturnType<typeof makeMockStream>[] = [];
    const bgStreams: ReturnType<typeof makeMockStream>[] = [];

    const pool = {
      has: vi.fn(() => true),
      getClientId: () => 'client-log-test',
      require: vi.fn(() => ({
        nodeId: 'local',
        session: {
          watchSession: vi.fn(() => {
            const s = makeMockStream();
            sessionStreams.push(s);
            return s;
          }),
        },
        notice: {
          watchNotices: vi.fn(() => {
            const s = makeMockStream();
            noticeStreams.push(s);
            return s;
          }),
        },
        background: {
          watchBackground: vi.fn(() => {
            const s = makeMockStream();
            bgStreams.push(s);
            return s;
          }),
        },
        buildMetadata: () => new grpc.Metadata(),
      })),
    } as unknown as GrpcClientPool;

    const fetchSessionSnapshot = vi.fn(
      async (): Promise<GetSessionSnapshotResponse__Output> =>
        ({ latestSeq: '12' }) as GetSessionSnapshotResponse__Output,
    );

    const hub = new RpcStreamHub({ pool, fetchSessionSnapshot });
    const streamErrors: Array<{ stream: string; key?: string; error: string }> = [];
    hub.on('streamError', (e) => streamErrors.push(e));

    hub.startWatchNotices('0', 'local');
    hub.watchSession('sess-disconnect', '5', 'local');
    hub.watchBackground('task-1', '0', 'local');

    // 1. 正常主动取消 (CANCELLED) 不应产生错误日志或 streamError
    bgStreams[0].emit(
      'error',
      Object.assign(new Error('cancelled by client'), { code: grpc.status.CANCELLED }),
    );
    expect(streamErrors).toHaveLength(0);
    expect(fs.existsSync(logFile)).toBe(false);

    // 2. 非 CANCELLED 的 session/notice/background 断连与错误必须全部写入 desktop.log
    // 其中 watchBackground 对可重试错误（如 INTERNAL）执行静默快速重连并记 WARN，对不可重试错误记 error 并上报 streamError（BUG 0184）。
    sessionStreams[0].emit(
      'error',
      Object.assign(new Error('upstream transport closed'), { code: grpc.status.UNAVAILABLE }),
    );
    noticeStreams[0].emit('end');
    bgStreams[0].emit(
      'error',
      Object.assign(new Error('pty broken pipe'), { code: grpc.status.INTERNAL }),
    );
    expect(streamErrors).toHaveLength(1);

    // 触发新一轮 watchBackground 并发送不可重试错误，验证上报 streamError 与 WARN 日志
    hub.watchBackground('task-2', '0', 'local');
    bgStreams[1].emit(
      'error',
      Object.assign(new Error('task not found'), { code: grpc.status.NOT_FOUND }),
    );

    expect(streamErrors).toHaveLength(2);
    expect(fs.existsSync(logFile)).toBe(true);
    const content = fs.readFileSync(logFile, 'utf8');
    expect(content).toContain('[WARN] [stream-hub] Session watch stream error');
    expect(content).toContain('"sessionId":"sess-disconnect"');
    expect(content).toContain('[WARN] [stream-hub] Notice stream ended unexpectedly, scheduling reconnect');
    expect(content).toContain('[WARN] [stream-hub] Background watch stream interrupted; scheduling fast resume');
    expect(content).toContain('"taskId":"task-1"');
    expect(content).toContain('[WARN] [stream-hub] Background watch stream error');
    expect(content).toContain('"taskId":"task-2"');

    hub.stopAll();
  });
});
