import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import {
  NOISE_AEAD_TAG_BYTES,
  NOISE_MAX_CIPHERTEXT_BYTES,
  NOISE_MAX_PLAINTEXT_BYTES,
  NOISE_MAX_SAFE_NONCE,
  NOISE_PROTOCOL_NAME,
  NOISE_RELAY_PROLOGUE,
  NoiseCipherState,
  NoiseNKInitiator,
  RelayProtocolError,
  type BinaryTransport,
} from '../../../src/shared/relay/index';

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, 'hex'));
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function createMemoryBinaryTransportPair(): [BinaryTransport, BinaryTransport] {
  interface Channel {
    queue: Uint8Array[];
    waiters: Array<(frame: Uint8Array | null) => void>;
    closed: boolean;
  }

  const aToB: Channel = { queue: [], waiters: [], closed: false };
  const bToA: Channel = { queue: [], waiters: [], closed: false };

  const push = (ch: Channel, frame: Uint8Array) => {
    if (ch.closed) {
      throw new Error('transport closed');
    }
    const waiter = ch.waiters.shift();
    if (waiter) {
      waiter(new Uint8Array(frame));
    } else {
      ch.queue.push(new Uint8Array(frame));
    }
  };

  const pull = (ch: Channel): Promise<Uint8Array | null> => {
    if (ch.queue.length > 0) {
      return Promise.resolve(ch.queue.shift()!);
    }
    if (ch.closed) {
      return Promise.resolve(null);
    }
    return new Promise<Uint8Array | null>((resolve) => {
      ch.waiters.push(resolve);
    });
  };

  const closeChannel = (ch: Channel) => {
    if (ch.closed) return;
    ch.closed = true;
    while (ch.waiters.length > 0) {
      ch.waiters.shift()!(null);
    }
  };

  const makeEnd = (tx: Channel, rx: Channel): BinaryTransport => ({
    async sendFrame(frame) {
      push(tx, frame);
    },
    recvFrame() {
      return pull(rx);
    },
    close() {
      closeChannel(tx);
      closeChannel(rx);
    },
  });

  return [makeEnd(aToB, bToA), makeEnd(bToA, aToB)];
}

// 测试辅助：独立实现最小 Noise NK Responder，仅用于纯 TS 闭环单测。
function runMockNoiseNKResponder(
  staticPriv: Uint8Array,
  staticPub: Uint8Array,
  msg1: Uint8Array,
  prologue: Uint8Array = new TextEncoder().encode(NOISE_RELAY_PROLOGUE),
): { msg2: Uint8Array; sendCipher: NoiseCipherState; recvCipher: NoiseCipherState } {
  const protoBytes = new TextEncoder().encode(NOISE_PROTOCOL_NAME);
  let h = new Uint8Array(32);
  h.set(protoBytes);
  let ck = new Uint8Array(h);
  let k: Uint8Array | null = null;
  let n = 0;

  const mixHash = (d: Uint8Array) => {
    h = sha256(concatBytes(h, d));
  };
  const mixKey = (ikm: Uint8Array) => {
    const temp = hmac(sha256, ck, ikm);
    const out1 = hmac(sha256, temp, new Uint8Array([1]));
    const out2 = hmac(sha256, temp, concatBytes(out1, new Uint8Array([2])));
    ck = out1;
    k = out2;
    n = 0;
  };
  const nonceBytes = (v: number) => {
    const buf = new Uint8Array(12);
    new DataView(buf.buffer).setUint32(4, v >>> 0, true);
    return buf;
  };

  mixHash(prologue);
  mixHash(staticPub);

  // Read Msg 1: <- e, es
  const re = msg1.subarray(0, 32);
  const enc1 = msg1.subarray(32);
  mixHash(re);
  mixKey(x25519.getSharedSecret(staticPriv, re));
  chacha20poly1305(k!, nonceBytes(n++), h).decrypt(enc1);
  mixHash(enc1);

  // Write Msg 2: -> e, ee
  const eph = x25519.keygen();
  mixHash(eph.publicKey);
  mixKey(x25519.getSharedSecret(eph.secretKey, re));
  const enc2 = chacha20poly1305(k!, nonceBytes(n++), h).encrypt(new Uint8Array(0));
  mixHash(enc2);

  // Split
  const temp = hmac(sha256, ck, new Uint8Array(0));
  const k1 = hmac(sha256, temp, new Uint8Array([1]));
  const k2 = hmac(sha256, temp, concatBytes(k1, new Uint8Array([2])));

  return {
    msg2: concatBytes(eph.publicKey, enc2),
    recvCipher: new NoiseCipherState(k1, 0),
    sendCipher: new NoiseCipherState(k2, 0),
  };
}

