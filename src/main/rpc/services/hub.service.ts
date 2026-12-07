/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）主进程 Connect Protocol JSON 客户端、MFA 三态会话机与令牌轮换服务。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，使用 Node 22 原生 `fetch` 调用 `VerdorHub` 控制面
 * （`POST {hubUrl}/verdor.hub.v1.<Service>/<Method>`，零额外第三方 HTTP 客户端依赖）：
 * - 完整支持 `AuthService`、`MfaService`、`RelayTokenService` 与 `NodeDirectoryService`；
 * - 通过 {@link HubSessionStore}（Electron `safeStorage`）安全持久化 `refresh_token`，拒绝明文写盘；
 * - 受限 `mfa_verify` / `mfa_enroll` 短期票据仅驻留本进程内存，绝不落盘、绝不暴露给渲染层；
 * - 内置单飞（Single-Flight）`RefreshToken` 自动轮换与 `unauthenticated` 自动续期重试一次机制；
 * - 结合 {@link KnownDaemonsStore} 在 `listMyNodes()` 中标注每台设备的本地 TOFU 公钥信任态。
 */

import type {
  HubAuthStatus,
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
} from '../../../shared/contracts/apis/hub';
import {
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  formatPubKeyFingerprint,
  normalizeHubUrl,
  type KnownDaemonRecord,
} from '../../../shared/relay';
import { HubSessionStore, type PersistedHubSession } from '../../storage/hub-session';
import { KnownDaemonsStore } from '../../storage/known-daemons';

// ==============================
// 导出常量、内部中继票据模型与错误类
// ==============================

/** `access_token` 距离过期不足该阈值（30 秒）时提前触发 `RefreshToken` 轮换。 */
export const ACCESS_TOKEN_REFRESH_LEAD_MS = 30_000;

/** 退出登录时尽力调用远端 `Logout` 吊销 Refresh Token 的有界超时（3 秒），避免阻塞本地断链。 */
export const HUB_LOGOUT_REVOKE_TIMEOUT_MS = 3_000;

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
  /** 可选默认预填的 Hub 服务地址（缺省读取环境变量 `VERDOR_HUB_URL`）。 */
  defaultHubUrl?: string;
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
 * `[Main]` 完整管理 VerdorHub 账号认证、强制 MFA、中继令牌、设备目录与 TOFU 信任库的核心服务。
 */
export class HubRpcService {
  private readonly sessionStore: HubSessionStore | null;
  private readonly knownDaemons: KnownDaemonsStore | null;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly defaultHubUrlOverride?: string;

