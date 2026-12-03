/**
 * `[Shared]` ZephyrDesktop 跨进程桥接 API 与同构客户端抽象接口聚合入口。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口聚合与重导出，不依赖 Node、Electron 或 DOM 运行时。
 * Electron 预加载脚本通过 `contextBridge.exposeInMainWorld('zephyr', ...)` 暴露实现
 * {@link ZephyrDesktopApi} 的白名单对象；渲染层平台适配（Electron IPC 与纯 Web
 * Connect-Web 适配器）共同实现 {@link ZephyrClient}。
 */

import type { ConnectionDesktopApi } from './apis/connection';
import type { PluginPreviewBridge } from './apis/plugin';
import type { BackgroundDesktopApi, SessionDesktopApi } from './apis/session-background';
import type {
  ConfigDesktopApi,
  DesktopEventSubscriptions,
  WorkspaceDesktopApi,
} from './apis/workspace-config';

// ==============================
// 分域契约子接口重导出
// ==============================

export type {
  BackgroundDesktopApi,
  ConfigDesktopApi,
  ConnectionDesktopApi,
  DesktopEventSubscriptions,
  PluginPreviewBridge,
  SessionDesktopApi,
  WorkspaceDesktopApi,
};

// ==============================
// 桌面端主桥接接口与同构客户端契约
// ==============================

/**
 * Electron Preload 通过 `contextBridge.exposeInMainWorld('zephyr', ...)` 向渲染层暴露的
 * 白名单桌面能力接口。
 *
 * @remarks
 * - **安全边界**：所有方法均对应白名单 IPC 通道（`IPC_INVOKE` 与 `IPC_EVENTS`），
 *   严禁在实现中暴露裸 `ipcRenderer`、任意通道转发或本地模型密钥；
 * - **插件兼容性**：通过 `Partial<PluginPreviewBridge>` 混入插件相关方法，允许旧版预加载或
 *   守护进程优雅降级；
 * - **订阅清理**：继承自 {@link DesktopEventSubscriptions} 的全部 `on*` 订阅方法均返回幂等
 *   注销函数 `() => void`，渲染层在 React `useEffect` 清理阶段必须调用以避免监听泄漏。
 */
export interface ZephyrDesktopApi
  extends Partial<PluginPreviewBridge>,
    ConnectionDesktopApi,
    SessionDesktopApi,
    BackgroundDesktopApi,
    WorkspaceDesktopApi,
    ConfigDesktopApi,
    DesktopEventSubscriptions {}

/**
 * 渲染层平台无关的统一客户端契约类型别名。
 *
 * @remarks
 * Electron 运行时由 `ElectronIpcAdapter` 委托给 `window.zephyr` 实现，纯 Web 静态部署时由
 * `WebConnectAdapter` 通过 Connect-Web 协议实现；上层 Store 与 Feature 统一依赖此契约。
 */
export type ZephyrClient = ZephyrDesktopApi;
