/**
 * `[Shared]` VerdorHub 一次性配对链接接入、设备目录查询与零知识 E2EE 节点连接的跨进程统一契约。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Node、Electron 或 DOM 专有 API。
 * Electron 预加载脚本在 `window.verdor.hub` 暴露基于 IPC 的实现；纯 Web 适配器在
 * `WebConnectAdapter.hub` 暴露基于浏览器 Connect-Web + IndexedDB TOFU 的实现。
 * 上层 Store 与 UI（`HubAccountCard`、`NodeSwitcher`）统一通过 `getVerdorClient().hub` 消费本契约。
 *
 * ## 安全与零泄漏约定
 *
 * - {@link HubSessionSummary} 绝不包含明文 `access_token` 或 `refresh_token`；
 *   Electron 侧由主进程内存与 `safeStorage` 托管；
 * - {@link HubApi.connectNode} 在检测到远端守护进程静态公钥与本地 TOFU 记录不一致时，
 *   绝不静默覆写或放行，而是返回携带 {@link HubPubKeyMismatchDetail} 的结构化结果，
 *   仅在用户核对并二次确认且传入匹配的 `expectedPubKeyB64` 时才更新信任并重连。
 */

import type { KnownDaemonRecord } from '../../relay/types';
import type { ConnectionState } from '../../types/connection';

// ==============================
// 导出 Hub 客户端配对枚举与状态模型
// ==============================

/** 客户端配对授权会话的三态标识。 */
export type HubSessionStatus = 'unauthenticated' | 'paired' | 'expired';

/** 设备节点在本地 TOFU 信任库中的比对状态。 */
export type HubDaemonTrustStatus = 'unknown' | 'trusted' | 'mismatch';

/** 已配对的 VerdorHub 账号公开资料摘要。 */
export interface HubUserProfile {
  /** 账号唯一标识。 */
  readonly userId: string;
  /** 账号用户名。 */
  readonly username: string;
  /** 账号角色（如 `'owner'` / `'member'`）。 */
  readonly role: string;
}

/**
 * 面向渲染层暴露的脱敏 VerdorHub 客户端配对会话摘要。
 *
 * @remarks
 * 严格不包含 `refreshToken` 或 `accessToken` 明文；所有凭证刷新与轮换均由
 * 主进程或适配器内部安全托管。
 */
export interface HubSessionSummary {
  /** 是否已完成配对并持有有效客户端授权会话。 */
  readonly paired: boolean;
  /** 当前配对状态（未配对、已配对、授权已失效/被吊销）。 */
  readonly status: HubSessionStatus;
  /** 归一化后的 VerdorHub 服务地址；未配对时为空字符串。 */
  readonly hubUrl: string;
  /** 服务端签发的客户端授权 ID（`client_grants.id`）；未配对时为空字符串。 */
  readonly grantId: string;
  /** 客户端设备显示别名（如 `"MacBook Pro"`）；未配对时为空字符串。 */
  readonly clientName: string;
  /** 所属账号公开资料；未配对或失效时为 `null`。 */
  readonly profile: HubUserProfile | null;
  /** 当 `status === 'expired'` 时面向用户展示的中文原因与重配对指引；其余状态为 `null`。 */
  readonly expiredReason: string | null;
  /** Electron 侧刷新凭证是否已通过系统安全存储加密落盘（内存降级或未配对时为 `false`）。 */
  readonly persistedInSecureStorage: boolean;
}

// ==============================
// 导出设备目录与 E2EE 建连结果模型
// ==============================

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

// ==============================
// 导出精简客户端配对 HubApi 契约接口
// ==============================

/**
 * VerdorHub 一次性配对链接接入、设备目录查询、TOFU 信任库与 E2EE 隧道连接的统一客户端契约。
 *
 * @remarks
 * Electron 主进程（经 `preload/namespaces/hub.api.ts` 桥接）与纯 Web 适配器共同实现本接口；
 * Hub 管理员职责（账号登录/MFA/Passkey/`vhub_` 令牌签发与节点解绑）已全部回归 VerdorHub 内嵌网页前端。
 */
export interface HubApi {
  /** 读取当前脱敏的 Hub 客户端配对会话摘要（绝不返回明文令牌）。 */
  getSession(): Promise<HubSessionSummary>;

  /**
   * 解析一次性配对链接（`https://host/#vhubp_...`）或裸配对密钥并完成兑换接入，
   * 将受限客户端刷新凭证加密保存至本地安全存储。
   */
  pairWithLink(input: string, clientName?: string, fallbackHubUrl?: string): Promise<HubSessionSummary>;

  /** 解除当前客户端与 VerdorHub 的配对授权、吊销远端刷新令牌、清空本地凭证并断开活跃中继隧道。 */
  unpair(): Promise<void>;

  /** 列出当前授权名下全部已登记设备节点及其在线态与本地 TOFU 校验状态。 */
  listMyNodes(): Promise<HubNodeInfo[]>;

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
}

/** `HubApi` 在桌面预加载桥接上下文中的语义别名。 */
export type DesktopHubBridge = HubApi;
