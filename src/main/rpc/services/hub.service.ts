/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）主进程多 Hub 并行接入与中继客户端服务。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，支持多 VerdorHub 并行接入、单 Hub 原子替换、
 * 独立精准解绑以及 Desktop ↔ Daemon 实时中继状态融合：
 * 1. **宿主机接入（长期 `vhub_` 节点令牌）**：
 *    - `pairWithLink()` 先通过 {@link LocalDaemonHubBridge} 确认本机持久化后台服务在线、采集 `daemonId`
 *      并验证 `getHubRelayStatus()` 配置通道可达，再调用 `DaemonPairingService.ExchangeDaemonPairingKey`
 *      将 `vhubn_` 临时配对码原子兑换为唯一长期 `vhub_`；
 *    - 同步调用本机 `ConfigService.SetHubRelayConfig`（支持 `replaceHubEndpoint` 原子替换）使后台守护上线 Hub，
 *      同时由主进程 `safeStorage` 安全加密托管全部 Hub 凭证；
 * 2. **纯控制机接入（Built-in OAuth2 + PKCE `S256`）**：
 *    - `loginWithOAuth()` 仅绑定本机 `127.0.0.1:0` 临时回调端口，打开系统浏览器完成授权后通过
 *      `POST /oauth/token` 换取 `scope=oauth` 双令牌；支持按 Hub 独立单飞 `refresh_token` 轮换；
 * 3. **状态融合与精准清除**：
 *    - 当某一 Hub 的 `vhub_` 节点令牌或 `oauth_grant` 在服务端被吊销（401 / `unauthenticated`）时，
 *      仅对该 Hub 槽位标为 `'expired'`，保留其他健康 Hub，且若为 `daemon_token` 立即异步清理本机后台对应配置；
 *    - `listSessions()` / `getSession()` 自动融合本机后台 `GetHubRelayStatus` 实时状态（含 `revoked` 同步标失效及
 *      仅后台已配置的孤立条目），使用户可一键重新配对替换或彻底解绑。
 */

