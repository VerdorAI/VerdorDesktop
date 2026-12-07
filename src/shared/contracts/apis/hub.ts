/**
 * `[Shared]` VerdorHub 账号认证、强制二次验证（TOTP / Passkey / 恢复码）、中继令牌、
 * 设备目录与零知识 E2EE 节点连接的跨进程及双栖 Web 统一契约。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Node、Electron 或 DOM 专有 API。
 * Electron 预加载脚本在 `window.verdor.hub` 暴露基于 IPC 的实现；纯静态 Web SPA 在
 * `WebConnectAdapter.hub` 暴露基于浏览器 Connect-Web + WebAuthn Passkey + IndexedDB TOFU 的实现。
 * 上层 Store 与 UI（如 `/hub` 管理视图与设置大卡片）统一通过 `getVerdorClient().hub` 消费本契约。
 *
 * ## 安全与零泄漏约定
 *
 * - {@link HubSessionSummary} 与 {@link HubLoginResult} 绝不包含明文 `access_token`、
 *   `refresh_token` 或受限 `mfa_token`；Electron 侧由主进程内存与 `safeStorage` 托管；
 * - {@link HubApi.connectNode} 在检测到远端守护进程静态公钥与本地 TOFU 记录不一致时，
 *   绝不静默覆写或放行，而是返回携带 {@link HubPubKeyMismatchDetail} 的结构化结果，
 *   仅在用户核对并二次确认且传入匹配的 `expectedPubKeyB64` 时才更新信任并重连。
 */

import type { KnownDaemonRecord } from '../../relay/types';
import type { ConnectionState } from '../../types/connection';

// ==============================
// 导出 Hub 枚举与状态联合类型
// ==============================

/** VerdorHub 实例的账号注册策略模式。 */
export type HubRegistrationMode = 'unspecified' | 'open' | 'closed_single_owner';

/** VerdorHub 实例的二次验证（MFA）强制策略。 */
export type HubMfaPolicy = 'unspecified' | 'optional' | 'required';

/** 账号可用的二次验证因子类型。 */
export type HubMfaMethod = 'totp' | 'passkey' | 'recovery_code';

/** 账号登录接口返回的三态认证状态。 */
export type HubAuthStatus = 'authenticated' | 'mfa_verify' | 'mfa_enroll';

/** 设备节点在本地 TOFU 信任库中的比对状态。 */
export type HubDaemonTrustStatus = 'unknown' | 'trusted' | 'mismatch';

// ==============================
// 导出账号、策略与 MFA 数据模型
// ==============================

/** 已认证的 VerdorHub 账号公开资料摘要。 */
export interface HubUserProfile {
  /** 账号唯一标识。 */
  readonly userId: string;
  /** 登录用户名。 */
  readonly username: string;
  /** 账号角色（如 `'owner'` / `'member'`）。 */
  readonly role: string;
}

/** VerdorHub 服务端暴露的注册策略、版本与二次验证能力摘要。 */
export interface HubServerPolicy {
  /** 当前实例的账号注册模式。 */
  readonly registrationMode: HubRegistrationMode;
  /** 是否已完成唯一主账号初始化。 */
  readonly ownerInitialized: boolean;
  /** VerdorHub 服务端版本号。 */
  readonly hubVersion: string;
  /** 服务端 MFA 策略（强制或可选）。 */
  readonly mfaPolicy: HubMfaPolicy;
  /** 服务端是否已配置有效的 WebAuthn RP ID / Origins 以支持 Passkey。 */
  readonly passkeyEnabled: boolean;
  /** 服务端配置的 WebAuthn RP ID（未启用时为空字符串）。 */
  readonly webauthnRpId: string;
}

/** 已绑定至当前账号的单把 WebAuthn 通行密钥（Passkey）元数据。 */
export interface HubPasskeyInfo {
  /** 通行密钥唯一标识。 */
  readonly passkeyId: string;
  /** 用户设定的设备标签（如 `"MacBook Touch ID"`）。 */
  readonly label: string;
  /** 绑定时的 Unix 毫秒时间戳。 */
  readonly createdAtMs: number;
  /** 最近一次用于验证时的 Unix 毫秒时间戳（从未使用时为 `0`）。 */
  readonly lastUsedAtMs: number;
}

