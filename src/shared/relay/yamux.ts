/**
 * 实现 HashiCorp Yamux v0 多路复用客户端会话（{@link YamuxClient}）与逻辑流（{@link YamuxStream}）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，对应设计见 `design/0004` 与 `design/0033`，严格对齐 Go
 * `github.com/hashicorp/yamux@v0.1.2` 线协议：
 * - 固定 Version `0` 与 12 字节大端帧头 `[ver:1][type:1][flags:2][streamID:4][length:4]`；
 * - 客户端主动分配奇数 Stream ID（`1, 3, 5, ...`）；
 * - 每条新建流严格以协议初始窗口 `256 KiB` 初始化发送/接收窗口，并在首条 `WindowUpdate(SYN)` 帧中
 *   携带扩窗增量立即将本端接收窗口扩至 `maxStreamWindowSize`（默认 `8 MiB`），同时对发送侧严守
 *   `sendWindow` 背压避免触发 Go 侧 `ErrRecvWindowExceeded`；
 * - 支持可配置保活 Ping（默认每 `15s`）与对端 Ping 自动 ACK，会话关闭时彻底清理定时器杜绝泄漏；
 * - 零静默吞错：底层断链、协议错误或收到 `GoAway` 时，立即唤醒并拒绝全部等待中的读写与 Ping Promise。
 */

import { RelayProtocolError, type ByteStream, type YamuxClientOptions } from './types';

// ==============================
// 导出协议常量、帧编解码与客户端会话
// ==============================

/** Yamux 协议版本号（固定为 0）。 */
export const YAMUX_VERSION = 0;

/** Yamux 帧头固定字节长度（12 字节）。 */
export const YAMUX_HEADER_SIZE = 12;

/** Yamux 协议规范定义的单流初始窗口字节数（256 KiB）。 */
export const YAMUX_INITIAL_STREAM_WINDOW = 256 * 1024;

/** 默认单流最大接收窗口字节数（8 MiB，与 `VerdorDaemon` `HubVirtualListener` 一致）。 */
export const YAMUX_DEFAULT_MAX_STREAM_WINDOW = 8 * 1024 * 1024;

/** 默认保活 Ping 间隔毫秒数（25 秒，与 Hub 20s / Daemon 30s 错峰，BUG 0184）。 */
export const YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS = 25_000;

/** 默认单次 Ping 超时毫秒数（45 秒，对齐 Daemon 8 MiB 流窗口预算，BUG 0184）。 */
export const YAMUX_DEFAULT_KEEPALIVE_TIMEOUT_MS = 45_000;

/** 默认单条 Data 帧最大载荷字节数（32 KiB）。 */
export const YAMUX_DEFAULT_MAX_FRAME_DATA_BYTES = 32 * 1024;

/** Yamux v0 帧类型常量。 */
export const YamuxFrameType = {
  /** 逻辑流数据帧，紧随 `length` 字节载荷。 */
  Data: 0,
  /** 逻辑流窗口更新与控制标志帧，`length` 表示窗口增量 delta。 */
  WindowUpdate: 1,
  /** 会话级保活与 RTT 探测帧，`streamId` 为 0，`length` 为 Ping ID。 */
  Ping: 2,
  /** 会话终止通知帧，`streamId` 为 0，`length` 为错误码。 */
  GoAway: 3,
} as const;

/** Yamux v0 帧类型值联合类型。 */
export type YamuxFrameTypeValue = (typeof YamuxFrameType)[keyof typeof YamuxFrameType];

/** Yamux v0 帧标志位掩码常量。 */
export const YamuxFlag = {
  /** 发起新逻辑流或 Ping 请求。 */
  SYN: 0x01,
  /** 确认新逻辑流或 Ping 响应。 */
  ACK: 0x02,
  /** 半关闭当前逻辑流的发送方向。 */
  FIN: 0x04,
  /** 立即重置并中止当前逻辑流。 */
  RST: 0x08,
} as const;

/** Yamux v0 `GoAway` 错误码常量。 */
export const YamuxGoAwayCode = {
  /** 正常关闭会话。 */
  Normal: 0,
  /** 对端协议违规。 */
  ProtocolError: 1,
  /** 内部错误。 */
  InternalError: 2,
} as const;

/** Yamux v0 `GoAway` 错误码值联合类型。 */
export type YamuxGoAwayCodeValue = (typeof YamuxGoAwayCode)[keyof typeof YamuxGoAwayCode];

/**
 * 已解码的 12 字节 Yamux v0 帧头。
 */
export interface YamuxHeader {
  /** 协议版本（恒为 0）。 */
  version: number;
  /** 帧类型（Data / WindowUpdate / Ping / GoAway）。 */
  type: YamuxFrameTypeValue;
  /** 位掩码标志（SYN / ACK / FIN / RST 组合）。 */
  flags: number;
  /** 逻辑流 ID（会话级控制帧为 0）。 */
  streamId: number;
  /** 载荷长度、窗口增量、Ping ID 或 GoAway 错误码。 */
  length: number;
}

