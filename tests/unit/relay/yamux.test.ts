import { describe, expect, it } from 'vitest';
import {
  RelayProtocolError,
  YAMUX_DEFAULT_MAX_STREAM_WINDOW,
  YAMUX_HEADER_SIZE,
  YAMUX_INITIAL_STREAM_WINDOW,
  YamuxClient,
  YamuxFlag,
  YamuxFrameType,
  YamuxGoAwayCode,
  decodeYamuxHeader,
  encodeYamuxHeader,
  type ByteStream,
} from '../../../src/shared/relay/index';

interface PipeEnd extends ByteStream {
  readonly isClosed: () => boolean;
}

function createMemoryByteStreamPair(): [PipeEnd, PipeEnd] {
  interface Half {
    queue: Uint8Array[];
    waiters: Array<(chunk: Uint8Array | null) => void>;
    closed: boolean;
  }
  const aToB: Half = { queue: [], waiters: [], closed: false };
  const bToA: Half = { queue: [], waiters: [], closed: false };

  const writeTo = (h: Half, data: Uint8Array) => {
    if (h.closed) throw new Error('pipe closed');
    if (data.length === 0) return;
    const copy = new Uint8Array(data);
    const waiter = h.waiters.shift();
    if (waiter) {
      waiter(copy);
    } else {
      h.queue.push(copy);
    }
  };

  const readFrom = (h: Half): Promise<Uint8Array | null> => {
    if (h.queue.length > 0) return Promise.resolve(h.queue.shift()!);
    if (h.closed) return Promise.resolve(null);
    return new Promise<Uint8Array | null>((resolve) => {
      h.waiters.push(resolve);
    });
  };

  const closeHalf = (h: Half) => {
    if (h.closed) return;
    h.closed = true;
    while (h.waiters.length > 0) {
      h.waiters.shift()!(null);
    }
  };

  const make = (tx: Half, rx: Half): PipeEnd => ({
    read: () => readFrom(rx),
    async write(data) {
      writeTo(tx, data);
    },
    close() {
      closeHalf(tx);
      closeHalf(rx);
    },
    isClosed: () => tx.closed && rx.closed,
  });

  return [make(aToB, bToA), make(bToA, aToB)];
}

class RawFrameReader {
  private buf = new Uint8Array(0);
  constructor(private readonly stream: ByteStream) {}

