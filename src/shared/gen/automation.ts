import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { AutomationServiceClient as _verdor_core_v1_AutomationServiceClient, AutomationServiceDefinition as _verdor_core_v1_AutomationServiceDefinition } from './verdor/core/v1/AutomationService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        AutomationAttemptRecord: MessageTypeDefinition
        AutomationGitTriggerConfig: MessageTypeDefinition
        AutomationRunDetail: MessageTypeDefinition
        AutomationRunState: EnumTypeDefinition
        AutomationRunSummary: MessageTypeDefinition
        AutomationSchedule: MessageTypeDefinition
        AutomationScheduleInput: MessageTypeDefinition
        AutomationService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_AutomationServiceClient> & { service: _verdor_core_v1_AutomationServiceDefinition }
        AutomationSessionMode: EnumTypeDefinition
        AutomationTimeRuleConfig: MessageTypeDefinition
        AutomationTimeRuleKind: EnumTypeDefinition
        AutomationTriggerKind: EnumTypeDefinition
        AutomationWebhookTriggerConfig: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        CreateAutomationRequest: MessageTypeDefinition
        CreateAutomationResponse: MessageTypeDefinition
        DeleteAutomationRequest: MessageTypeDefinition
        DeleteAutomationResponse: MessageTypeDefinition
        GetAutomationRequest: MessageTypeDefinition
        GetAutomationResponse: MessageTypeDefinition
        GetAutomationRunRequest: MessageTypeDefinition
        GetAutomationRunResponse: MessageTypeDefinition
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
        ListAutomationRunsRequest: MessageTypeDefinition
        ListAutomationRunsResponse: MessageTypeDefinition
        ListAutomationsRequest: MessageTypeDefinition
        ListAutomationsResponse: MessageTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        PreviewAutomationScheduleRequest: MessageTypeDefinition
        PreviewAutomationScheduleResponse: MessageTypeDefinition
        PromptImageCapability: EnumTypeDefinition
        RotateAutomationWebhookSecretRequest: MessageTypeDefinition
        RotateAutomationWebhookSecretResponse: MessageTypeDefinition
        RunAutomationRequest: MessageTypeDefinition
        RunAutomationResponse: MessageTypeDefinition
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
        TurnStatus: EnumTypeDefinition
        UpdateAutomationRequest: MessageTypeDefinition
        UpdateAutomationResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

