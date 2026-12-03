import type { HubZkRelayRemoteConfig } from '../../shared/types';
import type { DialedTransport } from './types';

// ==============================
// 导出 Hub E2EE 错误码、类型与预留入口
// ==============================

/**
 * `[Main]` 标识 ZephyrHub Noise NK + yamux 零知识中继尚未实现的稳定错误码。
 */
export const HUB_E2EE_NOT_IMPLEMENTED = 'HUB_E2EE_NOT_IMPLEMENTED' as const;

/**
 * `[Main]` 预留的 ZephyrHub E2EE 传输拨号配置参数。
 */
export interface HubE2eeDialOptions {
  /** 目标 Hub 中继节点连接配置。 */
  config: HubZkRelayRemoteConfig;

  /**
   * 可选连接超时时间（毫秒）。
   *
   * @defaultValue 由未来 Hub 客户端实现定义
   */
  connectTimeoutMs?: number;
}

/**
 * `[Main]` 预留的 ZephyrHub E2EE 隧道运行期句柄契约。
 */
export interface HubE2eeTransportHandle {
  /** 目标远端节点标识。 */
  readonly nodeId: string;

  /** 所属 ZephyrHub WSS 服务地址。 */
  readonly hubUrl: string;

  /** 本地桥接暴露给 gRPC 客户端拨号的 UDS 路径。 */
  readonly localBridgeSocketPath: string;

  /** 关闭 E2EE 中继隧道并释放本地桥接套接字。 */
  close(): Promise<void>;
}

/**
 * `[Main]` 表示在当前版本尝试拨号未实现的 ZephyrHub Noise NK + yamux E2EE 隧道时抛出的显式错误。
 *
 * @remarks
 * 错误消息前置 `[HUB_E2EE_NOT_IMPLEMENTED]` 标记，便于经过 Electron `ipcMain.handle`
 * 序列化后（跨进程仅保留 `Error.message`）仍能由渲染进程准确识别该未实现状态并提示用户。
 */
export class HubE2eeNotImplementedError extends Error {
  /** 机器可读的固定错误码常量（{@link HUB_E2EE_NOT_IMPLEMENTED}）。 */
  public readonly code = HUB_E2EE_NOT_IMPLEMENTED;

  /**
   * 构造未实现错误实例。
   *
   * @param nodeId - 可选的目标 Hub 节点标识，传入时会附加到错误诊断消息中
   */
  constructor(nodeId?: string) {
    super(
      nodeId
        ? `[${HUB_E2EE_NOT_IMPLEMENTED}] ZephyrHub Noise NK + yamux E2EE tunnel is reserved for a future milestone (nodeId=${nodeId})`
        : `[${HUB_E2EE_NOT_IMPLEMENTED}] ZephyrHub Noise NK + yamux E2EE tunnel is not implemented yet`,
    );
    this.name = 'HubE2eeNotImplementedError';
  }
}

/**
 * `[Main]` 预留的 Tier-5 ZephyrHub 零知识 WSS + Noise NK + yamux 中继传输拨号入口。
 *
 * @remarks
 * 当前阶段尚未接入真实 Hub 中继协议，调用后会立即 reject {@link HubE2eeNotImplementedError}。
 *
 * @param config - Hub 中继远端连接配置
 * @returns 当前不会成功解析，恒定 reject {@link HubE2eeNotImplementedError}
 * @throws {@link HubE2eeNotImplementedError} 始终以携带目标 `nodeId` 的未实现错误拒绝
 */
export async function dialHubE2eeTransport(
  config: HubZkRelayRemoteConfig,
): Promise<DialedTransport> {
  throw new HubE2eeNotImplementedError(config.nodeId);
}
