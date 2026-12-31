import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { BackgroundServiceClient as _verdor_core_v1_BackgroundServiceClient, BackgroundServiceDefinition as _verdor_core_v1_BackgroundServiceDefinition } from './verdor/core/v1/BackgroundService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        BackgroundHeartbeatEvent: MessageTypeDefinition
        BackgroundServerFrame: MessageTypeDefinition
        BackgroundService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_BackgroundServiceClient> & { service: _verdor_core_v1_BackgroundServiceDefinition }
        BackgroundTaskSummary: MessageTypeDefinition
        ClaimViewportAction: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ControlBackgroundRequest: MessageTypeDefinition
        ControlBackgroundResponse: MessageTypeDefinition
        CreateUserTerminalRequest: MessageTypeDefinition
        CreateUserTerminalResponse: MessageTypeDefinition
        DeleteBackgroundTaskHistoryRequest: MessageTypeDefinition
        DeleteBackgroundTaskHistoryResponse: MessageTypeDefinition
        GetBackgroundTaskHistoryRequest: MessageTypeDefinition
        GetBackgroundTaskHistoryResponse: MessageTypeDefinition
        GetQuickShellTranscriptRequest: MessageTypeDefinition
        GetQuickShellTranscriptResponse: MessageTypeDefinition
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
        KillTaskAction: MessageTypeDefinition
        ListBackgroundTasksRequest: MessageTypeDefinition
        ListBackgroundTasksResponse: MessageTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        PromptImageCapability: EnumTypeDefinition
        PtyOutputEvent: MessageTypeDefinition
        PtyResizedEvent: MessageTypeDefinition
        QuickShellSource: EnumTypeDefinition
        ResizePtyAction: MessageTypeDefinition
        RunQuickShellRequest: MessageTypeDefinition
        RunQuickShellResponse: MessageTypeDefinition
        SessionAsyncWaitSummary: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SessionEditDiffSummary: MessageTypeDefinition
        SessionForegroundPhase: EnumTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        TaskCapabilities: MessageTypeDefinition
        TaskCategory: EnumTypeDefinition
        TaskLogFormat: EnumTypeDefinition
        TaskScheduleMeta: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStateChangedEvent: MessageTypeDefinition
        TaskStatus: EnumTypeDefinition
        TaskTimelineEvent: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UsageMetrics: MessageTypeDefinition
        ViewportOwnerChangedEvent: MessageTypeDefinition
        WatchBackgroundRequest: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
        WritePtyInputAction: MessageTypeDefinition
      }
    }
  }
}

