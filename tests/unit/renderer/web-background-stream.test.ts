import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SerializedBackgroundFrame, StreamErrorEvent } from '@shared/types';
import { WebConnectAdapter } from '@/platform/web/adapter';
import { decodeBackgroundFrame } from '@/platform/web/background-stream';

// ==============================
// Connect 网关测试夹具
// ==============================

const backgroundPath = '/verdor.core.v1.BackgroundService';
const taskId = 'pty-editor-7';
const encoder = new TextEncoder();

function connect(adapter: WebConnectAdapter, baseUrl = 'https://gateway.example.test') {
  return adapter.connect({
    mode: 'remote',
    remote: { transport: 'connect_https', baseUrl, bearerToken: 'test-token' },
  });
}

function nodeResponse(path: string): object | undefined {
  if (path.endsWith('/Handshake')) return { daemonId: 'daemon-web', protocolVersion: 1 };
  if (path.endsWith('/ListHarnesses')) return { harnesses: [] };
  return undefined;
}

function streamFixture() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start: (value) => { controller = value; },
    cancel: cancelled,
  });

  return {
    response: () => new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }),
    write: (offset: number, event: object, delimiter = '\n') => {
      controller.enqueue(encoder.encode(JSON.stringify({
        taskId, offset: String(offset), timestampUnixMs: String(12400 + offset), ...event,
      }) + delimiter));
    },
    close: () => controller.close(),
    cancelled,
  };
}

function envelope(json: object, flag = 0): Uint8Array {
  const data = encoder.encode(JSON.stringify(json));
  const bytes = new Uint8Array(5 + data.length);
  bytes[0] = flag;
  new DataView(bytes.buffer).setUint32(1, data.length);
  bytes.set(data, 5);
  return bytes;
}

// ==============================
// 后台任务控制与流式订阅协议回归
// ==============================