/**
 * 编码 12 字节大端 Yamux v0 帧头。
 *
 * @param type - 帧类型
 * @param flags - 标志位掩码
 * @param streamId - 逻辑流 ID（无符号 32 位整数）
 * @param length - 长度 / 增量 / Ping ID / GoAway 错误码（无符号 32 位整数）
 * @returns 12 字节帧头缓冲
 */
export function encodeYamuxHeader(
  type: YamuxFrameTypeValue,
  flags: number,
  streamId: number,
  length: number,
): Uint8Array {
  const buf = new Uint8Array(YAMUX_HEADER_SIZE);
  const view = new DataView(buf.buffer);
  buf[0] = YAMUX_VERSION;
  buf[1] = type;
  view.setUint16(2, flags & 0xffff, false);
  view.setUint32(4, streamId >>> 0, false);
  view.setUint32(8, length >>> 0, false);
  return buf;
}

/**
 * 解码并校验 12 字节大端 Yamux v0 帧头。
 *
 * @param raw - 至少 12 字节的帧头数据
 * @returns 解码后的 {@link YamuxHeader}
 * @throws {@link RelayProtocolError} 当长度不足、版本号非 0 或帧类型非法时抛出
 */
export function decodeYamuxHeader(raw: Uint8Array): YamuxHeader {
  if (raw.length < YAMUX_HEADER_SIZE) {
    throw new RelayProtocolError(
      'YAMUX_PROTOCOL_ERROR',
      `Yamux 帧头长度不足：期望 ${YAMUX_HEADER_SIZE} 字节，实际 ${raw.length} 字节`,
    );
  }
  const view = new DataView(raw.buffer, raw.byteOffset, YAMUX_HEADER_SIZE);
  const version = raw[0];
  if (version !== YAMUX_VERSION) {
    throw new RelayProtocolError(
      'YAMUX_PROTOCOL_ERROR',
      `不支持的 Yamux 协议版本：${version}（仅支持版本 ${YAMUX_VERSION}）`,
    );
  }
  const type = raw[1];
  if (
    type !== YamuxFrameType.Data &&
    type !== YamuxFrameType.WindowUpdate &&
    type !== YamuxFrameType.Ping &&
    type !== YamuxFrameType.GoAway
  ) {
    throw new RelayProtocolError('YAMUX_PROTOCOL_ERROR', `非法的 Yamux 帧类型：${type}`);
  }
  return {
    version,
    type,
    flags: view.getUint16(2, false),
    streamId: view.getUint32(4, false),
    length: view.getUint32(8, false),
  };
}

/**
 * Yamux v0 单条双向逻辑流，提供背压写入、顺序读取、半关闭（FIN）与立即重置（RST）。
 */
export class YamuxStream {
  /** 本条逻辑流在会话内的唯一奇数 Stream ID。 */
  readonly id: number;

  private readonly session: YamuxClient;
  private readonly maxRecvWindow: number;
  private readonly maxFrameDataBytes: number;

  private sendWindow = YAMUX_INITIAL_STREAM_WINDOW;
  private recvWindow = YAMUX_INITIAL_STREAM_WINDOW;
  private bufferedBytes = 0;

  private localClosed = false;
  private writeClosing = false;
  private closeWritePromise: Promise<void> | null = null;
  private remoteClosed = false;
  private resetFlag = false;
  private established = false;
  private fatalError: Error | null = null;

