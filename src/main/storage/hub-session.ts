/**
 * `[Main]` VerdorHub 账号刷新凭证的 Electron `safeStorage` 加密持久化存储模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`，
 * 负责安全保存 `{ hubUrl, userId, username, role, refreshToken }`。
 *
 * ## 安全红线与降级策略
 *
 * 1. **严禁明文落盘**：仅当操作系统密钥链加密可用（`safeStorage.isEncryptionAvailable() === true`）时，
 *    将密文信封以 `0600` 权限、同目录临时文件原子重命名方式写入 `hub_session.enc.json`；
 * 2. **无密钥链显式内存降级**：在测试环境或缺少系统 Keychain/Secret Service 的宿主机上，
 *    拒绝任何形式的明文写盘，自动降级为仅驻留当前进程内存，并通过 `persisted: false` 告知上层；
 * 3. **拒绝符号链接**：读写与删除前均通过 `fs.lstatSync` 校验父目录与目标文件，拒绝跟随符号链接；
 * 4. **受限 MFA 票据禁落盘**：`mfa_verify` / `mfa_enroll` 短期票据仅由上层服务暂存内存，绝不交由本模块持久化。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeHubUrl } from '../../shared/relay';

// ==============================
// 导出凭证模型、加密适配接口与存储类
// ==============================

/**
 * 与 Electron `safeStorage` 兼容的最小加密适配接口（便于纯 Node 单元测试注入）。
 */
export interface SafeStorageAdapter {
  /** 返回当前宿主系统密钥链加密服务是否可用。 */
  isEncryptionAvailable(): boolean;
  /** 使用系统密钥链加密明文字符串并返回密文缓冲。 */
  encryptString(plainText: string): Buffer;
  /** 使用系统密钥链解密密文缓冲并还原明文字符串。 */
  decryptString(encrypted: Buffer): string;
}

/**
 * 持久化至 `safeStorage` 的 VerdorHub 客户端配对授权凭证载荷（严禁用于存储明文访问令牌）。
 */
export interface PersistedHubSession {
  /** 凭证模式：`'daemon_token'` 为宿主机共用长期 `vhub_` 节点令牌；`'oauth'`（含省略兼容旧记录）为 OAuth2 刷新令牌。 */
  readonly authMode?: 'daemon_token' | 'oauth';
  /** 归一化后的 VerdorHub 服务地址。 */
  readonly hubUrl: string;
  /** 账号唯一标识。 */
  readonly userId: string;
  /** 所属用户名。 */
  readonly username: string;
  /** 账号角色。 */
  readonly role: string;
  /** 长期节点令牌 ID（`relay_tokens.id`）或 OAuth2 授权 ID（`oauth_grants.id`）；兼容旧版记录缺省为空。 */
  readonly grantId?: string;
  /** 用户设定的设备显示别名；兼容旧版记录缺省为空。 */
  readonly clientName?: string;
  /** OAuth2 模式下的可轮换刷新令牌（仅允许经 `safeStorage` 加密后落盘）。 */
  readonly refreshToken: string;
  /** 刷新令牌过期时间戳（Unix 毫秒，daemon_token 永不过期时为 `0`）。 */
  readonly refreshExpiresMs: number;
  /** 宿主机共用长期节点令牌明文（`vhub_...`，仅允许经 `safeStorage` 加密落盘，绝不回传渲染层）。 */
  readonly relayToken?: string;
}

/**
 * 持久化保存操作的返回状态摘要。
 */
export interface HubSessionSaveResult {
  /** 为 `true` 表示已通过 `safeStorage` 加密落盘；为 `false` 表示已显式降级为仅内存保存（未写明文磁盘）。 */
  readonly persisted: boolean;
}

/**
 * `[Main]` 访问 `hub_session.enc.json` 时触发符号链接或文件类型安全校验失败的异常。
 */
export class HubSessionSecurityError extends Error {
  /** 机器可读错误码。 */
  public readonly code = 'HUB_SESSION_SECURITY_ERROR' as const;

  constructor(message: string) {
    super(`[HUB_SESSION_SECURITY_ERROR] ${message}`);
    this.name = 'HubSessionSecurityError';
  }
}

/**
 * `[Main]` 基于 Electron `safeStorage` 的 VerdorHub 会话凭证存储管理器（支持多 Hub 凭证与 v1 单记录向后兼容）。
 */
export class HubSessionStore {
  private readonly filePath: string;
  private readonly safeStorage?: SafeStorageAdapter;
  private memoryFallback: PersistedHubSession[] | null = null;

  /**
   * 构造 Hub 凭证持久化存储实例。
   *
   * @param filePath - 密文信封落盘绝对路径（通常为 `~/.verdor/desktop/hub_session.enc.json`）
   * @param safeStorage - Electron `safeStorage` 实例或测试注入适配器；缺省时在 Electron 运行期尝试懒解析
   */
  constructor(filePath: string, safeStorage?: SafeStorageAdapter) {
    const trimmed = filePath.trim();
    if (!trimmed) {
      throw new Error('hub_session.enc.json filePath cannot be empty');
    }
    this.filePath = path.resolve(trimmed);
    this.safeStorage = safeStorage ?? resolveAmbientElectronSafeStorage();
  }

