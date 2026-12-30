/**
 * `[Renderer]` 渲染进程双运行时平台适配与宿主能力矩阵统一入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，自动探测当前宿主环境（Electron 桌面窗口或纯浏览器
 * 静态 Web SPA）并分发至对应的 {@link ElectronIpcAdapter} 或 {@link WebConnectAdapter} 实现。
 * 上层 Store、Hook 与业务 Feature 严禁直接访问 `window.verdor` 原始全局对象，必须统一通过
 * 本入口暴露的 {@link getVerdorClient} 与 {@link getPlatformCapabilities} 获取宿主能力。
 * 对应设计与规范见 `spec/0002`、`spec/0004`、`design/0001`、`design/0006`（§5.1 帧合并）、
 * `design/0033` 与 `incidents/0008`。
 *
 * ## 核心导出分组
 *
 * - **运行时探测与客户端单例**：{@link detectRuntime}、{@link getVerdorClient}、
 *   {@link getPlatformCapabilities}、{@link setSimulatedRuntimeOverride}、
 *   {@link getSimulatedRuntimeOverride}；
 * - **能力矩阵与 Web 诚实拒绝错误**：{@link createPlatformCapabilities}、{@link supportsTransport}、
 *   {@link UnsupportedInWebRuntimeError}、{@link isUnsupportedInWebRuntimeError}、
 *   {@link UNSUPPORTED_IN_WEB_RUNTIME}、{@link PlatformCapabilities}、{@link RuntimeKind}、
 *   {@link SupportedTransport}、{@link PlatformErrorCode}；
 * - **适配器实现与工厂**：{@link ElectronIpcAdapter}、{@link createElectronAdapter}、
 *   {@link WebConnectAdapter}、{@link createWebAdapter}、{@link WebAdapterOptions}；
 * - **测试隔离辅助**：{@link setVerdorClientForTests}、{@link resetVerdorClientForTests}。
 *
 * ## Web 降级语义与资源清理契约
 *
 * - **诚实拒绝桌面独占能力**：在纯 Web 运行时中调用 `probeLocalDaemon`、`selectDirectory` 或
 *   请求 `persistent` / `ephemeral` / `ssh_tunnel` / `direct_tcp` 连接时，将明确抛出错误码为
 *   {@link UNSUPPORTED_IN_WEB_RUNTIME} 的 {@link UnsupportedInWebRuntimeError}；
 * - **微批流处理与订阅注销**：{@link WebConnectAdapter} 内部集成 16–32ms 微批合并器消费
 *   `textDelta` / `thinkingDelta`；所有通过 `on*` 注册的事件监听均返回幂等的注销函数 `() => void`，
 *   独立创建的 {@link WebConnectAdapter} 实例在销毁时应调用 `dispose()` 释放流与定时器。
 *
 * @example
 * ```ts
 * import { detectRuntime, getPlatformCapabilities, getVerdorClient } from '@/platform';
 *
 * const runtime = detectRuntime();
 * const caps = getPlatformCapabilities(runtime);
 * const client = getVerdorClient();
 * const unsub = client.onConnectionState((state) => {
 *   console.info(runtime, caps.canEmbedNativeBrowser, state.status);
 * });
 * unsub();
 * ```
 *
 * @packageDocumentation
 */

export {
  UNSUPPORTED_IN_WEB_RUNTIME,
  UnsupportedInWebRuntimeError,
  createPlatformCapabilities,
  isUnsupportedInWebRuntimeError,
  supportsTransport,
  type PlatformCapabilities,
  type PlatformErrorCode,
  type RuntimeKind,
  type SupportedTransport,
} from './capabilities';
export { ElectronIpcAdapter, createElectronAdapter } from './electron-adapter';
export {
  VERDOR_WEB_OPEN_TASK_MANAGER_EVENT,
  WebConnectAdapter,
  createWebAdapter,
  type WebAdapterOptions,
  type WebOpenTaskManagerEventDetail,
} from './web-adapter';
export {
  detectRuntime,
  getPlatformCapabilities,
  getRuntimeProfile,
  getSimulatedRuntimeOverride,
  getVerdorClient,
  resetVerdorClientForTests,
  setRuntimeProfileForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from './runtime';
