import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { PluginServiceClient as _verdor_core_v1_PluginServiceClient, PluginServiceDefinition as _verdor_core_v1_PluginServiceDefinition } from './verdor/core/v1/PluginService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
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
        ExternalMcpServerPreview: MessageTypeDefinition
        ExternalPluginCandidate: MessageTypeDefinition
        ExternalPluginEcosystem: EnumTypeDefinition
        ExternalPluginInspection: MessageTypeDefinition
        ExternalPluginSourceKind: EnumTypeDefinition
        GetBrowserRuntimeStatusRequest: MessageTypeDefinition
        GetBrowserRuntimeStatusResponse: MessageTypeDefinition
        GetPluginViewRequest: MessageTypeDefinition
        GetPluginViewResponse: MessageTypeDefinition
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
        PluginBoardStatusItem: MessageTypeDefinition
        PluginInfo: MessageTypeDefinition
        PluginLifecycleState: EnumTypeDefinition
        PluginLinkRuleInfo: MessageTypeDefinition
        PluginRightSideInfo: MessageTypeDefinition
        PluginRuntimeKind: EnumTypeDefinition
        PluginService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_PluginServiceClient> & { service: _verdor_core_v1_PluginServiceDefinition }
        PluginSourceKind: EnumTypeDefinition
        PluginToolInfo: MessageTypeDefinition
        PluginTuiDirtyRow: MessageTypeDefinition
        PluginViewDocument: MessageTypeDefinition
        PluginViewNode: MessageTypeDefinition
        PluginViewPatch: MessageTypeDefinition
        PreviewLinkRequest: MessageTypeDefinition
        PreviewLinkResponse: MessageTypeDefinition
        PreviewLinkSource: EnumTypeDefinition
        ReadPluginAssetRequest: MessageTypeDefinition
        ReadPluginAssetResponse: MessageTypeDefinition
        RenderPluginTuiRequest: MessageTypeDefinition
        RenderPluginTuiResponse: MessageTypeDefinition
        ScanLocalExternalPluginsRequest: MessageTypeDefinition
        ScanLocalExternalPluginsResponse: MessageTypeDefinition
        SetPluginTrustRequest: MessageTypeDefinition
        SetPluginTrustResponse: MessageTypeDefinition
        UninstallPluginRequest: MessageTypeDefinition
        UninstallPluginResponse: MessageTypeDefinition
        UpdateImportedPluginRequest: MessageTypeDefinition
        UpdateImportedPluginResponse: MessageTypeDefinition
      }
    }
  }
}

