/**
 * `[Renderer]` 纯浏览器端 VerdorHub 节点静态公钥 TOFU 信任库（`IndexedDB` 持久化 + 内存回退）。
 *
 * @remarks
 * 本模块实现 `@shared/relay` 的 {@link TofuStore} 接口，零 Node、零 Electron 依赖：
 * - 在标准浏览器环境中使用同源 `IndexedDB`（库名 `verdor_known_daemons`，对象存储 `known_daemons`，
 *   复合键 `${normalizeHubUrl(hubUrl)}::${daemonId}`）持久化已钉扎的 32 字节 Curve25519 公钥；
 * - 在无 `indexedDB` 的运行环境（如纯 Node Vitest 单元环境或受限无痕模式）自动优雅回退至
 *   {@link MemoryTofuStore}，同时导出 {@link createMemoryTofuStore} 便于单元测试隔离。
 */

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
} from '@shared/relay';

// ==============================
// 导出常量、复合键构造与显式信任更新辅助
// ==============================

/** 浏览器同源 IndexedDB 信任库名称。 */
export const TOFU_IDB_NAME = 'verdor_known_daemons';

/** 浏览器同源 IndexedDB 信任库结构版本号。 */
export const TOFU_IDB_VERSION = 1;

/** 浏览器同源 IndexedDB 信任库对象存储名称。 */
export const TOFU_IDB_STORE_NAME = 'known_daemons';

/**
 * 构造 `(hubUrl, daemonId)` 在浏览器 TOFU 信任库中的规范化复合主键。
 *
 * @param hubUrl - VerdorHub 服务地址（自动通过 {@link normalizeHubUrl} 归一化）
 * @param daemonId - 目标守护进程节点 ID
 * @returns 形如 `https://hub.example.com::daemon-1` 的唯一复合键
 */
export function makeKnownDaemonKey(hubUrl: string, daemonId: string): string {
  const normalizedHub = normalizeHubUrl(hubUrl);
  const normalizedDaemon = daemonId.trim();
  if (!normalizedDaemon) {
    throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
  }
  return `${normalizedHub}::${normalizedDaemon}`;
}

/**
 * 在用户核对指纹并二次确认后，将指定 32 字节 Base64 公钥显式写入或覆盖到任意 {@link TofuStore}。
 *
 * @param store - 目标 TOFU 信任库实例
 * @param hubUrl - VerdorHub 服务地址
 * @param daemonId - 目标守护进程节点 ID
 * @param pubKeyB64 - Base64 编码的 32 字节 Curve25519 静态公钥
 * @param nowMs - 可选当前 Unix 毫秒时间戳（默认 `Date.now()`）
 * @returns 写入后的完整 {@link KnownDaemonRecord}
 */
export async function trustDaemonPubKeyInStore(
  store: TofuStore,
  hubUrl: string,
  daemonId: string,
  pubKeyB64: string,
  nowMs: number = Date.now(),
): Promise<KnownDaemonRecord> {
  const normalizedHub = normalizeHubUrl(hubUrl);
  const normalizedDaemon = daemonId.trim();
  if (!normalizedDaemon) {
    throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
  }
  const bytes = base64ToBytes(pubKeyB64);
  if (bytes.length !== CURVE25519_PUBKEY_BYTES) {
    throw new RelayProtocolError(
      'INVALID_PUBKEY_LENGTH',
      `Curve25519 静态公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际收到 ${bytes.length} 字节`,
    );
  }
  const canonicalPubKeyB64 = bytesToBase64(bytes);
  const fingerprint = formatPubKeyFingerprint(bytes);
  const existing = await store.get(normalizedHub, normalizedDaemon);

  const record: KnownDaemonRecord = {
    hubUrl: normalizedHub,
    daemonId: normalizedDaemon,
    pubKeyB64: canonicalPubKeyB64,
    fingerprint,
    firstSeenMs: existing?.firstSeenMs ?? nowMs,
    lastVerifiedMs: nowMs,
  };
  await store.set(record);
  return record;
}

// ==============================
// 导出内存与 IndexedDB TOFU 信任库实现
// ==============================

/**
 * 纯内存 {@link TofuStore} 实现，用于单元测试或缺少 `IndexedDB` 的浏览器受限上下文回退。
 */
export class MemoryTofuStore implements TofuStore {
  private readonly records = new Map<string, KnownDaemonRecord>();