/** 当前账号的二次验证开启状态、已绑定因子与剩余恢复码摘要。 */
export interface HubMfaStatus {
  /** 当前 Hub 实例的 MFA 强制策略。 */
  readonly mfaPolicy: HubMfaPolicy;
  /** 是否已启用验证器应用（TOTP）。 */
  readonly totpEnabled: boolean;
  /** 服务端是否允许当前环境使用 Passkey。 */
  readonly passkeyEnabled: boolean;
  /** 当前账号已绑定的 Passkey 列表。 */
  readonly passkeys: readonly HubPasskeyInfo[];
  /** 尚未消费的一次性恢复码剩余数量。 */
  readonly recoveryCodesRemaining: number;
  /** 当前账号可用于二次验证的方式清单。 */
  readonly availableMethods: readonly HubMfaMethod[];
}

/**
 * 面向渲染层暴露的脱敏 VerdorHub 会话摘要。
 *
 * @remarks
 * 严格不包含 `refreshToken`、`accessToken` 或 `mfaToken` 明文；所有凭证刷新与轮换均由
 * 主进程或适配器内部安全托管。
 */
export interface HubSessionSummary {
  /** 是否已持有正式 `full` 会话并可访问设备目录与中继令牌接口。 */
  readonly authenticated: boolean;
  /** 当前完整认证阶段状态（未登录、已认证、待二步验证或待首次强制绑定）。 */
  readonly status: 'unauthenticated' | HubAuthStatus;
  /** 归一化后的 VerdorHub 服务地址；未登录且无待验证会话时为空字符串。 */
  readonly hubUrl: string;
  /** 已登录账号公开资料；未完成正式认证时为 `null`。 */
  readonly profile: HubUserProfile | null;
  /** 处于 `mfa_verify` / `mfa_enroll` 时当前可用的二次验证方式列表。 */
  readonly availableMethods: readonly HubMfaMethod[];
  /** 处于待完成 MFA 阶段时受限临时票据的过期时间戳（Unix 毫秒）；其余状态为 `null`。 */
  readonly mfaExpiresMs: number | null;
  /** 可选的最新 MFA 状态摘要（仅在已获取时填充，未获取或离线时为 `null`）。 */
  readonly mfaStatus: HubMfaStatus | null;
  /** Electron 侧刷新凭证是否已通过系统安全存储加密落盘（内存降级或未登录时为 `false`）。 */
  readonly persistedInSecureStorage: boolean;
}

/** 密码登录或注册操作完成后的三态流转结果（绝不暴露明文令牌）。 */
export interface HubLoginResult {
  /** 认证流转态：直接进入已认证态，或转入 `mfa_verify` / `mfa_enroll` 阶段。 */
  readonly status: HubAuthStatus;
  /** 归一化后的 VerdorHub 服务地址。 */
  readonly hubUrl: string;
  /** 直接进入 `authenticated` 时返回的账号资料；进入 MFA 过渡态时为 `null`。 */
  readonly profile: HubUserProfile | null;
  /** 进入 `mfa_verify` / `mfa_enroll` 时账号可用的二次验证方式列表。 */
  readonly availableMethods: readonly HubMfaMethod[];
  /** 受限 MFA 临时票据的过期时间戳（Unix 毫秒）；直接登录成功时为 `null`。 */
  readonly mfaExpiresMs: number | null;
}

/** 启动 TOTP 验证器绑定后返回的配置参数。 */
export interface HubTotpEnrollInfo {
  /** Base32 编码的共享密钥（供手动输入验证器）。 */
  readonly secretBase32: string;
  /** 标准 `otpauth://` 二维码导入链接。 */
  readonly otpauthUri: string;
  /** 签发方名称（如 `"VerdorHub"`）。 */
  readonly issuer: string;
  /** 验证器展示的账号名。 */
  readonly accountName: string;
}

/** 确认 TOTP 绑定成功后返回的一次性恢复码与最新会话摘要。 */
export interface HubTotpEnrollConfirmed {
  /** 首次绑定时签发的 10 组一次性恢复码（仅展示一次）；非首次启用时可能为空数组。 */
  readonly recoveryCodes: readonly string[];
  /** 确认绑定后的最新脱敏会话摘要（由 `mfa_enroll` 晋升时将转为 `authenticated: true`）。 */
  readonly session: HubSessionSummary;
}

