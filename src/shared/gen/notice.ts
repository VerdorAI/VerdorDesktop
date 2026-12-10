import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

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
        BrowserConsoleIssueInfo: MessageTypeDefinition
        BrowserControlRequest: MessageTypeDefinition
        BrowserControlResponse: MessageTypeDefinition
        BrowserCookieEntry: MessageTypeDefinition
        BrowserDispatchInputRequest: MessageTypeDefinition
        BrowserDispatchInputResponse: MessageTypeDefinition
        BrowserImportCookiesRequest: MessageTypeDefinition
        BrowserImportCookiesResponse: MessageTypeDefinition
        BrowserListTabsRequest: MessageTypeDefinition
        BrowserListTabsResponse: MessageTypeDefinition
        BrowserNavigateRequest: MessageTypeDefinition
        BrowserNavigateResponse: MessageTypeDefinition
        BrowserOpenTabRequest: MessageTypeDefinition
        BrowserOpenTabResponse: MessageTypeDefinition
        BrowserRuntimeInfo: MessageTypeDefinition
        BrowserTabInfo: MessageTypeDefinition
        BrowserWatchTabRequest: MessageTypeDefinition
        BrowserWatchTabResponse: MessageTypeDefinition
        CheckDaemonUpdateRequest: MessageTypeDefinition
        CheckDaemonUpdateResponse: MessageTypeDefinition
        CommandAckStatus: EnumTypeDefinition
        DaemonInstallKind: EnumTypeDefinition
        DaemonStatusNotice: MessageTypeDefinition
        DaemonUpdateNotice: MessageTypeDefinition
        DaemonUpdateStage: EnumTypeDefinition
        ExternalMcpServerPreview: MessageTypeDefinition
        ExternalPluginCandidate: MessageTypeDefinition
        ExternalPluginEcosystem: EnumTypeDefinition
        ExternalPluginInspection: MessageTypeDefinition
        ExternalPluginSourceKind: EnumTypeDefinition
        GetBrowserRuntimeStatusRequest: MessageTypeDefinition
        GetBrowserRuntimeStatusResponse: MessageTypeDefinition
        GetPluginViewRequest: MessageTypeDefinition
        GetPluginViewResponse: MessageTypeDefinition
        HandshakeRequest: MessageTypeDefinition
        HandshakeResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessIsolationMode: EnumTypeDefinition
        HarnessKind: EnumTypeDefinition
        ImportCompatibilityItem: MessageTypeDefinition
        ImportCompatibilityStatus: EnumTypeDefinition
        ImportEnvRequirement: MessageTypeDefinition
        ImportedPluginOrigin: MessageTypeDefinition
        InspectExternalPluginRequest: MessageTypeDefinition
        InspectExternalPluginResponse: MessageTypeDefinition
        InstallExternalPluginRequest: MessageTypeDefinition
        InstallExternalPluginResponse: MessageTypeDefinition
        InstallManagedBrowserRuntimeRequest: MessageTypeDefinition
        InstallManagedBrowserRuntimeResponse: MessageTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        InvokePluginActionRequest: MessageTypeDefinition
        InvokePluginActionResponse: MessageTypeDefinition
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
        ListPluginBoardStatusRequest: MessageTypeDefinition
        ListPluginBoardStatusResponse: MessageTypeDefinition
        ListPluginsRequest: MessageTypeDefinition
        ListPluginsResponse: MessageTypeDefinition
        NodeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NodeServiceClient> & { service: _verdor_core_v1_NodeServiceDefinition }
        NoticeFrame: MessageTypeDefinition
        NoticeHeartbeat: MessageTypeDefinition
        NoticeService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_NoticeServiceClient> & { service: _verdor_core_v1_NoticeServiceDefinition }
        PluginBoardStatusItem: MessageTypeDefinition
        PluginInfo: MessageTypeDefinition
        PluginLifecycleState: EnumTypeDefinition
        PluginLinkRuleInfo: MessageTypeDefinition
        PluginRightSideInfo: MessageTypeDefinition
        PluginRuntimeKind: EnumTypeDefinition
        PluginService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_PluginServiceClient> & { service: _verdor_core_v1_PluginServiceDefinition }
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
        ReadPluginAssetRequest: MessageTypeDefinition
        ReadPluginAssetResponse: MessageTypeDefinition
        RenderPluginTuiRequest: MessageTypeDefinition
        RenderPluginTuiResponse: MessageTypeDefinition
        ScanLocalExternalPluginsRequest: MessageTypeDefinition
        ScanLocalExternalPluginsResponse: MessageTypeDefinition
        SessionChangedNotice: MessageTypeDefinition
        SessionConfigChoice: MessageTypeDefinition
        SessionConfigOption: MessageTypeDefinition
        SetPluginTrustRequest: MessageTypeDefinition
        SetPluginTrustResponse: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        SubSessionChangedNotice: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UninstallPluginRequest: MessageTypeDefinition
        UninstallPluginResponse: MessageTypeDefinition
        UpdateDaemonRequest: MessageTypeDefinition
        UpdateDaemonResponse: MessageTypeDefinition
        UpdateImportedPluginRequest: MessageTypeDefinition
        UpdateImportedPluginResponse: MessageTypeDefinition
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

