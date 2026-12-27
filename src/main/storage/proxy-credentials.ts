/**
 * `[Main]` 本机桌面端网络代理认证凭据的 Electron `safeStorage` 加密持久化存储模块（`design/0089`）。
 *
 * @remarks
 * 严格落实 `design/0089 §5.1` 代理凭据安全防线：
 * 1. **物理分离与禁明文落盘**：仅在操作系统密钥链加密可用（`safeStorage.isEncryptionAvailable() === true`）
 *    时，以 `0600` 权限、同目录随机临时文件原子重命名方式将密文信封写入 `proxy_auth.enc.json`；
 *    系统无密钥链时严格降级为进程内存暂存，绝不向磁盘写入明文密码；
 * 2. **强绑定规范化端点签名键（`endpointKey`）**：`getForEndpoint(requestedEndpointKey)` 仅在
 *    已存储 `endpointKey === requestedEndpointKey` 精确匹配时返回凭据，协议/主机/端口任一变更均返回 `null`，
 *    彻底杜绝跨主机密码窃取；
 * 3. **拒绝符号链接**：读写与删除前经 `fs.lstatSync` 校验父目录与目标文件。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SafeStorageAdapter } from './hub-session';
import { ensurePrivateDir } from './store-sanitize';

// ==============================
// 导出代理凭据存储契约、安全错误与存储类
// ==============================

/**
 * 持久化于 `safeStorage` 密文信封中的本机网络代理认证凭据记录。
 */
export interface StoredProxyCredential {
  /** 强绑定的规范化代理端点签名键（由 `buildProxyEndpointKey` 生成）。 */
  readonly endpointKey: string;
  /** 代理认证用户名（允许空串以兼容单令牌认证代理）。 */
  readonly username: string;
  /** 代理认证明文密码（仅允许经 `safeStorage` 加密或内存暂存，绝不写进 `preferences.json`）。 */
  readonly password: string;
  /** 最近一次写入或更新时间戳（Unix 毫秒）。 */
  readonly updatedAtUnixMs: number;
}

/**
 * 代理凭据保存操作的返回状态摘要。
 */
export interface ProxyCredentialsSaveResult {
  /** 为 `true` 表示已通过 `safeStorage` 加密落盘；为 `false` 表示已降级仅驻留内存或已清空。 */
  readonly persisted: boolean;
}

/**
 * `[Main]` 访问 `proxy_auth.enc.json` 时触发符号链接或非法文件类型校验失败的异常。
 */
export class ProxyCredentialsSecurityError extends Error {
  public readonly code = 'PROXY_CREDENTIALS_SECURITY_ERROR' as const;

  constructor(message: string) {
    super(`[PROXY_CREDENTIALS_SECURITY_ERROR] ${message}`);
    this.name = 'ProxyCredentialsSecurityError';
  }
}

/**
 * `[Main]` 基于 Electron `safeStorage` 的端点强绑定代理认证凭据存储类。
 */
export class ProxyCredentialsStore {
  private readonly filePath: string;
  private readonly safeStorage?: SafeStorageAdapter;
  private memoryFallback: StoredProxyCredential | null | undefined = undefined;
  private persistedInSecureStorage = false;

