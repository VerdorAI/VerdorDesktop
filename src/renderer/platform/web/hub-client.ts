/**
 * `[Renderer]` 纯浏览器静态 Web 运行时的 VerdorHub（`verdor.hub.v1`）客户端配对与 E2EE 中继适配器。
 *
 * @remarks
 * 本模块运行于浏览器/纯 JS 运行时（零 Node、零 Electron 依赖），实现精简 {@link HubApi} 契约：
 * - 支持多 VerdorHub 并行 OAuth2 会话、原位/跨地址替换与独立解绑；
 * - `accessToken` 仅驻留内存，`refreshToken` 与配对元数据仅存同源 `sessionStorage`（绝不写入 `localStorage`）；
 * - 监听 `pagehide` / `beforeunload` 并在 `unpair()` 时立即释放活跃隧道与清空内存凭证；
 * - 内置单飞（Single-Flight）`RefreshToken` 轮换与 `client_grant` 吊销失效检测。
 */

import type {
  HubApi,
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubDaemonTrustStatus,
  HubNodeInfo,
  HubSessionSummary,
  HubUserProfile,
} from '@shared/contracts/apis/hub';
import {
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  normalizeHubUrl,
  PubKeyMismatchError,
  verifyTofuPubKey,
  type KnownDaemonRecord,
  type TofuStore,
} from '@shared/relay';
import type {
  ConnectionConfig,
  ConnectionState,
  DirectEndpointHintDto,
  DirectLinkKind,
} from '@shared/types/index';
import { createBrowserTofuStore, trustDaemonPubKeyInStore } from './hub-tofu-idb';

// ==============================
// 导出常量、错误类与客户端配置接口
// ==============================

/** `access_token` 距过期不足 30 秒时提前触发 `RefreshToken` 单飞轮换。 */
export const WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 仅用于 `sessionStorage` 持久化 OAuth2 刷新凭据的键名（绝不写入 `localStorage`）。 */
export const WEB_HUB_SESSION_STORAGE_KEY = 'verdor.web.hub.session.v1';

/** 暂存网页端 OAuth2 PKCE 重定向前校验态的 `sessionStorage` 键名（兑换后立即清除）。 */
export const WEB_HUB_OAUTH_PENDING_KEY = 'verdor.web.hub.oauth.pending.v1';

/** 解除控制端授权时尽力调用远端 `/oauth/revoke` 的有界超时（3 秒），避免阻塞本地清理。 */
export const WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

const WEB_EXPIRED_GRANT_MESSAGE =
  '当前网页控制端的 Hub OAuth2 授权已失效或已被吊销，请重新登录 VerdorHub 账号。';

/**
 * `NodeDirectoryService.OpenRelaySession` 返回的一次性中继票据与目标守护进程公钥。
 */
export interface WebHubOpenRelaySessionTicket {
  /** 归一化后的 VerdorHub 基础地址。 */
  readonly hubUrl: string;
  /** 目标守护进程节点 ID。 */
  readonly daemonId: string;
  /** 本次中继会话 ID。 */
  readonly sessionId: string;
  /** 仅可使用一次且 30 秒有效的客户端数据面 WSS 票据。 */
  readonly clientTicket: string;
  /** 32 字节 Curve25519 目标守护进程静态公钥原始字节。 */
  readonly daemonStaticPubKeyBytes: Uint8Array;
  /** 标准 Base64 编码的 32 字节静态公钥。 */
  readonly daemonStaticPubKeyB64: string;
  /** 8 位人类可读公钥短指纹（`XXXX-XXXX`）。 */
  readonly pubKeyFingerprint: string;
  /** 中继数据面 WebSocket 相对路径（默认 `/bridge/v1/relay/client`）。 */
  readonly relayWsPath: string;
  /** 票据过期时间戳（Unix 毫秒）。 */
  readonly expiresAtUnixMs: number;
}

/**
 * 标识纯 Web 侧 `verdor.hub.v1` Connect Protocol RPC 失败的结构化异常（严格脱敏）。
 */
export class WebHubRpcError extends Error {
  /** 规范化小写 Connect 错误码（如 `'unauthenticated'`、`'permission_denied'`）。 */
  public readonly code: string;
  /** 对应的 HTTP 响应状态码（网络异常时为 `0`）。 */
  public readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 0) {
    const normalizedCode = (code || 'unknown').trim().toLowerCase();
    super(`[HUB_${normalizedCode.toUpperCase()}] ${message}`);
    this.name = 'WebHubRpcError';
    this.code = normalizedCode;
    this.httpStatus = httpStatus;
  }
}

/**
 * {@link WebHubClient} 的构造依赖配置。
 */
export interface WebHubClientOptions {
  /** 浏览器端本地 TOFU 公钥信任库（缺省自动创建 `IndexedDB` + 内存回退实现）。 */
  readonly tofuStore?: TofuStore;
  /** 可选自定义 `fetch` 实现（供单元测试或自定义传输注入）。 */
  readonly fetchImpl?: typeof globalThis.fetch;
  /** 可选时钟函数（默认 `Date.now`，便于测试令牌过期与自动轮换）。 */
  readonly now?: () => number;
  /** 可选 `sessionStorage` 兼容存储注入（默认读取浏览器 `sessionStorage`，传 `null` 禁用）。 */
  readonly sessionStorageImpl?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** 通过 `WebConnectAdapter` 建立 `hub_zk_relay` 零知识工作台连接的回调。 */
  readonly connectViaRelay?: (config: ConnectionConfig) => Promise<ConnectionState>;
  /** 当主动退出授权或页面卸载时清理活跃中继隧道与工作台连接的回调（传入 `daemonIds` 时仅精准断开对应隧道）。 */
  readonly onDisconnectTunnel?: (daemonIds?: readonly string[]) => Promise<void> | void;
  /** 可选覆盖网页 OAuth2 跳转行为（默认使用 `window.location.assign`，便于单元测试拦截断言）。 */
  readonly openAuthorizeUrl?: (authorizeUrl: string) => void;
  /** 可选覆盖网页 OAuth2 回调地址（默认 `${window.location.origin}/oauth/callback`）。 */
  readonly oauthRedirectUri?: string;
  /** 可选通知回调：每次成功拉取 Hub 节点目录后同步多设备注册表缓存。 */
  readonly onNodesListed?: (nodes: readonly HubNodeInfo[], scopedHubUrl?: string) => void;
  /** 可选通知回调：每次解绑单个或全部 Hub 后通知上层清理对应目录缓存。 */
  readonly onUnpaired?: (scopedHubUrl?: string) => void;
}

