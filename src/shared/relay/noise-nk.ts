/**
 * 严格遵循 Noise Protocol Framework Rev 34 实现 `Noise_NK_25519_ChaChaPoly_SHA256` 发起方与加密会话。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，对应设计见 `design/0004` 与 `design/0033`，与 `VerdorDaemon`
 * （Go `github.com/flynn/noise`）及 `VerdorCLI`（Rust `snow`）保持 100% 字节级互通：
 * - 固定协议名：`Noise_NK_25519_ChaChaPoly_SHA256`（32 字节）；
 * - 固定 Prologue：`verdor-relay-v1`（15 字节 UTF-8）；
 * - 握手严格 2 条 WebSocket Binary 帧（无额外长度前缀）：Msg 1（`-> e, es`，48 字节）与
 *   Msg 2（`<- e, ee`，48 字节）；
 * - 传输阶段单帧明文上限 `65519` 字节（+ 16 字节 Poly1305 TAG = `65535` 字节），每帧严格 1:1 映射
 *   单条 WebSocket Binary 帧；
 * - 64 位小端 Nonce 严格单调递增，达到安全上限 `2^53 - 1` 时拒绝继续加解密以防溢出与回绕；
 * - 握手结束后立即清零临时私钥与中间链密钥。
 */

import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import {
  RelayProtocolError,
  type BinaryTransport,
  type ByteStream,
  type NoiseNKHandshakeOptions,
} from './types';

// ==============================
// 导出冻结协议常量与核心状态机
// ==============================

/** 冻结的 Noise 协议套件全称（Go / Rust / TS 三端一致）。 */
export const NOISE_PROTOCOL_NAME = 'Noise_NK_25519_ChaChaPoly_SHA256';

/** 冻结的 Noise 握手前导字符串（Prologue）。 */
export const NOISE_RELAY_PROLOGUE = 'verdor-relay-v1';

/** X25519 静态与临时密钥固定字节长度（32 字节）。 */
export const NOISE_STATIC_KEY_BYTES = 32;

/** ChaCha20-Poly1305 认证标签长度（16 字节）。 */
export const NOISE_AEAD_TAG_BYTES = 16;

/** 单条 Noise 密文帧允许的最大字节长度（65535 字节）。 */
export const NOISE_MAX_CIPHERTEXT_BYTES = 65_535;

/** 传输阶段单条 Binary 帧承载的最大明文长度（`65535 - 16 = 65519` 字节）。 */
export const NOISE_MAX_PLAINTEXT_BYTES = NOISE_MAX_CIPHERTEXT_BYTES - NOISE_AEAD_TAG_BYTES;

/** JavaScript 安全整数上限（`2^53 - 1`），Nonce 达到或超过该值时强制拒绝以防精度丢失与重用。 */
export const NOISE_MAX_SAFE_NONCE = Number.MAX_SAFE_INTEGER;

/**
 * 单向 Noise 传输密码态（`CipherState`），管理 32 字节对称密钥与严格单调递增的 64 位小端 Nonce。
 *
 * @remarks
 * 仅在底层加解密成功完成后递增 Nonce；调用 {@link destroy} 后立即覆写内存密钥并禁止后续使用。
 */
export class NoiseCipherState {
  private readonly key: Uint8Array;
  private nonce = 0;
  private destroyed = false;

