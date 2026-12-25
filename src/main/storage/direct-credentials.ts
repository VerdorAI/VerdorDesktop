/**
 * `[Main]` 零配置安全直连凭据（`vdir_` 令牌、钉扎叶证书指纹与 ECDSA P-256 SPKI 公钥）的
 * Electron `safeStorage` 加密持久化存储模块（`design/0082`）。
 *
 * @remarks
 * 镜像 {@link ./hub-session#HubSessionStore | HubSessionStore} 的安全红线与降级策略：
 * 1. **严禁明文落盘**：仅当操作系统密钥链加密可用（`safeStorage.isEncryptionAvailable() === true`）时，
 *    将密文信封以 `0600` 权限、同目录临时文件原子重命名方式写入 `direct_credentials.enc.json`；
 * 2. **无密钥链显式内存降级**：在测试环境或缺少系统 Keychain/Secret Service 时，
 *    绝不写任何明文到磁盘，自动降级为仅驻留进程内存，并令 `isPersistedInSecureStorage()` 返回 `false`；
 * 3. **拒绝符号链接**：读写与删除前严格经 `fs.lstatSync` 校验父目录与目标文件。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DirectEndpointHintDto, DirectLinkKind } from '../../shared/types/connection';
import type { SafeStorageAdapter } from './hub-session';

// ==============================
// 导出直连凭据存储契约、安全错误与存储类
// ==============================

/**
 * 持久化于 `safeStorage` 密文信封中的单台设备直连凭据记录。
 */
export interface StoredDirectCredential {
  /** 目标守护进程唯一标识（`daemon_id`）。 */
  readonly daemonId: string;
  /** Daemon 侧签发的客户端凭据槽位 ID。 */
  readonly credentialId: string;
  /** 每客户端专属长期直连 Bearer 令牌（`vdir_...`，仅允许经 `safeStorage` 加密或内存暂存）。 */
  readonly bearerToken: string;
  /** 脱敏令牌前缀（如 `vdir_Ab12Cd34`）。 */
  readonly tokenPrefix: string;
  /** 经 E2EE 或离线高熵配对钉扎的权威直连叶证书 SHA-256 指纹（小写 64 位十六进制）。 */
  readonly certSha256: string;
  /** 经 E2EE 或离线配对获取的 ECDSA P-256 SubjectPublicKeyInfo DER 公钥（Base64 编码）。 */
  readonly certSpkiDerB64: string;
  /** 最近一次经验签或 E2EE 核验通过的直连候选端点缓存（用于离线或 Hub 不可达时直连）。 */
  readonly cachedEndpoints: readonly DirectEndpointHintDto[];
  /** 凭据滑动过期时间戳（Unix 毫秒）。 */
  readonly expiresUnixMs: number;
  /** 最近一次写入或刷新时间戳（Unix 毫秒）。 */
  readonly updatedUnixMs: number;
}

/**
 * 直连凭据保存操作的返回状态摘要。
 */
export interface DirectCredentialsSaveResult {
  /** 为 `true` 表示已通过 `safeStorage` 加密落盘；为 `false` 表示已降级仅驻留内存。 */
  readonly persisted: boolean;
}

/**
 * `[Main]` 访问 `direct_credentials.enc.json` 时触发符号链接或文件类型校验失败的异常。
 */
export class DirectCredentialsSecurityError extends Error {
  public readonly code = 'DIRECT_CREDENTIALS_SECURITY_ERROR' as const;

  constructor(message: string) {
    super(`[DIRECT_CREDENTIALS_SECURITY_ERROR] ${message}`);
    this.name = 'DirectCredentialsSecurityError';
  }
}

/**
 * `[Main]` 按 `daemonId` 索引管理直连 `vdir_` 凭据的 Electron `safeStorage` 加密存储类。
 */
