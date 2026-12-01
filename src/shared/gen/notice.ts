import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { NoticeServiceClient as _zephyr_core_v1_NoticeServiceClient, NoticeServiceDefinition as _zephyr_core_v1_NoticeServiceDefinition } from './zephyr/core/v1/NoticeService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  zephyr: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        ApprovalPendingNotice: MessageTypeDefinition
        ApprovalResolvedNotice: MessageTypeDefinition
        BackgroundTaskNotice: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        DaemonStatusNotice: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        NoticeFrame: MessageTypeDefinition
        NoticeHeartbeat: MessageTypeDefinition
        NoticeService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_NoticeServiceClient> & { service: _zephyr_core_v1_NoticeServiceDefinition }
        SessionChangedNotice: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WatchNoticesRequest: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

