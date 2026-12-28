/**
 * `[Renderer]` 设置中心单机目标设备（「设置对象」）共享状态与定向客户端解析模块（`design/0085`）。
 *
 * @remarks
 * - 管理设置域当前正在配置的单台目标设备 `selectedNodeId`（与全局工作台 `viewScope`、
 *   活跃会话 `focusedNodeId` 彻底解耦，切换设置对象绝不断开或干扰多活连接池中的任何设备）；
 * - 供设置模态窗内部所有设备级分区、导航微标以及同级挂载的 {@link ExportLogsDialog} /
 *   {@link DiagnosticsModal} 共享读写，避免跨树层状态断层；
 * - 所有 RPC 读写统一通过 {@link getSettingsScopedClient} 经 `client.forNode(nodeId)` 路由，
 *   并在纯单节点或测试桩未实现 `forNode` 时安全回退至默认客户端实例。
 */

import * as React from 'react';
import { create } from 'zustand';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  OFFLINE_LOCAL_NODE_SENTINEL,
  type DeviceRecord,
  type GetConfigSummaryResponse__Output,
  type HandshakeResponse__Output,
  type HarnessInfo__Output,
} from '@shared/types/index';
import * as platformRuntime from '@/platform/runtime';
import {
  isDeviceLive,
  resolvePreferredTargetNodeId,
  useConnectionStore,
  type ConnectionStoreState,
} from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出设置目标设备轻量状态库
// ==============================

/** 设置中心目标设备选择状态契约。 */
export interface SettingsTargetNodeStoreState {
  /** 用户在设置「设置对象」中显式选定的单机目标设备 ID；未手选时为 `null`（自动跟首选设备）。 */
  readonly selectedNodeId: string | null;
  /** 切换设置域操作目标设备（仅更新目标指针，绝不断开或影响多活连接池）。 */
  setSelectedNodeId: (nodeId: string | null) => void;
  /** 重置为跟随首选设备（用于测试隔离或全部断连复位）。 */
  reset: () => void;
}

/** 设置中心单机目标设备共享状态库。 */
export const useSettingsTargetNodeStore = create<SettingsTargetNodeStoreState>((set) => ({
  selectedNodeId: null,
  setSelectedNodeId: (nodeId) => {
    const clean = nodeId?.trim() || null;
    set({ selectedNodeId: clean });
  },
  reset: () => set({ selectedNodeId: null }),
}));

// ==============================
// 导出纯解析函数、Hooks 与定向客户端入口
// ==============================

/**
 * 判断当前设置目标是否为离线本机哨兵（`__local__`）且尚未出现活跃本机设备。
 */
export function isOfflineLocalSettingsTarget(
  targetNodeId: string | null | undefined,
  devices: readonly DeviceRecord[] = [],
): boolean {
  if (targetNodeId !== OFFLINE_LOCAL_NODE_SENTINEL) {
    return false;
  }
  return !devices.some((device) => device.isLocal && isDeviceLive(device));
}

function isElectronRuntimeSafe(): boolean {
  try {
    return (
      typeof platformRuntime.getPlatformCapabilities === 'function' &&
      platformRuntime.getPlatformCapabilities().runtime === 'electron'
    );
  } catch {
    return false;
  }
}

/**
 * 锁定本机作用域并打开（或切换至）设置中心「网络代理」分区（`design/0089` P1-3 修复）。
 *
 * @remarks
 * 供本机引导下载失败、VerdorHub 接入失败与桌面应用更新失败等本机故障入口统一调用：
 * 优先锁定活跃本机设备，否则在 Electron 下锁定离线本机哨兵 {@link OFFLINE_LOCAL_NODE_SENTINEL}，
 * 避免当前聚焦远端设备时误改远端代理配置。
 */
