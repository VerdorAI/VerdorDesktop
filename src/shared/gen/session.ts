import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { SessionServiceClient as _verdor_core_v1_SessionServiceClient, SessionServiceDefinition as _verdor_core_v1_SessionServiceDefinition } from './verdor/core/v1/SessionService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        ApprovalRequestedEvent: MessageTypeDefinition
        ApprovalResolvedEvent: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        ContentBlock: MessageTypeDefinition
        CreateSessionRequest: MessageTypeDefinition
        CreateSessionResponse: MessageTypeDefinition
        DeleteSessionRequest: MessageTypeDefinition
        DeleteSessionResponse: MessageTypeDefinition
        FollowUpCommand: MessageTypeDefinition
        FollowUpCommittedEvent: MessageTypeDefinition
        GetSessionSnapshotRequest: MessageTypeDefinition
        GetSessionSnapshotResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        InterruptCommand: MessageTypeDefinition
        ListSessionsRequest: MessageTypeDefinition
        ListSessionsResponse: MessageTypeDefinition
        MessageRole: EnumTypeDefinition
        PendingApproval: MessageTypeDefinition
        ResolveApprovalCommand: MessageTypeDefinition
        SendSessionCommandRequest: MessageTypeDefinition
        SendSessionCommandResponse: MessageTypeDefinition
        SessionHeartbeatEvent: MessageTypeDefinition
        SessionServerFrame: MessageTypeDefinition
        SessionService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_SessionServiceClient> & { service: _verdor_core_v1_SessionServiceDefinition }
        SessionSummary: MessageTypeDefinition
        SlashCommand: MessageTypeDefinition
        SlashCommandOutputEvent: MessageTypeDefinition
        SteerCommand: MessageTypeDefinition
        SteerCommittedEvent: MessageTypeDefinition
        StoredMessage: MessageTypeDefinition
        StreamGapEvent: MessageTypeDefinition
        SubmitTurnCommand: MessageTypeDefinition
        SystemNoticeEvent: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TextContentBlock: MessageTypeDefinition
        TextDeltaEvent: MessageTypeDefinition
        ThinkingContentBlock: MessageTypeDefinition
        ThinkingDeltaEvent: MessageTypeDefinition
        ToolCallCompletedEvent: MessageTypeDefinition
        ToolCallDeltaEvent: MessageTypeDefinition
        ToolCallStartedEvent: MessageTypeDefinition
        ToolResultContentBlock: MessageTypeDefinition
        ToolUseContentBlock: MessageTypeDefinition
        TurnAbortedEvent: MessageTypeDefinition
        TurnSettledEvent: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UsageMetrics: MessageTypeDefinition
        UsageUpdatedEvent: MessageTypeDefinition
        UserTurnCommittedEvent: MessageTypeDefinition
        WatchAttachedEvent: MessageTypeDefinition
        WatchSessionRequest: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

