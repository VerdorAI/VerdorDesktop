/**
 * `[Main]` `verdor-plugin://` 大体积静态资产本地磁盘 CAS 分片缓存管理器（`design/0091`）。
 *
 * @remarks
 * 落盘布局：`<cacheDir>/<originHash>/<etagKey>/<assetPathHash>.bin` 与 `.meta.json`：
 * - 严守 `design/0058` 运行时隔离目录（默认 `<userData>/plugin-asset-cache`）；
 * - 全部目录 `0700`、全部文件 `0600`、经 `lstatSync` 全链路拒绝符号链接；
 * - 落盘前与读取后双向校验 64 位小写十六进制 `fileSha256`，哈希失配自动清退；
 * - 内置 LRU 容量淘汰（默认 `256 MiB`），并支持按 `originHash` 精准清扫与 HTTP `Range` 字节区间解析。
 *
 * @packageDocumentation
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensurePrivateDir } from '../storage/store-sanitize';

// ==============================
// 导出常量、缓存接口与 HTTP Range 解析纯函数
// ==============================

/** 插件静态资产本地磁盘缓存默认容量上限（256 MiB）。 */
export const DEFAULT_PLUGIN_ASSET_CACHE_MAX_BYTES = 256 * 1024 * 1024;

/** 单个插件静态资产允许缓存与组装的最大字节数（64 MiB，对齐 `design/0091`）。 */
export const MAX_PLUGIN_ASSET_CHUNKED_BYTES = 64 * 1024 * 1024;

const ORIGIN_HASH_RE = /^[a-f0-9]{26}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

/** {@link PluginAssetDiskCache} 构造参数。 */
export interface PluginAssetDiskCacheOptions {
  /** 缓存根目录绝对路径（生产环境为 `<userData>/plugin-asset-cache`）。 */
  readonly cacheDir: string;
  /** 最大总占用字节上限，默认 `256 MiB`。 */
  readonly maxBytes?: number;
}

/** 写入插件静态资产磁盘缓存的条目载荷。 */
export interface PluginAssetCacheEntry {
  readonly originHash: string;
  readonly etag: string;
  readonly assetPath: string;
  readonly contentType: string;
  readonly fileSha256: string;
  readonly bytes: Uint8Array;
}

/** 解析后的单段 HTTP `Range: bytes=start-end` 字节区间结果。 */
export type ParsedByteRangeResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'range'; readonly start: number; readonly end: number };

/**
 * 解析 HTTP `Range` 请求头中的单段字节区间（RFC 9110 `bytes=start-end` / `bytes=start-` / `bytes=-suffix`）。
 *
 * @param rawHeader - 请求头 `range` 字符串
 * @param totalBytes - 完整资源总字节数
 * @returns 未提供返回 `none`，非法或越界返回 `invalid`，合法返回闭区间 `[start, end]`
 */
export function parseByteRangeHeader(
  rawHeader: string | null | undefined,
  totalBytes: number,
): ParsedByteRangeResult {
  if (!rawHeader || !rawHeader.trim()) {
    return { kind: 'none' };
  }
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return { kind: 'invalid' };
  }
  const trimmed = rawHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) {
    return { kind: 'invalid' };
  }
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) {
    return { kind: 'invalid' };
  }
  if (!startRaw) {
    // 后缀区间：bytes=-N
    const suffixLen = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return { kind: 'invalid' };
    }
    const start = Math.max(0, totalBytes - suffixLen);
    return { kind: 'range', start, end: totalBytes - 1 };
  }
  const start = Number.parseInt(startRaw, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalBytes) {
    return { kind: 'invalid' };
  }
  if (!endRaw) {
    return { kind: 'range', start, end: totalBytes - 1 };
  }
  const end = Number.parseInt(endRaw, 10);
  if (!Number.isFinite(end) || end < start) {
    return { kind: 'invalid' };
  }
  return { kind: 'range', start, end: Math.min(end, totalBytes - 1) };
}

// ==============================
// 导出插件静态资产磁盘 CAS 缓存实现类
// ==============================

interface CacheIndexRecord {
  readonly key: string;
  readonly originHash: string;
  readonly binPath: string;
  readonly metaPath: string;
  readonly sizeBytes: number;
  lastAccessMs: number;
}

interface StoredMetaJson {
  readonly contentType: string;
  readonly etag: string;
  readonly fileSha256: string;
  readonly assetPath: string;
}

/**
 * `[Main]` 管理 `<userData>/plugin-asset-cache/<originHash>/<etag>/` 隔离磁盘缓存。
 */
export class PluginAssetDiskCache {
  private readonly cacheDir: string;
  private readonly maxBytes: number;
  private readonly index = new Map<string, CacheIndexRecord>();
  private totalBytes = 0;

