import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import type {
  PtyResizedEvent__Output,
  SerializedBackgroundFrame,
  TaskStateChangedEvent__Output,
  ViewportOwnerChangedEvent__Output,
} from '@shared/types/index';
import type { ConnectEndpointConfig } from './rpc';

// ==============================
// 内部订阅传输与 PTY 输出微批
// ==============================

/**
 * [Renderer] 消费指定后台任务的流，并持有该订阅独占的微批队列与定时器。
 *
 * @internal
 */
export async function consumeBackgroundStream(
  taskId: string,
  afterOffset: string,
  endpoint: ConnectEndpointConfig,
  signal: AbortSignal,
  emit: (frame: SerializedBackgroundFrame) => void,
): Promise<void> {
  const batch = new PtyOutputBatch(emit);
  const cancel = () => batch.clear();
  signal.addEventListener('abort', cancel, { once: true });

  try {
    const response = await openBackgroundStream(taskId, afterOffset, endpoint, signal);
    if (!response?.ok || !response.body || signal.aborted) {
      await response?.body?.cancel();
      return;
    }

    for await (const payload of readBackgroundPayloads(response.body, response.headers.get('Content-Type'), signal)) {
      if (signal.aborted) break;
      const frame = decodeBackgroundFrame(payload);
      if (frame?.taskId === taskId) batch.push(frame);
    }
  } catch {
    // 断流保留已收到的输出，由上层使用最后的 offset 重新订阅。
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!signal.aborted) batch.flush();
  }
}

// ==============================
// 私有 Connect 请求与增量解码
// ==============================

const PTY_BATCH_MS = 16;
const PTY_BATCH_MAX_BYTES = 64 * 1024;
const MAX_CONNECT_FRAME_BYTES = 64 * 1024 * 1024;
const BACKGROUND_EVENT_KEYS = [
  'ptyOutput', 'ptyResized', 'taskStateChanged', 'viewportOwnerChanged', 'heartbeat',
] as const;

interface WireBackgroundFrame {
  taskId?: string;
  offset?: number | string;
  timestampUnixMs?: number | string;
  ptyOutput?: { data?: string } | null;
  ptyResized?: Partial<PtyResizedEvent__Output> | null;
  taskStateChanged?: Partial<TaskStateChangedEvent__Output> | null;
  viewportOwnerChanged?: Partial<ViewportOwnerChangedEvent__Output> | null;
  heartbeat?: { daemonEpoch?: string; latestOffset?: number | string } | null;
}

async function openBackgroundStream(
  taskId: string,
  afterOffset: string,
  endpoint: ConnectEndpointConfig,
  signal: AbortSignal,
): Promise<Response | undefined> {
  const fetcher = endpoint.fetchImpl ?? globalThis.fetch;
  if (!endpoint.baseUrl || typeof fetcher !== 'function') return undefined;

  const url = `${endpoint.baseUrl}/verdor.core.v1.BackgroundService/WatchBackground`;
  const payload = JSON.stringify({ taskId, afterOffset });
  const headers: Record<string, string> = { 'Connect-Protocol-Version': '1' };
  if (endpoint.bearerToken) headers.Authorization = `Bearer ${endpoint.bearerToken}`;

  const response = await fetcher(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: payload, signal,
  });
  if (response.status !== 415 || signal.aborted) return response;

  // 标准 Connect 服务端流要求请求也带 5 字节 envelope，兼容支持裸 JSON 的网关。
  await response.body?.cancel();
  const envelope = encodeEnvelope(0, new TextEncoder().encode(payload));
  return fetcher(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/connect+json' },
    body: new Uint8Array(envelope), signal,
  });
}

