/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）主进程双路径接入与中继客户端服务。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，严格对齐单节点令牌 + OAuth2 PKCE 架构契约（`plan/0036`）：
 * 1. **宿主机接入（唯一长期 `vhub_` 节点令牌）**：
 *    - `pairWithLink()` 先通过 {@link LocalDaemonHubBridge} 确认本机持久化后台服务在线并采集 `daemonId`，
 *      再调用 `DaemonPairingService.ExchangeDaemonPairingKey` 将 `vhubn_` 临时配对码原子兑换为唯一长期 `vhub_`；
 *    - 同步调用本机 `ConfigService.SetHubRelayConfig` 使后台守护上线 Hub，同时由主进程 `safeStorage`
 *      安全加密托管同一把 `vhub_` 凭证供本机桌面端直接调用 `NodeDirectoryService.{ListMyNodes,OpenRelaySession}`；
 * 2. **纯控制机接入（Built-in OAuth2 + PKCE `S256`）**：
 *    - `loginWithOAuth()` 仅绑定本机 `127.0.0.1:0` 临时回调端口，打开系统浏览器完成 Hub 登录与 MFA 确认后，
 *      通过 `POST /oauth/token` 换取 `scope=oauth` 双令牌；支持单飞（Single-Flight）`refresh_token` 轮换；
 * 3. **即时吊销同步失效**：
 *    - 当 Hub 吊销该 `vhub_` 节点令牌或 `oauth_grant` 时，`ListMyNodes` / `OpenRelaySession` 返回 `401 / unauthenticated`，
 *      主进程立即清理本地安全凭据并将会话标记为 `'expired'`。
 */

import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import type {
  HubAuthMode,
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
// 导出常量、桥接契约、中继票据与错误类
// ==============================

/** `access_token` 距离过期不足该阈值（30 秒）时提前触发 OAuth2 `refresh_token` 轮换。 */
export const ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 解除配对时尽力调用远端 `/oauth/revoke` 吊销 OAuth Refresh Token 的有界超时（3 秒），避免阻塞本地断链。 */
export const HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

/** Electron 主进程等待浏览器 OAuth2 回调完成的最长等待窗口（5 分钟）。 */
export const DEFAULT_OAUTH_CALLBACK_TIMEOUT_MS = 300_000;

const EXPIRED_OAUTH_MESSAGE =
  '当前控制端的 Hub OAuth2 授权已失效或已被吊销，请重新登录 VerdorHub 账号。';
const EXPIRED_DAEMON_TOKEN_MESSAGE =
  '当前主机的 Hub 节点令牌已失效或已被吊销，请在 Hub 管理网页重新生成节点配对链接并重新接入。';

/**
 * `[Main]` 宿主机本地持久化后台服务（`ConfigService`）适配桥接，供节点配对兑牌前后联动。
 */
export interface LocalDaemonHubBridge {
  /** 探测本机持久化后台节点身份信息（不可用或处于 `--ephemeral` 临时运行时返回 `null`）。 */
  probePersistentIdentity(): Promise<{
    daemonId: string;
    hostname: string;
    osArch: string;
  } | null>;
  /** 向本机持久化后台下发（或清除）Hub 地址与长期 `vhub_` 节点令牌并触发热重连。 */
  setHubRelayConfig(config: {
    hubEndpoint: string;
    relayToken: string;
    clear?: boolean;
  }): Promise<void>;
}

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
  /** 敏感凭据安全存储实例（Electron `safeStorage` 封装）。 */
  sessionStore?: HubSessionStore;
  /** 本地 `0600` `known_daemons.json` TOFU 信任库实例。 */
  knownDaemons?: KnownDaemonsStore;
  /** 本机持久化后台服务桥接（用于宿主机 `vhubn_` -> `vhub_` 节点接入与配置下发）。 */
  localDaemon?: LocalDaemonHubBridge;
  /** 打开外部系统浏览器承接 OAuth2 授权页的注入回调（默认尝试解析 Electron `shell.openExternal`）。 */
  openExternalUrl?: (url: string) => Promise<void> | void;
  /** OAuth2 浏览器授权等待超时（毫秒，默认 5 分钟；单元测试可调小）。 */
  oauthCallbackTimeoutMs?: number;
  /** 可选自定义 `fetch` 实现（用于单元测试注入，默认使用 Node 22 原生 `globalThis.fetch`）。 */
  fetchImpl?: typeof globalThis.fetch;
  /** 可选时钟函数（用于单元测试控制令牌过期与刷新判定，默认 `Date.now`）。 */
  now?: () => number;
}

