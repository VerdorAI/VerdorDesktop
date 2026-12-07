/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）主进程 Connect Protocol JSON 客户端、一次性配对兑换与令牌轮换服务。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，使用 Node 22 原生 `fetch` 调用 `VerdorHub` 控制面
 * （`POST {hubUrl}/verdor.hub.v1.<Service>/<Method>`，零额外第三方 HTTP 客户端依赖）：
 * - 仅承接客户端最小闭环：`ClientPairingService.ExchangePairingKey`、`AuthService.RefreshToken`、
 *   `AuthService.Logout` 与 `NodeDirectoryService.{ListMyNodes,OpenRelaySession}`；
 * - 通过 {@link HubSessionStore}（Electron `safeStorage`）安全持久化 `hubUrl`、`grantId`、
 *   `clientName`、`user` 与加密 `refreshToken`，拒绝明文写盘；
 * - 内置单飞（Single-Flight）`RefreshToken` 自动轮换与 `unauthenticated` 自动续期重试一次机制；
 * - 当服务端吊销 `client_grant`（返回 HTTP 401 / `unauthenticated` / `ErrTokenRevoked`）时，
 *   立即清理本地凭证并标记会话为 `'expired'`，附带清晰的中文重配对提示；
 * - 结合 {@link KnownDaemonsStore} 在 `listMyNodes()` 中标注每台设备的本地 TOFU 公钥信任态。
 */

import os from 'node:os';
import type {
  HubDaemonTrustStatus,
  HubNodeInfo,
  HubSessionSummary,
  HubUserProfile,
} from '../../../shared/contracts/apis/hub';
import {
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  parseHubPairingInput,
  type KnownDaemonRecord,
} from '../../../shared/relay';
import { HubSessionStore, type PersistedHubSession } from '../../storage/hub-session';
import { KnownDaemonsStore } from '../../storage/known-daemons';

// ==============================
// 导出常量、内部中继票据模型与错误类
// ==============================

/** `access_token` 距离过期不足该阈值（30 秒）时提前触发 `RefreshToken` 轮换。 */
export const ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 解除配对时尽力调用远端 `Logout` 吊销 Refresh Token 的有界超时（3 秒），避免阻塞本地断链。 */
export const HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

const EXPIRED_GRANT_MESSAGE =
  '当前设备的 Hub 配对授权已失效或已被吊销，请前往 Hub 管理网页重新生成配对链接并重新配对。';

/**
 * `[Main]` `NodeDirectoryService.OpenRelaySession` 返回的一次性零知识中继会话票据与目标公钥。
 */
export interface HubOpenRelaySessionTicket {
  /** 归一化后的 VerdorHub 基础地址。 */
  readonly hubUrl: string;
  /** 目标守护进程节点 ID。 */
  readonly daemonId: string;
  /** 本次中继会话 ID。 */
  readonly sessionId: string;
  /** 仅能使用一次且 30 秒有效的客户端数据面 WSS 票据。 */
  readonly clientTicket: string;
  /** 32 字节 Curve25519 目标守护进程静态公钥原始字节。 */
  readonly daemonStaticPubKeyBytes: Uint8Array;
  /** 标准 Base64 编码的 32 字节静态公钥。 */
  readonly daemonStaticPubKeyB64: string;
  /** 8 位人类可读公钥短指纹（`XXXX-XXXX`）。 */
  readonly pubKeyFingerprint: string;
  /** 中继数据面 WebSocket 相对路径（默认 `/bridge/v1/relay/client`）。 */
  readonly relayWsPath: string;
  /** 票据过期时间（Unix 毫秒）。 */
  readonly expiresAtUnixMs: number;
}

/**
 * `[Main]` {@link HubRpcService} 初始化依赖配置。
 */
export interface HubRpcServiceOptions {
  /** 刷新凭证安全存储实例（Electron `safeStorage` 封装）。 */
  sessionStore?: HubSessionStore;
  /** 本地 `0600` `known_daemons.json` TOFU 信任库实例。 */
  knownDaemons?: KnownDaemonsStore;
  /** 可选自定义 `fetch` 实现（用于单元测试注入，默认使用 Node 22 原生 `globalThis.fetch`）。 */
  fetchImpl?: typeof globalThis.fetch;
  /** 可选时钟函数（用于单元测试控制令牌过期与刷新判定，默认 `Date.now`）。 */
  now?: () => number;
}