  constructor(key32: Uint8Array, initialNonce = 0) {
    if (key32.length !== NOISE_STATIC_KEY_BYTES) {
      throw new RelayProtocolError(
        'INVALID_ARGUMENT',
        `Noise 对称密钥长度必须为 ${NOISE_STATIC_KEY_BYTES} 字节`,
      );
    }
    if (!Number.isSafeInteger(initialNonce) || initialNonce < 0) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'Noise 初始 Nonce 必须为非负安全整数');
    }
    this.key = new Uint8Array(key32);
    this.nonce = initialNonce;
  }

  /**
   * 返回当前尚未使用的下一条消息 Nonce 值。
   */
  getNonce(): number {
    return this.nonce;
  }

  /**
   * 使用当前 Nonce 与关联数据 `ad` 对明文执行 ChaCha20-Poly1305 认证加密，随后递增 Nonce。
   *
   * @param ad - 关联认证数据（传输阶段为空字节数组）
   * @param plaintext - 待加密明文
   * @returns 密文与末尾 16 字节 Poly1305 标签
   * @throws {@link RelayProtocolError} 当密钥已销毁或 Nonce 达到 `2^53 - 1` 上限时抛出
   */
  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    this.assertUsable();
    const nonceBytes = encodeNoiseNonce(this.nonce);
    const ciphertext = chacha20poly1305(this.key, nonceBytes, ad).encrypt(plaintext);
    this.nonce += 1;
    return ciphertext;
  }

  /**
   * 使用当前 Nonce 与关联数据 `ad` 校验并解密 ChaCha20-Poly1305 密文，验签通过后递增 Nonce。
   *
   * @param ad - 关联认证数据（传输阶段为空字节数组）
   * @param ciphertext - 含末尾 16 字节 Poly1305 标签的密文帧
   * @returns 解密后的明文字节
   * @throws {@link RelayProtocolError} 当密钥已销毁、Nonce 溢出、帧过短或 Poly1305 验签失败时抛出
   */
  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    this.assertUsable();
    if (
      ciphertext.byteLength < NOISE_AEAD_TAG_BYTES ||
      ciphertext.byteLength > NOISE_MAX_CIPHERTEXT_BYTES
    ) {
      throw new RelayProtocolError(
        'NOISE_DECRYPT_FAILED',
        `Noise 密文帧长度非法（${ciphertext.byteLength} 字节，允许范围 [${NOISE_AEAD_TAG_BYTES}, ${NOISE_MAX_CIPHERTEXT_BYTES}] 字节）`,
      );
    }
    const nonceBytes = encodeNoiseNonce(this.nonce);
    let plaintext: Uint8Array;
    try {
      plaintext = chacha20poly1305(this.key, nonceBytes, ad).decrypt(ciphertext);
    } catch (cause) {
      throw new RelayProtocolError('NOISE_DECRYPT_FAILED', 'Noise AEAD 密文认证或解密失败', {
        cause,
      });
    }
    this.nonce += 1;
    return plaintext;
  }

  /**
   * 覆写清零内部 32 字节密钥材料并使本密码态失效。
   */
  destroy(): void {
    this.key.fill(0);
    this.destroyed = true;
  }

  private assertUsable(): void {
    if (this.destroyed) {
      throw new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 密码态已销毁，禁止继续加解密');
    }
    if (this.nonce >= NOISE_MAX_SAFE_NONCE) {
      throw new RelayProtocolError(
        'NOISE_NONCE_OVERFLOW',
        'Noise Nonce 已达到 2^53 - 1 安全上限，必须重新握手建立新会话',
      );
    }
  }
}

/**
 * {@link NoiseNKInitiator.readMessage2} 完成握手并切分双向传输态后的返回结果。
 */
export interface NoiseNKHandshakeResult {
  /** Msg 2 中携带的解密后握手载荷（幽篁协议下为空数组）。 */
  payload: Uint8Array;
  /** Initiator → Responder 方向发送加密态（对应 Noise `Split()` 的 `cs1`）。 */
  sendCipher: NoiseCipherState;
  /** Responder → Initiator 方向接收解密态（对应 Noise `Split()` 的 `cs2`）。 */
  recvCipher: NoiseCipherState;
  /** 握手终态摘要 `h`（32 字节），可用于通道绑定诊断。 */
  handshakeHash: Uint8Array;
}

