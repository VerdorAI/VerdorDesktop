/**
 * `[Preload]` 为未来 `zephyr.hub.v1` 账号登录与节点目录接口预留的预加载命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层；在 Phase 1 阶段刻意保持为空实现（与
 * `src/main/ipc/hub.ipc.ts` 保持对齐），以确保挂载于 `window.zephyr` 的接口表面与冻结的
 * `ZephyrDesktopApi` 契约保持 100% 一致，不注册任何 IPC 通道或事件监听。
 */

// ==============================
// 预留 Hub 命名空间契约与空实现
// ==============================

/**
 * `[Preload]` 预留给后续阶段 `zephyr.hub.v1` 能力的空记录类型占位。
 */
export type HubPreloadApi = Record<never, never>;

/**
 * `[Preload]` Phase 1 阶段保持空对象的 Hub 预加载命名空间实例。
 */
export const hubApi: HubPreloadApi = {};
