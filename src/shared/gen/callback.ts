import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { BrowserServiceClient as _verdor_core_v1_BrowserServiceClient, BrowserServiceDefinition as _verdor_core_v1_BrowserServiceDefinition } from './verdor/core/v1/BrowserService';
import type { CallbackServiceClient as _verdor_core_v1_CallbackServiceClient, CallbackServiceDefinition as _verdor_core_v1_CallbackServiceDefinition } from './verdor/core/v1/CallbackService';
import type { WorkspaceServiceClient as _verdor_core_v1_WorkspaceServiceClient, WorkspaceServiceDefinition as _verdor_core_v1_WorkspaceServiceDefinition } from './verdor/core/v1/WorkspaceService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        ArtifactToolAction: EnumTypeDefinition
        ArtifactToolDetail: MessageTypeDefinition
        AutomationToolDetail: MessageTypeDefinition
        BrowserClientFrame: MessageTypeDefinition
        BrowserClientHeartbeat: MessageTypeDefinition
        BrowserClientHello: MessageTypeDefinition
        BrowserCommandRequest: MessageTypeDefinition
        BrowserCommandResponse: MessageTypeDefinition
        BrowserControlState: EnumTypeDefinition
        BrowserDaemonFrame: MessageTypeDefinition
        BrowserService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_BrowserServiceClient> & { service: _verdor_core_v1_BrowserServiceDefinition }
        BrowserTabBinding: MessageTypeDefinition
        BrowserToolAction: EnumTypeDefinition
        BrowserToolDetail: MessageTypeDefinition
        CallbackFrame: MessageTypeDefinition
        CallbackHeartbeat: MessageTypeDefinition
        CallbackService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_CallbackServiceClient> & { service: _verdor_core_v1_CallbackServiceDefinition }
        CallbackTopic: EnumTypeDefinition
        CancelBrowserCommand: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        CommentToolAction: EnumTypeDefinition
        CommentToolDetail: MessageTypeDefinition
        CommitWorkspaceChangesRequest: MessageTypeDefinition
        CommitWorkspaceChangesResponse: MessageTypeDefinition
        CompleteMentionRequest: MessageTypeDefinition
        CompleteMentionResponse: MessageTypeDefinition
        ComputerToolAction: EnumTypeDefinition
        ComputerToolDetail: MessageTypeDefinition
        CreateWorktreeRequest: MessageTypeDefinition
        CreateWorktreeResponse: MessageTypeDefinition
        DirectoryEntry: MessageTypeDefinition
        DiscardWorkspaceFilesRequest: MessageTypeDefinition
        DiscardWorkspaceFilesResponse: MessageTypeDefinition
        GetBrowserControlStatusRequest: MessageTypeDefinition
        GetBrowserControlStatusResponse: MessageTypeDefinition
        GetFileDiffContentsRequest: MessageTypeDefinition
        GetFileDiffContentsResponse: MessageTypeDefinition
        GetFileDiffRequest: MessageTypeDefinition
        GetFileDiffResponse: MessageTypeDefinition
        GetGitCommitDetailRequest: MessageTypeDefinition
        GetGitCommitDetailResponse: MessageTypeDefinition
        GetGitCommitFileDiffRequest: MessageTypeDefinition
        GetGitStatusRequest: MessageTypeDefinition
        GetGitStatusResponse: MessageTypeDefinition
        GitCommitFileChange: MessageTypeDefinition
        GitCommitSortOrder: EnumTypeDefinition
        GitCommitSummary: MessageTypeDefinition
        GitFileChange: MessageTypeDefinition
        GitRefDecoration: MessageTypeDefinition
        GitUnpushedCommit: MessageTypeDefinition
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
        ImportSkillRequest: MessageTypeDefinition
        ImportSkillResponse: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        ListCommandsRequest: MessageTypeDefinition
        ListCommandsResponse: MessageTypeDefinition
        ListDirectoryRequest: MessageTypeDefinition
        ListDirectoryResponse: MessageTypeDefinition
        ListGitCommitsRequest: MessageTypeDefinition
        ListGitCommitsResponse: MessageTypeDefinition
        ListSkillsRequest: MessageTypeDefinition
        ListSkillsResponse: MessageTypeDefinition
        ListWorktreesRequest: MessageTypeDefinition
        ListWorktreesResponse: MessageTypeDefinition
        LocalSkillCandidate: MessageTypeDefinition
        MarketplaceLiveMetrics: MessageTypeDefinition
        MentionCandidate: MessageTypeDefinition
        NativeToolDomain: EnumTypeDefinition
        NativeToolPhase: EnumTypeDefinition
        NativeToolUpdatedEvent: MessageTypeDefinition
        PluginToolAction: MessageTypeDefinition
        PluginToolActionKind: EnumTypeDefinition
        PluginToolBadge: MessageTypeDefinition
        PluginToolDetail: MessageTypeDefinition
        PluginToolField: MessageTypeDefinition
        PluginToolProgressCallback: MessageTypeDefinition
        PluginToolProgressStep: MessageTypeDefinition
        PluginToolStepStatus: EnumTypeDefinition
        PromptImageCapability: EnumTypeDefinition
        QuickShellReadToolDetail: MessageTypeDefinition
        ReadExternalFileRequest: MessageTypeDefinition
        ReadExternalFileResponse: MessageTypeDefinition
        ReadSkillContentRequest: MessageTypeDefinition
        ReadSkillContentResponse: MessageTypeDefinition
        ReadWorkspaceFileRequest: MessageTypeDefinition
        ReadWorkspaceFileResponse: MessageTypeDefinition
        RemoveWorktreeRequest: MessageTypeDefinition
        RemoveWorktreeResponse: MessageTypeDefinition
        ScanLocalSkillsRequest: MessageTypeDefinition
        ScanLocalSkillsResponse: MessageTypeDefinition
        SessionAsyncWaitSummary: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SessionEditDiffSummary: MessageTypeDefinition
        SessionForegroundPhase: EnumTypeDefinition
        SessionMetaToolDetail: MessageTypeDefinition
        SkillInfo: MessageTypeDefinition
        SkillToolDetail: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        StageWorkspaceFilesRequest: MessageTypeDefinition
        StageWorkspaceFilesResponse: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        SubscribeCallbacksRequest: MessageTypeDefinition
        SubsessionToolDetail: MessageTypeDefinition
        SuggestCommitMessageRequest: MessageTypeDefinition
        SuggestCommitMessageResponse: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        ToolEditProgressCallback: MessageTypeDefinition
        ToolInvocationMeta: MessageTypeDefinition
        ToolOrigin: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UpdateBrowserTabControlRequest: MessageTypeDefinition
        UpdateBrowserTabControlResponse: MessageTypeDefinition
        UpdateSessionSkillsRequest: MessageTypeDefinition
        UpdateSessionSkillsResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WatchWorkspaceDirsRequest: MessageTypeDefinition
        WatchWorkspaceDirsResponse: MessageTypeDefinition
        WorkspaceDiffChangedCallback: MessageTypeDefinition
        WorkspaceDiffFileUpdate: MessageTypeDefinition
        WorkspaceMountToolDetail: MessageTypeDefinition
        WorkspaceService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_WorkspaceServiceClient> & { service: _verdor_core_v1_WorkspaceServiceDefinition }
        WorktreeInfo: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
        WriteWorkspaceFileRequest: MessageTypeDefinition
        WriteWorkspaceFileResponse: MessageTypeDefinition
      }
    }
  }
}

