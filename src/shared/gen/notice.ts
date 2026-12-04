import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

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
        CommandAckStatus: EnumTypeDefinition
        DaemonStatusNotice: MessageTypeDefinition
        ExternalMcpServerPreview: MessageTypeDefinition
        ExternalPluginCandidate: MessageTypeDefinition
        ExternalPluginEcosystem: EnumTypeDefinition
        ExternalPluginInspection: MessageTypeDefinition
        ExternalPluginSourceKind: EnumTypeDefinition
        GetPluginViewRequest: MessageTypeDefinition
        GetPluginViewResponse: MessageTypeDefinition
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
        ListPluginBoardStatusRequest: MessageTypeDefinition
        ListPluginBoardStatusResponse: MessageTypeDefinition
        ListPluginsRequest: MessageTypeDefinition
        ListPluginsResponse: MessageTypeDefinition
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
        SubSessionChangedNotice: MessageTypeDefinition
        TaskScope: EnumTypeDefinition
        TaskStatus: EnumTypeDefinition
        TurnStatus: EnumTypeDefinition
        UninstallPluginRequest: MessageTypeDefinition
        UninstallPluginResponse: MessageTypeDefinition
        UpdateImportedPluginRequest: MessageTypeDefinition
        UpdateImportedPluginResponse: MessageTypeDefinition
        UsageMetrics: MessageTypeDefinition
        WatchNoticesRequest: MessageTypeDefinition
        WorkspaceFsChangedNotice: MessageTypeDefinition
        WorktreeMode: EnumTypeDefinition
      }
    }
  }
}

