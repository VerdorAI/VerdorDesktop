/**
 * `[Renderer]` 侧栏与归档箱通用的多设备名称与自然语言链路标签解析辅助（`design/0082` · `spec/0007`）。
 *
 * @remarks
 * 严格遵守 `spec/0007` L0–L2 文案红线：
 * - 将 `DeviceActiveLinkKind` 枚举映射为 `common:deviceScope.*` 自然语言标签，绝不在 UI 中暴露底层协议代号；
 * - 所有设备语义色均通过 `@/components/ui/device-color-registry` 的 `resolveDeviceColorTone` 间接绑定 CSS 变量。
 */

import type { DeviceRecord } from '@shared/types/index';

// ==============================
// 导出多设备展示名与链路标签纯函数
// ==============================

/**
 * 解析设备面向界面展示的首选名称（用户自定义别名 ＞ 主机名 ＞ 本机兜底文案 ＞ 设备 ID）。
 */
export function resolveDeviceDisplayName(
  device: Pick<DeviceRecord, 'deviceId' | 'alias' | 'hostname' | 'isLocal'>,
  localFallback: string,
): string {
  const alias = device.alias?.trim();
  if (alias) return alias;
  const hostname = device.hostname?.trim();
  if (hostname) return hostname;
  return device.isLocal ? localFallback : device.deviceId;
}

/**
 * 将设备当前运行态与物理链路分类映射为面向用户的自然语言标签（零工程黑话）。
 */
export function resolveDeviceLinkLabel(
  device: Pick<
    DeviceRecord,
    'status' | 'reconnecting' | 'isLocal' | 'isLocalTransport' | 'activeLinkKind'
  >,
  tCommon: (key: string) => string,
): string {
  if (device.reconnecting) {
    return tCommon('deviceScope.reconnectingTag');
  }
  if (device.status === 'connecting') {
    return tCommon('statusIndicator.connecting');
  }
  if (device.status === 'disconnected' || device.status === 'error') {
    return tCommon('deviceScope.linkDisconnected');
  }

  switch (device.activeLinkKind) {
    case 'local_uds':
      return tCommon('deviceScope.linkLocal');
    case 'lan':
      return tCommon('deviceScope.linkLan');
    case 'tailscale':
      return tCommon('deviceScope.linkTailscale');
    case 'custom_direct':
      return tCommon('deviceScope.linkDirect');
    case 'ssh_tunnel':
      return tCommon('deviceScope.linkSsh');
    case 'connect_https':
      return tCommon('deviceScope.linkHttps');
    case 'hub_zk_relay':
      return tCommon('deviceScope.linkRelay');
    default:
      return device.isLocal || device.isLocalTransport
        ? tCommon('deviceScope.linkLocal')
        : tCommon('deviceScope.linkDisconnected');
  }
}

/**
 * 对多设备清单进行稳定排序：本机置顶 → 已连接 → 重连/连接中 → 未连接，同级按展示名称排序。
 */
export function sortDevicesForSwitcher(
  devices: readonly DeviceRecord[],
  localFallback: string,
): DeviceRecord[] {
  const rank = (d: DeviceRecord): number => {
    if (d.isLocal) return 0;
    if (d.status === 'connected' && !d.reconnecting) return 1;
    if (d.status === 'connecting' || d.reconnecting) return 2;
    return 3;
  };
  return [...devices].sort((a, b) => {
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    const nameA = resolveDeviceDisplayName(a, localFallback);
    const nameB = resolveDeviceDisplayName(b, localFallback);
    return nameA.localeCompare(nameB);
  });
}