/** WebAuthn Passkey 注册或断言登录阶段由服务端返回的挑战数据。 */
export interface HubPasskeyChallenge {
  /** 本次一次性 WebAuthn 挑战会话 ID。 */
  readonly challengeId: string;
  /** W3C 标准 `PublicKeyCredentialCreationOptions` 或 `RequestOptions` JSON 字符串。 */
  readonly optionsJson: string;
}

/** 完成 WebAuthn Passkey 注册后的结构化结果。 */
export interface HubPasskeyRegisterResult {
  /** 新注册并持久化的 Passkey 元数据。 */
  readonly passkey: HubPasskeyInfo;
  /** 首次绑定 MFA 时签发的一次性恢复码（仅展示一次）。 */
  readonly recoveryCodes: readonly string[];
  /** 注册完成后的最新脱敏会话摘要。 */
  readonly session: HubSessionSummary;
}

// ==============================
// 导出中继令牌、设备目录与建连结果模型
// ==============================

/** 单条 `vhub_` 设备接入中继令牌的脱敏元数据。 */
export interface HubRelayTokenInfo {
  /** 令牌唯一标识。 */
  readonly tokenId: string;
  /** 用户设定的令牌备注名。 */
  readonly label: string;
  /** 脱敏展示前缀（如 `vhub_ab12...`）。 */
  readonly tokenPrefix: string;
  /** 创建时间（Unix 毫秒）。 */
  readonly createdAtMs: number;
  /** 过期时间（Unix 毫秒，`0` 表示永不过期）。 */
  readonly expiresAtMs: number;
  /** 吊销时间（Unix 毫秒，`0` 表示未吊销）。 */
  readonly revokedAtMs: number;
  /** 最近使用时间（Unix 毫秒，`0` 表示尚未使用）。 */
  readonly lastUsedAtMs: number;
}

/** 创建新 `vhub_` 设备接入令牌的响应结果（明文仅本次返回一次）。 */
export interface HubCreateRelayTokenResult {
  /** 新创建令牌的脱敏元数据。 */
  readonly token: HubRelayTokenInfo;
  /** 仅返回一次的完整 `vhub_` 明文令牌，供写入目标宿主机配置。 */
  readonly plaintextToken: string;
}

/** 账号名下已登记的远端守护进程设备节点元数据（融合在线态与本地 TOFU 状态）。 */
export interface HubNodeInfo {
  /** 目标守护进程唯一标识（`daemon_id`）。 */
  readonly daemonId: string;
  /** 设备上报的主机名。 */
  readonly hostname: string;
  /** 设备操作系统与架构（如 `darwin/arm64`）。 */
  readonly osArch: string;
  /** 标准 Base64 编码的 32 字节 Curve25519 静态公钥。 */
  readonly daemonStaticPubKeyB64: string;
  /** 8 位人类可读公钥短指纹（`XXXX-XXXX`）。 */
  readonly pubKeyFingerprint: string;
  /** 当前是否通过控制连接在线可中继。 */
  readonly online: boolean;
  /** 最近在线时间戳（Unix 毫秒）。 */
  readonly lastSeenUnixMs: number;
  /** 绑定该设备所用的中继令牌 ID。 */
  readonly relayTokenId: string;
  /** 本地 TOFU 信任库中已钉扎的 8 位短指纹；首次未见时为 `null`。 */
  readonly trustedFingerprint: string | null;
  /** 本次下发公钥与本地 TOFU 信任库记录的比对状态。 */
  readonly trustStatus: HubDaemonTrustStatus;
}

/**
 * 远端设备静态公钥与本地 TOFU 已钉扎记录不一致时的结构化高危告警详情。
 *
 * @remarks
 * 作为 IPC 可序列化普通对象返回，避免 Electron 跨进程异常克隆丢失结构化属性。
 */
export interface HubPubKeyMismatchDetail {
  /** 固定机器可读错误码。 */
  readonly code: 'PUBKEY_MISMATCH';
  /** 发生公钥变更的目标守护进程 ID。 */
  readonly daemonId: string;
  /** 归一化后的 VerdorHub 服务地址。 */
  readonly hubUrl: string;
  /** 本地已钉扎记录的 8 位短指纹（`XXXX-XXXX`）。 */
  readonly expectedFingerprint: string;
  /** 本次远端实际下发的 8 位短指纹（`XXXX-XXXX`）。 */
  readonly actualFingerprint: string;
  /** 本地已钉扎的 Base64 编码 32 字节公钥。 */
  readonly expectedPubKeyB64: string;
  /** 本次远端实际下发的 Base64 编码 32 字节公钥。 */
  readonly actualPubKeyB64: string;
  /** 面向用户展示的中文安全阻断说明。 */
  readonly message: string;
}