/**
 * `[Main]` 标识 `verdor.hub.v1` 控制面与 OAuth2 RPC 失败的结构化异常（严格脱敏，绝不含凭证原文）。
 */
export class HubRpcError extends Error {
  /** 规范化小写错误码（如 `'unauthenticated'`、`'permission_denied'`）。 */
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
 * `[Main]` 管理 VerdorHub 宿主机长期 `vhub_` 节点配对、纯控制机 OAuth2 登录、设备目录与 TOFU 信任库的核心服务。
 */
export class HubRpcService {
  private readonly sessionStore: HubSessionStore | null;
  private readonly knownDaemons: KnownDaemonsStore | null;
  private readonly localDaemon: LocalDaemonHubBridge | null;
  private readonly openExternalUrlFn?: (url: string) => Promise<void> | void;
  private readonly oauthCallbackTimeoutMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;

  private loadedFromDisk = false;
  private authMode: HubAuthMode = 'none';
  private hubUrl = '';
  private grantId = '';
  private clientName = '';
  private profile: HubUserProfile | null = null;
  private accessToken = '';
  private accessExpiresMs = 0;
  private refreshToken = '';
  private refreshExpiresMs = 0;
  private relayToken = '';
  private persistedInSecureStorage = false;
  private expiredReason: string | null = null;
  private refreshInFlight: Promise<string> | null = null;
  private cancelPendingOAuth: (() => void) | null = null;
  private sessionGeneration = 0;

  /**
   * 构造 VerdorHub RPC 服务实例。
   *
   * @param options - 可选凭证存储、TOFU 存储、本地后台桥接、`fetch` 与时钟依赖
   */
  constructor(options: HubRpcServiceOptions = {}) {
    this.sessionStore = options.sessionStore ?? null;
    this.knownDaemons = options.knownDaemons ?? null;
    this.localDaemon = options.localDaemon ?? null;
    this.openExternalUrlFn = options.openExternalUrl;
    this.oauthCallbackTimeoutMs =
      options.oauthCallbackTimeoutMs && options.oauthCallbackTimeoutMs > 0
        ? options.oauthCallbackTimeoutMs
        : DEFAULT_OAUTH_CALLBACK_TIMEOUT_MS;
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

  /** 返回当前已接入会话对应的归一化 Hub 地址。 */
  public getActiveHubUrl(): string {
    this.ensureLoadedFromDisk();
    return this.relayToken || this.accessToken || this.refreshToken ? this.hubUrl : '';
  }

  // ==============================
  // 宿主机节点配对、OAuth2 PKCE 与会话管理
  // ==============================

  /**
   * 读取当前脱敏的 Hub 会话摘要（绝不向渲染层暴露明文 `vhub_` 或 OAuth 令牌）。
   */
  public async getSession(): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    return this.buildSessionSummary();
  }

