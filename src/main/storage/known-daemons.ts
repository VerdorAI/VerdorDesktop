/**
 * `[Main]` VerdorHub 远端守护进程静态公钥本地 TOFU（Trust On First Use）信任库持久化模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`，
 * 实现跨运行时共享接口 {@link TofuStore}，将已钉扎的
 * 32 字节 Curve25519 公钥记录以 JSON 格式持久化至 `~/.verdor/desktop/known_daemons.json`。
 *
 * ## 安全与文件权限红线
 *
 * - 父目录强制收紧为 `0700`（POSIX）；
 * - 信任库文件强制以 `0600` 权限落盘，采用同目录临时文件 + `fs.renameSync` 原子写入；
 * - 读写前严格执行 `fs.lstatSync` 检查目标文件及父目录，**坚决拒绝跟随符号链接或非普通文件**，
 *   防止本地低权限进程通过符号链接劫持篡改公钥钉扎记录。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  base64ToBytes,
  bytesToBase64,
  constantTimeBytesEqual,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  normalizeHubUrl,
  PubKeyMismatchError,
  RelayProtocolError,
  type KnownDaemonRecord,
  type TofuStore,
  type TofuVerificationResult,
} from '../../shared/relay';

// ==============================
// 导出常量、安全错误与 TOFU 持久化类
// ==============================

/** `known_daemons.json` 持久化结构版本号。 */
export const KNOWN_DAEMONS_SCHEMA_VERSION = 1;

/** 同一主进程内按文件路径防重入的锁集合。 */
const ACTIVE_LOCK_PATHS = new Set<string>();

/** 文件锁最大等待毫秒数。 */
const FILE_LOCK_TIMEOUT_MS = 3_000;

/** 判定遗留孤儿锁文件的过期阈值（10 秒）。 */
const FILE_LOCK_STALE_MS = 10_000;

/** 同步短暂退避使用的零分配等待槽位。 */
const LOCK_SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

/**
 * `[Main]` 标识访问 `known_daemons.json` 时触发符号链接拒绝或文件类型安全检查失败的异常。
 */
export class KnownDaemonsSecurityError extends Error {
  /** 机器可读错误码。 */
  public readonly code = 'KNOWN_DAEMONS_SECURITY_ERROR' as const;

  constructor(message: string) {
    super(`[KNOWN_DAEMONS_SECURITY_ERROR] ${message}`);
    this.name = 'KnownDaemonsSecurityError';
  }
}

/**
 * `[Main]` 标识 `known_daemons.json` 已存在但语法损坏或结构/公钥条目不合法时的高危阻断异常。
 *
 * @remarks
 * 严禁在信任库文件损坏时静默回落空表或跳过非法节点，必须显式阻断连接以防 TOFU 防线降级失效。
 */
export class KnownDaemonsCorruptedError extends Error {
  /** 机器可读错误码。 */
  public readonly code = 'KNOWN_DAEMONS_CORRUPTED' as const;

  constructor(message: string) {
    super(`[KNOWN_DAEMONS_CORRUPTED] ${message}`);
    this.name = 'KnownDaemonsCorruptedError';
  }
}

/**
 * `[Main]` 基于本机 `0600` JSON 文件的 {@link TofuStore} 实现。
 */
export class KnownDaemonsStore implements TofuStore {
  private readonly filePath: string;

  /**
   * 构造本地 TOFU 公钥信任库存储实例（不立即触碰磁盘）。
   *
   * @param filePath - `known_daemons.json` 绝对路径（通常位于 `~/.verdor/desktop/known_daemons.json`）
   */
  constructor(filePath: string) {
    const trimmed = filePath.trim();
    if (!trimmed) {
      throw new Error('known_daemons.json filePath cannot be empty');
    }
    this.filePath = path.resolve(trimmed);
  }

  /** 获取当前信任库文件绝对路径。 */
  public getFilePath(): string {
    return this.filePath;
  }

