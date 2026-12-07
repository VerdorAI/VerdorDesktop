/**
 * `[Renderer]` 纯浏览器静态 Web SPA 的 VerdorHub（`verdor.hub.v1`）完整 {@link HubApi} 客户端实现。
 *
 * @remarks
 * 本模块运行于纯静态浏览器环境（零 Node、零 Electron 依赖），提供与 Electron 主进程
 * `HubRpcService` 等价的完整账号认证、强制二次验证（TOTP / WebAuthn Passkey / 恢复码）、
 * `vhub_` 中继令牌管理、设备目录、IndexedDB TOFU 公钥钉扎及零知识 E2EE 节点建连编排：
 * - **内存与会话存储隔离**：`accessToken` 与受限 `mfaToken` 仅驻留 JS 内存（绝不写 `localStorage`），
 *   `refreshToken` 仅存同源 `sessionStorage`；监听 `pagehide` / `beforeunload` 并在 `logout()` 时
 *   立即释放活跃隧道与清空内存凭证；
 * - **运行期独立部署配置**：`getRuntimeHubConfig()` 按 `window.__VERDOR_HUB_CONFIG__` →
 *   同目录可选 `/hub-config.json`（2s 超时、404 静默回退）→ 同源 `window.location.origin` 顺序解析；
 * - **单飞刷新轮换**：内置 Single-Flight `RefreshToken` 与 `unauthenticated` 自动续期重试一次机制。
 */

import type {
  HubApi,
  HubAuthStatus,
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubCreateRelayTokenResult,
  HubDaemonTrustStatus,
  HubLoginResult,
  HubMfaMethod,
  HubMfaPolicy,
  HubMfaStatus,
  HubNodeInfo,
  HubPasskeyChallenge,
  HubPasskeyInfo,
  HubPasskeyRegisterResult,
  HubRegistrationMode,
  HubRelayTokenInfo,
  HubRuntimeConfig,
  HubServerPolicy,
  HubSessionSummary,
  HubTotpEnrollConfirmed,
  HubTotpEnrollInfo,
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
import type { ConnectionConfig, ConnectionState } from '@shared/types/index';
import { createBrowserTofuStore, trustDaemonPubKeyInStore } from './hub-tofu-idb';
import { isWebAuthnPasskeySupported } from './webauthn';

// ==============================
// 导出常量、错误类与客户端配置接口
// ==============================

/** `access_token` 距过期不足 30 秒时提前触发 `RefreshToken` 单飞轮换。 */
export const WEB_HUB_ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 仅用于 `sessionStorage` 持久化刷新凭据的键名（绝不写入 `localStorage`）。 */
export const WEB_HUB_SESSION_STORAGE_KEY = 'verdor.web.hub.session.v1';

/** 运行期探测可选 `/hub-config.json` 的超时毫秒数（2 秒）。 */
const HUB_CONFIG_PROBE_TIMEOUT_MS = 2_000;

/** 退出登录时尽力调用远端 `Logout` 吊销 Refresh Token 的有界超时（3 秒），避免阻塞本地断链。 */
export const WEB_HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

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
  /** 当主动登出或页面卸载时清理活跃中继隧道与工作台连接的回调。 */
  readonly onDisconnectTunnel?: () => Promise<void> | void;
  /** 是否允许在未配置 `window.__VERDOR_HUB_CONFIG__` 时按需探测同目录 `/hub-config.json`（默认 `true`）。 */
  readonly probeHubConfigJson?: boolean;
}

// ==============================
// 导出纯 Web VerdorHub 客户端类
// ==============================

/**
 * `[Renderer]` 实现完整 {@link HubApi} 契约的纯静态 Web SPA VerdorHub 客户端。
 */
export class WebHubClient implements HubApi {
  private readonly tofuStore: TofuStore;
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly sessionStorageImpl: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly connectViaRelay?: (config: ConnectionConfig) => Promise<ConnectionState>;
  private readonly onDisconnectTunnel?: () => Promise<void> | void;
  private readonly probeHubConfigJson: boolean;