  private readonly recvQueue: Uint8Array[] = [];
  private readonly readWaiters: Array<{
    resolve: (chunk: Uint8Array | null) => void;
    reject: (err: Error) => void;
  }> = [];
  private readonly sendWindowWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }> = [];
  private writeChain: Promise<void> = Promise.resolve();

  /** @internal */
  constructor(
    session: YamuxClient,
    id: number,
    maxRecvWindow: number,
    maxFrameDataBytes: number,
    initialRecvWindow: number,
  ) {
    this.session = session;
    this.id = id;
    this.maxRecvWindow = maxRecvWindow;
    this.maxFrameDataBytes = maxFrameDataBytes;
    this.recvWindow = initialRecvWindow;
  }

  /** 返回当前剩余可发送窗口字节数（用于观测与背压单测）。 */
  getSendWindow(): number {
    return this.sendWindow;
  }

  /** 返回当前剩余可接收窗口字节数（用于观测与流控单测）。 */
  getRecvWindow(): number {
    return this.recvWindow;
  }

  /** 返回对端是否已确认（ACK）本逻辑流。 */
  isEstablished(): boolean {
    return this.established;
  }

  /** 返回本流是否已处于半关写、全关或重置状态。 */
  isLocalClosed(): boolean {
    return this.writeClosing || this.localClosed || this.resetFlag;
  }

  /**
   * 写入数据到本逻辑流，自动遵循对端流控窗口执行背压等待与分帧发送。
   *
   * @param data - 待发送的字节序列
   * @throws {@link RelayProtocolError} 当流已关闭、被对端 RST 或底层会话终止时抛出
   */
  write(data: Uint8Array): Promise<void> {
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }
    if (this.resetFlag) {
      return Promise.reject(
        new RelayProtocolError('YAMUX_STREAM_RESET', `Yamux 逻辑流 #${this.id} 已被重置`),
      );
    }
    if (this.writeClosing || this.localClosed) {
      return Promise.reject(
        new RelayProtocolError('YAMUX_STREAM_CLOSED', `Yamux 逻辑流 #${this.id} 写端已关闭`),
      );
    }

    const snapshot = new Uint8Array(data);
    const task = this.writeChain.then(async () => {
      this.assertWritable();
      if (snapshot.length === 0) {
        return;
      }

      let offset = 0;
      while (offset < snapshot.length) {
        this.assertWritable();

        while (this.sendWindow <= 0) {
          await this.waitForSendWindow();
          this.assertWritable();
        }

        const chunkLen = Math.min(
          snapshot.length - offset,
          this.sendWindow,
          this.maxFrameDataBytes,
        );
        this.sendWindow -= chunkLen;
        const chunk = snapshot.subarray(offset, offset + chunkLen);
        await this.session._sendDataFrame(this.id, 0, chunk);
        offset += chunkLen;
      }
    });

    this.writeChain = task.catch(() => undefined);
    return task;
  }

  /**
   * 从本逻辑流读取下一批字节；对端发送 `FIN` 且缓冲耗尽后返回 `null`。
   *
   * @remarks
   * 每次消费缓冲后若可回收窗口达到 `maxStreamWindowSize / 2`，将自动向对端发送 `WindowUpdate`。
   * 若流被 `RST` 或底层会话因断链 / `GoAway` 终止，将立即拒绝 Promise 绝不挂起。
   *
   * @returns 读取到的字节片段，或远端正常 EOF 时的 `null`
   * @throws {@link RelayProtocolError} 当流被重置或会话异常关闭时抛出
   */
  read(): Promise<Uint8Array | null> {
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }
    if (this.recvQueue.length > 0) {
      const chunk = this.recvQueue.shift()!;
      this.bufferedBytes -= chunk.length;
      this.maybeSendWindowUpdate();
      return Promise.resolve(chunk);
    }
    if (this.remoteClosed) {
      return Promise.resolve(null);
    }

    return new Promise<Uint8Array | null>((resolve, reject) => {
      this.readWaiters.push({ resolve, reject });
    });
  }

  /**
   * 读取直到对端关闭（EOF）并拼接完整字节流（适用于单请求/响应类业务流）。
   *
   * @returns 拼接后的完整字节数组
   */
  async readAll(): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const chunk = await this.read();
      if (chunk === null) {
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    return merged;
  }

  /**
   * 半关闭本逻辑流的写方向（排空已入队分片后向对端发送 `WindowUpdate(FIN, 0)`），之后仍可继续读取对端剩余响应。
   */
  async closeWrite(): Promise<void> {
    if (this.localClosed || this.resetFlag || this.fatalError) {
      return;
    }
    if (this.closeWritePromise) {
      return this.closeWritePromise;
    }
    this.writeClosing = true;
    const task = this.writeChain.then(async () => {
      if (this.localClosed || this.resetFlag || this.fatalError) {
        return;
      }
      this.localClosed = true;
      const closedErr = new RelayProtocolError(
        'YAMUX_STREAM_CLOSED',
        `Yamux 逻辑流 #${this.id} 写端已关闭`,
      );
      this.rejectSendWaiters(closedErr);

      if (this.remoteClosed) {
        this.session._removeStream(this.id);
      }
      await this.session._sendControlFrame(YamuxFrameType.WindowUpdate, YamuxFlag.FIN, this.id, 0);
    });
    this.closeWritePromise = task;
    this.writeChain = task.catch(() => undefined);
    return task;
  }

  /**
   * 优雅关闭本逻辑流（等同于 {@link closeWrite}）。
   */
  close(): Promise<void> {
    return this.closeWrite();
  }

  /**
   * 立即硬重置本逻辑流（发送 `WindowUpdate(RST, 0)`），并唤醒拒绝本流所有挂起的读写操作。
   */
  async reset(): Promise<void> {
    if (this.resetFlag) {
      return;
    }
    this.resetFlag = true;
    this.writeClosing = true;
    this.localClosed = true;
    this.remoteClosed = true;
    const resetErr =
      this.fatalError ??
      new RelayProtocolError('YAMUX_STREAM_RESET', `Yamux 逻辑流 #${this.id} 已主动重置`);
    this.fatalError = resetErr;
    this.recvQueue.length = 0;
    this.bufferedBytes = 0;
    this.session._removeStream(this.id);
    this.rejectReadWaiters(resetErr);
    this.rejectSendWaiters(resetErr);

    if (!this.session.closed) {
      try {
        await this.session._sendControlFrame(
          YamuxFrameType.WindowUpdate,
          YamuxFlag.RST,
          this.id,
          0,
        );
      } catch {
        // 会话正在同步关闭时忽略 RST 补发错误
      }
    }
  }

  /** @internal */
  _handleInboundFlags(flags: number): void {
    if ((flags & YamuxFlag.ACK) !== 0) {
      this.established = true;
    }
    if ((flags & YamuxFlag.FIN) !== 0) {
      this.remoteClosed = true;
      if (this.localClosed) {
        this.session._removeStream(this.id);
      }
      this.flushReadWaitersOnRemoteClose();
    }
    if ((flags & YamuxFlag.RST) !== 0) {
      this.resetFlag = true;
      this.localClosed = true;
      this.remoteClosed = true;
      this.session._removeStream(this.id);
      const err = new RelayProtocolError(
        'YAMUX_STREAM_RESET',
        `Yamux 逻辑流 #${this.id} 被对端重置（RST）`,
      );
      this._fail(err);
    }
  }

  /** @internal */
  _handleWindowUpdate(delta: number, flags: number): void {
    this._handleInboundFlags(flags);
    if (this.fatalError || this.resetFlag) {
      return;
    }
    if (delta > 0) {
      this.sendWindow += delta;
      this.wakeSendWaiters();
    }
  }

  /** @internal */
  _handleInboundData(payload: Uint8Array, flags: number): boolean {
    if ((flags & YamuxFlag.RST) !== 0) {
      this._handleInboundFlags(flags);
      return true;
    }
    if (payload.length > this.recvWindow) {
      return false;
    }
    this.recvWindow -= payload.length;

    if (payload.length > 0 && !this.fatalError && !this.resetFlag) {
      const waiter = this.readWaiters.shift();
      if (waiter) {
        waiter.resolve(payload);
        this.maybeSendWindowUpdate();
      } else {
        this.recvQueue.push(payload);
        this.bufferedBytes += payload.length;
      }
    }

    this._handleInboundFlags(flags);
    return true;
  }

  /** @internal */
  _fail(error: Error): void {
    if (!this.fatalError) {
      this.fatalError = error;
    }
    this.recvQueue.length = 0;
    this.bufferedBytes = 0;
    this.rejectReadWaiters(this.fatalError);
    this.rejectSendWaiters(this.fatalError);
  }

  private assertWritable(): void {
    if (this.fatalError) {
      throw this.fatalError;
    }
    if (this.resetFlag) {
      throw new RelayProtocolError('YAMUX_STREAM_RESET', `Yamux 逻辑流 #${this.id} 已被重置`);
    }
    if (this.localClosed) {
      throw new RelayProtocolError('YAMUX_STREAM_CLOSED', `Yamux 逻辑流 #${this.id} 写端已关闭`);
    }
  }

  private waitForSendWindow(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.sendWindowWaiters.push({ resolve, reject });
    });
  }

  private wakeSendWaiters(): void {
    const waiters = this.sendWindowWaiters.splice(0, this.sendWindowWaiters.length);
    for (const w of waiters) {
      w.resolve();
    }
  }

  private rejectSendWaiters(err: Error): void {
    const waiters = this.sendWindowWaiters.splice(0, this.sendWindowWaiters.length);
    for (const w of waiters) {
      w.reject(err);
    }
  }

  private rejectReadWaiters(err: Error): void {
    const waiters = this.readWaiters.splice(0, this.readWaiters.length);
    for (const w of waiters) {
      w.reject(err);
    }
  }

  private flushReadWaitersOnRemoteClose(): void {
    if (this.recvQueue.length > 0) {
      return;
    }
    const waiters = this.readWaiters.splice(0, this.readWaiters.length);
    for (const w of waiters) {
      w.resolve(null);
    }
  }

  private maybeSendWindowUpdate(): void {
    // 仅本端半关闭写端（localClosed）时仍须持续补窗，确保对端大响应体可完整流式下发。
    if (this.remoteClosed || this.resetFlag || this.fatalError) {
      return;
    }
    const delta = this.maxRecvWindow - this.bufferedBytes - this.recvWindow;
    if (delta < Math.floor(this.maxRecvWindow / 2)) {
      return;
    }
    this.recvWindow += delta;
    this.session
      ._sendControlFrame(YamuxFrameType.WindowUpdate, 0, this.id, delta)
      .catch((err: unknown) => {
        const wrapped =
          err instanceof Error
            ? err
            : new RelayProtocolError('YAMUX_SESSION_CLOSED', String(err));
        this.session._abortWithError(wrapped);
      });
  }
}