  constructor(options: PluginAssetDiskCacheOptions) {
    this.cacheDir = path.resolve(options.cacheDir);
    this.maxBytes =
      typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
        ? Math.floor(options.maxBytes)
        : DEFAULT_PLUGIN_ASSET_CACHE_MAX_BYTES;
  }

  /** 返回缓存根目录绝对路径。 */
  public getCacheDir(): string {
    return this.cacheDir;
  }

  /**
   * 从磁盘读取已缓存的插件静态资源并执行实时 SHA-256 与非软链校验。
   *
   * @remarks
   * 若文件不存在、命中符号链接、元数据损坏或 SHA-256 校验失配，均安全返回 `null` 并清退脏文件。
   */
  public get(
    originHash: string,
    etag: string,
    assetPath: string,
  ): PluginAssetCacheEntry | null {
    const resolved = this.resolveEntryPaths(originHash, etag, assetPath);
    if (!resolved) return null;

    try {
      const originStat = fs.lstatSync(resolved.originDir);
      if (originStat.isSymbolicLink() || !originStat.isDirectory()) return null;
      const etagStat = fs.lstatSync(resolved.etagDir);
      if (etagStat.isSymbolicLink() || !etagStat.isDirectory()) return null;
      const binStat = fs.lstatSync(resolved.binPath);
      const metaStat = fs.lstatSync(resolved.metaPath);
      if (
        binStat.isSymbolicLink() ||
        !binStat.isFile() ||
        metaStat.isSymbolicLink() ||
        !metaStat.isFile()
      ) {
        return null;
      }

      const metaRaw = JSON.parse(fs.readFileSync(resolved.metaPath, 'utf8')) as Partial<StoredMetaJson>;
      const expectedSha = normalizeSha256(metaRaw.fileSha256 ?? '');
      if (!expectedSha || metaRaw.assetPath !== assetPath) {
        this.deleteFiles(resolved.binPath, resolved.metaPath, resolved.key);
        return null;
      }

      const buf = fs.readFileSync(resolved.binPath);
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
      if (actualSha !== expectedSha) {
        this.deleteFiles(resolved.binPath, resolved.metaPath, resolved.key);
        return null;
      }

      const now = Date.now();
      const existing = this.index.get(resolved.key);
      if (existing) {
        existing.lastAccessMs = now;
      } else {
        this.index.set(resolved.key, {
          key: resolved.key,
          originHash: resolved.originHash,
          binPath: resolved.binPath,
          metaPath: resolved.metaPath,
          sizeBytes: buf.byteLength,
          lastAccessMs: now,
        });
        this.totalBytes += buf.byteLength;
      }

      return {
        originHash: resolved.originHash,
        etag: typeof metaRaw.etag === 'string' ? metaRaw.etag : etag,
        assetPath,
        contentType:
          typeof metaRaw.contentType === 'string' && metaRaw.contentType
            ? metaRaw.contentType
            : 'application/octet-stream',
        fileSha256: expectedSha,
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      };
    } catch {
      return null;
    }
  }

  /**
   * 校验 SHA-256 一致性后以 `0700`/`0600` 拒软链方式原子落盘，并触发 LRU 容量淘汰。
   *
   * @throws Error 当 `originHash`/`fileSha256` 非法、字节超限、哈希失配或目标命中符号链接时抛出
   */
  public put(entry: PluginAssetCacheEntry): void {
    const expectedSha = normalizeSha256(entry.fileSha256);
    if (!expectedSha) {
      throw new Error('PLUGIN_ASSET_CHECKSUM_MISMATCH: invalid sha256');
    }
    if (entry.bytes.byteLength > MAX_PLUGIN_ASSET_CHUNKED_BYTES) {
      throw new Error('PLUGIN_ASSET_TOO_LARGE: exceeds 64 MiB cap');
    }
    const actualSha = crypto.createHash('sha256').update(entry.bytes).digest('hex');
    if (actualSha !== expectedSha) {
      throw new Error(
        `PLUGIN_ASSET_CHECKSUM_MISMATCH: expected ${expectedSha}, got ${actualSha}`,
      );
    }

    const resolved = this.resolveEntryPaths(entry.originHash, entry.etag, entry.assetPath);
    if (!resolved) {
      throw new Error('Invalid plugin asset cache key');
    }

    ensurePrivateDir(this.cacheDir);
    ensurePrivateDir(resolved.originDir, this.cacheDir);
    ensurePrivateDir(resolved.etagDir, this.cacheDir);

    assertRegularOrMissing(resolved.binPath);
    assertRegularOrMissing(resolved.metaPath);

    writeFileAtomically0600(resolved.binPath, entry.bytes);
    const metaPayload: StoredMetaJson = {
      contentType: entry.contentType || 'application/octet-stream',
      etag: entry.etag,
      fileSha256: expectedSha,
      assetPath: entry.assetPath,
    };
    writeFileAtomically0600(
      resolved.metaPath,
      Buffer.from(`${JSON.stringify(metaPayload)}\n`, 'utf8'),
    );

    const prev = this.index.get(resolved.key);
    if (prev) {
      this.totalBytes = Math.max(0, this.totalBytes - prev.sizeBytes);
    }
    this.index.set(resolved.key, {
      key: resolved.key,
      originHash: resolved.originHash,
      binPath: resolved.binPath,
      metaPath: resolved.metaPath,
      sizeBytes: entry.bytes.byteLength,
      lastAccessMs: Date.now(),
    });
    this.totalBytes += entry.bytes.byteLength;
    this.evictIfNeeded(resolved.key);
  }