  /**
   * 构造代理凭据加密存储实例（构造阶段不触碰磁盘）。
   *
   * @param filePath - 密文信封绝对路径（通常为 `~/.verdor/desktop/proxy_auth.enc.json`）
   * @param safeStorage - Electron `safeStorage` 实例或单测注入适配器
   */
  constructor(filePath: string, safeStorage?: SafeStorageAdapter) {
    const trimmed = filePath.trim();
    if (!trimmed) {
      throw new Error('proxy_auth.enc.json filePath cannot be empty');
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

  /** 返回当前凭据是否已通过系统安全存储加密落盘（内存降级或无密钥链时返回 `false`）。 */
  public isPersistedInSecureStorage(): boolean {
    if (!this.isSecureStorageAvailable()) {
      return false;
    }
    if (this.memoryFallback !== undefined) {
      return false;
    }
    return this.persistedInSecureStorage || fs.existsSync(this.filePath);
  }

  /**
   * 仅当已保存凭据的 `endpointKey` 与 `requestedEndpointKey` 精确相等时返回凭据副本；
   * 任何端点不一致、缺失或解密失败均返回 `null`，绝不跨端点复用密码。
   */
  public getForEndpoint(requestedEndpointKey: string): StoredProxyCredential | null {
    const expected = requestedEndpointKey.trim();
    if (!expected) {
      return null;
    }
    const stored = this.loadRaw();
    if (!stored || stored.endpointKey !== expected) {
      return null;
    }
    return { ...stored };
  }

  /**
   * 返回不含密码的脱敏凭据元信息摘要（用于判断旧端点是否已配置认证）。
   */
  public getMetadata(): {
    readonly configured: boolean;
    readonly endpointKey: string;
    readonly username: string;
  } {
    const stored = this.loadRaw();
    if (!stored) {
      return { configured: false, endpointKey: '', username: '' };
    }
    return {
      configured: Boolean(stored.password),
      endpointKey: stored.endpointKey,
      username: stored.username,
    };
  }

  /**
   * 写入绑定至指定 `endpointKey` 的代理认证凭据；若密码为空则执行安全清理。
   */
  public set(input: {
    readonly endpointKey: string;
    readonly username: string;
    readonly password: string;
    readonly updatedAtUnixMs?: number;
  }): ProxyCredentialsSaveResult {
    const endpointKey = input.endpointKey.trim();
    const password = input.password;
    if (!endpointKey || !password) {
      this.clear();
      return { persisted: false };
    }
    const record: StoredProxyCredential = {
      endpointKey,
      username: input.username.replace(/[\r\n\0]/g, '').trim().slice(0, 128),
      password,
      updatedAtUnixMs:
        typeof input.updatedAtUnixMs === 'number' &&
        Number.isFinite(input.updatedAtUnixMs) &&
        input.updatedAtUnixMs >= 0
          ? Math.floor(input.updatedAtUnixMs)
          : Date.now(),
    };
    return this.saveRaw(record);
  }

  /** 彻底清空内存降级缓存并安全删除磁盘密文信封文件。 */
  public clear(): void {
    this.memoryFallback = undefined;
    this.persistedInSecureStorage = false;
    assertAncestorDirsSafeIfExist(path.dirname(this.filePath));
    assertNotSymlinkIfExists(this.filePath, 'file');
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  // ==============================
  // 私有信封读写与安全校验辅助
  // ==============================

  private loadRaw(): StoredProxyCredential | null {
    if (this.memoryFallback !== undefined) {
      return this.memoryFallback ? { ...this.memoryFallback } : null;
    }

    assertAncestorDirsSafeIfExist(path.dirname(this.filePath));
    assertNotSymlinkIfExists(this.filePath, 'file');

    if (!fs.existsSync(this.filePath)) {
      return null;
    }
    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      return null;
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const envelope = JSON.parse(raw) as Partial<EncryptedProxyAuthEnvelope>;
      if (
        !envelope ||
        envelope.version !== ENVELOPE_VERSION ||
        envelope.cipher !== ENVELOPE_CIPHER ||
        typeof envelope.ciphertextB64 !== 'string' ||
        !envelope.ciphertextB64.trim()
      ) {
        return null;
      }

      const encryptedBuf = Buffer.from(envelope.ciphertextB64, 'base64');
      const plainJson = this.safeStorage.decryptString(encryptedBuf);
      const parsed = JSON.parse(plainJson) as Partial<PersistedProxyAuthPayload>;
      if (!parsed || parsed.version !== PAYLOAD_VERSION) {
        return null;
      }
      const validated = validateStoredProxyCredential(parsed.credential);
      if (validated) {
        this.persistedInSecureStorage = true;
      }
      return validated;
    } catch (err) {
      if (err instanceof ProxyCredentialsSecurityError) {
        throw err;
      }
      return null;
    }
  }

  private saveRaw(record: StoredProxyCredential): ProxyCredentialsSaveResult {
    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      this.memoryFallback = { ...record };
      this.persistedInSecureStorage = false;
      return { persisted: false };
    }

    const payload: PersistedProxyAuthPayload = {
      version: PAYLOAD_VERSION,
      credential: record,
    };
    const encrypted = this.safeStorage.encryptString(JSON.stringify(payload));
    const envelope: EncryptedProxyAuthEnvelope = {
      version: ENVELOPE_VERSION,
      cipher: ENVELOPE_CIPHER,
      ciphertextB64: encrypted.toString('base64'),
    };
    this.writeEnvelopeAtomically(envelope);
    this.memoryFallback = undefined;
    this.persistedInSecureStorage = true;
    return { persisted: true };
  }

  private writeEnvelopeAtomically(envelope: EncryptedProxyAuthEnvelope): void {
    const dir = path.dirname(this.filePath);
    ensurePrivateDirNoSymlink(dir);
    assertNotSymlinkIfExists(this.filePath, 'file');

    const tmpPath = path.join(
      dir,
      `.proxy_auth.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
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
// 私有信封结构与路径安全辅助
// ==============================

const ENVELOPE_VERSION = 1;
const PAYLOAD_VERSION = 1;
const ENVELOPE_CIPHER = 'electron-safeStorage';

interface EncryptedProxyAuthEnvelope {
  version: number;
  cipher: typeof ENVELOPE_CIPHER;
  ciphertextB64: string;
}

interface PersistedProxyAuthPayload {
  version: typeof PAYLOAD_VERSION;
  credential: StoredProxyCredential;
}

function validateStoredProxyCredential(
  input: Partial<StoredProxyCredential> | null | undefined,
): StoredProxyCredential | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const endpointKey = typeof input.endpointKey === 'string' ? input.endpointKey.trim() : '';
  const username =
    typeof input.username === 'string'
      ? input.username.replace(/[\r\n\0]/g, '').trim().slice(0, 128)
      : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (!endpointKey || !password) {
    return null;
  }
  const updatedAtUnixMs =
    typeof input.updatedAtUnixMs === 'number' &&
    Number.isFinite(input.updatedAtUnixMs) &&
    input.updatedAtUnixMs >= 0
      ? Math.floor(input.updatedAtUnixMs)
      : 0;
  return {
    endpointKey,
    username,
    password,
    updatedAtUnixMs,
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
    throw new ProxyCredentialsSecurityError(`拒绝访问符号链接路径: ${targetPath}`);
  }
  if (expectedKind === 'file' && !stat.isFile()) {
    throw new ProxyCredentialsSecurityError(`拒绝访问非普通文件目标: ${targetPath}`);
  }
  if (expectedKind === 'directory' && !stat.isDirectory()) {
    throw new ProxyCredentialsSecurityError(`拒绝访问非目录父路径: ${targetPath}`);
  }
}

function assertAncestorDirsSafeIfExist(dirPath: string): void {
  const target = path.resolve(dirPath);
  const parsed = path.parse(target);
  const rel = target.slice(parsed.root.length);
  const parts = rel.split(path.sep).filter(Boolean);
  let acc = parsed.root;
  for (const part of parts) {
    acc = path.join(acc, part);
    const isDarwinSysLink =
      process.platform === 'darwin' && (acc === '/tmp' || acc === '/var' || acc === '/etc');
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(acc);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }
    if (stat.isSymbolicLink()) {
      if (isDarwinSysLink) {
        continue;
      }
      throw new ProxyCredentialsSecurityError(`拒绝访问符号链接父路径: ${acc}`);
    }
    if (!stat.isDirectory()) {
      throw new ProxyCredentialsSecurityError(`拒绝访问非目录父路径: ${acc}`);
    }
  }
  if (process.platform !== 'win32' && typeof process.geteuid === 'function') {
    try {
      const targetStat = fs.lstatSync(target);
      const euid = process.geteuid();
      if (euid !== 0 && targetStat.uid !== euid) {
        throw new ProxyCredentialsSecurityError(
          `目录属主不匹配 (${target}: uid=${targetStat.uid}, euid=${euid})`,
        );
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }
}

function ensurePrivateDirNoSymlink(dirPath: string): void {
  try {
    ensurePrivateDir(dirPath);
  } catch (err) {
    if (err instanceof ProxyCredentialsSecurityError) {
      throw err;
    }
    throw new ProxyCredentialsSecurityError(
      err instanceof Error ? err.message : String(err),
    );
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