/**
 * HashiCorp Yamux v0 客户端多路复用会话，挂载于 {@link ByteStream}（通常为 {@link NoiseNKSession}）之上。
 *
 * @remarks
 * 构造后即自动启动后台帧分派循环与可选保活 Ping 调度；调用方在隧道结束或重连时必须调用
 * {@link close} 以发送 `GoAway`、清理定时器并释放底层传输。
 */
export class YamuxClient {
  private readonly transport: ByteStream;
  private readonly reader: BufferedByteReader;
  private readonly maxStreamWindowSize: number;
  private readonly keepAliveIntervalMs: number;
  private readonly keepAliveTimeoutMs: number;
  private readonly maxFrameDataBytes: number;
  private readonly onPingRtt?: (rttMs: number) => void;
  private readonly onClose?: (error?: Error) => void;

  private nextStreamId = 1;
  private nextPingId = 1;
  private closing = false;
  private isClosed = false;
  private closeError: Error | null = null;
  private keepAliveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly controlQueue: Array<{
    packet: Uint8Array;
    resolve: () => void;
    reject: (err: Error) => void;
  }> = [];
  private readonly dataQueue: Array<{
    packet: Uint8Array;
    resolve: () => void;
    reject: (err: Error) => void;
  }> = [];
  private writePumpActive = false;

