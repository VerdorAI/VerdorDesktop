/**
 * `[Main]` Electron IPC 节点定向路由作用域哨兵解析与桥接路由辅助（`design/0085`）。
 *
 * @remarks
 * Preload 的 `window.verdor.forNode(nodeId)` 在调用各领域 IPC 通道时，在参数末尾追加
 * 内部哨兵对象 `{ __verdorNodeId: nodeId }`；本模块严格校验该哨兵（必须为普通对象、
 * 仅含唯一自有属性 `'__verdorNodeId'` 且值为非空字符串），剥离后返回定向 `nodeId`
 * 并通过 `manager.getBridge().forNode(nodeId)` 路由至目标设备槽位。
 * 所有不带哨兵的存量调用保持 100% 行为不变。
 */

import type { ConnectionManager } from '../connection-manager';
import type { VerdorRpcFacade } from '../rpc/facade';

// ==============================
// 导出节点作用域哨兵类型与解析辅助
// ==============================

/** Preload 附加于定向 IPC 参数末尾的内部节点作用域哨兵对象。 */
export interface VerdorNodeScopeSentinel {
  readonly __verdorNodeId: string;
}

/**
 * 判断未知参数是否为合法的节点定向路由哨兵对象（严格普通对象、仅含唯一属性 `__verdorNodeId`）。
 */
export function isNodeScopeSentinel(value: unknown): value is VerdorNodeScopeSentinel {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== '__verdorNodeId') {
    return false;
  }
  const nodeId = (value as Record<string, unknown>).__verdorNodeId;
  return typeof nodeId === 'string' && nodeId.trim().length > 0;
}

/**
 * 若 IPC 参数数组末尾为 {@link VerdorNodeScopeSentinel}，则剥离之并返回 `{ nodeId, args }`；
 * 否则原样透传参数并返回 `nodeId: undefined`。
 */
export function extractScopedIpcArgs(args: readonly unknown[]): {
  readonly nodeId?: string;
  readonly args: unknown[];
} {
  if (args.length > 0) {
    const last = args[args.length - 1];
    if (isNodeScopeSentinel(last)) {
      return {
        nodeId: last.__verdorNodeId.trim(),
        args: args.slice(0, -1),
      };
    }
  }
  return {
    nodeId: undefined,
    args: [...args],
  };
}

/**
 * 依据可选 `nodeId` 解析目标 {@link VerdorRpcFacade}：指定时返回 `bridge.forNode(nodeId)`，否则返回默认聚焦桥接。
 */
export function resolveScopedBridge(
  manager: ConnectionManager,
  nodeId?: string,
): VerdorRpcFacade {
  const bridge = manager.getBridge();
  const trimmed = nodeId?.trim();
  return trimmed ? bridge.forNode(trimmed) : bridge;
}

/**
 * 按给定 `nodeId` 从 `ConnectionManager` 反查权威 `daemonId`（未命中时按单机/聚焦范围回退握手 `daemonId`，确保跨窗口 `originHash` 唯一一致）。
 */
export function resolveDaemonIdForNode(
  manager: ConnectionManager,
  nodeId?: string,
): string {
  const trimmed = nodeId?.trim();
  const devices =
    typeof manager.listDevices === 'function' ? manager.listDevices() : [];
  if (trimmed) {
    const dev = devices.find(
      (d) => d.deviceId === trimmed || d.daemonId === trimmed,
    );
    if (dev?.daemonId) {
      return dev.daemonId;
    }
  }
  const focusedDaemonId = (manager.getState().handshake?.daemonId ?? '').trim();
  if (!trimmed) {
    return focusedDaemonId;
  }
  const focusedNodeId =
    typeof manager.getFocusedNodeId === 'function'
      ? (manager.getFocusedNodeId() ?? '').trim()
      : '';
  // 单机直连或目标即为当前聚焦节点 / local 哨兵时，统一返回握手权威 daemonId，
  // 杜绝主工作台内嵌 iframe 与独立 overlay 窗口算出不同 26-hex originHash 导致 IndexedDB / BroadcastChannel 分裂。
  if (
    focusedDaemonId &&
    (focusedDaemonId === trimmed ||
      trimmed === 'local' ||
      trimmed === 'default' ||
      (focusedNodeId && trimmed === focusedNodeId) ||
      devices.length === 0)
  ) {
    return focusedDaemonId;
  }
  return trimmed;
}
