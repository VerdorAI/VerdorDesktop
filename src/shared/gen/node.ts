import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { NodeServiceClient as _verdor_core_v1_NodeServiceClient, NodeServiceDefinition as _verdor_core_v1_NodeServiceDefinition } from './verdor/core/v1/NodeService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        CheckDaemonUpdateRequest: MessageTypeDefinition
        CheckDaemonUpdateResponse: MessageTypeDefinition
        CheckHarnessCatalogUpdatesRequest: MessageTypeDefinition
        CheckHarnessCatalogUpdatesResponse: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        CreateDirectPairLinkRequest: MessageTypeDefinition
        CreateDirectPairLinkResponse: MessageTypeDefinition
        DaemonInstallKind: EnumTypeDefinition
        DaemonRuntimeMetrics: MessageTypeDefinition
        DaemonUpdateStage: EnumTypeDefinition
        DirectCredentialSummary: MessageTypeDefinition
        DirectEndpointInfo: MessageTypeDefinition
        GetRuntimeMonitorSnapshotRequest: MessageTypeDefinition
        GetRuntimeMonitorSnapshotResponse: MessageTypeDefinition
        GoroutineCategory: EnumTypeDefinition
        GoroutineCategoryCount: MessageTypeDefinition
        HandshakeRequest: MessageTypeDefinition
        HandshakeResponse: MessageTypeDefinition
        HarnessAccountKind: EnumTypeDefinition
        HarnessAccountSummary: MessageTypeDefinition
        HarnessAuthMethod: MessageTypeDefinition
        HarnessAuthStage: EnumTypeDefinition
        HarnessAuthState: EnumTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessCatalogTier: EnumTypeDefinition
        HarnessCatalogVersionEntry: MessageTypeDefinition
        HarnessGroup: EnumTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessInstallStage: EnumTypeDefinition
        HarnessInstallState: EnumTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        HarnessMultiAccountSupport: EnumTypeDefinition
        HarnessRuntimeInstance: MessageTypeDefinition
        HarnessRuntimeLifecycle: EnumTypeDefinition
        HarnessSessionBinding: MessageTypeDefinition
        HarnessTopologyKind: EnumTypeDefinition
        HostResourceSummary: MessageTypeDefinition
        InstallHarnessRequest: MessageTypeDefinition
        InstallHarnessResponse: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        IssueDirectCredentialRequest: MessageTypeDefinition
        IssueDirectCredentialResponse: MessageTypeDefinition
        ListDirectCredentialsRequest: MessageTypeDefinition
        ListDirectCredentialsResponse: MessageTypeDefinition
        ListHarnessesRequest: MessageTypeDefinition
        ListHarnessesResponse: MessageTypeDefinition
        LocalClientProcessSample: MessageTypeDefinition
        LogoutHarnessRequest: MessageTypeDefinition
        LogoutHarnessResponse: MessageTypeDefinition
        ManagedProcessCategory: EnumTypeDefinition
        ManagedProcessMetrics: MessageTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NodeServiceClient> & { service: _verdor_core_v1_NodeServiceDefinition }
        PromptImageCapability: EnumTypeDefinition
        RevokeDirectCredentialRequest: MessageTypeDefinition
        RevokeDirectCredentialResponse: MessageTypeDefinition
        RuntimeMonitorSnapshot: MessageTypeDefinition
        SampleLocalClientProcessesRequest: MessageTypeDefinition
        SampleLocalClientProcessesResponse: MessageTypeDefinition
        SessionAsyncWaitSummary: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SessionEditDiffSummary: MessageTypeDefinition
        SessionForegroundPhase: EnumTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        StartHarnessAuthRequest: MessageTypeDefinition
        StartHarnessAuthResponse: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UninstallHarnessRequest: MessageTypeDefinition
        UninstallHarnessResponse: MessageTypeDefinition
        UpdateDaemonRequest: MessageTypeDefinition
        UpdateDaemonResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WarmupHarnessRequest: MessageTypeDefinition
        WarmupHarnessResponse: MessageTypeDefinition
        WatchRuntimeMonitorRequest: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