/** 连接指定 VerdorHub 远端节点时的可选 TOFU 覆盖确认参数。 */
export interface HubConnectNodeOptions {
  /**
   * 当且仅当用户核对宿主机指纹并二次确认设备已重装时设为 `true`，
   * 必须同时提供与本次远端下发公钥一致的 {@link expectedPubKeyB64} 才允许更新本地信任记录。
   */
  readonly trustNewPubKey?: boolean;
  /** 用户二次确认时锁定核验的 Base64 编码 32 字节目标公钥，用于防 TOCTOU 竞争。 */
  readonly expectedPubKeyB64?: string;
}

/**
 * 通过 VerdorHub 零知识 E2EE 隧道连接远端设备工作台的结构化结果。
 */
export type HubConnectNodeResult =
  | {
      /** 隧道建立且 gRPC 握手成功。 */
      readonly ok: true;
      /** 已连接的远端守护进程 ID。 */
      readonly daemonId: string;
      /** 所属 VerdorHub 归一化地址。 */
      readonly hubUrl: string;
      /** 校验通过的 8 位公钥短指纹（`XXXX-XXXX`）。 */
      readonly pubKeyFingerprint: string;
      /** 是否在本次建连时完成了首次 TOFU 静默钉扎。 */
      readonly firstTimePinned: boolean;
      /** 切换完成后的最新工作台连接状态快照。 */
      readonly connectionState: ConnectionState;
    }
  | {
      /** 建连失败或被 TOFU 安全校验阻断。 */
      readonly ok: false;
      /** 当失败原因为公钥变更阻断时提供完整结构化比对详情；其余网络/鉴权失败为 `undefined`。 */
      readonly mismatch?: HubPubKeyMismatchDetail;
      /** 面向用户的中文错误摘要。 */
      readonly error: string;
    };

/** 运行期默认 Hub 部署配置摘要（支持独立静态 Web 部署预设默认地址）。 */
export interface HubRuntimeConfig {
  /** 默认预填的 VerdorHub 地址（未预设时为空字符串）。 */
  readonly defaultHubUrl: string;
  /** 是否允许用户在界面中自由修改 Hub 地址。 */
  readonly allowCustomHubUrl: boolean;
  /** 当前运行宿主是否具备原生浏览器 WebAuthn Passkey 能力（Electron 本地页默认为 `false`）。 */
  readonly passkeySupported: boolean;
}

// ==============================
// 导出双栖统一 HubApi 契约接口
// ==============================

/**
 * VerdorHub 账号认证、二次验证、中继令牌、设备目录与 E2EE 隧道连接的双栖统一客户端契约。
 *
 * @remarks
 * Electron 主进程（经 `preload/namespaces/hub.api.ts` 桥接）与纯静态 Web SPA 共同实现本接口。
 */
export interface HubApi {
  /** 读取当前脱敏的 Hub 登录与待完成 MFA 会话摘要（绝不返回明文令牌）。 */
  getSession(): Promise<HubSessionSummary>;

  /** 查询指定 VerdorHub 实例的注册策略、MFA 策略与 Passkey 可用性。 */
  getServerPolicy(hubUrl: string): Promise<HubServerPolicy>;

  /** 使用用户名与密码登录指定 Hub，按服务端策略返回已认证态或待 MFA 过渡态。 */
  login(hubUrl: string, username: string, password: string): Promise<HubLoginResult>;

  /** 在开放注册模式的 Hub 上注册新账号并建立正式登录会话。 */
  register(hubUrl: string, username: string, password: string): Promise<HubLoginResult>;

  /** 主动退出当前 Hub 登录、吊销远端刷新令牌、清空本地安全凭证并断开活跃中继隧道。 */
  logout(): Promise<void>;

  /** 修改当前登录账号密码（同时使历史刷新令牌失效）。 */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;

  /** 查询当前账号的二次验证绑定状态、Passkey 清单与剩余恢复码数量。 */
  getMfaStatus(): Promise<HubMfaStatus>;

  /** 启动验证器应用（TOTP）绑定流程，返回 Base32 密钥与 `otpauth://` 二维码链接。 */
  beginTotpEnroll(): Promise<HubTotpEnrollInfo>;