  /** 按归一化后的 `(hubUrl, daemonId)` 读取既有信任记录。 */
  async get(hubUrl: string, daemonId: string): Promise<KnownDaemonRecord | null> {
    const key = safeMakeKey(hubUrl, daemonId);
    if (!key) {
      return null;
    }
    const found = this.records.get(key);
    return found ? { ...found } : null;
  }

  /** 写入或更新单条守护进程静态公钥信任记录。 */
  async set(record: KnownDaemonRecord): Promise<void> {
    const normalizedHub = normalizeHubUrl(record.hubUrl);
    const normalizedDaemon = record.daemonId.trim();
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    this.records.set(key, {
      ...record,
      hubUrl: normalizedHub,
      daemonId: normalizedDaemon,
    });
  }

  /** 从内存信任库移除指定节点记录，返回是否实际删除了条目。 */
  async delete(hubUrl: string, daemonId: string): Promise<boolean> {
    const key = safeMakeKey(hubUrl, daemonId);
    if (!key) {
      return false;
    }
    return this.records.delete(key);
  }

  /** 原子执行内存 TOFU 首次钉扎或既有公钥校验。 */
  async verifyOrPin(
    hubUrl: string,
    daemonId: string,
    remotePubKey: Uint8Array,
    nowMs: number = Date.now(),
  ): Promise<TofuVerificationResult> {
    const actualFingerprint = formatPubKeyFingerprint(remotePubKey);
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const actualPubKeyB64 = bytesToBase64(remotePubKey);
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    const existing = this.records.get(key);

    if (!existing) {
      const record: KnownDaemonRecord = {
        hubUrl: normalizedHub,
        daemonId: normalizedDaemon,
        pubKeyB64: actualPubKeyB64,
        fingerprint: actualFingerprint,
        firstSeenMs: nowMs,
        lastVerifiedMs: nowMs,
      };
      this.records.set(key, record);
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
    this.records.set(key, updated);
    return {
      status: 'verified',
      firstTimePinned: false,
      record: { ...updated },
    };
  }

  /** 原子执行条件公钥轮换：仅当旧公钥仍匹配时覆写为新公钥。 */
  async rotateTrustedPubKey(
    hubUrl: string,
    daemonId: string,
    expectedOldPubKeyB64: string,
    newPubKeyB64: string,
    nowMs: number = Date.now(),
  ): Promise<KnownDaemonRecord> {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const expectedOldBytes = decodeStrictPubKey(expectedOldPubKeyB64);
    const newBytes = decodeStrictPubKey(newPubKeyB64);
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    const existing = this.records.get(key);
    if (!existing) {
      throw new RelayProtocolError(
        'PUBKEY_MISMATCH',
        `节点 ${normalizedDaemon} 不存在既有信任记录，无法执行条件轮换`,
      );
    }
    const storedBytes = decodeStrictPubKey(existing.pubKeyB64);
    if (!constantTimeBytesEqual(storedBytes, expectedOldBytes)) {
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
      pubKeyB64: bytesToBase64(newBytes),
      fingerprint: formatPubKeyFingerprint(newBytes),
      firstSeenMs: existing.firstSeenMs,
      lastVerifiedMs: nowMs,
    };
    this.records.set(key, updated);
    return { ...updated };
  }

  /** 清空全部内存信任记录（便于测试重置）。 */
  clear(): void {
    this.records.clear();
  }
}

/**
 * 创建独立的纯内存 {@link MemoryTofuStore} 实例（供单元测试或无 `indexedDB` 环境使用）。
 */
export function createMemoryTofuStore(): MemoryTofuStore {
  return new MemoryTofuStore();
}

/**
 * 基于浏览器同源 `IndexedDB` 的 {@link TofuStore} 持久化实现。
 *
 * @remarks
 * 数据库连接按需懒加载并复用；一旦浏览器已提供 `indexedDB` 但运行期发生打开或事务读写异常，
 * **绝不静默切换至空内存库**，而是抛出 {@link RelayProtocolError}（`TOFU_STORAGE_ERROR`）
 * 强制阻断握手，杜绝已有 TOFU 钉扎被静默降级绕过。
 */
export class IndexedDbTofuStore implements TofuStore {
  private readonly idbFactory: IDBFactory;
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  /**
   * 构造基于 IndexedDB 的 TOFU 信任库实例。
   *
   * @param idbFactory - 浏览器 `IDBFactory` 实例（默认使用 `globalThis.indexedDB`）
   * @param dbName - 可选数据库名覆盖（默认 {@link TOFU_IDB_NAME}）
   */
  constructor(idbFactory: IDBFactory, dbName: string = TOFU_IDB_NAME) {
    this.idbFactory = idbFactory;
    this.dbName = dbName;
  }

