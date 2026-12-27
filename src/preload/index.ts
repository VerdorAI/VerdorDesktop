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

import { contextBridge, ipcRenderer } from 'electron';
import type { VerdorDesktopApi } from '../shared/contracts/desktop-api';
import {
  browserApi,
  computerApi,
  createArtifactApi,
  createAutomationApi,
  createBackgroundApi,
  createConfigApi,
  createConnectionApi,
  createDiagnosticsApi,
  createPluginApi,
  createProjectApi,
  createSessionApi,
  createUpdaterApi,
  createUsageApi,
  createWorkspaceApi,
  deepLinkApi,
  defaultPreloadInvoke,
  devicesApi,
  hubApi,
  notificationsApi,
  proxyApi,
  type PreloadInvokeFn,
} from './namespaces/index';

// ==============================
// 私有桥接对象组装与全局注入
// ==============================

const scopedApiCache = new Map<string, VerdorDesktopApi>();

function createVerdorApi(
  invoke: PreloadInvokeFn,
  forNodeFn: (nodeId: string) => VerdorDesktopApi,
): VerdorDesktopApi {
  return {
    ...createConnectionApi(invoke),
    ...createSessionApi(invoke),
    ...createBackgroundApi(invoke),
    browser: browserApi,
    computer: computerApi,
    project: createProjectApi(invoke),
    updater: createUpdaterApi(invoke),
    hub: hubApi,
    deepLink: deepLinkApi,
    devices: devicesApi,
    usage: createUsageApi(invoke),
    automation: createAutomationApi(invoke),
    artifact: createArtifactApi(invoke),
    notifications: notificationsApi,
    diagnostics: createDiagnosticsApi(invoke),
    proxy: proxyApi,
    ...createWorkspaceApi(invoke),
    ...createConfigApi(invoke),
    ...createPluginApi(invoke),
    forNode: forNodeFn,
  };
}

const getForNodeApi = (rawNodeId: string): VerdorDesktopApi => {
  const trimmed = typeof rawNodeId === 'string' ? rawNodeId.trim() : '';
  if (!trimmed) {
    return verdorApi;
  }
  const cached = scopedApiCache.get(trimmed);
  if (cached) {
    return cached;
  }
  const scopedInvoke: PreloadInvokeFn = <T = unknown>(
    channel: string,
    ...args: unknown[]
  ): Promise<T> =>
    ipcRenderer.invoke(channel, ...args, { __verdorNodeId: trimmed }) as Promise<T>;
  const scoped = createVerdorApi(scopedInvoke, getForNodeApi);
  scopedApiCache.set(trimmed, scoped);
  return scoped;
};

// 汇总各领域白名单命名空间为单一桌面桥接契约实例。
const verdorApi: VerdorDesktopApi = createVerdorApi(defaultPreloadInvoke, getForNodeApi);

contextBridge.exposeInMainWorld('verdor', verdorApi);
