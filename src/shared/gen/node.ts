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
        CommandAckStatus: EnumTypeDefinition
        DaemonInstallKind: EnumTypeDefinition
        DaemonUpdateStage: EnumTypeDefinition
        HandshakeRequest: MessageTypeDefinition
        HandshakeResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListHarnessesRequest: MessageTypeDefinition
        ListHarnessesResponse: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NodeServiceClient> & { service: _verdor_core_v1_NodeServiceDefinition }
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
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