async function* readBackgroundPayloads(
  body: ReadableStream<Uint8Array>,
  contentType: string | null,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });

  try {
    if (signal.aborted) return;
    let first = await reader.read();
    while (!first.done && first.value.length === 0) first = await reader.read();
    if (first.done) return;
    const firstChunk = first.value;

    async function* chunks(): AsyncGenerator<Uint8Array> {
      yield firstChunk;
      while (!signal.aborted) {
        const next = await reader.read();
        if (next.done) break;
        yield next.value;
      }
    }

    const isFramed = contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0] <= 3;
    const decoder = new TextDecoder();
    if (isFramed) {
      const envelopes = transformSplitEnvelope(MAX_CONNECT_FRAME_BYTES)(chunks());
      for await (const envelope of envelopes) {
        if ((envelope.flags & endStreamFlag) !== 0) return;
        if (envelope.flags !== 0) throw new Error('不支持的后台流帧标记');
        yield decoder.decode(envelope.data);
      }
      return;
    }

    let pending = '';
    for await (const chunk of chunks()) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      yield* lines;
    }
    pending += decoder.decode();
    if (pending.trim()) yield pending;
  } finally {
    signal.removeEventListener('abort', cancel);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function decodeBackgroundFrame(payload: string): SerializedBackgroundFrame | undefined {
  try {
    const wire = JSON.parse(payload) as WireBackgroundFrame | null;
    const event = wire && BACKGROUND_EVENT_KEYS.find((key) => wire[key] != null);
    if (!wire || !event || typeof wire.taskId !== 'string') return undefined;

    // Proto JSON 通过字段存在性表达 oneof，默认省略标量零值。
    return {
      taskId: wire.taskId,
      offset: String(wire.offset ?? 0),
      timestampUnixMs: String(wire.timestampUnixMs ?? 0),
      event,
      ptyOutput: wire.ptyOutput ? {
        data: Uint8Array.from(atob(wire.ptyOutput.data ?? ''), (char) => char.charCodeAt(0)),
      } : null,
      ptyResized: wire.ptyResized
        ? { cols: 0, rows: 0, ownerClientId: '', ...wire.ptyResized } : null,
      taskStateChanged: wire.taskStateChanged
        ? { status: 'TASK_STATUS_UNSPECIFIED', exitCode: 0, message: '', ...wire.taskStateChanged }
        : null,
      viewportOwnerChanged: wire.viewportOwnerChanged
        ? { cols: 0, rows: 0, ownerClientId: '', ...wire.viewportOwnerChanged } : null,
      heartbeat: wire.heartbeat ? {
        daemonEpoch: wire.heartbeat.daemonEpoch ?? '',
        latestOffset: String(wire.heartbeat.latestOffset ?? 0),
      } : null,
    };
  } catch {
    // 畸形 JSON 或 bytes 载荷与后续独立帧隔离。
    return undefined;
  }
}

// ==============================
// 私有 PTY 批处理状态
// ==============================

class PtyOutputBatch {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chunks: Uint8Array[] = [];
  private lastFrame: SerializedBackgroundFrame | undefined;
  private size = 0;

  constructor(private readonly emit: (frame: SerializedBackgroundFrame) => void) {}

  push(frame: SerializedBackgroundFrame): void {
    if (!frame.ptyOutput) {
      this.flush();
      this.emit(frame);
      return;
    }

    const data = frame.ptyOutput.data;
    if (this.size + data.byteLength > PTY_BATCH_MAX_BYTES) this.flush();
    this.chunks.push(data);
    this.size += data.byteLength;
    this.lastFrame = frame;

    if (this.size >= PTY_BATCH_MAX_BYTES) {
      this.flush();
    } else {
      this.timer ??= setTimeout(() => this.flush(), PTY_BATCH_MS);
    }
  }

  flush(): void {
    const frame = this.lastFrame;
    if (!frame) return;

    const data = new Uint8Array(this.size);
    let offset = 0;
    for (const chunk of this.chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.clear();
    this.emit({ ...frame, ptyOutput: { data } });
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.chunks = [];
    this.lastFrame = undefined;
    this.size = 0;
  }
}
