/**
 * `[Preload]` 守护进程脱敏配置摘要、Write-Only 服务商凭据托管、节点身份与诊断检查桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道路由至主进程 `config.ipc.ts`。依据 `design/0030` Write-Only
 * 安全边界：查询方法仅返回脱敏摘要与 `authHint` 掩码，写入凭据单向送往守护进程，永不落盘客户端。
 */

import { ipcRenderer } from 'electron';
import type { ConfigWriteBridge } from '../../shared/contracts/apis/workspace-config';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';

// ==============================
// 配置与诊断命名空间类型与实现
// ==============================

/**
 * `[Preload]` 脱敏配置摘要、Write-Only 服务商与凭据托管、Harness 配置、节点身份与诊断接口子集。
 */
export type ConfigPreloadApi = Pick<
  VerdorDesktopApi,
  'getConfigSummary' | 'resolveModelMetadata' | 'getIdentity' | 'getDiagnostics'
> &
  ConfigWriteBridge;

/**
 * `[Preload]` 挂载到 `window.verdor` 的配置与诊断桥接实现（纯 `invoke` 请求-响应）。
 */
export const configApi: ConfigPreloadApi = {
  getConfigSummary: () => ipcRenderer.invoke(IPC_INVOKE.configGetSummary),
  updateSettings: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpdateSettings, req),
  upsertModelProvider: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpsertModelProvider, req),
  deleteModelProvider: (req) => ipcRenderer.invoke(IPC_INVOKE.configDeleteModelProvider, req),
  setProviderAuth: (req) => ipcRenderer.invoke(IPC_INVOKE.configSetProviderAuth, req),
  deleteProviderAuth: (req) => ipcRenderer.invoke(IPC_INVOKE.configDeleteProviderAuth, req),
  testProviderConnection: (req) => ipcRenderer.invoke(IPC_INVOKE.configTestProviderConnection, req),
  testCapabilityModel: (req) => ipcRenderer.invoke(IPC_INVOKE.configTestCapabilityModel, req),
  getPlatformAICapabilityStatus: () =>
    ipcRenderer.invoke(IPC_INVOKE.configGetPlatformAICapabilityStatus),
  fetchProviderModels: (req) => ipcRenderer.invoke(IPC_INVOKE.configFetchProviderModels, req),
  listProviderPresets: () => ipcRenderer.invoke(IPC_INVOKE.configListProviderPresets),
  resolveModelMetadata: (req) => ipcRenderer.invoke(IPC_INVOKE.configResolveModelMetadata, req),
  updateHarnessConfig: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpdateHarness, req),
  listHarnessAccounts: (req) => ipcRenderer.invoke(IPC_INVOKE.configListHarnessAccounts, req),
  createHarnessAccount: (req) => ipcRenderer.invoke(IPC_INVOKE.configCreateHarnessAccount, req),
  updateHarnessAccount: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpdateHarnessAccount, req),
  deleteHarnessAccount: (req) => ipcRenderer.invoke(IPC_INVOKE.configDeleteHarnessAccount, req),
  setDefaultHarnessAccount: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configSetDefaultHarnessAccount, req),
  getHarnessThirdPartyModels: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configGetHarnessThirdPartyModels, req),
  saveHarnessThirdPartyModels: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configSaveHarnessThirdPartyModels, req),
  searchModelCatalog: (req) => ipcRenderer.invoke(IPC_INVOKE.configSearchModelCatalog, req),
  listModelRegistryOverview: () => ipcRenderer.invoke(IPC_INVOKE.configListModelRegistryOverview),
  upsertModelCatalogBinding: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configUpsertModelCatalogBinding, req),
  deleteModelCatalogBinding: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configDeleteModelCatalogBinding, req),
  upsertCustomAcpProvider: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configUpsertCustomAcpProvider, req),
  deleteCustomAcpProvider: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.configDeleteCustomAcpProvider, req),
  getIdentity: () => ipcRenderer.invoke(IPC_INVOKE.configGetIdentity),
  getDiagnostics: () => ipcRenderer.invoke(IPC_INVOKE.configGetDiagnostics),
  listMcpServers: () => ipcRenderer.invoke(IPC_INVOKE.configListMcpServers),
  upsertMcpServer: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpsertMcpServer, req),
  deleteMcpServer: (req) => ipcRenderer.invoke(IPC_INVOKE.configDeleteMcpServer, req),
  setMcpServerEnabled: (req) => ipcRenderer.invoke(IPC_INVOKE.configSetMcpServerEnabled, req),
  reconnectMcpServer: (name) => ipcRenderer.invoke(IPC_INVOKE.configReconnectMcpServer, name),
};