/** 单条已建立的纯 Web 零知识中继隧道追踪条目（按 `daemonId` 索引，支持多 Hub 并行建连）。 */
export interface WebHubActiveTunnelEntry {
  readonly daemonId: string;
  readonly hubUrl: string;
  readonly connectedAtUnixMs: number;
}

interface WebHubSessionSlot {
  hubUrl: string;
  grantId: string;
  clientName: string;
  profile: HubUserProfile | null;
  accessToken: string;
  accessExpiresMs: number;
  refreshToken: string;
  refreshExpiresMs: number;
  expiredReason: string | null;
  refreshInFlight: Promise<string> | null;
  generation: number;
}

// ==============================
// 导出纯 Web VerdorHub 客户端类
// ==============================

/**
 * `[Renderer]` 实现精简 {@link HubApi} 契约的纯 Web VerdorHub 客户端（支持多 Hub 并行）。
 */
export class WebHubClient implements HubApi {
  private readonly tofuStore: TofuStore;
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly sessionStorageImpl: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly connectViaRelay?: (config: ConnectionConfig) => Promise<ConnectionState>;
  private readonly onDisconnectTunnel?: (daemonIds?: readonly string[]) => Promise<void> | void;
  private readonly openAuthorizeUrl?: (authorizeUrl: string) => void;
  private readonly oauthRedirectUri?: string;
  private readonly onNodesListed?: (nodes: readonly HubNodeInfo[], scopedHubUrl?: string) => void;
  private readonly onUnpaired?: (scopedHubUrl?: string) => void;

  private loadedFromSessionStorage = false;
  private readonly slots = new Map<string, WebHubSessionSlot>();
  private readonly activeTunnelsByDaemon = new Map<string, WebHubActiveTunnelEntry>();
  private callbackHandled = false;
  private sessionGeneration = 0;
  private disposed = false;

  private readonly handlePageUnload = (): void => {
    this.advanceSessionGeneration();
    this.wipeEphemeralMemorySecrets();
    try {
      void this.onDisconnectTunnel?.();
    } catch {
      // 页面卸载阶段忽略异步清理异常
    }
  };