  async readExact(n: number): Promise<Uint8Array | null> {
    while (this.buf.length < n) {
      const chunk = await this.stream.read();
      if (chunk === null) {
        if (this.buf.length === 0) return null;
        throw new Error('unexpected EOF');
      }
      const next = new Uint8Array(this.buf.length + chunk.length);
      next.set(this.buf, 0);
      next.set(chunk, this.buf.length);
      this.buf = next;
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  async readFrame(): Promise<{ header: ReturnType<typeof decodeYamuxHeader>; payload: Uint8Array } | null> {
    const hdrBytes = await this.readExact(YAMUX_HEADER_SIZE);
    if (!hdrBytes) return null;
    const header = decodeYamuxHeader(hdrBytes);
    const payload =
      header.type === YamuxFrameType.Data && header.length > 0
        ? (await this.readExact(header.length))!
        : new Uint8Array(0);
    return { header, payload };
  }
}

describe('relay/yamux', () => {
  it('encodes and decodes 12-byte big-endian headers and rejects invalid version/type', () => {
    const raw = encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.SYN | YamuxFlag.ACK, 7, 1024);
    expect(raw.length).toBe(12);
    expect(decodeYamuxHeader(raw)).toEqual({
      version: 0,
      type: YamuxFrameType.WindowUpdate,
      flags: YamuxFlag.SYN | YamuxFlag.ACK,
      streamId: 7,
      length: 1024,
    });

    const badVer = new Uint8Array(raw);
    badVer[0] = 1;
    expect(() => decodeYamuxHeader(badVer)).toThrow(RelayProtocolError);

    const badType = new Uint8Array(raw);
    badType[1] = 99;
    expect(() => decodeYamuxHeader(badType)).toThrow(RelayProtocolError);
  });

  it('allocates odd stream IDs, negotiates initial 256 KiB -> 8 MiB window, and multiplexes concurrent streams', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const serverReader = new RawFrameReader(serverPipe);

    const seenSynDeltas = new Map<number, number>();
    const serverLoop = (async () => {
      while (true) {
        const frame = await serverReader.readFrame();
        if (!frame) break;
        const { header, payload } = frame;

        if (header.type === YamuxFrameType.WindowUpdate && (header.flags & YamuxFlag.SYN) !== 0) {
          seenSynDeltas.set(header.streamId, header.length);
          // 模拟 Go hashicorp/yamux Server AcceptStream：回复 ACK + 扩窗至 8 MiB
          await serverPipe.write(
            encodeYamuxHeader(
              YamuxFrameType.WindowUpdate,
              YamuxFlag.ACK,
              header.streamId,
              YAMUX_DEFAULT_MAX_STREAM_WINDOW - YAMUX_INITIAL_STREAM_WINDOW,
            ),
          );
        } else if (header.type === YamuxFrameType.Data) {
          // 原样回显 Data 帧
          const resp = new Uint8Array(YAMUX_HEADER_SIZE + payload.length);
          resp.set(encodeYamuxHeader(YamuxFrameType.Data, 0, header.streamId, payload.length), 0);
          resp.set(payload, YAMUX_HEADER_SIZE);
          await serverPipe.write(resp);
        } else if (header.type === YamuxFrameType.WindowUpdate && (header.flags & YamuxFlag.FIN) !== 0) {
          await serverPipe.write(
            encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.FIN, header.streamId, 0),
          );
        } else if (header.type === YamuxFrameType.Ping && (header.flags & YamuxFlag.SYN) !== 0) {
          await serverPipe.write(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, header.length));
        }
      }
    })();

    const client = new YamuxClient(clientPipe, { keepAliveIntervalMs: 0 });
    const streams = await Promise.all([
      client.openStream(),
      client.openStream(),
      client.openStream(),
      client.openStream(),
    ]);
    expect(streams.map((s) => s.id)).toEqual([1, 3, 5, 7]);

    await Promise.all(
      streams.map(async (stream, idx) => {
        const msg = new Uint8Array(96 * 1024);
        msg.fill(idx + 1);
        await stream.write(msg);
        await stream.closeWrite();
        const echoed = await stream.readAll();
        expect(echoed).toEqual(msg);
      }),
    );

    for (const id of [1, 3, 5, 7]) {
      expect(seenSynDeltas.get(id)).toBe(YAMUX_DEFAULT_MAX_STREAM_WINDOW - YAMUX_INITIAL_STREAM_WINDOW);
    }

    const rtt = await client.ping();
    expect(rtt).toBeGreaterThanOrEqual(0);

    await client.close();
    await serverLoop;
  });

  it('enforces 256 KiB initial sendWindow backpressure until server sends WindowUpdate', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const serverReader = new RawFrameReader(serverPipe);
    const client = new YamuxClient(clientPipe, { keepAliveIntervalMs: 0 });

    const stream = await client.openStream();
    expect(stream.getSendWindow()).toBe(YAMUX_INITIAL_STREAM_WINDOW);

    // 读取 SYN 帧但不扩容服务端窗口（保持默认 256 KiB）
    const syn = await serverReader.readFrame();
    expect(syn?.header.flags).toBe(YamuxFlag.SYN);

    // 写入 300 KiB：前 256 KiB 应发出，剩余 44 KiB 必须背压挂起而非超窗
    const bigPayload = new Uint8Array(300 * 1024).fill(0x5a);
    let writeDone = false;
    const writePromise = stream.write(bigPayload).then(() => {
      writeDone = true;
    });

    let receivedBytes = 0;
    while (receivedBytes < YAMUX_INITIAL_STREAM_WINDOW) {
      const f = await serverReader.readFrame();
      expect(f?.header.type).toBe(YamuxFrameType.Data);
      receivedBytes += f!.payload.length;
    }
    expect(receivedBytes).toBe(YAMUX_INITIAL_STREAM_WINDOW);
    expect(stream.getSendWindow()).toBe(0);
    await Promise.resolve();
    expect(writeDone).toBe(false);

    // 服务端补充 64 KiB 窗口后，写入立即解除背压并完成剩余 44 KiB
    await serverPipe.write(
      encodeYamuxHeader(YamuxFrameType.WindowUpdate, 0, stream.id, 64 * 1024),
    );
    while (receivedBytes < bigPayload.length) {
      const f = await serverReader.readFrame();
      expect(f?.header.type).toBe(YamuxFrameType.Data);
      receivedBytes += f!.payload.length;
    }
    await writePromise;
    expect(writeDone).toBe(true);
    expect(receivedBytes).toBe(bigPayload.length);

    await client.close();
  });

  it('responds to server Ping(SYN), isolates stream RST, and rejects all pending reads/writes on GoAway', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const serverReader = new RawFrameReader(serverPipe);
    const client = new YamuxClient(clientPipe, { keepAliveIntervalMs: 0 });

    // 1. 服务端主动发 Ping(SYN)，客户端必须回发 Ping(ACK) 携带相同 pingID
    await serverPipe.write(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.SYN, 0, 9876));
    const pong = await serverReader.readFrame();
    expect(pong?.header).toEqual({
      version: 0,
      type: YamuxFrameType.Ping,
      flags: YamuxFlag.ACK,
      streamId: 0,
      length: 9876,
    });

    // 2. 开启两条流：对流 #1 发送 RST，仅流 #1 挂起的读操作立即报错，流 #3 保持健康
    const s1 = await client.openStream();
    const s3 = await client.openStream();
    await serverReader.readFrame(); // SYN #1
    await serverReader.readFrame(); // SYN #3

    const s1Read = s1.read();
    await serverPipe.write(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.RST, s1.id, 0));
    await expect(s1Read).rejects.toMatchObject({ code: 'YAMUX_STREAM_RESET' });
    await expect(s1.write(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'YAMUX_STREAM_RESET',
    });

    // 流 #3 依然可正常收发
    const s3Read = s3.read();
    const body = new TextEncoder().encode('still-alive');
    const frame3 = new Uint8Array(YAMUX_HEADER_SIZE + body.length);
    frame3.set(encodeYamuxHeader(YamuxFrameType.Data, 0, s3.id, body.length), 0);
    frame3.set(body, YAMUX_HEADER_SIZE);
    await serverPipe.write(frame3);
    expect(await s3Read).toEqual(body);

    // 3. 服务端发送 GoAway：立即唤醒并拒绝流 #3 上挂起的读操作与新开流调用
    const pendingRead = s3.read();
    await serverPipe.write(encodeYamuxHeader(YamuxFrameType.GoAway, 0, 0, YamuxGoAwayCode.Normal));

    await expect(pendingRead).rejects.toMatchObject({ code: 'YAMUX_GO_AWAY' });
    await expect(client.openStream()).rejects.toMatchObject({ code: 'YAMUX_GO_AWAY' });
    expect(client.closed).toBe(true);
  });

  it('rejects pending stream operations when underlying transport drops unexpectedly', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const client = new YamuxClient(clientPipe, { keepAliveIntervalMs: 0 });
    const stream = await client.openStream();

    const pendingRead = stream.read();
    serverPipe.close();

    await expect(pendingRead).rejects.toMatchObject({ code: 'YAMUX_SESSION_CLOSED' });
    expect(client.closed).toBe(true);
  });

  it('rejects oversized Yamux Data header BEFORE reading payload, sends GoAway(ProtocolError), and closes session (P1.8)', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const serverReader = new RawFrameReader(serverPipe);
    const maxWindow = 512 * 1024;
    const client = new YamuxClient(clientPipe, {
      keepAliveIntervalMs: 0,
      maxStreamWindowSize: maxWindow,
    });

    const stream = await client.openStream();
    const synFrame = await serverReader.readFrame();
    expect(synFrame?.header.flags).toBe(YamuxFlag.SYN);

    const pendingRead = stream.read();

    // 仅发送 12 字节帧头，声称载荷为 1 GiB（远超剩余窗口与 maxStreamWindowSize），但故意不发任何载荷字节！
    // 若实现先读载荷就会无限挂起或 OOM；正确实现必须在读负载前立即拒收并回复 GoAway(ProtocolError)
    const maliciousHeader = encodeYamuxHeader(
      YamuxFrameType.Data,
      0,
      stream.id,
      1024 * 1024 * 1024,
    );
    await serverPipe.write(maliciousHeader);

    await expect(pendingRead).rejects.toMatchObject({ code: 'YAMUX_RECV_WINDOW_EXCEEDED' });
    expect(client.closed).toBe(true);

    const goAway = await serverReader.readFrame();
    expect(goAway?.header).toEqual({
      version: 0,
      type: YamuxFrameType.GoAway,
      flags: 0,
      streamId: 0,
      length: YamuxGoAwayCode.ProtocolError,
    });
  });

  it('rejects Yamux Data frame exceeding stream remaining recvWindow before reading payload (P1.8)', async () => {
    const [clientPipe, serverPipe] = createMemoryByteStreamPair();
    const serverReader = new RawFrameReader(serverPipe);
    const maxWindow = YAMUX_INITIAL_STREAM_WINDOW; // 256 KiB
    let resolveClosed!: (err?: Error) => void;
    const closedPromise = new Promise<Error | undefined>((resolve) => {
      resolveClosed = resolve;
    });
    const client = new YamuxClient(clientPipe, {
      keepAliveIntervalMs: 0,
      maxStreamWindowSize: maxWindow,
      onClose: (err) => resolveClosed(err),
    });

    const stream = await client.openStream();
    await serverReader.readFrame(); // SYN

    // 先发送 200 KiB 合法数据消耗接收窗口（不消费读队列，剩余窗口仅 56 KiB）
    const firstChunk = new Uint8Array(200 * 1024).fill(0xaa);
    const frame1 = new Uint8Array(YAMUX_HEADER_SIZE + firstChunk.length);
    frame1.set(encodeYamuxHeader(YamuxFrameType.Data, 0, stream.id, firstChunk.length), 0);
    frame1.set(firstChunk, YAMUX_HEADER_SIZE);
    await serverPipe.write(frame1);

    // 紧接着只发送一个 12 字节帧头声称 100 KiB（<= maxWindow 但 > 剩余 56 KiB），不发载荷
    await serverPipe.write(encodeYamuxHeader(YamuxFrameType.Data, 0, stream.id, 100 * 1024));

    const goAway = await serverReader.readFrame();
    expect(goAway?.header).toEqual({
      version: 0,
      type: YamuxFrameType.GoAway,
      flags: 0,
      streamId: 0,
      length: YamuxGoAwayCode.ProtocolError,
    });
    const closeErr = await closedPromise;
    expect(closeErr).toMatchObject({ code: 'YAMUX_RECV_WINDOW_EXCEEDED' });
    expect(client.closed).toBe(true);
    await expect(stream.read()).rejects.toMatchObject({ code: 'YAMUX_RECV_WINDOW_EXCEEDED' });
  });
});
