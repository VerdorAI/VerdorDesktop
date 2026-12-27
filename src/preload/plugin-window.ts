/**
 * `[Preload]` 插件独立多窗口与无头气泡（`panel` / `overlay` / `popoverWin`）的极简受限 Preload 桥接脚本（`design/0091`）。
 *
 * @remarks
 * 本预加载脚本专供 `src/main/plugin-window/` 创建的独立辅助窗口挂载（强制 `sandbox: true`、
 * `contextIsolation: true`、`nodeIntegration: false`、`backgroundThrottling: false`）：
 * - 仅通过 `contextBridge.exposeInMainWorld('verdorPluginWindow', ...)` 暴露最小白名单桥接；
 * - 绝不暴露主工作台 `window.verdor` 全局 RPC、绝不暴露裸 `ipcRenderer` 或任意通道转发；
 * - 所有动作载荷由主进程严格绑定至当前发送方 `webContents` 归属的 `(nodeId, pluginId, windowKey)`。
 *
 * @packageDocumentation
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_PLUGIN_WINDOW } from '../shared/contracts/channels';
import type { QuitGuardState } from '../shared/contracts/apis/quit-guard';
import type {
  PluginWindowBootstrapPayload,
  PluginWindowDragStatePayload,
  PluginWindowPointerVectorPayload,
  PluginWindowPopoverBootstrapPayload,
  PluginWindowPreloadApi,
} from '../shared/types/plugin';

// ==============================
// 私有单向事件订阅包装（绝不透传裸 IpcRendererEvent）
// ==============================

function subscribePluginWindowEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  if (typeof cb !== 'function') {
    return () => undefined;
  }
  const handler = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, handler);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    ipcRenderer.removeListener(channel, handler);
  };
}

function invokeAction<T>(kind: string, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(IPC_PLUGIN_WINDOW.action, { kind, payload }) as Promise<T>;
}

// ==============================
// 独立插件窗口极简白名单桥接实现
// ==============================

const pluginWindowApi: PluginWindowPreloadApi = {
  notifyReady: () =>
    ipcRenderer.invoke(IPC_PLUGIN_WINDOW.ready) as Promise<PluginWindowBootstrapPayload | null>,

  onContext: (cb) =>
    subscribePluginWindowEvent<PluginWindowBootstrapPayload>(IPC_PLUGIN_WINDOW.context, cb),

  onDragState: (cb) =>
    subscribePluginWindowEvent<PluginWindowDragStatePayload>(IPC_PLUGIN_WINDOW.dragState, cb),

  onPointerVector: (cb) =>
    subscribePluginWindowEvent<PluginWindowPointerVectorPayload>(
      IPC_PLUGIN_WINDOW.pointerVector,
      cb,
    ),

  onMenuAction: (cb) =>
    subscribePluginWindowEvent<{ readonly actionId: string }>(IPC_PLUGIN_WINDOW.menuAction, cb),

  onQuitGuardState: (cb) =>
    subscribePluginWindowEvent<QuitGuardState>(IPC_PLUGIN_WINDOW.quitGuardState, cb),

  onPopoverDocument: (cb) =>
    subscribePluginWindowEvent<PluginWindowPopoverBootstrapPayload | null>(
      IPC_PLUGIN_WINDOW.popoverDocument,
      cb,
    ),

  openWindow: (payload) => invokeAction('open', payload),

  updateWindow: (payload) => invokeAction('update', payload),

  closeWindow: (payload) => invokeAction('close', payload),

  listWindows: () => invokeAction('list'),

  dockToRightSide: () => invokeAction('dock'),

  togglePin: () => invokeAction('togglePin'),

  suppressAutoPopup: () => invokeAction('suppressAutoPopup'),

  focusMainWindow: () => invokeAction('focusMainWindow'),

  beginDrag: (payload) => {
    const pointerId =
      payload && typeof payload.pointerId === 'number' && Number.isFinite(payload.pointerId)
        ? Math.trunc(payload.pointerId)
        : undefined;
    ipcRenderer.send(IPC_PLUGIN_WINDOW.dragEvent, {
      phase: 'begin',
      ...(pointerId !== undefined ? { pointerId } : {}),
    });
  },

  heartbeatDrag: () => {
    ipcRenderer.send(IPC_PLUGIN_WINDOW.dragEvent, { phase: 'heartbeat' });
  },

  endDrag: () => {
    ipcRenderer.send(IPC_PLUGIN_WINDOW.dragEvent, { phase: 'end' });
  },

  setHitTestResult: (opaque) => {
    ipcRenderer.send(IPC_PLUGIN_WINDOW.hitTest, { opaque: Boolean(opaque) });
  },

  setInteractiveRegions: (regions) =>
    invokeAction('setInteractiveRegions', {
      regions: Array.isArray(regions) ? regions : [],
    }),

  setHitBitmap: (payload) => invokeAction('setHitBitmap', payload),

  openPopover: (payload) => invokeAction('openPopover', payload),

  closePopover: () => invokeAction('closePopover'),

  setContextMenuItems: (items) =>
    invokeAction('setContextMenuItems', {
      items: Array.isArray(items) ? items.slice(0, 4) : [],
    }),

  showContextMenu: (coords) => invokeAction('showContextMenu', coords),

  subscribePointerVector: (enabled) =>
    invokeAction('subscribePointerVector', { enabled: Boolean(enabled) }),

  getPluginView: (req) => invokeAction('getView', req ?? {}),

  invokePluginAction: (req) => invokeAction('invokeAction', req),

  queryPluginData: (req) => invokeAction('queryData', req),

  requestUiNavigate: (target) => invokeAction('uiNavigate', target),

  requestComposeQuote: (text) =>
    invokeAction('composeQuote', { text: typeof text === 'string' ? text : '' }),
};

contextBridge.exposeInMainWorld('verdorPluginWindow', pluginWindowApi);
