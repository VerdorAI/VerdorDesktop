/**
 * `[Preload]` 守护进程脱敏配置摘要、Write-Only 服务商凭据托管、节点身份与诊断检查桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道路由至主进程 `config.ipc.ts`。依据 `design/0030` Write-Only
 * 安全边界：查询方法仅返回脱敏摘要与 `authHint` 掩码，写入凭据单向送往守护进程，永不落盘客户端。
 */

import type { ConfigWriteBridge } from '../../shared/contracts/apis/workspace-config';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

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
 * `[Preload]` 构造脱敏配置与诊断白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createConfigApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): ConfigPreloadApi {
  return {
    getConfigSummary: () => invoke(IPC_INVOKE.configGetSummary),
    updateSettings: (req) => invoke(IPC_INVOKE.configUpdateSettings, req),
    upsertModelProvider: (req) => invoke(IPC_INVOKE.configUpsertModelProvider, req),
    deleteModelProvider: (req) => invoke(IPC_INVOKE.configDeleteModelProvider, req),
    setProviderAuth: (req) => invoke(IPC_INVOKE.configSetProviderAuth, req),
    deleteProviderAuth: (req) => invoke(IPC_INVOKE.configDeleteProviderAuth, req),
    testProviderConnection: (req) => invoke(IPC_INVOKE.configTestProviderConnection, req),
    testCapabilityModel: (req) => invoke(IPC_INVOKE.configTestCapabilityModel, req),
    getPlatformAICapabilityStatus: () => invoke(IPC_INVOKE.configGetPlatformAICapabilityStatus),
    fetchProviderModels: (req) => invoke(IPC_INVOKE.configFetchProviderModels, req),
    listProviderPresets: () => invoke(IPC_INVOKE.configListProviderPresets),
    resolveModelMetadata: (req) => invoke(IPC_INVOKE.configResolveModelMetadata, req),
    updateHarnessConfig: (req) => invoke(IPC_INVOKE.configUpdateHarness, req),
    listHarnessAccounts: (req) => invoke(IPC_INVOKE.configListHarnessAccounts, req),
    createHarnessAccount: (req) => invoke(IPC_INVOKE.configCreateHarnessAccount, req),
    updateHarnessAccount: (req) => invoke(IPC_INVOKE.configUpdateHarnessAccount, req),
    deleteHarnessAccount: (req) => invoke(IPC_INVOKE.configDeleteHarnessAccount, req),
    setDefaultHarnessAccount: (req) => invoke(IPC_INVOKE.configSetDefaultHarnessAccount, req),
    getHarnessThirdPartyModels: (req) => invoke(IPC_INVOKE.configGetHarnessThirdPartyModels, req),
    saveHarnessThirdPartyModels: (req) => invoke(IPC_INVOKE.configSaveHarnessThirdPartyModels, req),
    searchModelCatalog: (req) => invoke(IPC_INVOKE.configSearchModelCatalog, req),
    listModelRegistryOverview: () => invoke(IPC_INVOKE.configListModelRegistryOverview),
    upsertModelCatalogBinding: (req) => invoke(IPC_INVOKE.configUpsertModelCatalogBinding, req),
    deleteModelCatalogBinding: (req) => invoke(IPC_INVOKE.configDeleteModelCatalogBinding, req),
    upsertCustomAcpProvider: (req) => invoke(IPC_INVOKE.configUpsertCustomAcpProvider, req),
    deleteCustomAcpProvider: (req) => invoke(IPC_INVOKE.configDeleteCustomAcpProvider, req),
    getIdentity: () => invoke(IPC_INVOKE.configGetIdentity),
    getDiagnostics: () => invoke(IPC_INVOKE.configGetDiagnostics),
    listMcpServers: () => invoke(IPC_INVOKE.configListMcpServers),
    upsertMcpServer: (req) => invoke(IPC_INVOKE.configUpsertMcpServer, req),
    deleteMcpServer: (req) => invoke(IPC_INVOKE.configDeleteMcpServer, req),
    setMcpServerEnabled: (req) => invoke(IPC_INVOKE.configSetMcpServerEnabled, req),
    reconnectMcpServer: (name) => invoke(IPC_INVOKE.configReconnectMcpServer, name),
    detectSystemProxy: (req) => invoke(IPC_INVOKE.configDetectSystemProxy, req),
    testNetworkProxy: (req) => invoke(IPC_INVOKE.configTestNetworkProxy, req),
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的配置与诊断桥接实现（纯 `invoke` 请求-响应）。
 */
export const configApi: ConfigPreloadApi = createConfigApi();