  private loadedFromDisk = false;
  private hubUrl = '';
  private profile: HubUserProfile | null = null;
  private accessToken = '';
  private accessExpiresMs = 0;
  private refreshToken = '';
  private refreshExpiresMs = 0;
  private persistedInSecureStorage = false;
  private cachedMfaStatus: HubMfaStatus | null = null;
  private pendingMfa: PendingMfaState | null = null;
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
    this.defaultHubUrlOverride = options.defaultHubUrl;
  }

  /** 返回当前单调递增的认证会话代际编号（用于隔离退出/切号后的迟到异步结果）。 */
  public getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  /** 返回当前绑定的本地 TOFU 信任库实例（若未配置则返回 `null`）。 */
  public getKnownDaemonsStore(): KnownDaemonsStore | null {
    return this.knownDaemons;
  }

  /** 返回当前已认证或待 MFA 会话所对应的归一化 Hub 地址。 */
  public getActiveHubUrl(): string {
    this.ensureLoadedFromDisk();
    if (this.hubUrl) {
      return this.hubUrl;
    }
    const pending = this.getValidPendingMfa();
    return pending?.hubUrl ?? '';
  }

  // ==============================
  // 账号认证与会话管理（AuthService）
  // ==============================

  /**
   * 读取当前脱敏的 Hub 登录与待完成 MFA 会话摘要（绝不向渲染层暴露明文令牌）。
   */
  public async getSession(): Promise<HubSessionSummary> {
    this.ensureLoadedFromDisk();
    return this.buildSessionSummary();
  }

  /**
   * 查询指定 VerdorHub 实例的注册模式、主账号初始化状态、MFA 策略与 Passkey 可用性。
   */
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

  /**
   * 使用用户名与密码登录指定 VerdorHub，按服务端 MFA 策略返回 `authenticated` / `mfa_verify` / `mfa_enroll` 三态。
   */
  public async login(hubUrl: string, username: string, password: string): Promise<HubLoginResult> {
    this.ensureLoadedFromDisk();
    const normalizedUrl = assertSafeHubControlUrl(hubUrl);
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      throw new HubRpcError('invalid_argument', '请输入用户名');
    }
    if (!password) {
      throw new HubRpcError('invalid_argument', '请输入密码');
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，本次登录结果已忽略');
    }

    const availableMethods = parseMfaMethods(raw.availableMethods);

    if (raw.mfaSetupRequired) {
      const mfaToken = typeof raw.mfaToken === 'string' ? raw.mfaToken.trim() : '';
      if (!mfaToken) {
        throw new HubRpcError('internal', '服务端要求首次绑定二次验证，但未返回临时票据');
      }
      const mfaExpiresMs = parseInt64(raw.mfaExpiresMs) || this.now() + 10 * 60_000;
      this.clearAuthenticatedMemoryOnly();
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
        throw new HubRpcError('internal', '服务端要求二次验证，但未返回临时票据');
      }
      const mfaExpiresMs = parseInt64(raw.mfaExpiresMs) || this.now() + 5 * 60_000;
      this.clearAuthenticatedMemoryOnly();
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
      throw new HubRpcError('internal', '登录响应缺少有效会话令牌');
    }

    this.applyFullTokens(normalizedUrl, raw.tokens, trimmedUser);
    return {
      status: 'authenticated',
      hubUrl: normalizedUrl,
      profile: this.profile,
      availableMethods: [],
      mfaExpiresMs: null,
    };
  }

  /**
   * 在开放注册模式的 VerdorHub 上注册新账号；若服务端开启强制 MFA 且返回空令牌，自动衔接登录进入 `mfa_enroll`。
   */
  public async register(
    hubUrl: string,
    username: string,
    password: string,
  ): Promise<HubLoginResult> {
    this.ensureLoadedFromDisk();
    const normalizedUrl = assertSafeHubControlUrl(hubUrl);
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      throw new HubRpcError('invalid_argument', '请输入用户名');
    }
    if (!password) {
      throw new HubRpcError('invalid_argument', '请输入密码');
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，本次注册结果已忽略');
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
      profile: this.profile,
      availableMethods: [],
      mfaExpiresMs: null,
    };
  }

  /**
   * 主动退出登录：同步推进会话代际并彻底清空内存与本地安全存储凭证，随后在有界短超时内尽力吊销远端 `refresh_token`。
   */
  public async logout(): Promise<void> {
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
        // 即使网络离线、超时或令牌已失效，也确保本地已完成登出清理且绝不长时间阻塞
      }
    }
  }

  /**
   * 修改当前已登录账号密码；成功后清空本地旧刷新令牌（服务端已吊销全部历史 Refresh Token）。
   */
  public async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!currentPassword || !newPassword) {
      throw new HubRpcError('invalid_argument', '当前密码与新密码均不能为空');
    }
    await this.invokeAuthenticated<
      { currentPassword: string; newPassword: string },
      Record<string, never>
    >('verdor.hub.v1.AuthService', 'ChangePassword', {
      currentPassword,
      newPassword,
    });

    // 服务端已吊销名下全部历史 Refresh Token，立即清除本地持久化刷新凭证避免后续失效轮换
    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.persistedInSecureStorage = false;
    this.sessionStore?.clear();
  }

  // ==============================
  // 二次验证绑定、校验与管理（MfaService）
  // ==============================

  /**
   * 查询当前账号的 MFA 状态（支持 `full`、`mfa_verify`、`mfa_enroll` 三态令牌）。
   */
  public async getMfaStatus(): Promise<HubMfaStatus> {
    const raw = await this.invokeWithFullOrMfaToken<
      Record<string, never>,
      RawGetMfaStatusResponse
    >('any', 'verdor.hub.v1.MfaService', 'GetMfaStatus', {});
    const status = parseMfaStatus(raw);
    this.cachedMfaStatus = status;
    return status;
  }

  /**
   * 启动验证器应用（TOTP）绑定流程，返回 Base32 共享密钥与 `otpauth://` 二维码 URI。
   */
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

  /**
   * 提交 6 位动态码确认 TOTP 绑定；若由 `mfa_enroll` 触发则同时晋升为正式会话并持久化。
   */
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，绑定确认结果已忽略');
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

  /**
   * 关闭当前账号的 TOTP 二次验证（需 `full` 令牌与当前密码或有效动态码）。
   */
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

  /**
   * 登录二步验证：提交 6 位 TOTP 动态码换发正式会话令牌。
   */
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，二步验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new HubRpcError('internal', '二步验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /**
   * 登录二步验证：消费一次性恢复码换发正式会话令牌。
   */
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，恢复码验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new HubRpcError('internal', '恢复码验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /**
   * 重新生成 10 组一次性恢复码（需 `full` 令牌 + 当前密码或有效 TOTP 二次确认）。
   */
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

  /**
   * 启动 WebAuthn Passkey 注册流程（支持 `full` 或 `mfa_enroll` 令牌）。
   */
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

  /**
   * 提交浏览器生成的 WebAuthn Attestation JSON 完成 Passkey 注册。
   */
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，通行密钥绑定结果已忽略');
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

  /**
   * 启动 WebAuthn Passkey 登录验证流程（使用 `mfa_verify` 受限票据）。
   */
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

  /**
   * 提交浏览器生成的 WebAuthn Assertion JSON 完成二步验证并换发正式会话。
   */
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
      throw new HubRpcError('cancelled', '账号会话状态已变更，通行密钥验证结果已忽略');
    }
    if (!raw.tokens) {
      throw new HubRpcError('internal', 'Passkey 验证响应缺少正式会话令牌');
    }
    this.applyFullTokens(pending.hubUrl, raw.tokens, pending.username);
    return this.buildSessionSummary();
  }

  /**
   * 删除账号名下指定的已绑定 Passkey。
   */
  public async deletePasskey(passkeyId: string): Promise<void> {
    const trimmed = passkeyId.trim();
    if (!trimmed) {
      throw new HubRpcError('invalid_argument', 'passkeyId 不能为空');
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

  /**
   * 列出当前账号名下全部 `vhub_` 中继令牌的脱敏元数据列表。
   */
  public async listRelayTokens(): Promise<HubRelayTokenInfo[]> {
    const raw = await this.invokeAuthenticated<
      Record<string, never>,
      { tokens?: RawRelayTokenInfo[] }
    >('verdor.hub.v1.RelayTokenService', 'ListRelayTokens', {});
    return Array.isArray(raw.tokens) ? raw.tokens.map(parseRelayTokenInfo) : [];
  }

  /**
   * 创建新的 `vhub_` 设备接入令牌（明文仅本次返回一次）。
   */
  public async createRelayToken(
    label: string,
    expiresInSec?: number,
  ): Promise<HubCreateRelayTokenResult> {
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      throw new HubRpcError('invalid_argument', '令牌备注名不能为空');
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

  /**
   * 吊销指定中继令牌并立即踢下线关联在线守护进程。
   */
  public async revokeRelayToken(tokenId: string): Promise<void> {
    const trimmed = tokenId.trim();
    if (!trimmed) {
      throw new HubRpcError('invalid_argument', 'tokenId 不能为空');
    }
    await this.invokeAuthenticated<{ tokenId: string }, Record<string, never>>(
      'verdor.hub.v1.RelayTokenService',
      'RevokeRelayToken',
      { tokenId: trimmed },
    );
  }

  // ==============================
  // 设备目录与零知识中继票据（NodeDirectoryService）
  // ==============================

  /**
   * 列出当前账号名下全部已登记设备，并结合本地 `known_daemons.json` 计算每台设备的 TOFU 信任态。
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
   * 从账号名下移除指定设备节点并立即断开在线控制连接。
   */
  public async removeMyNode(daemonId: string): Promise<void> {
    const trimmed = daemonId.trim();
    if (!trimmed) {
      throw new HubRpcError('invalid_argument', 'daemonId 不能为空');
    }
    await this.invokeAuthenticated<{ daemonId: string }, Record<string, never>>(
      'verdor.hub.v1.NodeDirectoryService',
      'RemoveMyNode',
      { daemonId: trimmed },
    );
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
      throw new HubRpcError('cancelled', '账号会话已变更，已取消中继连接票据申请');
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
  // 本地 TOFU 信任库与运行期配置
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

  /** 返回 Electron 主进程侧的运行期默认 Hub 配置。 */
  public async getRuntimeHubConfig(): Promise<HubRuntimeConfig> {
    const rawDefault = (this.defaultHubUrlOverride ?? process.env.VERDOR_HUB_URL ?? '').trim();
    let defaultHubUrl = '';
    if (rawDefault) {
      try {
        defaultHubUrl = normalizeHubUrl(rawDefault);
      } catch {
        defaultHubUrl = '';
      }
    }
    return {
      defaultHubUrl,
      allowCustomHubUrl: true,
      passkeySupported: false,
    };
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
        this.profile = {
          userId: persisted.userId,
          username: persisted.username,
          role: persisted.role,
        };
        this.refreshToken = persisted.refreshToken;
        this.refreshExpiresMs = persisted.refreshExpiresMs;
        this.persistedInSecureStorage = this.sessionStore.isSecureStorageAvailable();
      }
    } catch {
      // 安全检查异常（如符号链接或非安全地址）不静默放行，后续由显式登录重建会话
    }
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
    this.ensureLoadedFromDisk();
    const pending = this.getValidPendingMfa();
    if (!pending) {
      throw new HubRpcError(
        'unauthenticated',
        '二次验证会话已过期或不存在，请重新输入账号密码登录',
      );
    }
    if (pending.kind !== expectedKind) {
      throw new HubRpcError(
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
        persistedInSecureStorage: this.persistedInSecureStorage,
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
      throw new HubRpcError('internal', '服务端返回的会话令牌缺少访问凭据');
    }

    const user: HubUserProfile = {
      userId: typeof tokens.user?.userId === 'string' ? tokens.user.userId : this.profile?.userId ?? '',
      username:
        typeof tokens.user?.username === 'string' && tokens.user.username.trim()
          ? tokens.user.username.trim()
          : fallbackUsername || this.profile?.username || '',
      role: typeof tokens.user?.role === 'string' ? tokens.user.role : this.profile?.role ?? '',
    };

    this.hubUrl = normalizedHubUrl;
    this.profile = user;
    this.accessToken = accessToken;
    this.accessExpiresMs = parseInt64(tokens.accessExpiresMs);
    this.refreshToken = refreshToken;
    this.refreshExpiresMs = parseInt64(tokens.refreshExpiresMs);
    this.pendingMfa = null;

    if (this.sessionStore && refreshToken) {
      const record: PersistedHubSession = {
        hubUrl: normalizedHubUrl,
        userId: user.userId,
        username: user.username,
        role: user.role,
        refreshToken,
        refreshExpiresMs: this.refreshExpiresMs,
      };
      const saved = this.sessionStore.save(record);
      this.persistedInSecureStorage = saved.persisted;
    } else {
      this.persistedInSecureStorage = false;
    }
  }

  private clearAuthenticatedMemoryOnly(): void {
    this.hubUrl = '';
    this.profile = null;
    this.accessToken = '';
    this.accessExpiresMs = 0;
    this.refreshToken = '';
    this.refreshExpiresMs = 0;
    this.persistedInSecureStorage = false;
    this.cachedMfaStatus = null;
  }

  private clearAllAuthState(): void {
    this.clearAuthenticatedMemoryOnly();
    this.pendingMfa = null;
    try {
      this.sessionStore?.clear();
    } catch {
      // 忽略清理异常
    }
  }

  private async ensureFreshAccessToken(forceRefresh = false): Promise<string> {
    this.ensureLoadedFromDisk();
    if (!this.hubUrl || (!this.accessToken && !this.refreshToken)) {
      throw new HubRpcError('unauthenticated', '尚未登录 VerdorHub 账号');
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
      this.clearAllAuthState();
      throw new HubRpcError('unauthenticated', '登录会话已过期，请重新登录 VerdorHub');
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
          throw new HubRpcError('unauthenticated', '账号会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (!raw.tokens) {
          throw new HubRpcError('unauthenticated', '刷新登录令牌失败，请重新登录 VerdorHub');
        }
        this.applyFullTokens(hubUrl, raw.tokens, fallbackUsername);
        return this.accessToken;
      } catch (err) {
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '账号会话已退出或切换，已丢弃过期的令牌刷新结果');
        }
        if (
          err instanceof HubRpcError &&
          (err.code === 'unauthenticated' || err.code === 'permission_denied')
        ) {
          this.clearAllAuthState();
          throw new HubRpcError('unauthenticated', '登录凭据已失效或被吊销，请重新登录 VerdorHub');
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
      throw new HubRpcError('unauthenticated', '账号会话已退出或切换');
    }
    const hubUrl = this.hubUrl;
    try {
      return await this.invokeConnect<TReq, TRes>(hubUrl, service, method, payload, token);
    } catch (err) {
      if (
        gen === this.sessionGeneration &&
        err instanceof HubRpcError &&
        err.code === 'unauthenticated' &&
        this.refreshToken
      ) {
        const refreshed = await this.ensureFreshAccessToken(true);
        if (gen !== this.sessionGeneration) {
          throw new HubRpcError('unauthenticated', '账号会话已退出或切换');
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
    this.ensureLoadedFromDisk();
    if (this.hubUrl && (this.accessToken || this.refreshToken)) {
      return this.invokeAuthenticated<TReq, TRes>(service, method, payload);
    }

    const pending = this.getValidPendingMfa();
    if (!pending) {
      throw new HubRpcError('unauthenticated', '尚未登录或二次验证会话已过期，请先登录');
    }
    if (allowedMfaKind !== 'any' && pending.kind !== allowedMfaKind) {
      throw new HubRpcError('permission_denied', '当前临时验证状态不支持执行此操作');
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
// 私有类型、枚举与验证码归一化辅助
// ==============================

interface PendingMfaState {
  kind: 'mfa_verify' | 'mfa_enroll';
  hubUrl: string;
  username: string;
  mfaToken: string;
  expiresMs: number;
  availableMethods: HubMfaMethod[];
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
    throw new HubRpcError('invalid_argument', '验证器动态码应为 6 位数字');
  }
  return compact;
}

function normalizeRecoveryCode(raw: string): string {
  const compact = String(raw ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  if (!/^[0-9A-Z]{8}$/.test(compact)) {
    throw new HubRpcError('invalid_argument', '一次性恢复码应为 8 位字母或数字（如 XXXX-XXXX）');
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

// 导出类型别名以保持向后兼容的外部引用
export type { HubAuthStatus };
