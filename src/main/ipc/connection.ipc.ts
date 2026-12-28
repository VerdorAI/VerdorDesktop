/**
 * `[Main]` 连接引导、本地偏好档案持久化、系统文件选择与节点安装授权主进程 IPC 注册模块（`design/0001`、`design/0002`、`design/0046`、`design/0080`、`design/0085`）。
 *
 * @remarks
 * 负责连接配置变更、界面语言与主进程菜单热同步、以及 `NodeService` 流式安装/授权事件转发。
 */

import crypto from 'node:crypto';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { setMainLocale, tMain } from '../i18n';
import type {
  CheckHarnessCatalogUpdatesInput,
  ConnectionConfig,
  DesktopPreferences,
  InstallHarnessInput,
  InstallHarnessStreamEnvelope,
  LogoutHarnessInput,
  RemoteNodeProfile,
  StartHarnessAuthInput,
  StartHarnessAuthStreamEnvelope,
  UninstallHarnessInput,
  WarmupHarnessInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs } from './node-scope';

// ==============================
// 导出连接、偏好档案与节点服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册连接状态、本地探测、远端档案、桌面偏好、原生目录选择器与 Harness 列表 IPC 处理器。
 *
 * @remarks
 * 覆盖三类主进程本地及 `NodeService` 能力：
 * 1. **连接生命周期**：`connectionGetState`、`connectionProbeLocal`、`connectionConnect`、
 *    `connectionDisconnect`（`connectionConnect` 返回最新状态快照，失败写入 `state.error`）；
 * 2. **本地非密存储与原生对话框**：远端档案增删查（经 `DesktopStore` 剥离敏感凭据）、
 *    UI 偏好读取/增量更新，以及目录选择对话框（存在聚焦窗口时以父窗口模态弹出，否则无父窗口弹出，
 *    用户取消时返回 `null`）；
 * 3. **节点服务**：`nodeListHarnesses` 默认按 `Boolean(forceProbe)` 透传至 `manager.refreshHarnesses`。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表，供统一卸载清理使用
 */
