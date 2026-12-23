/**
 * `[Preload]` Electron 渲染窗口预加载入口脚本，通过 `contextBridge` 注入白名单 `window.verdor`。
 *
 * @remarks
 * 本文件运行于 Electron `preload` 受限沙盒层（`contextIsolation: true`），作为主进程与
 * 沙盒渲染进程（`renderer`）之间唯一受控通信桥梁。对应规范与设计见 `spec/0004`、`design/0001`、
 * `design/0013`、`design/0016` 与 `design/0036`。
 *
 * ## 安全边界与实现约束
 *
 * - **白名单暴露**：仅通过 `contextBridge.exposeInMainWorld('verdor', ...)` 暴露符合
 *   {@link VerdorDesktopApi} 契约的语义化方法，严禁将裸 `ipcRenderer`、`ipcRenderer.send`
 *   或动态通道字符串转发函数挂入全局对象；
 * - **命名空间聚合**：按职责组合 {@link connectionApi}、{@link sessionApi}、{@link backgroundApi}、
 *   {@link browserApi}、{@link projectApi}、{@link updaterApi}、{@link workspaceApi}、
 *   {@link configApi}、{@link hubApi} 与 {@link pluginApi}；
 * - **错误序列化注意**：主进程 `ipcMain.handle` 抛出的异常在经 Electron 结构化克隆传回渲染层时
 *   通常仅保留 `Error.message`，不会透传自定义错误属性；
 * - **订阅清理契约**：所有 `on*` 事件订阅均返回幂等注销函数 `() => void`，需在渲染层视图卸载或
 *   `useEffect` 清理阶段调用，防止长驻窗口产生监听器泄漏。
 *
 * @packageDocumentation
 */

import { contextBridge } from 'electron';
import type { VerdorDesktopApi } from '../shared/contracts/desktop-api';
import {
  artifactApi,
  automationApi,
  backgroundApi,
  browserApi,
  computerApi,
  configApi,
  connectionApi,
  deepLinkApi,
  diagnosticsApi,
  hubApi,
  notificationsApi,
  pluginApi,
  projectApi,
  sessionApi,
  updaterApi,
  usageApi,
  workspaceApi,
} from './namespaces/index';

// ==============================
// 私有桥接对象组装与全局注入
// ==============================

// 汇总各领域白名单命名空间为单一桌面桥接契约实例。
const verdorApi: VerdorDesktopApi = {
  ...connectionApi,
  ...sessionApi,
  ...backgroundApi,
  browser: browserApi,
  computer: computerApi,
  project: projectApi,
  updater: updaterApi,
  hub: hubApi,
  deepLink: deepLinkApi,
  usage: usageApi,
  automation: automationApi,
  artifact: artifactApi,
  notifications: notificationsApi,
  diagnostics: diagnosticsApi,
  ...workspaceApi,
  ...configApi,
  ...pluginApi,
};

contextBridge.exposeInMainWorld('verdor', verdorApi);
