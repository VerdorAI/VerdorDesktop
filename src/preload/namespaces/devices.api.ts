/**
 * `[Preload]` 多设备并行连接池、智能选路策略与直连凭据管理白名单预加载命名空间（`design/0082`）。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限沙盒层（`contextIsolation: true`），
 * 仅暴露符合 {@link DesktopDevicesBridge} 契约的白名单通道调用与幂等事件订阅，
 * 严禁暴露裸 `ipcRenderer` 或任意动态通道转发器。
 */

import { ipcRenderer } from 'electron';
import type { DesktopDevicesBridge } from '../../shared/contracts/apis/devices';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { DevicesStateSnapshot } from '../../shared/types/connection';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出多设备 Preload 命名空间契约与白名单实现
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.devices` 的白名单多设备管理桥接接口类型。
 */
export type DevicesPreloadApi = DesktopDevicesBridge;

/**
 * `[Preload]` 挂载至 `window.verdor.devices` 的多设备并行池与智能选路白名单 IPC 桥接实例。
 */
export const devicesApi: DevicesPreloadApi = {
  listDevices: () => ipcRenderer.invoke(IPC_INVOKE.devicesList),
  getDevicesState: () => ipcRenderer.invoke(IPC_INVOKE.devicesGetState),
  connectDevice: (deviceId) => ipcRenderer.invoke(IPC_INVOKE.devicesConnect, deviceId),
  disconnectDevice: (deviceId) => ipcRenderer.invoke(IPC_INVOKE.devicesDisconnect, deviceId),
  updateDeviceMeta: (deviceId, patch) =>
    ipcRenderer.invoke(IPC_INVOKE.devicesUpdateMeta, deviceId, patch),
  setRoutingPolicy: (policy) => ipcRenderer.invoke(IPC_INVOKE.devicesSetRoutingPolicy, policy),
  probeDeviceRoutes: (deviceId) => ipcRenderer.invoke(IPC_INVOKE.devicesProbeRoutes, deviceId),
  listDirectCredentials: (deviceId) =>
    ipcRenderer.invoke(IPC_INVOKE.devicesListDirectCredentials, deviceId),
  revokeDirectCredential: (deviceId, credentialId) =>
    ipcRenderer.invoke(IPC_INVOKE.devicesRevokeDirectCredential, deviceId, credentialId),
  generateDirectPairLink: (deviceId, ttlSec) =>
    ipcRenderer.invoke(IPC_INVOKE.devicesGenerateDirectPairLink, deviceId, ttlSec),
  consumeDirectPairLink: (uri, alias) =>
    ipcRenderer.invoke(IPC_INVOKE.devicesConsumeDirectPairLink, uri, alias),
  onDevicesStateChanged: (cb) =>
    subscribeIpcEvent<DevicesStateSnapshot>(IPC_EVENTS.devicesStateChanged, cb),
};
