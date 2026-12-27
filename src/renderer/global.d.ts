/**
 * `[Renderer]` 渲染进程全局 `Window` 环境声明扩展模块。
 *
 * @remarks
 * 本模块为渲染层提供与宿主进程隔离的双运行时全局类型视图，始终将 Preload 注入对象
 * `window.verdor` 视为可选属性，确保纯浏览器静态 Web 构建与单元测试环境下不会误假设
 * Electron 原生桥接一定存在。
 *
 * ## 架构边界
 *
 * 上层 Store、Hook 与业务 Feature 严禁直接读取 `window.verdor`，所有跨进程能力调用必须
 * 统一经由 `@/platform` 模块提供的 `getVerdorClient()` 与 `detectRuntime()` 入口完成。
 *
 * @packageDocumentation
 */

import type { VerdorDesktopApi } from '@shared/contracts/desktop-api';
import type { PluginWindowPreloadApi } from '@shared/types/plugin';

// ==============================
// 双运行时宿主窗口视图类型
// ==============================

/**
 * 供双运行时平台适配层使用的安全 `Window` 局部视图类型。
 *
 * @remarks
 * 将 `verdor` 显式标记为可选，避免静态 Web 构建在未注入 Preload 桥接时触发类型或运行期假定错误。
 */
export interface VerdorAmbientWindow {
  /** Electron Preload 注入的白名单桌面桥接对象；纯 Web 运行时为 `undefined`。 */
  verdor?: VerdorDesktopApi;
}

// ==============================
// 全局 Window 接口扩展声明
// ==============================

declare global {
  interface Window {
    /**
     * Electron Preload 注入的受限桌面桥接对象；纯静态 Web 运行时为 `undefined`。
     *
     * @remarks
     * 新代码必须通过 `@/platform` 的 `getVerdorClient()` 或 `detectRuntime()`
     * 访问宿主能力，禁止直接依赖 `window.verdor`。
     */
    verdor?: VerdorDesktopApi;
    /**
     * 独立插件窗口宿主轻壳（`plugin-window.html`）极简 Preload 注入的受限桥接对象。
     */
    verdorPluginWindow?: PluginWindowPreloadApi;
  }
}

export {};
