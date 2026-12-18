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
        DaemonInstallKind: EnumTypeDefinition
        DaemonUpdateStage: EnumTypeDefinition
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
        InstallHarnessRequest: MessageTypeDefinition
        InstallHarnessResponse: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListHarnessesRequest: MessageTypeDefinition
        ListHarnessesResponse: MessageTypeDefinition
        LogoutHarnessRequest: MessageTypeDefinition
        LogoutHarnessResponse: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NodeServiceClient> & { service: _verdor_core_v1_NodeServiceDefinition }
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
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
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

