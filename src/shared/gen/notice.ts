import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { BrowserServiceClient as _verdor_core_v1_BrowserServiceClient, BrowserServiceDefinition as _verdor_core_v1_BrowserServiceDefinition } from './verdor/core/v1/BrowserService';
import type { NodeServiceClient as _verdor_core_v1_NodeServiceClient, NodeServiceDefinition as _verdor_core_v1_NodeServiceDefinition } from './verdor/core/v1/NodeService';
import type { NoticeServiceClient as _verdor_core_v1_NoticeServiceClient, NoticeServiceDefinition as _verdor_core_v1_NoticeServiceDefinition } from './verdor/core/v1/NoticeService';
import type { PluginServiceClient as _verdor_core_v1_PluginServiceClient, PluginServiceDefinition as _verdor_core_v1_PluginServiceDefinition } from './verdor/core/v1/PluginService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApprovalDecisionKind: EnumTypeDefinition
        ApprovalPendingNotice: MessageTypeDefinition
        ApprovalResolvedNotice: MessageTypeDefinition
        BackgroundTaskNotice: MessageTypeDefinition
        BrowserClientFrame: MessageTypeDefinition
        BrowserClientHeartbeat: MessageTypeDefinition
        BrowserClientHello: MessageTypeDefinition
        BrowserCommandRequest: MessageTypeDefinition
        BrowserCommandResponse: MessageTypeDefinition
        BrowserControlState: EnumTypeDefinition
        BrowserControlStateNotice: MessageTypeDefinition
        BrowserCookieEntry: MessageTypeDefinition
        BrowserDaemonFrame: MessageTypeDefinition
        BrowserImportCookiesRequest: MessageTypeDefinition
        BrowserImportCookiesResponse: MessageTypeDefinition
        BrowserService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_BrowserServiceClient> & { service: _verdor_core_v1_BrowserServiceDefinition }
        BrowserTabBinding: MessageTypeDefinition
        CancelBrowserCommand: MessageTypeDefinition
        CheckDaemonUpdateRequest: MessageTypeDefinition
        CheckDaemonUpdateResponse: MessageTypeDefinition
        CheckHarnessCatalogUpdatesRequest: MessageTypeDefinition
        CheckHarnessCatalogUpdatesResponse: MessageTypeDefinition
        CheckMarketUpdatesRequest: MessageTypeDefinition
        CheckMarketUpdatesResponse: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        CompletePluginMentionRequest: MessageTypeDefinition
        CompletePluginMentionResponse: MessageTypeDefinition
        ConfigChangedNotice: MessageTypeDefinition
        DaemonInstallKind: EnumTypeDefinition
        DaemonStatusNotice: MessageTypeDefinition
        DaemonUpdateNotice: MessageTypeDefinition
        DaemonUpdateStage: EnumTypeDefinition
        ExternalMcpServerPreview: MessageTypeDefinition
        ExternalPluginCandidate: MessageTypeDefinition
        ExternalPluginEcosystem: EnumTypeDefinition
        ExternalPluginInspection: MessageTypeDefinition
        ExternalPluginSourceKind: EnumTypeDefinition
        GetBrowserControlStatusRequest: MessageTypeDefinition
        GetBrowserControlStatusResponse: MessageTypeDefinition
        GetMarketItemRequest: MessageTypeDefinition
        GetMarketItemResponse: MessageTypeDefinition
        GetPluginViewRequest: MessageTypeDefinition
        GetPluginViewResponse: MessageTypeDefinition
        HandshakeRequest: MessageTypeDefinition
        HandshakeResponse: MessageTypeDefinition
        HarnessAuthMethod: MessageTypeDefinition
        HarnessAuthStage: EnumTypeDefinition
        HarnessAuthState: EnumTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessCatalogChangedNotice: MessageTypeDefinition
        HarnessCatalogTier: EnumTypeDefinition
        HarnessCatalogVersionEntry: MessageTypeDefinition
        HarnessGroup: EnumTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessInstallStage: EnumTypeDefinition
        HarnessInstallState: EnumTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        ImportCompatibilityItem: MessageTypeDefinition
        ImportCompatibilityStatus: EnumTypeDefinition
        ImportEnvRequirement: MessageTypeDefinition
        ImportedPluginOrigin: MessageTypeDefinition
        InspectExternalPluginRequest: MessageTypeDefinition
        InspectExternalPluginResponse: MessageTypeDefinition
        InspectMarketItemRequest: MessageTypeDefinition
        InspectMarketItemResponse: MessageTypeDefinition
        InstallExternalPluginRequest: MessageTypeDefinition
        InstallExternalPluginResponse: MessageTypeDefinition
        InstallHarnessRequest: MessageTypeDefinition
        InstallHarnessResponse: MessageTypeDefinition
        InstallMarketItemRequest: MessageTypeDefinition
        InstallMarketItemResponse: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        InvokePluginActionRequest: MessageTypeDefinition
        InvokePluginActionResponse: MessageTypeDefinition
        InvokePluginSlashCommandRequest: MessageTypeDefinition
        InvokePluginSlashCommandResponse: MessageTypeDefinition
        LinkCard: MessageTypeDefinition
        LinkCardAuthor: MessageTypeDefinition
        LinkCardBadge: MessageTypeDefinition
        LinkCardCanvasSlot: MessageTypeDefinition
        LinkCardDiffStats: MessageTypeDefinition
        LinkCardField: MessageTypeDefinition
        LinkCardTemplate: EnumTypeDefinition
        LinkCardTone: EnumTypeDefinition
        ListHarnessesRequest: MessageTypeDefinition
        ListHarnessesResponse: MessageTypeDefinition
        ListMarketSourcesRequest: MessageTypeDefinition
        ListMarketSourcesResponse: MessageTypeDefinition
        ListPendingPluginApprovalsRequest: MessageTypeDefinition
        ListPendingPluginApprovalsResponse: MessageTypeDefinition
        ListPluginBoardStatusRequest: MessageTypeDefinition
        ListPluginBoardStatusResponse: MessageTypeDefinition
        ListPluginSlashCommandsRequest: MessageTypeDefinition
        ListPluginSlashCommandsResponse: MessageTypeDefinition
        ListPluginsRequest: MessageTypeDefinition
        ListPluginsResponse: MessageTypeDefinition
        LogoutHarnessRequest: MessageTypeDefinition
        LogoutHarnessResponse: MessageTypeDefinition
        MarketArtifactSpec: MessageTypeDefinition
        MarketInspection: MessageTypeDefinition
        MarketListingDetail: MessageTypeDefinition
        MarketListingSummary: MessageTypeDefinition
        MarketPluginOrigin: MessageTypeDefinition
        MarketSourceInfo: MessageTypeDefinition
        MarketUpdateEntry: MessageTypeDefinition
        MarketVersionSpec: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NodeServiceClient> & { service: _verdor_core_v1_NodeServiceDefinition }
        NoticeFrame: MessageTypeDefinition
        NoticeGapEvent: MessageTypeDefinition
        NoticeHeartbeat: MessageTypeDefinition
        NoticeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NoticeServiceClient> & { service: _verdor_core_v1_NoticeServiceDefinition }
        PluginActionApprovalInfo: MessageTypeDefinition
        PluginActionApprovalNotice: MessageTypeDefinition
        PluginActionApprovalState: EnumTypeDefinition
        PluginBoardStatusItem: MessageTypeDefinition
        PluginInfo: MessageTypeDefinition
        PluginLifecycleState: EnumTypeDefinition
        PluginLinkRuleInfo: MessageTypeDefinition
        PluginMentionCandidateItem: MessageTypeDefinition
        PluginRightSideInfo: MessageTypeDefinition
        PluginRuntimeKind: EnumTypeDefinition
        PluginService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_PluginServiceClient> & { service: _verdor_core_v1_PluginServiceDefinition }
        PluginSlashCommandDescriptor: MessageTypeDefinition
        PluginSourceKind: EnumTypeDefinition
        PluginStateChangedNotice: MessageTypeDefinition
        PluginToolInfo: MessageTypeDefinition
        PluginTuiDirtyRow: MessageTypeDefinition
        PluginUiEffectNotice: MessageTypeDefinition
        PluginViewDocument: MessageTypeDefinition
        PluginViewNode: MessageTypeDefinition
        PluginViewPatch: MessageTypeDefinition
        PluginViewPatchedNotice: MessageTypeDefinition
        PreviewLinkRequest: MessageTypeDefinition
        PreviewLinkResponse: MessageTypeDefinition
        PreviewLinkSource: EnumTypeDefinition
        ProjectTopologyChangedNotice: MessageTypeDefinition
        QuotaThresholdNotice: MessageTypeDefinition
        ReadPluginAssetRequest: MessageTypeDefinition
        ReadPluginAssetResponse: MessageTypeDefinition
        RemoveMarketSourceRequest: MessageTypeDefinition
        RemoveMarketSourceResponse: MessageTypeDefinition
        RenderPluginTuiRequest: MessageTypeDefinition
        RenderPluginTuiResponse: MessageTypeDefinition
        RepoDescriptionNotice: MessageTypeDefinition
        RepoLibraryChangedNotice: MessageTypeDefinition
        RepoRenameProposalNotice: MessageTypeDefinition
        ResolvePluginApprovalRequest: MessageTypeDefinition
        ResolvePluginApprovalResponse: MessageTypeDefinition
        ResolvePluginMentionRequest: MessageTypeDefinition
        ResolvePluginMentionResponse: MessageTypeDefinition
        ScanLocalExternalPluginsRequest: MessageTypeDefinition
        ScanLocalExternalPluginsResponse: MessageTypeDefinition
        SearchMarketRequest: MessageTypeDefinition
        SearchMarketResponse: MessageTypeDefinition
        SessionChangedNotice: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SessionControlMode: EnumTypeDefinition
        SetPluginTrustRequest: MessageTypeDefinition
        SetPluginTrustResponse: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        StartHarnessAuthRequest: MessageTypeDefinition
        StartHarnessAuthResponse: MessageTypeDefinition
        SteerCapability: EnumTypeDefinition
        StreamRecoveryInfo: MessageTypeDefinition
        SubSessionChangedNotice: MessageTypeDefinition
        SuggestPluginCommitMessageRequest: MessageTypeDefinition
        SuggestPluginCommitMessageResponse: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UninstallHarnessRequest: MessageTypeDefinition
        UninstallHarnessResponse: MessageTypeDefinition
        UninstallPluginRequest: MessageTypeDefinition
        UninstallPluginResponse: MessageTypeDefinition
        UpdateBrowserTabControlRequest: MessageTypeDefinition
        UpdateBrowserTabControlResponse: MessageTypeDefinition
        UpdateDaemonRequest: MessageTypeDefinition
        UpdateDaemonResponse: MessageTypeDefinition
        UpdateImportedPluginRequest: MessageTypeDefinition
        UpdateImportedPluginResponse: MessageTypeDefinition
        UpsertMarketSourceRequest: MessageTypeDefinition
        UpsertMarketSourceResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WarmupHarnessRequest: MessageTypeDefinition
        WarmupHarnessResponse: MessageTypeDefinition
        WatchNoticesRequest: MessageTypeDefinition
        WorkspaceFsChangedNotice: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