  /**
   * 构造纯浏览器 VerdorHub 客户端并注册页面卸载安全清理监听。
   *
   * @param options - 可选 TOFU 存储、`fetch`、`sessionStorage` 与隧道接线回调
   */
  constructor(options: WebHubClientOptions = {}) {
    this.tofuStore = options.tofuStore ?? createBrowserTofuStore();
    this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? (() => Date.now());
    this.sessionStorageImpl =
      options.sessionStorageImpl !== undefined
        ? options.sessionStorageImpl
        : resolveBrowserSessionStorage();
    this.connectViaRelay = options.connectViaRelay;
    this.onDisconnectTunnel = options.onDisconnectTunnel;
    this.openAuthorizeUrl = options.openAuthorizeUrl;
    this.oauthRedirectUri = options.oauthRedirectUri;
    this.onNodesListed = options.onNodesListed;
    this.onUnpaired = options.onUnpaired;

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this.handlePageUnload);
      window.addEventListener('beforeunload', this.handlePageUnload);
    }
  }

  /** 返回当前绑定的浏览器 TOFU 信任库实例。 */
  public getTofuStore(): TofuStore {
    return this.tofuStore;
  }

  /** 返回当前单调递增的会话代际编号（用于隔离解除配对/重配对/pagehide 后的迟到异步结果）。 */
  public getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  /** 登记指定 `daemonId` 当前活跃中继隧道所归属的 Hub 地址（多设备并行互不覆盖）。 */
  public registerActiveTunnel(daemonId: string, hubUrl: string): void {
    const cleanDaemonId = daemonId.trim();
    const trimmedHub = hubUrl.trim();
    if (!cleanDaemonId || !trimmedHub) {
      return;
    }
    let normalized = trimmedHub;
    try {
      normalized = normalizeHubUrl(trimmedHub);
    } catch {
      normalized = trimmedHub;
    }
    this.activeTunnelsByDaemon.set(cleanDaemonId, {
      daemonId: cleanDaemonId,
      hubUrl: normalized,
      connectedAtUnixMs: this.now(),
    });
  }

  /** 移除指定 `daemonId` 的活跃中继隧道登记（不影响其他并行隧道）。 */
  public unregisterActiveTunnel(daemonId: string): void {
    const cleanDaemonId = daemonId.trim();
    if (!cleanDaemonId) return;
    this.activeTunnelsByDaemon.delete(cleanDaemonId);
  }

  /** 查询全部活跃中继隧道登记快照。 */
  public getActiveTunnels(): readonly WebHubActiveTunnelEntry[] {
    return Array.from(this.activeTunnelsByDaemon.values());
  }

  /** 查询指定 `daemonId` 当前中继隧道归属的 Hub 地址；未建连返回 `null`。 */
  public getActiveTunnelHubUrl(daemonId: string): string | null {
    const cleanDaemonId = daemonId.trim();
    if (!cleanDaemonId) return null;
    return this.activeTunnelsByDaemon.get(cleanDaemonId)?.hubUrl ?? null;
  }

  /**
   * 同步活跃中继隧道归属的 Hub 地址（向后兼容接口；传入 `daemonId` 时精准维护单条隧道）。
   */
  public setActiveTunnelHubUrl(hubUrl: string | null, daemonId?: string): void {
    const cleanDaemonId = daemonId?.trim() ?? '';
    const trimmed = hubUrl?.trim() ?? '';
    if (cleanDaemonId) {
      if (!trimmed) {
        this.unregisterActiveTunnel(cleanDaemonId);
      } else {
        this.registerActiveTunnel(cleanDaemonId, trimmed);
      }
      return;
    }
    if (!trimmed) {
      this.activeTunnelsByDaemon.clear();
      return;
    }
    this.registerActiveTunnel('__default__', trimmed);
  }

  /** 释放页面卸载监听器并清空内存中的敏感访问令牌（幂等）。 */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.advanceSessionGeneration();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', this.handlePageUnload);
      window.removeEventListener('beforeunload', this.handlePageUnload);
    }
    this.wipeEphemeralMemorySecrets();
  }

  // ==============================
  // 客户端配对与会话管理
  // ==============================

  /**
   * 读取当前脱敏的 Hub 控制端 OAuth2 聚合会话摘要（绝不返回明文令牌）；
   * 若当前浏览器正从 `/oauth/callback?code=...` 重定向回来，则自动完成 PKCE 授权码兑换。
   */
  public async getSession(): Promise<HubSessionSummary> {
    await this.prepareSessions();
    return this.buildAggregatedSessionSummary();
  }

  /**
   * 列出当前浏览器已接入或失效的全部 VerdorHub 会话明细。
   */
  public async listSessions(): Promise<HubSessionSummary[]> {
    await this.prepareSessions();
    return Array.from(this.slots.values()).map((slot) => this.buildSlotSummary(slot));
  }

  /**
   * 纯浏览器端不存在本机后台节点服务，明确拒绝节点配对链接并引导使用 OAuth2 登录。
   */
  public async pairWithLink(): Promise<HubSessionSummary> {
    throw new WebHubRpcError(
      'failed_precondition',
      '纯网页端不运行本机后台服务，请使用 OAuth2 登录 VerdorHub 控制远端节点。',
    );
  }

  /**
   * 纯网页控制端：发起 Hub 内置 OAuth2 + PKCE（`S256`）授权跳转，待跳回 `/oauth/callback` 后完成兑换；
   * 支持通过 `replaceHubUrl` 指定原位或跨地址替换的既有 Hub。
   */
  public async loginWithOAuth(
    hubUrl: string,
    deviceName?: string,
    replaceHubUrl?: string,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromSessionStorage();
    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    const normalizedReplaceUrl = replaceHubUrl?.trim()
      ? assertSafeHubControlUrl(replaceHubUrl)
      : undefined;
    const resolvedDevice = (deviceName ?? '').trim() || 'VerdorWeb 控制端';
    const redirectUri = this.resolveOAuthRedirectUri();

    const codeVerifier = generateRandomBase64Url(32);
    const codeChallenge = await computePkceS256Challenge(codeVerifier);
    const state = generateRandomBase64Url(16);

    const pending: PendingWebOAuthState = {
      hubUrl: safeHubUrl,
      codeVerifier,
      state,
      redirectUri,
      deviceName: resolvedDevice,
      createdAtMs: this.now(),
      ...(normalizedReplaceUrl ? { replaceHubUrl: normalizedReplaceUrl } : {}),
    };
    this.savePendingOAuthState(pending);

    const authUrl = new URL(`${safeHubUrl}/oauth/authorize`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', 'verdor-web');
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('scope', 'relay');
    authUrl.searchParams.set('device_name', resolvedDevice);

    if (typeof this.openAuthorizeUrl === 'function') {
      this.openAuthorizeUrl(authUrl.toString());
    } else if (typeof window !== 'undefined' && window.location) {
      window.location.assign(authUrl.toString());
    } else {
      throw new WebHubRpcError('failed_precondition', '当前运行时不支持 OAuth2 浏览器跳转');
    }

    return this.buildAggregatedSessionSummary();
  }

  /**
   * 在浏览器从 `/oauth/authorize` 重定向回 `/oauth/callback?code=...&state=...` 时完成 PKCE 兑换。
   */
  public async completeOAuthCallback(search: string): Promise<HubSessionSummary> {
    this.ensureLoadedFromSessionStorage();
    const qs = new URLSearchParams(search);
    const oauthErr = (qs.get('error') ?? '').trim();
    const code = (qs.get('code') ?? '').trim();
    const state = (qs.get('state') ?? '').trim();
    const pending = this.consumePendingOAuthState();

    if (typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        window.history.replaceState(null, '', '/#/connect?mode=hub');
      } catch {
        // 忽略 history 清理异常
      }
    }

    if (oauthErr) {
      throw new WebHubRpcError('permission_denied', 'VerdorHub OAuth2 授权已被取消或拒绝');
    }
    if (!pending) {
      throw new WebHubRpcError('failed_precondition', 'OAuth2 登录状态已过期或丢失，请重新点击登录');
    }
    if (this.now() - pending.createdAtMs > 600_000) {
      throw new WebHubRpcError('deadline_exceeded', 'OAuth2 登录会话已超时，请重新点击登录');
    }
    if (!state || !constantTimeStringEqual(state, pending.state) || !code) {
      throw new WebHubRpcError('unauthenticated', 'OAuth2 状态校验失败（state 不匹配或缺少授权码）');
    }

    const gen = this.sessionGeneration;
    const tokenResp = await this.postOAuthForm<RawOAuthTokenResponse>(pending.hubUrl, '/oauth/token', {
      grant_type: 'authorization_code',
      client_id: 'verdor-web',
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
      platform: 'web',
    });

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '登录状态已变更，本次 OAuth2 结果已忽略');
    }
    this.applyOAuthTokenResponse(
      pending.hubUrl,
      tokenResp,
      pending.deviceName,
      pending.replaceHubUrl,
    );
    return this.buildAggregatedSessionSummary();
  }

  /**
   * 解除指定或全部控制端 OAuth2 授权：推进代际、清空内存与 `sessionStorage` 凭证，
   * 仅当清空全部或当前中继隧道属于该 Hub 时才断开隧道，随后有界吊销远端 Refresh Token。
   */
  public async unpair(hubUrl?: string): Promise<void> {
    this.ensureLoadedFromSessionStorage();

    if (hubUrl?.trim()) {
      const normalized = normalizeHubUrl(hubUrl);
      const targetSlot = this.slots.get(normalized);
      const tokenToRevoke = targetSlot?.refreshToken ?? '';
      if (targetSlot) {
        targetSlot.generation += 1;
        targetSlot.refreshInFlight = null;
        this.slots.delete(normalized);
      }
      this.saveRefreshSessionToStorage();

      const affectedDaemonIds: string[] = [];
      for (const [dId, entry] of this.activeTunnelsByDaemon.entries()) {
        if (entry.hubUrl === normalized) {
          affectedDaemonIds.push(dId);
          this.activeTunnelsByDaemon.delete(dId);
        }
      }

      if (affectedDaemonIds.length > 0) {
        if (this.onDisconnectTunnel) {
          await Promise.resolve(this.onDisconnectTunnel(affectedDaemonIds)).catch(() => undefined);
        }
      } else if (this.activeTunnelsByDaemon.size === 0 && this.slots.size === 0) {
        if (this.onDisconnectTunnel) {
          await Promise.resolve(this.onDisconnectTunnel()).catch(() => undefined);
        }
      }

      if (tokenToRevoke) {
        await this.tryRevokeOAuthToken(normalized, tokenToRevoke);
      }
      this.onUnpaired?.(normalized);
      return;
    }

    const toRevoke: Array<{ hubUrl: string; token: string }> = [];
    for (const slot of this.slots.values()) {
      slot.generation += 1;
      slot.refreshInFlight = null;
      if (slot.hubUrl && slot.refreshToken) {
        toRevoke.push({ hubUrl: slot.hubUrl, token: slot.refreshToken });
      }
    }

    this.advanceSessionGeneration();
    this.slots.clear();
    this.activeTunnelsByDaemon.clear();
    this.clearSessionStorageOnly();
    this.clearPendingOAuthState();

    if (this.onDisconnectTunnel) {
      await Promise.resolve(this.onDisconnectTunnel()).catch(() => undefined);
    }

    await Promise.allSettled(
      toRevoke.map((item) => this.tryRevokeOAuthToken(item.hubUrl, item.token)),
    );
    this.onUnpaired?.();
  }

  // ==============================
  // 设备目录与零知识 E2EE 建连
  // ==============================

  /** 列出指定或全部已授权 Hub 名下的设备节点及其在线态与浏览器本地 TOFU 校验状态。 */
  public async listMyNodes(hubUrl?: string): Promise<HubNodeInfo[]> {
    this.ensureLoadedFromSessionStorage();

    if (hubUrl?.trim()) {
      const normalized = normalizeHubUrl(hubUrl);
      const slot = this.slots.get(normalized);
      if (!slot) {
        throw new WebHubRpcError('unauthenticated', '尚未登录该 VerdorHub，请先完成 OAuth2 授权登录');
      }
      const list = await this.listNodesForSlot(slot);
      this.onNodesListed?.(list, normalized);
      return list;
    }

    const pairedSlots = Array.from(this.slots.values()).filter((s) => this.isSlotPaired(s));
    if (pairedSlots.length === 0) {
      const firstSlot = this.slots.values().next().value;
      throw new WebHubRpcError(
        'unauthenticated',
        firstSlot?.expiredReason || '尚未登录 VerdorHub，请先完成 OAuth2 授权登录',
      );
    }

    if (pairedSlots.length === 1) {
      const list = await this.listNodesForSlot(pairedSlots[0]);
      this.onNodesListed?.(list);
      return list;
    }

    const results = await Promise.allSettled(pairedSlots.map((slot) => this.listNodesForSlot(slot)));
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
    this.onNodesListed?.(merged);
    return merged;
  }

  /** 向 VerdorHub 申请接入指定在线节点的一次性 `client_ticket` 与目标 32 字节静态公钥。 */
  public async openRelaySession(
    daemonId: string,
    hubUrl?: string,
  ): Promise<WebHubOpenRelaySessionTicket> {
    this.ensureLoadedFromSessionStorage();
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new WebHubRpcError('invalid_argument', '目标设备 ID（daemonId）不能为空');
    }

    const slot = this.resolveTargetSlot(hubUrl);
    const globalGen = this.sessionGeneration;
    const slotGen = slot.generation;
    const raw = await this.invokeAuthenticatedForSlot<
      { daemonId: string },
      RawOpenRelaySessionResponse
    >(slot, 'verdor.hub.v1.NodeDirectoryService', 'OpenRelaySession', {
      daemonId: trimmed,
    });
    if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
      throw new WebHubRpcError('cancelled', '配对会话已变更，已取消中继连接票据申请');
    }

    const clientTicket = typeof raw.clientTicket === 'string' ? raw.clientTicket.trim() : '';
    if (!clientTicket) {
      throw new WebHubRpcError('internal', 'VerdorHub 未返回有效的一次性中继票据');
    }

    const rawPubKeyB64 =
      typeof raw.daemonStaticPubkey === 'string' ? raw.daemonStaticPubkey.trim() : '';
    const pubKeyBytes = base64ToBytes(rawPubKeyB64);
    if (pubKeyBytes.length !== CURVE25519_PUBKEY_BYTES) {
      throw new WebHubRpcError(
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

  /**
   * 申请一次性零知识中继票据、执行浏览器本地 TOFU 公钥校验、建立 `WSS → Noise NK → yamux`
   * 加密隧道并切换工作台至目标远端设备。
   */
  public async connectNode(
    daemonId: string,
    options?: HubConnectNodeOptions,
  ): Promise<HubConnectNodeResult> {
    this.ensureLoadedFromSessionStorage();
    const trimmedDaemonId = daemonId.trim();
    if (!trimmedDaemonId) {
      return { ok: false, error: '目标设备 ID 不能为空' };
    }

    const globalGen = this.sessionGeneration;
    let ticket: WebHubOpenRelaySessionTicket;
    try {
      ticket = await this.openRelaySession(trimmedDaemonId, options?.hubUrl);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const slot = this.slots.get(ticket.hubUrl);
    const slotGen = slot?.generation ?? -1;

    if (globalGen !== this.sessionGeneration || !slot || slotGen !== slot.generation) {
      return {
        ok: false,
        error: '连接已取消：配对已解除或会话已切换',
      };
    }

    if (options?.trustNewPubKey) {
      const expectedRaw = options.expectedPubKeyB64?.trim() ?? '';
      let canonicalExpected = '';
      if (expectedRaw) {
        try {
          const bytes = base64ToBytes(expectedRaw);
          if (bytes.length === CURVE25519_PUBKEY_BYTES) {
            canonicalExpected = bytesToBase64(bytes);
          }
        } catch {
          canonicalExpected = '';
        }
      }
      if (!canonicalExpected || canonicalExpected !== ticket.daemonStaticPubKeyB64) {
        return {
          ok: false,
          error: '确认信任的公钥与本次设备实际返回的公钥不一致，已中止操作，请重新核对指纹。',
        };
      }
      await trustDaemonPubKeyInStore(
        this.tofuStore,
        ticket.hubUrl,
        trimmedDaemonId,
        ticket.daemonStaticPubKeyB64,
        this.now(),
      );
    }

    let tofuResult;
    try {
      tofuResult = await verifyTofuPubKey(
        this.tofuStore,
        ticket.hubUrl,
        trimmedDaemonId,
        ticket.daemonStaticPubKeyBytes,
        this.now(),
      );
    } catch (err) {
      if (err instanceof PubKeyMismatchError) {
        return {
          ok: false,
          mismatch: {
            code: 'PUBKEY_MISMATCH',
            daemonId: err.daemonId,
            hubUrl: ticket.hubUrl,
            expectedFingerprint: err.expectedFingerprint,
            actualFingerprint: err.actualFingerprint,
            expectedPubKeyB64: err.expectedPubKeyB64,
            actualPubKeyB64: err.actualPubKeyB64,
            message: err.message,
          },
          error: err.message,
        };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
      return {
        ok: false,
        error: '连接已取消：配对已解除或会话已切换',
      };
    }

    if (!this.connectViaRelay) {
      return {
        ok: false,
        error: '当前网页适配器未绑定中继工作台连接通道',
      };
    }

    try {
      const connectionState = await this.connectViaRelay({
        mode: 'remote',
        profileName: trimmedDaemonId,
        remote: {
          transport: 'hub_zk_relay',
          hubUrl: ticket.hubUrl,
          nodeId: trimmedDaemonId,
          relayToken: ticket.clientTicket,
          daemonStaticPubKey: ticket.daemonStaticPubKeyB64,
          relayWsPath: ticket.relayWsPath,
        },
      });

      if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
        await Promise.resolve(this.onDisconnectTunnel?.([trimmedDaemonId])).catch(() => undefined);
        return {
          ok: false,
          error: '连接已中止：配对状态在建连期间已变更',
        };
      }

      if (connectionState.status !== 'connected') {
        return {
          ok: false,
          error: connectionState.error || '无法通过加密中继隧道连接到目标设备',
        };
      }

      this.registerActiveTunnel(trimmedDaemonId, ticket.hubUrl);
      return {
        ok: true,
        daemonId: trimmedDaemonId,
        hubUrl: ticket.hubUrl,
        pubKeyFingerprint: ticket.pubKeyFingerprint,
        firstTimePinned: tofuResult.firstTimePinned,
        connectionState,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** 查询浏览器本地 TOFU 信任库中指定设备的公钥钉扎记录。 */
  public async getKnownDaemonTrust(
    hubUrl: string,
    daemonId: string,
  ): Promise<KnownDaemonRecord | null> {
    return this.tofuStore.get(hubUrl, daemonId);
  }

  /** 在用户核对确认后显式写入或覆盖指定设备的本地 TOFU 公钥信任记录。 */
  public async trustDaemonPubKey(
    hubUrl: string,
    daemonId: string,
    pubKeyB64: string,
  ): Promise<KnownDaemonRecord> {
    return trustDaemonPubKeyInStore(this.tofuStore, hubUrl, daemonId, pubKeyB64, this.now());
  }

  /** 从浏览器本地 TOFU 信任库遗忘并移除指定设备的公钥记录。 */
  public async forgetDaemonTrust(hubUrl: string, daemonId: string): Promise<boolean> {
    if (!this.tofuStore.delete) {
      return false;
    }
    const result = await this.tofuStore.delete(hubUrl, daemonId);
    return result === true;
  }

  // ==============================
  // 私有会话状态机、sessionStorage 隔离与单飞自动刷新
  // ==============================

  private async prepareSessions(): Promise<void> {
    this.ensureLoadedFromSessionStorage();
    if (
      !this.callbackHandled &&
      typeof window !== 'undefined' &&
      window.location?.pathname?.replace(/\/+$/, '') === '/oauth/callback' &&
      window.location.search
    ) {
      this.callbackHandled = true;
      await this.completeOAuthCallback(window.location.search);
    }
  }

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    for (const slot of this.slots.values()) {
      slot.generation += 1;
      slot.refreshInFlight = null;
    }
    return this.sessionGeneration;
  }

  private ensureLoadedFromSessionStorage(): void {
    if (this.loadedFromSessionStorage) {
      return;
    }
    this.loadedFromSessionStorage = true;
    if (!this.sessionStorageImpl) {
      return;
    }
    try {
      const raw = this.sessionStorageImpl.getItem(WEB_HUB_SESSION_STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as unknown;
      const records: PersistedWebHubSession[] = [];
      if (
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { version?: unknown }).version === 2 &&
        Array.isArray((parsed as { sessions?: unknown }).sessions)
      ) {
        for (const item of (parsed as { sessions: unknown[] }).sessions) {
          const validated = validatePersistedWebSession(item as Partial<PersistedWebHubSession>);
          if (validated) {
            records.push(validated);
          }
        }
      } else {
        const validated = validatePersistedWebSession(parsed as Partial<PersistedWebHubSession>);
        if (validated) {
          records.push(validated);
        }
      }

      for (const validated of records) {
        this.slots.set(validated.hubUrl, {
          hubUrl: validated.hubUrl,
          grantId: validated.grantId,
          clientName: validated.clientName,
          profile: {
            userId: validated.userId,
            username: validated.username,
            role: validated.role,
          },
          accessToken: '',
          accessExpiresMs: 0,
          refreshToken: validated.refreshToken,
          refreshExpiresMs: validated.refreshExpiresMs,
          expiredReason: null,
          refreshInFlight: null,
          generation: 0,
        });
      }
    } catch {
      // 存储损坏或非法地址不静默放行
    }
  }

  private saveRefreshSessionToStorage(): void {
    if (!this.sessionStorageImpl) {
      return;
    }
    const sessions: PersistedWebHubSession[] = [];
    for (const slot of this.slots.values()) {
      if (!slot.hubUrl || !slot.refreshToken) continue;
      sessions.push({
        hubUrl: slot.hubUrl,
        grantId: slot.grantId,
        clientName: slot.clientName,
        userId: slot.profile?.userId ?? '',
        username: slot.profile?.username ?? '',
        role: slot.profile?.role ?? '',
        refreshToken: slot.refreshToken,
        refreshExpiresMs: slot.refreshExpiresMs,
      });
    }

    if (sessions.length === 0) {
      this.clearSessionStorageOnly();
      return;
    }
    try {
      this.sessionStorageImpl.setItem(
        WEB_HUB_SESSION_STORAGE_KEY,
        JSON.stringify({ version: 2, sessions }),
      );
    } catch {
      // sessionStorage 不可用时仅保持内存态
    }
  }

  private clearSessionStorageOnly(): void {
    if (!this.sessionStorageImpl) {
      return;
    }
    try {
      this.sessionStorageImpl.removeItem(WEB_HUB_SESSION_STORAGE_KEY);
    } catch {
      // 忽略存储清理异常
    }
  }

  private isSlotPaired(slot: WebHubSessionSlot): boolean {
    return Boolean(slot.hubUrl && (slot.accessToken || slot.refreshToken));
  }

  private buildSlotSummary(slot: WebHubSessionSlot): HubSessionSummary {
    if (this.isSlotPaired(slot)) {
      return {
        paired: true,
        status: 'paired',
        authMode: 'oauth',
        hubUrl: slot.hubUrl,
        grantId: slot.grantId,
        clientName: slot.clientName,
        profile: slot.profile ? { ...slot.profile } : null,
        expiredReason: null,
        persistedInSecureStorage: false,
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
    };
  }

  private buildAggregatedSessionSummary(): HubSessionSummary {
    const all = Array.from(this.slots.values()).map((slot) => this.buildSlotSummary(slot));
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

  private upsertSlotInOrder(nextSlot: WebHubSessionSlot, replaceHubUrl?: string): void {
    const targetReplace = replaceHubUrl ? normalizeHubUrl(replaceHubUrl) : '';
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

    const rebuilt = new Map<string, WebHubSessionSlot>();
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

  private applyOAuthTokenResponse(
    normalizedHubUrl: string,
    resp: RawOAuthTokenResponse,
    clientName: string,
    replaceHubUrl?: string,
  ): void {
    const accessToken = typeof resp.access_token === 'string' ? resp.access_token.trim() : '';
    const refreshToken = typeof resp.refresh_token === 'string' ? resp.refresh_token.trim() : '';
    if (!accessToken) {
      throw new WebHubRpcError('internal', 'OAuth2 响应缺少 access_token');
    }

    const prevSlot =
      this.slots.get(normalizedHubUrl) ??
      (replaceHubUrl ? this.slots.get(normalizeHubUrl(replaceHubUrl)) : undefined);
    const user: HubUserProfile = {
      userId: typeof resp.user_id === 'string' ? resp.user_id : prevSlot?.profile?.userId ?? '',
      username:
        typeof resp.username === 'string' && resp.username.trim()
          ? resp.username.trim()
          : prevSlot?.profile?.username || 'owner',
      role: typeof resp.role === 'string' ? resp.role : prevSlot?.profile?.role ?? 'owner',
    };

    const nextSlot: WebHubSessionSlot = {
      hubUrl: normalizedHubUrl,
      grantId:
        (typeof resp.grant_id === 'string' ? resp.grant_id.trim() : '') ||
        prevSlot?.grantId ||
        '',
      clientName: clientName || prevSlot?.clientName || '',
      profile: user,
      accessToken,
      accessExpiresMs: parseInt64(resp.access_expires_ms),
      refreshToken,
      refreshExpiresMs: parseInt64(resp.refresh_expires_ms),
      expiredReason: null,
      refreshInFlight: null,
      generation: (prevSlot?.generation ?? 0) + 1,
    };

    this.upsertSlotInOrder(nextSlot, replaceHubUrl);
    if (refreshToken || replaceHubUrl) {
      this.saveRefreshSessionToStorage();
    }
  }

  private applyRefreshedOAuthTokenToSlot(
    slot: WebHubSessionSlot,
    resp: RawOAuthTokenResponse,
  ): void {
    const accessToken = typeof resp.access_token === 'string' ? resp.access_token.trim() : '';
    const refreshToken = typeof resp.refresh_token === 'string' ? resp.refresh_token.trim() : '';
    if (!accessToken) {
      throw new WebHubRpcError('internal', 'OAuth2 响应缺少 access_token');
    }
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
      this.saveRefreshSessionToStorage();
    }
  }

  private wipeEphemeralMemorySecrets(): void {
    for (const slot of this.slots.values()) {
      slot.accessToken = '';
      slot.accessExpiresMs = 0;
    }
  }

  private markSlotExpired(slot: WebHubSessionSlot, reason: string): void {
    slot.grantId = '';
    slot.profile = null;
    slot.accessToken = '';
    slot.accessExpiresMs = 0;
    slot.refreshToken = '';
    slot.refreshExpiresMs = 0;
    slot.expiredReason = reason;
    slot.refreshInFlight = null;
    slot.generation += 1;
    this.saveRefreshSessionToStorage();
  }

  private resolveTargetSlot(hubUrl?: string): WebHubSessionSlot {
    if (hubUrl?.trim()) {
      const normalized = normalizeHubUrl(hubUrl);
      const slot = this.slots.get(normalized);
      if (!slot) {
        throw new WebHubRpcError('unauthenticated', '尚未登录该 VerdorHub，请先完成 OAuth2 授权登录');
      }
      return slot;
    }
    const pairedSlot = Array.from(this.slots.values()).find((s) => this.isSlotPaired(s));
    if (pairedSlot) {
      return pairedSlot;
    }
    const firstSlot = this.slots.values().next().value;
    if (firstSlot) {
      return firstSlot;
    }
    throw new WebHubRpcError('unauthenticated', '尚未登录 VerdorHub，请先完成 OAuth2 授权登录');
  }

  private async listNodesForSlot(slot: WebHubSessionSlot): Promise<HubNodeInfo[]> {
    const raw = await this.invokeAuthenticatedForSlot<
      Record<string, never>,
      { nodes?: RawNodeInfo[] }
    >(slot, 'verdor.hub.v1.NodeDirectoryService', 'ListMyNodes', {});

    const currentHub = slot.hubUrl;
    const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    return Promise.all(
      nodes.map(async (item): Promise<HubNodeInfo> => {
        const rawDaemonId = item.daemonId ?? item.daemon_id;
        const daemonId = typeof rawDaemonId === 'string' ? rawDaemonId : '';
        const rawPubKeyVal = item.daemonStaticPubkey ?? item.daemon_static_pubkey;
        const rawPubKeyB64 = typeof rawPubKeyVal === 'string' ? rawPubKeyVal.trim() : '';
        let canonicalPubKeyB64 = rawPubKeyB64;
        const rawFpVal = item.pubkeyFingerprint ?? item.pubkey_fingerprint;
        let fingerprint = typeof rawFpVal === 'string' ? rawFpVal.trim() : '';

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
        if (currentHub && daemonId) {
          try {
            const known = await this.tofuStore.get(currentHub, daemonId);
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

        const directEndpoints = decodeDirectEndpointHints(
          item.directEndpoints ?? item.direct_endpoints,
        );
        const rawDirectCert = item.directCertSha256 ?? item.direct_cert_sha256;
        const directCertSha256 =
          typeof rawDirectCert === 'string' ? rawDirectCert.trim().toLowerCase() : '';
        const directMetaTsMs = parseInt64(item.directMetaTsMs ?? item.direct_meta_ts_ms);
        const directMetaSigB64 = decodeBytesFieldToB64(
          item.directMetaSig ??
            item.direct_meta_sig ??
            item.directMetaSigB64 ??
            item.direct_meta_sig_b64,
        );
        const rawOsArch = item.osArch ?? item.os_arch;
        const rawRelayTokenId = item.relayTokenId ?? item.relay_token_id;

        return {
          hubUrl: currentHub,
          daemonId,
          hostname: typeof item.hostname === 'string' ? item.hostname : '',
          osArch: typeof rawOsArch === 'string' ? rawOsArch : '',
          daemonStaticPubKeyB64: canonicalPubKeyB64,
          pubKeyFingerprint: fingerprint,
          online: Boolean(item.online),
          lastSeenUnixMs: parseInt64(item.lastSeenUnixMs ?? item.last_seen_unix_ms),
          relayTokenId: typeof rawRelayTokenId === 'string' ? rawRelayTokenId : '',
          trustedFingerprint,
          trustStatus,
          ...(directEndpoints.length > 0 ? { directEndpoints } : {}),
          ...(directCertSha256 ? { directCertSha256 } : {}),
          ...(directMetaTsMs > 0 ? { directMetaTsMs } : {}),
          ...(directMetaSigB64 ? { directMetaSigB64 } : {}),
        };
      }),
    );
  }

  private async tryRevokeOAuthToken(hubUrl: string, token: string): Promise<void> {
    try {
      await this.postOAuthForm<Record<string, unknown>>(
        hubUrl,
        '/oauth/revoke',
        { token },
        WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS,
      );
    } catch {
      // 即使网络离线、超时或令牌已失效，也确保本地已完成清理
    }
  }

  private resolveOAuthRedirectUri(): string {
    if (this.oauthRedirectUri) {
      return this.oauthRedirectUri;
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/oauth/callback`;
    }
    throw new WebHubRpcError('failed_precondition', '无法确定网页端 OAuth2 回调地址');
  }

  private savePendingOAuthState(pending: PendingWebOAuthState): void {
    if (!this.sessionStorageImpl) {
      return;
    }
    try {
      this.sessionStorageImpl.setItem(WEB_HUB_OAUTH_PENDING_KEY, JSON.stringify(pending));
    } catch {
      // sessionStorage 写入受限时静默忽略
    }
  }

  private consumePendingOAuthState(): PendingWebOAuthState | null {
    if (!this.sessionStorageImpl) {
      return null;
    }
    try {
      const raw = this.sessionStorageImpl.getItem(WEB_HUB_OAUTH_PENDING_KEY);
      this.sessionStorageImpl.removeItem(WEB_HUB_OAUTH_PENDING_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingWebOAuthState>;
      if (
        !parsed ||
        typeof parsed.hubUrl !== 'string' ||
        typeof parsed.codeVerifier !== 'string' ||
        typeof parsed.state !== 'string' ||
        typeof parsed.redirectUri !== 'string'
      ) {
        return null;
      }
      return {
        hubUrl: assertSafeHubControlUrl(parsed.hubUrl),
        codeVerifier: parsed.codeVerifier,
        state: parsed.state,
        redirectUri: parsed.redirectUri,
        deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : 'VerdorWeb 控制端',
        createdAtMs: parseInt64(parsed.createdAtMs),
        ...(typeof parsed.replaceHubUrl === 'string' && parsed.replaceHubUrl.trim()
          ? { replaceHubUrl: assertSafeHubControlUrl(parsed.replaceHubUrl) }
          : {}),
      };
    } catch {
      return null;
    }
  }

  private clearPendingOAuthState(): void {
    if (!this.sessionStorageImpl) {
      return;
    }
    try {
      this.sessionStorageImpl.removeItem(WEB_HUB_OAUTH_PENDING_KEY);
    } catch {
      // 忽略清理异常
    }
  }

  private async ensureFreshAccessToken(
    slot: WebHubSessionSlot,
    forceRefresh = false,
  ): Promise<string> {
    if (!slot.hubUrl || (!slot.accessToken && !slot.refreshToken)) {
      throw new WebHubRpcError(
        'unauthenticated',
        slot.expiredReason || '尚未登录 VerdorHub，请先完成 OAuth2 授权登录',
      );
    }

    const nowMs = this.now();
    const accessValid =
      !forceRefresh &&
      Boolean(slot.accessToken) &&
      (slot.accessExpiresMs === 0 ||
        nowMs + WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS < slot.accessExpiresMs);

    if (accessValid) {
      return slot.accessToken;
    }

    if (!slot.refreshToken) {
      if (!forceRefresh && slot.accessToken) {
        return slot.accessToken;
      }
      this.markSlotExpired(slot, WEB_EXPIRED_GRANT_MESSAGE);
      throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE);
    }

    if (slot.refreshInFlight) {
      return slot.refreshInFlight;
    }

    const hubUrl = slot.hubUrl;
    const currentRefreshToken = slot.refreshToken;
    const preservedClientName = slot.clientName;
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
          throw new WebHubRpcError('unauthenticated', '授权会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.access_token) {
          this.markSlotExpired(slot, WEB_EXPIRED_GRANT_MESSAGE);
          throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE);
        }
        this.applyRefreshedOAuthTokenToSlot(slot, raw);
        return slot.accessToken;
      } catch (err) {
        if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
          throw new WebHubRpcError('unauthenticated', '授权会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof WebHubRpcError &&
          (err.code === 'unauthenticated' ||
            err.code === 'permission_denied' ||
            err.code === 'invalid_grant' ||
            err.httpStatus === 401 ||
            err.httpStatus === 400)
        ) {
          this.markSlotExpired(slot, WEB_EXPIRED_GRANT_MESSAGE);
          throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE, err.httpStatus);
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
    slot: WebHubSessionSlot,
    service: string,
    method: string,
    payload: TReq,
  ): Promise<TRes> {
    const globalGen = this.sessionGeneration;
    const slotGen = slot.generation;
    const token = await this.ensureFreshAccessToken(slot, false);
    if (globalGen !== this.sessionGeneration || slotGen !== slot.generation) {
      throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换');
    }
    const hubUrl = slot.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        globalGen === this.sessionGeneration &&
        slotGen === slot.generation &&
        err instanceof WebHubRpcError &&
        (err.code === 'unauthenticated' || err.httpStatus === 401)
      ) {
        const currentSlot = this.slots.get(hubUrl);
        if (currentSlot && currentSlot.refreshToken) {
          const refreshed = await this.ensureFreshAccessToken(currentSlot, true);
          const reloadedSlot = this.slots.get(hubUrl);
          if (globalGen !== this.sessionGeneration || !reloadedSlot) {
            throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换');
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
              retryErr instanceof WebHubRpcError &&
              (retryErr.code === 'unauthenticated' || retryErr.httpStatus === 401)
            ) {
              this.markSlotExpired(reloadedSlot, WEB_EXPIRED_GRANT_MESSAGE);
              throw new WebHubRpcError(
                'unauthenticated',
                WEB_EXPIRED_GRANT_MESSAGE,
                retryErr.httpStatus,
              );
            }
            throw retryErr;
          }
        }
        this.markSlotExpired(slot, WEB_EXPIRED_GRANT_MESSAGE);
        throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE, err.httpStatus);
      }
      throw err;
    }
  }

  private async postOAuthForm<TRes>(
    hubUrl: string,
    path: string,
    params: Record<string, string>,
    timeoutMs?: number,
  ): Promise<TRes> {
    const fetcher = this.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
    if (!fetcher) {
      throw new WebHubRpcError('internal', '当前浏览器运行时缺少 fetch API，无法访问 VerdorHub');
    }
    const safeHubUrl = assertSafeHubControlUrl(hubUrl);
    // BUG 0113：默认赋予 15s 有限超时，且定时器覆盖至响应体读取完成，避免半开响应体挂死全部 Hub 列表。
    const effectiveTimeoutMs =
      typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 15_000;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller?.abort();
        reject(new WebHubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`));
      }, effectiveTimeoutMs);
    });

    let response: Response;
    let rawText = '';
    try {
      response = await Promise.race([
        fetcher(`${safeHubUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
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
      if (err instanceof WebHubRpcError) throw err;
      if (timedOut) {
        throw new WebHubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`);
      }
      throw new WebHubRpcError(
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
          const errJson = JSON.parse(rawText) as { error?: unknown; error_description?: unknown };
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
      throw new WebHubRpcError(errCode, errMsg, response.status);
    }

    if (!rawText.trim()) {
      return {} as TRes;
    }
    try {
      return JSON.parse(rawText) as TRes;
    } catch {
      throw new WebHubRpcError('internal', `VerdorHub OAuth2 响应 JSON 解析失败（${path}）`);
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
    const fetcher = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetcher !== 'function') {
      throw new WebHubRpcError('internal', '当前浏览器环境缺少 fetch API，无法访问 VerdorHub');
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
        reject(new WebHubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`));
      }, effectiveTimeoutMs);
    });

    let response: Response;
    let bodyText = '';
    try {
      response = await Promise.race([
        fetcher(`${safeHubUrl}/${service}/${method}`, {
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
      if (err instanceof WebHubRpcError) throw err;
      if (timedOut) {
        throw new WebHubRpcError('deadline_exceeded', `VerdorHub 请求超时（${effectiveTimeoutMs}ms）`);
      }
      throw new WebHubRpcError(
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
      throw new WebHubRpcError(code, message, response.status);
    }

    const text = bodyText;
    if (!text.trim()) {
      return {} as TRes;
    }
    try {
      return JSON.parse(text) as TRes;
    } catch {
      throw new WebHubRpcError('internal', `VerdorHub 响应 JSON 解析失败（${service}/${method}）`);
    }
  }
}

// ==============================
// 私有持久化校验与响应解析辅助
// ==============================

interface PersistedWebHubSession {
  hubUrl: string;
  grantId: string;
  clientName: string;
  userId: string;
  username: string;
  role: string;
  refreshToken: string;
  refreshExpiresMs: number;
}

interface PendingWebOAuthState {
  hubUrl: string;
  codeVerifier: string;
  state: string;
  redirectUri: string;
  deviceName: string;
  createdAtMs: number;
  replaceHubUrl?: string;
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
  daemon_id?: unknown;
  hostname?: unknown;
  osArch?: unknown;
  os_arch?: unknown;
  daemonStaticPubkey?: unknown;
  daemon_static_pubkey?: unknown;
  pubkeyFingerprint?: unknown;
  pubkey_fingerprint?: unknown;
  online?: unknown;
  lastSeenUnixMs?: unknown;
  last_seen_unix_ms?: unknown;
  relayTokenId?: unknown;
  relay_token_id?: unknown;
  directEndpoints?: unknown;
  direct_endpoints?: unknown;
  directCertSha256?: unknown;
  direct_cert_sha256?: unknown;
  directMetaTsMs?: unknown;
  direct_meta_ts_ms?: unknown;
  directMetaSig?: unknown;
  direct_meta_sig?: unknown;
  directMetaSigB64?: unknown;
  direct_meta_sig_b64?: unknown;
}

const MAX_DIRECT_ENDPOINT_HINTS = 8;

function decodeDirectEndpointHints(raw: unknown): DirectEndpointHintDto[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: DirectEndpointHintDto[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_DIRECT_ENDPOINT_HINTS) break;
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { kind?: unknown; addr?: unknown };
    const rawKind = typeof item.kind === 'string' ? item.kind.trim().toLowerCase() : '';
    const addr = typeof item.addr === 'string' ? item.addr.trim() : '';
    if (
      (rawKind === 'lan' || rawKind === 'tailscale' || rawKind === 'custom') &&
      addr.length > 0 &&
      addr.length <= 128
    ) {
      out.push({ kind: rawKind as DirectLinkKind, addr });
    }
  }
  return out;
}

function decodeBytesFieldToB64(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw.trim();
  }
  if (raw instanceof Uint8Array && raw.byteLength > 0) {
    return bytesToBase64(raw);
  }
  return '';
}

interface RawOpenRelaySessionResponse {
  sessionId?: unknown;
  clientTicket?: unknown;
  daemonStaticPubkey?: unknown;
  pubkeyFingerprint?: unknown;
  relayWsPath?: unknown;
  expiresAtUnixMs?: unknown;
}

function resolveBrowserSessionStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // 隐私模式或测试桩禁用 sessionStorage 时静默降级
  }
  return null;
}

function validatePersistedWebSession(
  input: Partial<PersistedWebHubSession> | null | undefined,
): PersistedWebHubSession | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const rawHubUrl = typeof input.hubUrl === 'string' ? input.hubUrl.trim() : '';
  const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
  if (!rawHubUrl || !refreshToken) {
    return null;
  }
  let hubUrl: string;
  try {
    hubUrl = assertSafeHubControlUrl(normalizeHubUrl(rawHubUrl));
  } catch {
    return null;
  }
  return {
    hubUrl,
    grantId: typeof input.grantId === 'string' ? input.grantId.trim() : '',
    clientName: typeof input.clientName === 'string' ? input.clientName.trim() : '',
    userId: typeof input.userId === 'string' ? input.userId.trim() : '',
    username: typeof input.username === 'string' ? input.username.trim() : '',
    role: typeof input.role === 'string' ? input.role.trim() : '',
    refreshToken,
    refreshExpiresMs: parseInt64(input.refreshExpiresMs),
  };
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

function encodeBytesBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomBase64Url(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new WebHubRpcError('internal', '当前运行时缺少安全随机数生成器');
  }
  globalThis.crypto.getRandomValues(buf);
  return encodeBytesBase64Url(buf);
}

async function computePkceS256Challenge(verifier: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new WebHubRpcError('internal', '当前浏览器上下文不支持 WebCrypto PKCE 摘要运算（需 HTTPS 或 localhost）');
  }
  const encoded = new TextEncoder().encode(verifier);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return encodeBytesBase64Url(new Uint8Array(digest));
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
