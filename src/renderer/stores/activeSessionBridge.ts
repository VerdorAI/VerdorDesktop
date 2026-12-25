/**
 * `[Renderer]` 零依赖活跃会话标识与复合键读取桥接（阻断 `plugin.store` / `connection.store` ↔ `session.store` 循环导入）。
 */

/** 当前聚焦活跃会话的多设备复合定位键（`design/0082`）。 */
export interface ActiveSessionKey {
  /** 活跃会话归属设备节点 ID；欢迎态或未绑定节点时为 `null`。 */
  readonly nodeId: string | null;
  /** 活跃会话 ID；欢迎态时为 `null`。 */
  readonly sessionId: string | null;
}

let activeSessionIdGetter: (() => string | null | undefined) | null = null;
let activeSessionKeyGetter: (() => ActiveSessionKey | null | undefined) | null = null;
let storedActiveSessionKey: ActiveSessionKey = { nodeId: null, sessionId: null };

/** 由 `session.store.ts` 初始化时注册权威 `activeSessionId` 读取器。 */
export function registerActiveSessionIdGetter(
  getter: () => string | null | undefined,
): void {
  activeSessionIdGetter = getter;
}

/** 由 `session.store.ts` 初始化时注册权威 `activeSessionKey`（`{ nodeId, sessionId }`）读取器。 */
export function registerActiveSessionKeyGetter(
  getter: () => ActiveSessionKey | null | undefined,
): void {
  activeSessionKeyGetter = getter;
}

/** 同步读取当前活跃会话 ID（空串表示欢迎态或尚未初始化）。 */
export function readActiveSessionIdFromBridge(): string {
  const fromGetter = activeSessionIdGetter?.();
  if (fromGetter !== undefined) {
    return (fromGetter ?? '').trim();
  }
  const fromKey = activeSessionKeyGetter?.()?.sessionId;
  if (fromKey !== undefined) {
    return (fromKey ?? '').trim();
  }
  return (storedActiveSessionKey.sessionId ?? '').trim();
}

/** 同步读取当前活跃会话的 `{ nodeId, sessionId }` 复合键。 */
export function getActiveSessionKey(): ActiveSessionKey {
  const fromKey = activeSessionKeyGetter?.();
  if (fromKey) {
    const sessionId = (fromKey.sessionId ?? '').trim() || null;
    const nodeId = (fromKey.nodeId ?? '').trim() || null;
    return { nodeId, sessionId };
  }
  const fallbackSessionId = readActiveSessionIdFromBridge() || null;
  return {
    nodeId: (storedActiveSessionKey.nodeId ?? '').trim() || null,
    sessionId: fallbackSessionId,
  };
}

/** 显式更新桥接缓存的当前活跃会话复合键（无注册 getter 时或测试同步使用）。 */
export function setActiveSessionKey(key: ActiveSessionKey | null): void {
  if (!key) {
    storedActiveSessionKey = { nodeId: null, sessionId: null };
    return;
  }
  storedActiveSessionKey = {
    nodeId: (key.nodeId ?? '').trim() || null,
    sessionId: (key.sessionId ?? '').trim() || null,
  };
}

/** 同步读取当前活跃会话归属设备节点 ID；无活跃会话或未知节点时返回 `null`。 */
export function readActiveSessionNodeIdFromBridge(): string | null {
  return getActiveSessionKey().nodeId;
}
