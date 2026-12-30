import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { UsageServiceClient as _verdor_core_v1_UsageServiceClient, UsageServiceDefinition as _verdor_core_v1_UsageServiceDefinition } from './verdor/core/v1/UsageService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ExtraUsageInfo: MessageTypeDefinition
        GetProviderUsageDetailRequest: MessageTypeDefinition
        GetProviderUsageDetailResponse: MessageTypeDefinition
        GetUsageOverviewRequest: MessageTypeDefinition
        GetUsageOverviewResponse: MessageTypeDefinition
        HarnessAccountKind: EnumTypeDefinition
        HarnessAccountSummary: MessageTypeDefinition
        HarnessAuthMethod: MessageTypeDefinition
        HarnessAuthStage: EnumTypeDefinition
        HarnessAuthState: EnumTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessCatalogTier: EnumTypeDefinition
        HarnessGroup: EnumTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessInstallStage: EnumTypeDefinition
        HarnessInstallState: EnumTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        HarnessMultiAccountSupport: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        ModelUsageRow: MessageTypeDefinition
        ProjectUsageRow: MessageTypeDefinition
        PromptImageCapability: EnumTypeDefinition
        ProviderQuotaSnapshot: MessageTypeDefinition
        QuotaFetchStatus: EnumTypeDefinition
        QuotaPacingState: EnumTypeDefinition
        QuotaSupportKind: EnumTypeDefinition
        QuotaWindow: MessageTypeDefinition
        RefreshProviderQuotaRequest: MessageTypeDefinition
        RefreshProviderQuotaResponse: MessageTypeDefinition
        SessionAsyncWaitSummary: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SessionEditDiffSummary: MessageTypeDefinition
        SessionForegroundPhase: EnumTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TopUsageSessionRow: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UsageDailyBucket: MessageTypeDefinition
        UsageLocalSummary: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        UsageService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_UsageServiceClient> & { service: _verdor_core_v1_UsageServiceDefinition }
        UsageTimeRange: EnumTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

