import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { BackgroundServiceClient as _zephyr_core_v1_BackgroundServiceClient, BackgroundServiceDefinition as _zephyr_core_v1_BackgroundServiceDefinition } from './zephyr/core/v1/BackgroundService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  zephyr: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        BackgroundHeartbeatEvent: MessageTypeDefinition
        BackgroundServerFrame: MessageTypeDefinition
        BackgroundService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_BackgroundServiceClient> & { service: _zephyr_core_v1_BackgroundServiceDefinition }
        BackgroundTaskSummary: MessageTypeDefinition
        ClaimViewportAction: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ControlBackgroundRequest: MessageTypeDefinition
        ControlBackgroundResponse: MessageTypeDefinition
        CreateUserTerminalRequest: MessageTypeDefinition
        CreateUserTerminalResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        KillTaskAction: MessageTypeDefinition
        ListBackgroundTasksRequest: MessageTypeDefinition
        ListBackgroundTasksResponse: MessageTypeDefinition
        PtyOutputEvent: MessageTypeDefinition
        PtyResizedEvent: MessageTypeDefinition
        ResizePtyAction: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStateChangedEvent: MessageTypeDefinition
        TaskStatus: EnumTypeDefinition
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