describe('relay/noise-nk', () => {
  it('matches exact deterministic Go flynn/noise NK handshake & transport golden vector', () => {
    // 黄金向量由真实 Go VerdorDaemon github.com/flynn/noise v1.1.0 直接生成（Prologue="verdor-relay-v1"）
    const respStaticPub = fromHex('7b4e909bbe7ffe44c465a220037d608ee35897d31ef972f07f74892cb0f73f13');
    const initEphPriv = fromHex('2222222222222222222222222222222222222222222222222222222222222222');
    const expectedMsg1 = fromHex(
      '0faa684ed28867b97f4a6a2dee5df8ce974e76b7018e3f22a1c4cf2678570f20a31faa95298c61da89dc06478fa65808',
    );
    const goMsg2 = fromHex(
      '7b0d47d93427f8311160781c7c733fd89f88970aef490d8aa0ee19a4cb8a1b148938f5459ca91c74180638c4cdf153c0',
    );
    const expectedC2sCipher = fromHex(
      '79b96838acd8b7ee0c357c2032b146a97d9386d3bc7945c4a2a800017af21aba62369b057f0f4598d846a797b8b5ff05798a2a38',
    );
    const goS2cCipher = fromHex(
      'd7fb52815bc3cea0267979ed122b8db540f792272439789e13e183f561f6401b34a668ba40bac78b6a932d75b4aa33473adfbc',
    );

    const initiator = new NoiseNKInitiator(respStaticPub, { ephemeralPrivateKey: initEphPriv });
    const msg1 = initiator.writeMessage1();
    expect(msg1.length).toBe(48);
    expect(toHex(msg1)).toBe(toHex(expectedMsg1));

    const { payload, sendCipher, recvCipher } = initiator.readMessage2(goMsg2);
    expect(payload.length).toBe(0);

    const c2sPlain = new TextEncoder().encode('hello from ts initiator to go daemon');
    const c2sCipher = sendCipher.encryptWithAd(new Uint8Array(0), c2sPlain);
    expect(toHex(c2sCipher)).toBe(toHex(expectedC2sCipher));

    const s2cPlain = recvCipher.decryptWithAd(new Uint8Array(0), goS2cCipher);
    expect(new TextDecoder().decode(s2cPlain)).toBe('hello back from go daemon responder');
  });

  it('validates remoteStaticPubKey length and rejects mismatched pubkey or tampered Msg 2', async () => {
    expect(() => new NoiseNKInitiator(new Uint8Array(31))).toThrow(RelayProtocolError);
    expect(() => new NoiseNKInitiator(new Uint8Array(33))).toThrow(RelayProtocolError);

    const server = x25519.keygen();
    const wrong = x25519.keygen();

    // 篡改 Msg 2 中任意 1 比特必须握手失败
    const initiator = new NoiseNKInitiator(server.publicKey);
    const msg1 = initiator.writeMessage1();
    const { msg2 } = runMockNoiseNKResponder(server.secretKey, server.publicKey, msg1);
    const tampered = new Uint8Array(msg2);
    tampered[tampered.length - 1] ^= 0x01;
    expect(() => initiator.readMessage2(tampered)).toThrow(RelayProtocolError);

    // 远端私钥与 Initiator 持有公钥不匹配时，Responder 无法通过 Msg 1 验签
    const badInit = new NoiseNKInitiator(wrong.publicKey);
    const badMsg1 = badInit.writeMessage1();
    expect(() => runMockNoiseNKResponder(server.secretKey, server.publicKey, badMsg1)).toThrow();
  });

  it('chunks payloads exceeding 65519 bytes and rejects 1-byte tampered transport ciphertext', async () => {
    const server = x25519.keygen();
    const [clientTransport, serverTransport] = createMemoryBinaryTransportPair();
    const sentFrameSizes: number[] = [];

    const inspectingClientTransport: BinaryTransport = {
      async sendFrame(frame) {
        sentFrameSizes.push(frame.length);
        return clientTransport.sendFrame(frame);
      },
      recvFrame: () => clientTransport.recvFrame(),
      close: (r) => clientTransport.close(r),
    };

    let serverSendCipher!: NoiseCipherState;
    let serverRecvCipher!: NoiseCipherState;

    const serverHandshake = (async () => {
      const msg1 = await serverTransport.recvFrame();
      expect(msg1).not.toBeNull();
      const res = runMockNoiseNKResponder(server.secretKey, server.publicKey, msg1!);
      serverSendCipher = res.sendCipher;
      serverRecvCipher = res.recvCipher;
      await serverTransport.sendFrame(res.msg2);
    })();

    const session = await NoiseNKInitiator.handshake(inspectingClientTransport, server.publicKey);
    await serverHandshake;

    // 200 KiB = 3 * 65519 + 8243 -> 除 Msg 1（48B）外应拆为 4 条密文帧
    const payload = new Uint8Array(200 * 1024);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 17 + 5) & 0xff;
    }
    await session.send(payload);
    expect(sentFrameSizes).toEqual([
      48,
      NOISE_MAX_PLAINTEXT_BYTES + NOISE_AEAD_TAG_BYTES,
      NOISE_MAX_PLAINTEXT_BYTES + NOISE_AEAD_TAG_BYTES,
      NOISE_MAX_PLAINTEXT_BYTES + NOISE_AEAD_TAG_BYTES,
      payload.length - 3 * NOISE_MAX_PLAINTEXT_BYTES + NOISE_AEAD_TAG_BYTES,
    ]);
    expect(session.getSendNonce()).toBe(4);

    // 服务端逐帧解密拼接应完全无损
    const recovered: Uint8Array[] = [];
    for (let i = 0; i < 4; i++) {
      const ct = await serverTransport.recvFrame();
      expect(ct).not.toBeNull();
      recovered.push(serverRecvCipher.decryptWithAd(new Uint8Array(0), ct!));
    }
    expect(concatBytes(...recovered)).toEqual(payload);

    // 服务端发回一条正常密文帧，客户端应成功解密
    const reply = new TextEncoder().encode('ok-from-responder');
    await serverTransport.sendFrame(serverSendCipher.encryptWithAd(new Uint8Array(0), reply));
    expect(await session.receive()).toEqual(reply);

    // 服务端发回一条被篡改 1 字节的密文帧，客户端必须立即抛出 NOISE_DECRYPT_FAILED 并关闭会话
    const forged = serverSendCipher.encryptWithAd(new Uint8Array(0), new Uint8Array([1, 2, 3, 4]));
    forged[0] ^= 0x80;
    await serverTransport.sendFrame(forged);

    await expect(session.receive()).rejects.toMatchObject({
      code: 'NOISE_DECRYPT_FAILED',
    });
    expect(session.closed).toBe(true);
  });

  it('rejects nonce >= 2^53 - 1 to prevent 64-bit counter precision loss or reuse', () => {
    const key = new Uint8Array(32).fill(0xab);
    const cs = new NoiseCipherState(key, NOISE_MAX_SAFE_NONCE - 1);
    const ct = cs.encryptWithAd(new Uint8Array(0), new Uint8Array([42]));
    expect(cs.getNonce()).toBe(NOISE_MAX_SAFE_NONCE);

    expect(() => cs.encryptWithAd(new Uint8Array(0), new Uint8Array([43]))).toThrow(
      expect.objectContaining({ code: 'NOISE_NONCE_OVERFLOW' }),
    );

    const dec = new NoiseCipherState(key, NOISE_MAX_SAFE_NONCE - 1);
    expect(dec.decryptWithAd(new Uint8Array(0), ct)).toEqual(new Uint8Array([42]));
    expect(() => dec.decryptWithAd(new Uint8Array(0), ct)).toThrow(
      expect.objectContaining({ code: 'NOISE_NONCE_OVERFLOW' }),
    );
  });

  it('rejects inbound Noise frames > 65535 bytes or < 16 bytes before decrypting and closes session (P1.8)', async () => {
    const key = new Uint8Array(32).fill(0xcd);
    const cipher = new NoiseCipherState(key, 0);
    expect(() =>
      cipher.decryptWithAd(new Uint8Array(0), new Uint8Array(NOISE_MAX_CIPHERTEXT_BYTES + 1)),
    ).toThrow(expect.objectContaining({ code: 'NOISE_DECRYPT_FAILED' }));
    expect(() =>
      cipher.decryptWithAd(new Uint8Array(0), new Uint8Array(NOISE_AEAD_TAG_BYTES - 1)),
    ).toThrow(expect.objectContaining({ code: 'NOISE_DECRYPT_FAILED' }));
    expect(cipher.getNonce()).toBe(0);

    // 真实会话收到 > 65535 字节超大帧时，必须立即关闭会话并拒绝
    const server = x25519.keygen();
    const [clientTransport, serverTransport] = createMemoryBinaryTransportPair();
    const serverHandshake = (async () => {
      const msg1 = await serverTransport.recvFrame();
      const res = runMockNoiseNKResponder(server.secretKey, server.publicKey, msg1!);
      await serverTransport.sendFrame(res.msg2);
    })();
    const session = await NoiseNKInitiator.handshake(clientTransport, server.publicKey);
    await serverHandshake;

    await serverTransport.sendFrame(new Uint8Array(NOISE_MAX_CIPHERTEXT_BYTES + 1));
    await expect(session.receive()).rejects.toMatchObject({ code: 'NOISE_DECRYPT_FAILED' });
    expect(session.closed).toBe(true);
    expect(session.getRecvNonce()).toBe(0);
  });
});