export function openLocalProxySettings(): void {
  const conn = useConnectionStore.getState();
  const liveLocal = conn.devices.find((device) => device.isLocal && isDeviceLive(device));
  if (liveLocal) {
    useSettingsTargetNodeStore.getState().setSelectedNodeId(liveLocal.deviceId);
  } else if (isElectronRuntimeSafe()) {
    useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);
  } else if (conn.localDeviceId) {
    useSettingsTargetNodeStore.getState().setSelectedNodeId(conn.localDeviceId);
  }

  const ui = useUiStore.getState();
  if (ui.settingsModalOpen) {
    ui.setSettingsSection('proxy');
  } else {
    ui.openSettingsModal('proxy');
  }
}

/**
 * 结合用户显式选定的 `selectedNodeId` 与当前连接池快照，解析最终生效的单机设置目标设备 ID。
 */
export function resolveSettingsTargetNodeId(
  selectedNodeId: string | null,
  connState: Pick<
    ConnectionStoreState,
    | 'devices'
    | 'devicesById'
    | 'localDeviceId'
    | 'viewScope'
    | 'focusedNodeId'
    | 'activeNodeId'
    | 'connection'
    | 'nodes'
  >,
): string | null {
  const cleanSelected = selectedNodeId?.trim() || null;
  const isElectron = isElectronRuntimeSafe();
  const liveLocalDevice = connState.devices.find(
    (device) => device.isLocal && isDeviceLive(device),
  );

  if (cleanSelected === OFFLINE_LOCAL_NODE_SENTINEL) {
    if (liveLocalDevice) {
      return liveLocalDevice.deviceId;
    }
    return OFFLINE_LOCAL_NODE_SENTINEL;
  }

  if (connState.devices.length > 0) {
    if (cleanSelected) {
      const selectedDevice = connState.devicesById[cleanSelected];
      if (isDeviceLive(selectedDevice)) {
        return selectedDevice.deviceId;
      }
    }
    const preferred = resolvePreferredTargetNodeId(connState);
    if (preferred) {
      return preferred;
    }
    return isElectron ? OFFLINE_LOCAL_NODE_SENTINEL : null;
  }
  if (cleanSelected) {
    return cleanSelected;
  }
  const fallback = connState.focusedNodeId ?? connState.activeNodeId ?? null;
  if (fallback) {
    return fallback;
  }
  return isElectron && connState.connection.status !== 'connected'
    ? OFFLINE_LOCAL_NODE_SENTINEL
    : null;
}

/**
 * 同步读取当前生效的设置目标设备 ID（支持显式入参覆盖，忽略占位值 `'default'` 与 `'all'`）。
 */
export function getEffectiveSettingsTargetNodeId(explicitNodeId?: string | null): string | null {
  const cleanExplicit = explicitNodeId?.trim() || '';
  if (cleanExplicit && cleanExplicit !== 'default' && cleanExplicit !== 'all') {
    return cleanExplicit;
  }
  return resolveSettingsTargetNodeId(
    useSettingsTargetNodeStore.getState().selectedNodeId,
    useConnectionStore.getState(),
  );
}

/**
 * 返回绑定至目标设备的零拷贝 {@link VerdorClient} 视图。
 *
 * @remarks
 * 当目标设备有效且底层适配器实现了 `forNode` 时定向路由至 `client.forNode(targetNodeId)`，
 * 杜绝切换设置对象时误打活跃会话所在节点；兼容未桩化 `forNode` 的精简单测客户端。
 */
export function getSettingsScopedClient(explicitNodeId?: string | null): VerdorClient {
  const client = platformRuntime.getVerdorClient();
  const targetId = getEffectiveSettingsTargetNodeId(explicitNodeId);
  const forNode = client.forNode as ((nodeId: string) => VerdorClient) | undefined;
  if (
    targetId &&
    targetId !== 'default' &&
    targetId !== 'all' &&
    targetId !== OFFLINE_LOCAL_NODE_SENTINEL &&
    typeof forNode === 'function'
  ) {
    return forNode.call(client, targetId);
  }
  return client;
}

/**
 * 订阅当前生效的设置目标设备 ID（响应「设置对象」切换与设备池上下线）。
 */