  /** 按归一化后的 `(hubUrl, daemonId)` 读取已钉扎的守护进程静态公钥记录。 */
  async get(hubUrl: string, daemonId: string): Promise<KnownDaemonRecord | null> {
    const key = safeMakeKey(hubUrl, daemonId);
    if (!key) {
      return null;
    }
    const db = await this.openDatabase();
    const row = await runIdbTransaction<StoredKnownDaemonRow | undefined>(
      db,
      'readonly',
      (store) => store.get(key) as IDBRequest<StoredKnownDaemonRow | undefined>,
    );
    if (!row) {
      return null;
    }
    return parseStoredRowOrThrow(row);
  }

  /** 持久化写入或覆盖单条守护进程公钥信任记录。 */
  async set(record: KnownDaemonRecord): Promise<void> {
    const normalizedHub = normalizeHubUrl(record.hubUrl);
    const normalizedDaemon = record.daemonId.trim();
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    const normalizedRecord: KnownDaemonRecord = {
      ...record,
      hubUrl: normalizedHub,
      daemonId: normalizedDaemon,
    };

    const db = await this.openDatabase();
    const row: StoredKnownDaemonRow = {
      key,
      ...normalizedRecord,
    };
    await runIdbTransaction(db, 'readwrite', (store) => store.put(row));
  }

  /**
   * 在单一 `readwrite` IndexedDB 事务内原子执行 TOFU 校验或首次钉扎：
   * - 不存在记录：`put` 首次钉扎；
   * - 存在且完整 32 字节公钥匹配：仅刷新 `lastVerifiedMs`；
   * - 存在但不匹配：中止事务并抛出 {@link PubKeyMismatchError}，绝不覆写。
   */
  async verifyOrPin(
    hubUrl: string,
    daemonId: string,
    remotePubKey: Uint8Array,
    nowMs: number = Date.now(),
  ): Promise<TofuVerificationResult> {
    const actualFingerprint = formatPubKeyFingerprint(remotePubKey);
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const actualPubKeyB64 = bytesToBase64(remotePubKey);
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    const db = await this.openDatabase();

    return new Promise<TofuVerificationResult>((resolve, reject) => {
      let settled = false;
      let outcome: TofuVerificationResult | null = null;
      const failOnce = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(wrapIdbStorageError(err, '执行 IndexedDB TOFU 校验失败'));
      };

      let tx: IDBTransaction;
      try {
        tx = db.transaction(TOFU_IDB_STORE_NAME, 'readwrite');
      } catch (err) {
        failOnce(err);
        return;
      }

      const store = tx.objectStore(TOFU_IDB_STORE_NAME);
      const getReq = store.get(key) as IDBRequest<StoredKnownDaemonRow | undefined>;

      getReq.onsuccess = () => {
        try {
          const row = getReq.result;
          if (!row) {
            const record: KnownDaemonRecord = {
              hubUrl: normalizedHub,
              daemonId: normalizedDaemon,
              pubKeyB64: actualPubKeyB64,
              fingerprint: actualFingerprint,
              firstSeenMs: nowMs,
              lastVerifiedMs: nowMs,
            };
            outcome = {
              status: 'pinned',
              firstTimePinned: true,
              record,
            };
            const putReq = store.put({ key, ...record } satisfies StoredKnownDaemonRow);
            putReq.onerror = () => {
              failOnce(putReq.error ?? new Error('IndexedDB 首次钉扎写入失败'));
            };
            return;
          }

          const existing = parseStoredRowOrThrow(row);
          const expectedBytes = decodeStrictPubKey(existing.pubKeyB64);
          if (!constantTimeBytesEqual(expectedBytes, remotePubKey)) {
            const mismatchErr = new PubKeyMismatchError({
              daemonId: normalizedDaemon,
              expectedFingerprint: existing.fingerprint,
              actualFingerprint,
              expectedPubKeyB64: existing.pubKeyB64,
              actualPubKeyB64,
            });
            try {
              tx.abort?.();
            } catch {
              // 忽略不支持 abort 的最小测试桩异常
            }
            if (!settled) {
              settled = true;
              reject(mismatchErr);
            }
            return;
          }

          const updated: KnownDaemonRecord = {
            ...existing,
            hubUrl: normalizedHub,
            daemonId: normalizedDaemon,
            fingerprint: actualFingerprint,
            lastVerifiedMs: nowMs,
          };
          outcome = {
            status: 'verified',
            firstTimePinned: false,
            record: updated,
          };
          const putReq = store.put({ key, ...updated } satisfies StoredKnownDaemonRow);
          putReq.onerror = () => {
            failOnce(putReq.error ?? new Error('IndexedDB 更新验证时间戳失败'));
          };
        } catch (err) {
          try {
            tx.abort?.();
          } catch {
            // 忽略中止异常
          }
          failOnce(err);
        }
      };

      getReq.onerror = () => {
        failOnce(getReq.error ?? new Error('IndexedDB 读取信任记录失败'));
      };
      tx.oncomplete = () => {
        if (settled) return;
        if (!outcome) {
          failOnce(new Error('IndexedDB TOFU 事务提前完成但未产生校验结果'));
          return;
        }
        settled = true;
        resolve(outcome);
      };
      tx.onerror = () => {
        failOnce(tx.error ?? new Error('IndexedDB TOFU 事务执行失败'));
      };
      tx.onabort = () => {
        failOnce(tx.error ?? new Error('IndexedDB TOFU 事务已中止'));
      };
    });
  }

