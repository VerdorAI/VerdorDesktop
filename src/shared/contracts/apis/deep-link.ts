/**
 * `[Shared]` `verdor://` 系统魔术地址（Deep Link）脱敏载荷与跨进程桥接契约。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格零 Node、Electron 与 DOM 运行时依赖，
 * 对应设计与规范见 `design/0047`、`design/0033`、`spec/0004` 与 `spec/0007`。
 *
 * ## 安全与零明文透传约定
 *
 * - {@link VerdorDeepLinkEvent} 面向渲染层暴露的载荷**绝不包含**明文 `vhubn_` 一次性配对码、
 *   `vhuba_` OAuth2 授权码或长期 `vhub_` 令牌；
 * - 收到 `verdor://hub/pair` 后，原始 `vhubn_` 仅暂存于 Electron 主进程受控内存槽内，
 *   渲染层仅凭脱敏 `codePrefix` 展示核对弹窗，并在用户确认后传回一次性 `requestId` 由主进程直接兑牌；
 * - `verdor://oauth/callback` 在主进程内直接完成 `state` 常量时间比对与换票，不进入本事件流。
 */

import type { DeviceRecord } from '../../types/connection';
import type { HubSessionSummary } from './hub';

// ==============================
// 导出脱敏魔术地址事件载荷类型
// ==============================

/**
 * Electron 主进程校验并脱敏后派发至渲染层的 `verdor://` 魔术地址结构化事件。
 */
export type VerdorDeepLinkEvent =
  | {
      /** 宿主机一次性节点配对请求（`verdor://hub/pair`），需弹窗确认后由主进程凭 `requestId` 兑牌。 */
      readonly kind: 'hub_pair';
      /** 主进程生成的一次性内存暂存槽标识（确认或取消后即刻销毁）。 */
      readonly requestId: string;
      /** 经安全校验与归一化后的目标 VerdorHub 地址（仅限 `https://` 或本机回环 `http://`）。 */
      readonly hubUrl: string;
      /** 脱敏后的临时配对码前缀（如 `vhubn_Ab12Cd••••`，不含完整密钥明文）。 */
      readonly codePrefix: string;
      /** 可选目标节点备注标签。 */
      readonly label?: string;
    }
  | {
      /** 离线无 Hub 局域网/直连一次性高熵配对请求（`verdor://direct/pair?...#vpair_...`）。 */
      readonly kind: 'direct_pair';
      /** 主进程生成的一次性内存暂存槽标识（确认或取消后即刻销毁）。 */
      readonly requestId: string;
      /** 目标宿主机守护进程 ID。 */
      readonly daemonId: string;
      /** 链接钉扎的叶证书 SHA-256 指纹（64 位小写 hex）。 */
      readonly certSha256: string;
      /** 候选直连地址列表（经白名单过滤，支持多网卡）。 */
      readonly addrs: readonly string[];
      /** 脱敏后的一次性配对码前缀（如 `vpair_Ab12Cd••••`，不含完整明文）。 */
      readonly codePrefix: string;
      /** 可选设备备注标签。 */
      readonly label?: string;
    }
  | {
      /** 纯控制端 VerdorHub 账号登录请求（`verdor://hub/login`），确认后前往连接页预填。 */
      readonly kind: 'hub_login';
      /** 本次深链事件唯一标识。 */
      readonly requestId: string;
      /** 经安全校验与归一化后的目标 VerdorHub 地址。 */
      readonly hubUrl: string;
    }
  | {
      /** 远端节点接入引导请求（`verdor://connect`），确认后预填连接表单供核对。 */
      readonly kind: 'connect';
      /** 本次深链事件唯一标识。 */
      readonly requestId: string;
      /** 接入模式（直连或 Hub 中继）。 */
      readonly mode: 'direct' | 'hub';
      /** 可选目标连接端点（如 `host:port` 或 `https://...`）。 */
      readonly endpoint?: string;
      /** 可选服务端叶子证书 SHA-256 指纹（供用户核对，绝不静默写入可信库）。 */
      readonly fingerprint?: string;
      /** 可选节点显示标签。 */
      readonly label?: string;
    }
  | {
      /** 外部唤起直达指定会话（`verdor://session/<sessionId>`），可选定位待裁决审批卡。 */
      readonly kind: 'session';
      /** 本次深链事件唯一标识。 */
      readonly requestId: string;
      /** 目标会话 ID。 */
      readonly sessionId: string;
      /** 可选目标节点 ID。 */
      readonly nodeId?: string;
      /** 可选待裁决审批项 ID。 */
      readonly approvalId?: string;
    }
  | {
      /** 外部唤起直达指定制品或所属会话（`verdor://artifact/<artifactId>`）。 */
      readonly kind: 'artifact';
      /** 本次深链事件唯一标识。 */
      readonly requestId: string;
      /** 目标制品 ID。 */
      readonly artifactId: string;
      /** 可选所属会话 ID。 */
      readonly sessionId?: string;
      /** 可选所属节点 ID。 */
      readonly nodeId?: string;
    }
  | {
      /** 非法、超长或不在白名单内的 `verdor://` 链接被主进程拦截后的泛化温和提示（不含原始恶意载荷）。 */
      readonly kind: 'rejected';
      /** 面向用户的自然语言泛化说明。 */
      readonly reason: string;
    };

// ==============================
// 导出跨进程 Deep Link 桥接接口
// ==============================

/**
 * 渲染层通过 `@/platform` 访问的 `verdor://` 魔术地址桥接契约。
 *
 * @remarks
 * Electron 运行时由 Preload 白名单暴露并经 `ElectronIpcAdapter` 透传；
 * 纯静态 Web 运行时不接管操作系统自定义协议，该桥接保持 `undefined`。
 */
export interface DesktopDeepLinkBridge {
  /**
   * 原子取出并清空主进程在窗口就绪前缓存的待处理魔术地址事件队列（冷启动握手用）。
   */
  takePending(): Promise<VerdorDeepLinkEvent[]>;

  /**
   * 用户在确认弹窗点击「确认配对」后，通知主进程凭 `requestId` 从内存槽取出 `vhubn_` 并完成兑牌与下发；
   * 无论成功或失败均即刻销毁对应暂存槽。
   *
   * @param requestId - 与 {@link VerdorDeepLinkEvent} 中 `hub_pair` 对应的暂存槽 ID
   * @param clientName - 可选本机节点显示别名
   */
  confirmHubPair(requestId: string, clientName?: string): Promise<HubSessionSummary>;

  /**
   * 用户在确认弹窗核对直连候选地址、证书指纹与脱敏前缀并点击确认后，通知主进程凭 `requestId`
   * 消费暂存的 `vpair_` 一次性配对码换发长期直连凭据并接入该设备；无论成败均立即销毁暂存槽。
   *
   * @param requestId - 与 {@link VerdorDeepLinkEvent} 中 `direct_pair` 对应的暂存槽 ID
   * @param alias - 可选用户自定义设备别名
   */
  confirmDirectPair?(requestId: string, alias?: string): Promise<DeviceRecord>;

  /**
   * 用户取消或关闭确认弹窗时调用，立即释放并覆盖清零主进程对应的内存暂存槽。
   *
   * @param requestId - 待销毁的深链请求 ID
   */
  dismiss(requestId: string): Promise<void>;

  /**
   * 订阅应用运行期间热唤醒收到的脱敏 `verdor://` 魔术地址事件，返回幂等注销函数。
   */
  onDeepLink(cb: (event: VerdorDeepLinkEvent) => void): () => void;
}
