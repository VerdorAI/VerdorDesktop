import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  ConnectionConfig,
  DesktopPreferences,
  RemoteNodeProfile,
  WarmupHarnessInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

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
export function registerConnectionIpc(manager: ConnectionManager): string[] {
  const store = manager.getStore();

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
  ipcMain.handle(IPC_INVOKE.preferencesUpdate, (_evt, patch: Partial<DesktopPreferences>) =>
    store.updatePreferences(patch),
  );
  const openSinglePathDialog = async (
    properties: Array<'openDirectory' | 'createDirectory' | 'openFile'>,
  ): Promise<string | null> => {
    const focused = BrowserWindow.getFocusedWindow();
    const res = focused
      ? await dialog.showOpenDialog(focused, { properties })
      : await dialog.showOpenDialog({ properties });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  };

  ipcMain.handle(IPC_INVOKE.dialogSelectDirectory, () =>
    openSinglePathDialog(['openDirectory', 'createDirectory']),
  );
  ipcMain.handle(IPC_INVOKE.dialogSelectFile, () => openSinglePathDialog(['openFile']));

  // NodeService 能力探测与建会前预热
  ipcMain.handle(IPC_INVOKE.nodeListHarnesses, (_evt, forceProbe?: boolean) =>
    manager.refreshHarnesses(Boolean(forceProbe)),
  );
  ipcMain.handle(IPC_INVOKE.nodeWarmupHarness, (_evt, req: WarmupHarnessInput) =>
    manager.warmupHarness(req),
  );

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
    IPC_INVOKE.dialogSelectDirectory,
    IPC_INVOKE.dialogSelectFile,
    IPC_INVOKE.nodeListHarnesses,
    IPC_INVOKE.nodeWarmupHarness,
  ];
}
