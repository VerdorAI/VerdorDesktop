/**
 * `[Shared]` 多设备并行连接池、智能选路策略与零配置直连凭据管理跨进程双栖契约（`design/0082`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格零 Node、Electron 与 DOM 运行时依赖。
 * Electron 预加载脚本在 `window.verdor.devices` 暴露 IPC 实现；
 * 纯静态 Web 运行时由 `WebConnectAdapter.devices` 提供对等实现（自动裁剪跳过自签 `direct_tcp`）。
 */

import type {
  CreateDirectPairLinkResultDto,
  DeviceRecord,
  DeviceRouteProbeResultDto,
  DeviceUserMetadata,
  DevicesStateSnapshot,
  DirectCredentialSummaryDto,
  RoutingPolicy,
} from '../../types/connection';

// ==============================
// 导出多设备管理双栖契约接口
// ==============================

/**
 * 统一管理多台并行连接设备、自定义别名与 8 档语义色、路由策略与直连凭据的双栖接口。
 */
export interface DevicesApi {
  /** 获取当前全部已知设备快照（融合本机、多 VerdorHub 目录与手动档案，已按 `daemon_id` 去重归并）。 */
  listDevices(): Promise<DeviceRecord[]>;

  /** 获取多设备池、当前活跃设备列表与全局连接路由策略的完整快照。 */
  getDevicesState(): Promise<DevicesStateSnapshot>;

  /** 并行连接指定设备（不断开其余健康设备，自动按智能选路器选择最优可用链路）。 */
  connectDevice(deviceId: string): Promise<DeviceRecord>;

  /** 单独断开指定设备连接槽位（绝不影响其余已连设备）。 */
  disconnectDevice(deviceId: string): Promise<void>;

  /** 增量更新指定设备的非密个性化元数据（别名、8 档语义色、自动接入、单机策略覆写、Cookie 授权）。 */
  updateDeviceMeta(
    deviceId: string,
    patch: Partial<DeviceUserMetadata>,
  ): Promise<DeviceRecord>;

  /** 更新并持久化全局连接路由策略（内网优先、远程偏好顺序与自动升迁开关）。 */
  setRoutingPolicy(policy: Partial<RoutingPolicy>): Promise<RoutingPolicy>;

  /** 立即对指定设备执行一次多路径探活并在存在更优链路时尝试单路代次围栏升迁。 */
  probeDeviceRoutes(deviceId: string): Promise<DeviceRouteProbeResultDto>;

  /** 列出指定目标设备上已签发的脱敏客户端直连凭据摘要清单（供 L3 诊断折叠区展示）。 */
  listDirectCredentials(deviceId: string): Promise<DirectCredentialSummaryDto[]>;

  /** 吊销指定设备上的某条直连客户端凭据（若为本端凭据同步清理本地加密缓存）。 */
  revokeDirectCredential(deviceId: string, credentialId: string): Promise<boolean>;

  /** 在指定目标设备上生成一条一次性高熵离线直连配对链接（`verdor://direct/pair?...#vpair_...`）。 */
  generateDirectPairLink(
    deviceId: string,
    ttlSec?: number,
  ): Promise<CreateDirectPairLinkResultDto>;

  /** 解析并消费用户粘贴的 `verdor://direct/pair` 离线直连配对链接，换发长期直连凭据并接入该设备。 */
  consumeDirectPairLink(uri: string, alias?: string): Promise<DeviceRecord>;

  /** 订阅多设备连接池与路由策略状态变更广播，返回幂等注销函数。 */
  onDevicesStateChanged(cb: (snapshot: DevicesStateSnapshot) => void): () => void;
}

/** 挂载于 `window.verdor.devices` 的桌面预加载桥接类型别名。 */
export type DesktopDevicesBridge = DevicesApi;