  private loadedFromSessionStorage = false;
  private hubUrl = '';
  private profile: HubUserProfile | null = null;
  private accessToken = '';
  private accessExpiresMs = 0;
  private refreshToken = '';
  private refreshExpiresMs = 0;
  private cachedMfaStatus: HubMfaStatus | null = null;
  private pendingMfa: PendingMfaState | null = null;
  private refreshInFlight: Promise<string> | null = null;
  private probedConfigPromise: Promise<ProbedHubConfig | null> | null = null;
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
    this.probeHubConfigJson = options.probeHubConfigJson ?? true;

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this.handlePageUnload);
      window.addEventListener('beforeunload', this.handlePageUnload);
    }
  }

  /** 返回当前绑定的浏览器 TOFU 信任库实例。 */
  public getTofuStore(): TofuStore {
    return this.tofuStore;
  }

  /** 返回当前单调递增的认证会话代际编号（用于隔离退出/切号/pagehide 后的迟到异步结果）。 */
  public getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  /** 释放页面卸载监听器并清空内存中的敏感访问令牌与待完成 MFA 票据（幂等）。 */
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
  // 账号认证与会话管理（AuthService）
  // ==============================

  /** 读取当前脱敏的 Hub 登录与待完成 MFA 会话摘要（绝不返回明文令牌）。 */
  public async getSession(): Promise<HubSessionSummary> {
    this.ensureLoadedFromSessionStorage();
    return this.buildSessionSummary();
  }

  /** 查询指定 VerdorHub 实例的注册策略、版本、MFA 策略与 Passkey 可用性。 */
  public async getServerPolicy(hubUrl: string): Promise<HubServerPolicy> {
    const normalizedUrl = assertSafeHubControlUrl(hubUrl);
    const raw = await this.invokeConnect<Record<string, never>, RawGetServerPolicyResponse>(
      normalizedUrl,
      'verdor.hub.v1.AuthService',
      'GetServerPolicy',
      {},
    );
    return {
      registrationMode: parseRegistrationMode(raw.registrationMode),
      ownerInitialized: Boolean(raw.ownerInitialized),
      hubVersion: typeof raw.hubVersion === 'string' ? raw.hubVersion : '',
      mfaPolicy: parseMfaPolicy(raw.mfaPolicy),
      passkeyEnabled: Boolean(raw.passkeyEnabled),
      webauthnRpId: typeof raw.webauthnRpId === 'string' ? raw.webauthnRpId : '',
    };
  }

  /** 使用用户名与密码登录指定 Hub，按服务端策略返回已认证态或待 MFA 过渡态。 */
  public async login(hubUrl: string, username: string, password: string): Promise<HubLoginResult> {
    this.ensureLoadedFromSessionStorage();
    const normalizedUrl = assertSafeHubControlUrl(hubUrl);
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      throw new WebHubRpcError('invalid_argument', '请输入用户名');
    }
    if (!password) {
      throw new WebHubRpcError('invalid_argument', '请输入密码');
    }

    const gen = this.advanceSessionGeneration();
    const raw = await this.invokeConnect<
      { username: string; password: string },
      RawLoginResponse
    >(normalizedUrl, 'verdor.hub.v1.AuthService', 'Login', {
      username: trimmedUser,
      password,
    });

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，本次登录结果已忽略');
    }

    const availableMethods = parseMfaMethods(raw.availableMethods);

    if (raw.mfaSetupRequired) {
      const mfaToken = typeof raw.mfaToken === 'string' ? raw.mfaToken.trim() : '';
      if (!mfaToken) {
        throw new WebHubRpcError('internal', '服务端要求首次绑定二次验证，但未返回临时票据');
      }
      const mfaExpiresMs = parseInt64(raw.mfaExpiresMs) || this.now() + 10 * 60_000;
      this.clearAuthenticatedStateOnly();
      this.pendingMfa = {
        kind: 'mfa_enroll',
        hubUrl: normalizedUrl,
        username: trimmedUser,
        mfaToken,
        expiresMs: mfaExpiresMs,
        availableMethods,
      };
      return {
        status: 'mfa_enroll',
        hubUrl: normalizedUrl,
        profile: null,
        availableMethods,
        mfaExpiresMs,
      };
    }

    if (raw.mfaRequired) {
      const mfaToken = typeof raw.mfaToken === 'string' ? raw.mfaToken.trim() : '';
      if (!mfaToken) {
        throw new WebHubRpcError('internal', '服务端要求二次验证，但未返回临时票据');
      }
      const mfaExpiresMs = parseInt64(raw.mfaExpiresMs) || this.now() + 5 * 60_000;
      this.clearAuthenticatedStateOnly();
      this.pendingMfa = {
        kind: 'mfa_verify',
        hubUrl: normalizedUrl,
        username: trimmedUser,
        mfaToken,
        expiresMs: mfaExpiresMs,
        availableMethods,
      };
      return {
        status: 'mfa_verify',
        hubUrl: normalizedUrl,
        profile: null,
        availableMethods,
        mfaExpiresMs,
      };
    }

    if (!raw.tokens) {
      throw new WebHubRpcError('internal', '登录响应缺少有效会话令牌');
    }

    this.applyFullTokens(normalizedUrl, raw.tokens, trimmedUser);
    return {
      status: 'authenticated',
      hubUrl: normalizedUrl,
      profile: this.profile ? { ...this.profile } : null,
      availableMethods: [],
      mfaExpiresMs: null,
    };
  }

  /** 在开放注册模式的 Hub 上注册新账号；若服务端强制 MFA 且返回空令牌，自动衔接登录进入 `mfa_enroll`。 */
  public async register(
    hubUrl: string,
    username: string,
    password: string,
  ): Promise<HubLoginResult> {
    this.ensureLoadedFromSessionStorage();
    const normalizedUrl = assertSafeHubControlUrl(hubUrl);
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      throw new WebHubRpcError('invalid_argument', '请输入用户名');
    }
    if (!password) {
      throw new WebHubRpcError('invalid_argument', '请输入密码');
    }

    const gen = this.advanceSessionGeneration();
    const raw = await this.invokeConnect<
      { username: string; password: string },
      { tokens?: RawAuthTokens }
    >(normalizedUrl, 'verdor.hub.v1.AuthService', 'Register', {
      username: trimmedUser,
      password,
    });

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，本次注册结果已忽略');
    }

    const hasAccessToken =
      Boolean(raw.tokens) &&
      typeof raw.tokens?.accessToken === 'string' &&
      Boolean(raw.tokens.accessToken.trim());
    if (!raw.tokens || !hasAccessToken) {
      // 服务端开启强制 MFA 时 Register 返回空 tokens，自动衔接一次 Login 进入 mfa_enroll 绑定流
      return this.login(normalizedUrl, trimmedUser, password);
    }

    this.applyFullTokens(normalizedUrl, raw.tokens, trimmedUser);
    return {
      status: 'authenticated',
      hubUrl: normalizedUrl,
      profile: this.profile ? { ...this.profile } : null,
      availableMethods: [],
      mfaExpiresMs: null,
    };
  }

  /** 主动退出登录：同步推进代际、清空内存与 `sessionStorage` 凭证并断开本地隧道，再以有界短超时尽力吊销远端刷新令牌。 */
  public async logout(): Promise<void> {
    this.ensureLoadedFromSessionStorage();
    const targetUrl = this.hubUrl;
    const tokenToRevoke = this.refreshToken;

    this.advanceSessionGeneration();
    this.clearAllAuthState();

    if (this.onDisconnectTunnel) {
      try {
        await this.onDisconnectTunnel();
      } catch {
        // 忽略断连清理异常
      }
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
        // 离线、超时或令牌已吊销时保证本地已彻底登出且绝不长时间阻塞
      }
    }
  }

  /** 修改当前登录账号密码（同时清除本地旧刷新令牌）。 */
  public async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!currentPassword || !newPassword) {
      throw new WebHubRpcError('invalid_argument', '当前密码与新密码均不能为空');
    }
    await this.invokeAuthenticated<
      { currentPassword: string; newPassword: string },
      Record<string, never>
    >('verdor.hub.v1.AuthService', 'ChangePassword', {
      currentPassword,
      newPassword,
    });

    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.clearPersistedSessionStorage();
  }

  // ==============================
  // 二次验证绑定、校验与管理（MfaService）
  // ==============================

  /** 查询当前账号的二次验证绑定状态、Passkey 清单与剩余恢复码数量。 */
  public async getMfaStatus(): Promise<HubMfaStatus> {
    const raw = await this.invokeWithFullOrMfaToken<
      Record<string, never>,
      RawGetMfaStatusResponse
    >('any', 'verdor.hub.v1.MfaService', 'GetMfaStatus', {});
    const status = parseMfaStatus(raw);
    this.cachedMfaStatus = status;
    return status;
  }

  /** 启动验证器应用（TOTP）绑定流程，返回 Base32 密钥与 `otpauth://` 二维码链接。 */
  public async beginTotpEnroll(): Promise<HubTotpEnrollInfo> {
    const raw = await this.invokeWithFullOrMfaToken<
      Record<string, never>,
      RawBeginTotpEnrollResponse
    >('mfa_enroll', 'verdor.hub.v1.MfaService', 'BeginTotpEnroll', {});
    return {
      secretBase32: typeof raw.secretBase32 === 'string' ? raw.secretBase32 : '',
      otpauthUri: typeof raw.otpauthUri === 'string' ? raw.otpauthUri : '',
      issuer: typeof raw.issuer === 'string' ? raw.issuer : 'VerdorHub',
      accountName: typeof raw.accountName === 'string' ? raw.accountName : '',
    };
  }

  /** 提交 6 位动态码确认 TOTP 绑定；首次绑定返回一次性恢复码并在强制绑定态晋升正式会话。 */
  public async confirmTotpEnroll(code: string): Promise<HubTotpEnrollConfirmed> {
    const normalizedCode = normalizeTotpCode(code);
    const activeHub = this.getActiveHubUrl();
    const fallbackUser = this.pendingMfa?.username ?? this.profile?.username ?? '';
    const gen = this.sessionGeneration;

    const raw = await this.invokeWithFullOrMfaToken<
      { code: string },
      RawConfirmTotpEnrollResponse
    >('mfa_enroll', 'verdor.hub.v1.MfaService', 'ConfirmTotpEnroll', {
      code: normalizedCode,
    });

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，绑定确认结果已忽略');
    }

    if (raw.tokens && activeHub) {
      this.applyFullTokens(activeHub, raw.tokens, fallbackUser);
    }
    this.cachedMfaStatus = null;

    return {
      recoveryCodes: Array.isArray(raw.recoveryCodes)
        ? raw.recoveryCodes.filter((item): item is string => typeof item === 'string')
        : [],
      session: this.buildSessionSummary(),
    };
  }

  /** 关闭当前账号的 TOTP 二次验证（强制策略下最后一个因子禁止删除）。 */
  public async disableTotp(currentPassword: string, totpCode: string): Promise<void> {
    await this.invokeAuthenticated<
      { currentPassword: string; totpCode: string },
      Record<string, never>
    >('verdor.hub.v1.MfaService', 'DisableTotp', {
      currentPassword: currentPassword ?? '',
      totpCode: totpCode.trim() ? normalizeTotpCode(totpCode) : '',
    });
    this.cachedMfaStatus = null;
  }

  /** 在登录二步验证阶段校验 6 位 TOTP 动态码并换发正式会话。 */
  public async verifyTotp(code: string): Promise<HubSessionSummary> {
    const normalizedCode = normalizeTotpCode(code);
    const pending = this.requirePendingMfa('mfa_verify');
    const gen = this.sessionGeneration;
    const raw = await this.invokeConnect<{ code: string }, { tokens?: RawAuthTokens }>(
      pending.hubUrl,
      'verdor.hub.v1.MfaService',
      'VerifyTotp',
      { code: normalizedCode },
      pending.mfaToken,
    );
    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，二步验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new WebHubRpcError('internal', '二步验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /** 在登录二步验证阶段消费 8 位一次性恢复码并换发正式会话。 */
  public async verifyRecoveryCode(code: string): Promise<HubSessionSummary> {
    const normalizedCode = normalizeRecoveryCode(code);
    const pending = this.requirePendingMfa('mfa_verify');
    const gen = this.sessionGeneration;
    const raw = await this.invokeConnect<{ code: string }, { tokens?: RawAuthTokens }>(
      pending.hubUrl,
      'verdor.hub.v1.MfaService',
      'VerifyRecoveryCode',
      { code: normalizedCode },
      pending.mfaToken,
    );
    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，恢复码验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new WebHubRpcError('internal', '恢复码验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /** 重新签发 10 组一次性恢复码并覆盖旧码。 */
  public async regenerateRecoveryCodes(
    currentPassword: string,
    totpCode: string,
  ): Promise<string[]> {
    const raw = await this.invokeAuthenticated<
      { currentPassword: string; totpCode: string },
      { recoveryCodes?: unknown }
    >('verdor.hub.v1.MfaService', 'RegenerateRecoveryCodes', {
      currentPassword: currentPassword ?? '',
      totpCode: totpCode.trim() ? normalizeTotpCode(totpCode) : '',
    });
    this.cachedMfaStatus = null;
    return Array.isArray(raw.recoveryCodes)
      ? raw.recoveryCodes.filter((item): item is string => typeof item === 'string')
      : [];
  }

  /** 启动 WebAuthn Passkey 注册并获取服务端挑战与 `CreationOptions` JSON。 */
  public async beginPasskeyRegister(label: string): Promise<HubPasskeyChallenge> {
    const raw = await this.invokeWithFullOrMfaToken<
      { label: string },
      RawPasskeyChallengeResponse
    >('mfa_enroll', 'verdor.hub.v1.MfaService', 'BeginPasskeyRegister', {
      label: label.trim(),
    });
    return {
      challengeId: typeof raw.challengeId === 'string' ? raw.challengeId : '',
      optionsJson: typeof raw.optionsJson === 'string' ? raw.optionsJson : '',
    };
  }

  /** 提交浏览器生成的 WebAuthn Attestation JSON 完成 Passkey 注册。 */
  public async finishPasskeyRegister(
    challengeId: string,
    label: string,
    credentialJson: string,
  ): Promise<HubPasskeyRegisterResult> {
    const activeHub = this.getActiveHubUrl();
    const fallbackUser = this.pendingMfa?.username ?? this.profile?.username ?? '';
    const gen = this.sessionGeneration;
    const raw = await this.invokeWithFullOrMfaToken<
      { challengeId: string; label: string; credentialJson: string },
      RawFinishPasskeyRegisterResponse
    >('mfa_enroll', 'verdor.hub.v1.MfaService', 'FinishPasskeyRegister', {
      challengeId: challengeId.trim(),
      label: label.trim(),
      credentialJson,
    });

    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，通行密钥绑定结果已忽略');
    }

    if (raw.tokens && activeHub) {
      this.applyFullTokens(activeHub, raw.tokens, fallbackUser);
    }
    this.cachedMfaStatus = null;

    return {
      passkey: parsePasskeyInfo(raw.passkey),
      recoveryCodes: Array.isArray(raw.recoveryCodes)
        ? raw.recoveryCodes.filter((item): item is string => typeof item === 'string')
        : [],
      session: this.buildSessionSummary(),
    };
  }

  /** 启动 WebAuthn Passkey 登录二次验证并获取服务端挑战与 `RequestOptions` JSON。 */
  public async beginPasskeyLogin(): Promise<HubPasskeyChallenge> {
    const pending = this.requirePendingMfa('mfa_verify');
    const raw = await this.invokeConnect<Record<string, never>, RawPasskeyChallengeResponse>(
      pending.hubUrl,
      'verdor.hub.v1.MfaService',
      'BeginPasskeyLogin',
      {},
      pending.mfaToken,
    );
    return {
      challengeId: typeof raw.challengeId === 'string' ? raw.challengeId : '',
      optionsJson: typeof raw.optionsJson === 'string' ? raw.optionsJson : '',
    };
  }

  /** 提交浏览器生成的 WebAuthn Assertion JSON 完成二步验证并换发正式会话。 */
  public async finishPasskeyLogin(
    challengeId: string,
    credentialJson: string,
  ): Promise<HubSessionSummary> {
    const pending = this.requirePendingMfa('mfa_verify');
    const gen = this.sessionGeneration;
    const raw = await this.invokeConnect<
      { challengeId: string; credentialJson: string },
      { tokens?: RawAuthTokens }
    >(
      pending.hubUrl,
      'verdor.hub.v1.MfaService',
      'FinishPasskeyLogin',
      {
        challengeId: challengeId.trim(),
        credentialJson,
      },
      pending.mfaToken,
    );
    if (gen !== this.sessionGeneration) {
      throw new WebHubRpcError('cancelled', '账号会话状态已变更，通行密钥验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new WebHubRpcError('internal', '通行密钥验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /** 删除账号名下指定的已绑定 Passkey。 */
  public async deletePasskey(passkeyId: string): Promise<void> {
    const trimmed = passkeyId.trim();
    if (!trimmed) {
      throw new WebHubRpcError('invalid_argument', 'passkeyId 不能为空');
    }
    await this.invokeAuthenticated<{ passkeyId: string }, Record<string, never>>(
      'verdor.hub.v1.MfaService',
      'DeletePasskey',
      { passkeyId: trimmed },
    );
    this.cachedMfaStatus = null;
  }

  // ==============================
  // 中继令牌管理（RelayTokenService）
  // ==============================

  /** 列出当前账号名下全部 `vhub_` 设备接入中继令牌的脱敏列表。 */
  public async listRelayTokens(): Promise<HubRelayTokenInfo[]> {
    const raw = await this.invokeAuthenticated<
      Record<string, never>,
      { tokens?: RawRelayTokenInfo[] }
    >('verdor.hub.v1.RelayTokenService', 'ListRelayTokens', {});
    return Array.isArray(raw.tokens) ? raw.tokens.map(parseRelayTokenInfo) : [];
  }

  /** 创建新的 `vhub_` 设备接入中继令牌（明文仅本次响应返回一次）。 */
  public async createRelayToken(
    label: string,
    expiresInSec?: number,
  ): Promise<HubCreateRelayTokenResult> {
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      throw new WebHubRpcError('invalid_argument', '令牌备注名不能为空');
    }
    const payload: { label: string; expiresInSec?: string } = { label: trimmedLabel };
    if (typeof expiresInSec === 'number' && Number.isFinite(expiresInSec) && expiresInSec > 0) {
      payload.expiresInSec = String(Math.floor(expiresInSec));
    }

    const raw = await this.invokeAuthenticated<
      { label: string; expiresInSec?: string },
      { token?: RawRelayTokenInfo; plaintextToken?: string }
    >('verdor.hub.v1.RelayTokenService', 'CreateRelayToken', payload);

    return {
      token: parseRelayTokenInfo(raw.token),
      plaintextToken: typeof raw.plaintextToken === 'string' ? raw.plaintextToken : '',
    };
  }

  /** 吊销指定中继令牌并立即踢下线关联在线守护进程。 */
  public async revokeRelayToken(tokenId: string): Promise<void> {
    const trimmed = tokenId.trim();
    if (!trimmed) {
      throw new WebHubRpcError('invalid_argument', 'tokenId 不能为空');
    }
    await this.invokeAuthenticated<{ tokenId: string }, Record<string, never>>(
      'verdor.hub.v1.RelayTokenService',
      'RevokeRelayToken',
      { tokenId: trimmed },
    );
  }

  // ==============================
  // 设备目录、TOFU 校验与 E2EE 节点建连（NodeDirectoryService）
  // ==============================

  /** 列出当前账号名下全部已登记设备节点，并结合浏览器 TOFU 信任库计算每台设备的信任态。 */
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
            // 保留服务端原始值，由建连阶段严格校验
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

  /** 从账号目录移除指定设备节点并立即断开其在线控制连接。 */
  public async removeMyNode(daemonId: string): Promise<void> {
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new WebHubRpcError('invalid_argument', 'daemonId 不能为空');
    }
    await this.invokeAuthenticated<{ daemonId: string }, Record<string, never>>(
      'verdor.hub.v1.NodeDirectoryService',
      'RemoveMyNode',
      { daemonId: trimmed },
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
      throw new WebHubRpcError('cancelled', '账号会话已变更，已取消中继连接票据申请');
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
        error: '连接已取消：账号已退出或会话已切换',
      };
    }

    // 仅在用户核对并二次确认且期望公钥与本次远端下发公钥字节级一致时才覆盖本地信任记录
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
        error: '连接已取消：账号已退出或会话已切换',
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
          error: '连接已中止：账号状态在建连期间已变更',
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

  /**
   * 读取纯静态 Web 运行期的默认 VerdorHub 配置与生物识别能力。
   *
   * @remarks
   * 优先级：`window.__VERDOR_HUB_CONFIG__` → 同目录可选 `/hub-config.json`（缓存 + 2s 超时、
   * 404 静默回退）→ 同源 `window.location.origin`（同域部署场景）。
   */
  public async getRuntimeHubConfig(): Promise<HubRuntimeConfig> {
    const passkeySupported = isWebAuthnPasskeySupported();
    const winConfig = readWindowHubConfig();

    let defaultHubUrl = normalizeOptionalHubUrl(winConfig?.defaultHubUrl);
    let allowCustomHubUrl =
      typeof winConfig?.allowCustomHubUrl === 'boolean' ? winConfig.allowCustomHubUrl : true;

    if (!defaultHubUrl && this.probeHubConfigJson) {
      const probed = await this.probeSameOriginHubConfig();
      if (probed) {
        defaultHubUrl = normalizeOptionalHubUrl(probed.defaultHubUrl);
        if (typeof probed.allowCustomHubUrl === 'boolean') {
          allowCustomHubUrl = probed.allowCustomHubUrl;
        }
      }
    }

    if (!defaultHubUrl) {
      defaultHubUrl = resolveSameOriginFallbackUrl();
    }

    return {
      defaultHubUrl,
      allowCustomHubUrl,
      passkeySupported,
    };
  }

  // ==============================
  // 私有会话恢复、自动刷新与 Connect-Web 请求辅助
  // ==============================

  private advanceSessionGeneration(): number {
    this.sessionGeneration += 1;
    this.refreshInFlight = null;
    return this.sessionGeneration;
  }

  private getActiveHubUrl(): string {
    this.ensureLoadedFromSessionStorage();
    if (this.hubUrl) {
      return this.hubUrl;
    }
    return this.getValidPendingMfa()?.hubUrl ?? '';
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
      if (
        typeof parsed.hubUrl === 'string' &&
        parsed.hubUrl.trim() &&
        typeof parsed.refreshToken === 'string' &&
        parsed.refreshToken.trim()
      ) {
        this.hubUrl = assertSafeHubControlUrl(parsed.hubUrl);
        this.refreshToken = parsed.refreshToken.trim();
        this.refreshExpiresMs = parseInt64(parsed.refreshExpiresMs);
        this.profile = {
          userId: typeof parsed.userId === 'string' ? parsed.userId : '',
          username: typeof parsed.username === 'string' ? parsed.username : '',
          role: typeof parsed.role === 'string' ? parsed.role : '',
        };
      }
    } catch {
      this.clearPersistedSessionStorage();
    }
  }

  private persistRefreshSession(): void {
    if (!this.sessionStorageImpl) {
      return;
    }
    if (!this.hubUrl || !this.refreshToken) {
      this.clearPersistedSessionStorage();
      return;
    }
    const payload: PersistedWebHubSession = {
      hubUrl: this.hubUrl,
      userId: this.profile?.userId ?? '',
      username: this.profile?.username ?? '',
      role: this.profile?.role ?? '',
      refreshToken: this.refreshToken,
      refreshExpiresMs: this.refreshExpiresMs,
    };
    try {
      this.sessionStorageImpl.setItem(WEB_HUB_SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // sessionStorage 不可写时安全退化为纯内存会话
    }
  }

  private clearPersistedSessionStorage(): void {
    try {
      this.sessionStorageImpl?.removeItem(WEB_HUB_SESSION_STORAGE_KEY);
    } catch {
      // 忽略清理异常
    }
  }

  private wipeEphemeralMemorySecrets(): void {
    this.accessToken = '';
    this.accessExpiresMs = 0;
    this.pendingMfa = null;
  }

  private clearAuthenticatedStateOnly(): void {
    this.hubUrl = '';
    this.profile = null;
    this.accessToken = '';
    this.accessExpiresMs = 0;
    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.cachedMfaStatus = null;
    this.clearPersistedSessionStorage();
  }

  private clearAllAuthState(): void {
    this.clearAuthenticatedStateOnly();
    this.pendingMfa = null;
  }

  private getValidPendingMfa(): PendingMfaState | null {
    if (!this.pendingMfa) {
      return null;
    }
    if (this.pendingMfa.expiresMs > 0 && this.now() >= this.pendingMfa.expiresMs) {
      this.pendingMfa = null;
      return null;
    }
    return this.pendingMfa;
  }

  private requirePendingMfa(expectedKind: 'mfa_verify' | 'mfa_enroll'): PendingMfaState {
    this.ensureLoadedFromSessionStorage();
    const pending = this.getValidPendingMfa();
    if (!pending) {
      throw new WebHubRpcError(
        'unauthenticated',
        '二次验证会话已过期或不存在，请重新输入账号密码登录',
      );
    }
    if (pending.kind !== expectedKind) {
      throw new WebHubRpcError(
        'permission_denied',
        expectedKind === 'mfa_verify'
          ? '当前账号需要先完成首次二次验证绑定，而非二步校验'
          : '当前处于二步验证阶段，请先输入验证码完成登录',
      );
    }
    return pending;
  }

  private buildSessionSummary(): HubSessionSummary {
    const hasFullSession = Boolean(this.hubUrl && (this.accessToken || this.refreshToken));
    if (hasFullSession) {
      return {
        authenticated: true,
        status: 'authenticated',
        hubUrl: this.hubUrl,
        profile: this.profile ? { ...this.profile } : null,
        availableMethods: this.cachedMfaStatus ? [...this.cachedMfaStatus.availableMethods] : [],
        mfaExpiresMs: null,
        mfaStatus: this.cachedMfaStatus,
        persistedInSecureStorage: false,
      };
    }

    const pending = this.getValidPendingMfa();
    if (pending) {
      return {
        authenticated: false,
        status: pending.kind,
        hubUrl: pending.hubUrl,
        profile: null,
        availableMethods: [...pending.availableMethods],
        mfaExpiresMs: pending.expiresMs,
        mfaStatus: this.cachedMfaStatus,
        persistedInSecureStorage: false,
      };
    }

    return {
      authenticated: false,
      status: 'unauthenticated',
      hubUrl: '',
      profile: null,
      availableMethods: [],
      mfaExpiresMs: null,
      mfaStatus: null,
      persistedInSecureStorage: false,
    };
  }

  private applyFullTokens(
    normalizedHubUrl: string,
    tokens: RawAuthTokens,
    fallbackUsername: string,
  ): void {
    const accessToken = typeof tokens.accessToken === 'string' ? tokens.accessToken.trim() : '';
    const refreshToken = typeof tokens.refreshToken === 'string' ? tokens.refreshToken.trim() : '';
    if (!accessToken) {
      throw new WebHubRpcError('internal', '服务端返回的会话令牌缺少访问凭据');
    }

    const user: HubUserProfile = {
      userId:
        typeof tokens.user?.userId === 'string' ? tokens.user.userId : (this.profile?.userId ?? ''),
      username:
        typeof tokens.user?.username === 'string' && tokens.user.username.trim()
          ? tokens.user.username.trim()
          : fallbackUsername || this.profile?.username || '',
      role: typeof tokens.user?.role === 'string' ? tokens.user.role : (this.profile?.role ?? ''),
    };

    this.hubUrl = normalizedHubUrl;
    this.profile = user;
    this.accessToken = accessToken;
    this.accessExpiresMs = parseInt64(tokens.accessExpiresMs);
    this.refreshToken = refreshToken;
    this.refreshExpiresMs = parseInt64(tokens.refreshExpiresMs);
    this.pendingMfa = null;

    this.persistRefreshSession();
  }

  private async ensureFreshAccessToken(forceRefresh = false): Promise<string> {
    this.ensureLoadedFromSessionStorage();
    if (!this.hubUrl || (!this.accessToken && !this.refreshToken)) {
      throw new WebHubRpcError('unauthenticated', '尚未登录 VerdorHub 账号');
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
      this.clearAllAuthState();
      throw new WebHubRpcError('unauthenticated', '登录会话已过期，请重新登录 VerdorHub');
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const hubUrl = this.hubUrl;
    const currentRefreshToken = this.refreshToken;
    const fallbackUsername = this.profile?.username ?? '';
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
          throw new WebHubRpcError('unauthenticated', '账号会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.tokens) {
          throw new WebHubRpcError('unauthenticated', '刷新登录令牌失败，请重新登录 VerdorHub');
        }
        this.applyFullTokens(hubUrl, raw.tokens, fallbackUsername);
        return this.accessToken;
      } catch (err) {
        if (gen !== this.sessionGeneration) {
          throw new WebHubRpcError('unauthenticated', '账号会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof WebHubRpcError &&
          (err.code === 'unauthenticated' || err.code === 'permission_denied')
        ) {
          this.clearAllAuthState();
          throw new WebHubRpcError('unauthenticated', '登录凭据已失效或被吊销，请重新登录 VerdorHub');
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
      throw new WebHubRpcError('unauthenticated', '账号会话已退出或切换');
    }
    const hubUrl = this.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        gen === this.sessionGeneration &&
        err instanceof WebHubRpcError &&
        err.code === 'unauthenticated' &&
        this.refreshToken
      ) {
        const refreshed = await this.ensureFreshAccessToken(true);
        if (gen !== this.sessionGeneration) {
          throw new WebHubRpcError('unauthenticated', '账号会话已退出或切换');
        }
        return this.invokeConnect<TReq, TRes>(this.hubUrl, service, method, payload, refreshed);
      }
      throw err;
    }
  }

  private async invokeWithFullOrMfaToken<TReq extends object, TRes>(
    allowedMfaKind: 'any' | 'mfa_enroll' | 'mfa_verify',
    service: string,
    method: string,
    payload: TReq,
  ): Promise<TRes> {
    this.ensureLoadedFromSessionStorage();
    if (this.hubUrl && (this.accessToken || this.refreshToken)) {
      return this.invokeAuthenticated<TReq, TRes>(service, method, payload);
    }

    const pending = this.getValidPendingMfa();
    if (!pending) {
      throw new WebHubRpcError('unauthenticated', '尚未登录或二次验证会话已过期，请先登录');
    }
    if (allowedMfaKind !== 'any' && pending.kind !== allowedMfaKind) {
      throw new WebHubRpcError('permission_denied', '当前临时验证状态不支持执行此操作');
    }

    return this.invokeConnect<TReq, TRes>(
      pending.hubUrl,
      service,
      method,
      payload,
      pending.mfaToken,
    );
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

  private probeSameOriginHubConfig(): Promise<ProbedHubConfig | null> {
    if (this.probedConfigPromise) {
      return this.probedConfigPromise;
    }

    const origin = resolveSameOriginFallbackUrl();
    const fetcher = this.fetchImpl ?? globalThis.fetch;
    if (!origin || typeof fetcher !== 'function') {
      this.probedConfigPromise = Promise.resolve(null);
      return this.probedConfigPromise;
    }

    this.probedConfigPromise = (async () => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => controller.abort(), HUB_CONFIG_PROBE_TIMEOUT_MS)
        : null;
      try {
        const res = await fetcher(`${origin}/hub-config.json`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res.ok) {
          return null;
        }
        const parsed = (await res.json()) as Partial<ProbedHubConfig> | null;
        if (!parsed || typeof parsed !== 'object') {
          return null;
        }
        return {
          defaultHubUrl: typeof parsed.defaultHubUrl === 'string' ? parsed.defaultHubUrl : undefined,
          allowCustomHubUrl:
            typeof parsed.allowCustomHubUrl === 'boolean' ? parsed.allowCustomHubUrl : undefined,
        };
      } catch {
        return null;
      } finally {
        if (timer !== null) {
          clearTimeout(timer);
        }
      }
    })();

    return this.probedConfigPromise;
  }
}

// ==============================
// 私有类型、枚举、运行时配置与验证码归一化辅助
// ==============================

interface PersistedWebHubSession {
  hubUrl: string;
  userId: string;
  username: string;
  role: string;
  refreshToken: string;
  refreshExpiresMs: number;
}

interface PendingMfaState {
  kind: 'mfa_verify' | 'mfa_enroll';
  hubUrl: string;
  username: string;
  mfaToken: string;
  expiresMs: number;
  availableMethods: HubMfaMethod[];
}

interface ProbedHubConfig {
  defaultHubUrl?: string;
  allowCustomHubUrl?: boolean;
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

interface RawGetServerPolicyResponse {
  registrationMode?: unknown;
  ownerInitialized?: unknown;
  hubVersion?: unknown;
  mfaPolicy?: unknown;
  passkeyEnabled?: unknown;
  webauthnRpId?: unknown;
}

interface RawLoginResponse {
  tokens?: RawAuthTokens;
  mfaRequired?: unknown;
  mfaSetupRequired?: unknown;
  mfaToken?: unknown;
  mfaExpiresMs?: unknown;
  availableMethods?: unknown;
}

interface RawPasskeyInfo {
  passkeyId?: unknown;
  label?: unknown;
  createdAtMs?: unknown;
  lastUsedAtMs?: unknown;
}

interface RawGetMfaStatusResponse {
  mfaPolicy?: unknown;
  totpEnabled?: unknown;
  passkeyEnabled?: unknown;
  passkeys?: unknown;
  recoveryCodesRemaining?: unknown;
  availableMethods?: unknown;
}

interface RawBeginTotpEnrollResponse {
  secretBase32?: unknown;
  otpauthUri?: unknown;
  issuer?: unknown;
  accountName?: unknown;
}

interface RawConfirmTotpEnrollResponse {
  tokens?: RawAuthTokens;
  recoveryCodes?: unknown;
}

interface RawPasskeyChallengeResponse {
  challengeId?: unknown;
  optionsJson?: unknown;
}

interface RawFinishPasskeyRegisterResponse {
  passkey?: RawPasskeyInfo;
  tokens?: RawAuthTokens;
  recoveryCodes?: unknown;
}

interface RawRelayTokenInfo {
  tokenId?: unknown;
  label?: unknown;
  tokenPrefix?: unknown;
  createdAtMs?: unknown;
  expiresAtMs?: unknown;
  revokedAtMs?: unknown;
  lastUsedAtMs?: unknown;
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
    // 浏览器沙盒禁用 sessionStorage 时静默降级为纯内存
  }
  return null;
}

function readWindowHubConfig(): ProbedHubConfig | null {
  const g = globalThis as {
    window?: {
      __VERDOR_HUB_CONFIG__?: ProbedHubConfig;
    };
  };
  const cfg = g.window?.__VERDOR_HUB_CONFIG__;
  if (!cfg || typeof cfg !== 'object') {
    return null;
  }
  return cfg;
}

function resolveSameOriginFallbackUrl(): string {
  try {
    if (typeof window === 'undefined' || !window.location?.origin) {
      return '';
    }
    const origin = window.location.origin;
    if (!/^https?:\/\//i.test(origin)) {
      return '';
    }
    return normalizeHubUrl(origin);
  } catch {
    return '';
  }
}

function normalizeOptionalHubUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    return '';
  }
  try {
    return normalizeHubUrl(raw);
  } catch {
    return '';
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

function parseRegistrationMode(value: unknown): HubRegistrationMode {
  if (value === 1 || value === 'REGISTRATION_MODE_OPEN' || value === 'open') {
    return 'open';
  }
  if (
    value === 2 ||
    value === 'REGISTRATION_MODE_CLOSED_SINGLE_OWNER' ||
    value === 'closed_single_owner'
  ) {
    return 'closed_single_owner';
  }
  return 'unspecified';
}

function parseMfaPolicy(value: unknown): HubMfaPolicy {
  if (value === 1 || value === 'MFA_POLICY_OPTIONAL' || value === 'optional') {
    return 'optional';
  }
  if (value === 2 || value === 'MFA_POLICY_REQUIRED' || value === 'required') {
    return 'required';
  }
  return 'unspecified';
}

function parseMfaMethods(value: unknown): HubMfaMethod[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: HubMfaMethod[] = [];
  for (const item of value) {
    let parsed: HubMfaMethod | null = null;
    if (item === 1 || item === 'MFA_METHOD_TOTP' || item === 'totp') {
      parsed = 'totp';
    } else if (item === 2 || item === 'MFA_METHOD_PASSKEY' || item === 'passkey') {
      parsed = 'passkey';
    } else if (item === 3 || item === 'MFA_METHOD_RECOVERY_CODE' || item === 'recovery_code') {
      parsed = 'recovery_code';
    }
    if (parsed && !out.includes(parsed)) {
      out.push(parsed);
    }
  }
  return out;
}

function parsePasskeyInfo(raw: RawPasskeyInfo | undefined): HubPasskeyInfo {
  return {
    passkeyId: typeof raw?.passkeyId === 'string' ? raw.passkeyId : '',
    label: typeof raw?.label === 'string' ? raw.label : '',
    createdAtMs: parseInt64(raw?.createdAtMs),
    lastUsedAtMs: parseInt64(raw?.lastUsedAtMs),
  };
}

function parseMfaStatus(raw: RawGetMfaStatusResponse): HubMfaStatus {
  const passkeys = Array.isArray(raw.passkeys)
    ? raw.passkeys.map((item) => parsePasskeyInfo(item as RawPasskeyInfo))
    : [];
  return {
    mfaPolicy: parseMfaPolicy(raw.mfaPolicy),
    totpEnabled: Boolean(raw.totpEnabled),
    passkeyEnabled: Boolean(raw.passkeyEnabled),
    passkeys,
    recoveryCodesRemaining: parseInt64(raw.recoveryCodesRemaining),
    availableMethods: parseMfaMethods(raw.availableMethods),
  };
}

function parseRelayTokenInfo(raw: RawRelayTokenInfo | undefined): HubRelayTokenInfo {
  return {
    tokenId: typeof raw?.tokenId === 'string' ? raw.tokenId : '',
    label: typeof raw?.label === 'string' ? raw.label : '',
    tokenPrefix: typeof raw?.tokenPrefix === 'string' ? raw.tokenPrefix : '',
    createdAtMs: parseInt64(raw?.createdAtMs),
    expiresAtMs: parseInt64(raw?.expiresAtMs),
    revokedAtMs: parseInt64(raw?.revokedAtMs),
    lastUsedAtMs: parseInt64(raw?.lastUsedAtMs),
  };
}

function normalizeTotpCode(raw: string): string {
  const compact = String(raw ?? '').replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(compact)) {
    throw new WebHubRpcError('invalid_argument', '验证器动态码应为 6 位数字');
  }
  return compact;
}

function normalizeRecoveryCode(raw: string): string {
  const compact = String(raw ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  if (!/^[0-9A-Z]{8}$/.test(compact)) {
    throw new WebHubRpcError('invalid_argument', '一次性恢复码应为 8 位字母或数字（如 XXXX-XXXX）');
  }
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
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

export type { HubAuthStatus };