/**
 * `[Main]` 标识 `verdor.hub.v1` Connect Protocol RPC 失败的结构化异常（严格脱敏，绝不含凭证原文）。
 */
export class HubRpcError extends Error {
  /** Connect Protocol 规范化小写错误码（如 `'unauthenticated'`、`'permission_denied'`）。 */
  public readonly code: string;
  /** 对应的 HTTP 响应状态码（网络异常时为 `0`）。 */
  public readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 0) {
    const normalizedCode = (code || 'unknown').trim().toLowerCase();
    super(`[HUB_${normalizedCode.toUpperCase()}] ${message}`);
    this.name = 'HubRpcError';
    this.code = normalizedCode;
    this.httpStatus = httpStatus;
  }
}

// ==============================
// 导出 VerdorHub 主进程 RPC 服务类
// ==============================

/**
 * `[Main]` 管理 VerdorHub 客户端一次性配对接入、设备目录、令牌轮换与 TOFU 信任库的核心服务。
 */
export class HubRpcService {
  private readonly sessionStore: HubSessionStore | null;
  private readonly knownDaemons: KnownDaemonsStore | null;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;

  private loadedFromDisk = false;
  private hubUrl = '';
  private grantId = '';
  private clientName = '';
  private profile: HubUserProfile | null = null;
  private accessToken = '';
  private accessExpiresMs = 0;
  private refreshToken = '';
  private refreshExpiresMs = 0;
  private persistedInSecureStorage = false;
  private expiredReason: string | null = null;
  private refreshInFlight: Promise<string> | null = null;
  private sessionGeneration = 0;

  /**
   * 构造 VerdorHub RPC 服务实例。
   *
   * @param options - 可选凭证存储、TOFU 存储、`fetch` 与时钟依赖
   */
  constructor(options: HubRpcServiceOptions = {}) {
    this.sessionStore = options.sessionStore ?? null;
    this.knownDaemons = options.knownDaemons ?? null;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? (() => Date.now());
  }

  /** 返回当前单调递增的会话代际编号（用于隔离解除配对/重配对后的迟到异步结果）。 */
  public getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  /** 返回当前绑定的本地 TOFU 信任库实例（若未配置则返回 `null`）。 */
  public getKnownDaemonsStore(): KnownDaemonsStore | null {
    return this.knownDaemons;
  }

  /** 返回当前已配对会话对应的归一化 Hub 地址。 */
  public getActiveHubUrl(): string {
    this.ensureLoadedFromDisk();
    return this.accessToken || this.refreshToken ? this.hubUrl : '';
  }

  // ==============================
  // 客户端配对与会话管理（ClientPairingService / AuthService）
  // ==============================

