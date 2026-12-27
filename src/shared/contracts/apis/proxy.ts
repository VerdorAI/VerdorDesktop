/**
 * `[Shared]` 本机客户端网络代理配置、系统探测与连通性测试桥接契约（`design/0089`）。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 * 仅 Electron 桌面端实现本机离线可配的 {@link DesktopProxyBridge}；纯 Web SPA 中可缺省。
 *
 * @packageDocumentation
 */

import type {
  DetectSystemProxyInput,
  DetectedSystemProxySnapshotDto,
  LocalNetworkProxyStateDto,
  TestNetworkProxyInput,
  TestNetworkProxyResponseDto,
  UpdateLocalNetworkProxyInput,
} from '../../types/proxy';

// ==============================
// 桌面端本机代理桥接接口契约
// ==============================

/**
 * 对应 `IPC_INVOKE.proxy*` 与 `IPC_EVENTS.proxyLocalStateChanged` 的本机客户端网络代理桥接。
 */
export interface DesktopProxyBridge {
  /** 读取当前桌面端本机网络代理运行态快照（含系统探测摘要与脱敏认证状态）。 */
  getLocalConfig(): Promise<LocalNetworkProxyStateDto>;

  /** 更新本机桌面端网络代理配置（立即作用于三路 Electron Session，密码安全落盘 `safeStorage`）。 */
  updateLocalConfig(req: UpdateLocalNetworkProxyInput): Promise<LocalNetworkProxyStateDto>;

  /** 触发桌面主进程重新探测当前操作系统代理配置。 */
  detectLocalSystem(req?: DetectSystemProxyInput): Promise<DetectedSystemProxySnapshotDto>;

  /** 通过桌面主进程网络栈执行代理连通性测试（支持草稿覆盖，离线冷启动可用）。 */
  testLocal(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto>;

  /** 订阅主进程本机代理状态变更推送（含本机 Daemon 双向收敛回写）。 */
  onLocalStateChanged(cb: (state: LocalNetworkProxyStateDto) => void): () => void;
}