  private readonly streams = new Map<number, YamuxStream>();
  private readonly pendingPings = new Map<
    number,
    {
      startedAt: number;
      timer: ReturnType<typeof setTimeout>;
      resolve: (rttMs: number) => void;
      reject: (err: Error) => void;
    }
  >();

  constructor(transport: ByteStream, options?: YamuxClientOptions) {
    const maxWindow = options?.maxStreamWindowSize ?? YAMUX_DEFAULT_MAX_STREAM_WINDOW;
    if (!Number.isInteger(maxWindow) || maxWindow < YAMUX_INITIAL_STREAM_WINDOW || maxWindow > 0xffffffff) {
      throw new RelayProtocolError(
        'INVALID_ARGUMENT',
        `maxStreamWindowSize 必须位于 [${YAMUX_INITIAL_STREAM_WINDOW}, 0xFFFFFFFF] 之间`,
      );
    }

    const keepAliveIntervalMs = options?.keepAliveIntervalMs ?? YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS;
    if (!Number.isFinite(keepAliveIntervalMs) || keepAliveIntervalMs < 0) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'keepAliveIntervalMs 必须为非负数值');
    }

    const keepAliveTimeoutMs = options?.keepAliveTimeoutMs ?? YAMUX_DEFAULT_KEEPALIVE_TIMEOUT_MS;
    if (!Number.isFinite(keepAliveTimeoutMs) || keepAliveTimeoutMs <= 0) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'keepAliveTimeoutMs 必须大于 0');
    }

    const maxFrameDataBytes = options?.maxFrameDataBytes ?? YAMUX_DEFAULT_MAX_FRAME_DATA_BYTES;
    if (!Number.isInteger(maxFrameDataBytes) || maxFrameDataBytes <= 0) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'maxFrameDataBytes 必须为正整数');
    }

    this.transport = transport;
    this.reader = new BufferedByteReader(transport);
    this.maxStreamWindowSize = maxWindow;
    this.keepAliveIntervalMs = keepAliveIntervalMs;
    this.keepAliveTimeoutMs = keepAliveTimeoutMs;
    this.maxFrameDataBytes = maxFrameDataBytes;
    this.onPingRtt = options?.onPingRtt;
    this.onClose = options?.onClose;

    void this.recvLoop();
    this.scheduleKeepAlive();
  }

  /** 返回当前 Yamux 会话是否已关闭。 */
  get closed(): boolean {
    return this.isClosed;
  }

  /** 返回当前活跃的逻辑流数量。 */
  get activeStreamCount(): number {
    return this.streams.size;
  }

  /**
   * 主动开启一条新的客户端奇数 ID 逻辑流，并发送携带初始扩窗增量的 `WindowUpdate(SYN)` 帧。
   *
   * @returns 新建的 {@link YamuxStream} 实例
   * @throws {@link RelayProtocolError} 当会话已关闭或可用流 ID 耗尽时抛出
   */
  async openStream(): Promise<YamuxStream> {
    if (this.isClosed) {
      throw (
        this.closeError ??
        new RelayProtocolError('YAMUX_SESSION_CLOSED', 'Yamux 会话已关闭，无法开启新流')
      );
    }
    if (this.nextStreamId > 0xfffffffd) {
      throw new RelayProtocolError('YAMUX_STREAMS_EXHAUSTED', 'Yamux 客户端流 ID 已耗尽');
    }

    const id = this.nextStreamId;
    this.nextStreamId += 2;

    const initialDelta = this.maxStreamWindowSize - YAMUX_INITIAL_STREAM_WINDOW;
    const stream = new YamuxStream(
      this,
      id,
      this.maxStreamWindowSize,
      this.maxFrameDataBytes,
      YAMUX_INITIAL_STREAM_WINDOW + initialDelta,
    );
    this.streams.set(id, stream);

    try {
      await this._sendControlFrame(YamuxFrameType.WindowUpdate, YamuxFlag.SYN, id, initialDelta);
    } catch (err) {
      this.streams.delete(id);
      const wrapped =
        err instanceof Error ? err : new RelayProtocolError('YAMUX_SESSION_CLOSED', String(err));
      stream._fail(wrapped);
      throw wrapped;
    }

    return stream;
  }

  /**
   * 发送一条会话级 `Ping(SYN)` 帧并等待对端回复 `Ping(ACK)`，返回往返耗时（毫秒）。
   *
   * @param timeoutMs - 可选单次 Ping 超时毫秒数（默认使用 `keepAliveTimeoutMs`）
   * @returns 本次往返延迟毫秒数
   * @throws {@link RelayProtocolError} 当会话关闭或等待 ACK 超时时抛出
   */
  async ping(timeoutMs: number = this.keepAliveTimeoutMs): Promise<number> {
    if (this.isClosed) {
      throw (
        this.closeError ??
        new RelayProtocolError('YAMUX_SESSION_CLOSED', 'Yamux 会话已关闭，无法执行 Ping')
      );
    }

    const pingId = this.nextPingId;
    this.nextPingId = this.nextPingId >= 0xffffffff ? 1 : this.nextPingId + 1;
    const startedAt = Date.now();

    const waitPromise = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPings.delete(pingId);
        const timeoutErr = new RelayProtocolError(
          'YAMUX_KEEPALIVE_TIMEOUT',
          `Yamux Ping #${pingId} 超过 ${timeoutMs}ms 未收到响应`,
        );
        reject(timeoutErr);
      }, timeoutMs);

      this.pendingPings.set(pingId, { startedAt, timer, resolve, reject });
    });

    try {
      await this._sendControlFrame(YamuxFrameType.Ping, YamuxFlag.SYN, 0, pingId);
    } catch (err) {
      const entry = this.pendingPings.get(pingId);
      if (entry) {
        clearTimeout(entry.timer);
        this.pendingPings.delete(pingId);
      }
      throw err;
    }

    return waitPromise;
  }

  /**
   * 幂等关闭 Yamux 会话：停止保活定时器、尽力发送 `GoAway`、立即唤醒并拒绝全部等待中的流与 Ping，
   * 最后关闭底层字节流通道。
   *
   * @param code - 可选 GoAway 错误码，默认 {@link YamuxGoAwayCode.Normal}
   */
  async close(code: YamuxGoAwayCodeValue = YamuxGoAwayCode.Normal): Promise<void> {
    if (this.isClosed || this.closing) {
      return;
    }
    this.closing = true;
    const closeErr = new RelayProtocolError('YAMUX_SESSION_CLOSED', 'Yamux 会话已主动关闭');
    this.stopKeepAlive();
    try {
      await this._sendControlFrame(YamuxFrameType.GoAway, 0, 0, code);
    } catch {
      // 底层连接可能已断开，忽略 GoAway 发送失败
    }
    this.terminateSession(closeErr, false);
    await this.transport.close('yamux_closed');
  }

  /** @internal */
  _removeStream(id: number): void {
    this.streams.delete(id);
  }

  /** @internal */
  _abortWithError(error: Error): void {
    this.terminateSession(error, true);
  }

  /** @internal */
  _sendControlFrame(
    type: YamuxFrameTypeValue,
    flags: number,
    streamId: number,
    length: number,
  ): Promise<void> {
    const header = encodeYamuxHeader(type, flags, streamId, length);
    return this.enqueueWrite(header, true);
  }

  /** @internal */
  _sendDataFrame(streamId: number, flags: number, payload: Uint8Array): Promise<void> {
    const packet = new Uint8Array(YAMUX_HEADER_SIZE + payload.length);
    packet.set(encodeYamuxHeader(YamuxFrameType.Data, flags, streamId, payload.length), 0);
    packet.set(payload, YAMUX_HEADER_SIZE);
    return this.enqueueWrite(packet, false);
  }

  private enqueueWrite(packet: Uint8Array, highPriorityControl: boolean): Promise<void> {
    if (this.isClosed) {
      return Promise.reject(
        this.closeError ?? new RelayProtocolError('YAMUX_SESSION_CLOSED', 'Yamux 会话已关闭'),
      );
    }
    return new Promise<void>((resolve, reject) => {
      const targetQueue = highPriorityControl ? this.controlQueue : this.dataQueue;
      targetQueue.push({ packet, resolve, reject });
      void this.pumpWriteQueues();
    });
  }

  /**
   * 双层优先级发帧泵：每次发送下一个分片前始终优先排空 `controlQueue`（`Ping`/`WindowUpdate`/`RST`/`GoAway`），
   * 彻底消除 8 MiB 大流 `Data` 队列对保活探测与流控补窗的队头阻塞（BUG 0184）。
   */
  private async pumpWriteQueues(): Promise<void> {
    if (this.writePumpActive) {
      return;
    }
    this.writePumpActive = true;
    try {
      while (this.controlQueue.length > 0 || this.dataQueue.length > 0) {
        const nextItem = this.controlQueue.shift() ?? this.dataQueue.shift()!;
        if (this.isClosed) {
          nextItem.reject(
            this.closeError ?? new RelayProtocolError('YAMUX_SESSION_CLOSED', 'Yamux 会话已关闭'),
          );
          continue;
        }
        try {
          await this.transport.write(nextItem.packet);
          nextItem.resolve();
        } catch (err) {
          const wrapped =
            err instanceof Error
              ? err
              : new RelayProtocolError('YAMUX_SESSION_CLOSED', String(err));
          nextItem.reject(wrapped);
        }
      }
    } finally {
      this.writePumpActive = false;
      if (this.controlQueue.length > 0 || this.dataQueue.length > 0) {
        void this.pumpWriteQueues();
      }
    }
  }

  private scheduleKeepAlive(): void {
    if (this.keepAliveIntervalMs <= 0 || this.isClosed) {
      return;
    }
    this.keepAliveTimer = setTimeout(() => {
      this.keepAliveTimer = null;
      if (this.isClosed) {
        return;
      }
      this.ping(this.keepAliveTimeoutMs)
        .then(() => {
          this.scheduleKeepAlive();
        })
        .catch((err: unknown) => {
          if (this.isClosed) {
            return;
          }
          const wrapped =
            err instanceof Error
              ? err
              : new RelayProtocolError('YAMUX_KEEPALIVE_TIMEOUT', String(err));
          this.terminateSession(wrapped, true);
        });
    }, this.keepAliveIntervalMs);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      clearTimeout(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private async recvLoop(): Promise<void> {
    try {
      while (!this.isClosed) {
        const hdrBytes = await this.reader.readExact(YAMUX_HEADER_SIZE, true);
        if (hdrBytes === null) {
          this.terminateSession(
            new RelayProtocolError('YAMUX_SESSION_CLOSED', '底层加密隧道已关闭'),
            true,
          );
          return;
        }

        const hdr = decodeYamuxHeader(hdrBytes);
        switch (hdr.type) {
          case YamuxFrameType.Data: {
            // 严守入站长度前哨：读取负载前先校验单帧硬上限、目标流存在性与剩余接收窗口，防止先聚集超大帧内存。
            if (hdr.length > this.maxStreamWindowSize) {
              throw new RelayProtocolError(
                'YAMUX_RECV_WINDOW_EXCEEDED',
                `Yamux Data 帧长度 ${hdr.length} 字节超出单帧最大窗口上限 ${this.maxStreamWindowSize} 字节`,
              );
            }
            if (hdr.streamId === 0) {
              throw new RelayProtocolError('YAMUX_PROTOCOL_ERROR', 'Yamux Data 帧 streamId 不能为 0');
            }

            const stream = this.streams.get(hdr.streamId);
            if (!stream) {
              if ((hdr.flags & YamuxFlag.SYN) !== 0) {
                if (hdr.length > YAMUX_INITIAL_STREAM_WINDOW) {
                  throw new RelayProtocolError(
                    'YAMUX_RECV_WINDOW_EXCEEDED',
                    `Yamux 新流 #${hdr.streamId} SYN Data 帧长度 ${hdr.length} 字节超出初始窗口 ${YAMUX_INITIAL_STREAM_WINDOW} 字节`,
                  );
                }
                // 客户端会话仅主动发起奇数流，对服务端意外建流回复 RST 并按流式丢弃载荷
                this._sendControlFrame(
                  YamuxFrameType.WindowUpdate,
                  YamuxFlag.RST,
                  hdr.streamId,
                  0,
                ).catch(() => undefined);
                if (hdr.length > 0) {
                  await this.reader.discardExact(hdr.length);
                }
                break;
              }

              // 从未开启过的非法流 ID（偶数流或超出本端已分配序列）直接判定协议违规
              if (hdr.streamId % 2 === 0 || hdr.streamId >= this.nextStreamId) {
                throw new RelayProtocolError(
                  'YAMUX_PROTOCOL_ERROR',
                  `Yamux Data 帧引用了不存在的逻辑流 #${hdr.streamId}`,
                );
              }

              // 本端已关闭/重置的历史奇数流在途残留帧：不分配整块大缓冲，流式跳过
              if (hdr.length > 0) {
                await this.reader.discardExact(hdr.length);
              }
              break;
            }

            if (hdr.length > stream.getRecvWindow()) {
              throw new RelayProtocolError(
                'YAMUX_RECV_WINDOW_EXCEEDED',
                `Yamux 逻辑流 #${hdr.streamId} 收到 ${hdr.length} 字节超出剩余接收窗口 ${stream.getRecvWindow()}`,
              );
            }

            const payload =
              hdr.length > 0 ? await this.reader.readExact(hdr.length, false) : EMPTY_BYTES;
            if (payload === null) {
              throw new RelayProtocolError(
                'YAMUX_UNEXPECTED_EOF',
                '读取 Yamux Data 帧载荷时遇到意外 EOF',
              );
            }
            await this.handleDataFrame(hdr, stream, payload);
            break;
          }

          case YamuxFrameType.WindowUpdate: {
            await this.handleWindowUpdateFrame(hdr);
            break;
          }

          case YamuxFrameType.Ping: {
            this.handlePingFrame(hdr);
            break;
          }

          case YamuxFrameType.GoAway: {
            const goAwayErr = new RelayProtocolError(
              'YAMUX_GO_AWAY',
              `对端发送 Yamux GoAway（code=${hdr.length}）`,
            );
            this.terminateSession(goAwayErr, true);
            return;
          }
        }
      }
    } catch (err) {
      if (this.isClosed) {
        return;
      }
      this.closing = true;
      const wrapped =
        err instanceof Error
          ? err
          : new RelayProtocolError('YAMUX_PROTOCOL_ERROR', String(err));
      this.closeError = wrapped;
      // 立即置失效所有逻辑流，防止在发送 GoAway 期间仍有读取方消费滞留缓冲
      for (const stream of this.streams.values()) {
        stream._fail(wrapped);
      }
      if (
        wrapped instanceof RelayProtocolError &&
        (wrapped.code === 'YAMUX_PROTOCOL_ERROR' || wrapped.code === 'YAMUX_RECV_WINDOW_EXCEEDED')
      ) {
        await this._sendControlFrame(
          YamuxFrameType.GoAway,
          0,
          0,
          YamuxGoAwayCode.ProtocolError,
        ).catch(() => undefined);
      }
      this.terminateSession(wrapped, true);
    }
  }

  private async handleDataFrame(
    hdr: YamuxHeader,
    stream: YamuxStream,
    payload: Uint8Array,
  ): Promise<void> {
    const ok = stream._handleInboundData(payload, hdr.flags);
    if (!ok) {
      throw new RelayProtocolError(
        'YAMUX_RECV_WINDOW_EXCEEDED',
        `Yamux 逻辑流 #${hdr.streamId} 收到 ${payload.length} 字节超出剩余接收窗口 ${stream.getRecvWindow()}`,
      );
    }
  }

  private async handleWindowUpdateFrame(hdr: YamuxHeader): Promise<void> {
    if ((hdr.flags & YamuxFlag.SYN) !== 0 && !this.streams.has(hdr.streamId)) {
      this._sendControlFrame(YamuxFrameType.WindowUpdate, YamuxFlag.RST, hdr.streamId, 0).catch(
        () => undefined,
      );
      return;
    }
    const stream = this.streams.get(hdr.streamId);
    if (!stream) {
      return;
    }
    stream._handleWindowUpdate(hdr.length, hdr.flags);
  }

  private handlePingFrame(hdr: YamuxHeader): void {
    if ((hdr.flags & YamuxFlag.SYN) !== 0) {
      this._sendControlFrame(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length).catch(() => undefined);
      return;
    }
    if ((hdr.flags & YamuxFlag.ACK) !== 0) {
      const pending = this.pendingPings.get(hdr.length);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingPings.delete(hdr.length);
        const rttMs = Math.max(0, Date.now() - pending.startedAt);
        pending.resolve(rttMs);
        if (this.onPingRtt) {
          try {
            this.onPingRtt(rttMs);
          } catch {
            // 忽略外部遥测回调异常
          }
        }
      }
    }
  }

  private terminateSession(error: Error, closeTransport: boolean): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.closeError = error;
    this.stopKeepAlive();

    for (const [, ping] of this.pendingPings) {
      clearTimeout(ping.timer);
      ping.reject(error);
    }
    this.pendingPings.clear();

    const pendingWrites = [
      ...this.controlQueue.splice(0, this.controlQueue.length),
      ...this.dataQueue.splice(0, this.dataQueue.length),
    ];
    for (const item of pendingWrites) {
      item.reject(error);
    }

    const activeStreams = Array.from(this.streams.values());
    this.streams.clear();
    for (const stream of activeStreams) {
      stream._fail(error);
    }

    if (closeTransport) {
      Promise.resolve(this.transport.close(error.message)).catch(() => undefined);
    }

    if (this.onClose) {
      try {
        this.onClose(error);
      } catch {
        // 避免观测回调异常污染会话收尾流程
      }
    }
  }
}