import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import type {
  HubAuthMode,
  HubDaemonRelayEntry,
  HubDaemonTrustStatus,
  HubNodeInfo,
  HubSessionSummary,
  HubUserProfile,
} from '../../../shared/contracts/apis/hub';
import type { DirectEndpointHintDto, DirectLinkKind } from '../../../shared/types/connection';
import {
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  normalizeHubUrl,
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

/** 本机后台服务写入中继配置偶发瞬时失败后的默认重试等待时长（毫秒）。 */
export const DEFAULT_DAEMON_CONFIG_RETRY_DELAY_MS = 250;

/** Desktop 自定义协议 OAuth2 回调地址（与 `VerdorHub` `IsRedirectURIAllowed` 精确一致）。 */
export const VERDOR_OAUTH_CUSTOM_SCHEME_REDIRECT_URI = 'verdor://oauth/callback';

const EXPIRED_OAUTH_MESSAGE =
  '当前控制端的 Hub OAuth2 授权已失效或已被吊销，请重新登录 VerdorHub 账号。';
const EXPIRED_DAEMON_TOKEN_MESSAGE =
  '当前主机的 Hub 节点令牌已失效或已被吊销，请在 Hub 管理网页重新生成节点配对链接并重新接入。';

/**
 * `[Main]` 宿主机本地持久化后台服务（`ConfigService`）适配桥接，供节点配对兑牌前后联动及状态对齐。
 */
export interface LocalDaemonHubBridge {
  /** 探测本机持久化后台节点身份信息（不可用或处于 `--ephemeral` 临时运行时返回 `null`）。 */
  probePersistentIdentity(): Promise<{
    daemonId: string;
    hostname: string;
    osArch: string;
  } | null>;
  /** 向本机持久化后台下发（或替换/清除）Hub 地址与长期 `vhub_` 节点令牌并触发热重连。 */
  setHubRelayConfig(config: {
    hubEndpoint: string;
    relayToken: string;
    clear?: boolean;
    replaceHubEndpoint?: string;
  }): Promise<void>;
  /** 查询本机持久化后台当前全部已配置的 Hub 中继实时状态（`strict: true` 时通道不可达直接抛出错误）。 */
  getHubRelayStatus?(options?: { strict?: boolean }): Promise<HubDaemonRelayEntry[]>;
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
  /** 本机后台写入中继配置瞬时失败后的单次重试退避时长（毫秒，默认 250；单元测试可传 `0` 避免慢测）。 */
  daemonConfigRetryDelayMs?: number;
  /** 可选自定义 `fetch` 实现（用于单元测试注入，默认使用 Node 22 原生 `globalThis.fetch`）。 */
  fetchImpl?: typeof globalThis.fetch;
  /** 可选时钟函数（用于单元测试控制令牌过期与刷新判定，默认 `Date.now`）。 */
  now?: () => number;
  /** 当本机 `127.0.0.1:0` loopback 端口绑定失败时，是否自动回退至 `verdor://oauth/callback`（默认 `true`）。 */
  allowCustomSchemeOAuthFallback?: boolean;
}

/**
 * `[Main]` 发起 OAuth2 登录时的可选回调策略选项。
 */
export interface HubOAuthLoginOptions {
  /** 是否显式使用 `verdor://oauth/callback` 自定义协议回调（跳过本地 loopback 监听）。 */
  readonly useCustomSchemeCallback?: boolean;
}

/**
 * `[Main]` 主进程收到 `verdor://oauth/callback` 魔术地址时的结构化入参。
 */
export interface HubOAuthDeepLinkCallbackInput {
  /** 一次性 OAuth2 授权码。 */
  readonly code?: string;
  /** 客户端防 CSRF 状态参数。 */
  readonly state?: string;
  /** 授权失败或取消时的错误码。 */
  readonly error?: string;
  /** 可选错误描述文本。 */
  readonly errorDescription?: string;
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

interface HubSessionSlot {
  hubUrl: string;
  authMode: HubAuthMode;
  lastKnownAuthMode: HubAuthMode;
  grantId: string;
  clientName: string;
  profile: HubUserProfile | null;
  accessToken: string;
  accessExpiresMs: number;
  refreshToken: string;
  refreshExpiresMs: number;
  relayToken: string;
  persistedInSecureStorage: boolean;
  expiredReason: string | null;
  refreshInFlight: Promise<string> | null;
  generation: number;
}

// ==============================
// 导出 VerdorHub 主进程 RPC 服务类
// ==============================

/**
 * `[Main]` 管理多 VerdorHub 宿主机长期 `vhub_` 节点配对、纯控制机 OAuth2 登录、设备目录与 TOFU 信任库的核心服务。
 */
export class HubRpcService {
  private readonly sessionStore: HubSessionStore | null;
  private readonly knownDaemons: KnownDaemonsStore | null;
  private readonly localDaemon: LocalDaemonHubBridge | null;
  private readonly openExternalUrlFn?: (url: string) => Promise<void> | void;
  private readonly oauthCallbackTimeoutMs: number;
  private readonly daemonConfigRetryDelayMs: number;
  private readonly allowCustomSchemeOAuthFallback: boolean;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;

  private loadedFromDisk = false;
  private readonly slots = new Map<string, HubSessionSlot>();
  private cancelPendingOAuth: (() => void) | null = null;
  private oauthAttemptSeq = 0;
  private pendingCustomSchemeOAuth: {
    readonly expectedState: string;
    readonly generation: number;
    readonly resolveCode: (code: string) => void;
    readonly rejectCode: (err: Error) => void;
    readonly cleanup: () => void;
  } | null = null;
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
    this.daemonConfigRetryDelayMs =
      typeof options.daemonConfigRetryDelayMs === 'number' &&
      Number.isFinite(options.daemonConfigRetryDelayMs) &&
      options.daemonConfigRetryDelayMs >= 0
        ? options.daemonConfigRetryDelayMs
        : DEFAULT_DAEMON_CONFIG_RETRY_DELAY_MS;
    this.allowCustomSchemeOAuthFallback = options.allowCustomSchemeOAuthFallback ?? true;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? (() => Date.now());
  }

  /** 返回当前单调递增的会话代际编号（用于隔离全部解除配对后的迟到异步结果）。 */
  public getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  /** 返回当前绑定的本地 TOFU 信任库实例（若未配置则返回 `null`）。 */
  public getKnownDaemonsStore(): KnownDaemonsStore | null {
    return this.knownDaemons;
  }

  /** 返回当前首个有效已接入会话对应的归一化 Hub 地址。 */
  public getActiveHubUrl(): string {
    this.ensureLoadedFromDisk();
    for (const slot of this.slots.values()) {
      if (this.isSlotPaired(slot)) {
        return slot.hubUrl;
      }
    }
    return '';
  }

  // ==============================
  // 宿主机节点配对、OAuth2 PKCE 与多 Hub 会话管理
  // ==============================

  /**
   * 列出全部已接入（或失效/仅后台配置）的 Hub 会话明细，自动融合本机后台实时中继状态。
   */
  public async listSessions(): Promise<HubSessionSummary[]> {
    this.ensureLoadedFromDisk();
    const daemonEntries = await this.safeFetchDaemonRelayStatus();
    const daemonMap = new Map<string, HubDaemonRelayEntry>();
    for (const entry of daemonEntries) {
      const normalized = safeNormalizeHubUrl(entry.hubEndpoint);
      if (normalized) {
        daemonMap.set(normalized, { ...entry, hubEndpoint: normalized });
      }
    }

    const result: HubSessionSummary[] = [];
    for (const slot of this.slots.values()) {
      const daemonEntry = daemonMap.get(slot.hubUrl);
      if (daemonEntry) {
        daemonMap.delete(slot.hubUrl);
      }
      result.push(this.buildSlotSummary(slot, daemonEntry));
    }

    // 合并仅本机后台存在配置（如命令行绑定或旧版残留）的孤立 Hub 条目，确保界面可见且可直接替换或解绑
    for (const orphan of daemonMap.values()) {
      if (!orphan.configured && orphan.state !== 'revoked') {
        continue;
      }
      const isRevoked = orphan.state === 'revoked';
      result.push({
        paired: !isRevoked,
        status: isRevoked ? 'expired' : 'paired',
        authMode: 'daemon_token',
        hubUrl: orphan.hubEndpoint,
        grantId: '',
        clientName: '',
        profile: null,
        expiredReason: isRevoked
          ? '本机后台节点的 Hub 令牌已失效或已被吊销，请重新生成节点配对链接并替换接入。'
          : null,
        persistedInSecureStorage: false,
        daemonRelayState: orphan.state,
        daemonRelayReason: orphan.lastReason || null,
        daemonTokenPrefix: orphan.tokenPrefix,
        daemonOnly: true,
      });
    }

    return result;
  }

  /**
   * 读取当前脱敏的 Hub 聚合会话摘要（在 `sessions` 中附带完整多 Hub 明细，绝不向渲染层暴露明文令牌）。
   */
  public async getSession(): Promise<HubSessionSummary> {
    const all = await this.listSessions();
    const representative =
      all.find((item) => item.paired) ??
      all.find((item) => item.status === 'expired') ?? {
        paired: false,
        status: 'unauthenticated' as const,
        authMode: 'none' as const,
        hubUrl: '',
        grantId: '',
        clientName: '',
        profile: null,
        expiredReason: null,
        persistedInSecureStorage: false,
      };

    return {
      ...representative,
      sessions: all,
    };
  }

  /**
   * 宿主机模式：解析节点一次性配对链接（`https://host/#vhubn_...`）或裸密钥，
   * 先确认本机持久化后台服务在线、身份有效且配置管理通道可达后再兑换唯一长期 `vhub_` 节点令牌，
   * 同步下发至本机后台（支持 `replaceHubUrl` 原位或跨地址替换），并在主进程加密托管全部 Hub 凭证。
   */
  public async pairWithLink(
    input: string,
    clientName?: string,
    fallbackHubUrl?: string,
    replaceHubUrl?: string,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    const parsed = parseHubPairingInput(input, fallbackHubUrl);
    const normalizedReplaceUrl = replaceHubUrl?.trim()
      ? assertSafeHubControlUrl(replaceHubUrl)
      : undefined;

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

    if (typeof this.localDaemon.getHubRelayStatus === 'function') {
      try {
        await this.localDaemon.getHubRelayStatus({ strict: true });
      } catch (err) {
        throw new HubRpcError(
          'failed_precondition',
          `无法访问本机后台服务中继配置通道：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const resolvedLabel =
      (clientName ?? '').trim() || identity.hostname.trim() || os.hostname() || 'VerdorDesktop';
    const osArch = identity.osArch.trim() || `${process.platform}/${process.arch}`;

    const gen = this.sessionGeneration;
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

    await this.applyDaemonHubRelayConfigWithRetry(
      {
        hubEndpoint: parsed.hubUrl,
        relayToken,
        clear: false,
        ...(normalizedReplaceUrl ? { replaceHubEndpoint: normalizedReplaceUrl } : {}),
      },
      relayToken,
      gen,
    );

    if (gen !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
    }

    const tokenId = typeof raw.token?.tokenId === 'string' ? raw.token.tokenId.trim() : '';
    const effectiveLabel =
      (typeof raw.token?.label === 'string' ? raw.token.label.trim() : '') || resolvedLabel;
    const username =
      (typeof raw.username === 'string' ? raw.username.trim() : '') || 'owner';

    const newSlot = this.applyDaemonTokenSession(
      parsed.hubUrl,
      relayToken,
      tokenId,
      effectiveLabel,
      {
        userId: '',
        username,
        role: 'owner',
      },
      normalizedReplaceUrl,
    );

    const allSessions = await this.listSessions();
    const matched =
      allSessions.find((item) => item.hubUrl === newSlot.hubUrl) ??
      this.buildSlotSummary(newSlot);
    return {
      ...matched,
      sessions: allSessions,
    };
  }

  /**
   * 纯控制端模式：发起 Hub 内置 OAuth2 + PKCE（`S256`）授权流程。
   * 默认优先绑定本机 `127.0.0.1:0` loopback 回调；若显式指定 `options.useCustomSchemeCallback`
   * 或本机 loopback 监听因防火墙/沙盒失败且允许回退，则自动切换至 `verdor://oauth/callback` 自定义协议回调。
   * 支持传入 `replaceHubUrl` 执行指定 Hub 原位或跨地址替换，保留其余已接入 Hub。
   */
  public async loginWithOAuth(
    hubUrl: string,
    deviceName?: string,
    replaceHubUrl?: string,
    options?: HubOAuthLoginOptions,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    const normalizedReplaceUrl = replaceHubUrl?.trim()
      ? assertSafeHubControlUrl(replaceHubUrl)
      : undefined;
    const resolvedDevice = (deviceName ?? '').trim() || os.hostname() || 'VerdorDesktop（纯控制端）';
    const openExternal = this.resolveOpenExternalUrl();

    this.cancelInFlightOAuth();
    const attemptSeq = ++this.oauthAttemptSeq;
    const gen = this.sessionGeneration;
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('base64url');

    let callbackSession: {
      redirectUri: string;
      waitForCode: Promise<string>;
      cancel: (reason?: string) => void;
    };
    if (options?.useCustomSchemeCallback) {
      callbackSession = this.startCustomSchemeOAuthCallbackWaiter(state, gen, attemptSeq);
    } else {
      try {
        callbackSession = await this.startLoopbackOAuthCallbackServer(state, gen, attemptSeq);
      } catch (loopbackErr) {
        if (
          !this.allowCustomSchemeOAuthFallback ||
          gen !== this.sessionGeneration ||
          attemptSeq !== this.oauthAttemptSeq
        ) {
          throw loopbackErr;
        }
        callbackSession = this.startCustomSchemeOAuthCallbackWaiter(state, gen, attemptSeq);
      }
    }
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
      // 在同步 cancel 触发 rejectCode 前先挂接空捕获，避免产生主进程 UnhandledPromiseRejection
      void callbackSession.waitForCode.catch(() => undefined);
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

    const newSlot = this.applyOAuthTokenResponse(
      safeHubUrl,
      tokenResp,
      resolvedDevice,
      normalizedReplaceUrl,
    );
    const allSessions = await this.listSessions();
    const matched =
      allSessions.find((item) => item.hubUrl === newSlot.hubUrl) ??
      this.buildSlotSummary(newSlot);
    return {
      ...matched,
      sessions: allSessions,
    };
  }

  /**
   * 处理主进程经由 `verdor://oauth/callback` 收到的自定义协议 OAuth2 授权回调。
   *
   * @remarks
   * 使用常量时间比对核验 `state` 与当前挂起的 OAuth2 上下文是否一致；
   * 若无挂起上下文或 `state` 不匹配，立即丢弃并返回 `{ handled: false }`，不干扰合法等待会话。
   */
  public handleOAuthDeepLinkCallback(
    input: HubOAuthDeepLinkCallbackInput,
  ): { readonly handled: boolean } {
    const pending = this.pendingCustomSchemeOAuth;
    if (!pending) {
      return { handled: false };
    }
    if (pending.generation !== this.sessionGeneration) {
      pending.cleanup();
      pending.rejectCode(new HubRpcError('cancelled', '登录会话状态已变更，已取消 OAuth2 登录'));
      return { handled: false };
    }

    const oauthError = (input.error ?? '').trim();
    const gotState = (input.state ?? '').trim();

    // 无论成功还是 error 回调，公开系统协议均强制要求 state 常量时间严格匹配，防外部无 state DoS 中断
    if (!gotState || !constantTimeAsciiEqual(gotState, pending.expectedState)) {
      return { handled: false };
    }

    if (oauthError) {
      pending.cleanup();
      pending.rejectCode(new HubRpcError('permission_denied', 'OAuth2 登录未完成或已被取消'));
      return { handled: true };
    }

    const code = (input.code ?? '').trim();
    if (!code) {
      pending.cleanup();
      pending.rejectCode(new HubRpcError('unauthenticated', 'OAuth2 回调校验失败（缺少授权码）'));
      return { handled: true };
    }

    pending.cleanup();
    pending.resolveCode(code);
    return { handled: true };
  }

  /**
   * 主动取消当前挂起的 OAuth2 回调监听与超时定时器（供应用退出清理调用）。
   */
  public cancelPendingOAuthFlow(): void {
    this.oauthAttemptSeq += 1;
    this.cancelInFlightOAuth();
  }

  /**
   * 解除指定或全部 Hub 接入：
   * - 传入 `hubUrl` 时仅移除该 Hub 槽位，保留其余 Hub；若原为 `oauth` 尽力吊销；
   *   若为 `daemon_token`、曾为 `daemon_token`、或存在本机后台且并非纯 `oauth`（含已过期残留态），
   *   均无条件尽力清理本机后台对应 `hubEndpoint`；
   * - 不传 `hubUrl` 时清空全部槽位与本地存储，尽力吊销所有 OAuth 并清理本机后台全部 Hub 配置。
   */
  public async unpair(hubUrl?: string): Promise<void> {
    this.ensureLoadedFromDisk();

    if (hubUrl?.trim()) {
      const normalized = safeNormalizeHubUrl(hubUrl);
      const targetSlot = this.slots.get(normalized);
      const prevMode = targetSlot?.authMode ?? 'none';
      const lastKnownMode = targetSlot?.lastKnownAuthMode ?? 'none';
      const tokenToRevoke = targetSlot?.refreshToken ?? '';

      if (targetSlot) {
        targetSlot.generation += 1;
        targetSlot.refreshInFlight = null;
        this.slots.delete(normalized);
      }
      this.persistSlotsToStore();

      if (prevMode === 'oauth' && tokenToRevoke) {
        await this.tryRevokeOAuthToken(normalized, tokenToRevoke);
        return;
      }

      const shouldClearLocalDaemon =
        prevMode === 'daemon_token' ||
        lastKnownMode === 'daemon_token' ||
        (Boolean(this.localDaemon) && prevMode !== 'oauth');

      if (shouldClearLocalDaemon && this.localDaemon) {
        try {
          await this.localDaemon.setHubRelayConfig({
            hubEndpoint: normalized,
            relayToken: '',
            clear: true,
          });
        } catch {
          // 本机后台未运行或已停止时忽略远端清理异常，绝不阻塞本地凭证清除
        }
      }
      return;
    }

    const oauthTokensToRevoke: Array<{ hubUrl: string; token: string }> = [];
    for (const slot of this.slots.values()) {
      slot.generation += 1;
      slot.refreshInFlight = null;
      if (slot.authMode === 'oauth' && slot.hubUrl && slot.refreshToken) {
        oauthTokensToRevoke.push({ hubUrl: slot.hubUrl, token: slot.refreshToken });
      }
    }

    this.advanceSessionGeneration();
    this.slots.clear();
    try {
      this.sessionStore?.clear();
    } catch {
      // 忽略清理异常
    }

    await Promise.allSettled(
      oauthTokensToRevoke.map((item) => this.tryRevokeOAuthToken(item.hubUrl, item.token)),
    );

    if (this.localDaemon) {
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
   * 列出指定或全部已授权 Hub 名下的设备节点，并结合本地 `known_daemons.json` 计算每台设备的 TOFU 信任态。
   */
  public async listMyNodes(hubUrl?: string): Promise<HubNodeInfo[]> {
    this.ensureLoadedFromDisk();

    if (hubUrl?.trim()) {
      const normalized = safeNormalizeHubUrl(hubUrl);
      const slot = this.slots.get(normalized);
      if (!slot) {
        throw new HubRpcError(
          'unauthenticated',
          '尚未连接该 VerdorHub，请先完成接入或登录',
        );
      }
      return this.listNodesForSlot(slot);
    }

    const pairedSlots = Array.from(this.slots.values()).filter((s) => this.isSlotPaired(s));
    if (pairedSlots.length === 0) {
      const firstSlot = this.slots.values().next().value;
      if (firstSlot) {
        return this.listNodesForSlot(firstSlot);
      }
      throw new HubRpcError('unauthenticated', '尚未连接 VerdorHub，请先完成接入或登录');
    }

    if (pairedSlots.length === 1) {
      return this.listNodesForSlot(pairedSlots[0]);
    }

    const results = await Promise.allSettled(
      pairedSlots.map((slot) => this.listNodesForSlot(slot)),
    );
    const merged: HubNodeInfo[] = [];
    let firstError: unknown = null;
    for (const res of results) {
      if (res.status === 'fulfilled') {
        merged.push(...res.value);
      } else if (!firstError) {
        firstError = res.reason;
      }
    }
    if (merged.length === 0 && firstError) {
      throw firstError;
    }
    return merged;
  }

  /**
   * 向指定（或默认可用的）VerdorHub 申请接入在线节点的一次性 `client_ticket` 与目标守护进程 32 字节静态公钥。
   */
  public async openRelaySession(
    daemonId: string,
    hubUrl?: string,
  ): Promise<HubOpenRelaySessionTicket> {
    this.ensureLoadedFromDisk();
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new HubRpcError('invalid_argument', '目标设备 ID（daemonId）不能为空');
    }

    if (hubUrl?.trim()) {
      const normalized = safeNormalizeHubUrl(hubUrl);
      const slot = this.slots.get(normalized);
      if (!slot) {
        throw new HubRpcError('unauthenticated', '尚未连接该 VerdorHub，请先完成接入或登录');
      }
      return this.openRelaySessionForSlot(slot, trimmed);
    }

    const pairedSlots = Array.from(this.slots.values()).filter((s) => this.isSlotPaired(s));
    if (pairedSlots.length === 0) {
      const firstSlot = this.slots.values().next().value;
      if (firstSlot) {
        return this.openRelaySessionForSlot(firstSlot, trimmed);
      }
      throw new HubRpcError('unauthenticated', '尚未连接 VerdorHub，请先完成接入或登录');
    }

    if (pairedSlots.length === 1) {
      return this.openRelaySessionForSlot(pairedSlots[0], trimmed);
    }

    // 多 Hub 未显式传 hubUrl 时，优先尝试已知 TOFU 记录归属的 Hub，再依次回退其他已配对 Hub
    const preferred: HubSessionSlot[] = [];
    const fallback: HubSessionSlot[] = [];
    for (const slot of pairedSlots) {
      const known = this.knownDaemons?.get(slot.hubUrl, trimmed) ?? null;
      if (known) {
        preferred.push(slot);
      } else {
        fallback.push(slot);
      }
    }
    const candidates = [...preferred, ...fallback];
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        return await this.openRelaySessionForSlot(candidate, trimmed);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError ?? new HubRpcError('not_found', '在已接入的 VerdorHub 中均未找到目标在线节点');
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
  // 私有会话状态机、多 Hub 槽位管理与传输助手
  // ==============================

  private cancelInFlightOAuth(): void {
    if (this.cancelPendingOAuth) {
      const abortFn = this.cancelPendingOAuth;
      this.cancelPendingOAuth = null;
      abortFn();
    }
  }

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    for (const slot of this.slots.values()) {
      slot.generation += 1;
      slot.refreshInFlight = null;
    }
    this.cancelInFlightOAuth();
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
      const persistedList = this.sessionStore.loadAll();
      const persistedInStore = this.sessionStore.isSecureStorageAvailable();
      for (const persisted of persistedList) {
        const safeHubUrl = assertSafeHubControlUrl(persisted.hubUrl);
        const mode: HubAuthMode =
          persisted.authMode ?? (persisted.relayToken ? 'daemon_token' : 'oauth');
        this.slots.set(safeHubUrl, {
          hubUrl: safeHubUrl,
          authMode: mode,
          lastKnownAuthMode: mode,
          grantId: persisted.grantId ?? '',
          clientName: persisted.clientName ?? '',
          profile: {
            userId: persisted.userId,
            username: persisted.username,
            role: persisted.role,
          },
          accessToken: '',
          accessExpiresMs: 0,
          refreshToken: persisted.refreshToken,
          refreshExpiresMs: persisted.refreshExpiresMs,
          relayToken: persisted.relayToken ?? '',
          persistedInSecureStorage: persistedInStore,
          expiredReason: null,
          refreshInFlight: null,
          generation: 0,
        });
      }
    } catch {
      // 安全检查异常（如符号链接或非安全地址）不静默放行，后续由显式接入/登录重建会话
    }
  }

  private async safeFetchDaemonRelayStatus(): Promise<HubDaemonRelayEntry[]> {
    if (!this.localDaemon || typeof this.localDaemon.getHubRelayStatus !== 'function') {
      return [];
    }
    try {
      const entries = await this.localDaemon.getHubRelayStatus();
      return Array.isArray(entries) ? entries : [];
    } catch {
      return [];
    }
  }

  private isSlotPaired(slot: HubSessionSlot): boolean {
    return Boolean(
      slot.hubUrl &&
        ((slot.authMode === 'daemon_token' && slot.relayToken) ||
          (slot.authMode === 'oauth' && (slot.accessToken || slot.refreshToken))),
    );
  }

  private buildSlotSummary(
    slot: HubSessionSlot,
    daemonEntry?: HubDaemonRelayEntry,
  ): HubSessionSummary {
    const relayMetadata = daemonEntry
      ? {
          daemonRelayState: daemonEntry.state,
          daemonRelayReason: daemonEntry.lastReason || null,
          daemonTokenPrefix: daemonEntry.tokenPrefix,
        }
      : {};

    const daemonReportedRevoked =
      daemonEntry?.state === 'revoked' &&
      (slot.authMode === 'daemon_token' || slot.lastKnownAuthMode === 'daemon_token');

    if (daemonReportedRevoked) {
      return {
        paired: false,
        status: 'expired',
        authMode: slot.authMode,
        hubUrl: slot.hubUrl,
        grantId: slot.grantId,
        clientName: slot.clientName,
        profile: slot.profile ? { ...slot.profile } : null,
        expiredReason: EXPIRED_DAEMON_TOKEN_MESSAGE,
        persistedInSecureStorage: slot.persistedInSecureStorage,
        ...relayMetadata,
      };
    }

    if (this.isSlotPaired(slot)) {
      return {
        paired: true,
        status: 'paired',
        authMode: slot.authMode,
        hubUrl: slot.hubUrl,
        grantId: slot.grantId,
        clientName: slot.clientName,
        profile: slot.profile ? { ...slot.profile } : null,
        expiredReason: null,
        persistedInSecureStorage: slot.persistedInSecureStorage,
        ...relayMetadata,
      };
    }

    if (slot.expiredReason) {
      return {
        paired: false,
        status: 'expired',
        authMode: 'none',
        hubUrl: slot.hubUrl,
        grantId: '',
        clientName: slot.clientName,
        profile: null,
        expiredReason: slot.expiredReason,
        persistedInSecureStorage: false,
        ...relayMetadata,
      };
    }

    return {
      paired: false,
      status: 'unauthenticated',
      authMode: 'none',
      hubUrl: slot.hubUrl,
      grantId: '',
      clientName: slot.clientName,
      profile: null,
      expiredReason: null,
      persistedInSecureStorage: false,
      ...relayMetadata,
    };
  }

  private upsertSlotInOrder(nextSlot: HubSessionSlot, replaceHubUrl?: string): void {
    const targetReplace = replaceHubUrl ? safeNormalizeHubUrl(replaceHubUrl) : '';
    const existingKeys = Array.from(this.slots.keys());
    const anchor =
      targetReplace && existingKeys.includes(targetReplace)
        ? targetReplace
        : existingKeys.includes(nextSlot.hubUrl)
          ? nextSlot.hubUrl
          : '';

    if (!anchor) {
      this.slots.set(nextSlot.hubUrl, nextSlot);
      return;
    }

    const rebuilt = new Map<string, HubSessionSlot>();
    for (const [key, val] of this.slots.entries()) {
      if (key === anchor) {
        rebuilt.set(nextSlot.hubUrl, nextSlot);
      } else if (key !== nextSlot.hubUrl) {
        rebuilt.set(key, val);
      }
    }
    this.slots.clear();
    for (const [k, v] of rebuilt.entries()) {
      this.slots.set(k, v);
    }
  }

  private persistSlotsToStore(): boolean {
    if (!this.sessionStore) {
      return false;
    }
    const persistable: PersistedHubSession[] = [];
    for (const slot of this.slots.values()) {
      if (slot.authMode === 'daemon_token' && slot.hubUrl && slot.relayToken) {
        persistable.push({
          authMode: 'daemon_token',
          hubUrl: slot.hubUrl,
          userId: slot.profile?.userId ?? '',
          username: slot.profile?.username || 'owner',
          role: slot.profile?.role ?? 'owner',
          ...(slot.grantId ? { grantId: slot.grantId } : {}),
          ...(slot.clientName ? { clientName: slot.clientName } : {}),
          refreshToken: '',
          refreshExpiresMs: 0,
          relayToken: slot.relayToken,
        });
      } else if (slot.authMode === 'oauth' && slot.hubUrl && slot.refreshToken) {
        persistable.push({
          authMode: 'oauth',
          hubUrl: slot.hubUrl,
          userId: slot.profile?.userId ?? '',
          username: slot.profile?.username || 'owner',
          role: slot.profile?.role ?? 'owner',
          ...(slot.grantId ? { grantId: slot.grantId } : {}),
          ...(slot.clientName ? { clientName: slot.clientName } : {}),
          refreshToken: slot.refreshToken,
          refreshExpiresMs: slot.refreshExpiresMs,
        });
      }
    }

    const saved = this.sessionStore.saveAll(persistable);
    for (const slot of this.slots.values()) {
      if (this.isSlotPaired(slot)) {
        slot.persistedInSecureStorage = saved.persisted;
      }
    }
    return saved.persisted;
  }

  private applyDaemonTokenSession(
    normalizedHubUrl: string,
    relayToken: string,
    tokenId: string,
    clientName: string,
    profile: HubUserProfile,
    replaceHubUrl?: string,
  ): HubSessionSlot {
    const prev =
      this.slots.get(normalizedHubUrl) ??
      (replaceHubUrl ? this.slots.get(safeNormalizeHubUrl(replaceHubUrl)) : undefined);
    if (prev) {
      prev.generation += 1;
      prev.refreshInFlight = null;
    }

    const nextSlot: HubSessionSlot = {
      hubUrl: normalizedHubUrl,
      authMode: 'daemon_token',
      lastKnownAuthMode: 'daemon_token',
      grantId: tokenId,
      clientName,
      profile,
      accessToken: '',
      accessExpiresMs: 0,
      refreshToken: '',
      refreshExpiresMs: 0,
      relayToken,
      persistedInSecureStorage: false,
      expiredReason: null,
      refreshInFlight: null,
      generation: (prev?.generation ?? 0) + 1,
    };

    this.upsertSlotInOrder(nextSlot, replaceHubUrl);
    this.persistSlotsToStore();
    return nextSlot;
  }

  private applyOAuthTokenResponse(
    normalizedHubUrl: string,
    resp: RawOAuthTokenResponse,
    deviceName: string,
    replaceHubUrl?: string,
  ): HubSessionSlot {
    const accessToken = typeof resp.access_token === 'string' ? resp.access_token.trim() : '';
    const refreshToken = typeof resp.refresh_token === 'string' ? resp.refresh_token.trim() : '';
    if (!accessToken) {
      throw new HubRpcError('internal', 'OAuth2 令牌响应缺少 access_token');
    }

    const prev =
      this.slots.get(normalizedHubUrl) ??
      (replaceHubUrl ? this.slots.get(safeNormalizeHubUrl(replaceHubUrl)) : undefined);
    if (prev) {
      prev.generation += 1;
      prev.refreshInFlight = null;
    }

    const user: HubUserProfile = {
      userId: typeof resp.user_id === 'string' ? resp.user_id : prev?.profile?.userId ?? '',
      username:
        typeof resp.username === 'string' && resp.username.trim()
          ? resp.username.trim()
          : prev?.profile?.username || 'owner',
      role: typeof resp.role === 'string' ? resp.role : prev?.profile?.role ?? 'owner',
    };

    const resolvedGrantId =
      (typeof resp.grant_id === 'string' ? resp.grant_id.trim() : '') || prev?.grantId || '';
    const resolvedDevice = deviceName || prev?.clientName || '';

    const nextSlot: HubSessionSlot = {
      hubUrl: normalizedHubUrl,
      authMode: 'oauth',
      lastKnownAuthMode: 'oauth',
      grantId: resolvedGrantId,
      clientName: resolvedDevice,
      profile: user,
      relayToken: '',
      accessToken,
      accessExpiresMs: parseInt64(resp.access_expires_ms),
      refreshToken,
      refreshExpiresMs: parseInt64(resp.refresh_expires_ms),
      persistedInSecureStorage: false,
      expiredReason: null,
      refreshInFlight: null,
      generation: (prev?.generation ?? 0) + 1,
    };

    this.upsertSlotInOrder(nextSlot, replaceHubUrl);
    if (refreshToken || replaceHubUrl) {
      this.persistSlotsToStore();
    }
    return nextSlot;
  }

  private applyRefreshedOAuthTokenToSlot(
    slot: HubSessionSlot,
    resp: RawOAuthTokenResponse,
  ): void {
    const accessToken = typeof resp.access_token === 'string' ? resp.access_token.trim() : '';
    const refreshToken = typeof resp.refresh_token === 'string' ? resp.refresh_token.trim() : '';
    if (!accessToken) {
      throw new HubRpcError('internal', 'OAuth2 令牌响应缺少 access_token');
    }

    slot.authMode = 'oauth';
    slot.lastKnownAuthMode = 'oauth';
    slot.accessToken = accessToken;
    slot.accessExpiresMs = parseInt64(resp.access_expires_ms);
    if (refreshToken) {
      slot.refreshToken = refreshToken;
      slot.refreshExpiresMs = parseInt64(resp.refresh_expires_ms);
    }
    if (typeof resp.grant_id === 'string' && resp.grant_id.trim()) {
      slot.grantId = resp.grant_id.trim();
    }
    slot.profile = {
      userId: typeof resp.user_id === 'string' ? resp.user_id : slot.profile?.userId ?? '',
      username:
        typeof resp.username === 'string' && resp.username.trim()
          ? resp.username.trim()
          : slot.profile?.username || 'owner',
      role: typeof resp.role === 'string' ? resp.role : slot.profile?.role ?? 'owner',
    };
    slot.expiredReason = null;
    if (refreshToken) {
      this.persistSlotsToStore();
    }
  }

  private markSessionExpired(slot: HubSessionSlot, reason: string): void {
    const wasDaemonToken =
      slot.authMode === 'daemon_token' || slot.lastKnownAuthMode === 'daemon_token';
    slot.authMode = 'none';
    slot.lastKnownAuthMode = wasDaemonToken ? 'daemon_token' : 'oauth';
    slot.grantId = '';
    slot.profile = null;
    slot.relayToken = '';
    slot.accessToken = '';
    slot.accessExpiresMs = 0;
    slot.refreshToken = '';
    slot.refreshExpiresMs = 0;
    slot.persistedInSecureStorage = false;
    slot.expiredReason = reason;
    slot.refreshInFlight = null;
    slot.generation += 1;

    this.persistSlotsToStore();

    if (wasDaemonToken && this.localDaemon && slot.hubUrl) {
      void this.localDaemon
        .setHubRelayConfig({
          hubEndpoint: slot.hubUrl,
          relayToken: '',
          clear: true,
        })
        .catch(() => {
          // 忽略后台未启动或清理失败，确保状态流转不中断
        });
    }
  }

  private async listNodesForSlot(slot: HubSessionSlot): Promise<HubNodeInfo[]> {
    const raw = await this.invokeAuthenticatedForSlot<
      Record<string, never>,
      { nodes?: RawNodeInfo[] }
    >(slot, 'verdor.hub.v1.NodeDirectoryService', 'ListMyNodes', {});

    const currentHub = slot.hubUrl;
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

      const directEndpoints = decodeRawDirectEndpoints(
        item.directEndpoints ?? item.direct_endpoints,
      );
      const rawCertSha =
        typeof item.directCertSha256 === 'string'
          ? item.directCertSha256
          : typeof item.direct_cert_sha256 === 'string'
            ? item.direct_cert_sha256
            : '';
      const directCertSha256 = rawCertSha.trim().toLowerCase() || undefined;
      const directMetaTsMs = parseInt64(item.directMetaTsMs ?? item.direct_meta_ts_ms);
      const directMetaSigB64 = decodeRawBytesToBase64(
        item.directMetaSig ?? item.direct_meta_sig,
      );

      return {
        hubUrl: currentHub,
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
        ...(directEndpoints.length > 0 ? { directEndpoints } : {}),
        ...(directCertSha256 ? { directCertSha256 } : {}),
        ...(directMetaTsMs > 0 ? { directMetaTsMs } : {}),
        ...(directMetaSigB64 ? { directMetaSigB64 } : {}),
      };
    });
  }

  private async openRelaySessionForSlot(
    slot: HubSessionSlot,
    trimmedDaemonId: string,
  ): Promise<HubOpenRelaySessionTicket> {
    const globalGen = this.sessionGeneration;
    const slotGen = slot.generation;
    const raw = await this.invokeAuthenticatedForSlot<
      { daemonId: string },
      RawOpenRelaySessionResponse
    >(slot, 'verdor.hub.v1.NodeDirectoryService', 'OpenRelaySession', {
      daemonId: trimmedDaemonId,
    });
    if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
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
      hubUrl: slot.hubUrl,
      daemonId: trimmedDaemonId,
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
      clientTicket,
      daemonStaticPubKeyBytes: pubKeyBytes,
      daemonStaticPubKeyB64: canonicalPubKeyB64,
      pubKeyFingerprint: localFingerprint,
      relayWsPath,
      expiresAtUnixMs: parseInt64(raw.expiresAtUnixMs),
    };
  }

  private async tryRevokeOAuthToken(hubUrl: string, token: string): Promise<void> {
    try {
      await this.postOAuthForm<Record<string, unknown>>(
        hubUrl,
        '/oauth/revoke',
        { token },
        HUB_LOGOUT_REVOKE_TIMEOUT_MS,
      );
    } catch {
      // 即使网络离线、超时或令牌已被吊销，也确保本地已完成清理且绝不阻塞
    }
  }

  private async ensureFreshAccessToken(
    slot: HubSessionSlot,
    forceRefresh = false,
  ): Promise<string> {
    if (slot.authMode === 'daemon_token') {
      if (!slot.hubUrl || !slot.relayToken) {
        throw new HubRpcError('unauthenticated', slot.expiredReason || EXPIRED_DAEMON_TOKEN_MESSAGE);
      }
      return slot.relayToken;
    }

    if (!slot.hubUrl || (!slot.accessToken && !slot.refreshToken)) {
      throw new HubRpcError(
        'unauthenticated',
        slot.expiredReason || '尚未连接 VerdorHub，请先完成接入或登录',
      );
    }

    const nowMs = this.now();
    const accessValid =
      !forceRefresh &&
      Boolean(slot.accessToken) &&
      (slot.accessExpiresMs === 0 || nowMs + ACCESS_TOKEN_REFRESH_LEAD_MS < slot.accessExpiresMs);

    if (accessValid) {
      return slot.accessToken;
    }

    if (!slot.refreshToken) {
      if (!forceRefresh && slot.accessToken) {
        return slot.accessToken;
      }
      this.markSessionExpired(slot, EXPIRED_OAUTH_MESSAGE);
      throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE);
    }

    if (slot.refreshInFlight) {
      return slot.refreshInFlight;
    }

    const hubUrl = slot.hubUrl;
    const currentRefreshToken = slot.refreshToken;
    const preservedDevice = slot.clientName;
    const globalGen = this.sessionGeneration;
    const slotGen = slot.generation;

    let task: Promise<string> | null = null;
    task = (async () => {
      try {
        const raw = await this.postOAuthForm<RawOAuthTokenResponse>(hubUrl, '/oauth/token', {
          grant_type: 'refresh_token',
          refresh_token: currentRefreshToken,
        });
        if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
          throw new HubRpcError('unauthenticated', '接入会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.access_token) {
          this.markSessionExpired(slot, EXPIRED_OAUTH_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE);
        }
        this.applyRefreshedOAuthTokenToSlot(slot, raw);
        return slot.accessToken;
      } catch (err) {
        if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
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
          this.markSessionExpired(slot, EXPIRED_OAUTH_MESSAGE);
          throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE, err.httpStatus);
        }
        throw err;
      } finally {
        if (slot.refreshInFlight === task) {
          slot.refreshInFlight = null;
        }
      }
    })();

    slot.refreshInFlight = task;
    return task;
  }

  private async invokeAuthenticatedForSlot<TReq extends object, TRes>(
    slot: HubSessionSlot,
    service: string,
    method: string,
    payload: TReq,
  ): Promise<TRes> {
    const globalGen = this.sessionGeneration;
    const slotGen = slot.generation;
    const modeAtCall = slot.authMode;
    const token = await this.ensureFreshAccessToken(slot, false);
    if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
      throw new HubRpcError('unauthenticated', '接入会话已退出或切换');
    }
    const hubUrl = slot.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        globalGen === this.sessionGeneration &&
        slotGen === slot.generation &&
        err instanceof HubRpcError &&
        (err.code === 'unauthenticated' || err.httpStatus === 401)
      ) {
        if (modeAtCall === 'daemon_token') {
          const reason = EXPIRED_DAEMON_TOKEN_MESSAGE;
          this.markSessionExpired(slot, reason);
          throw new HubRpcError('unauthenticated', reason, err.httpStatus);
        }

        const currentSlot = this.slots.get(hubUrl);
        if (currentSlot && currentSlot.refreshToken) {
          const refreshed = await this.ensureFreshAccessToken(currentSlot, true);
          const reloadedSlot = this.slots.get(hubUrl);
          if (globalGen !== this.sessionGeneration || !reloadedSlot) {
            throw new HubRpcError('unauthenticated', '接入会话已退出或切换');
          }
          try {
            return await this.invokeConnect<TReq, TRes>(
              hubUrl,
              service,
              method,
              payload,
              refreshed,
            );
          } catch (retryErr) {
            if (
              globalGen === this.sessionGeneration &&
              retryErr instanceof HubRpcError &&
              (retryErr.code === 'unauthenticated' || retryErr.httpStatus === 401)
            ) {
              this.markSessionExpired(reloadedSlot, EXPIRED_OAUTH_MESSAGE);
              throw new HubRpcError('unauthenticated', EXPIRED_OAUTH_MESSAGE, retryErr.httpStatus);
            }
            throw retryErr;
          }
        }
        const reason =
          modeAtCall === 'none' && slot.lastKnownAuthMode === 'daemon_token'
            ? EXPIRED_DAEMON_TOKEN_MESSAGE
            : EXPIRED_OAUTH_MESSAGE;
        this.markSessionExpired(slot, reason);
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

  private startCustomSchemeOAuthCallbackWaiter(
    expectedState: string,
    generation: number,
    attemptSeq: number,
  ): {
    redirectUri: string;
    waitForCode: Promise<string>;
    cancel: (reason?: string) => void;
  } {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let resolveCode!: (code: string) => void;
    let rejectCode!: (err: Error) => void;

    const waitForCode = new Promise<string>((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (this.pendingCustomSchemeOAuth === pendingEntry) {
        this.pendingCustomSchemeOAuth = null;
      }
      if (this.cancelPendingOAuth === cancelHandler) {
        this.cancelPendingOAuth = null;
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

    const pendingEntry = {
      expectedState,
      generation,
      resolveCode: finishOk,
      rejectCode: finishErr,
      cleanup,
    };

    if (generation !== this.sessionGeneration || attemptSeq !== this.oauthAttemptSeq) {
      finishErr(new HubRpcError('cancelled', '登录状态已变更'));
      return {
        redirectUri: VERDOR_OAUTH_CUSTOM_SCHEME_REDIRECT_URI,
        waitForCode,
        cancel: cancelHandler,
      };
    }

    this.pendingCustomSchemeOAuth = pendingEntry;
    this.cancelPendingOAuth = cancelHandler;
    timer = setTimeout(() => {
      cleanup();
      finishErr(new HubRpcError('deadline_exceeded', '等待浏览器 OAuth2 登录授权超时，请重试'));
    }, this.oauthCallbackTimeoutMs);

    return {
      redirectUri: VERDOR_OAUTH_CUSTOM_SCHEME_REDIRECT_URI,
      waitForCode,
      cancel: cancelHandler,
    };
  }

  private startLoopbackOAuthCallbackServer(
    expectedState: string,
    generation: number,
    attemptSeq: number,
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
        if (generation !== this.sessionGeneration || attemptSeq !== this.oauthAttemptSeq) {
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
    // BUG 0113：默认赋予 15s 有限超时，且定时器覆盖至响应体读取完成，避免半开响应体永久挂起。
    const effectiveTimeoutMs =
      typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 15_000;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller?.abort();
        reject(new HubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`));
      }, effectiveTimeoutMs);
    });

    let response: Response;
    let rawText = '';
    try {
      response = await Promise.race([
        this.fetchImpl(`${safeHubUrl}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams(params).toString(),
          ...(controller ? { signal: controller.signal } : {}),
        }),
        timeoutPromise,
      ]);
      rawText = await Promise.race([
        response.text().catch(() => ''),
        timeoutPromise,
      ]);
    } catch (err) {
      if (err instanceof HubRpcError) throw err;
      if (timedOut) {
        throw new HubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`);
      }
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

    const effectiveTimeoutMs =
      typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 15_000;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller?.abort();
        reject(new HubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`));
      }, effectiveTimeoutMs);
    });

    let response: Response;
    let bodyText = '';
    try {
      response = await Promise.race([
        this.fetchImpl(`${safeHubUrl}/${service}/${method}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          ...(controller ? { signal: controller.signal } : {}),
        }),
        timeoutPromise,
      ]);
      bodyText = await Promise.race([
        response.ok ? response.text() : response.text().catch(() => ''),
        timeoutPromise,
      ]);
    } catch (err) {
      if (err instanceof HubRpcError) throw err;
      if (timedOut) {
        throw new HubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`);
      }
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
      const rawText = bodyText;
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

    const text = bodyText;
    if (!text.trim()) {
      return {} as TRes;
    }
    try {
      return JSON.parse(text) as TRes;
    } catch {
      throw new HubRpcError('internal', `VerdorHub 响应 JSON 解析失败（${service}/${method}）`);
    }
  }

  /**
   * 写入本机持久化后台服务中继配置；首次因瞬时故障失败且会话代际未变时，等待后自动重试 1 次，
   * 避免已兑换的 `vhub_` 令牌因本机服务重连或锁竞争遗留为孤立未上线令牌。
   */
  private async applyDaemonHubRelayConfigWithRetry(
    config: Parameters<LocalDaemonHubBridge['setHubRelayConfig']>[0],
    relayToken: string,
    generation: number,
  ): Promise<void> {
    if (!this.localDaemon) {
      throw new HubRpcError(
        'failed_precondition',
        '未检测到本机后台服务控制通道，无法写入节点令牌配置。',
      );
    }

    try {
      await this.localDaemon.setHubRelayConfig(config);
      return;
    } catch (firstErr) {
      if (generation !== this.sessionGeneration) {
        throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
      }
      if (isPermanentDaemonConfigError(firstErr)) {
        throw buildDaemonConfigApplyError(firstErr, relayToken);
      }
    }

    if (this.daemonConfigRetryDelayMs > 0) {
      await delayMs(this.daemonConfigRetryDelayMs);
    }

    if (generation !== this.sessionGeneration) {
      throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
    }

    try {
      await this.localDaemon.setHubRelayConfig(config);
    } catch (retryErr) {
      if (generation !== this.sessionGeneration) {
        throw new HubRpcError('cancelled', '接入会话状态已变更，本次节点配对结果已忽略');
      }
      throw buildDaemonConfigApplyError(retryErr, relayToken);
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
  directEndpoints?: unknown;
  direct_endpoints?: unknown;
  directCertSha256?: unknown;
  direct_cert_sha256?: unknown;
  directMetaTsMs?: unknown;
  direct_meta_ts_ms?: unknown;
  directMetaSig?: unknown;
  direct_meta_sig?: unknown;
}

function decodeRawDirectEndpoints(raw: unknown): DirectEndpointHintDto[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: DirectEndpointHintDto[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= 8) break;
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { kind?: unknown; addr?: unknown };
    const kind =
      rec.kind === 'lan' || rec.kind === 'tailscale' || rec.kind === 'custom'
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

function decodeRawBytesToBase64(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || undefined;
  }
  if (Buffer.isBuffer(raw)) {
    return raw.length > 0 ? raw.toString('base64') : undefined;
  }
  if (raw instanceof Uint8Array) {
    return raw.byteLength > 0
      ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('base64')
      : undefined;
  }
  return undefined;
}

interface RawOpenRelaySessionResponse {
  sessionId?: unknown;
  clientTicket?: unknown;
  daemonStaticPubkey?: unknown;
  pubkeyFingerprint?: unknown;
  relayWsPath?: unknown;
  expiresAtUnixMs?: unknown;
}

function safeNormalizeHubUrl(raw: string): string {
  try {
    return normalizeHubUrl(raw);
  } catch {
    return raw.trim().replace(/\/+$/, '').toLowerCase();
  }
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

const PERMANENT_GRPC_STATUS_CODES = new Set<number>([
  3, // INVALID_ARGUMENT
  7, // PERMISSION_DENIED
  9, // FAILED_PRECONDITION
  12, // UNIMPLEMENTED
]);

const PERMANENT_HUB_ERROR_CODES = new Set<string>([
  'invalid_argument',
  'permission_denied',
  'failed_precondition',
  'unimplemented',
  'cancelled',
]);

function isPermanentDaemonConfigError(err: unknown): boolean {
  if (err instanceof HubRpcError && PERMANENT_HUB_ERROR_CODES.has(err.code)) {
    return true;
  }
  if (typeof err === 'object' && err !== null) {
    const grpcCode = (err as { grpcCode?: unknown }).grpcCode;
    if (typeof grpcCode === 'number' && PERMANENT_GRPC_STATUS_CODES.has(grpcCode)) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('临时随用进程不支持绑定长期 Hub 节点配置');
}

function buildDaemonConfigApplyError(err: unknown, relayToken: string): HubRpcError {
  const rawDetail = err instanceof Error ? err.message : String(err);
  const sanitized = redactTokenFromText(rawDetail, relayToken).trim() || '本机后台服务暂不可用';
  return new HubRpcError(
    'internal',
    `已从 Hub 兑换新节点令牌，但写入本机后台服务配置失败（${sanitized}）。当前配对链接已失效，请前往 Hub 管理网页对该待上线令牌点击“作废并重新生成链接”后重试。`,
  );
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactTokenFromText(raw: string, token: string): string {
  let masked = token ? raw.split(token).join('***') : raw;
  masked = masked.replace(/\bvhubn?_[A-Za-z0-9_-]+(?:\.\.\.)?/g, (match) =>
    match.endsWith('...') ? match : '***',
  );
  return masked;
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
