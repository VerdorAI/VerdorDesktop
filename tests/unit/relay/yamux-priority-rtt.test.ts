import { describe, expect, it } from 'vitest';
import {
  YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS,
  YAMUX_DEFAULT_KEEPALIVE_TIMEOUT_MS,
  YAMUX_HEADER_SIZE,
  YamuxClient,
  YamuxFlag,
  YamuxFrameType,
  decodeYamuxHeader,
  encodeYamuxHeader,
  type ByteStream,
} from '../../../src/shared/relay/index';

describe('BUG 0184: YamuxClient control-frame priority scheduler & RTT telemetry', () => {
  it('exposes staggered 25s keepalive interval and 45s timeout defaults', () => {
    expect(YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS).toBe(25_000);
    expect(YAMUX_DEFAULT_KEEPALIVE_TIMEOUT_MS).toBe(45_000);
  });

  it('prioritizes Ping and WindowUpdate control frames ahead of queued bulk Data frames', async () => {
    const serverToClientQueue: Uint8Array[] = [];
    const serverToClientWaiters: Array<(chunk: Uint8Array | null) => void> = [];
    let closed = false;

    const pushToClient = (packet: Uint8Array) => {
      if (closed) return;
      const copy = new Uint8Array(packet);
      const waiter = serverToClientWaiters.shift();
      if (waiter) {
        waiter(copy);
      } else {
        serverToClientQueue.push(copy);
      }
    };

    const writtenFrames: Array<{ type: number; flags: number; streamId: number; length: number }> =
      [];
    let holdFirstDataWrite = true;
    let onFirstDataEntered!: () => void;
    let releaseFirstDataWrite!: () => void;
    const firstDataStarted = new Promise<void>((resolve) => {
      onFirstDataEntered = resolve;
    });
    const firstDataHoldGate = new Promise<void>((resolve) => {
      releaseFirstDataWrite = resolve;
    });

    const controlledTransport: ByteStream = {
      read(): Promise<Uint8Array | null> {
        if (serverToClientQueue.length > 0) {
          return Promise.resolve(serverToClientQueue.shift()!);
        }
        if (closed) {
          return Promise.resolve(null);
        }
        return new Promise((resolve) => {
          serverToClientWaiters.push(resolve);
        });
      },
      async write(packet: Uint8Array): Promise<void> {
        const hdr = decodeYamuxHeader(packet.subarray(0, YAMUX_HEADER_SIZE));
        writtenFrames.push({
          type: hdr.type,
          flags: hdr.flags,
          streamId: hdr.streamId,
          length: hdr.length,
        });

        if (hdr.type === YamuxFrameType.Data && holdFirstDataWrite) {
          holdFirstDataWrite = false;
          onFirstDataEntered();
          await firstDataHoldGate;
        }

        if (hdr.type === YamuxFrameType.Ping && (hdr.flags & YamuxFlag.SYN) !== 0) {
          pushToClient(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length));
        }
      },
      close(): void {
        if (closed) return;
        closed = true;
        while (serverToClientWaiters.length > 0) {
          serverToClientWaiters.shift()!(null);
        }
      },
    };

    const rttSamples: number[] = [];
    const client = new YamuxClient(controlledTransport, {
      keepAliveIntervalMs: 0,
      maxFrameDataBytes: 1024,
      onPingRtt: (rttMs) => rttSamples.push(rttMs),
    });

    const s1 = await client.openStream();
    const s3 = await client.openStream();
    pushToClient(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, s1.id, 0));
    pushToClient(encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, s3.id, 0));

    // 两条流并发写入多块 Data，第一块 Data 进入底层 write 后人为卡住模拟大流拥塞
    const w1 = s1.write(new Uint8Array(2048).fill(0x11));
    const w3 = s3.write(new Uint8Array(2048).fill(0x33));
    await firstDataStarted;

    // 此时 s3 的首块 Data 已排入 dataQueue；同时发起客户端 Ping(SYN) 与对端发来的 Ping(SYN)
    const pingPromise = client.ping(2_000);
    pushToClient(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.SYN, 0, 777));
    await new Promise((resolve) => setTimeout(resolve, 10));

    // 放行拥塞写锁：两条 Ping 控制帧必须在 s3 排队中的 Data 帧之前率先发出！
    releaseFirstDataWrite();
    const rtt = await pingPromise;
    await Promise.all([w1, w3]);

    expect(rtt).toBeGreaterThanOrEqual(0);
    expect(rttSamples).toHaveLength(1);
    expect(rttSamples[0]).toBeGreaterThanOrEqual(0);

    // 顺序核验：[SYN#1, SYN#3, Data#1(chunk1), Ping(SYN)/Ping(ACK), Data#3(chunk1), ...]
    const afterFirstData = writtenFrames.slice(3);
    expect(afterFirstData[0]?.type).toBe(YamuxFrameType.Ping);
    expect(afterFirstData[1]?.type).toBe(YamuxFrameType.Ping);
    const firstQueuedDataIdx = afterFirstData.findIndex((f) => f.type === YamuxFrameType.Data);
    expect(firstQueuedDataIdx).toBeGreaterThanOrEqual(2);

    await client.close();
  });

  it('invokes onPingRtt automatically on periodic keepalive Ping(ACK)', async () => {
    const rxQueue: Uint8Array[] = [];
    const rxWaiters: Array<(chunk: Uint8Array | null) => void> = [];
    let closed = false;

    const pushRx = (pkt: Uint8Array) => {
      if (closed) return;
      const waiter = rxWaiters.shift();
      if (waiter) waiter(pkt);
      else rxQueue.push(pkt);
    };

    const pipe: ByteStream = {
      read: () => {
        if (rxQueue.length > 0) return Promise.resolve(rxQueue.shift()!);
        if (closed) return Promise.resolve(null);
        return new Promise((resolve) => rxWaiters.push(resolve));
      },
      async write(pkt) {
        const hdr = decodeYamuxHeader(pkt.subarray(0, YAMUX_HEADER_SIZE));
        if (hdr.type === YamuxFrameType.Ping && (hdr.flags & YamuxFlag.SYN) !== 0) {
          setTimeout(() => {
            pushRx(encodeYamuxHeader(YamuxFrameType.Ping, YamuxFlag.ACK, 0, hdr.length));
          }, 8);
        }
      },
      close() {
        closed = true;
        while (rxWaiters.length > 0) rxWaiters.shift()!(null);
      },
    };

    let sampleResolved!: (rtt: number) => void;
    const firstKeepAliveSample = new Promise<number>((resolve) => {
      sampleResolved = resolve;
    });

    const client = new YamuxClient(pipe, {
      keepAliveIntervalMs: 30,
      keepAliveTimeoutMs: 1_000,
      onPingRtt: (rtt) => sampleResolved(rtt),
    });

    const sampledRtt = await firstKeepAliveSample;
    expect(sampledRtt).toBeGreaterThanOrEqual(0);

    await client.close();
  });

  it('flushes pipelined Data chunks strictly before sending stream FIN on closeWrite (P1-1)', async () => {
    const wireOrder: Array<{ type: number; flags: number; streamId: number; len: number }> = [];
    const rxWaiters: Array<(chunk: Uint8Array | null) => void> = [];
    let closed = false;

    const pipe: ByteStream = {
      read: () => (closed ? Promise.resolve(null) : new Promise((r) => rxWaiters.push(r))),
      async write(pkt) {
        const hdr = decodeYamuxHeader(pkt.subarray(0, YAMUX_HEADER_SIZE));
        wireOrder.push({
          type: hdr.type,
          flags: hdr.flags,
          streamId: hdr.streamId,
          len: hdr.length,
        });
        await new Promise((r) => setTimeout(r, 4));
      },
      close() {
        closed = true;
        while (rxWaiters.length > 0) rxWaiters.shift()!(null);
      },
    };

    const client = new YamuxClient(pipe, { keepAliveIntervalMs: 0, maxFrameDataBytes: 512 });
    const stream = await client.openStream();

    // 不 await 前序 write，直接流水线调用 closeWrite()：所有分片必须在 FIN 控制帧之前发出
    const p1 = stream.write(new Uint8Array(1024).fill(0xaa));
    const p2 = stream.write(new Uint8Array(512).fill(0xbb));
    const pClose = stream.closeWrite();
    await expect(stream.write(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'YAMUX_STREAM_CLOSED',
    });

    await Promise.all([p1, p2, pClose]);
    const streamFrames = wireOrder.filter((f) => f.streamId === stream.id);
    // SYN, Data(512), Data(512), Data(512), WindowUpdate(FIN)
    expect(streamFrames.map((f) => [f.type, f.flags, f.len])).toEqual([
      [YamuxFrameType.WindowUpdate, YamuxFlag.SYN, 8 * 1024 * 1024 - 256 * 1024],
      [YamuxFrameType.Data, 0, 512],
      [YamuxFrameType.Data, 0, 512],
      [YamuxFrameType.Data, 0, 512],
      [YamuxFrameType.WindowUpdate, YamuxFlag.FIN, 0],
    ]);

    await client.close();
  });
});