  /** 提交 6 位动态码确认 TOTP 绑定；首次绑定返回一次性恢复码并在强制绑定态晋升正式会话。 */
  confirmTotpEnroll(code: string): Promise<HubTotpEnrollConfirmed>;

  /** 关闭当前账号的 TOTP 二次验证（需提供当前密码与有效动态码；强制策略下最后一个因子禁止删除）。 */
  disableTotp(currentPassword: string, totpCode: string): Promise<void>;

  /** 在登录二步验证阶段校验 6 位 TOTP 动态码并换发正式会话。 */
  verifyTotp(code: string): Promise<HubSessionSummary>;

  /** 在登录二步验证阶段消费 8 位一次性恢复码并换发正式会话。 */
  verifyRecoveryCode(code: string): Promise<HubSessionSummary>;

  /** 重新签发 10 组一次性恢复码并覆盖旧码（需当前密码或有效动态码二次确认）。 */
  regenerateRecoveryCodes(currentPassword: string, totpCode: string): Promise<string[]>;

  /** 启动 WebAuthn Passkey 注册并获取服务端挑战与 `CreationOptions` JSON。 */
  beginPasskeyRegister(label: string): Promise<HubPasskeyChallenge>;

  /** 提交浏览器生成的 WebAuthn Attestation JSON 完成 Passkey 注册。 */
  finishPasskeyRegister(
    challengeId: string,
    label: string,
    credentialJson: string,
  ): Promise<HubPasskeyRegisterResult>;

  /** 启动 WebAuthn Passkey 登录二次验证并获取服务端挑战与 `RequestOptions` JSON。 */
  beginPasskeyLogin(): Promise<HubPasskeyChallenge>;

  /** 提交浏览器生成的 WebAuthn Assertion JSON 完成二步验证并换发正式会话。 */
  finishPasskeyLogin(challengeId: string, credentialJson: string): Promise<HubSessionSummary>;

  /** 删除账号名下指定的已绑定 Passkey（强制策略下最后一个活跃因子禁止删除）。 */
  deletePasskey(passkeyId: string): Promise<void>;

  /** 列出当前账号名下全部 `vhub_` 设备接入中继令牌的脱敏列表。 */
  listRelayTokens(): Promise<HubRelayTokenInfo[]>;

  /** 创建新的 `vhub_` 设备接入中继令牌（明文仅本次响应返回一次）。 */
  createRelayToken(label: string, expiresInSec?: number): Promise<HubCreateRelayTokenResult>;

  /** 吊销指定中继令牌并立即踢下线所有凭该令牌在线的守护进程连接。 */
  revokeRelayToken(tokenId: string): Promise<void>;

  /** 列出当前账号名下全部已登记设备节点及其在线态与本地 TOFU 校验状态。 */
  listMyNodes(): Promise<HubNodeInfo[]>;

  /** 从账号目录移除指定设备节点并立即断开其在线控制连接。 */
  removeMyNode(daemonId: string): Promise<void>;

  /**
   * 申请一次性零知识中继会话、执行本地 TOFU 校验、建立 `WSS → Noise NK → yamux` 加密隧道
   * 并切换工作台至目标远端守护进程。
   */
  connectNode(daemonId: string, options?: HubConnectNodeOptions): Promise<HubConnectNodeResult>;

  /** 查询本地 TOFU 信任库中指定 `(hubUrl, daemonId)` 的已钉扎公钥记录。 */
  getKnownDaemonTrust(hubUrl: string, daemonId: string): Promise<KnownDaemonRecord | null>;

  /** 在用户核对确认后显式写入或覆盖指定设备的本地 TOFU 公钥信任记录。 */
  trustDaemonPubKey(hubUrl: string, daemonId: string, pubKeyB64: string): Promise<KnownDaemonRecord>;

  /** 从本地 TOFU 信任库遗忘并移除指定设备的公钥记录。 */
  forgetDaemonTrust(hubUrl: string, daemonId: string): Promise<boolean>;

  /** 读取当前运行时的默认 VerdorHub 地址与环境能力配置。 */
  getRuntimeHubConfig(): Promise<HubRuntimeConfig>;
}

/** `HubApi` 在桌面预加载桥接上下文中的语义别名。 */
export type DesktopHubBridge = HubApi;