  /**
   * 按归一化 `(hubUrl, daemonId)` 查询已钉扎的守护进程静态公钥记录。
   *
   * @param hubUrl - VerdorHub 地址（内部自动归一化）
   * @param daemonId - 目标守护进程节点 ID
   * @returns 找到时返回记录副本，未记录时返回 `null`
   * @throws {@link KnownDaemonsSecurityError} 当文件或父目录为符号链接或非法类型时抛出
   */
  public get(hubUrl: string, daemonId: string): KnownDaemonRecord | null {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      return null;
    }

    const doc = this.readDocument();
    const record = doc.records[makeRecordKey(normalizedHub, normalizedDaemon)];
    return record ? { ...record } : null;
  }

  /**
   * 写入或刷新单条守护进程静态公钥信任记录并原子落盘（`0600`）。
   *
   * @param record - 待持久化的信任记录（内部重新校验 32 字节公钥并计算短指纹）
   * @throws {@link KnownDaemonsSecurityError} 当目标文件或父目录为符号链接时抛出
   * @throws {@link KnownDaemonsCorruptedError} 当既有文件损坏时抛出
   */
  public set(record: KnownDaemonRecord): void {
    const normalized = sanitizeRecord(record);
    this.withFileLock(() => {
      const doc = this.readDocument();
      doc.records[makeRecordKey(normalized.hubUrl, normalized.daemonId)] = normalized;
      this.writeDocumentAtomically(doc);
    });
  }

  /**
   * 在文件锁保护下原子执行 TOFU 校验或首次静默钉扎，消除并发建连时的检查-写入竞态。
   *
   * @param hubUrl - VerdorHub 地址
   * @param daemonId - 目标守护进程节点 ID
   * @param remotePubKey - 32 字节 Curve25519 静态公钥
   * @param nowMs - 可选当前 Unix 毫秒时间戳（默认 `Date.now()`）
   * @returns 首次钉扎或既有信任放行结果
   * @throws {@link PubKeyMismatchError} 当远端公钥与本地已钉扎公钥不一致时抛出
   * @throws {@link KnownDaemonsCorruptedError} 当既有 `known_daemons.json` 损坏时抛出
   */
  public verifyOrPin(
    hubUrl: string,
    daemonId: string,
    remotePubKey: Uint8Array,
    nowMs: number = Date.now(),
  ): TofuVerificationResult {
    const actualFingerprint = formatPubKeyFingerprint(remotePubKey);
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const actualPubKeyB64 = bytesToBase64(remotePubKey);
    const key = makeRecordKey(normalizedHub, normalizedDaemon);

    return this.withFileLock(() => {
      const doc = this.readDocument();
      const existing = doc.records[key];

      if (!existing) {
        const record: KnownDaemonRecord = {
          hubUrl: normalizedHub,
          daemonId: normalizedDaemon,
          pubKeyB64: actualPubKeyB64,
          fingerprint: actualFingerprint,
          firstSeenMs: nowMs,
          lastVerifiedMs: nowMs,
        };
        doc.records[key] = record;
        this.writeDocumentAtomically(doc);
        return {
          status: 'pinned',
          firstTimePinned: true,
          record: { ...record },
        };
      }

      const expectedBytes = base64ToBytes(existing.pubKeyB64);
      const matched =
        expectedBytes.length === CURVE25519_PUBKEY_BYTES &&
        constantTimeBytesEqual(expectedBytes, remotePubKey);
      if (!matched) {
        throw new PubKeyMismatchError({
          daemonId: normalizedDaemon,
          expectedFingerprint: existing.fingerprint,
          actualFingerprint,
          expectedPubKeyB64: existing.pubKeyB64,
          actualPubKeyB64,
        });
      }

      const updated: KnownDaemonRecord = {
        ...existing,
        hubUrl: normalizedHub,
        daemonId: normalizedDaemon,
        fingerprint: actualFingerprint,
        lastVerifiedMs: nowMs,
      };
      doc.records[key] = updated;
      this.writeDocumentAtomically(doc);
      return {
        status: 'verified',
        firstTimePinned: false,
        record: { ...updated },
      };
    });
  }

  /**
   * 在文件锁保护下执行条件公钥轮换：仅当既有记录仍与 `expectedOldPubKeyB64` 逐字节匹配时才覆写为新公钥。
   *
   * @param hubUrl - VerdorHub 地址
   * @param daemonId - 目标守护进程节点 ID
   * @param expectedOldPubKeyB64 - 预期当前已钉扎的 Base64 32 字节公钥
   * @param newPubKeyB64 - 待轮换写入的 Base64 32 字节新公钥
   * @param nowMs - 可选当前 Unix 毫秒时间戳
   * @returns 更新后的信任记录
   */
  public rotateTrustedPubKey(
    hubUrl: string,
    daemonId: string,
    expectedOldPubKeyB64: string,
    newPubKeyB64: string,
    nowMs: number = Date.now(),
  ): KnownDaemonRecord {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const expectedOldBytes = base64ToBytes(expectedOldPubKeyB64);
    if (expectedOldBytes.length !== CURVE25519_PUBKEY_BYTES) {
      throw new RelayProtocolError(
        'INVALID_PUBKEY_LENGTH',
        `预期旧公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${expectedOldBytes.length} 字节`,
      );
    }
    const newBytes = base64ToBytes(newPubKeyB64);
    if (newBytes.length !== CURVE25519_PUBKEY_BYTES) {
      throw new RelayProtocolError(
        'INVALID_PUBKEY_LENGTH',
        `新公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${newBytes.length} 字节`,
      );
    }

    const canonicalNewB64 = bytesToBase64(newBytes);
    const newFingerprint = formatPubKeyFingerprint(newBytes);
    const key = makeRecordKey(normalizedHub, normalizedDaemon);

    return this.withFileLock(() => {
      const doc = this.readDocument();
      const existing = doc.records[key];
      if (!existing) {
        throw new RelayProtocolError(
          'PUBKEY_MISMATCH',
          `节点 ${normalizedDaemon} 在本地信任库中不存在既有记录，无法执行条件轮换`,
        );
      }
      const storedBytes = base64ToBytes(existing.pubKeyB64);
      if (
        storedBytes.length !== CURVE25519_PUBKEY_BYTES ||
        !constantTimeBytesEqual(storedBytes, expectedOldBytes)
      ) {
        throw new PubKeyMismatchError({
          daemonId: normalizedDaemon,
          expectedFingerprint: formatPubKeyFingerprint(expectedOldBytes),
          actualFingerprint: existing.fingerprint,
          expectedPubKeyB64: bytesToBase64(expectedOldBytes),
          actualPubKeyB64: existing.pubKeyB64,
        });
      }

      const updated: KnownDaemonRecord = {
        hubUrl: normalizedHub,
        daemonId: normalizedDaemon,
        pubKeyB64: canonicalNewB64,
        fingerprint: newFingerprint,
        firstSeenMs: existing.firstSeenMs,
        lastVerifiedMs: nowMs,
      };
      doc.records[key] = updated;
      this.writeDocumentAtomically(doc);
      return { ...updated };
    });
  }

  /**
   * 从本地信任库移除指定 `(hubUrl, daemonId)` 的已钉扎记录。
   *
   * @param hubUrl - VerdorHub 地址
   * @param daemonId - 目标守护进程节点 ID
   * @returns 若存在并成功移除则返回 `true`，否则返回 `false`
   * @throws {@link KnownDaemonsSecurityError} 当目标文件或父目录为符号链接时抛出
   */
  public delete(hubUrl: string, daemonId: string): boolean {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      return false;
    }

    return this.withFileLock(() => {
      const doc = this.readDocument();
      const key = makeRecordKey(normalizedHub, normalizedDaemon);
      if (!Object.prototype.hasOwnProperty.call(doc.records, key)) {
        return false;
      }
      delete doc.records[key];
      this.writeDocumentAtomically(doc);
      return true;
    });
  }

  /**
   * 列出当前信任库中的全部记录（可选按指定 `hubUrl` 过滤）。
   *
   * @param hubUrl - 可选过滤的 VerdorHub 地址
   * @returns 信任记录快照列表
   */
  public list(hubUrl?: string): KnownDaemonRecord[] {
    const filterHub = hubUrl ? normalizeHubUrl(hubUrl) : null;
    const doc = this.readDocument();
    const results: KnownDaemonRecord[] = [];
    for (const record of Object.values(doc.records)) {
      if (!filterHub || record.hubUrl === filterHub) {
        results.push({ ...record });
      }
    }
    return results;
  }

  /**
   * 在用户核对宿主机公钥指纹并显式二次确认后，写入或覆盖指定设备的信任公钥。
   *
   * @param hubUrl - VerdorHub 地址
   * @param daemonId - 目标守护进程节点 ID
   * @param pubKeyB64 - 标准 Base64 编码的 32 字节 Curve25519 公钥
   * @param nowMs - 可选当前时间戳（Unix 毫秒），默认 `Date.now()`
   * @returns 写入后的规范化 {@link KnownDaemonRecord}
   */
  public trustPubKey(
    hubUrl: string,
    daemonId: string,
    pubKeyB64: string,
    nowMs: number = Date.now(),
  ): KnownDaemonRecord {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new Error('目标节点 ID（daemonId）不能为空');
    }
    const pubKeyBytes = base64ToBytes(pubKeyB64);
    if (pubKeyBytes.length !== CURVE25519_PUBKEY_BYTES) {
      throw new Error(
        `Curve25519 静态公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${pubKeyBytes.length} 字节`,
      );
    }

    const fingerprint = formatPubKeyFingerprint(pubKeyBytes);
    const canonicalPubKeyB64 = bytesToBase64(pubKeyBytes);
    const record: KnownDaemonRecord = {
      hubUrl: normalizedHub,
      daemonId: normalizedDaemon,
      pubKeyB64: canonicalPubKeyB64,
      fingerprint,
      firstSeenMs: nowMs,
      lastVerifiedMs: nowMs,
    };
    this.set(record);
    return record;
  }

  // ==============================
  // 私有安全文件读写与校验辅助
  // ==============================

  private readDocument(): KnownDaemonsFileSchema {
    assertNotSymlinkIfExists(path.dirname(this.filePath), 'directory');
    assertNotSymlinkIfExists(this.filePath, 'file');

    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { schemaVersion: KNOWN_DAEMONS_SCHEMA_VERSION, records: {} };
      }
      throw new Error(`读取 known_daemons.json 失败: ${(err as Error).message}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new KnownDaemonsCorruptedError(
        `解析 known_daemons.json 失败（文件已损坏，已阻断连接）: ${(err as Error).message}`,
      );
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new KnownDaemonsCorruptedError(
        'known_daemons.json 顶层结构非法（必须为 JSON 对象），已阻断连接以防信任库静默失效',
      );
    }

    const schemaVersion = (parsed as { schemaVersion?: unknown }).schemaVersion;
    if (schemaVersion !== KNOWN_DAEMONS_SCHEMA_VERSION) {
      throw new KnownDaemonsCorruptedError(
        `known_daemons.json 版本号非法或不受支持（期望 ${KNOWN_DAEMONS_SCHEMA_VERSION}，实际 ${String(schemaVersion)}）`,
      );
    }

    const rawRecords = (parsed as { records?: unknown }).records;
    if (!rawRecords || typeof rawRecords !== 'object' || Array.isArray(rawRecords)) {
      throw new KnownDaemonsCorruptedError(
        'known_daemons.json 缺少合法的 records 映射表，已阻断连接以防信任库静默失效',
      );
    }

    const records: Record<string, KnownDaemonRecord> = {};
    for (const [entryKey, value] of Object.entries(rawRecords as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new KnownDaemonsCorruptedError(
          `known_daemons.json 中条目 ${entryKey} 结构损坏，已阻断连接`,
        );
      }
      let sanitized: KnownDaemonRecord;
      try {
        sanitized = sanitizePersistedRecord(value as Record<string, unknown>);
      } catch (err) {
        throw new KnownDaemonsCorruptedError(
          `known_daemons.json 中条目 ${entryKey} 校验失败：${(err as Error).message}`,
        );
      }
      const expectedKey = makeRecordKey(sanitized.hubUrl, sanitized.daemonId);
      if (entryKey !== expectedKey) {
        throw new KnownDaemonsCorruptedError(
          `known_daemons.json 中条目键 ${entryKey} 与规范化目标 ${expectedKey} 不一致`,
        );
      }
      records[expectedKey] = sanitized;
    }

    return {
      schemaVersion: KNOWN_DAEMONS_SCHEMA_VERSION,
      records,
    };
  }

  private withFileLock<T>(fn: () => T): T {
    if (ACTIVE_LOCK_PATHS.has(this.filePath)) {
      return fn();
    }

    const dir = path.dirname(this.filePath);
    ensurePrivateDirNoSymlink(dir);
    assertNotSymlinkIfExists(this.filePath, 'file');

    const lockPath = path.join(dir, `.${path.basename(this.filePath)}.lock`);
    const deadline = Date.now() + FILE_LOCK_TIMEOUT_MS;
    let lockFd: number | null = null;

    while (lockFd === null) {
      assertNotSymlinkIfExists(lockPath, 'file');
      try {
        lockFd = fs.openSync(lockPath, 'wx', 0o600);
        if (process.platform !== 'win32') {
          fs.chmodSync(lockPath, 0o600);
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') {
          throw err;
        }
        try {
          const stat = fs.lstatSync(lockPath);
          if (stat.isSymbolicLink()) {
            throw new KnownDaemonsSecurityError(`拒绝访问符号链接锁文件: ${lockPath}`);
          }
          if (Date.now() - stat.mtimeMs > FILE_LOCK_STALE_MS) {
            try {
              fs.unlinkSync(lockPath);
              continue;
            } catch {
              // 竞争删除失败则继续等待
            }
          }
        } catch (statErr) {
          if (statErr instanceof KnownDaemonsSecurityError) {
            throw statErr;
          }
          if ((statErr as NodeJS.ErrnoException).code === 'ENOENT') {
            continue;
          }
        }
        if (Date.now() >= deadline) {
          throw new Error(`等待 known_daemons.json 文件锁超时（>${FILE_LOCK_TIMEOUT_MS}ms）`);
        }
        Atomics.wait(LOCK_SLEEP_BUFFER, 0, 0, 10);
      }
    }

    ACTIVE_LOCK_PATHS.add(this.filePath);
    try {
      return fn();
    } finally {
      ACTIVE_LOCK_PATHS.delete(this.filePath);
      try {
        fs.closeSync(lockFd);
      } catch {
        // 忽略关闭锁描述符错误
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // 忽略清理锁文件错误
      }
    }
  }

  private writeDocumentAtomically(doc: KnownDaemonsFileSchema): void {
    const dir = path.dirname(this.filePath);
    ensurePrivateDirNoSymlink(dir);
    assertNotSymlinkIfExists(this.filePath, 'file');

    const tmpPath = path.join(
      dir,
      `.known_daemons.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
    );
    const serialized = `${JSON.stringify(doc, null, 2)}\n`;

    try {
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o600);
      }
      // 替换前再次校验目标未被并发替换为符号链接
      assertNotSymlinkIfExists(this.filePath, 'file');
      fs.renameSync(tmpPath, this.filePath);
      if (process.platform !== 'win32') {
        fs.chmodSync(this.filePath, 0o600);
      }
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // 忽略清理临时文件失败
      }
      throw err;
    }
  }
}

