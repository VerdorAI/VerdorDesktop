import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { ProjectServiceClient as _verdor_core_v1_ProjectServiceClient, ProjectServiceDefinition as _verdor_core_v1_ProjectServiceDefinition } from './verdor/core/v1/ProjectService';
import type { SessionServiceClient as _verdor_core_v1_SessionServiceClient, SessionServiceDefinition as _verdor_core_v1_SessionServiceDefinition } from './verdor/core/v1/SessionService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        AddWorkspaceToSessionRequest: MessageTypeDefinition
        AddWorkspaceToSessionResponse: MessageTypeDefinition
        ApplyRepoNameRequest: MessageTypeDefinition
        ApplyRepoNameResponse: MessageTypeDefinition
        ApprovalDecisionKind: EnumTypeDefinition
        ApprovalRequestedEvent: MessageTypeDefinition
        ApprovalResolvedEvent: MessageTypeDefinition
        AttachProjectMountRequest: MessageTypeDefinition
        AttachProjectMountResponse: MessageTypeDefinition
        AttachmentContentBlock: MessageTypeDefinition
        AttachmentKind: EnumTypeDefinition
        AvailableCommandsUpdatedEvent: MessageTypeDefinition
        BootstrapAuthRequiredEvent: MessageTypeDefinition
        BootstrapReadyEvent: MessageTypeDefinition
        BootstrapStepEvent: MessageTypeDefinition
        BootstrapStepStatus: EnumTypeDefinition
        CancelSubagentCommand: MessageTypeDefinition
        CheckpointFileChange: MessageTypeDefinition
        ClearQueueCommand: MessageTypeDefinition
        ClearSessionRecapRequest: MessageTypeDefinition
        ClearSessionRecapResponse: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        CompactionUpdatedEvent: MessageTypeDefinition
        ConfigOptionsUpdatedEvent: MessageTypeDefinition
        ContentBlock: MessageTypeDefinition
        ContextWindowMetrics: MessageTypeDefinition
        CreateProjectRequest: MessageTypeDefinition
        CreateProjectResponse: MessageTypeDefinition
        CreateSessionRequest: MessageTypeDefinition
        CreateSessionResponse: MessageTypeDefinition
        CreateSessionStreamFrame: MessageTypeDefinition
        DeleteProjectRequest: MessageTypeDefinition
        DeleteProjectResponse: MessageTypeDefinition
        DeleteSessionRequest: MessageTypeDefinition
        DeleteSessionResponse: MessageTypeDefinition
        DeleteTagDefinitionRequest: MessageTypeDefinition
        DeleteTagDefinitionResponse: MessageTypeDefinition
        DeleteWorkspacePresetRequest: MessageTypeDefinition
        DeleteWorkspacePresetResponse: MessageTypeDefinition
        DetachProjectMountRequest: MessageTypeDefinition
        DetachProjectMountResponse: MessageTypeDefinition
        ExternalSubagentSnapshot: MessageTypeDefinition
        FollowUpCommand: MessageTypeDefinition
        FollowUpCommittedEvent: MessageTypeDefinition
        ForkSessionRequest: MessageTypeDefinition
        ForkSessionResponse: MessageTypeDefinition
        GetProjectRequest: MessageTypeDefinition
        GetProjectResponse: MessageTypeDefinition
        GetSessionSnapshotRequest: MessageTypeDefinition
        GetSessionSnapshotResponse: MessageTypeDefinition
        GetTurnCheckpointDiffRequest: MessageTypeDefinition
        GetTurnCheckpointDiffResponse: MessageTypeDefinition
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
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        InterruptCommand: MessageTypeDefinition
        ListProjectsRequest: MessageTypeDefinition
        ListProjectsResponse: MessageTypeDefinition
        ListRegisteredReposRequest: MessageTypeDefinition
        ListRegisteredReposResponse: MessageTypeDefinition
        ListSessionForkPointsRequest: MessageTypeDefinition
        ListSessionForkPointsResponse: MessageTypeDefinition
        ListSessionMessagesRequest: MessageTypeDefinition
        ListSessionMessagesResponse: MessageTypeDefinition
        ListSessionsRequest: MessageTypeDefinition
        ListSessionsResponse: MessageTypeDefinition
        ListTagDefinitionsRequest: MessageTypeDefinition
        ListTagDefinitionsResponse: MessageTypeDefinition
        ListTurnCheckpointsRequest: MessageTypeDefinition
        ListTurnCheckpointsResponse: MessageTypeDefinition
        ListWorkspacePresetsRequest: MessageTypeDefinition
        ListWorkspacePresetsResponse: MessageTypeDefinition
        MessageRole: EnumTypeDefinition
        PathTranslateDirection: EnumTypeDefinition
        PendingApproval: MessageTypeDefinition
        ProjectMount: MessageTypeDefinition
        ProjectService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_ProjectServiceClient> & { service: _verdor_core_v1_ProjectServiceDefinition }
        ProjectSummary: MessageTypeDefinition
        QueueUpdatedEvent: MessageTypeDefinition
        RedoSessionRequest: MessageTypeDefinition
        RedoSessionResponse: MessageTypeDefinition
        RegisterRepoRequest: MessageTypeDefinition
        RegisterRepoResponse: MessageTypeDefinition
        RegisteredRepo: MessageTypeDefinition
        RequestedModel: MessageTypeDefinition
        ResolveApprovalCommand: MessageTypeDefinition
        RollbackMode: EnumTypeDefinition
        RollbackSessionRequest: MessageTypeDefinition
        RollbackSessionResponse: MessageTypeDefinition
        SaveWorkspacePresetRequest: MessageTypeDefinition
        SaveWorkspacePresetResponse: MessageTypeDefinition
        SendSessionCommandRequest: MessageTypeDefinition
        SendSessionCommandResponse: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionForkPoint: MessageTypeDefinition
        SessionHeartbeatEvent: MessageTypeDefinition
        SessionRecap: MessageTypeDefinition
        SessionRedoneEvent: MessageTypeDefinition
        SessionRolledBackEvent: MessageTypeDefinition
        SessionServerFrame: MessageTypeDefinition
        SessionService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_SessionServiceClient> & { service: _verdor_core_v1_SessionServiceDefinition }
        SessionSummary: MessageTypeDefinition
        SessionTagBinding: MessageTypeDefinition
        SessionTagDefinition: MessageTypeDefinition
        SetSessionConfigOptionCommand: MessageTypeDefinition
        SlashCommand: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        SlashCommandOutputEvent: MessageTypeDefinition
        SteerCommand: MessageTypeDefinition
        SteerCommittedEvent: MessageTypeDefinition
        StoredMessage: MessageTypeDefinition
        StreamGapEvent: MessageTypeDefinition
        SubagentMessageEvent: MessageTypeDefinition
        SubagentUpdatedEvent: MessageTypeDefinition
        SubmitTurnCommand: MessageTypeDefinition
        SuggestRepoNameRequest: MessageTypeDefinition
        SuggestRepoNameResponse: MessageTypeDefinition
        SwitchMountWorktreeRequest: MessageTypeDefinition
        SwitchMountWorktreeResponse: MessageTypeDefinition
        SystemNoticeEvent: MessageTypeDefinition
        TagOrigin: EnumTypeDefinition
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
        TranslateProjectPathsRequest: MessageTypeDefinition
        TranslateProjectPathsResponse: MessageTypeDefinition
        TranslatedPathEntry: MessageTypeDefinition
        TurnAbortedEvent: MessageTypeDefinition
        TurnAttachment: MessageTypeDefinition
        TurnCheckpointSummary: MessageTypeDefinition
        TurnSettledEvent: MessageTypeDefinition
        TurnStatus: EnumTypeDefinition
        UnregisterRepoRequest: MessageTypeDefinition
        UnregisterRepoResponse: MessageTypeDefinition
        UpdateRegisteredRepoRequest: MessageTypeDefinition
        UpdateRegisteredRepoResponse: MessageTypeDefinition
        UpdateSessionMetadataRequest: MessageTypeDefinition
        UpdateSessionMetadataResponse: MessageTypeDefinition
        UpsertTagDefinitionRequest: MessageTypeDefinition
        UpsertTagDefinitionResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        UsageUpdatedEvent: MessageTypeDefinition
        UserTurnCommittedEvent: MessageTypeDefinition
        WatchAttachedEvent: MessageTypeDefinition
        WatchSessionRequest: MessageTypeDefinition
        WorkspacePreset: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