  /** 按 `originHash` 清除特定插件源的内存索引条目与磁盘缓存。 */
  public clearForOrigin(originHash: string): void {
    const cleanOrigin = (originHash ?? '').trim().toLowerCase();
    if (!ORIGIN_HASH_RE.test(cleanOrigin)) return;
    for (const [key, rec] of Array.from(this.index.entries())) {
      if (rec.originHash === cleanOrigin) {
        this.deleteFiles(rec.binPath, rec.metaPath, key);
      }
    }
    const originDir = path.resolve(this.cacheDir, cleanOrigin);
    if (!originDir.startsWith(`${this.cacheDir}${path.sep}`)) return;
    try {
      const st = fs.lstatSync(originDir);
      if (!st.isSymbolicLink() && st.isDirectory()) {
        fs.rmSync(originDir, { recursive: true, force: true });
      }
    } catch {
      // 忽略目录不存在或清理异常
    }
  }

  /** 返回当前内存索引记录的缓存占用统计。 */
  public getStats(): { readonly entryCount: number; readonly totalBytes: number; readonly maxBytes: number } {
    return {
      entryCount: this.index.size,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
    };
  }

  private resolveEntryPaths(
    rawOriginHash: string,
    rawEtag: string,
    assetPath: string,
  ): {
    readonly originHash: string;
    readonly key: string;
    readonly originDir: string;
    readonly etagDir: string;
    readonly binPath: string;
    readonly metaPath: string;
  } | null {
    const originHash = (rawOriginHash ?? '').trim().toLowerCase();
    if (!ORIGIN_HASH_RE.test(originHash)) return null;
    const cleanEtag = (rawEtag ?? '').trim();
    if (!cleanEtag || !assetPath) return null;

    const etagKey = sanitizeCacheDirSegment(cleanEtag);
    const assetHash = crypto.createHash('sha256').update(assetPath).digest('hex').slice(0, 32);
    const originDir = path.resolve(this.cacheDir, originHash);
    const etagDir = path.resolve(originDir, etagKey);
    const binPath = path.resolve(etagDir, `${assetHash}.bin`);
    const metaPath = path.resolve(etagDir, `${assetHash}.meta.json`);
    if (
      !originDir.startsWith(`${this.cacheDir}${path.sep}`) ||
      !etagDir.startsWith(`${originDir}${path.sep}`) ||
      !binPath.startsWith(`${etagDir}${path.sep}`)
    ) {
      return null;
    }
    return {
      originHash,
      key: `${originHash}::${etagKey}::${assetHash}`,
      originDir,
      etagDir,
      binPath,
      metaPath,
    };
  }

  private evictIfNeeded(protectedKey?: string): void {
    if (this.totalBytes <= this.maxBytes) return;
    const sorted = Array.from(this.index.values()).sort(
      (a, b) => a.lastAccessMs - b.lastAccessMs,
    );
    for (const rec of sorted) {
      if (this.totalBytes <= this.maxBytes) break;
      if (protectedKey && rec.key === protectedKey && sorted.length > 1) continue;
      this.deleteFiles(rec.binPath, rec.metaPath, rec.key);
    }
  }

  private deleteFiles(binPath: string, metaPath: string, key: string): void {
    const prev = this.index.get(key);
    if (prev) {
      this.index.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - prev.sizeBytes);
    }
    for (const target of [binPath, metaPath]) {
      try {
        const st = fs.lstatSync(target);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(target);
        }
      } catch {
        // 忽略已删除文件
      }
    }
  }
}

// ==============================
// 私有安全文件写入与哈希辅助
// ==============================

function sanitizeCacheDirSegment(rawEtag: string): string {
  // 对任意 ETag（可能含引号、W/、斜杠等）统一哈希为定长安全十六进制目录名，彻底消除路径穿越风险
  return crypto.createHash('sha256').update(rawEtag).digest('hex').slice(0, 32);
}

function normalizeSha256(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SHA256_HEX_RE.test(trimmed) ? trimmed : null;
}

function assertRegularOrMissing(filePath: string): void {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlink or non-regular file in plugin asset cache: ${filePath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}

function writeFileAtomically0600(filePath: string, data: Uint8Array): void {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(
    dir,
    `.verdor-plug-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmpPath, data, { mode: 0o600 });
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
      // 保留原始写入错误
    }
    throw err;
  }
}
