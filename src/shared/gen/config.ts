import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { ConfigServiceClient as _verdor_core_v1_ConfigServiceClient, ConfigServiceDefinition as _verdor_core_v1_ConfigServiceDefinition } from './verdor/core/v1/ConfigService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApiKeyAuthInput: MessageTypeDefinition
        ApprovalDecisionKind: EnumTypeDefinition
        BambooCapabilitiesConfig: MessageTypeDefinition
        BrowserAllowedDomains: MessageTypeDefinition
        ClaudeModelSlotOverrides: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ComputerAllowedApps: MessageTypeDefinition
        ConfigService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_ConfigServiceClient> & { service: _verdor_core_v1_ConfigServiceDefinition }
        CreateHarnessAccountRequest: MessageTypeDefinition
        CreateHarnessAccountResponse: MessageTypeDefinition
        CustomAcpProviderSummary: MessageTypeDefinition
        CustomDiscoveryDirs: MessageTypeDefinition
        DeleteCustomAcpProviderRequest: MessageTypeDefinition
        DeleteCustomAcpProviderResponse: MessageTypeDefinition
        DeleteHarnessAccountRequest: MessageTypeDefinition
        DeleteHarnessAccountResponse: MessageTypeDefinition
        DeleteMcpServerRequest: MessageTypeDefinition
        DeleteMcpServerResponse: MessageTypeDefinition
        DeleteModelCatalogBindingRequest: MessageTypeDefinition
        DeleteModelCatalogBindingResponse: MessageTypeDefinition
        DeleteModelProviderRequest: MessageTypeDefinition
        DeleteModelProviderResponse: MessageTypeDefinition
        DeleteProviderAuthRequest: MessageTypeDefinition
        DeleteProviderAuthResponse: MessageTypeDefinition
        DetectSystemProxyRequest: MessageTypeDefinition
        DetectSystemProxyResponse: MessageTypeDefinition
        DetectedSystemProxySnapshot: MessageTypeDefinition
        DiagnosticCheck: MessageTypeDefinition
        DiagnosticLogFile: MessageTypeDefinition
        DirectAdvertiseAddrs: MessageTypeDefinition
        EcosystemDiscoveryFlags: MessageTypeDefinition
        EcosystemDiscoveryFlagsPatch: MessageTypeDefinition
        ExportDiagnosticLogsRequest: MessageTypeDefinition
        ExportDiagnosticLogsResponse: MessageTypeDefinition
        FetchProviderModelsRequest: MessageTypeDefinition
        FetchProviderModelsResponse: MessageTypeDefinition
        GetConfigSummaryRequest: MessageTypeDefinition
        GetConfigSummaryResponse: MessageTypeDefinition
        GetDiagnosticsRequest: MessageTypeDefinition
        GetDiagnosticsResponse: MessageTypeDefinition
        GetHarnessThirdPartyModelsRequest: MessageTypeDefinition
        GetHarnessThirdPartyModelsResponse: MessageTypeDefinition
        GetHubRelayStatusRequest: MessageTypeDefinition
        GetHubRelayStatusResponse: MessageTypeDefinition
        GetIdentityRequest: MessageTypeDefinition
        GetIdentityResponse: MessageTypeDefinition
        GetPlatformAICapabilityStatusRequest: MessageTypeDefinition
        GetPlatformAICapabilityStatusResponse: MessageTypeDefinition
        HarnessAccountKind: EnumTypeDefinition
        HarnessAccountSummary: MessageTypeDefinition
        HarnessAuthMethod: MessageTypeDefinition
        HarnessAuthStage: EnumTypeDefinition
        HarnessAuthState: EnumTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessCatalogTier: EnumTypeDefinition
        HarnessConfigSummary: MessageTypeDefinition
        HarnessGroup: EnumTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessInstallStage: EnumTypeDefinition
        HarnessInstallState: EnumTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        HarnessMultiAccountSupport: EnumTypeDefinition
        HarnessThirdPartyModelEntry: MessageTypeDefinition
        HarnessThirdPartyModelsConfig: MessageTypeDefinition
        HarnessThirdPartyProviderEntry: MessageTypeDefinition
        HubRelayEndpointStatus: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListHarnessAccountsRequest: MessageTypeDefinition
        ListHarnessAccountsResponse: MessageTypeDefinition
        ListMcpServersRequest: MessageTypeDefinition
        ListMcpServersResponse: MessageTypeDefinition
        ListModelRegistryOverviewRequest: MessageTypeDefinition
        ListModelRegistryOverviewResponse: MessageTypeDefinition
        ListProviderPresetsRequest: MessageTypeDefinition
        ListProviderPresetsResponse: MessageTypeDefinition
        LocalMarketProvidersPatch: MessageTypeDefinition
        LocalMarketProvidersSummary: MessageTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        MarketplaceSettingsPatch: MessageTypeDefinition
        MarketplaceSettingsSummary: MessageTypeDefinition
        McpServerSummary: MessageTypeDefinition
        McpToolSummary: MessageTypeDefinition
        ModelCatalogBinding: MessageTypeDefinition
        ModelCatalogCandidate: MessageTypeDefinition
        ModelCostConfig: MessageTypeDefinition
        ModelDefinition: MessageTypeDefinition
        ModelMetadataQuery: MessageTypeDefinition
        ModelProviderSummary: MessageTypeDefinition
        NetworkProxySettingsPatch: MessageTypeDefinition
        NetworkProxySettingsSummary: MessageTypeDefinition
        OAuthAuthInput: MessageTypeDefinition
        PlatformAIActivityEntry: MessageTypeDefinition
        PromptImageCapability: EnumTypeDefinition
        ProviderPreset: MessageTypeDefinition
        ProxyBypassList: MessageTypeDefinition
        ProxyEndpoint: MessageTypeDefinition
        ReconnectMcpServerRequest: MessageTypeDefinition
        ReconnectMcpServerResponse: MessageTypeDefinition
        ResolveModelMetadataRequest: MessageTypeDefinition
        ResolveModelMetadataResponse: MessageTypeDefinition
        ResolvedModelMetadata: MessageTypeDefinition
        SaveHarnessThirdPartyModelsRequest: MessageTypeDefinition
        SaveHarnessThirdPartyModelsResponse: MessageTypeDefinition
        SearchModelCatalogRequest: MessageTypeDefinition
        SearchModelCatalogResponse: MessageTypeDefinition
        SessionAsyncWaitSummary: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SessionEditDiffSummary: MessageTypeDefinition
        SessionForegroundPhase: EnumTypeDefinition
        SetDefaultHarnessAccountRequest: MessageTypeDefinition
        SetDefaultHarnessAccountResponse: MessageTypeDefinition
        SetHubRelayConfigRequest: MessageTypeDefinition
        SetHubRelayConfigResponse: MessageTypeDefinition
        SetMcpServerEnabledRequest: MessageTypeDefinition
        SetMcpServerEnabledResponse: MessageTypeDefinition
        SetProviderAuthRequest: MessageTypeDefinition
        SetProviderAuthResponse: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TestCapabilityModelRequest: MessageTypeDefinition
        TestCapabilityModelResponse: MessageTypeDefinition
        TestNetworkProxyRequest: MessageTypeDefinition
        TestNetworkProxyResponse: MessageTypeDefinition
        TestProviderConnectionRequest: MessageTypeDefinition
        TestProviderConnectionResponse: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UnregisteredModelEntry: MessageTypeDefinition
        UpdateHarnessAccountRequest: MessageTypeDefinition
        UpdateHarnessAccountResponse: MessageTypeDefinition
        UpdateHarnessConfigRequest: MessageTypeDefinition
        UpdateHarnessConfigResponse: MessageTypeDefinition
        UpdateSettingsRequest: MessageTypeDefinition
        UpdateSettingsResponse: MessageTypeDefinition
        UpsertCustomAcpProviderRequest: MessageTypeDefinition
        UpsertCustomAcpProviderResponse: MessageTypeDefinition
        UpsertMcpServerRequest: MessageTypeDefinition
        UpsertMcpServerResponse: MessageTypeDefinition
        UpsertModelCatalogBindingRequest: MessageTypeDefinition
        UpsertModelCatalogBindingResponse: MessageTypeDefinition
        UpsertModelProviderRequest: MessageTypeDefinition
        UpsertModelProviderResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

