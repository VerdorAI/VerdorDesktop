import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { NoticeServiceClient as _zephyr_core_v1_NoticeServiceClient, NoticeServiceDefinition as _zephyr_core_v1_NoticeServiceDefinition } from './zephyr/core/v1/NoticeService';
import type { PluginServiceClient as _zephyr_core_v1_PluginServiceClient, PluginServiceDefinition as _zephyr_core_v1_PluginServiceDefinition } from './zephyr/core/v1/PluginService';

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
        GetPluginViewRequest: MessageTypeDefinition
        GetPluginViewResponse: MessageTypeDefinition
        HarnessCapabilities: MessageTypeDefinition
        HarnessInfo: MessageTypeDefinition
        HarnessKind: EnumTypeDefinition
        InstructionSnapshotMeta: MessageTypeDefinition
        InstructionSource: EnumTypeDefinition
        InvokePluginActionRequest: MessageTypeDefinition
        InvokePluginActionResponse: MessageTypeDefinition
        LinkCard: MessageTypeDefinition
        LinkCardBadge: MessageTypeDefinition
        LinkCardField: MessageTypeDefinition
        LinkCardTemplate: EnumTypeDefinition
        LinkCardTone: EnumTypeDefinition
        ListPluginBoardStatusRequest: MessageTypeDefinition
        ListPluginBoardStatusResponse: MessageTypeDefinition
        ListPluginsRequest: MessageTypeDefinition
        ListPluginsResponse: MessageTypeDefinition
        NoticeFrame: MessageTypeDefinition
        NoticeHeartbeat: MessageTypeDefinition
        NoticeService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_NoticeServiceClient> & { service: _zephyr_core_v1_NoticeServiceDefinition }
        PluginBoardStatusItem: MessageTypeDefinition
        PluginInfo: MessageTypeDefinition
        PluginLifecycleState: EnumTypeDefinition
        PluginLinkRuleInfo: MessageTypeDefinition
        PluginRightSideInfo: MessageTypeDefinition
        PluginRuntimeKind: EnumTypeDefinition
        PluginService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_PluginServiceClient> & { service: _zephyr_core_v1_PluginServiceDefinition }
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
        ReadPluginAssetRequest: MessageTypeDefinition
        ReadPluginAssetResponse: MessageTypeDefinition
        RenderPluginTuiRequest: MessageTypeDefinition
        RenderPluginTuiResponse: MessageTypeDefinition
        SessionChangedNotice: MessageTypeDefinition
        SetPluginTrustRequest: MessageTypeDefinition
        SetPluginTrustResponse: MessageTypeDefinition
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

