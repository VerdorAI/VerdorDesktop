/**
 * `[Renderer]` 纯浏览器静态 Web 运行时的 VerdorHub（`verdor.hub.v1`）客户端配对与 E2EE 中继适配器。
 *
 * @remarks
 * 本模块运行于浏览器/纯 JS 运行时（零 Node、零 Electron 依赖），实现精简 {@link HubApi} 契约：
 * - 仅承接客户端配对闭环（`ClientPairingService.ExchangePairingKey`、`AuthService.RefreshToken`、
 *   `AuthService.Logout` 与 `NodeDirectoryService.{ListMyNodes,OpenRelaySession}`）；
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
  parseHubPairingInput,
  PubKeyMismatchError,
  verifyTofuPubKey,
  type KnownDaemonRecord,
  type TofuStore,
} from '@shared/relay';
import type { ConnectionConfig, ConnectionState } from '@shared/types/index';
import { createBrowserTofuStore, trustDaemonPubKeyInStore } from './hub-tofu-idb';

// ==============================
// 导出常量、错误类与客户端配置接口
// ==============================

/** `access_token` 距过期不足 30 秒时提前触发 `RefreshToken` 单飞轮换。 */
export const WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 仅用于 `sessionStorage` 持久化刷新凭据的键名（绝不写入 `localStorage`）。 */
export const WEB_HUB_SESSION_STORAGE_KEY = 'verdor.web.hub.session.v1';

/** 解除配对时尽力调用远端 `Logout` 吊销 Refresh Token 的有界超时（3 秒），避免阻塞本地断链。 */
export const WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

const WEB_EXPIRED_GRANT_MESSAGE =
  '当前设备的 Hub 配对授权已失效或已被吊销，请前往 Hub 管理网页重新生成配对链接并重新配对。';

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
  /** 当主动解除配对或页面卸载时清理活跃中继隧道与工作台连接的回调。 */
  readonly onDisconnectTunnel?: () => Promise<void> | void;
}

// ==============================
// 导出纯 Web VerdorHub 客户端类
// ==============================

/**
 * `[Renderer]` 实现精简 {@link HubApi} 契约的纯 Web VerdorHub 客户端。
 */
export class WebHubClient implements HubApi {
  private readonly tofuStore: TofuStore;
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly sessionStorageImpl: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly connectViaRelay?: (config: ConnectionConfig) => Promise<ConnectionState>;
  private readonly onDisconnectTunnel?: () => Promise<void> | void;

  private loadedFromSessionStorage = false;
  private hubUrl = '';
  private grantId = '';
  private clientName = '';
  private profile: HubUserProfile | null = null;
  private accessToken = '';
  private accessExpiresMs = 0;
  private refreshToken = '';
  private refreshExpiresMs = 0;
  private expiredReason: string | null = null;
  private refreshInFlight: Promise<string> | null = null;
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

  /** 读取当前脱敏的 Hub 客户端配对会话摘要（绝不返回明文令牌）。 */
  public async getSession(): Promise<HubSessionSummary> {
    this.ensureLoadedFromSessionStorage();
    return this.buildSessionSummary();
  }