  /**
   * 读取当前脱敏的 Hub 客户端配对会话摘要（绝不向渲染层暴露明文令牌）。
   */
  public async getSession(): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    return this.buildSessionSummary();
  }

  /**
   * 解析一次性配对链接（`https://host/#vhubp_...`）或裸配对密钥并调用 `ExchangePairingKey` 完成兑换接入。
   */
  public async pairWithLink(
    input: string,
    clientName?: string,
    fallbackHubUrl?: string,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    const parsed = parseHubPairingInput(input, fallbackHubUrl);
    const resolvedClientName = (clientName ?? '').trim() || os.hostname() || 'VerdorDesktop';
    const platform = `${process.platform}/${process.arch}`;

    const gen = this.advanceSessionGeneration();
    let raw: RawExchangePairingKeyResponse;
    try {
      raw = await this.invokeConnect<
        { pairingCode: string; clientName: string; platform: string },
        RawExchangePairingKeyResponse
      >(parsed.hubUrl, 'verdor.hub.v1.ClientPairingService', 'ExchangePairingKey', {
        pairingCode: parsed.pairingCode,
        clientName: resolvedClientName,
        platform,
      });
    } catch (err) {
      if (err instanceof HubRpcError) {
        if (err.code === 'unauthenticated') {
          throw new HubRpcError(
            'unauthenticated',
            '配对密钥无效或格式不受支持，请在 Hub 网页重新生成配对链接',
            err.httpStatus,
          );
        }
        if (err.code === 'failed_precondition') {
          throw new HubRpcError(
            'failed_precondition',
            '配对链接已过期、已被使用或已作废，请在 Hub 网页重新生成配对链接',
            err.httpStatus,
          );
        }
        if (err.code === 'resource_exhausted') {
          throw new HubRpcError(
            'resource_exhausted',
            '配对请求过于频繁，请稍后再试',
            err.httpStatus,
          );
        }
      }
      throw err;
    }

    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '配对会话状态已变更，本次配对结果已忽略');
    }

    if (!raw.tokens) {
      throw new HubRpcError('internal', '配对响应缺少有效会话令牌');
    }

    const grantId = typeof raw.grant?.grantId === 'string' ? raw.grant.grantId.trim() : '';
    const effectiveClientName =
      (typeof raw.grant?.clientName === 'string' ? raw.grant.clientName.trim() : '') ||
      resolvedClientName;

    this.applyFullTokens(parsed.hubUrl, raw.tokens, grantId, effectiveClientName);
    return this.buildSessionSummary();
  }

  /**
   * 解除当前客户端配对：同步推进代际并彻底清空内存与本地安全存储凭证，随后在有界短超时内尽力吊销远端 `refresh_token`。
   */
  public async unpair(): Promise<void> {
    this.ensureLoadedFromDisk();
    const targetUrl = this.hubUrl;
    const tokenToRevoke = this.refreshToken;

    this.advanceSessionGeneration();
    this.clearAllAuthState();

    if (targetUrl && tokenToRevoke) {
      try {
        await this.invokeConnect<{ refreshToken: string }, Record<string, never>>(
          targetUrl,
          'verdor.hub.v1.AuthService',
          'Logout',
          { refreshToken: tokenToRevoke },
          undefined,
          HUB_LOGOUT_REVOKE_TIMEOUT_MS,
        );
      } catch {
        // 即使网络离线、超时或令牌已被吊销，也确保本地已完成清理且绝不阻塞
      }
    }
  }

  // ==============================
  // 设备目录与零知识中继票据（NodeDirectoryService）
  // ==============================

  /**
   * 列出当前授权账号名下全部已登记设备，并结合本地 `known_daemons.json` 计算每台设备的 TOFU 信任态。
   */
  public async listMyNodes(): Promise<HubNodeInfo[]> {
    const raw = await this.invokeAuthenticated<
      Record<string, never>,
      { nodes?: RawNodeInfo[] }
    >('verdor.hub.v1.NodeDirectoryService', 'ListMyNodes', {});

    const currentHub = this.hubUrl;
    const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    return nodes.map((item) => {
      const daemonId = typeof item.daemonId === 'string' ? item.daemonId : '';
      const rawPubKeyB64 =
        typeof item.daemonStaticPubkey === 'string' ? item.daemonStaticPubkey.trim() : '';
      let canonicalPubKeyB64 = rawPubKeyB64;
      let fingerprint =
        typeof item.pubkeyFingerprint === 'string' ? item.pubkeyFingerprint.trim() : '';

      if (rawPubKeyB64) {
        try {
          const bytes = base64ToBytes(rawPubKeyB64);
          if (bytes.length === CURVE25519_PUBKEY_BYTES) {
            canonicalPubKeyB64 = bytesToBase64(bytes);
            if (!fingerprint) {
              fingerprint = formatPubKeyFingerprint(bytes);
            }
          }
        } catch {
          // 保留服务端原始值，由实际建连阶段严格校验长度
        }
      }

      let trustedFingerprint: string | null = null;
      let trustStatus: HubDaemonTrustStatus = 'unknown';
      if (this.knownDaemons && currentHub && daemonId) {
        try {
          const known = this.knownDaemons.get(currentHub, daemonId);
          if (known) {
            trustedFingerprint = known.fingerprint;
            trustStatus =
              canonicalPubKeyB64 && known.pubKeyB64 === canonicalPubKeyB64
                ? 'trusted'
                : 'mismatch';
          }
        } catch {
          // 读取异常不阻断目录展示，交由实际建连阶段硬阻断
        }
      }

      return {
        daemonId,
        hostname: typeof item.hostname === 'string' ? item.hostname : '',
        osArch: typeof item.osArch === 'string' ? item.osArch : '',
        daemonStaticPubKeyB64: canonicalPubKeyB64,
        pubKeyFingerprint: fingerprint,
        online: Boolean(item.online),
        lastSeenUnixMs: parseInt64(item.lastSeenUnixMs),
        relayTokenId: typeof item.relayTokenId === 'string' ? item.relayTokenId : '',
        trustedFingerprint,
        trustStatus,
      };
    });
  }

  /**
   * 向 VerdorHub 申请接入指定在线节点的一次性 `client_ticket` 与目标守护进程 32 字节静态公钥。
   */
  public async openRelaySession(daemonId: string): Promise<HubOpenRelaySessionTicket> {
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new HubRpcError('invalid_argument', '目标设备 ID（daemonId）不能为空');
    }
    const gen = this.sessionGeneration;
    const raw = await this.invokeAuthenticated<
      { daemonId: string },
      RawOpenRelaySessionResponse
    >('verdor.hub.v1.NodeDirectoryService', 'OpenRelaySession', {
      daemonId: trimmed,
    });
    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '配对会话已变更，已取消中继连接票据申请');
    }

    const clientTicket = typeof raw.clientTicket === 'string' ? raw.clientTicket.trim() : '';
    if (!clientTicket) {
      throw new HubRpcError('internal', 'VerdorHub 未返回有效的一次性中继票据');
    }

    const rawPubKeyB64 =
      typeof raw.daemonStaticPubkey === 'string' ? raw.daemonStaticPubkey.trim() : '';
    const pubKeyBytes = base64ToBytes(rawPubKeyB64);
    if (pubKeyBytes.length !== CURVE25519_PUBKEY_BYTES) {
      throw new HubRpcError(
        'internal',
        `目标设备静态公钥长度异常（期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际 ${pubKeyBytes.length} 字节）`,
      );
    }

    const canonicalPubKeyB64 = bytesToBase64(pubKeyBytes);
    const localFingerprint = formatPubKeyFingerprint(pubKeyBytes);
    const relayWsPath =
      typeof raw.relayWsPath === 'string' && raw.relayWsPath.trim()
        ? raw.relayWsPath.trim()
        : '/bridge/v1/relay/client';

    return {
      hubUrl: this.hubUrl,
      daemonId: trimmed,
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
      clientTicket,
      daemonStaticPubKeyBytes: pubKeyBytes,
      daemonStaticPubKeyB64: canonicalPubKeyB64,
      pubKeyFingerprint: localFingerprint,
      relayWsPath,
      expiresAtUnixMs: parseInt64(raw.expiresAtUnixMs),
    };
  }

  // ==============================
  // 本地 TOFU 信任库管理
  // ==============================

  /** 查询本地 `known_daemons.json` 指定设备的公钥钉扎记录。 */
  public async getKnownDaemonTrust(
    hubUrl: string,
    daemonId: string,
  ): Promise<KnownDaemonRecord | null> {
    if (!this.knownDaemons) {
      return null;
    }
    return this.knownDaemons.get(hubUrl, daemonId);
  }

  /** 在用户核对并二次确认后，显式写入或更新指定设备的本地 TOFU 信任记录。 */
  public async trustDaemonPubKey(
    hubUrl: string,
    daemonId: string,
    pubKeyB64: string,
  ): Promise<KnownDaemonRecord> {
    if (!this.knownDaemons) {
      throw new HubRpcError('failed_precondition', '本地 TOFU 信任库未初始化');
    }
    return this.knownDaemons.trustPubKey(hubUrl, daemonId, pubKeyB64, this.now());
  }

  /** 从本地 TOFU 信任库移除指定设备的已钉扎记录。 */
  public async forgetDaemonTrust(hubUrl: string, daemonId: string): Promise<boolean> {
    if (!this.knownDaemons) {
      return false;
    }
    return this.knownDaemons.delete(hubUrl, daemonId);
  }

  // ==============================
  // 私有会话状态机、自动刷新与 Connect 传输
  // ==============================

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    this.refreshInFlight = null;
    return this.sessionGeneration;
  }

  private ensureLoadedFromDisk(): void {
    if (this.loadedFromDisk) {
      return;
    }
    this.loadedFromDisk = true;
    if (!this.sessionStore) {
      return;
    }
    try {
      const persisted = this.sessionStore.load();
      if (persisted) {
        const safeHubUrl = assertSafeHubControlUrl(persisted.hubUrl);
        this.hubUrl = safeHubUrl;
        this.grantId = persisted.grantId ?? '';
        this.clientName = persisted.clientName ?? '';
        this.profile = {
          userId: persisted.userId,
          username: persisted.username,
          role: persisted.role,
        };
        this.refreshToken = persisted.refreshToken;
        this.refreshExpiresMs = persisted.refreshExpiresMs;
        this.persistedInSecureStorage = this.sessionStore.isSecureStorageAvailable();
        this.expiredReason = null;
      }
    } catch {
      // 安全检查异常（如符号链接或非安全地址）不静默放行，后续由显式配对重建会话
    }
  }

  private buildSessionSummary(): HubSessionSummary {
    const isPaired = Boolean(this.hubUrl && (this.accessToken || this.refreshToken));
    if (isPaired) {
      return {
        paired: true,
        status: 'paired',
        hubUrl: this.hubUrl,
        grantId: this.grantId,
        clientName: this.clientName,
        profile: this.profile ? { ...this.profile } : null,
        expiredReason: null,
        persistedInSecureStorage: this.persistedInSecureStorage,
      };
    }

    if (this.expiredReason) {
      return {
        paired: false,
        status: 'expired',
        hubUrl: this.hubUrl,
        grantId: '',
        clientName: this.clientName,
        profile: null,
        expiredReason: this.expiredReason,
        persistedInSecureStorage: false,
      };
    }

    return {
      paired: false,
      status: 'unauthenticated',
      hubUrl: '',
      grantId: '',
      clientName: '',
      profile: null,
      expiredReason: null,
      persistedInSecureStorage: false,
    };
  }

  private applyFullTokens(
    normalizedHubUrl: string,
    tokens: RawAuthTokens,
    grantId: string,
    clientName: string,
  ): void {
    const accessToken = typeof tokens.accessToken === 'string' ? tokens.accessToken.trim() : '';
    const refreshToken = typeof tokens.refreshToken === 'string' ? tokens.refreshToken.trim() : '';
    if (!accessToken) {
      throw new HubRpcError('internal', '服务端返回的会话令牌缺少访问凭据');
    }

    const user: HubUserProfile = {
      userId: typeof tokens.user?.userId === 'string' ? tokens.user.userId : this.profile?.userId ?? '',
      username:
        typeof tokens.user?.username === 'string' && tokens.user.username.trim()
          ? tokens.user.username.trim()
          : this.profile?.username || '',
      role: typeof tokens.user?.role === 'string' ? tokens.user.role : this.profile?.role ?? '',
    };

    const resolvedGrantId = grantId || this.grantId;
    const resolvedClientName = clientName || this.clientName;

    this.hubUrl = normalizedHubUrl;
    this.grantId = resolvedGrantId;
    this.clientName = resolvedClientName;
    this.profile = user;
    this.accessToken = accessToken;
    this.accessExpiresMs = parseInt64(tokens.accessExpiresMs);
    this.refreshToken = refreshToken;
    this.refreshExpiresMs = parseInt64(tokens.refreshExpiresMs);
    this.expiredReason = null;

    if (this.sessionStore && refreshToken) {
      const record: PersistedHubSession = {
        hubUrl: normalizedHubUrl,
        userId: user.userId,
        username: user.username,
        role: user.role,
        ...(resolvedGrantId ? { grantId: resolvedGrantId } : {}),
        ...(resolvedClientName ? { clientName: resolvedClientName } : {}),
        refreshToken,
        refreshExpiresMs: this.refreshExpiresMs,
      };
      const saved = this.sessionStore.save(record);
      this.persistedInSecureStorage = saved.persisted;
    } else {
      this.persistedInSecureStorage = false;
    }
  }

  private markSessionExpired(reason: string): void {
    const lastHubUrl = this.hubUrl;
    const lastClientName = this.clientName;
    this.clearAllAuthState();
    this.hubUrl = lastHubUrl;
    this.clientName = lastClientName;
    this.expiredReason = reason;
  }

  private clearAllAuthState(): void {
    this.hubUrl = '';
    this.grantId = '';
    this.clientName = '';
    this.profile = null;
    this.accessToken = '';
    this.accessExpiresMs = 0;
    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.persistedInSecureStorage = false;
    this.expiredReason = null;
    try {
      this.sessionStore?.clear();
    } catch {
      // 忽略清理异常
    }
  }

  private async ensureFreshAccessToken(forceRefresh = false): Promise<string> {
    this.ensureLoadedFromDisk();
    if (!this.hubUrl || (!this.accessToken && !this.refreshToken)) {
      throw new HubRpcError(
        'unauthenticated',
        this.expiredReason || '尚未配对 VerdorHub，请先粘贴配对链接完成配对',
      );
    }

    const nowMs = this.now();
    const accessValid =
      !forceRefresh &&
      Boolean(this.accessToken) &&
      (this.accessExpiresMs === 0 || nowMs + ACCESS_TOKEN_REFRESH_LEAD_MS < this.accessExpiresMs);

    if (accessValid) {
      return this.accessToken;
    }

    if (!this.refreshToken) {
      if (!forceRefresh && this.accessToken) {
        return this.accessToken;
      }
      this.markSessionExpired(EXPIRED_GRANT_MESSAGE);
      throw new HubRpcError('unauthenticated', EXPIRED_GRANT_MESSAGE);
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const hubUrl = this.hubUrl;
    const currentRefreshToken = this.refreshToken;
    const preservedGrantId = this.grantId;
    const preservedClientName = this.clientName;
    const gen = this.sessionGeneration;

    let task: Promise<string> | null = null;
    task = (async () => {
      try {
        const raw = await this.invokeConnect<
          { refreshToken: string },
          { tokens?: RawAuthTokens }
        >(hubUrl, 'verdor.hub.v1.AuthService', 'RefreshToken', {
          refreshToken: currentRefreshToken,
        });
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '配对会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.tokens) {
          this.markSessionExpired(EXPIRED_GRANT_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_GRANT_MESSAGE);
        }
        this.applyFullTokens(hubUrl, raw.tokens, preservedGrantId, preservedClientName);
        return this.accessToken;
      } catch (err) {
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '配对会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof HubRpcError &&
          (err.code === 'unauthenticated' || err.code === 'permission_denied' || err.httpStatus === 401)
        ) {
          this.markSessionExpired(EXPIRED_GRANT_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_GRANT_MESSAGE, err.httpStatus);
        }
        throw err;
      } finally {
        if (this.refreshInFlight === task) {
          this.refreshInFlight = null;
        }
      }
    })();

    this.refreshInFlight = task;
    return task;
  }

  private async invokeAuthenticated<TReq extends object, TRes>(
    service: string,
    method: string,
    payload: TReq,
  ): Promise<TRes> {
    const gen = this.sessionGeneration;
    const token = await this.ensureFreshAccessToken(false);
    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('unauthenticated', '配对会话已退出或切换');
    }
    const hubUrl = this.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        gen === this.sessionGeneration &&
        err instanceof HubRpcError &&
        (err.code === 'unauthenticated' || err.httpStatus === 401)
      ) {
        if (this.refreshToken) {
          const refreshed = await this.ensureFreshAccessToken(true);
          if (gen !== this.sessionGeneration) {
            throw new HubRpcError('unauthenticated', '配对会话已退出或切换');
          }
          try {
            return await this.invokeConnect<TReq, TRes>(
              this.hubUrl,
              service,
              method,
              payload,
              refreshed,
            );
          } catch (retryErr) {
            if (
              gen === this.sessionGeneration &&
              retryErr instanceof HubRpcError &&
              (retryErr.code === 'unauthenticated' || retryErr.httpStatus === 401)
            ) {
              this.markSessionExpired(EXPIRED_GRANT_MESSAGE);
              throw new HubRpcError('unauthenticated', EXPIRED_GRANT_MESSAGE, retryErr.httpStatus);
            }
            throw retryErr;
          }
        }
        this.markSessionExpired(EXPIRED_GRANT_MESSAGE);
        throw new HubRpcError('unauthenticated', EXPIRED_GRANT_MESSAGE, err.httpStatus);
      }
      throw err;
    }
  }

  private async invokeConnect<TReq extends object, TRes>(
    hubUrl: string,
    service: string,
    method: string,
    payload: TReq,
    bearerToken?: string,
    timeoutMs?: number,
  ): Promise<TRes> {
    if (typeof this.fetchImpl !== 'function') {
      throw new HubRpcError('internal', '当前运行时缺少 fetch 实现，无法访问 VerdorHub');
    }

    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
    };
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    const controller =
      typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController === 'function'
        ? new AbortController()
        : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let response: Response;
    try {
      response = await this.fetchImpl(`${safeHubUrl}/${service}/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
      throw new HubRpcError(
        'unavailable',
        `无法连接到 VerdorHub（${safeHubUrl}）：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }

    if (!response.ok) {
      let code = mapHttpStatusToConnectCode(response.status);
      let message = `VerdorHub 请求失败（HTTP ${response.status}）`;
      const rawText = await response.text().catch(() => '');
      if (rawText) {
        try {
          const errJson = JSON.parse(rawText) as { code?: unknown; message?: unknown };
          if (typeof errJson.code === 'string' && errJson.code.trim()) {
            code = errJson.code.trim().toLowerCase();
          }
          if (typeof errJson.message === 'string' && errJson.message.trim()) {
            message = errJson.message.trim();
          }
        } catch {
          message = rawText.slice(0, 300);
        }
      }
      throw new HubRpcError(code, message, response.status);
    }

    const text = await response.text();
    if (!text.trim()) {
      return {} as TRes;
    }
    try {
      return JSON.parse(text) as TRes;
    } catch {
      throw new HubRpcError('internal', `VerdorHub 响应 JSON 解析失败（${service}/${method}）`);
    }
  }
}