export class DirectCredentialsStore {
  private readonly filePath: string;
  private readonly safeStorage?: SafeStorageAdapter;
  private memoryFallback: Record<string, StoredDirectCredential> | null = null;
  private persistedInSecureStorage = false;

  /**
   * 构造直连凭据加密存储实例（构造阶段不触碰磁盘）。
   *
   * @param filePath - 密文信封绝对路径（通常为 `~/.verdor/desktop/direct_credentials.enc.json`）
   * @param safeStorage - Electron `safeStorage` 实例或单测注入适配器
   */
  constructor(filePath: string, safeStorage?: SafeStorageAdapter) {
    const trimmed = filePath.trim();
    if (!trimmed) {
      throw new Error('direct_credentials.enc.json filePath cannot be empty');
    }
    this.filePath = path.resolve(trimmed);
    this.safeStorage = safeStorage ?? resolveAmbientElectronSafeStorage();
  }

  /** 返回当前密文信封文件绝对路径。 */
  public getFilePath(): string {
    return this.filePath;
  }

  /** 返回当前宿主是否具备系统级 `safeStorage` 加密能力。 */
  public isSecureStorageAvailable(): boolean {
    if (!this.safeStorage) {
      return false;
    }
    try {
      return Boolean(this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  /** 返回当前直连凭据是否已通过系统安全存储加密落盘（内存降级或无密钥链时返回 `false`）。 */
  public isPersistedInSecureStorage(): boolean {
    if (!this.isSecureStorageAvailable()) {
      return false;
    }
    if (this.memoryFallback !== null) {
      return false;
    }
    return this.persistedInSecureStorage || fs.existsSync(this.filePath);
  }

  /** 按 `daemonId` 读取已保存的直连凭据副本；不存在或无法解密时返回 `null`。 */
  public get(daemonId: string): StoredDirectCredential | null {
    const key = daemonId.trim();
    if (!key) {
      return null;
    }
    const all = this.loadMap();
    const record = all[key];
    return record ? cloneCredential(record) : null;
  }

  /** 列出当前已持有直连凭据的全部 `daemonId`。 */
  public listDaemonIds(): string[] {
    return Object.keys(this.loadMap());
  }

  /**
   * 写入或更新指定 `daemonId` 的直连凭据；系统密钥链不可用时严格降级至内存，绝不写明文到磁盘。
   */
  public set(daemonId: string, cred: StoredDirectCredential): DirectCredentialsSaveResult {
    const key = daemonId.trim();
    if (!key) {
      throw new Error('Direct credential daemonId cannot be empty');
    }
    const validated = validateCredential({ ...cred, daemonId: key });
    if (!validated) {
      throw new Error(`Invalid direct credential payload for daemonId "${key}"`);
    }
    const all = this.loadMap();
    all[key] = validated;
    return this.saveMap(all);
  }

  /**
   * 仅刷新既有凭据的已核验候选端点缓存（不改动令牌与钉扎证书指纹）。
   */
  public updateCachedEndpoints(
    daemonId: string,
    endpoints: readonly DirectEndpointHintDto[],
    updatedUnixMs = Date.now(),
  ): boolean {
    const key = daemonId.trim();
    if (!key) {
      return false;
    }
    const all = this.loadMap();
    const existing = all[key];
    if (!existing) {
      return false;
    }
    all[key] = {
      ...existing,
      cachedEndpoints: sanitizeEndpoints(endpoints),
      updatedUnixMs: Math.floor(updatedUnixMs),
    };
    this.saveMap(all);
    return true;
  }

  /** 按 `daemonId` 删除直连凭据；不存在时返回 `false`。 */
  public delete(daemonId: string): boolean {
    const key = daemonId.trim();
    if (!key) {
      return false;
    }
    const all = this.loadMap();
    if (!Object.prototype.hasOwnProperty.call(all, key)) {
      return false;
    }
    delete all[key];
    if (Object.keys(all).length === 0) {
      this.clear();
    } else {
      this.saveMap(all);
    }
    return true;
  }

  /** 彻底清空内存降级缓存并安全删除磁盘密文信封文件。 */
  public clear(): void {
    this.memoryFallback = null;
    this.persistedInSecureStorage = false;
    assertNotSymlinkIfExists(path.dirname(this.filePath), 'directory');
    assertNotSymlinkIfExists(this.filePath, 'file');
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  // ==============================
  // 私有信封读写与校验辅助
  // ==============================

  private loadMap(): Record<string, StoredDirectCredential> {
    if (this.memoryFallback !== null) {
      const copy: Record<string, StoredDirectCredential> = {};
      for (const [k, v] of Object.entries(this.memoryFallback)) {
        copy[k] = cloneCredential(v);
      }
      return copy;
    }

    assertNotSymlinkIfExists(path.dirname(this.filePath), 'directory');
    assertNotSymlinkIfExists(this.filePath, 'file');

    if (!fs.existsSync(this.filePath)) {
      return {};
    }
    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      return {};
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const envelope = JSON.parse(raw) as Partial<EncryptedDirectCredentialsEnvelope>;
      if (
        !envelope ||
        envelope.version !== ENVELOPE_VERSION ||
        envelope.cipher !== ENVELOPE_CIPHER ||
        typeof envelope.ciphertextB64 !== 'string' ||
        !envelope.ciphertextB64.trim()
      ) {
        return {};
      }

      const encryptedBuf = Buffer.from(envelope.ciphertextB64, 'base64');
      const plainJson = this.safeStorage.decryptString(encryptedBuf);
      const parsed = JSON.parse(plainJson) as Partial<PersistedDirectCredentialsPayload>;
      if (
        !parsed ||
        parsed.version !== PAYLOAD_VERSION ||
        !parsed.credentials ||
        typeof parsed.credentials !== 'object' ||
        Array.isArray(parsed.credentials)
      ) {
        return {};
      }

      const result: Record<string, StoredDirectCredential> = {};
      for (const [rawKey, entry] of Object.entries(parsed.credentials)) {
        const validated = validateCredential({
          ...(entry as Partial<StoredDirectCredential>),
          daemonId: rawKey,
        });
        if (validated) {
          result[validated.daemonId] = validated;
        }
      }
      this.persistedInSecureStorage = true;
      return result;
    } catch (err) {
      if (err instanceof DirectCredentialsSecurityError) {
        throw err;
      }
      return {};
    }
  }

  private saveMap(map: Record<string, StoredDirectCredential>): DirectCredentialsSaveResult {
    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      const copy: Record<string, StoredDirectCredential> = {};
      for (const [k, v] of Object.entries(map)) {
        copy[k] = cloneCredential(v);
      }
      this.memoryFallback = copy;
      this.persistedInSecureStorage = false;
      return { persisted: false };
    }

    const payload: PersistedDirectCredentialsPayload = {
      version: PAYLOAD_VERSION,
      credentials: map,
    };
    const encrypted = this.safeStorage.encryptString(JSON.stringify(payload));
    const envelope: EncryptedDirectCredentialsEnvelope = {
      version: ENVELOPE_VERSION,
      cipher: ENVELOPE_CIPHER,
      ciphertextB64: encrypted.toString('base64'),
    };
    this.writeEnvelopeAtomically(envelope);
    this.memoryFallback = null;
    this.persistedInSecureStorage = true;
    return { persisted: true };
  }

  private writeEnvelopeAtomically(envelope: EncryptedDirectCredentialsEnvelope): void {
    const dir = path.dirname(this.filePath);
    ensurePrivateDirNoSymlink(dir);
    assertNotSymlinkIfExists(this.filePath, 'file');

    const tmpPath = path.join(
      dir,
      `.direct_credentials.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
    );
    const serialized = `${JSON.stringify(envelope, null, 2)}\n`;

    try {
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o600);
      }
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
// 私有信封结构与校验辅助
// ==============================

const ENVELOPE_VERSION = 1;
const PAYLOAD_VERSION = 1;
const ENVELOPE_CIPHER = 'electron-safeStorage';
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

interface EncryptedDirectCredentialsEnvelope {
  version: number;
  cipher: typeof ENVELOPE_CIPHER;
  ciphertextB64: string;
}

interface PersistedDirectCredentialsPayload {
  version: typeof PAYLOAD_VERSION;
  credentials: Record<string, StoredDirectCredential>;
}

function cloneCredential(cred: StoredDirectCredential): StoredDirectCredential {
  return {
    ...cred,
    cachedEndpoints: cred.cachedEndpoints.map((ep) => ({ kind: ep.kind, addr: ep.addr })),
  };
}

function sanitizeEndpoints(raw: unknown): DirectEndpointHintDto[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: DirectEndpointHintDto[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= 8) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as { kind?: unknown; addr?: unknown };
    const kind = rec.kind === 'lan' || rec.kind === 'tailscale' || rec.kind === 'custom'
      ? (rec.kind as DirectLinkKind)
      : null;
    const addr = typeof rec.addr === 'string' ? rec.addr.trim() : '';
    if (!kind || !addr || addr.length > 128) continue;
    const key = `${kind}|${addr}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, addr });
  }
  return out;
}

function validateCredential(
  input: Partial<StoredDirectCredential> | null | undefined,
): StoredDirectCredential | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const daemonId = typeof input.daemonId === 'string' ? input.daemonId.trim() : '';
  const credentialId = typeof input.credentialId === 'string' ? input.credentialId.trim() : '';
  const bearerToken = typeof input.bearerToken === 'string' ? input.bearerToken.trim() : '';
  const certSha256 =
    typeof input.certSha256 === 'string'
      ? input.certSha256.trim().replace(/^sha-?256[:=]/i, '').toLowerCase().replace(/:/g, '')
      : '';
  const certSpkiDerB64 =
    typeof input.certSpkiDerB64 === 'string' ? input.certSpkiDerB64.trim() : '';

