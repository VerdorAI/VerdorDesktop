// Original file: proto/verdor/core/v1/plugin.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { BrowserImportCookiesRequest as _verdor_core_v1_BrowserImportCookiesRequest, BrowserImportCookiesRequest__Output as _verdor_core_v1_BrowserImportCookiesRequest__Output } from '../../../verdor/core/v1/BrowserImportCookiesRequest';
import type { BrowserImportCookiesResponse as _verdor_core_v1_BrowserImportCookiesResponse, BrowserImportCookiesResponse__Output as _verdor_core_v1_BrowserImportCookiesResponse__Output } from '../../../verdor/core/v1/BrowserImportCookiesResponse';
import type { CheckMarketUpdatesRequest as _verdor_core_v1_CheckMarketUpdatesRequest, CheckMarketUpdatesRequest__Output as _verdor_core_v1_CheckMarketUpdatesRequest__Output } from '../../../verdor/core/v1/CheckMarketUpdatesRequest';
import type { CheckMarketUpdatesResponse as _verdor_core_v1_CheckMarketUpdatesResponse, CheckMarketUpdatesResponse__Output as _verdor_core_v1_CheckMarketUpdatesResponse__Output } from '../../../verdor/core/v1/CheckMarketUpdatesResponse';
import type { CompletePluginMentionRequest as _verdor_core_v1_CompletePluginMentionRequest, CompletePluginMentionRequest__Output as _verdor_core_v1_CompletePluginMentionRequest__Output } from '../../../verdor/core/v1/CompletePluginMentionRequest';
import type { CompletePluginMentionResponse as _verdor_core_v1_CompletePluginMentionResponse, CompletePluginMentionResponse__Output as _verdor_core_v1_CompletePluginMentionResponse__Output } from '../../../verdor/core/v1/CompletePluginMentionResponse';
import type { EvaluatePluginActivationsRequest as _verdor_core_v1_EvaluatePluginActivationsRequest, EvaluatePluginActivationsRequest__Output as _verdor_core_v1_EvaluatePluginActivationsRequest__Output } from '../../../verdor/core/v1/EvaluatePluginActivationsRequest';
import type { EvaluatePluginActivationsResponse as _verdor_core_v1_EvaluatePluginActivationsResponse, EvaluatePluginActivationsResponse__Output as _verdor_core_v1_EvaluatePluginActivationsResponse__Output } from '../../../verdor/core/v1/EvaluatePluginActivationsResponse';
import type { GetMarketItemRequest as _verdor_core_v1_GetMarketItemRequest, GetMarketItemRequest__Output as _verdor_core_v1_GetMarketItemRequest__Output } from '../../../verdor/core/v1/GetMarketItemRequest';
import type { GetMarketItemResponse as _verdor_core_v1_GetMarketItemResponse, GetMarketItemResponse__Output as _verdor_core_v1_GetMarketItemResponse__Output } from '../../../verdor/core/v1/GetMarketItemResponse';
import type { GetPluginSecretStatusRequest as _verdor_core_v1_GetPluginSecretStatusRequest, GetPluginSecretStatusRequest__Output as _verdor_core_v1_GetPluginSecretStatusRequest__Output } from '../../../verdor/core/v1/GetPluginSecretStatusRequest';
import type { GetPluginSecretStatusResponse as _verdor_core_v1_GetPluginSecretStatusResponse, GetPluginSecretStatusResponse__Output as _verdor_core_v1_GetPluginSecretStatusResponse__Output } from '../../../verdor/core/v1/GetPluginSecretStatusResponse';
import type { GetPluginViewRequest as _verdor_core_v1_GetPluginViewRequest, GetPluginViewRequest__Output as _verdor_core_v1_GetPluginViewRequest__Output } from '../../../verdor/core/v1/GetPluginViewRequest';
import type { GetPluginViewResponse as _verdor_core_v1_GetPluginViewResponse, GetPluginViewResponse__Output as _verdor_core_v1_GetPluginViewResponse__Output } from '../../../verdor/core/v1/GetPluginViewResponse';
import type { InspectExternalPluginRequest as _verdor_core_v1_InspectExternalPluginRequest, InspectExternalPluginRequest__Output as _verdor_core_v1_InspectExternalPluginRequest__Output } from '../../../verdor/core/v1/InspectExternalPluginRequest';
import type { InspectExternalPluginResponse as _verdor_core_v1_InspectExternalPluginResponse, InspectExternalPluginResponse__Output as _verdor_core_v1_InspectExternalPluginResponse__Output } from '../../../verdor/core/v1/InspectExternalPluginResponse';
import type { InspectMarketItemRequest as _verdor_core_v1_InspectMarketItemRequest, InspectMarketItemRequest__Output as _verdor_core_v1_InspectMarketItemRequest__Output } from '../../../verdor/core/v1/InspectMarketItemRequest';
import type { InspectMarketItemResponse as _verdor_core_v1_InspectMarketItemResponse, InspectMarketItemResponse__Output as _verdor_core_v1_InspectMarketItemResponse__Output } from '../../../verdor/core/v1/InspectMarketItemResponse';
import type { InstallExternalPluginRequest as _verdor_core_v1_InstallExternalPluginRequest, InstallExternalPluginRequest__Output as _verdor_core_v1_InstallExternalPluginRequest__Output } from '../../../verdor/core/v1/InstallExternalPluginRequest';
import type { InstallExternalPluginResponse as _verdor_core_v1_InstallExternalPluginResponse, InstallExternalPluginResponse__Output as _verdor_core_v1_InstallExternalPluginResponse__Output } from '../../../verdor/core/v1/InstallExternalPluginResponse';
import type { InstallMarketItemRequest as _verdor_core_v1_InstallMarketItemRequest, InstallMarketItemRequest__Output as _verdor_core_v1_InstallMarketItemRequest__Output } from '../../../verdor/core/v1/InstallMarketItemRequest';
import type { InstallMarketItemResponse as _verdor_core_v1_InstallMarketItemResponse, InstallMarketItemResponse__Output as _verdor_core_v1_InstallMarketItemResponse__Output } from '../../../verdor/core/v1/InstallMarketItemResponse';
import type { InvokePluginActionRequest as _verdor_core_v1_InvokePluginActionRequest, InvokePluginActionRequest__Output as _verdor_core_v1_InvokePluginActionRequest__Output } from '../../../verdor/core/v1/InvokePluginActionRequest';
import type { InvokePluginActionResponse as _verdor_core_v1_InvokePluginActionResponse, InvokePluginActionResponse__Output as _verdor_core_v1_InvokePluginActionResponse__Output } from '../../../verdor/core/v1/InvokePluginActionResponse';
import type { InvokePluginSlashCommandRequest as _verdor_core_v1_InvokePluginSlashCommandRequest, InvokePluginSlashCommandRequest__Output as _verdor_core_v1_InvokePluginSlashCommandRequest__Output } from '../../../verdor/core/v1/InvokePluginSlashCommandRequest';
import type { InvokePluginSlashCommandResponse as _verdor_core_v1_InvokePluginSlashCommandResponse, InvokePluginSlashCommandResponse__Output as _verdor_core_v1_InvokePluginSlashCommandResponse__Output } from '../../../verdor/core/v1/InvokePluginSlashCommandResponse';
import type { ListMarketSourcesRequest as _verdor_core_v1_ListMarketSourcesRequest, ListMarketSourcesRequest__Output as _verdor_core_v1_ListMarketSourcesRequest__Output } from '../../../verdor/core/v1/ListMarketSourcesRequest';
import type { ListMarketSourcesResponse as _verdor_core_v1_ListMarketSourcesResponse, ListMarketSourcesResponse__Output as _verdor_core_v1_ListMarketSourcesResponse__Output } from '../../../verdor/core/v1/ListMarketSourcesResponse';
import type { ListPendingPluginApprovalsRequest as _verdor_core_v1_ListPendingPluginApprovalsRequest, ListPendingPluginApprovalsRequest__Output as _verdor_core_v1_ListPendingPluginApprovalsRequest__Output } from '../../../verdor/core/v1/ListPendingPluginApprovalsRequest';
import type { ListPendingPluginApprovalsResponse as _verdor_core_v1_ListPendingPluginApprovalsResponse, ListPendingPluginApprovalsResponse__Output as _verdor_core_v1_ListPendingPluginApprovalsResponse__Output } from '../../../verdor/core/v1/ListPendingPluginApprovalsResponse';
import type { ListPluginBoardStatusRequest as _verdor_core_v1_ListPluginBoardStatusRequest, ListPluginBoardStatusRequest__Output as _verdor_core_v1_ListPluginBoardStatusRequest__Output } from '../../../verdor/core/v1/ListPluginBoardStatusRequest';
import type { ListPluginBoardStatusResponse as _verdor_core_v1_ListPluginBoardStatusResponse, ListPluginBoardStatusResponse__Output as _verdor_core_v1_ListPluginBoardStatusResponse__Output } from '../../../verdor/core/v1/ListPluginBoardStatusResponse';
import type { ListPluginSlashCommandsRequest as _verdor_core_v1_ListPluginSlashCommandsRequest, ListPluginSlashCommandsRequest__Output as _verdor_core_v1_ListPluginSlashCommandsRequest__Output } from '../../../verdor/core/v1/ListPluginSlashCommandsRequest';
import type { ListPluginSlashCommandsResponse as _verdor_core_v1_ListPluginSlashCommandsResponse, ListPluginSlashCommandsResponse__Output as _verdor_core_v1_ListPluginSlashCommandsResponse__Output } from '../../../verdor/core/v1/ListPluginSlashCommandsResponse';
import type { ListPluginsRequest as _verdor_core_v1_ListPluginsRequest, ListPluginsRequest__Output as _verdor_core_v1_ListPluginsRequest__Output } from '../../../verdor/core/v1/ListPluginsRequest';
import type { ListPluginsResponse as _verdor_core_v1_ListPluginsResponse, ListPluginsResponse__Output as _verdor_core_v1_ListPluginsResponse__Output } from '../../../verdor/core/v1/ListPluginsResponse';
import type { PreviewLinkRequest as _verdor_core_v1_PreviewLinkRequest, PreviewLinkRequest__Output as _verdor_core_v1_PreviewLinkRequest__Output } from '../../../verdor/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse as _verdor_core_v1_PreviewLinkResponse, PreviewLinkResponse__Output as _verdor_core_v1_PreviewLinkResponse__Output } from '../../../verdor/core/v1/PreviewLinkResponse';
import type { QueryPluginDataRequest as _verdor_core_v1_QueryPluginDataRequest, QueryPluginDataRequest__Output as _verdor_core_v1_QueryPluginDataRequest__Output } from '../../../verdor/core/v1/QueryPluginDataRequest';
import type { QueryPluginDataResponse as _verdor_core_v1_QueryPluginDataResponse, QueryPluginDataResponse__Output as _verdor_core_v1_QueryPluginDataResponse__Output } from '../../../verdor/core/v1/QueryPluginDataResponse';
import type { ReadPluginAssetChunkRequest as _verdor_core_v1_ReadPluginAssetChunkRequest, ReadPluginAssetChunkRequest__Output as _verdor_core_v1_ReadPluginAssetChunkRequest__Output } from '../../../verdor/core/v1/ReadPluginAssetChunkRequest';
import type { ReadPluginAssetChunkResponse as _verdor_core_v1_ReadPluginAssetChunkResponse, ReadPluginAssetChunkResponse__Output as _verdor_core_v1_ReadPluginAssetChunkResponse__Output } from '../../../verdor/core/v1/ReadPluginAssetChunkResponse';
import type { ReadPluginAssetRequest as _verdor_core_v1_ReadPluginAssetRequest, ReadPluginAssetRequest__Output as _verdor_core_v1_ReadPluginAssetRequest__Output } from '../../../verdor/core/v1/ReadPluginAssetRequest';
import type { ReadPluginAssetResponse as _verdor_core_v1_ReadPluginAssetResponse, ReadPluginAssetResponse__Output as _verdor_core_v1_ReadPluginAssetResponse__Output } from '../../../verdor/core/v1/ReadPluginAssetResponse';
import type { ReadPluginBundleFileRequest as _verdor_core_v1_ReadPluginBundleFileRequest, ReadPluginBundleFileRequest__Output as _verdor_core_v1_ReadPluginBundleFileRequest__Output } from '../../../verdor/core/v1/ReadPluginBundleFileRequest';
import type { ReadPluginBundleFileResponse as _verdor_core_v1_ReadPluginBundleFileResponse, ReadPluginBundleFileResponse__Output as _verdor_core_v1_ReadPluginBundleFileResponse__Output } from '../../../verdor/core/v1/ReadPluginBundleFileResponse';
import type { RemoveMarketSourceRequest as _verdor_core_v1_RemoveMarketSourceRequest, RemoveMarketSourceRequest__Output as _verdor_core_v1_RemoveMarketSourceRequest__Output } from '../../../verdor/core/v1/RemoveMarketSourceRequest';
import type { RemoveMarketSourceResponse as _verdor_core_v1_RemoveMarketSourceResponse, RemoveMarketSourceResponse__Output as _verdor_core_v1_RemoveMarketSourceResponse__Output } from '../../../verdor/core/v1/RemoveMarketSourceResponse';
import type { RenderPluginTuiRequest as _verdor_core_v1_RenderPluginTuiRequest, RenderPluginTuiRequest__Output as _verdor_core_v1_RenderPluginTuiRequest__Output } from '../../../verdor/core/v1/RenderPluginTuiRequest';
import type { RenderPluginTuiResponse as _verdor_core_v1_RenderPluginTuiResponse, RenderPluginTuiResponse__Output as _verdor_core_v1_RenderPluginTuiResponse__Output } from '../../../verdor/core/v1/RenderPluginTuiResponse';
import type { ReportPluginWindowStateRequest as _verdor_core_v1_ReportPluginWindowStateRequest, ReportPluginWindowStateRequest__Output as _verdor_core_v1_ReportPluginWindowStateRequest__Output } from '../../../verdor/core/v1/ReportPluginWindowStateRequest';
import type { ReportPluginWindowStateResponse as _verdor_core_v1_ReportPluginWindowStateResponse, ReportPluginWindowStateResponse__Output as _verdor_core_v1_ReportPluginWindowStateResponse__Output } from '../../../verdor/core/v1/ReportPluginWindowStateResponse';
import type { RescanMarketplaceCapabilitiesRequest as _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, RescanMarketplaceCapabilitiesRequest__Output as _verdor_core_v1_RescanMarketplaceCapabilitiesRequest__Output } from '../../../verdor/core/v1/RescanMarketplaceCapabilitiesRequest';
import type { RescanMarketplaceCapabilitiesResponse as _verdor_core_v1_RescanMarketplaceCapabilitiesResponse, RescanMarketplaceCapabilitiesResponse__Output as _verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output } from '../../../verdor/core/v1/RescanMarketplaceCapabilitiesResponse';
import type { ResolvePluginApprovalRequest as _verdor_core_v1_ResolvePluginApprovalRequest, ResolvePluginApprovalRequest__Output as _verdor_core_v1_ResolvePluginApprovalRequest__Output } from '../../../verdor/core/v1/ResolvePluginApprovalRequest';
import type { ResolvePluginApprovalResponse as _verdor_core_v1_ResolvePluginApprovalResponse, ResolvePluginApprovalResponse__Output as _verdor_core_v1_ResolvePluginApprovalResponse__Output } from '../../../verdor/core/v1/ResolvePluginApprovalResponse';
import type { ResolvePluginMentionRequest as _verdor_core_v1_ResolvePluginMentionRequest, ResolvePluginMentionRequest__Output as _verdor_core_v1_ResolvePluginMentionRequest__Output } from '../../../verdor/core/v1/ResolvePluginMentionRequest';
import type { ResolvePluginMentionResponse as _verdor_core_v1_ResolvePluginMentionResponse, ResolvePluginMentionResponse__Output as _verdor_core_v1_ResolvePluginMentionResponse__Output } from '../../../verdor/core/v1/ResolvePluginMentionResponse';
import type { ScanLocalExternalPluginsRequest as _verdor_core_v1_ScanLocalExternalPluginsRequest, ScanLocalExternalPluginsRequest__Output as _verdor_core_v1_ScanLocalExternalPluginsRequest__Output } from '../../../verdor/core/v1/ScanLocalExternalPluginsRequest';
import type { ScanLocalExternalPluginsResponse as _verdor_core_v1_ScanLocalExternalPluginsResponse, ScanLocalExternalPluginsResponse__Output as _verdor_core_v1_ScanLocalExternalPluginsResponse__Output } from '../../../verdor/core/v1/ScanLocalExternalPluginsResponse';
import type { SearchMarketRequest as _verdor_core_v1_SearchMarketRequest, SearchMarketRequest__Output as _verdor_core_v1_SearchMarketRequest__Output } from '../../../verdor/core/v1/SearchMarketRequest';
import type { SearchMarketResponse as _verdor_core_v1_SearchMarketResponse, SearchMarketResponse__Output as _verdor_core_v1_SearchMarketResponse__Output } from '../../../verdor/core/v1/SearchMarketResponse';
import type { SetExternalCapabilityDecisionRequest as _verdor_core_v1_SetExternalCapabilityDecisionRequest, SetExternalCapabilityDecisionRequest__Output as _verdor_core_v1_SetExternalCapabilityDecisionRequest__Output } from '../../../verdor/core/v1/SetExternalCapabilityDecisionRequest';
import type { SetExternalCapabilityDecisionResponse as _verdor_core_v1_SetExternalCapabilityDecisionResponse, SetExternalCapabilityDecisionResponse__Output as _verdor_core_v1_SetExternalCapabilityDecisionResponse__Output } from '../../../verdor/core/v1/SetExternalCapabilityDecisionResponse';
import type { SetPluginSecretsRequest as _verdor_core_v1_SetPluginSecretsRequest, SetPluginSecretsRequest__Output as _verdor_core_v1_SetPluginSecretsRequest__Output } from '../../../verdor/core/v1/SetPluginSecretsRequest';
import type { SetPluginSecretsResponse as _verdor_core_v1_SetPluginSecretsResponse, SetPluginSecretsResponse__Output as _verdor_core_v1_SetPluginSecretsResponse__Output } from '../../../verdor/core/v1/SetPluginSecretsResponse';
import type { SetPluginTrustRequest as _verdor_core_v1_SetPluginTrustRequest, SetPluginTrustRequest__Output as _verdor_core_v1_SetPluginTrustRequest__Output } from '../../../verdor/core/v1/SetPluginTrustRequest';
import type { SetPluginTrustResponse as _verdor_core_v1_SetPluginTrustResponse, SetPluginTrustResponse__Output as _verdor_core_v1_SetPluginTrustResponse__Output } from '../../../verdor/core/v1/SetPluginTrustResponse';
import type { SuggestPluginCommitMessageRequest as _verdor_core_v1_SuggestPluginCommitMessageRequest, SuggestPluginCommitMessageRequest__Output as _verdor_core_v1_SuggestPluginCommitMessageRequest__Output } from '../../../verdor/core/v1/SuggestPluginCommitMessageRequest';
import type { SuggestPluginCommitMessageResponse as _verdor_core_v1_SuggestPluginCommitMessageResponse, SuggestPluginCommitMessageResponse__Output as _verdor_core_v1_SuggestPluginCommitMessageResponse__Output } from '../../../verdor/core/v1/SuggestPluginCommitMessageResponse';
import type { TrackPluginBoardStatusRequest as _verdor_core_v1_TrackPluginBoardStatusRequest, TrackPluginBoardStatusRequest__Output as _verdor_core_v1_TrackPluginBoardStatusRequest__Output } from '../../../verdor/core/v1/TrackPluginBoardStatusRequest';
import type { TrackPluginBoardStatusResponse as _verdor_core_v1_TrackPluginBoardStatusResponse, TrackPluginBoardStatusResponse__Output as _verdor_core_v1_TrackPluginBoardStatusResponse__Output } from '../../../verdor/core/v1/TrackPluginBoardStatusResponse';
import type { UninstallPluginRequest as _verdor_core_v1_UninstallPluginRequest, UninstallPluginRequest__Output as _verdor_core_v1_UninstallPluginRequest__Output } from '../../../verdor/core/v1/UninstallPluginRequest';
import type { UninstallPluginResponse as _verdor_core_v1_UninstallPluginResponse, UninstallPluginResponse__Output as _verdor_core_v1_UninstallPluginResponse__Output } from '../../../verdor/core/v1/UninstallPluginResponse';
import type { UntrackPluginBoardStatusRequest as _verdor_core_v1_UntrackPluginBoardStatusRequest, UntrackPluginBoardStatusRequest__Output as _verdor_core_v1_UntrackPluginBoardStatusRequest__Output } from '../../../verdor/core/v1/UntrackPluginBoardStatusRequest';
import type { UntrackPluginBoardStatusResponse as _verdor_core_v1_UntrackPluginBoardStatusResponse, UntrackPluginBoardStatusResponse__Output as _verdor_core_v1_UntrackPluginBoardStatusResponse__Output } from '../../../verdor/core/v1/UntrackPluginBoardStatusResponse';
import type { UpdateImportedPluginRequest as _verdor_core_v1_UpdateImportedPluginRequest, UpdateImportedPluginRequest__Output as _verdor_core_v1_UpdateImportedPluginRequest__Output } from '../../../verdor/core/v1/UpdateImportedPluginRequest';
import type { UpdateImportedPluginResponse as _verdor_core_v1_UpdateImportedPluginResponse, UpdateImportedPluginResponse__Output as _verdor_core_v1_UpdateImportedPluginResponse__Output } from '../../../verdor/core/v1/UpdateImportedPluginResponse';
import type { UpsertMarketSourceRequest as _verdor_core_v1_UpsertMarketSourceRequest, UpsertMarketSourceRequest__Output as _verdor_core_v1_UpsertMarketSourceRequest__Output } from '../../../verdor/core/v1/UpsertMarketSourceRequest';
import type { UpsertMarketSourceResponse as _verdor_core_v1_UpsertMarketSourceResponse, UpsertMarketSourceResponse__Output as _verdor_core_v1_UpsertMarketSourceResponse__Output } from '../../../verdor/core/v1/UpsertMarketSourceResponse';