  /**
   * 在单一 `readwrite` IndexedDB 事务内执行条件公钥轮换：
   * 仅当既有记录的 32 字节公钥仍与 `expectedOldPubKeyB64` 匹配时才覆写为 `newPubKeyB64`。
   */
  async rotateTrustedPubKey(
    hubUrl: string,
    daemonId: string,
    expectedOldPubKeyB64: string,
    newPubKeyB64: string,
    nowMs: number = Date.now(),
  ): Promise<KnownDaemonRecord> {
    const normalizedHub = normalizeHubUrl(hubUrl);
    const normalizedDaemon = daemonId.trim();
    if (!normalizedDaemon) {
      throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
    }
    const expectedOldBytes = decodeStrictPubKey(expectedOldPubKeyB64);
    const newBytes = decodeStrictPubKey(newPubKeyB64);
    const canonicalNewB64 = bytesToBase64(newBytes);
    const newFingerprint = formatPubKeyFingerprint(newBytes);
    const key = makeKnownDaemonKey(normalizedHub, normalizedDaemon);
    const db = await this.openDatabase();

    return new Promise<KnownDaemonRecord>((resolve, reject) => {
      let settled = false;
      let updatedRecord: KnownDaemonRecord | null = null;
      const failOnce = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(wrapIdbStorageError(err, '执行 IndexedDB 条件公钥轮换失败'));
      };

      let tx: IDBTransaction;
      try {
        tx = db.transaction(TOFU_IDB_STORE_NAME, 'readwrite');
      } catch (err) {
        failOnce(err);
        return;
      }

      const store = tx.objectStore(TOFU_IDB_STORE_NAME);
      const getReq = store.get(key) as IDBRequest<StoredKnownDaemonRow | undefined>;

      getReq.onsuccess = () => {
        try {
          const row = getReq.result;
          if (!row) {
            const missingErr = new RelayProtocolError(
              'PUBKEY_MISMATCH',
              `节点 ${normalizedDaemon} 不存在既有信任记录，无法执行条件轮换`,
            );
            try {
              tx.abort?.();
            } catch {
              // 忽略中止异常
            }
            if (!settled) {
              settled = true;
              reject(missingErr);
            }
            return;
          }

          const existing = parseStoredRowOrThrow(row);
          const storedBytes = decodeStrictPubKey(existing.pubKeyB64);
          if (!constantTimeBytesEqual(storedBytes, expectedOldBytes)) {
            const mismatchErr = new PubKeyMismatchError({
              daemonId: normalizedDaemon,
              expectedFingerprint: formatPubKeyFingerprint(expectedOldBytes),
              actualFingerprint: existing.fingerprint,
              expectedPubKeyB64: bytesToBase64(expectedOldBytes),
              actualPubKeyB64: existing.pubKeyB64,
            });
            try {
              tx.abort?.();
            } catch {
              // 忽略中止异常
            }
            if (!settled) {
              settled = true;
              reject(mismatchErr);
            }
            return;
          }

          const updated: KnownDaemonRecord = {
            hubUrl: normalizedHub,
            daemonId: normalizedDaemon,
            pubKeyB64: canonicalNewB64,
            fingerprint: newFingerprint,
            firstSeenMs: existing.firstSeenMs,
            lastVerifiedMs: nowMs,
          };
          updatedRecord = updated;
          const putReq = store.put({ key, ...updated } satisfies StoredKnownDaemonRow);
          putReq.onerror = () => {
            failOnce(putReq.error ?? new Error('IndexedDB 写入轮换公钥失败'));
          };
        } catch (err) {
          try {
            tx.abort?.();
          } catch {
            // 忽略中止异常
          }
          failOnce(err);
        }
      };

      getReq.onerror = () => {
        failOnce(getReq.error ?? new Error('IndexedDB 读取待轮换记录失败'));
      };
      tx.oncomplete = () => {
        if (settled) return;
        if (!updatedRecord) {
          failOnce(new Error('IndexedDB 条件轮换事务提前完成但未产生更新结果'));
          return;
        }
        settled = true;
        resolve(updatedRecord);
      };
      tx.onerror = () => {
        failOnce(tx.error ?? new Error('IndexedDB 条件轮换事务执行失败'));
      };
      tx.onabort = () => {
        failOnce(tx.error ?? new Error('IndexedDB 条件轮换事务已中止'));
      };
    });
  }

  /** 从 IndexedDB 单事务原子移除指定节点的已钉扎公钥记录，返回是否实际删除了既有记录。 */
  async delete(hubUrl: string, daemonId: string): Promise<boolean> {
    const key = safeMakeKey(hubUrl, daemonId);
    if (!key) {
      return false;
    }
    const db = await this.openDatabase();
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      let deleted = false;
      const failOnce = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(wrapIdbStorageError(err, '删除 IndexedDB TOFU 记录失败'));
      };

      let tx: IDBTransaction;
      try {
        tx = db.transaction(TOFU_IDB_STORE_NAME, 'readwrite');
      } catch (err) {
        failOnce(err);
        return;
      }

      const store = tx.objectStore(TOFU_IDB_STORE_NAME);
      const getReq = store.get(key) as IDBRequest<StoredKnownDaemonRow | undefined>;
      getReq.onsuccess = () => {
        if (!getReq.result) {
          deleted = false;
          return;
        }
        deleted = true;
        const delReq = store.delete(key);
        delReq.onerror = () => {
          failOnce(delReq.error ?? new Error('IndexedDB 删除信任记录失败'));
        };
      };
      getReq.onerror = () => {
        failOnce(getReq.error ?? new Error('IndexedDB 读取待删除信任记录失败'));
      };
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(deleted);
      };
      tx.onerror = () => {
        failOnce(tx.error ?? new Error('IndexedDB 删除事务执行失败'));
      };
      tx.onabort = () => {
        failOnce(tx.error ?? new Error('IndexedDB 删除事务已中止'));
      };
    });
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.idbFactory.open(this.dbName, TOFU_IDB_VERSION);
      } catch (err) {
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(wrapIdbStorageError(err, '无法打开浏览器 IndexedDB TOFU 信任库'));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(TOFU_IDB_STORE_NAME)) {
          db.createObjectStore(TOFU_IDB_STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (this.dbPromise === promise) {
            this.dbPromise = null;
          }
        };
        resolve(db);
      };
      request.onerror = () => {
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(
          wrapIdbStorageError(
            request.error ?? new Error('无法打开浏览器 IndexedDB TOFU 信任库'),
            '无法打开浏览器 IndexedDB TOFU 信任库',
          ),
        );
      };
      request.onblocked = () => {
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(
          new RelayProtocolError(
            'TOFU_STORAGE_ERROR',
            '浏览器 IndexedDB TOFU 信任库被其他标签页阻塞，已中止连接以防信任校验降级',
          ),
        );
      };
    });
    this.dbPromise = promise;
    return promise;
  }
}

