/**
 * 零知识中继底层共享协议类型、传输抽象与结构化错误定义。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅依赖 ECMAScript 标准类型（如 `Uint8Array`），
 * 严禁引入 Node、Electron 或 DOM 专有 API，以便同时在 Electron 主进程与纯静态 Web SPA 中复用。
 */

// ==============================
// 导出传输抽象与协议配置类型
// ==============================

/**
 * 面向帧的双向二进制传输接口，用于承载 Noise NK 1:1 WebSocket Binary 帧。
 *
 * @remarks
 * Electron 主进程（`ws`）与浏览器（原生 `WebSocket`）各自实现本接口，
 * 屏蔽底层宿主差异；每条发送/接收的 `Uint8Array` 严格对应单条 WebSocket Binary 消息，
 * 不含额外长度前缀。
 */
export interface BinaryTransport {
  /**
   * 发送单条二进制帧。
   *
   * @param frame - 待发送的二进制帧字节
   */
  sendFrame(frame: Uint8Array): Promise<void>;

  /**
   * 接收下一条二进制帧；当对端正常关闭连接时返回 `null`。
   *
   * @returns 接收到的二进制帧字节，或连接已正常关闭时的 `null`
   */
  recvFrame(): Promise<Uint8Array | null>;

  /**
   * 幂等关闭底层传输连接，并立即唤醒所有阻塞中的收发调用。
   *
   * @param reason - 可选的诊断关闭原因（严禁包含密钥或票据）
   */
  close(reason?: string): Promise<void> | void;
}

/**
 * 面向字节流的双向通道接口，用于连接 Noise 加密隧道与 Yamux 多路复用会话。
 */
export interface ByteStream {
  /**
   * 读取下一批明文字节；当通道正常关闭时返回 `null`。
   *
   * @returns 读取到的字节片段，或 EOF 时的 `null`
   */
  read(): Promise<Uint8Array | null>;

  /**
   * 将明文字节写入底层通道。
   *
   * @param data - 待写入的字节序列
   */
  write(data: Uint8Array): Promise<void>;

  /**
   * 幂等关闭底层字节流通道。
   *
   * @param reason - 可选的关闭原因
   */
  close(reason?: string): Promise<void> | void;
}

/**
 * 本地 TOFU 信任库中单条已钉扎守护进程静态公钥记录。
 */
export interface KnownDaemonRecord {
  /** 归一化后的 VerdorHub 服务基础地址（如 `https://hub.example.com`）。 */
  hubUrl: string;
  /** 目标守护进程节点唯一标识（`daemon_id`）。 */
  daemonId: string;
  /** 标准 Base64 编码的 32 字节 Curve25519 静态公钥。 */
  pubKeyB64: string;
  /** 8 位人类可读公钥短指纹（格式 `XXXX-XXXX`）。 */
  fingerprint: string;
  /** 首次静默钉扎时的 Unix 毫秒时间戳。 */
  firstSeenMs: number;
  /** 最近一次校验通过时的 Unix 毫秒时间戳。 */
  lastVerifiedMs: number;
}

/**
 * 跨运行时 TOFU 公钥信任库存储抽象（Electron `0600` JSON 文件 / Web IndexedDB / 内存测试桩）。
 */
export interface TofuStore {
  /**
   * 按归一化后的 `(hubUrl, daemonId)` 读取既有信任记录。
   *
   * @param hubUrl - 归一化后的 VerdorHub 基础地址
   * @param daemonId - 目标守护进程节点 ID
   * @returns 已记录条目，不存在时返回 `null`
   */
  get(
    hubUrl: string,
    daemonId: string,
  ): Promise<KnownDaemonRecord | null> | KnownDaemonRecord | null;

  /**
   * 写入或更新信任记录。
   *
   * @param record - 待持久化的守护进程公钥信任记录
   */
  set(record: KnownDaemonRecord): Promise<void> | void;

  /**
   * 可选：从本地信任库移除指定节点记录（用于用户核对重装后主动重新信任）。
   *
   * @param hubUrl - 归一化后的 VerdorHub 基础地址
   * @param daemonId - 目标守护进程节点 ID
   * @returns 是否找到并移除了既有条目
   */
  delete?(hubUrl: string, daemonId: string): Promise<boolean | void> | boolean | void;

  /**
   * 可选：在单一原子事务或文件锁内完成 TOFU 首次钉扎或既有公钥核验，消除 get-then-set 竞态窗口。
   *
   * @param hubUrl - 归一化后的 VerdorHub 基础地址
   * @param daemonId - 目标守护进程节点 ID
   * @param remotePubKey - 32 字节 Curve25519 远端静态公钥
   * @param nowMs - 可选当前 Unix 毫秒时间戳
   * @returns 首次钉扎或既有信任校验通过结果
   */
  verifyOrPin?(
    hubUrl: string,
    daemonId: string,
    remotePubKey: Uint8Array,
    nowMs?: number,
  ): Promise<TofuVerificationResult> | TofuVerificationResult;

