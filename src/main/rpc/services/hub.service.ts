import { HUB_E2EE_NOT_IMPLEMENTED } from '../../transport/hub-e2ee';

/**
 * `[Main]` VerdorHub 账号登录会话信息（Phase 2+ 远控中继预留契约）。
 */
export interface HubAccountSession {
  /** VerdorHub 控制平面基础 URL。 */
  hubUrl: string;

  /** 登录账号唯一标识。 */
  accountId: string;

  /** 可选账号展示名称。 */
  displayName?: string;
}

/**
 * `[Main]` VerdorHub 节点目录条目（用于展示与选择远端 E2EE 受管节点）。
 */
export interface HubNodeDirectoryEntry {
  /** 目标节点唯一标识。 */
  nodeId: string;

  /** 节点上报的主机名。 */
  hostname: string;

  /** 节点当前是否在线可中继。 */
  online: boolean;

  /** 节点守护进程的静态公钥，用于后续 Noise NK 握手校验。 */
  daemonStaticPubKey: string;
}

/**
 * `[Main]` 请求 VerdorHub 零知识中继通道后签发的短期连接票据。
 */
export interface HubRelayTicket {
  /** 目标节点唯一标识。 */
  nodeId: string;

  /** 分配的 WSS 中继网关地址。 */
  relayUrl: string;

  /** 短期有效的中继鉴权票据令牌。 */
  ticket: string;

  /** 票据过期时间戳（Unix 毫秒）。 */
  expiresAtUnixMs: number;
}

/**
 * `[Main]` 为未来 `verdor.hub.v1` 账号认证、节点目录与中继票据预留的客户端门面。
 *
 * @remarks
 * Phase 1 桌面端尚未启用 VerdorHub 云端中继能力：{@link getAccountSession} 固定返回 `null`，
 * 其余节点查询与票据申请方法均显式抛出带有 `code = HUB_E2EE_NOT_IMPLEMENTED` 属性的 `Error`。
 */
export class HubRpcService {
  /**
   * 读取当前已登录的 VerdorHub 账号会话；Phase 1 阶段固定返回 `null`。
   *
   * @returns 始终解析为 `null`
   */
  public async getAccountSession(): Promise<HubAccountSession | null> {
    return null;
  }

  /**
   * 获取当前账号下注册的远端节点目录。
   *
   * @throws Error Phase 1 未实现，始终抛出带有 `code = HUB_E2EE_NOT_IMPLEMENTED` 的错误
   */
  public async listNodes(): Promise<HubNodeDirectoryEntry[]> {
    throw this.createReservedError('listNodes');
  }

  /**
   * 为目标节点申请一条 VerdorHub E2EE 中继票据。
   *
   * @param _nodeId - 目标节点 ID（预留参数）
   * @throws Error Phase 1 未实现，始终抛出带有 `code = HUB_E2EE_NOT_IMPLEMENTED` 的错误
   */
  public async requestRelayTicket(_nodeId: string): Promise<HubRelayTicket> {
    throw this.createReservedError('requestRelayTicket');
  }

  // 构造带稳定错误码标记 HUB_E2EE_NOT_IMPLEMENTED 的预留占位异常。
  private createReservedError(method: string): Error {
    const err = new Error(
      `[${HUB_E2EE_NOT_IMPLEMENTED}] HubRpcService.${method} is reserved for future VerdorHub integration`,
    );
    (err as Error & { code?: string }).code = HUB_E2EE_NOT_IMPLEMENTED;
    return err;
  }
}