// ==============================
// 私有类型、键构造与符号链接守卫
// ==============================

interface KnownDaemonsFileSchema {
  schemaVersion: number;
  records: Record<string, KnownDaemonRecord>;
}

function makeRecordKey(normalizedHubUrl: string, daemonId: string): string {
  return `${normalizedHubUrl}|${daemonId}`;
}

function sanitizeRecord(record: KnownDaemonRecord): KnownDaemonRecord {
  const hubUrl = normalizeHubUrl(record.hubUrl);
  const daemonId = String(record.daemonId ?? '').trim();
  if (!daemonId) {
    throw new Error('KnownDaemonRecord.daemonId 不能为空');
  }
  const pubKeyBytes = base64ToBytes(String(record.pubKeyB64 ?? ''));
  if (pubKeyBytes.length !== CURVE25519_PUBKEY_BYTES) {
    throw new Error(
      `KnownDaemonRecord 公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${pubKeyBytes.length} 字节`,
    );
  }
  const fingerprint = formatPubKeyFingerprint(pubKeyBytes);
  const firstSeenMs =
    typeof record.firstSeenMs === 'number' && Number.isFinite(record.firstSeenMs)
      ? Math.floor(record.firstSeenMs)
      : Date.now();
  const lastVerifiedMs =
    typeof record.lastVerifiedMs === 'number' && Number.isFinite(record.lastVerifiedMs)
      ? Math.floor(record.lastVerifiedMs)
      : firstSeenMs;

  return {
    hubUrl,
    daemonId,
    pubKeyB64: bytesToBase64(pubKeyBytes),
    fingerprint,
    firstSeenMs,
    lastVerifiedMs,
  };
}