  if (!daemonId || !credentialId || !bearerToken || !SHA256_HEX_RE.test(certSha256)) {
    return null;
  }

  const tokenPrefix =
    typeof input.tokenPrefix === 'string' && input.tokenPrefix.trim()
      ? input.tokenPrefix.trim().slice(0, 32)
      : bearerToken.slice(0, 12);
  const expiresUnixMs =
    typeof input.expiresUnixMs === 'number' && Number.isFinite(input.expiresUnixMs) && input.expiresUnixMs >= 0
      ? Math.floor(input.expiresUnixMs)
      : 0;
  const updatedUnixMs =
    typeof input.updatedUnixMs === 'number' && Number.isFinite(input.updatedUnixMs) && input.updatedUnixMs >= 0
      ? Math.floor(input.updatedUnixMs)
      : Date.now();

  return {
    daemonId,
    credentialId,
    bearerToken,
    tokenPrefix,
    certSha256,
    certSpkiDerB64,
    cachedEndpoints: sanitizeEndpoints(input.cachedEndpoints),
    expiresUnixMs,
    updatedUnixMs,
  };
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
    throw new DirectCredentialsSecurityError(`拒绝访问符号链接路径: ${targetPath}`);
  }
  if (expectedKind === 'file' && !stat.isFile()) {
    throw new DirectCredentialsSecurityError(`拒绝访问非普通文件目标: ${targetPath}`);
  }
  if (expectedKind === 'directory' && !stat.isDirectory()) {
    throw new DirectCredentialsSecurityError(`拒绝访问非目录父路径: ${targetPath}`);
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

function resolveAmbientElectronSafeStorage(): SafeStorageAdapter | undefined {
  if (!process.versions?.electron) {
    return undefined;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as { safeStorage?: SafeStorageAdapter };
    return electronMod?.safeStorage;
  } catch {
    return undefined;
  }
}
