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

// ==============================
// 导出 Write-Only 配置服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册严格遵守 Write-Only 安全边界的 `ConfigService` IPC 处理器。
 *
 * @remarks
 * 安全边界（`design/0030`）：
 * - 查询通道（`getConfigSummary`、`resolveModelMetadata`、`listProviderPresets`、`getIdentity`、
 *   `getDiagnostics`）仅返回 VerdorDaemon 脱敏后的摘要与 `authHint` 掩码，**永不向渲染进程返回明文密钥**；
 * - Write-Only 写入与探活通道（`setProviderAuth`、`testProviderConnection`、`fetchProviderModels` 等）
 *   仅将渲染层瞬态输入单向透传至受保护 gRPC 通道，主进程绝不持久化至本地存储、绝不记入日志。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerConfigIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.configGetSummary, () => bridge.getConfigSummary());
  ipcMain.handle(IPC_INVOKE.configUpdateSettings, (_evt, req: UpdateSettingsInput) =>
    bridge.updateSettings(req),
  );
  ipcMain.handle(IPC_INVOKE.configUpsertModelProvider, (_evt, req: UpsertModelProviderInput) =>
    bridge.upsertModelProvider(req),
  );
  ipcMain.handle(IPC_INVOKE.configDeleteModelProvider, (_evt, req: DeleteModelProviderInput) =>
    bridge.deleteModelProvider(req),
  );
  ipcMain.handle(IPC_INVOKE.configSetProviderAuth, (_evt, req: SetProviderAuthInput) =>
    bridge.setProviderAuth(req),
  );
  ipcMain.handle(IPC_INVOKE.configDeleteProviderAuth, (_evt, req: DeleteProviderAuthInput) =>
    bridge.deleteProviderAuth(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configTestProviderConnection,
    (_evt, req: TestProviderConnectionInput) => bridge.testProviderConnection(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configTestCapabilityModel,
    (_evt, req?: TestCapabilityModelInput) => bridge.testCapabilityModel(req),
  );
  ipcMain.handle(IPC_INVOKE.configGetPlatformAICapabilityStatus, () =>
    bridge.getPlatformAICapabilityStatus(),
  );
  ipcMain.handle(IPC_INVOKE.configFetchProviderModels, (_evt, req: FetchProviderModelsInput) =>
    bridge.fetchProviderModels(req),
  );
  ipcMain.handle(IPC_INVOKE.configListProviderPresets, () => bridge.listProviderPresets());
  ipcMain.handle(IPC_INVOKE.configResolveModelMetadata, (_evt, req: ResolveModelMetadataInput) =>
    bridge.resolveModelMetadata(req),
  );
  ipcMain.handle(IPC_INVOKE.configUpdateHarness, (_evt, req: UpdateHarnessConfigInput) =>
    bridge.updateHarnessConfig(req),
  );
  ipcMain.handle(IPC_INVOKE.configListHarnessAccounts, (_evt, req: ListHarnessAccountsInput) =>
    bridge.listHarnessAccounts(req),
  );
  ipcMain.handle(IPC_INVOKE.configCreateHarnessAccount, (_evt, req: CreateHarnessAccountInput) =>
    bridge.createHarnessAccount(req),
  );
  ipcMain.handle(IPC_INVOKE.configUpdateHarnessAccount, (_evt, req: UpdateHarnessAccountInput) =>
    bridge.updateHarnessAccount(req),
  );
  ipcMain.handle(IPC_INVOKE.configDeleteHarnessAccount, (_evt, req: DeleteHarnessAccountInput) =>
    bridge.deleteHarnessAccount(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configSetDefaultHarnessAccount,
    (_evt, req: SetDefaultHarnessAccountInput) => bridge.setDefaultHarnessAccount(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configGetHarnessThirdPartyModels,
    (_evt, req: GetHarnessThirdPartyModelsInput) => bridge.getHarnessThirdPartyModels(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configSaveHarnessThirdPartyModels,
    (_evt, req: SaveHarnessThirdPartyModelsInput) => bridge.saveHarnessThirdPartyModels(req),
  );
  ipcMain.handle(IPC_INVOKE.configSearchModelCatalog, (_evt, req: SearchModelCatalogInput) =>
    bridge.searchModelCatalog(req),
  );
  ipcMain.handle(IPC_INVOKE.configListModelRegistryOverview, () =>
    bridge.listModelRegistryOverview(),
  );
  ipcMain.handle(
    IPC_INVOKE.configUpsertModelCatalogBinding,
    (_evt, req: UpsertModelCatalogBindingInput) => bridge.upsertModelCatalogBinding(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configDeleteModelCatalogBinding,
    (_evt, req: DeleteModelCatalogBindingInput) => bridge.deleteModelCatalogBinding(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configUpsertCustomAcpProvider,
    (_evt, req: UpsertCustomAcpProviderInput) => bridge.upsertCustomAcpProvider(req),
  );
  ipcMain.handle(
    IPC_INVOKE.configDeleteCustomAcpProvider,
    (_evt, req: DeleteCustomAcpProviderInput) => bridge.deleteCustomAcpProvider(req),
  );
  ipcMain.handle(IPC_INVOKE.configGetIdentity, () => bridge.getIdentity());
  ipcMain.handle(IPC_INVOKE.configGetDiagnostics, () => bridge.getDiagnostics());
  ipcMain.handle(IPC_INVOKE.configListMcpServers, () => bridge.listMcpServers());
  ipcMain.handle(IPC_INVOKE.configUpsertMcpServer, (_evt, req: UpsertMcpServerInput) =>
    bridge.upsertMcpServer(req),
  );
  ipcMain.handle(IPC_INVOKE.configDeleteMcpServer, (_evt, req: DeleteMcpServerInput) =>
    bridge.deleteMcpServer(req),
  );
  ipcMain.handle(IPC_INVOKE.configSetMcpServerEnabled, (_evt, req: SetMcpServerEnabledInput) =>
    bridge.setMcpServerEnabled(req),
  );
  ipcMain.handle(IPC_INVOKE.configReconnectMcpServer, (_evt, name: string) =>
    bridge.reconnectMcpServer(name),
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
  ];
}
