import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { NodeServiceClient as _zephyr_core_v1_NodeServiceClient, NodeServiceDefinition as _zephyr_core_v1_NodeServiceDefinition } from './zephyr/core/v1/NodeService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  zephyr: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        HandshakeRequest: MessageTypeDefinition
        HandshakeResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListHarnessesRequest: MessageTypeDefinition
        ListHarnessesResponse: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_NodeServiceClient> & { service: _zephyr_core_v1_NodeServiceDefinition }
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

