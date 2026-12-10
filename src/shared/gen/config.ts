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
        BrowserRuntimeSummary: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ConfigService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_ConfigServiceClient> & { service: _verdor_core_v1_ConfigServiceDefinition }
        DeleteModelProviderRequest: MessageTypeDefinition
        DeleteModelProviderResponse: MessageTypeDefinition
        DeleteProviderAuthRequest: MessageTypeDefinition
        DeleteProviderAuthResponse: MessageTypeDefinition
        DiagnosticCheck: MessageTypeDefinition
        FetchProviderModelsRequest: MessageTypeDefinition
        FetchProviderModelsResponse: MessageTypeDefinition
        GetConfigSummaryRequest: MessageTypeDefinition
        GetConfigSummaryResponse: MessageTypeDefinition
        GetDiagnosticsRequest: MessageTypeDefinition
        GetDiagnosticsResponse: MessageTypeDefinition
        GetHubRelayStatusRequest: MessageTypeDefinition
        GetHubRelayStatusResponse: MessageTypeDefinition
        GetIdentityRequest: MessageTypeDefinition
        GetIdentityResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessConfigSummary: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        HubRelayEndpointStatus: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListMcpServersRequest: MessageTypeDefinition
        ListMcpServersResponse: MessageTypeDefinition
        ListProviderPresetsRequest: MessageTypeDefinition
        ListProviderPresetsResponse: MessageTypeDefinition
        McpServerSummary: MessageTypeDefinition
        ModelCostConfig: MessageTypeDefinition
        ModelDefinition: MessageTypeDefinition
        ModelMetadataQuery: MessageTypeDefinition
        ModelProviderSummary: MessageTypeDefinition
        OAuthAuthInput: MessageTypeDefinition
        ProviderPreset: MessageTypeDefinition
        ResolveModelMetadataRequest: MessageTypeDefinition
        ResolveModelMetadataResponse: MessageTypeDefinition
        ResolvedModelMetadata: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SetHubRelayConfigRequest: MessageTypeDefinition
        SetHubRelayConfigResponse: MessageTypeDefinition
        SetProviderAuthRequest: MessageTypeDefinition
        SetProviderAuthResponse: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TestProviderConnectionRequest: MessageTypeDefinition
        TestProviderConnectionResponse: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UpdateHarnessConfigRequest: MessageTypeDefinition
        UpdateHarnessConfigResponse: MessageTypeDefinition
        UpdateSettingsRequest: MessageTypeDefinition
        UpdateSettingsResponse: MessageTypeDefinition
        UpsertModelProviderRequest: MessageTypeDefinition
        UpsertModelProviderResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