export interface PluginServiceClient extends grpc.Client {
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  
  CheckMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkMarketUpdates(argument: _verdor_core_v1_CheckMarketUpdatesRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckMarketUpdatesResponse__Output>): grpc.ClientUnaryCall;
  
  CompletePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  CompletePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  CompletePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  CompletePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  completePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  completePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  completePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  completePluginMention(argument: _verdor_core_v1_CompletePluginMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_CompletePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  
  EvaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  EvaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  EvaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  EvaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  evaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  evaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  evaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  evaluatePluginActivations(argument: _verdor_core_v1_EvaluatePluginActivationsRequest, callback: grpc.requestCallback<_verdor_core_v1_EvaluatePluginActivationsResponse__Output>): grpc.ClientUnaryCall;
  
  GetMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  GetMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  GetMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  GetMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  getMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  getMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  getMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  getMarketItem(argument: _verdor_core_v1_GetMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_GetMarketItemResponse__Output>): grpc.ClientUnaryCall;
  
  GetPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  getPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  getPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  getPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  getPluginSecretStatus(argument: _verdor_core_v1_GetPluginSecretStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPluginSecretStatusResponse__Output>): grpc.ClientUnaryCall;
  
  GetPluginView(argument: _verdor_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _verdor_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _verdor_core_v1_GetPluginViewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _verdor_core_v1_GetPluginViewRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _verdor_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _verdor_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _verdor_core_v1_GetPluginViewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _verdor_core_v1_GetPluginViewRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  
  InspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  inspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  inspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  inspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  inspectExternalPlugin(argument: _verdor_core_v1_InspectExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  
  InspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  inspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  inspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  inspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  inspectMarketItem(argument: _verdor_core_v1_InspectMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectMarketItemResponse__Output>): grpc.ClientUnaryCall;
  
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  
  InstallMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InstallMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InstallMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  InstallMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  installMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  installMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  installMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  installMarketItem(argument: _verdor_core_v1_InstallMarketItemRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallMarketItemResponse__Output>): grpc.ClientUnaryCall;
  
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  
  InvokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  invokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  invokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  invokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  invokePluginSlashCommand(argument: _verdor_core_v1_InvokePluginSlashCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginSlashCommandResponse__Output>): grpc.ClientUnaryCall;
  
  ListMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  ListMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  ListMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  ListMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  listMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  listMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  listMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  listMarketSources(argument: _verdor_core_v1_ListMarketSourcesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMarketSourcesResponse__Output>): grpc.ClientUnaryCall;
  
  ListPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  ListPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  ListPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  ListPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  listPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  listPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  listPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  listPendingPluginApprovals(argument: _verdor_core_v1_ListPendingPluginApprovalsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPendingPluginApprovalsResponse__Output>): grpc.ClientUnaryCall;
  
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  
  ListPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  listPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  listPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  listPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  listPluginSlashCommands(argument: _verdor_core_v1_ListPluginSlashCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginSlashCommandsResponse__Output>): grpc.ClientUnaryCall;
  
  ListPlugins(argument: _verdor_core_v1_ListPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _verdor_core_v1_ListPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _verdor_core_v1_ListPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _verdor_core_v1_ListPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _verdor_core_v1_ListPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _verdor_core_v1_ListPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _verdor_core_v1_ListPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _verdor_core_v1_ListPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  
  PreviewLink(argument: _verdor_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _verdor_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _verdor_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _verdor_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _verdor_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _verdor_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _verdor_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _verdor_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  
  QueryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  QueryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  QueryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  QueryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  queryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  queryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  queryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  queryPluginData(argument: _verdor_core_v1_QueryPluginDataRequest, callback: grpc.requestCallback<_verdor_core_v1_QueryPluginDataResponse__Output>): grpc.ClientUnaryCall;
  
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  
  ReadPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  readPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  readPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  readPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  readPluginAssetChunk(argument: _verdor_core_v1_ReadPluginAssetChunkRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetChunkResponse__Output>): grpc.ClientUnaryCall;
  
  ReadPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  readPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  readPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  readPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  readPluginBundleFile(argument: _verdor_core_v1_ReadPluginBundleFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginBundleFileResponse__Output>): grpc.ClientUnaryCall;
  
  RemoveMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  RemoveMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  RemoveMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  RemoveMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  removeMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  removeMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  removeMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  removeMarketSource(argument: _verdor_core_v1_RemoveMarketSourceRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  
  ReportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  ReportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  ReportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  ReportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  reportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  reportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  reportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  reportPluginWindowState(argument: _verdor_core_v1_ReportPluginWindowStateRequest, callback: grpc.requestCallback<_verdor_core_v1_ReportPluginWindowStateResponse__Output>): grpc.ClientUnaryCall;
  
  RescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  RescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  RescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  RescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  rescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  rescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  rescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  rescanMarketplaceCapabilities(argument: _verdor_core_v1_RescanMarketplaceCapabilitiesRequest, callback: grpc.requestCallback<_verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>): grpc.ClientUnaryCall;
  
  ResolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginApproval(argument: _verdor_core_v1_ResolvePluginApprovalRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginApprovalResponse__Output>): grpc.ClientUnaryCall;
  
  ResolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  ResolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  resolvePluginMention(argument: _verdor_core_v1_ResolvePluginMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolvePluginMentionResponse__Output>): grpc.ClientUnaryCall;
  
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  
  SearchMarket(argument: _verdor_core_v1_SearchMarketRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  SearchMarket(argument: _verdor_core_v1_SearchMarketRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  SearchMarket(argument: _verdor_core_v1_SearchMarketRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  SearchMarket(argument: _verdor_core_v1_SearchMarketRequest, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  searchMarket(argument: _verdor_core_v1_SearchMarketRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  searchMarket(argument: _verdor_core_v1_SearchMarketRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  searchMarket(argument: _verdor_core_v1_SearchMarketRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  searchMarket(argument: _verdor_core_v1_SearchMarketRequest, callback: grpc.requestCallback<_verdor_core_v1_SearchMarketResponse__Output>): grpc.ClientUnaryCall;
  
  SetExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  SetExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  SetExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  SetExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  setExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  setExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  setExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  setExternalCapabilityDecision(argument: _verdor_core_v1_SetExternalCapabilityDecisionRequest, callback: grpc.requestCallback<_verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>): grpc.ClientUnaryCall;
  
  SetPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  SetPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  SetPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  SetPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  setPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  setPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  setPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  setPluginSecrets(argument: _verdor_core_v1_SetPluginSecretsRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginSecretsResponse__Output>): grpc.ClientUnaryCall;
  
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  
  SuggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestPluginCommitMessage(argument: _verdor_core_v1_SuggestPluginCommitMessageRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestPluginCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  
  TrackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  TrackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  TrackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  TrackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  trackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  trackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  trackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  trackPluginBoardStatus(argument: _verdor_core_v1_TrackPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_TrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  
  UntrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  UntrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  UntrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  UntrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  untrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  untrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  untrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  untrackPluginBoardStatus(argument: _verdor_core_v1_UntrackPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_UntrackPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  UpsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  UpsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  UpsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  upsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  upsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  upsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  upsertMarketSource(argument: _verdor_core_v1_UpsertMarketSourceRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertMarketSourceResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface PluginServiceHandlers extends grpc.UntypedServiceImplementation {
  BrowserImportCookies: grpc.handleUnaryCall<_verdor_core_v1_BrowserImportCookiesRequest__Output, _verdor_core_v1_BrowserImportCookiesResponse>;
  
  CheckMarketUpdates: grpc.handleUnaryCall<_verdor_core_v1_CheckMarketUpdatesRequest__Output, _verdor_core_v1_CheckMarketUpdatesResponse>;
  
  CompletePluginMention: grpc.handleUnaryCall<_verdor_core_v1_CompletePluginMentionRequest__Output, _verdor_core_v1_CompletePluginMentionResponse>;
  
  EvaluatePluginActivations: grpc.handleUnaryCall<_verdor_core_v1_EvaluatePluginActivationsRequest__Output, _verdor_core_v1_EvaluatePluginActivationsResponse>;
  
  GetMarketItem: grpc.handleUnaryCall<_verdor_core_v1_GetMarketItemRequest__Output, _verdor_core_v1_GetMarketItemResponse>;
  
  GetPluginSecretStatus: grpc.handleUnaryCall<_verdor_core_v1_GetPluginSecretStatusRequest__Output, _verdor_core_v1_GetPluginSecretStatusResponse>;
  
  GetPluginView: grpc.handleUnaryCall<_verdor_core_v1_GetPluginViewRequest__Output, _verdor_core_v1_GetPluginViewResponse>;
  
  InspectExternalPlugin: grpc.handleUnaryCall<_verdor_core_v1_InspectExternalPluginRequest__Output, _verdor_core_v1_InspectExternalPluginResponse>;
  
  InspectMarketItem: grpc.handleUnaryCall<_verdor_core_v1_InspectMarketItemRequest__Output, _verdor_core_v1_InspectMarketItemResponse>;
  
  InstallExternalPlugin: grpc.handleUnaryCall<_verdor_core_v1_InstallExternalPluginRequest__Output, _verdor_core_v1_InstallExternalPluginResponse>;
  
  InstallMarketItem: grpc.handleUnaryCall<_verdor_core_v1_InstallMarketItemRequest__Output, _verdor_core_v1_InstallMarketItemResponse>;
  
  InvokePluginAction: grpc.handleUnaryCall<_verdor_core_v1_InvokePluginActionRequest__Output, _verdor_core_v1_InvokePluginActionResponse>;
  
  InvokePluginSlashCommand: grpc.handleUnaryCall<_verdor_core_v1_InvokePluginSlashCommandRequest__Output, _verdor_core_v1_InvokePluginSlashCommandResponse>;
  
  ListMarketSources: grpc.handleUnaryCall<_verdor_core_v1_ListMarketSourcesRequest__Output, _verdor_core_v1_ListMarketSourcesResponse>;
  
  ListPendingPluginApprovals: grpc.handleUnaryCall<_verdor_core_v1_ListPendingPluginApprovalsRequest__Output, _verdor_core_v1_ListPendingPluginApprovalsResponse>;
  
  ListPluginBoardStatus: grpc.handleUnaryCall<_verdor_core_v1_ListPluginBoardStatusRequest__Output, _verdor_core_v1_ListPluginBoardStatusResponse>;
  
  ListPluginSlashCommands: grpc.handleUnaryCall<_verdor_core_v1_ListPluginSlashCommandsRequest__Output, _verdor_core_v1_ListPluginSlashCommandsResponse>;
  
  ListPlugins: grpc.handleUnaryCall<_verdor_core_v1_ListPluginsRequest__Output, _verdor_core_v1_ListPluginsResponse>;
  
  PreviewLink: grpc.handleUnaryCall<_verdor_core_v1_PreviewLinkRequest__Output, _verdor_core_v1_PreviewLinkResponse>;
  
  QueryPluginData: grpc.handleUnaryCall<_verdor_core_v1_QueryPluginDataRequest__Output, _verdor_core_v1_QueryPluginDataResponse>;
  
  ReadPluginAsset: grpc.handleUnaryCall<_verdor_core_v1_ReadPluginAssetRequest__Output, _verdor_core_v1_ReadPluginAssetResponse>;
  
  ReadPluginAssetChunk: grpc.handleUnaryCall<_verdor_core_v1_ReadPluginAssetChunkRequest__Output, _verdor_core_v1_ReadPluginAssetChunkResponse>;
  
  ReadPluginBundleFile: grpc.handleUnaryCall<_verdor_core_v1_ReadPluginBundleFileRequest__Output, _verdor_core_v1_ReadPluginBundleFileResponse>;
  
  RemoveMarketSource: grpc.handleUnaryCall<_verdor_core_v1_RemoveMarketSourceRequest__Output, _verdor_core_v1_RemoveMarketSourceResponse>;
  
  RenderPluginTui: grpc.handleUnaryCall<_verdor_core_v1_RenderPluginTuiRequest__Output, _verdor_core_v1_RenderPluginTuiResponse>;
  
  ReportPluginWindowState: grpc.handleUnaryCall<_verdor_core_v1_ReportPluginWindowStateRequest__Output, _verdor_core_v1_ReportPluginWindowStateResponse>;
  
  RescanMarketplaceCapabilities: grpc.handleUnaryCall<_verdor_core_v1_RescanMarketplaceCapabilitiesRequest__Output, _verdor_core_v1_RescanMarketplaceCapabilitiesResponse>;
  
  ResolvePluginApproval: grpc.handleUnaryCall<_verdor_core_v1_ResolvePluginApprovalRequest__Output, _verdor_core_v1_ResolvePluginApprovalResponse>;
  
  ResolvePluginMention: grpc.handleUnaryCall<_verdor_core_v1_ResolvePluginMentionRequest__Output, _verdor_core_v1_ResolvePluginMentionResponse>;
  
  ScanLocalExternalPlugins: grpc.handleUnaryCall<_verdor_core_v1_ScanLocalExternalPluginsRequest__Output, _verdor_core_v1_ScanLocalExternalPluginsResponse>;
  
  SearchMarket: grpc.handleUnaryCall<_verdor_core_v1_SearchMarketRequest__Output, _verdor_core_v1_SearchMarketResponse>;
  
  SetExternalCapabilityDecision: grpc.handleUnaryCall<_verdor_core_v1_SetExternalCapabilityDecisionRequest__Output, _verdor_core_v1_SetExternalCapabilityDecisionResponse>;
  
  SetPluginSecrets: grpc.handleUnaryCall<_verdor_core_v1_SetPluginSecretsRequest__Output, _verdor_core_v1_SetPluginSecretsResponse>;
  
  SetPluginTrust: grpc.handleUnaryCall<_verdor_core_v1_SetPluginTrustRequest__Output, _verdor_core_v1_SetPluginTrustResponse>;
  
  SuggestPluginCommitMessage: grpc.handleUnaryCall<_verdor_core_v1_SuggestPluginCommitMessageRequest__Output, _verdor_core_v1_SuggestPluginCommitMessageResponse>;
  
  TrackPluginBoardStatus: grpc.handleUnaryCall<_verdor_core_v1_TrackPluginBoardStatusRequest__Output, _verdor_core_v1_TrackPluginBoardStatusResponse>;
  
  UninstallPlugin: grpc.handleUnaryCall<_verdor_core_v1_UninstallPluginRequest__Output, _verdor_core_v1_UninstallPluginResponse>;
  
  UntrackPluginBoardStatus: grpc.handleUnaryCall<_verdor_core_v1_UntrackPluginBoardStatusRequest__Output, _verdor_core_v1_UntrackPluginBoardStatusResponse>;
  
  UpdateImportedPlugin: grpc.handleUnaryCall<_verdor_core_v1_UpdateImportedPluginRequest__Output, _verdor_core_v1_UpdateImportedPluginResponse>;
  
  UpsertMarketSource: grpc.handleUnaryCall<_verdor_core_v1_UpsertMarketSourceRequest__Output, _verdor_core_v1_UpsertMarketSourceResponse>;
  
}

export interface PluginServiceDefinition extends grpc.ServiceDefinition {
  BrowserImportCookies: MethodDefinition<_verdor_core_v1_BrowserImportCookiesRequest, _verdor_core_v1_BrowserImportCookiesResponse, _verdor_core_v1_BrowserImportCookiesRequest__Output, _verdor_core_v1_BrowserImportCookiesResponse__Output>
  CheckMarketUpdates: MethodDefinition<_verdor_core_v1_CheckMarketUpdatesRequest, _verdor_core_v1_CheckMarketUpdatesResponse, _verdor_core_v1_CheckMarketUpdatesRequest__Output, _verdor_core_v1_CheckMarketUpdatesResponse__Output>
  CompletePluginMention: MethodDefinition<_verdor_core_v1_CompletePluginMentionRequest, _verdor_core_v1_CompletePluginMentionResponse, _verdor_core_v1_CompletePluginMentionRequest__Output, _verdor_core_v1_CompletePluginMentionResponse__Output>
  EvaluatePluginActivations: MethodDefinition<_verdor_core_v1_EvaluatePluginActivationsRequest, _verdor_core_v1_EvaluatePluginActivationsResponse, _verdor_core_v1_EvaluatePluginActivationsRequest__Output, _verdor_core_v1_EvaluatePluginActivationsResponse__Output>
  GetMarketItem: MethodDefinition<_verdor_core_v1_GetMarketItemRequest, _verdor_core_v1_GetMarketItemResponse, _verdor_core_v1_GetMarketItemRequest__Output, _verdor_core_v1_GetMarketItemResponse__Output>
  GetPluginSecretStatus: MethodDefinition<_verdor_core_v1_GetPluginSecretStatusRequest, _verdor_core_v1_GetPluginSecretStatusResponse, _verdor_core_v1_GetPluginSecretStatusRequest__Output, _verdor_core_v1_GetPluginSecretStatusResponse__Output>
  GetPluginView: MethodDefinition<_verdor_core_v1_GetPluginViewRequest, _verdor_core_v1_GetPluginViewResponse, _verdor_core_v1_GetPluginViewRequest__Output, _verdor_core_v1_GetPluginViewResponse__Output>
  InspectExternalPlugin: MethodDefinition<_verdor_core_v1_InspectExternalPluginRequest, _verdor_core_v1_InspectExternalPluginResponse, _verdor_core_v1_InspectExternalPluginRequest__Output, _verdor_core_v1_InspectExternalPluginResponse__Output>
  InspectMarketItem: MethodDefinition<_verdor_core_v1_InspectMarketItemRequest, _verdor_core_v1_InspectMarketItemResponse, _verdor_core_v1_InspectMarketItemRequest__Output, _verdor_core_v1_InspectMarketItemResponse__Output>
  InstallExternalPlugin: MethodDefinition<_verdor_core_v1_InstallExternalPluginRequest, _verdor_core_v1_InstallExternalPluginResponse, _verdor_core_v1_InstallExternalPluginRequest__Output, _verdor_core_v1_InstallExternalPluginResponse__Output>
  InstallMarketItem: MethodDefinition<_verdor_core_v1_InstallMarketItemRequest, _verdor_core_v1_InstallMarketItemResponse, _verdor_core_v1_InstallMarketItemRequest__Output, _verdor_core_v1_InstallMarketItemResponse__Output>
  InvokePluginAction: MethodDefinition<_verdor_core_v1_InvokePluginActionRequest, _verdor_core_v1_InvokePluginActionResponse, _verdor_core_v1_InvokePluginActionRequest__Output, _verdor_core_v1_InvokePluginActionResponse__Output>
  InvokePluginSlashCommand: MethodDefinition<_verdor_core_v1_InvokePluginSlashCommandRequest, _verdor_core_v1_InvokePluginSlashCommandResponse, _verdor_core_v1_InvokePluginSlashCommandRequest__Output, _verdor_core_v1_InvokePluginSlashCommandResponse__Output>
  ListMarketSources: MethodDefinition<_verdor_core_v1_ListMarketSourcesRequest, _verdor_core_v1_ListMarketSourcesResponse, _verdor_core_v1_ListMarketSourcesRequest__Output, _verdor_core_v1_ListMarketSourcesResponse__Output>
  ListPendingPluginApprovals: MethodDefinition<_verdor_core_v1_ListPendingPluginApprovalsRequest, _verdor_core_v1_ListPendingPluginApprovalsResponse, _verdor_core_v1_ListPendingPluginApprovalsRequest__Output, _verdor_core_v1_ListPendingPluginApprovalsResponse__Output>
  ListPluginBoardStatus: MethodDefinition<_verdor_core_v1_ListPluginBoardStatusRequest, _verdor_core_v1_ListPluginBoardStatusResponse, _verdor_core_v1_ListPluginBoardStatusRequest__Output, _verdor_core_v1_ListPluginBoardStatusResponse__Output>
  ListPluginSlashCommands: MethodDefinition<_verdor_core_v1_ListPluginSlashCommandsRequest, _verdor_core_v1_ListPluginSlashCommandsResponse, _verdor_core_v1_ListPluginSlashCommandsRequest__Output, _verdor_core_v1_ListPluginSlashCommandsResponse__Output>
  ListPlugins: MethodDefinition<_verdor_core_v1_ListPluginsRequest, _verdor_core_v1_ListPluginsResponse, _verdor_core_v1_ListPluginsRequest__Output, _verdor_core_v1_ListPluginsResponse__Output>
  PreviewLink: MethodDefinition<_verdor_core_v1_PreviewLinkRequest, _verdor_core_v1_PreviewLinkResponse, _verdor_core_v1_PreviewLinkRequest__Output, _verdor_core_v1_PreviewLinkResponse__Output>
  QueryPluginData: MethodDefinition<_verdor_core_v1_QueryPluginDataRequest, _verdor_core_v1_QueryPluginDataResponse, _verdor_core_v1_QueryPluginDataRequest__Output, _verdor_core_v1_QueryPluginDataResponse__Output>
  ReadPluginAsset: MethodDefinition<_verdor_core_v1_ReadPluginAssetRequest, _verdor_core_v1_ReadPluginAssetResponse, _verdor_core_v1_ReadPluginAssetRequest__Output, _verdor_core_v1_ReadPluginAssetResponse__Output>
  ReadPluginAssetChunk: MethodDefinition<_verdor_core_v1_ReadPluginAssetChunkRequest, _verdor_core_v1_ReadPluginAssetChunkResponse, _verdor_core_v1_ReadPluginAssetChunkRequest__Output, _verdor_core_v1_ReadPluginAssetChunkResponse__Output>
  ReadPluginBundleFile: MethodDefinition<_verdor_core_v1_ReadPluginBundleFileRequest, _verdor_core_v1_ReadPluginBundleFileResponse, _verdor_core_v1_ReadPluginBundleFileRequest__Output, _verdor_core_v1_ReadPluginBundleFileResponse__Output>
  RemoveMarketSource: MethodDefinition<_verdor_core_v1_RemoveMarketSourceRequest, _verdor_core_v1_RemoveMarketSourceResponse, _verdor_core_v1_RemoveMarketSourceRequest__Output, _verdor_core_v1_RemoveMarketSourceResponse__Output>
  RenderPluginTui: MethodDefinition<_verdor_core_v1_RenderPluginTuiRequest, _verdor_core_v1_RenderPluginTuiResponse, _verdor_core_v1_RenderPluginTuiRequest__Output, _verdor_core_v1_RenderPluginTuiResponse__Output>
  ReportPluginWindowState: MethodDefinition<_verdor_core_v1_ReportPluginWindowStateRequest, _verdor_core_v1_ReportPluginWindowStateResponse, _verdor_core_v1_ReportPluginWindowStateRequest__Output, _verdor_core_v1_ReportPluginWindowStateResponse__Output>
  RescanMarketplaceCapabilities: MethodDefinition<_verdor_core_v1_RescanMarketplaceCapabilitiesRequest, _verdor_core_v1_RescanMarketplaceCapabilitiesResponse, _verdor_core_v1_RescanMarketplaceCapabilitiesRequest__Output, _verdor_core_v1_RescanMarketplaceCapabilitiesResponse__Output>
  ResolvePluginApproval: MethodDefinition<_verdor_core_v1_ResolvePluginApprovalRequest, _verdor_core_v1_ResolvePluginApprovalResponse, _verdor_core_v1_ResolvePluginApprovalRequest__Output, _verdor_core_v1_ResolvePluginApprovalResponse__Output>
  ResolvePluginMention: MethodDefinition<_verdor_core_v1_ResolvePluginMentionRequest, _verdor_core_v1_ResolvePluginMentionResponse, _verdor_core_v1_ResolvePluginMentionRequest__Output, _verdor_core_v1_ResolvePluginMentionResponse__Output>
  ScanLocalExternalPlugins: MethodDefinition<_verdor_core_v1_ScanLocalExternalPluginsRequest, _verdor_core_v1_ScanLocalExternalPluginsResponse, _verdor_core_v1_ScanLocalExternalPluginsRequest__Output, _verdor_core_v1_ScanLocalExternalPluginsResponse__Output>
  SearchMarket: MethodDefinition<_verdor_core_v1_SearchMarketRequest, _verdor_core_v1_SearchMarketResponse, _verdor_core_v1_SearchMarketRequest__Output, _verdor_core_v1_SearchMarketResponse__Output>
  SetExternalCapabilityDecision: MethodDefinition<_verdor_core_v1_SetExternalCapabilityDecisionRequest, _verdor_core_v1_SetExternalCapabilityDecisionResponse, _verdor_core_v1_SetExternalCapabilityDecisionRequest__Output, _verdor_core_v1_SetExternalCapabilityDecisionResponse__Output>
  SetPluginSecrets: MethodDefinition<_verdor_core_v1_SetPluginSecretsRequest, _verdor_core_v1_SetPluginSecretsResponse, _verdor_core_v1_SetPluginSecretsRequest__Output, _verdor_core_v1_SetPluginSecretsResponse__Output>
  SetPluginTrust: MethodDefinition<_verdor_core_v1_SetPluginTrustRequest, _verdor_core_v1_SetPluginTrustResponse, _verdor_core_v1_SetPluginTrustRequest__Output, _verdor_core_v1_SetPluginTrustResponse__Output>
  SuggestPluginCommitMessage: MethodDefinition<_verdor_core_v1_SuggestPluginCommitMessageRequest, _verdor_core_v1_SuggestPluginCommitMessageResponse, _verdor_core_v1_SuggestPluginCommitMessageRequest__Output, _verdor_core_v1_SuggestPluginCommitMessageResponse__Output>
  TrackPluginBoardStatus: MethodDefinition<_verdor_core_v1_TrackPluginBoardStatusRequest, _verdor_core_v1_TrackPluginBoardStatusResponse, _verdor_core_v1_TrackPluginBoardStatusRequest__Output, _verdor_core_v1_TrackPluginBoardStatusResponse__Output>
  UninstallPlugin: MethodDefinition<_verdor_core_v1_UninstallPluginRequest, _verdor_core_v1_UninstallPluginResponse, _verdor_core_v1_UninstallPluginRequest__Output, _verdor_core_v1_UninstallPluginResponse__Output>
  UntrackPluginBoardStatus: MethodDefinition<_verdor_core_v1_UntrackPluginBoardStatusRequest, _verdor_core_v1_UntrackPluginBoardStatusResponse, _verdor_core_v1_UntrackPluginBoardStatusRequest__Output, _verdor_core_v1_UntrackPluginBoardStatusResponse__Output>
  UpdateImportedPlugin: MethodDefinition<_verdor_core_v1_UpdateImportedPluginRequest, _verdor_core_v1_UpdateImportedPluginResponse, _verdor_core_v1_UpdateImportedPluginRequest__Output, _verdor_core_v1_UpdateImportedPluginResponse__Output>
  UpsertMarketSource: MethodDefinition<_verdor_core_v1_UpsertMarketSourceRequest, _verdor_core_v1_UpsertMarketSourceResponse, _verdor_core_v1_UpsertMarketSourceRequest__Output, _verdor_core_v1_UpsertMarketSourceResponse__Output>
}
