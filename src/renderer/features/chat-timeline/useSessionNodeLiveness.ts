/**
 * `[Renderer]` 会话归属节点保活状态精准订阅 Hook 模块（对应 `design/0094`、`design/0085`）。
 *
 * @remarks
 * 解耦节点级 Daemon 保活连接监控与单会话活跃态：多设备混排下严格按会话所属 `owningNodeId`
 * 订阅对应设备状态，避免单台设备断连或重连误伤其他在线设备的活跃对话。
 */

import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import type { ConnectionStatus } from '@shared/types/index';

// ==============================
// 导出会话归属节点保活状态 Hook（design/0094）
// ==============================

/**
 * 当前会话归属节点的保活状态快照。
 */
export interface SessionNodeLivenessState {
  /** 解析出的当前会话归属节点 ID（源自 `activeSessionKey` 或 `nodeIdBySessionId`，`SessionSummary` 不含 `nodeId`）。 */
  readonly owningNodeId: string | null;
  /** 归属节点的实时连接状态；未初始化连接态的隔离单测环境为 `undefined`。 */
  readonly nodeConnectionStatus: ConnectionStatus | undefined;
  /** 归属节点是否正处于节点级保活后台自动重连中。 */
  readonly nodeReconnecting: boolean;
  /** 归属节点的后台重连尝试轮次。 */
  readonly nodeReconnectAttempt: number;
  /** 归属节点当前是否处于异常态（重连中或已断开/错误）。 */
  readonly isNodeAlert: boolean;
}

/**
 * `[Renderer]` 按会话归属 `owningNodeId` 精准订阅该节点的实时保活状态（`design/0094`）。
 *
 * @remarks
 * 在 `/nodes/all` 多设备混排工作台下，严格以 `activeSessionKey` / `nodeIdBySessionId`
 * 绑定当前会话所属节点，确保 A 设备断连绝不误标 B 设备正在运行的对话；单机模式下安全回退至 `connection`。
 */
export function useSessionNodeLiveness(
  sessionId?: string | null,
): SessionNodeLivenessState {
  const owningNodeId = useSessionStore((s) => {
    const sid = (sessionId ?? s.activeSessionId ?? '').trim();
    if (!sid) return null;
    if (s.activeSessionKey?.sessionId === sid && s.activeSessionKey.nodeId) {
      return s.activeSessionKey.nodeId;
    }
    return s.nodeIdBySessionId?.[sid] ?? null;
  });

  const devicesCount = useConnectionStore((s) => s.devices.length);
  const owningDevice = useConnectionStore((s) => {
    const cleanId = owningNodeId?.trim();
    if (cleanId && s.devicesById[cleanId]) {
      return s.devicesById[cleanId];
    }
    return null;
  });
  const fallbackDevice = useConnectionStore((s) => {
    if (s.devices.length === 0) return null;
    const focusId = s.focusedNodeId ?? s.activeNodeId;
    return focusId ? (s.devicesById[focusId] ?? null) : null;
  });
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const connectionReconnecting = useConnectionStore((s) => Boolean(s.connection.reconnecting));
  const connectionReconnectAttempt = useConnectionStore((s) => s.connection.reconnectAttempt ?? 0);
  const connectionHasState = useConnectionStore(
    (s) =>
      s.connection.status !== 'disconnected' ||
      Boolean(s.connection.reconnecting) ||
      Boolean(s.connection.error) ||
      Boolean(s.connection.passiveDisconnect) ||
      s.connection.mode !== null ||
      s.nodes.length > 0 ||
      s.activeNodeId !== null ||
      s.focusedNodeId !== null,
  );

  let nodeConnectionStatus: ConnectionStatus | undefined;
  let nodeReconnecting = false;
  let nodeReconnectAttempt = 0;

  if (owningDevice) {
    nodeConnectionStatus = owningDevice.status;
    nodeReconnecting = Boolean(owningDevice.reconnecting);
    nodeReconnectAttempt = owningDevice.reconnectAttempt;
  } else if (devicesCount > 0) {
    if (owningNodeId) {
      nodeConnectionStatus = 'disconnected';
      nodeReconnecting = false;
      nodeReconnectAttempt = 0;
    } else if (fallbackDevice) {
      nodeConnectionStatus = fallbackDevice.status;
      nodeReconnecting = Boolean(fallbackDevice.reconnecting);
      nodeReconnectAttempt = fallbackDevice.reconnectAttempt;
    } else {
      nodeConnectionStatus = connectionStatus;
      nodeReconnecting = connectionReconnecting;
      nodeReconnectAttempt = connectionReconnectAttempt;
    }
  } else if (connectionHasState) {
    nodeConnectionStatus = connectionStatus;
    nodeReconnecting = connectionReconnecting;
    nodeReconnectAttempt = connectionReconnectAttempt;
  }

  const isNodeAlert =
    nodeReconnecting ||
    nodeConnectionStatus === 'disconnected' ||
    nodeConnectionStatus === 'error';

  return {
    owningNodeId,
    nodeConnectionStatus,
    nodeReconnecting,
    nodeReconnectAttempt,
    isNodeAlert,
  };
}
