/**
 * `[Renderer]` 零依赖活跃会话 ID 读取桥接（阻断 `plugin.store` ↔ `session.store` 循环导入）。
 */

let activeSessionIdGetter: (() => string | null | undefined) | null = null;

/** 由 `session.store.ts` 初始化时注册权威 `activeSessionId` 读取器。 */
export function registerActiveSessionIdGetter(
  getter: () => string | null | undefined,
): void {
  activeSessionIdGetter = getter;
}

/** 同步读取当前活跃会话 ID（空串表示欢迎态或尚未初始化）。 */
export function readActiveSessionIdFromBridge(): string {
  return (activeSessionIdGetter?.() ?? '').trim();
}
