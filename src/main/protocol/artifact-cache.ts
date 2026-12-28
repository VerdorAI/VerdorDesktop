/**
 * `[Main]` Electron 桌面端产物本地磁盘内容寻址（CAS）分块缓存管理器（`design/0071`）。
 *
 * @remarks
 * 默认落盘于 `<userData>/artifact-cache/blobs/<sha256[0:2]>/<sha256>`：
 * - 严格拒绝一切符号链接、非常规文件与非 64 位小写十六进制 SHA-256 路径穿越；
 * - 写入采用同目录随机临时文件 + `0600` 权限 + `fs.renameSync` 原子落盘，并在落盘前与读取后双向校验 SHA-256；
 * - 内置基于访问时间的 LRU 容量淘汰（默认上限 `256 MiB`），确保跨机拉取与离线回退不致磁盘膨胀。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ClearArtifactCacheResultDto } from '../../shared/types/artifact';
import { ensurePrivateDir } from '../storage/store-sanitize';

// ==============================
// 导出常量与缓存配置接口
// ==============================

/** 本地磁盘产物缓存默认容量上限（256 MiB）。 */
export const DEFAULT_ARTIFACT_CACHE_MAX_BYTES = 256 * 1024 * 1024;

/** 合法 64 位小写十六进制 SHA-256 正则。 */
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

/** `[Main]` {@link ArtifactDiskCache} 初始化配置选项。 */
export interface ArtifactDiskCacheOptions {
  /** 缓存根目录绝对路径（生产环境为 `<userData>/artifact-cache`）。 */
  readonly cacheDir: string;
  /** 最大占用字节上限，默认 {@link DEFAULT_ARTIFACT_CACHE_MAX_BYTES}（256 MiB）。 */
  readonly maxBytes?: number;
}

/** `[Main]` 本地磁盘产物 CAS 缓存当前条目数与容量占用统计摘要。 */
export interface ArtifactDiskCacheStats {
  readonly entryCount: number;
  readonly totalBytes: number;
  readonly maxBytes: number;
  readonly cacheDir: string;
}

interface CacheIndexEntry {
  readonly sha256: string;
  readonly sizeBytes: number;
  lastAccessMs: number;
}

// ==============================
// 导出磁盘 CAS 缓存实现类
// ==============================

/**
 * `[Main]` 基于 SHA-256 的本地磁盘产物内容寻址（CAS）分块 LRU 缓存管理器（`design/0071`）。
 *
 * @remarks
 * 落盘目录遵循私有权限与拒绝符号链接约束，并在读写两端执行 SHA-256 双向校验；
 * 超出 `maxBytes`（默认 256 MiB）时按最近访问时间自动驱逐旧分块。
 */
export class ArtifactDiskCache {
  private readonly cacheDir: string;
  private readonly blobsDir: string;
  private readonly maxBytes: number;
  private readonly index = new Map<string, CacheIndexEntry>();
  private totalBytes = 0;
  private scanned = false;

  constructor(options: ArtifactDiskCacheOptions) {
    this.cacheDir = path.resolve(options.cacheDir);
    this.blobsDir = path.join(this.cacheDir, 'blobs');
    this.maxBytes =
      typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
        ? Math.floor(options.maxBytes)
        : DEFAULT_ARTIFACT_CACHE_MAX_BYTES;
  }

  /** 返回缓存根目录路径（供 L3 诊断视图展示）。 */
  public getCacheDir(): string {
    return this.cacheDir;
  }

  /** 判断指定 `sha256` 对应的非软链常规文件是否已缓存在磁盘上。 */
  public has(rawSha256: string): boolean {
    const sha = normalizeSha256(rawSha256);
    if (!sha) return false;
    const filePath = this.resolveBlobPath(sha);
    try {
      const st = fs.lstatSync(filePath);
      return !st.isSymbolicLink() && st.isFile();
    } catch {
      return false;
    }
  }

