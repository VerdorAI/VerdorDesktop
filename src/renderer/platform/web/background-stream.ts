/**
 * `[Renderer]` 纯 Web SPA `BackgroundService.WatchBackground` 服务端流消费与 PTY 微批模块（`design/0012`、`design/0081`）。
 *
 * @remarks
 * 通过 Connect-Web 分帧流接收远端 PTY 字节输出、状态变更与结构化后台时间线事件，
 * 并在每个订阅实例内部维护独占微批缓冲以避免高频终端刷新拖慢渲染线程。
 */

import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import {
  normalizeTaskStatus,
  normalizeTaskTimelineEvent,
  type PtyResizedEvent__Output,
  type SerializedBackgroundFrame,
  type TaskStateChangedEvent__Output,
  type ViewportOwnerChangedEvent__Output,
} from '@shared/types/index';
import {
  buildConnectBaseHeaders,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';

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
  onError?: (error: string) => void,
  nodeId?: string,
): Promise<void> {
  const effectiveNodeId = nodeId?.trim() || endpoint.nodeId?.trim() || undefined;
  const batch = new PtyOutputBatch(emit);
  const cancel = () => batch.clear();
  signal.addEventListener('abort', cancel, { once: true });

  try {
    const response = await openBackgroundStream(taskId, afterOffset, endpoint, signal);
    if (!response || signal.aborted) {
      await response?.body?.cancel();
      return;
    }
    if (!response.ok) {
      const message = await extractHttpErrorMessage(response);
      if (!signal.aborted) {
        onError?.(message);
      }
      return;
    }
    if (!response.body) {
      return;
    }

    for await (const payload of readBackgroundPayloads(response.body, response.headers.get('Content-Type'), signal)) {
      if (signal.aborted) break;
      const frame = decodeBackgroundFrame(payload);
      if (frame?.taskId === taskId) {
        batch.push(effectiveNodeId ? { ...frame, nodeId: effectiveNodeId } : frame);
      }
    }
  } catch (err) {
    // 断流保留已收到的输出，先冲刷待合并字节再上报流级错误，由上层决定终态收敛或断点重连。
    if (!signal.aborted) {
      batch.flush();
      const message =
        err instanceof Error ? err.message : String(err || 'WatchBackground stream error');
      onError?.(message);
    }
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
  'ptyOutput',
  'ptyResized',
  'taskStateChanged',
  'viewportOwnerChanged',
  'heartbeat',
  'taskTimelineEvent',
] as const;

interface WireTaskStateChanged {
  status?: unknown;
  exitCode?: number | string;
  exit_code?: number | string;
  message?: string;
}

interface WirePtyViewportEvent {
  cols?: number;
  rows?: number;
  ownerClientId?: string;
  owner_client_id?: string;
}

interface WireBackgroundFrame {
  taskId?: string;
  task_id?: string;
  offset?: number | string;
  timestampUnixMs?: number | string;
  timestamp_unix_ms?: number | string;
  ptyOutput?: { data?: string } | null;
  pty_output?: { data?: string } | null;
  ptyResized?: (Partial<PtyResizedEvent__Output> & WirePtyViewportEvent) | null;
  pty_resized?: (Partial<PtyResizedEvent__Output> & WirePtyViewportEvent) | null;
  taskStateChanged?: (Omit<Partial<TaskStateChangedEvent__Output>, 'status'> & WireTaskStateChanged) | null;
  task_state_changed?: (Omit<Partial<TaskStateChangedEvent__Output>, 'status'> & WireTaskStateChanged) | null;
  viewportOwnerChanged?: (Partial<ViewportOwnerChangedEvent__Output> & WirePtyViewportEvent) | null;
  viewport_owner_changed?: (Partial<ViewportOwnerChangedEvent__Output> & WirePtyViewportEvent) | null;
  heartbeat?: { daemonEpoch?: string; daemon_epoch?: string; latestOffset?: number | string; latest_offset?: number | string } | null;
  taskTimelineEvent?: Record<string, unknown> | null;
  task_timeline_event?: Record<string, unknown> | null;
}

function parseEndStreamError(raw: string): Error | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: { error?: { code?: unknown; message?: unknown } } | null = null;
  try {
    parsed = JSON.parse(trimmed) as { error?: { code?: unknown; message?: unknown } } | null;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.error || typeof parsed.error !== 'object') {
    return null;
  }
  const code =
    typeof parsed.error.code === 'string' && parsed.error.code.trim()
      ? parsed.error.code.trim()
      : '';
  const message =
    typeof parsed.error.message === 'string' && parsed.error.message.trim()
      ? parsed.error.message.trim()
      : 'WatchBackground stream failed';
  return new Error(code ? `[${code}] ${message}` : message);
}