/**
 * `Noise_NK_25519_ChaChaPoly_SHA256` 发起方（Initiator）状态机。
 *
 * @remarks
 * 支持两种使用方式：
 * 1. 直接调用静态方法 {@link NoiseNKInitiator.handshake} 在 {@link BinaryTransport} 上完成完整 2 步握手，
 *    返回可直接传输的 {@link NoiseNKSession}；
 * 2. 手动按序调用 {@link writeMessage1} 与 {@link readMessage2}，便于密码学向量测试与自定义帧驱动。
 */
export class NoiseNKInitiator {
  private readonly remoteStaticPubKey: Uint8Array;
  private readonly injectedEphemeralPrivKey?: Uint8Array;
  private ck: Uint8Array;
  private h: Uint8Array;
  private k: Uint8Array | null = null;
  private n = 0;
  private ephemeralPrivKey: Uint8Array | null = null;
  private step: 'init' | 'awaiting_msg2' | 'completed' = 'init';

  /**
   * 初始化 Noise NK Initiator 对称状态并混入协议名、Prologue 与远端静态公钥（`<- s`）。
   *
   * @param remoteStaticPubKey - 目标守护进程的 32 字节 Curve25519 静态公钥
   * @param options - 可选 Prologue 与测试专用临时私钥
   * @throws {@link RelayProtocolError} 当远端公钥或注入临时私钥长度不等于 32 字节时抛出
   */
  constructor(remoteStaticPubKey: Uint8Array, options?: NoiseNKHandshakeOptions) {
    if (remoteStaticPubKey.length !== NOISE_STATIC_KEY_BYTES) {
      throw new RelayProtocolError(
        'INVALID_PUBKEY_LENGTH',
        `Noise NK 远端静态公钥长度必须为 ${NOISE_STATIC_KEY_BYTES} 字节，实际收到 ${remoteStaticPubKey.length} 字节`,
      );
    }
    if (
      options?.ephemeralPrivateKey &&
      options.ephemeralPrivateKey.length !== NOISE_STATIC_KEY_BYTES
    ) {
      throw new RelayProtocolError(
        'INVALID_ARGUMENT',
        `Noise NK 临时私钥长度必须为 ${NOISE_STATIC_KEY_BYTES} 字节`,
      );
    }

    this.remoteStaticPubKey = new Uint8Array(remoteStaticPubKey);
    if (options?.ephemeralPrivateKey) {
      this.injectedEphemeralPrivKey = new Uint8Array(options.ephemeralPrivateKey);
    }

    // 1. InitializeSymmetric("Noise_NK_25519_ChaChaPoly_SHA256")
    const protoBytes = UTF8_ENCODER.encode(NOISE_PROTOCOL_NAME);
    if (protoBytes.length <= 32) {
      this.h = new Uint8Array(32);
      this.h.set(protoBytes);
    } else {
      this.h = sha256(protoBytes);
    }
    this.ck = new Uint8Array(this.h);

    // 2. MixHash(prologue)
    const prologue = options?.prologue ?? DEFAULT_PROLOGUE_BYTES;
    this.mixHash(prologue);

    // 3. NK 预消息（<- s）：Initiator 预先混入 Responder 静态公钥 rs
    this.mixHash(this.remoteStaticPubKey);
  }