// ==============================
// 私有响应载荷接口与解析辅助
// ==============================

interface RawUserProfile {
  userId?: unknown;
  username?: unknown;
  role?: unknown;
}

interface RawAuthTokens {
  accessToken?: unknown;
  accessExpiresMs?: unknown;
  refreshToken?: unknown;
  refreshExpiresMs?: unknown;
  user?: RawUserProfile;
}

interface RawClientGrantInfo {
  grantId?: unknown;
  clientName?: unknown;
  platform?: unknown;
}

interface RawExchangePairingKeyResponse {
  tokens?: RawAuthTokens;
  grant?: RawClientGrantInfo;
  hubVersion?: unknown;
}

interface RawNodeInfo {
  daemonId?: unknown;
  hostname?: unknown;
  osArch?: unknown;
  daemonStaticPubkey?: unknown;
  pubkeyFingerprint?: unknown;
  online?: unknown;
  lastSeenUnixMs?: unknown;
  relayTokenId?: unknown;
}

interface RawOpenRelaySessionResponse {
  sessionId?: unknown;
  clientTicket?: unknown;
  daemonStaticPubkey?: unknown;
  pubkeyFingerprint?: unknown;
  relayWsPath?: unknown;
  expiresAtUnixMs?: unknown;
}

function parseInt64(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num)) {
      return Math.trunc(num);
    }
  }
  return 0;
}

function mapHttpStatusToConnectCode(status: number): string {
  switch (status) {
    case 400:
      return 'invalid_argument';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'permission_denied';
    case 404:
      return 'not_found';
    case 409:
      return 'already_exists';
    case 412:
      return 'failed_precondition';
    case 429:
      return 'resource_exhausted';
    case 503:
      return 'unavailable';
    default:
      return 'unknown';
  }
}