  /**
   * 宿主机模式：解析节点一次性配对链接（`https://host/#vhubn_...`）或裸密钥，
   * 核验本机持久化后台服务在线后调用 `ExchangeDaemonPairingKey` 获取唯一长期 `vhub_` 节点令牌，
   * 同步配置本机后台上线 Hub，并在本主进程加密托管同一 `vhub_` 供直接远程连接其他节点。
   */
  public async pairWithLink(
    input: string,
    clientName?: string,
    fallbackHubUrl?: string,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    const parsed = parseHubPairingInput(input, fallbackHubUrl);

    if (!this.localDaemon) {
      throw new HubRpcError(
        'failed_precondition',
        '未检测到本机后台服务控制通道，无法执行节点配对；纯控制端请使用 OAuth2 登录。',
      );
    }

    const identity = await this.localDaemon.probePersistentIdentity();
    if (!identity || !identity.daemonId.trim()) {
      throw new HubRpcError(
        'failed_precondition',
        '未检测到正在运行的本机后台服务（或当前为临时随用模式）。请先启动本机后台服务，或改用 OAuth2 登录。',
      );
    }

    const resolvedLabel =
      (clientName ?? '').trim() || identity.hostname.trim() || os.hostname() || 'VerdorDesktop';
    const osArch = identity.osArch.trim() || `${process.platform}/${process.arch}`;

    const gen = this.advanceSessionGeneration();
    let raw: RawExchangeDaemonPairingKeyResponse;
    try {
      raw = await this.invokeConnect<
        {
          pairingCode: string;
          daemonId: string;
          hostname: string;
          osArch: string;
          label: string;
        },
        RawExchangeDaemonPairingKeyResponse
      >(parsed.hubUrl, 'verdor.hub.v1.DaemonPairingService', 'ExchangeDaemonPairingKey', {
        pairingCode: parsed.pairingCode,
        daemonId: identity.daemonId.trim(),
        hostname: identity.hostname.trim() || os.hostname() || 'localhost',
        osArch,
        label: resolvedLabel,
      });
    } catch (err) {
      if (err instanceof HubRpcError) {
        if (err.code === 'unauthenticated') {
          throw new HubRpcError(
            'unauthenticated',
            '节点配对密钥无效或格式不受支持，请在 Hub 管理网页重新生成节点配对链接',
            err.httpStatus,
          );
        }
        if (err.code === 'failed_precondition') {
          throw new HubRpcError(
            'failed_precondition',
            '节点配对链接已过期、已被兑换或已作废，请在 Hub 管理网页重新生成',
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
      throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
    }

    const relayToken = typeof raw.relayToken === 'string' ? raw.relayToken.trim() : '';
    if (!relayToken || !relayToken.startsWith('vhub_')) {
      throw new HubRpcError('internal', '节点配对响应缺少有效的长期 vhub_ 节点令牌');
    }

    try {
      await this.localDaemon.setHubRelayConfig({
        hubEndpoint: parsed.hubUrl,
        relayToken,
        clear: false,
      });
    } catch (err) {
      const sanitized = redactTokenFromText(
        err instanceof Error ? err.message : String(err),
        relayToken,
      );
      throw new HubRpcError(
        'internal',
        `已获取节点长期令牌，但写入本机后台配置失败：${sanitized}`,
      );
    }

    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
    }

    const tokenId = typeof raw.token?.tokenId === 'string' ? raw.token.tokenId.trim() : '';
    const effectiveLabel =
      (typeof raw.token?.label === 'string' ? raw.token.label.trim() : '') || resolvedLabel;
    const username =
      (typeof raw.username === 'string' ? raw.username.trim() : '') || 'owner';

    this.applyDaemonTokenSession(parsed.hubUrl, relayToken, tokenId, effectiveLabel, {
      userId: '',
      username,
      role: 'owner',
    });
    return this.buildSessionSummary();
  }

  /**
   * 纯控制端模式：发起 Hub 内置 OAuth2 + PKCE（`S256`）授权流程。
   * 仅绑定 `127.0.0.1:0` 临时回调监听，打开系统浏览器 `/oauth/authorize` 完成登录与 MFA，
   * 随后经 `POST /oauth/token` 换取 `scope=oauth` 双令牌。
   */
  public async loginWithOAuth(hubUrl: string, deviceName?: string): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    const resolvedDevice = (deviceName ?? '').trim() || os.hostname() || 'VerdorDesktop（纯控制端）';
    const openExternal = this.resolveOpenExternalUrl();

    const gen = this.advanceSessionGeneration();
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('base64url');

    const callbackSession = await this.startLoopbackOAuthCallbackServer(state, gen);
    const redirectUri = callbackSession.redirectUri;

    const authUrl = new URL(`${safeHubUrl}/oauth/authorize`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', 'verdor-desktop');
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('scope', 'relay');
    authUrl.searchParams.set('device_name', resolvedDevice);

    try {
      await Promise.resolve(openExternal(authUrl.toString()));
    } catch (err) {
      callbackSession.cancel('无法打开系统浏览器前往 VerdorHub 授权页面');
      throw new HubRpcError(
        'unavailable',
        `无法启动系统浏览器完成 OAuth2 登录：${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const code = await callbackSession.waitForCode;
    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '登录会话状态已变更，已取消 OAuth2 登录');
    }

    const tokenResp = await this.postOAuthForm<RawOAuthTokenResponse>(safeHubUrl, '/oauth/token', {
      grant_type: 'authorization_code',
      client_id: 'verdor-desktop',
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      platform: `${process.platform}/${process.arch}`,
    });

    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '登录会话状态已变更，本次 OAuth2 令牌已丢弃');
    }

    this.applyOAuthTokenResponse(safeHubUrl, tokenResp, resolvedDevice);
    return this.buildSessionSummary();
  }

  /**
   * 解除当前节点或控制端接入：同步推进代际并彻底清空内存与安全存储凭证，
   * 若为 `oauth` 则尽力调用 `/oauth/revoke`；若为 `daemon_token` 则尽力清理本机后台服务 Hub 配置。
   */
  public async unpair(): Promise<void> {
    this.ensureLoadedFromDisk();
    const prevMode = this.authMode;
    const targetUrl = this.hubUrl;
    const tokenToRevoke = this.refreshToken;

    this.advanceSessionGeneration();
    this.clearAllAuthState();

    if (prevMode === 'oauth' && targetUrl && tokenToRevoke) {
      try {
        await this.postOAuthForm<Record<string, unknown>>(
          targetUrl,
          '/oauth/revoke',
          { token: tokenToRevoke },
          HUB_LOGOUT_REVOKE_TIMEOUT_MS,
        );
      } catch {
        // 即使网络离线、超时或令牌已被吊销，也确保本地已完成清理且绝不阻塞
      }
      return;
    }

    if (prevMode === 'daemon_token' && this.localDaemon) {
      try {
        await this.localDaemon.setHubRelayConfig({
          hubEndpoint: '',
          relayToken: '',
          clear: true,
        });
      } catch {
        // 本机后台未运行或已停止时忽略远端清理异常，绝不阻塞本地凭证清除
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
      throw new HubRpcError('cancelled', '接入会话已变更，已取消中继连接票据申请');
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
  // 私有会话状态机、OAuth2 回调与传输助手
  // ==============================

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    this.refreshInFlight = null;
    if (this.cancelPendingOAuth) {
      const abortFn = this.cancelPendingOAuth;
      this.cancelPendingOAuth = null;
      abortFn();
    }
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
        const mode: HubAuthMode =
          persisted.authMode ?? (persisted.relayToken ? 'daemon_token' : 'oauth');
        this.authMode = mode;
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
        this.relayToken = persisted.relayToken ?? '';
        this.persistedInSecureStorage = this.sessionStore.isSecureStorageAvailable();
        this.expiredReason = null;
      }
    } catch {
      // 安全检查异常（如符号链接或非安全地址）不静默放行，后续由显式接入/登录重建会话
    }
  }

  private buildSessionSummary(): HubSessionSummary {
    const isPaired = Boolean(
      this.hubUrl &&
        ((this.authMode === 'daemon_token' && this.relayToken) ||
          (this.authMode === 'oauth' && (this.accessToken || this.refreshToken))),
    );
    if (isPaired) {
      return {
        paired: true,
        status: 'paired',
        authMode: this.authMode,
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
        authMode: 'none',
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
      authMode: 'none',
      hubUrl: '',
      grantId: '',
      clientName: '',
      profile: null,
      expiredReason: null,
      persistedInSecureStorage: false,
    };
  }

  private applyDaemonTokenSession(
    normalizedHubUrl: string,
    relayToken: string,
    tokenId: string,
    clientName: string,
    profile: HubUserProfile,
  ): void {
    this.authMode = 'daemon_token';
    this.hubUrl = normalizedHubUrl;
    this.grantId = tokenId;
    this.clientName = clientName;
    this.profile = profile;
    this.relayToken = relayToken;
    this.accessToken = '';
    this.accessExpiresMs = 0;
    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.expiredReason = null;

    if (this.sessionStore) {
      const record: PersistedHubSession = {
        authMode: 'daemon_token',
        hubUrl: normalizedHubUrl,
        userId: profile.userId,
        username: profile.username,
        role: profile.role,
        ...(tokenId ? { grantId: tokenId } : {}),
        ...(clientName ? { clientName } : {}),
        refreshToken: '',
        refreshExpiresMs: 0,
        relayToken,
      };
      const saved = this.sessionStore.save(record);
      this.persistedInSecureStorage = saved.persisted;
    } else {
      this.persistedInSecureStorage = false;
    }
  }

  private applyOAuthTokenResponse(
    normalizedHubUrl: string,
    resp: RawOAuthTokenResponse,
    deviceName: string,
  ): void {
    const accessToken = typeof resp.access_token === 'string' ? resp.access_token.trim() : '';
    const refreshToken = typeof resp.refresh_token === 'string' ? resp.refresh_token.trim() : '';
    if (!accessToken) {
      throw new HubRpcError('internal', 'OAuth2 令牌响应缺少 access_token');
    }

    const user: HubUserProfile = {
      userId: typeof resp.user_id === 'string' ? resp.user_id : this.profile?.userId ?? '',
      username:
        typeof resp.username === 'string' && resp.username.trim()
          ? resp.username.trim()
          : this.profile?.username || 'owner',
      role: typeof resp.role === 'string' ? resp.role : this.profile?.role ?? 'owner',
    };

    const resolvedGrantId =
      (typeof resp.grant_id === 'string' ? resp.grant_id.trim() : '') || this.grantId;
    const resolvedDevice = deviceName || this.clientName;

    this.authMode = 'oauth';
    this.hubUrl = normalizedHubUrl;
    this.grantId = resolvedGrantId;
    this.clientName = resolvedDevice;
    this.profile = user;
    this.relayToken = '';
    this.accessToken = accessToken;
    this.accessExpiresMs = parseInt64(resp.access_expires_ms);
    this.refreshToken = refreshToken;
    this.refreshExpiresMs = parseInt64(resp.refresh_expires_ms);
    this.expiredReason = null;

    if (this.sessionStore && refreshToken) {
      const record: PersistedHubSession = {
        authMode: 'oauth',
        hubUrl: normalizedHubUrl,
        userId: user.userId,
        username: user.username,
        role: user.role,
        ...(resolvedGrantId ? { grantId: resolvedGrantId } : {}),
        ...(resolvedDevice ? { clientName: resolvedDevice } : {}),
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
    this.authMode = 'none';
    this.hubUrl = '';
    this.grantId = '';
    this.clientName = '';
    this.profile = null;
    this.relayToken = '';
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

  private expiredMessageForCurrentMode(): string {
    return this.authMode === 'daemon_token'
      ? EXPIRED_DAEMON_TOKEN_MESSAGE
      : EXPIRED_OAUTH_MESSAGE;
  }

  private async ensureFreshAccessToken(forceRefresh = false): Promise<string> {
    this.ensureLoadedFromDisk();
    if (this.authMode === 'daemon_token') {
      if (!this.hubUrl || !this.relayToken) {
        throw new HubRpcError('unauthenticated', this.expiredReason || EXPIRED_DAEMON_TOKEN_MESSAGE);
      }
      return this.relayToken;
    }

    if (!this.hubUrl || (!this.accessToken && !this.refreshToken)) {
      throw new HubRpcError(
        'unauthenticated',
        this.expiredReason || '尚未连接 VerdorHub，请先完成接入或登录',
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
      this.markSessionExpired(EXPIRED_OAUTH_MESSAGE);
      throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE);
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const hubUrl = this.hubUrl;
    const currentRefreshToken = this.refreshToken;
    const preservedDevice = this.clientName;
    const gen = this.sessionGeneration;

    let task: Promise<string> | null = null;
    task = (async () => {
      try {
        const raw = await this.postOAuthForm<RawOAuthTokenResponse>(hubUrl, '/oauth/token', {
          grant_type: 'refresh_token',
          refresh_token: currentRefreshToken,
        });
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '接入会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.access_token) {
          this.markSessionExpired(EXPIRED_OAUTH_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE);
        }
        this.applyOAuthTokenResponse(hubUrl, raw, preservedDevice);
        return this.accessToken;
      } catch (err) {
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '接入会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof HubRpcError &&
          (err.code === 'unauthenticated' ||
            err.code === 'permission_denied' ||
            err.code === 'invalid_grant' ||
            err.httpStatus === 401 ||
            err.httpStatus === 400)
        ) {
          this.markSessionExpired(EXPIRED_OAUTH_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE, err.httpStatus);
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
    const modeAtCall = this.authMode;
    const token = await this.ensureFreshAccessToken(false);
    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('unauthenticated', '接入会话已退出或切换');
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
        if (modeAtCall === 'daemon_token') {
          const reason = EXPIRED_DAEMON_TOKEN_MESSAGE;
          this.markSessionExpired(reason);
          throw new HubRpcError('unauthenticated', reason, err.httpStatus);
        }

        if (this.refreshToken) {
          const refreshed = await this.ensureFreshAccessToken(true);
          if (gen !== this.sessionGeneration) {
            throw new HubRpcError('unauthenticated', '接入会话已退出或切换');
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
              this.markSessionExpired(EXPIRED_OAUTH_MESSAGE);
              throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE, retryErr.httpStatus);
            }
            throw retryErr;
          }
        }
        const reason = this.expiredMessageForCurrentMode();
        this.markSessionExpired(reason);
        throw new HubRpcError('unauthenticated', reason, err.httpStatus);
      }
      throw err;
    }
  }

  private resolveOpenExternalUrl(): (url: string) => Promise<void> | void {
    if (typeof this.openExternalUrlFn === 'function') {
      return this.openExternalUrlFn;
    }
    if (process.versions?.electron) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electronMod = require('electron') as {
          shell?: { openExternal?: (url: string) => Promise<void> };
        };
        if (electronMod?.shell?.openExternal) {
          const fn = electronMod.shell.openExternal.bind(electronMod.shell);
          return (url) => fn(url);
        }
      } catch {
        // Ignore resolution failure
      }
    }
    throw new HubRpcError('failed_precondition', '当前环境不支持打开外部系统浏览器完成 OAuth2 登录');
  }

  private startLoopbackOAuthCallbackServer(
    expectedState: string,
    generation: number,
  ): Promise<{
    redirectUri: string;
    waitForCode: Promise<string>;
    cancel: (reason?: string) => void;
  }> {
    return new Promise((resolveStart, rejectStart) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let resolveCode!: (code: string) => void;
      let rejectCode!: (err: Error) => void;

      const waitForCode = new Promise<string>((resolve, reject) => {
        resolveCode = resolve;
        rejectCode = reject;
      });

      const server = http.createServer((req, res) => {
        const rawUrl = req.url ?? '/';
        let parsed: URL;
        try {
          parsed = new URL(rawUrl, 'http://127.0.0.1');
        } catch {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Invalid callback request');
          return;
        }

        if (parsed.pathname !== '/oauth/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const oauthError = (parsed.searchParams.get('error') ?? '').trim();
        if (oauthError) {
          res.writeHead(400, {
            'Content-Type': 'text/html; charset=utf-8',
            Connection: 'close',
          });
          res.end(OAUTH_CANCELLED_HTML);
          cleanup();
          finishErr(new HubRpcError('permission_denied', 'OAuth2 登录未完成或已被取消'));
          return;
        }

        const gotState = (parsed.searchParams.get('state') ?? '').trim();
        const code = (parsed.searchParams.get('code') ?? '').trim();
        if (!gotState || !constantTimeAsciiEqual(gotState, expectedState) || !code) {
          res.writeHead(400, {
            'Content-Type': 'text/html; charset=utf-8',
            Connection: 'close',
          });
          res.end(OAUTH_INVALID_STATE_HTML);
          cleanup();
          finishErr(new HubRpcError('unauthenticated', 'OAuth2 回调校验失败（state 不匹配或缺少 code）'));
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          Connection: 'close',
        });
        res.end(OAUTH_SUCCESS_HTML);
        cleanup();
        finishOk(code);
      });

      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (this.cancelPendingOAuth === cancelHandler) {
          this.cancelPendingOAuth = null;
        }
        try {
          server.closeAllConnections?.();
          server.close();
        } catch {
          // Ignore server close error
        }
      };

      const finishOk = (code: string) => {
        if (settled) return;
        settled = true;
        resolveCode(code);
      };

      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        rejectCode(err);
      };

      const cancelHandler = (reason = 'OAuth2 登录已取消') => {
        cleanup();
        finishErr(new HubRpcError('cancelled', reason));
      };

      server.once('error', (err) => {
        cleanup();
        rejectStart(
          new HubRpcError(
            'unavailable',
            `无法启动本机 OAuth2 回调监听：${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      });

      server.listen(0, '127.0.0.1', () => {
        if (generation !== this.sessionGeneration) {
          cleanup();
          rejectStart(new HubRpcError('cancelled', '登录状态已变更'));
          return;
        }
        const addr = server.address();
        if (!addr || typeof addr === 'string' || addr.port <= 0) {
          cleanup();
          rejectStart(new HubRpcError('unavailable', '无法获取本机 OAuth2 回调监听端口'));
          return;
        }
        this.cancelPendingOAuth = cancelHandler;
        timer = setTimeout(() => {
          cleanup();
          finishErr(new HubRpcError('deadline_exceeded', '等待浏览器 OAuth2 登录授权超时，请重试'));
        }, this.oauthCallbackTimeoutMs);

        resolveStart({
          redirectUri: `http://127.0.0.1:${addr.port}/oauth/callback`,
          waitForCode,
          cancel: cancelHandler,
        });
      });
    });
  }

  private async postOAuthForm<TRes>(
    hubUrl: string,
    path: string,
    params: Record<string, string>,
    timeoutMs?: number,
  ): Promise<TRes> {
    if (typeof this.fetchImpl !== 'function') {
      throw new HubRpcError('internal', '当前运行时缺少 fetch 实现，无法访问 VerdorHub');
    }
    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    const controller =
      typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController === 'function'
        ? new AbortController()
        : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let response: Response;
    try {
      response = await this.fetchImpl(`${safeHubUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(params).toString(),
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

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
      let errCode = mapHttpStatusToConnectCode(response.status);
      let errMsg = `VerdorHub OAuth2 请求失败（HTTP ${response.status}）`;
      if (rawText) {
        try {
          const errJson = JSON.parse(rawText) as {
            error?: unknown;
            error_description?: unknown;
          };
          if (typeof errJson.error === 'string' && errJson.error.trim()) {
            errCode = errJson.error.trim().toLowerCase();
          }
          if (typeof errJson.error_description === 'string' && errJson.error_description.trim()) {
            errMsg = errJson.error_description.trim();
          }
        } catch {
          errMsg = rawText.slice(0, 300);
        }
      }
      throw new HubRpcError(errCode, errMsg, response.status);
    }

    if (!rawText.trim()) {
      return {} as TRes;
    }
    try {
      return JSON.parse(rawText) as TRes;
    } catch {
      throw new HubRpcError('internal', `VerdorHub OAuth2 响应 JSON 解析失败（${path}）`);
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
// 私有响应载荷、常量时间校验与回调页面常量
// ==============================

const OAUTH_SUCCESS_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>授权成功</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f7f8f6;color:#1f2421}main{max-width:420px;padding:28px;border-radius:16px;background:#fff;border:1px solid #e1e5e0;text-align:center}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#5a645d;margin:0}</style></head><body><main><h1>VerdorHub OAuth2 授权已完成</h1><p>凭证已安全传回 幽篁桌面端，您可以直接关闭此浏览器标签页。</p></main></body></html>`;
const OAUTH_INVALID_STATE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>授权校验失败</title></head><body><p>授权状态校验失败，请返回 幽篁桌面端 重新发起登录。</p></body></html>`;
const OAUTH_CANCELLED_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>授权已取消</title></head><body><p>本次 VerdorHub OAuth2 登录已取消，您可以关闭此页面。</p></body></html>`;

interface RawRelayTokenInfo {
  tokenId?: unknown;
  label?: unknown;
}

interface RawExchangeDaemonPairingKeyResponse {
  relayToken?: unknown;
  token?: RawRelayTokenInfo;
  hubVersion?: unknown;
  username?: unknown;
}

interface RawOAuthTokenResponse {
  access_token?: unknown;
  access_expires_ms?: unknown;
  refresh_token?: unknown;
  refresh_expires_ms?: unknown;
  grant_id?: unknown;
  user_id?: unknown;
  username?: unknown;
  role?: unknown;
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

function constantTimeAsciiEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function redactTokenFromText(raw: string, token: string): string {
  if (!token) {
    return raw;
  }
  return raw.split(token).join('***');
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