  /** 返回当前密文信封文件路径。 */
  public getFilePath(): string {
    return this.filePath;
  }

  /** 返回当前宿主是否具备 `safeStorage` 系统级加密落盘能力。 */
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

  /**
   * 读取全部已保存的 VerdorHub 凭证（优先内存降级缓存，其次解密磁盘密文信封；
   * 100% 兼容读取旧版 v1 单对象载荷与新版 v2 多 Hub 数组载荷，并按 `hubUrl` 去重）。
   *
   * @returns 合法的 {@link PersistedHubSession} 数组；不存在、密钥链不可用或密文损坏时返回空数组
   * @throws {@link HubSessionSecurityError} 当磁盘路径为符号链接或非法文件类型时抛出
   */
  public loadAll(): PersistedHubSession[] {
    if (this.memoryFallback) {
      return this.memoryFallback.map((item) => ({ ...item }));
    }

    assertNotSymlinkIfExists(path.dirname(this.filePath), 'directory');
    assertNotSymlinkIfExists(this.filePath, 'file');

    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      return [];
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const envelope = JSON.parse(raw) as Partial<EncryptedHubSessionEnvelope>;
      if (
        !envelope ||
        envelope.version !== ENVELOPE_VERSION ||
        envelope.cipher !== ENVELOPE_CIPHER ||
        typeof envelope.ciphertextB64 !== 'string' ||
        !envelope.ciphertextB64.trim()
      ) {
        return [];
      }

      const encryptedBuf = Buffer.from(envelope.ciphertextB64, 'base64');
      const plainJson = this.safeStorage.decryptString(encryptedBuf);
      const parsed = JSON.parse(plainJson) as unknown;

      if (
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { version?: unknown }).version === BUNDLE_PAYLOAD_VERSION &&
        Array.isArray((parsed as { sessions?: unknown }).sessions)
      ) {
        return deduplicateValidatedSessions(
          (parsed as { sessions: Partial<PersistedHubSession>[] }).sessions,
        );
      }