/**
 * 创建适配当前运行环境的浏览器 TOFU 信任库实例。
 *
 * @remarks
 * 当 `idbFactory ?? globalThis.indexedDB` 可用时返回 {@link IndexedDbTofuStore}；
 * 当处于无 IndexedDB 的环境（如纯 Node Vitest 单元环境）时自动回退至 {@link MemoryTofuStore}。
 *
 * @param idbFactory - 可选自定义 `IDBFactory` 注入（便于测试）
 */
export function createBrowserTofuStore(idbFactory?: IDBFactory): TofuStore {
  const factory =
    idbFactory ??
    (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? (globalThis.indexedDB as IDBFactory | undefined)
      : undefined);
  if (factory && typeof factory.open === 'function') {
    return new IndexedDbTofuStore(factory);
  }
  return createMemoryTofuStore();
}

// ==============================
// 私有 IndexedDB 事务与数据映射辅助
// ==============================

interface StoredKnownDaemonRow extends KnownDaemonRecord {
  key: string;
}

function safeMakeKey(hubUrl: string, daemonId: string): string | null {
  try {
    return makeKnownDaemonKey(hubUrl, daemonId);
  } catch {
    return null;
  }
}

function decodeStrictPubKey(pubKeyB64: string): Uint8Array {
  const bytes = base64ToBytes(pubKeyB64);
  if (bytes.length !== CURVE25519_PUBKEY_BYTES) {
    throw new RelayProtocolError(
      'INVALID_PUBKEY_LENGTH',
      `Curve25519 静态公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际收到 ${bytes.length} 字节`,
    );
  }
  return bytes;
}