  /**
   * 可选：在单一原子事务或文件锁内校验既有公钥仍等于 `expectedOldPubKeyB64` 后，
   * 条件轮换为 `newPubKeyB64`（防并发轮换 TOCTOU）。
   *
   * @param hubUrl - 归一化后的 VerdorHub 基础地址
   * @param daemonId - 目标守护进程节点 ID
   * @param expectedOldPubKeyB64 - 预期当前已钉扎的 Base64 32 字节公钥
   * @param newPubKeyB64 - 拟替换的 Base64 32 字节新公钥
   * @param nowMs - 可选当前 Unix 毫秒时间戳
   * @returns 更新后的信任记录
   */
  rotateTrustedPubKey?(
    hubUrl: string,
    daemonId: string,
    expectedOldPubKeyB64: string,
    newPubKeyB64: string,
    nowMs?: number,
  ): Promise<KnownDaemonRecord> | KnownDaemonRecord;
}

/**
 * TOFU 校验通过后的结构化结果。
 */
export interface TofuVerificationResult {
  /** 区分首次静默钉扎（`"pinned"`）与既有可信记录命中（`"verified"`）。 */
  status: 'pinned' | 'verified';
  /** 为 `true` 表示本次为首次连接并静默写入信任库。 */
  firstTimePinned: boolean;
  /** 已写入或已刷新的信任记录快照。 */
  record: KnownDaemonRecord;
}

/**
 * Noise NK 握手可选参数。
 */
export interface NoiseNKHandshakeOptions {
  /**
   * 自定义协议 Prologue 字节串。
   *
   * @defaultValue UTF-8 编码的 `"verdor-relay-v1"`
   */
  prologue?: Uint8Array;
  /**
   * 仅用于确定性密码学向量测试的 32 字节临时私钥；生产环境必须留空以使用密码学安全随机源。
   */
  ephemeralPrivateKey?: Uint8Array;
}

/**
 * Yamux v0 客户端会话配置项。
 */
export interface YamuxClientOptions {
  /**
   * 单条逻辑流最大接收窗口字节数（须大于等于初始窗口 `256 KiB`）。
   *
   * @defaultValue `8 * 1024 * 1024`（8 MiB，与 `VerdorDaemon` 一致）
   */
  maxStreamWindowSize?: number;
  /**
   * 主动保活 Ping 间隔毫秒数；设为 `0` 表示关闭主动保活（仍会正常响应对端 Ping）。
   *
   * @defaultValue `25_000`（25 秒，与 Hub 30s / Daemon 30s 错峰，BUG 0184）
   */
  keepAliveIntervalMs?: number;
  /**
   * 单次 Ping 等待对端 ACK 的超时毫秒数。
   *
   * @defaultValue `45_000`（45 秒，适配 8 MiB 大窗口，BUG 0184）
   */
  keepAliveTimeoutMs?: number;
  /**
   * 单个 Yamux Data 帧的最大载荷字节数，用于多流并发时防止队头阻塞。
   *
   * @defaultValue `32 * 1024`（32 KiB）
   */
  maxFrameDataBytes?: number;
  /**
   * 每次收到本端发起的 `Ping(ACK)` 时触发的可选往返延迟采样回调（毫秒）。
   */
  onPingRtt?: (rttMs: number) => void;
  /**
   * 会话因正常关闭、GoAway 或底层错误终止时触发的可选回调。
   */
  onClose?: (error?: Error) => void;
}

// ==============================
// 导出结构化协议错误类
// ==============================

/**
 * 零知识中继协议层机器可读错误码。
 */
export type RelayProtocolErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INSECURE_HUB_URL'
  | 'INVALID_PUBKEY_LENGTH'
  | 'INVALID_FINGERPRINT'
  | 'PUBKEY_MISMATCH'
  | 'TOFU_STORAGE_ERROR'
  | 'NOISE_HANDSHAKE_FAILED'
  | 'NOISE_INVALID_DH'
  | 'NOISE_DECRYPT_FAILED'
  | 'NOISE_NONCE_OVERFLOW'
  | 'NOISE_SESSION_CLOSED'
  | 'YAMUX_PROTOCOL_ERROR'
  | 'YAMUX_RECV_WINDOW_EXCEEDED'
  | 'YAMUX_GO_AWAY'
  | 'YAMUX_SESSION_CLOSED'
  | 'YAMUX_STREAM_CLOSED'
  | 'YAMUX_STREAM_RESET'
  | 'YAMUX_STREAMS_EXHAUSTED'
  | 'YAMUX_KEEPALIVE_TIMEOUT'
  | 'YAMUX_UNEXPECTED_EOF';

/**
 * 表示零知识中继协议栈（TOFU / Noise NK / Yamux）运行期异常的结构化错误。
 *
 * @remarks
 * 错误消息严格脱敏，绝不包含私钥、会话密钥或中继票据明文；跨 Electron IPC 传递时，
 * 调用方应将 `code` 与 `message` 映射为可序列化的结构化对象。
 */
export class RelayProtocolError extends Error {
  /** 机器可读的稳定错误码。 */
  readonly code: RelayProtocolErrorCode;

  constructor(code: RelayProtocolErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RelayProtocolError';
    this.code = code;
  }
}