      const legacySingle = validatePersistedSession(parsed as Partial<PersistedHubSession>);
      return legacySingle ? [legacySingle] : [];
    } catch (err) {
      if (err instanceof HubSessionSecurityError) {
        throw err;
      }
      return [];
    }
  }

  /**
   * 读取已保存的首条 VerdorHub 凭证（向后兼容旧单会话调用方）。
   *
   * @returns 合法的 {@link PersistedHubSession}；不存在、密钥链不可用或密文损坏时返回 `null`
   * @throws {@link HubSessionSecurityError} 当磁盘路径为符号链接或非法文件类型时抛出
   */
  public load(): PersistedHubSession | null {
    const all = this.loadAll();
    return all.length > 0 ? all[0] : null;
  }

  /**
   * 原子保存多条 VerdorHub 刷新/节点凭证（v2 加密信封）；传入空数组时自动清理磁盘密文信封。
   *
   * @remarks
   * 当系统 `safeStorage` 可用时加密后原子落盘（`0600`）；若不可用，**绝不写入明文磁盘**，
   * 而是显式降级存入当前进程内存并返回 `{ persisted: false }`。
   *
   * @param sessions - 待保存的凭证列表（将按归一化 `hubUrl` 自动去重）
   * @returns 是否已加密落盘的状态摘要
   * @throws {@link HubSessionSecurityError} 当磁盘目标或父目录为符号链接时抛出
   */
  public saveAll(sessions: readonly PersistedHubSession[]): HubSessionSaveResult {
    if (sessions.length === 0) {
      this.clear();
      return { persisted: false };
    }

    const validated: PersistedHubSession[] = [];
    const seenIndex = new Map<string, number>();
    for (const item of sessions) {
      const next = validatePersistedSession(item);
      if (!next) {
        throw new Error('待保存的 VerdorHub 凭证缺少必要字段');
      }
      const existingIdx = seenIndex.get(next.hubUrl);
      if (existingIdx !== undefined) {
        validated[existingIdx] = next;
      } else {
        seenIndex.set(next.hubUrl, validated.length);
        validated.push(next);
      }
    }

    if (!this.isSecureStorageAvailable() || !this.safeStorage) {
      // 无系统安全存储时严格禁止明文落盘，显式降级至进程内存
      this.memoryFallback = validated;
      return { persisted: false };
    }

    const payload: PersistedHubSessionBundleV2 = {
      version: BUNDLE_PAYLOAD_VERSION,
      sessions: validated,
    };
    const encrypted = this.safeStorage.encryptString(JSON.stringify(payload));
    const envelope: EncryptedHubSessionEnvelope = {
      version: ENVELOPE_VERSION,
      cipher: ENVELOPE_CIPHER,
      ciphertextB64: encrypted.toString('base64'),
    };
    this.writeEnvelopeAtomically(envelope);
    this.memoryFallback = null;
    return { persisted: true };
  }

  /**
   * 安全保存单条 VerdorHub 刷新凭证（向后兼容旧单会话调用方）。
   *
   * @param session - 待保存的正式登录凭证
   * @returns 是否已加密落盘的状态摘要
   * @throws {@link HubSessionSecurityError} 当磁盘目标或父目录为符号链接时抛出
   */
  public save(session: PersistedHubSession): HubSessionSaveResult {
    return this.saveAll([session]);
  }

  /**
   * 彻底清空内存降级缓存并安全删除磁盘密文信封文件。
   *
   * @throws {@link HubSessionSecurityError} 当目标文件为符号链接时抛出
   */
  public clear(): void {
    this.memoryFallback = null;
    assertNotSymlinkIfExists(path.dirname(this.filePath), 'directory');
    assertNotSymlinkIfExists(this.filePath, 'file');
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  // ==============================
  // 私有原子落盘与校验辅助
  // ==============================

  private writeEnvelopeAtomically(envelope: EncryptedHubSessionEnvelope): void {
    const dir = path.dirname(this.filePath);
    ensurePrivateDirNoSymlink(dir);
    assertNotSymlinkIfExists(this.filePath, 'file');

    const tmpPath = path.join(
      dir,
      `.hub_session.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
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
// 私有信封结构与安全守卫辅助
// ==============================

const ENVELOPE_VERSION = 1;
const BUNDLE_PAYLOAD_VERSION = 2;
const ENVELOPE_CIPHER = 'electron-safeStorage';

interface EncryptedHubSessionEnvelope {
  version: number;
  cipher: typeof ENVELOPE_CIPHER;
  ciphertextB64: string;
}

interface PersistedHubSessionBundleV2 {
  version: typeof BUNDLE_PAYLOAD_VERSION;
  sessions: PersistedHubSession[];
}

function deduplicateValidatedSessions(
  rawList: readonly Partial<PersistedHubSession>[],
): PersistedHubSession[] {
  const result: PersistedHubSession[] = [];
  const seenIndex = new Map<string, number>();
  for (const item of rawList) {
    const validated = validatePersistedSession(item);
    if (!validated) {
      continue;
    }
    const existingIdx = seenIndex.get(validated.hubUrl);
    if (existingIdx !== undefined) {
      result[existingIdx] = validated;
    } else {
      seenIndex.set(validated.hubUrl, result.length);
      result.push(validated);
    }
  }
  return result;
}

function validatePersistedSession(
  input: Partial<PersistedHubSession> | null | undefined,
): PersistedHubSession | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const rawHubUrl = typeof input.hubUrl === 'string' ? input.hubUrl.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
  const relayToken = typeof input.relayToken === 'string' ? input.relayToken.trim() : '';
  const requestedMode = input.authMode;
  if (requestedMode !== undefined && requestedMode !== 'daemon_token' && requestedMode !== 'oauth') {
    return null;
  }
  const authMode = requestedMode ?? (relayToken ? 'daemon_token' : 'oauth');

  if (!rawHubUrl || !username) {
    return null;
  }
  if (authMode === 'daemon_token') {
    if (!relayToken || !relayToken.startsWith('vhub_')) {
      return null;
    }
  } else if (!refreshToken) {
    return null;
  }

  let hubUrl: string;
  try {
    hubUrl = normalizeHubUrl(rawHubUrl);
  } catch {
    return null;
  }
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const role = typeof input.role === 'string' ? input.role.trim() : '';
  const grantId = typeof input.grantId === 'string' ? input.grantId.trim() : '';
  const clientName = typeof input.clientName === 'string' ? input.clientName.trim() : '';
  const refreshExpiresMs =
    typeof input.refreshExpiresMs === 'number' && Number.isFinite(input.refreshExpiresMs)
      ? Math.floor(input.refreshExpiresMs)
      : 0;

  return {
    ...(requestedMode ? { authMode: requestedMode } : {}),
    hubUrl,
    userId,
    username,
    role,
    ...(grantId ? { grantId } : {}),
    ...(clientName ? { clientName } : {}),
    refreshToken,
    refreshExpiresMs,
    ...(relayToken ? { relayToken } : {}),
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
    throw new HubSessionSecurityError(`拒绝访问符号链接路径: ${targetPath}`);
  }
  if (expectedKind === 'file' && !stat.isFile()) {
    throw new HubSessionSecurityError(`拒绝访问非普通文件目标: ${targetPath}`);
  }
  if (expectedKind === 'directory' && !stat.isDirectory()) {
    throw new HubSessionSecurityError(`拒绝访问非目录父路径: ${targetPath}`);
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
    // 仅在 Electron 主进程运行期按需解析，确保纯 Node Vitest 测试环境零 Electron 加载依赖
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as { safeStorage?: SafeStorageAdapter };
    return electronMod?.safeStorage;
  } catch {
    return undefined;
  }
}