describe('WebConnectAdapter 后台任务 RPC', () => {
  afterEach(() => vi.useRealTimers());

  it('按 Proto JSON oneof 发送 PTY 文本、原始字节和控制动作', async () => {
    const requests: unknown[] = [];
    const adapter = new WebConnectAdapter({
      fetchImpl: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        const node = nodeResponse(path);
        if (node) return Response.json(node);
        expect(path).toBe(`${backgroundPath}/ControlBackground`);
        expect(request.method).toBe('POST');
        requests.push(await request.json());
        return Response.json({ ok: true, message: 'applied' });
      },
    });
    try {
      await connect(adapter);
      await expect(adapter.writePtyInput(taskId, '中\n')).resolves.toMatchObject({ message: 'applied' });
      await adapter.writePtyInput(taskId, Uint8Array.of(255, 0, 128));
      await adapter.resizePty(taskId, 132, 46);
      await adapter.claimViewport(taskId, 110, 38);
      await adapter.killBackgroundTask(taskId, true);
      expect(requests).toEqual([
        { taskId, writePtyInput: { data: '5LitCg==' } },
        { taskId, writePtyInput: { data: '/wCA' } },
        { taskId, resizePty: { cols: 132, rows: 46 } },
        { taskId, claimViewport: { cols: 110, rows: 38 } },
        { taskId, killTask: { force: true } },
      ]);
    } finally {
      adapter.dispose();
    }
  });

  it('按 16ms 或 64KiB 冲刷 NDJSON，保持输出与关键事件顺序并清理取消订阅', async () => {
    vi.useFakeTimers();
    const streams = [streamFixture(), streamFixture(), streamFixture()];
    const signals: AbortSignal[] = [];
    const watchRequests: unknown[] = [];
    const adapter = new WebConnectAdapter({
      fetchImpl: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        const node = nodeResponse(path);
        if (node) return Response.json(node);
        expect(path).toBe(`${backgroundPath}/WatchBackground`);
        watchRequests.push(await request.json());
        signals.push(request.signal);
        return streams[signals.length - 1].response();
      },
    });
    const frames: SerializedBackgroundFrame[] = [];
    const unsubscribe = adapter.onBackgroundFrame((frame) => frames.push(frame));
    const events = () => frames.map(({ event, offset }) => [event, offset]);

    try {
      await connect(adapter);
      await expect(adapter.watchBackground(taskId, 42)).resolves.toEqual({ watching: true });
      streams[0].write(44, { ptyOutput: { data: '4ri/' } });
      streams[0].write(47, { ptyOutput: { data: '/wA=' } });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(15);
      expect(frames).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(events()).toEqual([['ptyOutput', '47']]);
      expect(frames[0].ptyOutput?.data).toEqual(Uint8Array.of(226, 184, 191, 255, 0));
      expect(frames[0].timestampUnixMs).toBe('12447');

      streams[0].write(32815, { ptyOutput: { data: btoa('A'.repeat(32768)) } });
      streams[0].write(65583, { ptyOutput: { data: btoa('B'.repeat(32768)) } });
      await vi.advanceTimersByTimeAsync(0);
      expect(frames[1].offset).toBe('65583');
      const merged = frames[1].ptyOutput?.data;
      expect(merged).toHaveLength(65536);
      expect(merged?.slice(32766, 32770)).toEqual(Uint8Array.of(65, 65, 66, 66));

      streams[0].write(65584, { ptyOutput: { data: 'Qw==' } });
      streams[0].write(65584, { ptyResized: { cols: 132, rows: 46, ownerClientId: 'client-7' } });
      streams[0].write(65584, { heartbeat: { daemonEpoch: 'epoch-7', latestOffset: 65584 } });
      streams[0].write(65585, { ptyOutput: { data: 'RA==' } }, '');
      streams[0].close();
      await vi.advanceTimersByTimeAsync(0);
      expect(events().slice(2)).toEqual([
        ['ptyOutput', '65584'], ['ptyResized', '65584'], ['heartbeat', '65584'], ['ptyOutput', '65585'],
      ]);
      expect(frames[3].ptyResized).toEqual({ cols: 132, rows: 46, ownerClientId: 'client-7' });
      expect(frames[4].heartbeat).toEqual({ daemonEpoch: 'epoch-7', latestOffset: '65584' });
      expect(frames.at(-1)?.ptyOutput?.data).toEqual(Uint8Array.of(68));

      await adapter.watchBackground(taskId, '65585');
      streams[1].write(65586, { ptyOutput: { data: 'RQ==' } });
      await vi.advanceTimersByTimeAsync(0);
      await adapter.unwatchBackground(taskId);
      await adapter.watchBackground(taskId, '65585');
      streams[2].write(65586, { ptyOutput: { data: 'Rg==' } });
      await vi.advanceTimersByTimeAsync(0);
      adapter.dispose();
      await vi.advanceTimersByTimeAsync(32);
      expect(frames).toHaveLength(6);
      expect(signals.slice(1).every((signal) => signal.aborted)).toBe(true);
      expect(streams[1].cancelled).toHaveBeenCalledOnce();
      expect(streams[2].cancelled).toHaveBeenCalledOnce();
      expect(watchRequests).toEqual([
        { taskId, afterOffset: '42' },
        { taskId, afterOffset: '65585' },
        { taskId, afterOffset: '65585' },
      ]);
    } finally {
      unsubscribe();
      adapter.dispose();
    }
  });

  it('通过真实 HTTP 往返兼容标准 Connect 请求及跨分片的二进制帧头', async () => {
    const watches: Array<{ type: string | undefined; body: Buffer }> = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const node = nodeResponse(req.url ?? '');
      if (node) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(node));
        return;
      }
      if ((req.url ?? '').endsWith('/WatchNotices')) {
        res.writeHead(200, { 'Content-Type': 'application/connect+json' });
        return;
      }

      const type = req.headers['content-type'];
      watches.push({ type, body: Buffer.concat(chunks) });
      if (type !== 'application/connect+json') {
        res.writeHead(415).end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/connect+json' });
      const output = envelope({ taskId, offset: '9007199254740997', ptyOutput: { data: '4ri/' } });
      res.write(output.subarray(0, 2));
      setImmediate(() => {
        res.write(output.subarray(2));
        res.write(envelope({
          taskId, offset: '9007199254740997', taskStateChanged: { status: 'TASK_STATUS_EXITED' },
        }));
        res.end(envelope({ metadata: {} }, 2));
      });
    });
    const adapter = new WebConnectAdapter();
    const frames: SerializedBackgroundFrame[] = [];
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const unsubscribe = adapter.onBackgroundFrame((frame) => {
      frames.push(frame);
      if (frame.event === 'taskStateChanged') finish();
    });

    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('未分配本机测试端口');
      await connect(adapter, `http://127.0.0.1:${address.port}`);
      await adapter.watchBackground(taskId, '9007199254740994');
      await finished;

      const request = { taskId, afterOffset: '9007199254740994' };
      expect(watches.map(({ type }) => type)).toEqual(['application/json', 'application/connect+json']);
      expect(JSON.parse(watches[0].body.toString())).toEqual(request);
      const framed = watches[1].body;
      expect(framed[0]).toBe(0);
      expect(framed.readUInt32BE(1)).toBe(framed.length - 5);
      expect(JSON.parse(framed.subarray(5).toString())).toEqual(request);
      expect(frames.map(({ event, offset }) => [event, offset])).toEqual([
        ['ptyOutput', '9007199254740997'], ['taskStateChanged', '9007199254740997'],
      ]);
      expect(frames[0].ptyOutput?.data).toEqual(Uint8Array.of(226, 184, 191));
      expect(frames[1].taskStateChanged?.status).toBe('TASK_STATUS_EXITED');
    } finally {
      unsubscribe();
      adapter.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('decodeBackgroundFrame 兼容数值枚举 status 与 snake_case exit_code / owner_client_id', () => {
    const exited = decodeBackgroundFrame(JSON.stringify({
      task_id: taskId,
      offset: '128',
      timestamp_unix_ms: '1700000000128',
      task_state_changed: { status: 2, exit_code: 137, message: 'sigkill' },
    }));
    expect(exited).toEqual({
      taskId,
      offset: '128',
      timestampUnixMs: '1700000000128',
      event: 'taskStateChanged',
      ptyOutput: null,
      ptyResized: null,
      taskStateChanged: { status: 'TASK_STATUS_EXITED', exitCode: 137, message: 'sigkill' },
      viewportOwnerChanged: null,
      heartbeat: null,
      taskTimelineEvent: null,
    });

    const failed = decodeBackgroundFrame(JSON.stringify({
      taskId,
      offset: 256,
      taskStateChanged: { status: 4, exitCode: 1, message: 'boom' },
    }));
    expect(failed?.taskStateChanged).toEqual({
      status: 'TASK_STATUS_FAILED',
      exitCode: 1,
      message: 'boom',
    });

    const resized = decodeBackgroundFrame(JSON.stringify({
      task_id: taskId,
      offset: '300',
      pty_resized: { cols: 120, rows: 40, owner_client_id: 'web-client-9' },
    }));
    expect(resized?.ptyResized).toEqual({ cols: 120, rows: 40, ownerClientId: 'web-client-9' });
  });

  it('Connect EndStream 错误与非 2xx HTTP 响应均经 onStreamError 上报 background 流异常', async () => {
    const errors: StreamErrorEvent[] = [];
    const frames: SerializedBackgroundFrame[] = [];
    let watchCall = 0;

    const adapter = new WebConnectAdapter({
      fetchImpl: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        const node = nodeResponse(path);
        if (node) return Response.json(node);
        if (path.endsWith('/WatchNotices')) {
          return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/connect+json' },
          });
        }
        watchCall += 1;
        if (watchCall === 1) {
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(envelope({ taskId, offset: '5', ptyOutput: { data: 'QQ==' } }));
              controller.enqueue(
                envelope({ error: { code: 'not_found', message: 'background task not found' } }, 2),
              );
              controller.close();
            },
          });
          return new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/connect+json' },
          });
        }
        return new Response(
          JSON.stringify({ code: 'not_found', message: 'task missing on gateway' }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const unsubFrames = adapter.onBackgroundFrame((frame) => frames.push(frame));
    const unsubErr = adapter.onStreamError((info) => errors.push(info));
    try {
      await connect(adapter);
      await adapter.watchBackground(taskId, '0');
      await vi.waitFor(() => expect(errors).toHaveLength(1));
      expect(frames).toHaveLength(1);
      expect(frames[0]?.ptyOutput?.data).toEqual(Uint8Array.of(65));
      expect(errors[0]).toMatchObject({
        nodeId: 'daemon-web',
        stream: 'background',
        key: taskId,
        error: '[not_found] background task not found',
      });

      await adapter.watchBackground(taskId, '5');
      await vi.waitFor(() => expect(errors).toHaveLength(2));
      expect(errors[1]).toMatchObject({
        nodeId: 'daemon-web',
        stream: 'background',
        key: taskId,
        error: '[not_found] task missing on gateway',
      });
    } finally {
      unsubFrames();
      unsubErr();
      adapter.dispose();
    }
  });
});
