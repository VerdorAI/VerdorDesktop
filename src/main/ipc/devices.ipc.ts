/**
 * `[Main]` 多设备并行连接池、智能选路策略与直连凭据管理 IPC 处理器注册模块（`design/0082`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，注册全部 11 条 `verdor:devices:*` 白名单通道，
 * 全部委托给 {@link ConnectionManager} 执行，严禁向渲染层返回任何长期直连令牌明文。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { DeviceUserMetadata, RoutingPolicy } from '../../shared/types/connection';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出多设备 IPC 处理器注册函数
// ==============================

/**
 * `[Main]` 注册全部 11 条多设备并行连接池与智能选路 `ipcMain.handle` 处理器，并返回通道列表供清理。
 */
export function registerDevicesIpc(manager: ConnectionManager): string[] {
  ipcMain.handle(IPC_INVOKE.devicesList, () => manager.listDevices());

  ipcMain.handle(IPC_INVOKE.devicesGetState, () => manager.getDevicesState());

  ipcMain.handle(IPC_INVOKE.devicesConnect, (_evt, deviceId: unknown) =>
    manager.connectDevice(requireNonEmptyString(deviceId, 'deviceId')),
  );

  ipcMain.handle(IPC_INVOKE.devicesDisconnect, (_evt, deviceId: unknown) =>
    manager.disconnectDevice(requireNonEmptyString(deviceId, 'deviceId')),
  );

  ipcMain.handle(IPC_INVOKE.devicesUpdateMeta, (_evt, deviceId: unknown, patch: unknown) =>
    manager.updateDeviceMeta(
      requireNonEmptyString(deviceId, 'deviceId'),
      asPlainObject<Partial<DeviceUserMetadata>>(patch),
    ),
  );

  ipcMain.handle(IPC_INVOKE.devicesSetRoutingPolicy, (_evt, policy: unknown) =>
    manager.setRoutingPolicy(asPlainObject<Partial<RoutingPolicy>>(policy)),
  );

  ipcMain.handle(IPC_INVOKE.devicesProbeRoutes, (_evt, deviceId: unknown) =>
    manager.probeDeviceRoutes(requireNonEmptyString(deviceId, 'deviceId')),
  );

  ipcMain.handle(IPC_INVOKE.devicesListDirectCredentials, (_evt, deviceId: unknown) =>
    manager.listDirectCredentials(requireNonEmptyString(deviceId, 'deviceId')),
  );

  ipcMain.handle(
    IPC_INVOKE.devicesRevokeDirectCredential,
    (_evt, deviceId: unknown, credentialId: unknown) =>
      manager.revokeDirectCredential(
        requireNonEmptyString(deviceId, 'deviceId'),
        requireNonEmptyString(credentialId, 'credentialId'),
      ),
  );

  ipcMain.handle(
    IPC_INVOKE.devicesGenerateDirectPairLink,
    (_evt, deviceId: unknown, ttlSec?: unknown) =>
      manager.generateDirectPairLink(
        requireNonEmptyString(deviceId, 'deviceId'),
        typeof ttlSec === 'number' && Number.isFinite(ttlSec) ? ttlSec : undefined,
      ),
  );

  ipcMain.handle(
    IPC_INVOKE.devicesConsumeDirectPairLink,
    (_evt, uri: unknown, alias?: unknown) =>
      manager.consumeDirectPairLink(
        requireNonEmptyString(uri, 'uri'),
        typeof alias === 'string' && alias.trim() ? alias.trim() : undefined,
      ),
  );

  return [
    IPC_INVOKE.devicesList,
    IPC_INVOKE.devicesGetState,
    IPC_INVOKE.devicesConnect,
    IPC_INVOKE.devicesDisconnect,
    IPC_INVOKE.devicesUpdateMeta,
    IPC_INVOKE.devicesSetRoutingPolicy,
    IPC_INVOKE.devicesProbeRoutes,
    IPC_INVOKE.devicesListDirectCredentials,
    IPC_INVOKE.devicesRevokeDirectCredential,
    IPC_INVOKE.devicesGenerateDirectPairLink,
    IPC_INVOKE.devicesConsumeDirectPairLink,
  ];
}

// ==============================
// 私有参数类型守卫辅助
// ==============================

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`IPC verdor:devices 参数 ${field} 必须为非空字符串`);
  }
  return value.trim();
}

function asPlainObject<T extends object>(value: unknown): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {} as T;
  }
  return value as T;
}