  /** 解析一次性配对链接并调用 `ExchangePairingKey` 完成客户端授权接入。 */
  public async pairWithLink(
    input: string,
    clientName?: string,
    fallbackHubUrl?: string,
  ): Promise<HubSessionSummary> {
    this.ensureLoadedFromSessionStorage();
    const parsed = parseHubPairingInput(input, fallbackHubUrl);
    const resolvedClientName = (clientName ?? '').trim() || 'VerdorWeb';

    const gen = this.advanceSessionGeneration();
    let raw: RawExchangePairingKeyResponse;
    try {
      raw = await this.invokeConnect<
        { pairingCode: string; clientName: string; platform: string },
        RawExchangePairingKeyResponse
      >(parsed.hubUrl, 'verdor.hub.v1.ClientPairingService', 'ExchangePairingKey', {
        pairingCode: parsed.pairingCode,
        clientName: resolvedClientName,
        platform: 'web',
      });
    } catch (err) {
      if (err instanceof WebHubRpcError) {
        if (err.code === 'unauthenticated') {
          throw new WebHubRpcError(
            'unauthenticated',
            '配对密钥无效或格式不受支持，请在 Hub 网页重新生成配对链接',
            err.httpStatus,
          );
        }
        if (err.code === 'failed_precondition') {
          throw new WebHubRpcError(
            'failed_precondition',
            '配对链接已过期、已被使用或已作废，请在 Hub 网页重新生成配对链接',
            err.httpStatus,
          );
        }
        if (err.code === 'resource_exhausted') {
          throw new WebHubRpcError(
            'resource_exhausted',
            '配对请求过于频繁，请稍后再试',
            err.httpStatus,
          );
        }
      }
      throw err;
    }

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '配对会话状态已变更，本次配对结果已忽略');
    }
    if (!raw.tokens) {
      throw new WebHubRpcError('internal', '配对响应缺少有效会话令牌');
    }

    const grantId = typeof raw.grant?.grantId === 'string' ? raw.grant.grantId.trim() : '';
    const effectiveClientName =
      (typeof raw.grant?.clientName === 'string' ? raw.grant.clientName.trim() : '') ||
      resolvedClientName;

    this.applyFullTokens(parsed.hubUrl, raw.tokens, grantId, effectiveClientName);
    return this.buildSessionSummary();
  }

  /**
   * 解除当前客户端配对：同步推进代际、清空内存与 `sessionStorage` 凭证并断开活跃中继隧道，
   * 随后在 3 秒有界超时内尽力通知服务端吊销 Refresh Token。
   */
  public async unpair(): Promise<void> {
    this.ensureLoadedFromSessionStorage();
    const targetUrl = this.hubUrl;
    const tokenToRevoke = this.refreshToken;

    this.advanceSessionGeneration();
    this.clearAllAuthState();

    if (this.onDisconnectTunnel) {
      await Promise.resolve(this.onDisconnectTunnel()).catch(() => undefined);
    }

    if (targetUrl && tokenToRevoke) {
      try {
        await this.invokeConnect<{ refreshToken: string }, Record<string, never>>(
          targetUrl,
          'verdor.hub.v1.AuthService',
          'Logout',
          { refreshToken: tokenToRevoke },
          undefined,
          WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS,
        );
      } catch {
        // 即使网络离线、超时或令牌已失效，也确保本地已完成清理
      }
    }
  }

  // ==============================
  // 设备目录与零知识 E2EE 建连
  // ==============================

  /** 列出当前授权名下全部已登记设备节点及其在线态与浏览器本地 TOFU 校验状态。 */
  public async listMyNodes(): Promise<HubNodeInfo[]> {
    const raw = await this.invokeAuthenticated<
      Record<string, never>,
      { nodes?: RawNodeInfo[] }
    >('verdor.hub.v1.NodeDirectoryService', 'ListMyNodes', {});

    const currentHub = this.hubUrl;
    const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    return Promise.all(
      nodes.map(async (item): Promise<HubNodeInfo> => {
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
      }),
    );
  }

  /** 向 VerdorHub 申请接入指定在线节点的一次性 `client_ticket` 与目标 32 字节静态公钥。 */
  public async openRelaySession(daemonId: string): Promise<WebHubOpenRelaySessionTicket> {
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new WebHubRpcError('invalid_argument', '目标设备 ID（daemonId）不能为空');
    }

    const gen = this.sessionGeneration;
    const raw = await this.invokeAuthenticated<
      { daemonId: string },
      RawOpenRelaySessionResponse
    >('verdor.hub.v1.NodeDirectoryService', 'OpenRelaySession', {
      daemonId: trimmed,
    });
    if (gen !== this.sessionGeneration) {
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

  /**
   * 申请一次性零知识中继票据、执行浏览器本地 TOFU 公钥校验、建立 `WSS → Noise NK → yamux`
   * 加密隧道并切换工作台至目标远端设备。
   */
  public async connectNode(
    daemonId: string,
    options?: HubConnectNodeOptions,
  ): Promise<HubConnectNodeResult> {
    const trimmedDaemonId = daemonId.trim();
    if (!trimmedDaemonId) {
      return { ok: false, error: '目标设备 ID 不能为空' };
    }

    const gen = this.sessionGeneration;
    let ticket: WebHubOpenRelaySessionTicket;
    try {
      ticket = await this.openRelaySession(trimmedDaemonId);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (gen !== this.sessionGeneration) {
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

    if (gen !== this.sessionGeneration) {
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

      if (gen !== this.sessionGeneration) {
        await Promise.resolve(this.onDisconnectTunnel?.()).catch(() => undefined);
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

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    this.refreshInFlight = null;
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
      const parsed = JSON.parse(raw) as Partial<PersistedWebHubSession>;
      const validated = validatePersistedWebSession(parsed);
      if (validated) {
        this.hubUrl = validated.hubUrl;
        this.grantId = validated.grantId;
        this.clientName = validated.clientName;
        this.profile = {
          userId: validated.userId,
          username: validated.username,
          role: validated.role,
        };
        this.refreshToken = validated.refreshToken;
        this.refreshExpiresMs = validated.refreshExpiresMs;
        this.expiredReason = null;
      }
    } catch {
      // 存储损坏或非法地址不静默放行
    }
  }

  private saveRefreshSessionToStorage(): void {
    if (!this.sessionStorageImpl || !this.hubUrl || !this.refreshToken) {
      return;
    }
    const record: PersistedWebHubSession = {
      hubUrl: this.hubUrl,
      grantId: this.grantId,
      clientName: this.clientName,
      userId: this.profile?.userId ?? '',
      username: this.profile?.username ?? '',
      role: this.profile?.role ?? '',
      refreshToken: this.refreshToken,
      refreshExpiresMs: this.refreshExpiresMs,
    };
    try {
      this.sessionStorageImpl.setItem(WEB_HUB_SESSION_STORAGE_KEY, JSON.stringify(record));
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
        persistedInSecureStorage: false,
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
      throw new WebHubRpcError('internal', '服务端返回的会话令牌缺少访问凭据');
    }

    const user: HubUserProfile = {
      userId: typeof tokens.user?.userId === 'string' ? tokens.user.userId : this.profile?.userId ?? '',
      username:
        typeof tokens.user?.username === 'string' && tokens.user.username.trim()
          ? tokens.user.username.trim()
          : this.profile?.username || '',
      role: typeof tokens.user?.role === 'string' ? tokens.user.role : this.profile?.role ?? '',
    };

    this.hubUrl = normalizedHubUrl;
    this.grantId = grantId || this.grantId;
    this.clientName = clientName || this.clientName;
    this.profile = user;
    this.accessToken = accessToken;
    this.accessExpiresMs = parseInt64(tokens.accessExpiresMs);
    this.refreshToken = refreshToken;
    this.refreshExpiresMs = parseInt64(tokens.refreshExpiresMs);
    this.expiredReason = null;

    if (refreshToken) {
      this.saveRefreshSessionToStorage();
    }
  }

  private wipeEphemeralMemorySecrets(): void {
    this.accessToken = '';
    this.accessExpiresMs = 0;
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
    this.expiredReason = null;
    this.clearSessionStorageOnly();
  }

  private async ensureFreshAccessToken(forceRefresh = false): Promise<string> {
    this.ensureLoadedFromSessionStorage();
    if (!this.hubUrl || (!this.accessToken && !this.refreshToken)) {
      throw new WebHubRpcError(
        'unauthenticated',
        this.expiredReason || '尚未配对 VerdorHub，请先粘贴配对链接完成配对',
      );
    }

    const nowMs = this.now();
    const accessValid =
      !forceRefresh &&
      Boolean(this.accessToken) &&
      (this.accessExpiresMs === 0 ||
        nowMs + WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS < this.accessExpiresMs);

    if (accessValid) {
      return this.accessToken;
    }

    if (!this.refreshToken) {
      if (!forceRefresh && this.accessToken) {
        return this.accessToken;
      }
      this.markSessionExpired(WEB_EXPIRED_GRANT_MESSAGE);
      throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE);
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
          throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.tokens) {
          this.markSessionExpired(WEB_EXPIRED_GRANT_MESSAGE);
          throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE);
        }
        this.applyFullTokens(hubUrl, raw.tokens, preservedGrantId, preservedClientName);
        return this.accessToken;
      } catch (err) {
        if (gen !== this.sessionGeneration) {
          throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof WebHubRpcError &&
          (err.code === 'unauthenticated' || err.code === 'permission_denied' || err.httpStatus === 401)
        ) {
          this.markSessionExpired(WEB_EXPIRED_GRANT_MESSAGE);
          throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE, err.httpStatus);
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
      throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换');
    }
    const hubUrl = this.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        gen === this.sessionGeneration &&
        err instanceof WebHubRpcError &&
        (err.code === 'unauthenticated' || err.httpStatus === 401)
      ) {
        if (this.refreshToken) {
          const refreshed = await this.ensureFreshAccessToken(true);
          if (gen !== this.sessionGeneration) {
            throw new WebHubRpcError('unauthenticated', '配对会话已退出或切换');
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
              retryErr instanceof WebHubRpcError &&
              (retryErr.code === 'unauthenticated' || retryErr.httpStatus === 401)
            ) {
              this.markSessionExpired(WEB_EXPIRED_GRANT_MESSAGE);
              throw new WebHubRpcError(
                'unauthenticated',
                WEB_EXPIRED_GRANT_MESSAGE,
                retryErr.httpStatus,
              );
            }
            throw retryErr;
          }
        }
        this.markSessionExpired(WEB_EXPIRED_GRANT_MESSAGE);
        throw new WebHubRpcError('unauthenticated', WEB_EXPIRED_GRANT_MESSAGE, err.httpStatus);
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

    const controller =
      typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController === 'function'
        ? new AbortController()
        : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let response: Response;
    try {
      response = await fetcher(`${safeHubUrl}/${service}/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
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
      throw new WebHubRpcError(code, message, response.status);
    }

    const text = await response.text();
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

interface RawExchangePairingKeyResponse {
  tokens?: RawAuthTokens;
  grant?: {
    grantId?: unknown;
    clientName?: unknown;
    platform?: unknown;
  };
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