export function registerConnectionIpc(
  manager: ConnectionManager,
  options?: {
    readonly onPreferencesUpdated?: () => void;
    readonly onLocaleChanged?: (locale: string) => void;
  },
): string[] {
  const store = manager.getStore();
  const activeInstallStreams = new Map<string, () => void>();
  const activeAuthStreams = new Map<string, () => void>();

  ipcMain.handle(IPC_INVOKE.connectionGetState, () => manager.getState());
  ipcMain.handle(IPC_INVOKE.connectionProbeLocal, () => manager.probeLocalDaemon());
  ipcMain.handle(IPC_INVOKE.connectionConnect, (_evt, config: ConnectionConfig) =>
    manager.connect(config),
  );
  ipcMain.handle(IPC_INVOKE.connectionDisconnect, () => manager.disconnect());

  // 桌面端本地 UI 偏好与远端节点地址档案（仅限非密字段）
  ipcMain.handle(IPC_INVOKE.profilesList, () => store.listProfiles());
  ipcMain.handle(
    IPC_INVOKE.profilesSave,
    (_evt, profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) => store.saveProfile(profile),
  );
  ipcMain.handle(IPC_INVOKE.profilesDelete, (_evt, id: string) => store.deleteProfile(id));
  ipcMain.handle(IPC_INVOKE.preferencesGet, () => store.loadPreferences());
  ipcMain.handle(IPC_INVOKE.preferencesUpdate, (_evt, patch: Partial<DesktopPreferences>) => {
    const updated = store.updatePreferencesAsync(patch);
    options?.onPreferencesUpdated?.();
    return updated;
  });
  ipcMain.handle(IPC_INVOKE.appGetSystemLocale, () => {
    if (typeof app?.getLocale === 'function') {
      return app.getLocale();
    }
    return '';
  });
  ipcMain.handle(IPC_INVOKE.appSetLocale, (_evt, rawLocale: string) => {
    const resolved = setMainLocale(typeof rawLocale === 'string' ? rawLocale : '');
    manager.setClientLocale(resolved);
    options?.onLocaleChanged?.(resolved);
    return resolved;
  });
  const openSinglePathDialog = async (
    properties: Array<'openDirectory' | 'createDirectory' | 'openFile'>,
  ): Promise<string | null> => {
    const focused = BrowserWindow.getFocusedWindow();
    const title = properties.includes('openDirectory')
      ? tMain('notifications:shell.selectDirectoryTitle')
      : tMain('notifications:shell.selectFileTitle');
    const dialogOpts: Electron.OpenDialogOptions = { title, properties };
    const res = focused
      ? await dialog.showOpenDialog(focused, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  };

  ipcMain.handle(IPC_INVOKE.dialogSelectDirectory, () =>
    openSinglePathDialog(['openDirectory', 'createDirectory']),
  );
  ipcMain.handle(IPC_INVOKE.dialogSelectFile, () => openSinglePathDialog(['openFile']));
  ipcMain.handle(IPC_INVOKE.windowGetFullscreen, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    return Boolean(win && !win.isDestroyed() && win.isFullScreen());
  });
  ipcMain.handle(IPC_INVOKE.windowGetMaximized, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    return Boolean(win && !win.isDestroyed() && win.isMaximized());
  });
  ipcMain.handle(IPC_INVOKE.windowMinimize, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (win && !win.isDestroyed()) {
      win.minimize();
    }
  });
  ipcMain.handle(IPC_INVOKE.windowToggleMaximize, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || win.isDestroyed()) {
      return false;
    }
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });
  ipcMain.handle(IPC_INVOKE.windowClose, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (win && !win.isDestroyed()) {
      win.close();
    }
  });

  // NodeService 能力探测、预热、托管安装与流式认证（支持 node-scope 定向路由）
  ipcMain.handle(IPC_INVOKE.nodeListHarnesses, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return manager.refreshHarnesses(Boolean(args[0]), nodeId);
  });
  ipcMain.handle(IPC_INVOKE.nodeWarmupHarness, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return manager.warmupHarness(args[0] as WarmupHarnessInput, nodeId);
  });
  ipcMain.handle(IPC_INVOKE.nodeInstallHarnessStart, (evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const req = args[0] as InstallHarnessInput;
    const clientRequestId = args[1] as string | undefined;
    const requestId = clientRequestId?.trim() || crypto.randomUUID();
    const prevCancel = activeInstallStreams.get(requestId);
    if (prevCancel) {
      activeInstallStreams.delete(requestId);
      prevCancel();
    }
    const sender = evt.sender;
    let handle: { cancel: () => void } | null = null;
    const cleanup = () => {
      activeInstallStreams.delete(requestId);
      sender.off('destroyed', onSenderDestroyed);
    };
    const onSenderDestroyed = () => {
      cleanup();
      handle?.cancel();
    };
    handle = manager.installHarnessStream(
      req,
      (partial) => {
        const envelope: InstallHarnessStreamEnvelope = { requestId, ...partial };
        if (partial.done) cleanup();
        if (!sender.isDestroyed()) {
          sender.send(IPC_EVENTS.harnessInstallFrame, envelope);
        }
      },
      nodeId,
    );
    sender.once('destroyed', onSenderDestroyed);
    activeInstallStreams.set(requestId, () => {
      cleanup();
      handle?.cancel();
    });
    return { requestId };
  });
  ipcMain.handle(IPC_INVOKE.nodeInstallHarnessCancel, (_evt, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const id = (args[0] as string | undefined)?.trim();
    if (!id) return;
    const cancel = activeInstallStreams.get(id);
    if (cancel) {
      activeInstallStreams.delete(id);
      cancel();
    }
  });
  ipcMain.handle(IPC_INVOKE.nodeUninstallHarness, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return manager.uninstallHarness(args[0] as UninstallHarnessInput, nodeId);
  });
  ipcMain.handle(IPC_INVOKE.nodeCheckHarnessCatalogUpdates, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return manager.checkHarnessCatalogUpdates(
      args[0] as CheckHarnessCatalogUpdatesInput | undefined,
      nodeId,
    );
  });
  ipcMain.handle(IPC_INVOKE.nodeStartHarnessAuthStart, (evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const req = args[0] as StartHarnessAuthInput;
    const clientRequestId = args[1] as string | undefined;
    const requestId = clientRequestId?.trim() || crypto.randomUUID();
    const prevCancel = activeAuthStreams.get(requestId);
    if (prevCancel) {
      activeAuthStreams.delete(requestId);
      prevCancel();
    }
    const sender = evt.sender;
    let handle: { cancel: () => void } | null = null;
    const cleanup = () => {
      activeAuthStreams.delete(requestId);
      sender.off('destroyed', onSenderDestroyed);
    };
    const onSenderDestroyed = () => {
      cleanup();
      handle?.cancel();
    };
    handle = manager.startHarnessAuthStream(
      req,
      (partial) => {
        const envelope: StartHarnessAuthStreamEnvelope = { requestId, ...partial };
        if (partial.done) cleanup();
        if (!sender.isDestroyed()) {
          sender.send(IPC_EVENTS.harnessAuthFrame, envelope);
        }
      },
      nodeId,
    );
    sender.once('destroyed', onSenderDestroyed);
    activeAuthStreams.set(requestId, () => {
      cleanup();
      handle?.cancel();
    });
    return { requestId };
  });
  ipcMain.handle(IPC_INVOKE.nodeStartHarnessAuthCancel, (_evt, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const id = (args[0] as string | undefined)?.trim();
    if (!id) return;
    const cancel = activeAuthStreams.get(id);
    if (cancel) {
      activeAuthStreams.delete(id);
      cancel();
    }
  });
  ipcMain.handle(IPC_INVOKE.nodeLogoutHarness, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return manager.logoutHarness(args[0] as LogoutHarnessInput, nodeId);
  });

  return [
    IPC_INVOKE.connectionGetState,
    IPC_INVOKE.connectionProbeLocal,
    IPC_INVOKE.connectionConnect,
    IPC_INVOKE.connectionDisconnect,
    IPC_INVOKE.profilesList,
    IPC_INVOKE.profilesSave,
    IPC_INVOKE.profilesDelete,
    IPC_INVOKE.preferencesGet,
    IPC_INVOKE.preferencesUpdate,
    IPC_INVOKE.appGetSystemLocale,
    IPC_INVOKE.appSetLocale,
    IPC_INVOKE.dialogSelectDirectory,
    IPC_INVOKE.dialogSelectFile,
    IPC_INVOKE.windowGetFullscreen,
    IPC_INVOKE.windowGetMaximized,
    IPC_INVOKE.windowMinimize,
    IPC_INVOKE.windowToggleMaximize,
    IPC_INVOKE.windowClose,
    IPC_INVOKE.nodeListHarnesses,
    IPC_INVOKE.nodeWarmupHarness,
    IPC_INVOKE.nodeInstallHarnessStart,
    IPC_INVOKE.nodeInstallHarnessCancel,
    IPC_INVOKE.nodeUninstallHarness,
    IPC_INVOKE.nodeCheckHarnessCatalogUpdates,
    IPC_INVOKE.nodeStartHarnessAuthStart,
    IPC_INVOKE.nodeStartHarnessAuthCancel,
    IPC_INVOKE.nodeLogoutHarness,
  ];
}