function parseStoredRowOrThrow(row: StoredKnownDaemonRow): KnownDaemonRecord {
  if (
    !row ||
    typeof row !== 'object' ||
    typeof row.hubUrl !== 'string' ||
    typeof row.daemonId !== 'string' ||
    typeof row.pubKeyB64 !== 'string' ||
    !row.pubKeyB64.trim()
  ) {
    throw new RelayProtocolError(
      'TOFU_STORAGE_ERROR',
      '浏览器 IndexedDB TOFU 信任记录结构已损坏，已阻断连接',
    );
  }
  const bytes = base64ToBytes(row.pubKeyB64);
  if (bytes.length !== CURVE25519_PUBKEY_BYTES) {
    throw new RelayProtocolError(
      'TOFU_STORAGE_ERROR',
      `浏览器 IndexedDB TOFU 信任记录公钥长度异常（期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${bytes.length} 字节）`,
    );
  }
  return {
    hubUrl: row.hubUrl,
    daemonId: row.daemonId,
    pubKeyB64: bytesToBase64(bytes),
    fingerprint: typeof row.fingerprint === 'string' && row.fingerprint.trim()
      ? row.fingerprint.trim()
      : formatPubKeyFingerprint(bytes),
    firstSeenMs: typeof row.firstSeenMs === 'number' && Number.isFinite(row.firstSeenMs)
      ? row.firstSeenMs
      : 0,
    lastVerifiedMs: typeof row.lastVerifiedMs === 'number' && Number.isFinite(row.lastVerifiedMs)
      ? row.lastVerifiedMs
      : 0,
  };
}

function wrapIdbStorageError(err: unknown, context: string): Error {
  if (err instanceof RelayProtocolError) {
    return err;
  }
  const detail = err instanceof Error ? err.message : String(err ?? '未知错误');
  return new RelayProtocolError(
    'TOFU_STORAGE_ERROR',
    `${context}（已阻断连接以防 TOFU 信任防线失效）：${detail}`,
    err instanceof Error ? { cause: err } : undefined,
  );
}

function runIdbTransaction<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const failOnce = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(wrapIdbStorageError(err, '浏览器 IndexedDB TOFU 事务失败'));
    };

    let tx: IDBTransaction;
    try {
      tx = db.transaction(TOFU_IDB_STORE_NAME, mode);
    } catch (err) {
      failOnce(err);
      return;
    }

    const store = tx.objectStore(TOFU_IDB_STORE_NAME);
    const req = executor(store);
    let result!: T;
    req.onsuccess = () => {
      result = req.result;
    };
    req.onerror = () => {
      failOnce(req.error ?? new Error('IndexedDB 读写请求失败'));
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    tx.onerror = () => {
      failOnce(tx.error ?? new Error('IndexedDB 事务执行失败'));
    };
    tx.onabort = () => {
      failOnce(tx.error ?? new Error('IndexedDB 事务已中止'));
    };
  });
}