function sanitizePersistedRecord(raw: Record<string, unknown>): KnownDaemonRecord {
  if (typeof raw.hubUrl !== 'string' || !raw.hubUrl.trim()) {
    throw new Error('缺少合法的 hubUrl 字段');
  }
  if (typeof raw.daemonId !== 'string' || !raw.daemonId.trim()) {
    throw new Error('缺少合法的 daemonId 字段');
  }
  if (typeof raw.pubKeyB64 !== 'string' || !raw.pubKeyB64.trim()) {
    throw new Error('缺少合法的 pubKeyB64 字段');
  }
  if (typeof raw.firstSeenMs !== 'number' || !Number.isFinite(raw.firstSeenMs)) {
    throw new Error('缺少合法的 firstSeenMs 时间戳');
  }
  if (typeof raw.lastVerifiedMs !== 'number' || !Number.isFinite(raw.lastVerifiedMs)) {
    throw new Error('缺少合法的 lastVerifiedMs 时间戳');
  }

  const sanitized = sanitizeRecord({
    hubUrl: raw.hubUrl,
    daemonId: raw.daemonId,
    pubKeyB64: raw.pubKeyB64,
    fingerprint: typeof raw.fingerprint === 'string' ? raw.fingerprint : '',
    firstSeenMs: raw.firstSeenMs,
    lastVerifiedMs: raw.lastVerifiedMs,
  });

  if (typeof raw.fingerprint !== 'string' || raw.fingerprint.trim() !== sanitized.fingerprint) {
    throw new Error(
      `fingerprint 与公钥摘要不一致（期望 ${sanitized.fingerprint}，实际 ${String(raw.fingerprint)}）`,
    );
  }

  return sanitized;
}

function assertNotSymlinkIfExists(targetPath: string, expectedKind: 'file' | 'directory'): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    throw new KnownDaemonsSecurityError(`拒绝访问符号链接路径: ${targetPath}`);
  }
  if (expectedKind === 'file' && !stat.isFile()) {
    throw new KnownDaemonsSecurityError(`拒绝访问非普通文件目标: ${targetPath}`);
  }
  if (expectedKind === 'directory' && !stat.isDirectory()) {
    throw new KnownDaemonsSecurityError(`拒绝访问非目录父路径: ${targetPath}`);
  }
}

function ensurePrivateDirNoSymlink(dirPath: string): void {
  assertNotSymlinkIfExists(dirPath, 'directory');
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
  assertNotSymlinkIfExists(dirPath, 'directory');
  if (process.platform !== 'win32') {
    fs.chmodSync(dirPath, 0o700);
  }
}