export function useSettingsTargetNodeId(): string | null {
  const selectedNodeId = useSettingsTargetNodeStore((s) => s.selectedNodeId);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);

  return React.useMemo(
    () =>
      resolveSettingsTargetNodeId(selectedNodeId, {
        devices,
        devicesById,
        localDeviceId,
        viewScope,
        focusedNodeId,
        activeNodeId,
        connection,
        nodes,
      }),
    [
      activeNodeId,
      connection,
      devices,
      devicesById,
      focusedNodeId,
      localDeviceId,
      nodes,
      selectedNodeId,
      viewScope,
    ],
  );
}

/** 设置域目标设备完整派生视图。 */
export interface SettingsTargetDeviceSnapshot {
  readonly targetNodeId: string | null;
  readonly device: DeviceRecord | null;
  readonly isConnected: boolean;
  readonly isLocalTransport: boolean;
  readonly isOfflineLocal: boolean;
  readonly endpointAddress: string;
  readonly harnesses: readonly HarnessInfo__Output[];
  readonly handshake: HandshakeResponse__Output | null;
  readonly configSummary: GetConfigSummaryResponse__Output | null;
  readonly nodeKey: string;
}

/**
 * 订阅当前设置目标设备的完整运行态视图（兼容多设备池、离线本机哨兵与旧版单节点连接态）。
 */
export function useSettingsTargetDevice(
  explicitNodeId?: string | null,
): SettingsTargetDeviceSnapshot {
  const resolvedTargetNodeId = useSettingsTargetNodeId();
  const cleanExplicit = explicitNodeId?.trim() || null;
  const targetNodeId =
    cleanExplicit && cleanExplicit !== 'default' && cleanExplicit !== 'all'
      ? cleanExplicit
      : resolvedTargetNodeId;

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const connection = useConnectionStore((s) => s.connection);
  const configSummaryByNode = useConnectionStore((s) => s.configSummaryByNode);
  const fallbackConfigSummary = useConnectionStore((s) => s.configSummary);
  const fallbackConfigNodeId = useConnectionStore((s) => s.configSummaryNodeId);

  return React.useMemo(() => {
    if (isOfflineLocalSettingsTarget(targetNodeId, devices)) {
      return {
        targetNodeId: OFFLINE_LOCAL_NODE_SENTINEL,
        device: null,
        isConnected: false,
        isLocalTransport: false,
        isOfflineLocal: true,
        endpointAddress: '',
        harnesses: [],
        handshake: null,
        configSummary: null,
        nodeKey: OFFLINE_LOCAL_NODE_SENTINEL,
      };
    }

    const device = targetNodeId ? (devicesById[targetNodeId] ?? null) : null;
    if (device) {
      const summary = configSummaryByNode[device.deviceId] ?? null;
      return {
        targetNodeId: device.deviceId,
        device,
        isConnected: device.status === 'connected',
        isLocalTransport: device.status === 'connected' && device.isLocalTransport === true,
        isOfflineLocal: false,
        endpointAddress: device.endpointAddress,
        harnesses: device.harnesses,
        handshake: device.handshake,
        configSummary: summary,
        nodeKey: device.deviceId,
      };
    }

    const summary =
      (targetNodeId ? configSummaryByNode[targetNodeId] : null) ??
      (!targetNodeId || fallbackConfigNodeId === targetNodeId ? fallbackConfigSummary : null);

    return {
      targetNodeId,
      device: null,
      isConnected: connection.status === 'connected',
      isLocalTransport:
        connection.status === 'connected' && connection.isLocalTransport === true,
      isOfflineLocal: false,
      endpointAddress: connection.endpointAddress,
      harnesses: connection.harnesses,
      handshake: connection.handshake,
      configSummary: summary,
      nodeKey: targetNodeId || connection.endpointAddress || 'default',
    };
  }, [
    configSummaryByNode,
    connection.endpointAddress,
    connection.handshake,
    connection.harnesses,
    connection.isLocalTransport,
    connection.status,
    devices,
    devicesById,
    fallbackConfigNodeId,
    fallbackConfigSummary,
    targetNodeId,
  ]);
}
