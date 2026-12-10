/**
 * `[Shared]` 幽篁零知识中继（VerdorHub E2EE Relay）跨运行时纯 TypeScript 加密与多路复用底座总入口。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格保持零 Node、零 Electron、零 DOM 专有依赖，
 * 仅依赖 ECMAScript 标准类型与审计级 `@noble/{curves,ciphers,hashes}` 原语，供 Electron 主进程
 * 与纯静态 Web SPA 共用同一套与 Go `VerdorDaemon`（`flynn/noise` + `hashicorp/yamux`）及
 * Rust `VerdorCLI`（`snow` + `yamux`）100% 字节级一致的端到端加密隧道实现。
 * 对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`。
 *
 * ## 核心能力分组
 *
 * - **TOFU 公钥钉扎（`./tofu`）**：{@link formatPubKeyFingerprint}、{@link normalizePubKeyFingerprint}、
 *   {@link normalizeHubUrl}、{@link verifyTofuPubKey}、{@link PubKeyMismatchError}、{@link bytesToBase64}、
 *   {@link base64ToBytes}；
 * - **Noise NK 端到端加密（`./noise-nk`）**：{@link NoiseNKInitiator}、{@link NoiseNKSession}、
 *   {@link NoiseCipherState}、{@link NOISE_PROTOCOL_NAME}、{@link NOISE_RELAY_PROLOGUE}、
 *   {@link NOISE_MAX_PLAINTEXT_BYTES}；
 * - **Yamux v0 多路复用（`./yamux`）**：{@link YamuxClient}、{@link YamuxStream}、
 *   {@link encodeYamuxHeader}、{@link decodeYamuxHeader}、{@link YamuxFrameType}、{@link YamuxFlag}、
 *   {@link YamuxGoAwayCode}；
 * - **共享协议类型与错误（`./types`）**：{@link BinaryTransport}、{@link ByteStream}、{@link TofuStore}、
 *   {@link KnownDaemonRecord}、{@link RelayProtocolError}；
 * - **一次性配对链接解析（`./pairing`）**：{@link parseHubPairingInput}、
 *   {@link HUB_PAIRING_CODE_PREFIX}、{@link ParsedHubPairingInput}。
 *
 * ## 生命周期与资源清理
 *
 * 1. 先执行 {@link verifyTofuPubKey} 完成 32 字节静态公钥校验，遇 {@link PubKeyMismatchError} 立即阻断；
 * 2. 通过 {@link NoiseNKInitiator.handshake} 在 {@link BinaryTransport} 上完成严格 2 步握手并获得 {@link NoiseNKSession}；
 * 3. 在加密会话之上创建 {@link YamuxClient} 并按需调用 `openStream()` 复用多条双向逻辑流；
 * 4. 断开或切出工作台时必须调用 `yamux.close()`（内部自动发送 `GoAway`、清理保活定时器并销毁底层 Noise 会话密钥）。
 *
 * @packageDocumentation
 */

export {
  RelayProtocolError,
  type BinaryTransport,
  type ByteStream,
  type KnownDaemonRecord,
  type NoiseNKHandshakeOptions,
  type RelayProtocolErrorCode,
  type TofuStore,
  type TofuVerificationResult,
  type YamuxClientOptions,
} from './types';

export {
  HUB_PAIRING_CODE_PREFIX,
  parseHubPairingInput,
  type ParsedHubPairingInput,
} from './pairing';

export {
  CURVE25519_PUBKEY_BYTES,
  PubKeyMismatchError,
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  constantTimeBytesEqual,
  formatPubKeyFingerprint,
  normalizeHubUrl,
  normalizePubKeyFingerprint,
  verifyTofuPubKey,
  type PubKeyMismatchErrorParams,
} from './tofu';

export {
  NOISE_AEAD_TAG_BYTES,
  NOISE_MAX_CIPHERTEXT_BYTES,
  NOISE_MAX_PLAINTEXT_BYTES,
  NOISE_MAX_SAFE_NONCE,
  NOISE_PROTOCOL_NAME,
  NOISE_RELAY_PROLOGUE,
  NOISE_STATIC_KEY_BYTES,
  NoiseCipherState,
  NoiseNKInitiator,
  NoiseNKSession,
  type NoiseNKHandshakeResult,
} from './noise-nk';

export {
  YAMUX_DEFAULT_KEEPALIVE_INTERVAL_MS,
  YAMUX_DEFAULT_KEEPALIVE_TIMEOUT_MS,
  YAMUX_DEFAULT_MAX_FRAME_DATA_BYTES,
  YAMUX_DEFAULT_MAX_STREAM_WINDOW,
  YAMUX_HEADER_SIZE,
  YAMUX_INITIAL_STREAM_WINDOW,
  YAMUX_VERSION,
  YamuxClient,
  YamuxFlag,
  YamuxFrameType,
  YamuxGoAwayCode,
  YamuxStream,
  decodeYamuxHeader,
  encodeYamuxHeader,
  type YamuxFrameTypeValue,
  type YamuxGoAwayCodeValue,
  type YamuxHeader,
} from './yamux';
