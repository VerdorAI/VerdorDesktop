/**
 * `[Main]` 脱敏配置摘要、Write-Only 凭据、多账号模型目录与网络代理诊断（`ConfigService`）主进程 IPC 注册模块（`design/0030`、`design/0068`、`design/0069`、`design/0089`、`design/0092`）。
 *
 * @remarks
 * 严格遵循 Write-Only 安全边界与多设备作用域路由，绝不向渲染进程回传任何明文 API 密钥。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  CreateHarnessAccountInput,
  DeleteCustomAcpProviderInput,
  DeleteHarnessAccountInput,
  DeleteMcpServerInput,
  DeleteModelCatalogBindingInput,
  DeleteModelProviderInput,
  DeleteProviderAuthInput,
  DetectSystemProxyInput,
  FetchProviderModelsInput,
  GetHarnessThirdPartyModelsInput,
  ListHarnessAccountsInput,
  ResolveModelMetadataInput,
  SaveHarnessThirdPartyModelsInput,
  SearchModelCatalogInput,
  SetDefaultHarnessAccountInput,
  SetMcpServerEnabledInput,
  SetProviderAuthInput,
  TestCapabilityModelInput,
  TestNetworkProxyInput,
  TestProviderConnectionInput,
  UpdateHarnessAccountInput,
  UpdateHarnessConfigInput,
  UpdateSettingsInput,
  UpsertCustomAcpProviderInput,
  UpsertMcpServerInput,
  UpsertModelCatalogBindingInput,
  UpsertModelProviderInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出 Write-Only 配置服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册严格遵守 Write-Only 安全边界的 `ConfigService` IPC 处理器（支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerConfigIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (bridge: ReturnType<ConnectionManager['getBridge']>, args: unknown[]) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args);
    });
  };

  handleScoped(IPC_INVOKE.configGetSummary, (bridge) => bridge.getConfigSummary());
  handleScoped(IPC_INVOKE.configUpdateSettings, (bridge, [req]) =>
    bridge.updateSettings(req as UpdateSettingsInput),
  );
  handleScoped(IPC_INVOKE.configUpsertModelProvider, (bridge, [req]) =>
    bridge.upsertModelProvider(req as UpsertModelProviderInput),
  );
  handleScoped(IPC_INVOKE.configDeleteModelProvider, (bridge, [req]) =>
    bridge.deleteModelProvider(req as DeleteModelProviderInput),
  );
  handleScoped(IPC_INVOKE.configSetProviderAuth, (bridge, [req]) =>
    bridge.setProviderAuth(req as SetProviderAuthInput),
  );
  handleScoped(IPC_INVOKE.configDeleteProviderAuth, (bridge, [req]) =>
    bridge.deleteProviderAuth(req as DeleteProviderAuthInput),
  );
  handleScoped(IPC_INVOKE.configTestProviderConnection, (bridge, [req]) =>
    bridge.testProviderConnection(req as TestProviderConnectionInput),
  );
  handleScoped(IPC_INVOKE.configTestCapabilityModel, (bridge, [req]) =>
    bridge.testCapabilityModel(req as TestCapabilityModelInput | undefined),
  );
  handleScoped(IPC_INVOKE.configGetPlatformAICapabilityStatus, (bridge) =>
    bridge.getPlatformAICapabilityStatus(),
  );
  handleScoped(IPC_INVOKE.configFetchProviderModels, (bridge, [req]) =>
    bridge.fetchProviderModels(req as FetchProviderModelsInput),
  );
  handleScoped(IPC_INVOKE.configListProviderPresets, (bridge) => bridge.listProviderPresets());
  handleScoped(IPC_INVOKE.configResolveModelMetadata, (bridge, [req]) =>
    bridge.resolveModelMetadata(req as ResolveModelMetadataInput),
  );
  handleScoped(IPC_INVOKE.configUpdateHarness, (bridge, [req]) =>
    bridge.updateHarnessConfig(req as UpdateHarnessConfigInput),
  );
  handleScoped(IPC_INVOKE.configListHarnessAccounts, (bridge, [req]) =>
    bridge.listHarnessAccounts(req as ListHarnessAccountsInput),
  );
  handleScoped(IPC_INVOKE.configCreateHarnessAccount, (bridge, [req]) =>
    bridge.createHarnessAccount(req as CreateHarnessAccountInput),
  );
  handleScoped(IPC_INVOKE.configUpdateHarnessAccount, (bridge, [req]) =>
    bridge.updateHarnessAccount(req as UpdateHarnessAccountInput),
  );
  handleScoped(IPC_INVOKE.configDeleteHarnessAccount, (bridge, [req]) =>
    bridge.deleteHarnessAccount(req as DeleteHarnessAccountInput),
  );
  handleScoped(IPC_INVOKE.configSetDefaultHarnessAccount, (bridge, [req]) =>
    bridge.setDefaultHarnessAccount(req as SetDefaultHarnessAccountInput),
  );
  handleScoped(IPC_INVOKE.configGetHarnessThirdPartyModels, (bridge, [req]) =>
    bridge.getHarnessThirdPartyModels(req as GetHarnessThirdPartyModelsInput),
  );
  handleScoped(IPC_INVOKE.configSaveHarnessThirdPartyModels, (bridge, [req]) =>
    bridge.saveHarnessThirdPartyModels(req as SaveHarnessThirdPartyModelsInput),
  );
  handleScoped(IPC_INVOKE.configSearchModelCatalog, (bridge, [req]) =>
    bridge.searchModelCatalog(req as SearchModelCatalogInput),
  );
  handleScoped(IPC_INVOKE.configListModelRegistryOverview, (bridge) =>
    bridge.listModelRegistryOverview(),
  );
  handleScoped(IPC_INVOKE.configUpsertModelCatalogBinding, (bridge, [req]) =>
    bridge.upsertModelCatalogBinding(req as UpsertModelCatalogBindingInput),
  );
  handleScoped(IPC_INVOKE.configDeleteModelCatalogBinding, (bridge, [req]) =>
    bridge.deleteModelCatalogBinding(req as DeleteModelCatalogBindingInput),
  );
  handleScoped(IPC_INVOKE.configUpsertCustomAcpProvider, (bridge, [req]) =>
    bridge.upsertCustomAcpProvider(req as UpsertCustomAcpProviderInput),
  );
  handleScoped(IPC_INVOKE.configDeleteCustomAcpProvider, (bridge, [req]) =>
    bridge.deleteCustomAcpProvider(req as DeleteCustomAcpProviderInput),
  );
  handleScoped(IPC_INVOKE.configGetIdentity, (bridge) => bridge.getIdentity());
  handleScoped(IPC_INVOKE.configGetDiagnostics, (bridge) => bridge.getDiagnostics());
  handleScoped(IPC_INVOKE.configListMcpServers, (bridge) => bridge.listMcpServers());
  handleScoped(IPC_INVOKE.configUpsertMcpServer, (bridge, [req]) =>
    bridge.upsertMcpServer(req as UpsertMcpServerInput),
  );
  handleScoped(IPC_INVOKE.configDeleteMcpServer, (bridge, [req]) =>
    bridge.deleteMcpServer(req as DeleteMcpServerInput),
  );
  handleScoped(IPC_INVOKE.configSetMcpServerEnabled, (bridge, [req]) =>
    bridge.setMcpServerEnabled(req as SetMcpServerEnabledInput),
  );
  handleScoped(IPC_INVOKE.configReconnectMcpServer, (bridge, [name]) =>
    bridge.reconnectMcpServer(name as string),
  );
  handleScoped(IPC_INVOKE.configDetectSystemProxy, (bridge, [req]) =>
    bridge.detectSystemProxy(req as DetectSystemProxyInput | undefined),
  );
  handleScoped(IPC_INVOKE.configTestNetworkProxy, (bridge, [req]) =>
    bridge.testNetworkProxy(req as TestNetworkProxyInput | undefined),
  );

  return [
    IPC_INVOKE.configGetSummary,
    IPC_INVOKE.configUpdateSettings,
    IPC_INVOKE.configUpsertModelProvider,
    IPC_INVOKE.configDeleteModelProvider,
    IPC_INVOKE.configSetProviderAuth,
    IPC_INVOKE.configDeleteProviderAuth,
    IPC_INVOKE.configTestProviderConnection,
    IPC_INVOKE.configTestCapabilityModel,
    IPC_INVOKE.configGetPlatformAICapabilityStatus,
    IPC_INVOKE.configFetchProviderModels,
    IPC_INVOKE.configListProviderPresets,
    IPC_INVOKE.configResolveModelMetadata,
    IPC_INVOKE.configUpdateHarness,
    IPC_INVOKE.configListHarnessAccounts,
    IPC_INVOKE.configCreateHarnessAccount,
    IPC_INVOKE.configUpdateHarnessAccount,
    IPC_INVOKE.configDeleteHarnessAccount,
    IPC_INVOKE.configSetDefaultHarnessAccount,
    IPC_INVOKE.configGetHarnessThirdPartyModels,
    IPC_INVOKE.configSaveHarnessThirdPartyModels,
    IPC_INVOKE.configSearchModelCatalog,
    IPC_INVOKE.configListModelRegistryOverview,
    IPC_INVOKE.configUpsertModelCatalogBinding,
    IPC_INVOKE.configDeleteModelCatalogBinding,
    IPC_INVOKE.configUpsertCustomAcpProvider,
    IPC_INVOKE.configDeleteCustomAcpProvider,
    IPC_INVOKE.configGetIdentity,
    IPC_INVOKE.configGetDiagnostics,
    IPC_INVOKE.configListMcpServers,
    IPC_INVOKE.configUpsertMcpServer,
    IPC_INVOKE.configDeleteMcpServer,
    IPC_INVOKE.configSetMcpServerEnabled,
    IPC_INVOKE.configReconnectMcpServer,
    IPC_INVOKE.configDetectSystemProxy,
    IPC_INVOKE.configTestNetworkProxy,
  ];
}