  /**
   * 在指定 {@link BinaryTransport} 上以 Initiator 角色完成严格 2 步 Noise NK 握手并返回加密会话。
   *
   * @param transport - 承载 1:1 WebSocket Binary 帧的底层传输实现
   * @param remoteStaticPubKey - 目标守护进程的 32 字节 Curve25519 静态公钥
   * @param options - 可选握手参数
   * @returns 完成密钥协商并切分双向密码态后的 {@link NoiseNKSession}
   * @throws {@link RelayProtocolError} 当对端提前断开、公钥不匹配或 Msg 2 验签失败时抛出
   */
  static async handshake(
    transport: BinaryTransport,
    remoteStaticPubKey: Uint8Array,
    options?: NoiseNKHandshakeOptions,
  ): Promise<NoiseNKSession> {
    const initiator = new NoiseNKInitiator(remoteStaticPubKey, options);
    try {
      const msg1 = initiator.writeMessage1();
      await transport.sendFrame(msg1);

      const msg2 = await transport.recvFrame();
      if (msg2 === null) {
        throw new RelayProtocolError(
          'NOISE_HANDSHAKE_FAILED',
          '中继连接在 Noise NK 握手完成前已关闭',
        );
      }
      const { sendCipher, recvCipher, handshakeHash } = initiator.readMessage2(msg2);
      return new NoiseNKSession(transport, sendCipher, recvCipher, handshakeHash);
    } catch (err) {
      initiator.wipeSecrets();
      if (err instanceof RelayProtocolError) {
        throw err;
      }
      throw new RelayProtocolError(
        'NOISE_HANDSHAKE_FAILED',
        `Noise NK 握手失败：${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
  }

  /**
   * 构造握手消息 1（`-> e, es`）。
   *
   * @param payload - 可选握手载荷（幽篁协议固定为空）
   * @returns 待通过单条 Binary 帧发送的消息 1（空载荷时固定为 48 字节）
   * @throws {@link RelayProtocolError} 当状态机顺序错误、载荷超长或 DH 结果为全零低阶点时抛出
   */
  writeMessage1(payload: Uint8Array = EMPTY_BYTES): Uint8Array {
    if (this.step !== 'init') {
      throw new RelayProtocolError('NOISE_HANDSHAKE_FAILED', 'Noise NK 握手状态错误：重复构造 Msg 1');
    }
    if (payload.length + NOISE_STATIC_KEY_BYTES + NOISE_AEAD_TAG_BYTES > NOISE_MAX_CIPHERTEXT_BYTES) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'Noise NK Msg 1 载荷超出最大帧长限制');
    }

    let ephemeralPriv: Uint8Array;
    let ephemeralPub: Uint8Array;
    if (this.injectedEphemeralPrivKey) {
      ephemeralPriv = new Uint8Array(this.injectedEphemeralPrivKey);
      this.injectedEphemeralPrivKey.fill(0);
      ephemeralPub = x25519.getPublicKey(ephemeralPriv);
    } else {
      const generated = x25519.keygen();
      ephemeralPriv = generated.secretKey;
      ephemeralPub = generated.publicKey;
    }
    this.ephemeralPrivKey = ephemeralPriv;

    // token e: 输出并混入临时公钥
    this.mixHash(ephemeralPub);

    // token es: DH(e, rs)
    const dhEs = computeX25519SharedSecret(ephemeralPriv, this.remoteStaticPubKey);
    try {
      this.mixKey(dhEs);
    } finally {
      dhEs.fill(0);
    }

    const encryptedPayload = this.encryptAndHash(payload);
    this.step = 'awaiting_msg2';
    return concatBytes(ephemeralPub, encryptedPayload);
  }

  /**
   * 校验并处理对端发来的握手消息 2（`<- e, ee`），销毁临时私钥并切分双向传输密码态。
   *
   * @param message - 对端单条 Binary 帧载荷（空载荷时为 48 字节）
   * @returns 双向 {@link NoiseCipherState} 与终态握手摘要
   * @throws {@link RelayProtocolError} 当帧长不足、DH 结果非法或 AEAD 验签失败时抛出
   */
  readMessage2(message: Uint8Array): NoiseNKHandshakeResult {
    if (this.step !== 'awaiting_msg2' || !this.ephemeralPrivKey) {
      throw new RelayProtocolError('NOISE_HANDSHAKE_FAILED', 'Noise NK 握手状态错误：尚未发送 Msg 1');
    }
    if (
      message.byteLength < NOISE_STATIC_KEY_BYTES + NOISE_AEAD_TAG_BYTES ||
      message.byteLength > NOISE_MAX_CIPHERTEXT_BYTES
    ) {
      this.wipeSecrets();
      throw new RelayProtocolError(
        'NOISE_HANDSHAKE_FAILED',
        `Noise NK Msg 2 长度非法（${message.byteLength} 字节，允许范围 [${NOISE_STATIC_KEY_BYTES + NOISE_AEAD_TAG_BYTES}, ${NOISE_MAX_CIPHERTEXT_BYTES}] 字节）`,
      );
    }

    try {
      // token e: 读取并混入对端临时公钥 re
      const remoteEphemeralPub = message.subarray(0, NOISE_STATIC_KEY_BYTES);
      const encryptedPayload = message.subarray(NOISE_STATIC_KEY_BYTES);
      this.mixHash(remoteEphemeralPub);

      // token ee: DH(e, re)
      const dhEe = computeX25519SharedSecret(this.ephemeralPrivKey, remoteEphemeralPub);
      try {
        this.mixKey(dhEe);
      } finally {
        dhEe.fill(0);
      }

      const payload = this.decryptAndHash(encryptedPayload);

      // Split(): 派生 cs1 (Initiator->Responder) 与 cs2 (Responder->Initiator)
      const [k1, k2] = noiseHkdf2(this.ck, EMPTY_BYTES);
      const sendCipher = new NoiseCipherState(k1, 0);
      const recvCipher = new NoiseCipherState(k2, 0);
      k1.fill(0);
      k2.fill(0);

      const handshakeHash = new Uint8Array(this.h);
      this.step = 'completed';
      return {
        payload,
        sendCipher,
        recvCipher,
        handshakeHash,
      };
    } finally {
      // 无论成功或失败均立即销毁临时私钥与中间密钥材料
      this.wipeSecrets();
    }
  }

  /**
   * 立即清零临时私钥、链密钥与临时加密密钥。
   */
  wipeSecrets(): void {
    if (this.ephemeralPrivKey) {
      this.ephemeralPrivKey.fill(0);
      this.ephemeralPrivKey = null;
    }
    if (this.injectedEphemeralPrivKey) {
      this.injectedEphemeralPrivKey.fill(0);
    }
    if (this.k) {
      this.k.fill(0);
      this.k = null;
    }
    this.ck.fill(0);
  }

  private mixHash(data: Uint8Array): void {
    this.h = sha256(concatBytes(this.h, data));
  }

  private mixKey(inputKeyMaterial: Uint8Array): void {
    const [nextCk, nextK] = noiseHkdf2(this.ck, inputKeyMaterial);
    this.ck.fill(0);
    if (this.k) {
      this.k.fill(0);
    }
    this.ck = nextCk;
    this.k = nextK;
    this.n = 0;
  }

  private encryptAndHash(plaintext: Uint8Array): Uint8Array {
    if (!this.k) {
      this.mixHash(plaintext);
      return new Uint8Array(plaintext);
    }
    const nonceBytes = encodeNoiseNonce(this.n);
    const ciphertext = chacha20poly1305(this.k, nonceBytes, this.h).encrypt(plaintext);
    this.n += 1;
    this.mixHash(ciphertext);
    return ciphertext;
  }

  private decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    if (!this.k) {
      this.mixHash(ciphertext);
      return new Uint8Array(ciphertext);
    }
    const nonceBytes = encodeNoiseNonce(this.n);
    let plaintext: Uint8Array;
    try {
      plaintext = chacha20poly1305(this.k, nonceBytes, this.h).decrypt(ciphertext);
    } catch (cause) {
      throw new RelayProtocolError(
        'NOISE_HANDSHAKE_FAILED',
        'Noise NK 握手 Msg 2 验签失败（对端静态公钥或 Prologue 不匹配）',
        { cause },
      );
    }
    this.n += 1;
    this.mixHash(ciphertext);
    return plaintext;
  }
}

/**
 * 已完成 Noise NK 握手的双向端到端加密传输会话，同时提供帧接口与 {@link ByteStream} 字节流接口。
 *
 * @remarks
 * - 写入侧按 {@link NOISE_MAX_PLAINTEXT_BYTES}（`65519` 字节）分片并串行化加密与发送，确保
 *   出站 Nonce 与 WebSocket Binary 帧顺序严格一致；若加密后底层发送失败，会立即关闭会话杜绝 Nonce 失步；
 * - 读取侧按单条 Binary 帧解密，遇 AEAD 验签失败立即关闭会话并拒绝调用；
 * - 调用 {@link close} 后立即清零收发密钥并关闭底层 {@link BinaryTransport}。
 */
export class NoiseNKSession implements ByteStream {
  /** 32 字节 Noise 握手终态摘要 `h`。 */
  readonly handshakeHash: Uint8Array;

  private readonly transport: BinaryTransport;
  private readonly sendCipher: NoiseCipherState;
  private readonly recvCipher: NoiseCipherState;
  private sendChain: Promise<void> = Promise.resolve();
  private recvChain: Promise<void> = Promise.resolve();
  private isClosed = false;

  constructor(
    transport: BinaryTransport,
    sendCipher: NoiseCipherState,
    recvCipher: NoiseCipherState,
    handshakeHash: Uint8Array,
  ) {
    this.transport = transport;
    this.sendCipher = sendCipher;
    this.recvCipher = recvCipher;
    this.handshakeHash = new Uint8Array(handshakeHash);
  }

  /** 返回当前加密会话是否已关闭。 */
  get closed(): boolean {
    return this.isClosed;
  }

  /** 返回当前发送侧已消耗的 Nonce 计数（主要用于诊断与测试校验）。 */
  getSendNonce(): number {
    return this.sendCipher.getNonce();
  }

  /** 返回当前接收侧已消耗的 Nonce 计数（主要用于诊断与测试校验）。 */
  getRecvNonce(): number {
    return this.recvCipher.getNonce();
  }

  /**
   * 将明文按上限 `65519` 字节分片加密并逐帧通过底层 {@link BinaryTransport} 发送。
   *
   * @param data - 待发送的明文字节序列
   * @throws {@link RelayProtocolError} 当会话已关闭、Nonce 溢出或底层传输发送失败时抛出
   */
  send(data: Uint8Array): Promise<void> {
    if (this.isClosed) {
      return Promise.reject(new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 加密会话已关闭'));
    }
    if (data.length === 0) {
      return Promise.resolve();
    }

    const snapshot = new Uint8Array(data);
    const task = this.sendChain.then(async () => {
      if (this.isClosed) {
        throw new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 加密会话已关闭');
      }

      for (let offset = 0; offset < snapshot.length; offset += NOISE_MAX_PLAINTEXT_BYTES) {
        if (this.isClosed) {
          throw new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 加密会话已关闭');
        }
        const end = Math.min(offset + NOISE_MAX_PLAINTEXT_BYTES, snapshot.length);
        const chunk = snapshot.subarray(offset, end);

        let ciphertext: Uint8Array;
        try {
          ciphertext = this.sendCipher.encryptWithAd(EMPTY_BYTES, chunk);
        } catch (err) {
          await this.close('encrypt_failed');
          throw err;
        }

        try {
          await this.transport.sendFrame(ciphertext);
        } catch (err) {
          // 加密已推进本地发送 Nonce，底层发送失败必须立即关闭会话防止后续帧 Nonce 失步。
          await this.close('send_failed');
          throw err;
        }
      }
    });

    this.sendChain = task.catch(() => undefined);
    return task;
  }

  /**
   * 读取并解密下一条非空明文帧；当对端正常关闭底层连接时返回 `null`。
   *
   * @returns 解密后的明文字节，或 EOF 时的 `null`
   * @throws {@link RelayProtocolError} 当会话已关闭、密文被篡改或 Nonce 溢出时抛出
   */
  receive(): Promise<Uint8Array | null> {
    if (this.isClosed) {
      return Promise.reject(new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 加密会话已关闭'));
    }

    const task = this.recvChain.then(async (): Promise<Uint8Array | null> => {
      while (true) {
        if (this.isClosed) {
          throw new RelayProtocolError('NOISE_SESSION_CLOSED', 'Noise 加密会话已关闭');
        }
        const frame = await this.transport.recvFrame();
        if (frame === null) {
          await this.close('remote_eof');
          return null;
        }
        if (
          frame.byteLength < NOISE_AEAD_TAG_BYTES ||
          frame.byteLength > NOISE_MAX_CIPHERTEXT_BYTES
        ) {
          const sizeErr = new RelayProtocolError(
            'NOISE_DECRYPT_FAILED',
            `Noise 入站密文帧长度非法（${frame.byteLength} 字节，允许范围 [${NOISE_AEAD_TAG_BYTES}, ${NOISE_MAX_CIPHERTEXT_BYTES}] 字节）`,
          );
          await this.close('invalid_frame_length');
          throw sizeErr;
        }
        let plaintext: Uint8Array;
        try {
          plaintext = this.recvCipher.decryptWithAd(EMPTY_BYTES, frame);
        } catch (err) {
          await this.close('decrypt_failed');
          throw err;
        }
        if (plaintext.length > 0) {
          return plaintext;
        }
      }
    });

    this.recvChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  /** {@link ByteStream.write} 适配方法，直接委托至 {@link send}。 */
  write(data: Uint8Array): Promise<void> {
    return this.send(data);
  }

  /** {@link ByteStream.read} 适配方法，直接委托至 {@link receive}。 */
  read(): Promise<Uint8Array | null> {
    return this.receive();
  }

  /**
   * 幂等关闭加密会话，销毁双向对称密钥并关闭底层传输。
   *
   * @param reason - 可选关闭原因
   */
  async close(reason?: string): Promise<void> {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.sendCipher.destroy();
    this.recvCipher.destroy();
    await this.transport.close(reason);
  }
}

// ==============================
// 私有 Noise 密码学原语辅助
// ==============================

const UTF8_ENCODER = new TextEncoder();
const DEFAULT_PROLOGUE_BYTES = UTF8_ENCODER.encode(NOISE_RELAY_PROLOGUE);
const EMPTY_BYTES = new Uint8Array(0);
const HKDF_BYTE_1 = new Uint8Array([0x01]);
const HKDF_BYTE_2 = new Uint8Array([0x02]);

function encodeNoiseNonce(nonce: number): Uint8Array {
  const buf = new Uint8Array(12);
  const view = new DataView(buf.buffer);
  const low = nonce >>> 0;
  const high = Math.floor(nonce / 0x100000000) >>> 0;
  // Noise ChaChaPoly Nonce 规范：前 4 字节为 0，后 8 字节为 64 位无符号小端整数。
  view.setUint32(4, low, true);
  view.setUint32(8, high, true);
  return buf;
}

function noiseHkdf2(chainingKey: Uint8Array, inputKeyMaterial: Uint8Array): [Uint8Array, Uint8Array] {
  const tempKey = hmac(sha256, chainingKey, inputKeyMaterial);
  const output1 = hmac(sha256, tempKey, HKDF_BYTE_1);
  const output2 = hmac(sha256, tempKey, concatBytes(output1, HKDF_BYTE_2));
  tempKey.fill(0);
  return [output1, output2];
}

function computeX25519SharedSecret(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(privateKey, publicKey);
  } catch (cause) {
    throw new RelayProtocolError('NOISE_INVALID_DH', 'X25519 密钥交换计算失败', { cause });
  }
  let nonZero = 0;
  for (let i = 0; i < shared.length; i++) {
    nonZero |= shared[i];
  }
  if (nonZero === 0) {
    throw new RelayProtocolError('NOISE_INVALID_DH', 'X25519 密钥交换结果为全零低阶点，已拒绝');
  }
  return shared;
}