async function extractHttpErrorMessage(response: Response): Promise<string> {
  const fallback = `WatchBackground HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  let text = '';
  try {
    text = (await response.text()).trim();
  } catch {
    return fallback;
  }
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text) as {
      code?: unknown;
      message?: unknown;
      error?: { code?: unknown; message?: unknown };
    } | null;
    if (parsed && typeof parsed === 'object') {
      const errObj =
        parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed;
      const code =
        typeof errObj.code === 'string' && errObj.code.trim() ? errObj.code.trim() : '';
      const message =
        typeof errObj.message === 'string' && errObj.message.trim()
          ? errObj.message.trim()
          : '';
      if (code || message) {
        return code ? `[${code}] ${message || fallback}` : message;
      }
    }
  } catch {
    // 非 JSON 响应体回退为 HTTP 状态与文本摘要
  }
  return `${fallback}: ${text.slice(0, 200)}`;
}

async function openBackgroundStream(
  taskId: string,
  afterOffset: string,
  endpoint: ConnectEndpointConfig,
  signal: AbortSignal,
): Promise<Response | undefined> {
  if (!endpoint.baseUrl) return undefined;
  const url = `${endpoint.baseUrl}/verdor.core.v1.BackgroundService/WatchBackground`;
  const fetcher = resolveEndpointFetcher(endpoint, url);

  const payload = JSON.stringify({ taskId, afterOffset });
  const headers = buildConnectBaseHeaders(endpoint);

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
        if ((envelope.flags & endStreamFlag) !== 0) {
          const endErr = parseEndStreamError(decoder.decode(envelope.data));
          if (endErr) throw endErr;
          return;
        }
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

/**
 * 将单条 Connect/NDJSON 后台任务事件帧载荷解码为 {@link SerializedBackgroundFrame}。
 *
 * @internal
 */
export function decodeBackgroundFrame(payload: string): SerializedBackgroundFrame | undefined {
  try {
    const wire = JSON.parse(payload) as WireBackgroundFrame | null;
    if (!wire) return undefined;
    const rawPtyOutput = wire.ptyOutput ?? wire.pty_output ?? null;
    const rawPtyResized = wire.ptyResized ?? wire.pty_resized ?? null;
    const rawTaskStateChanged = wire.taskStateChanged ?? wire.task_state_changed ?? null;
    const rawViewportOwnerChanged = wire.viewportOwnerChanged ?? wire.viewport_owner_changed ?? null;
    const rawHeartbeat = wire.heartbeat ?? null;
    const rawTaskTimelineEvent = wire.taskTimelineEvent ?? wire.task_timeline_event ?? null;
    const eventByKey: Record<(typeof BACKGROUND_EVENT_KEYS)[number], unknown> = {
      ptyOutput: rawPtyOutput,
      ptyResized: rawPtyResized,
      taskStateChanged: rawTaskStateChanged,
      viewportOwnerChanged: rawViewportOwnerChanged,
      heartbeat: rawHeartbeat,
      taskTimelineEvent: rawTaskTimelineEvent,
    };
    const event = BACKGROUND_EVENT_KEYS.find((key) => eventByKey[key] != null);
    const taskId = wire.taskId ?? wire.task_id;
    if (!event || typeof taskId !== 'string') return undefined;

    // Proto JSON 通过字段存在性表达 oneof，默认省略标量零值。
    return {
      taskId,
      offset: String(wire.offset ?? 0),
      timestampUnixMs: String(wire.timestampUnixMs ?? wire.timestamp_unix_ms ?? 0),
      event,
      ptyOutput: rawPtyOutput
        ? {
            data: Uint8Array.from(atob(rawPtyOutput.data ?? ''), (char) => char.charCodeAt(0)),
          }
        : null,
      ptyResized: rawPtyResized
        ? {
            cols: Number(rawPtyResized.cols ?? 0),
            rows: Number(rawPtyResized.rows ?? 0),
            ownerClientId: String(
              rawPtyResized.ownerClientId ?? rawPtyResized.owner_client_id ?? '',
            ),
          }
        : null,
      taskStateChanged: rawTaskStateChanged
        ? {
            status: normalizeTaskStatus(rawTaskStateChanged.status),
            exitCode: Number(rawTaskStateChanged.exitCode ?? rawTaskStateChanged.exit_code ?? 0),
            message: String(rawTaskStateChanged.message ?? ''),
          }
        : null,
      viewportOwnerChanged: rawViewportOwnerChanged
        ? {
            cols: Number(rawViewportOwnerChanged.cols ?? 0),
            rows: Number(rawViewportOwnerChanged.rows ?? 0),
            ownerClientId: String(
              rawViewportOwnerChanged.ownerClientId ??
                rawViewportOwnerChanged.owner_client_id ??
                '',
            ),
          }
        : null,
      heartbeat: rawHeartbeat
        ? {
            daemonEpoch: rawHeartbeat.daemonEpoch ?? rawHeartbeat.daemon_epoch ?? '',
            latestOffset: String(rawHeartbeat.latestOffset ?? rawHeartbeat.latest_offset ?? 0),
          }
        : null,
      taskTimelineEvent: rawTaskTimelineEvent
        ? normalizeTaskTimelineEvent(rawTaskTimelineEvent)
        : null,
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