  /**
   * 按 `sha256` 从磁盘缓存读取内容并执行实时 SHA-256 完整性核验。
   *
   * @remarks
   * 若目标为符号链接或内容哈希校验失配，立即丢弃脏缓存条目并返回 `null`。
   */
  public get(rawSha256: string): Uint8Array | null {
    const sha = normalizeSha256(rawSha256);
    if (!sha) return null;
    this.ensureScanned();

    const filePath = this.resolveBlobPath(sha);
    const shardDir = path.dirname(filePath);
    try {
      const shardStat = fs.lstatSync(shardDir);
      if (shardStat.isSymbolicLink() || !shardStat.isDirectory()) {
        return null;
      }
      const st = fs.lstatSync(filePath);
      if (st.isSymbolicLink() || !st.isFile()) {
        return null;
      }
      const buf = fs.readFileSync(filePath);
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
      if (actualSha !== sha) {
        this.deleteEntryInternal(sha, filePath);
        return null;
      }
      const now = Date.now();
      const existing = this.index.get(sha);
      if (existing) {
        existing.lastAccessMs = now;
      } else {
        this.index.set(sha, { sha256: sha, sizeBytes: buf.byteLength, lastAccessMs: now });
        this.totalBytes += buf.byteLength;
      }
      try {
        const nowSec = now / 1000;
        fs.utimesSync(filePath, nowSec, nowSec);
      } catch {
        // 忽略只读文件系统或时间精度差异
      }
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch {
      return null;
    }
  }

  /**
   * 校验 `bytes` 与 `expectedSha256` 一致后原子落盘并执行 LRU 容量淘汰。
   *
   * @throws Error 当 `expectedSha256` 格式非法、哈希失配或目标路径命中符号链接时抛出异常
   */
  public put(rawSha256: string, bytes: Uint8Array): void {
    const sha = normalizeSha256(rawSha256);
    if (!sha) {
      throw new Error('ARTIFACT_BLOB_CHECKSUM_MISMATCH: invalid sha256 key');
    }
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== sha) {
      throw new Error(
        `ARTIFACT_BLOB_CHECKSUM_MISMATCH: expected ${sha}, got ${actualSha}`,
      );
    }

    this.ensureScanned();
    ensurePrivateDir(this.cacheDir);
    ensurePrivateDir(this.blobsDir, this.cacheDir);
    const filePath = this.resolveBlobPath(sha);
    const shardDir = path.dirname(filePath);
    ensurePrivateDir(shardDir, this.cacheDir);

    // 校验目标路径若已存在不得为符号链接或非常规文件
    try {
      const existingStat = fs.lstatSync(filePath);
      if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
        throw new Error(`Refusing symlink or non-regular file in artifact cache: ${filePath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }

    const tmpPath = path.join(
      shardDir,
      `.verdor-blob-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      fs.writeFileSync(tmpPath, bytes, { mode: 0o600 });
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o600);
      }
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.rmSync(tmpPath, { force: true });
        }
      } catch {
        // 保留主错误
      }
      throw err;
    }

    const prev = this.index.get(sha);
    if (prev) {
      this.totalBytes = Math.max(0, this.totalBytes - prev.sizeBytes);
    }
    this.index.set(sha, {
      sha256: sha,
      sizeBytes: bytes.byteLength,
      lastAccessMs: Date.now(),
    });
    this.totalBytes += bytes.byteLength;

    this.evictIfNeeded(sha);
  }

  /** 返回当前缓存统计信息（条目数、总字节数与上限）。 */
  public getStats(): ArtifactDiskCacheStats {
    this.ensureScanned();
    return {
      entryCount: this.index.size,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
      cacheDir: this.cacheDir,
    };
  }

  /** 清空全部本机磁盘缓存分块（绝不触碰服务端正式产物）。 */
  public clear(): ClearArtifactCacheResultDto {
    this.ensureScanned();
    const clearedEntries = this.index.size;
    const reclaimedBytes = this.totalBytes;

    for (const sha of Array.from(this.index.keys())) {
      this.deleteEntryInternal(sha, this.resolveBlobPath(sha));
    }
    this.index.clear();
    this.totalBytes = 0;

    return { clearedEntries, reclaimedBytes };
  }

  private resolveBlobPath(sha: string): string {
    const prefix = sha.slice(0, 2);
    const resolved = path.resolve(this.blobsDir, prefix, sha);
    if (!resolved.startsWith(`${this.blobsDir}${path.sep}`)) {
      throw new Error(`Artifact cache path escaped root: ${sha}`);
    }
    return resolved;
  }

  private ensureScanned(): void {
    if (this.scanned) return;
    this.scanned = true;
    this.index.clear();
    this.totalBytes = 0;

    let rootStat: fs.Stats;
    try {
      rootStat = fs.lstatSync(this.blobsDir);
    } catch {
      return;
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      return;
    }

    let shardNames: string[];
    try {
      shardNames = fs.readdirSync(this.blobsDir);
    } catch {
      return;
    }

    for (const shard of shardNames) {
      if (!/^[a-f0-9]{2}$/.test(shard)) continue;
      const shardPath = path.join(this.blobsDir, shard);
      try {
        const st = fs.lstatSync(shardPath);
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
        const files = fs.readdirSync(shardPath);
        for (const name of files) {
          if (!SHA256_HEX_RE.test(name) || !name.startsWith(shard)) continue;
          const full = path.join(shardPath, name);
          const fst = fs.lstatSync(full);
          if (fst.isSymbolicLink() || !fst.isFile()) continue;
          this.index.set(name, {
            sha256: name,
            sizeBytes: fst.size,
            lastAccessMs: Math.max(fst.atimeMs || 0, fst.mtimeMs || 0),
          });
          this.totalBytes += fst.size;
        }
      } catch {
        // 忽略单个损坏分片目录
      }
    }
  }

  private evictIfNeeded(protectedSha?: string): void {
    if (this.totalBytes <= this.maxBytes) return;
    const sorted = Array.from(this.index.values()).sort(
      (a, b) => a.lastAccessMs - b.lastAccessMs,
    );
    for (const entry of sorted) {
      if (this.totalBytes <= this.maxBytes) break;
      if (protectedSha && entry.sha256 === protectedSha && sorted.length > 1) {
        continue;
      }
      this.deleteEntryInternal(entry.sha256, this.resolveBlobPath(entry.sha256));
    }
  }

  private deleteEntryInternal(sha: string, filePath: string): void {
    const entry = this.index.get(sha);
    if (entry) {
      this.index.delete(sha);
      this.totalBytes = Math.max(0, this.totalBytes - entry.sizeBytes);
    }
    try {
      const st = fs.lstatSync(filePath);
      if (!st.isSymbolicLink() && st.isFile()) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // 文件已不存在或不可删时静默忽略
    }
  }
}

function normalizeSha256(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SHA256_HEX_RE.test(trimmed) ? trimmed : null;
}