// ==============================
// 私有流式字节读取缓冲器
// ==============================

const EMPTY_BYTES = new Uint8Array(0);

class BufferedByteReader {
  private readonly stream: ByteStream;
  private readonly chunks: Uint8Array[] = [];
  private headOffset = 0;
  private available = 0;

  constructor(stream: ByteStream) {
    this.stream = stream;
  }

  async readExact(byteLength: number, allowCleanEofAtStart: boolean): Promise<Uint8Array | null> {
    if (byteLength === 0) {
      return EMPTY_BYTES;
    }

    while (this.available < byteLength) {
      const next = await this.stream.read();
      if (next === null) {
        if (allowCleanEofAtStart && this.available === 0) {
          return null;
        }
        throw new RelayProtocolError(
          'YAMUX_UNEXPECTED_EOF',
          `Yamux 读取字节流意外提前结束（需要 ${byteLength} 字节，仅剩 ${this.available} 字节）`,
        );
      }
      if (next.length > 0) {
        this.chunks.push(next);
        this.available += next.length;
      }
    }

    // 快速路径：单个分片即足够满足本次读取时直接返回副本或切片，避免额外拼接循环。
    const first = this.chunks[0];
    const firstRemain = first.length - this.headOffset;
    if (firstRemain >= byteLength) {
      const slice = first.slice(this.headOffset, this.headOffset + byteLength);
      this.headOffset += byteLength;
      this.available -= byteLength;
      if (this.headOffset === first.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
      return slice;
    }

    const out = new Uint8Array(byteLength);
    let written = 0;
    while (written < byteLength) {
      const current = this.chunks[0];
      const remain = current.length - this.headOffset;
      const take = Math.min(remain, byteLength - written);
      out.set(current.subarray(this.headOffset, this.headOffset + take), written);
      written += take;
      this.headOffset += take;
      this.available -= take;
      if (this.headOffset === current.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }

  async discardExact(byteLength: number): Promise<void> {
    let remaining = byteLength;
    while (remaining > 0) {
      if (this.chunks.length === 0) {
        const next = await this.stream.read();
        if (next === null) {
          throw new RelayProtocolError(
            'YAMUX_UNEXPECTED_EOF',
            `Yamux 跳过冗余载荷时遇到意外 EOF（尚余 ${remaining} 字节）`,
          );
        }
        if (next.length === 0) {
          continue;
        }
        if (next.length <= remaining) {
          remaining -= next.length;
          continue;
        }
        this.chunks.push(next);
        this.available += next.length;
      }

      const current = this.chunks[0];
      const chunkRemain = current.length - this.headOffset;
      const drop = Math.min(chunkRemain, remaining);
      remaining -= drop;
      this.headOffset += drop;
      this.available -= drop;
      if (this.headOffset === current.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
  }
}
