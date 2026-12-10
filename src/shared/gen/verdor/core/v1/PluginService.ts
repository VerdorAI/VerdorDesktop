// Original file: proto/verdor/core/v1/plugin.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { BrowserControlRequest as _verdor_core_v1_BrowserControlRequest, BrowserControlRequest__Output as _verdor_core_v1_BrowserControlRequest__Output } from '../../../verdor/core/v1/BrowserControlRequest';
import type { BrowserControlResponse as _verdor_core_v1_BrowserControlResponse, BrowserControlResponse__Output as _verdor_core_v1_BrowserControlResponse__Output } from '../../../verdor/core/v1/BrowserControlResponse';
import type { BrowserDispatchInputRequest as _verdor_core_v1_BrowserDispatchInputRequest, BrowserDispatchInputRequest__Output as _verdor_core_v1_BrowserDispatchInputRequest__Output } from '../../../verdor/core/v1/BrowserDispatchInputRequest';
import type { BrowserDispatchInputResponse as _verdor_core_v1_BrowserDispatchInputResponse, BrowserDispatchInputResponse__Output as _verdor_core_v1_BrowserDispatchInputResponse__Output } from '../../../verdor/core/v1/BrowserDispatchInputResponse';
import type { BrowserImportCookiesRequest as _verdor_core_v1_BrowserImportCookiesRequest, BrowserImportCookiesRequest__Output as _verdor_core_v1_BrowserImportCookiesRequest__Output } from '../../../verdor/core/v1/BrowserImportCookiesRequest';
import type { BrowserImportCookiesResponse as _verdor_core_v1_BrowserImportCookiesResponse, BrowserImportCookiesResponse__Output as _verdor_core_v1_BrowserImportCookiesResponse__Output } from '../../../verdor/core/v1/BrowserImportCookiesResponse';
import type { BrowserListTabsRequest as _verdor_core_v1_BrowserListTabsRequest, BrowserListTabsRequest__Output as _verdor_core_v1_BrowserListTabsRequest__Output } from '../../../verdor/core/v1/BrowserListTabsRequest';
import type { BrowserListTabsResponse as _verdor_core_v1_BrowserListTabsResponse, BrowserListTabsResponse__Output as _verdor_core_v1_BrowserListTabsResponse__Output } from '../../../verdor/core/v1/BrowserListTabsResponse';
import type { BrowserNavigateRequest as _verdor_core_v1_BrowserNavigateRequest, BrowserNavigateRequest__Output as _verdor_core_v1_BrowserNavigateRequest__Output } from '../../../verdor/core/v1/BrowserNavigateRequest';
import type { BrowserNavigateResponse as _verdor_core_v1_BrowserNavigateResponse, BrowserNavigateResponse__Output as _verdor_core_v1_BrowserNavigateResponse__Output } from '../../../verdor/core/v1/BrowserNavigateResponse';
import type { BrowserOpenTabRequest as _verdor_core_v1_BrowserOpenTabRequest, BrowserOpenTabRequest__Output as _verdor_core_v1_BrowserOpenTabRequest__Output } from '../../../verdor/core/v1/BrowserOpenTabRequest';
import type { BrowserOpenTabResponse as _verdor_core_v1_BrowserOpenTabResponse, BrowserOpenTabResponse__Output as _verdor_core_v1_BrowserOpenTabResponse__Output } from '../../../verdor/core/v1/BrowserOpenTabResponse';
import type { BrowserWatchTabRequest as _verdor_core_v1_BrowserWatchTabRequest, BrowserWatchTabRequest__Output as _verdor_core_v1_BrowserWatchTabRequest__Output } from '../../../verdor/core/v1/BrowserWatchTabRequest';
import type { BrowserWatchTabResponse as _verdor_core_v1_BrowserWatchTabResponse, BrowserWatchTabResponse__Output as _verdor_core_v1_BrowserWatchTabResponse__Output } from '../../../verdor/core/v1/BrowserWatchTabResponse';
import type { GetBrowserRuntimeStatusRequest as _verdor_core_v1_GetBrowserRuntimeStatusRequest, GetBrowserRuntimeStatusRequest__Output as _verdor_core_v1_GetBrowserRuntimeStatusRequest__Output } from '../../../verdor/core/v1/GetBrowserRuntimeStatusRequest';
import type { GetBrowserRuntimeStatusResponse as _verdor_core_v1_GetBrowserRuntimeStatusResponse, GetBrowserRuntimeStatusResponse__Output as _verdor_core_v1_GetBrowserRuntimeStatusResponse__Output } from '../../../verdor/core/v1/GetBrowserRuntimeStatusResponse';
import type { GetPluginViewRequest as _verdor_core_v1_GetPluginViewRequest, GetPluginViewRequest__Output as _verdor_core_v1_GetPluginViewRequest__Output } from '../../../verdor/core/v1/GetPluginViewRequest';
import type { GetPluginViewResponse as _verdor_core_v1_GetPluginViewResponse, GetPluginViewResponse__Output as _verdor_core_v1_GetPluginViewResponse__Output } from '../../../verdor/core/v1/GetPluginViewResponse';
import type { InspectExternalPluginRequest as _verdor_core_v1_InspectExternalPluginRequest, InspectExternalPluginRequest__Output as _verdor_core_v1_InspectExternalPluginRequest__Output } from '../../../verdor/core/v1/InspectExternalPluginRequest';
import type { InspectExternalPluginResponse as _verdor_core_v1_InspectExternalPluginResponse, InspectExternalPluginResponse__Output as _verdor_core_v1_InspectExternalPluginResponse__Output } from '../../../verdor/core/v1/InspectExternalPluginResponse';
import type { InstallExternalPluginRequest as _verdor_core_v1_InstallExternalPluginRequest, InstallExternalPluginRequest__Output as _verdor_core_v1_InstallExternalPluginRequest__Output } from '../../../verdor/core/v1/InstallExternalPluginRequest';
import type { InstallExternalPluginResponse as _verdor_core_v1_InstallExternalPluginResponse, InstallExternalPluginResponse__Output as _verdor_core_v1_InstallExternalPluginResponse__Output } from '../../../verdor/core/v1/InstallExternalPluginResponse';
import type { InstallManagedBrowserRuntimeRequest as _verdor_core_v1_InstallManagedBrowserRuntimeRequest, InstallManagedBrowserRuntimeRequest__Output as _verdor_core_v1_InstallManagedBrowserRuntimeRequest__Output } from '../../../verdor/core/v1/InstallManagedBrowserRuntimeRequest';
import type { InstallManagedBrowserRuntimeResponse as _verdor_core_v1_InstallManagedBrowserRuntimeResponse, InstallManagedBrowserRuntimeResponse__Output as _verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output } from '../../../verdor/core/v1/InstallManagedBrowserRuntimeResponse';
import type { InvokePluginActionRequest as _verdor_core_v1_InvokePluginActionRequest, InvokePluginActionRequest__Output as _verdor_core_v1_InvokePluginActionRequest__Output } from '../../../verdor/core/v1/InvokePluginActionRequest';
import type { InvokePluginActionResponse as _verdor_core_v1_InvokePluginActionResponse, InvokePluginActionResponse__Output as _verdor_core_v1_InvokePluginActionResponse__Output } from '../../../verdor/core/v1/InvokePluginActionResponse';
import type { ListPluginBoardStatusRequest as _verdor_core_v1_ListPluginBoardStatusRequest, ListPluginBoardStatusRequest__Output as _verdor_core_v1_ListPluginBoardStatusRequest__Output } from '../../../verdor/core/v1/ListPluginBoardStatusRequest';
import type { ListPluginBoardStatusResponse as _verdor_core_v1_ListPluginBoardStatusResponse, ListPluginBoardStatusResponse__Output as _verdor_core_v1_ListPluginBoardStatusResponse__Output } from '../../../verdor/core/v1/ListPluginBoardStatusResponse';
import type { ListPluginsRequest as _verdor_core_v1_ListPluginsRequest, ListPluginsRequest__Output as _verdor_core_v1_ListPluginsRequest__Output } from '../../../verdor/core/v1/ListPluginsRequest';
import type { ListPluginsResponse as _verdor_core_v1_ListPluginsResponse, ListPluginsResponse__Output as _verdor_core_v1_ListPluginsResponse__Output } from '../../../verdor/core/v1/ListPluginsResponse';
import type { PreviewLinkRequest as _verdor_core_v1_PreviewLinkRequest, PreviewLinkRequest__Output as _verdor_core_v1_PreviewLinkRequest__Output } from '../../../verdor/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse as _verdor_core_v1_PreviewLinkResponse, PreviewLinkResponse__Output as _verdor_core_v1_PreviewLinkResponse__Output } from '../../../verdor/core/v1/PreviewLinkResponse';
import type { ReadPluginAssetRequest as _verdor_core_v1_ReadPluginAssetRequest, ReadPluginAssetRequest__Output as _verdor_core_v1_ReadPluginAssetRequest__Output } from '../../../verdor/core/v1/ReadPluginAssetRequest';
import type { ReadPluginAssetResponse as _verdor_core_v1_ReadPluginAssetResponse, ReadPluginAssetResponse__Output as _verdor_core_v1_ReadPluginAssetResponse__Output } from '../../../verdor/core/v1/ReadPluginAssetResponse';
import type { RenderPluginTuiRequest as _verdor_core_v1_RenderPluginTuiRequest, RenderPluginTuiRequest__Output as _verdor_core_v1_RenderPluginTuiRequest__Output } from '../../../verdor/core/v1/RenderPluginTuiRequest';
import type { RenderPluginTuiResponse as _verdor_core_v1_RenderPluginTuiResponse, RenderPluginTuiResponse__Output as _verdor_core_v1_RenderPluginTuiResponse__Output } from '../../../verdor/core/v1/RenderPluginTuiResponse';
import type { ScanLocalExternalPluginsRequest as _verdor_core_v1_ScanLocalExternalPluginsRequest, ScanLocalExternalPluginsRequest__Output as _verdor_core_v1_ScanLocalExternalPluginsRequest__Output } from '../../../verdor/core/v1/ScanLocalExternalPluginsRequest';
import type { ScanLocalExternalPluginsResponse as _verdor_core_v1_ScanLocalExternalPluginsResponse, ScanLocalExternalPluginsResponse__Output as _verdor_core_v1_ScanLocalExternalPluginsResponse__Output } from '../../../verdor/core/v1/ScanLocalExternalPluginsResponse';
import type { SetPluginTrustRequest as _verdor_core_v1_SetPluginTrustRequest, SetPluginTrustRequest__Output as _verdor_core_v1_SetPluginTrustRequest__Output } from '../../../verdor/core/v1/SetPluginTrustRequest';
import type { SetPluginTrustResponse as _verdor_core_v1_SetPluginTrustResponse, SetPluginTrustResponse__Output as _verdor_core_v1_SetPluginTrustResponse__Output } from '../../../verdor/core/v1/SetPluginTrustResponse';
import type { UninstallPluginRequest as _verdor_core_v1_UninstallPluginRequest, UninstallPluginRequest__Output as _verdor_core_v1_UninstallPluginRequest__Output } from '../../../verdor/core/v1/UninstallPluginRequest';
import type { UninstallPluginResponse as _verdor_core_v1_UninstallPluginResponse, UninstallPluginResponse__Output as _verdor_core_v1_UninstallPluginResponse__Output } from '../../../verdor/core/v1/UninstallPluginResponse';
import type { UpdateImportedPluginRequest as _verdor_core_v1_UpdateImportedPluginRequest, UpdateImportedPluginRequest__Output as _verdor_core_v1_UpdateImportedPluginRequest__Output } from '../../../verdor/core/v1/UpdateImportedPluginRequest';
import type { UpdateImportedPluginResponse as _verdor_core_v1_UpdateImportedPluginResponse, UpdateImportedPluginResponse__Output as _verdor_core_v1_UpdateImportedPluginResponse__Output } from '../../../verdor/core/v1/UpdateImportedPluginResponse';

export interface PluginServiceClient extends grpc.Client {
  BrowserControl(argument: _verdor_core_v1_BrowserControlRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  BrowserControl(argument: _verdor_core_v1_BrowserControlRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  BrowserControl(argument: _verdor_core_v1_BrowserControlRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  BrowserControl(argument: _verdor_core_v1_BrowserControlRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  browserControl(argument: _verdor_core_v1_BrowserControlRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  browserControl(argument: _verdor_core_v1_BrowserControlRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  browserControl(argument: _verdor_core_v1_BrowserControlRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  browserControl(argument: _verdor_core_v1_BrowserControlRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserControlResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  BrowserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  BrowserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  BrowserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  browserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  browserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  browserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  browserDispatchInput(argument: _verdor_core_v1_BrowserDispatchInputRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserDispatchInputResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  BrowserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  browserImportCookies(argument: _verdor_core_v1_BrowserImportCookiesRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserImportCookiesResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  BrowserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  BrowserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  BrowserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  browserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  browserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  browserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  browserListTabs(argument: _verdor_core_v1_BrowserListTabsRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserListTabsResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  BrowserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  BrowserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  BrowserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  browserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  browserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  browserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  browserNavigate(argument: _verdor_core_v1_BrowserNavigateRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserNavigateResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  BrowserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  BrowserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  BrowserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  browserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  browserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  browserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  browserOpenTab(argument: _verdor_core_v1_BrowserOpenTabRequest, callback: grpc.requestCallback<_verdor_core_v1_BrowserOpenTabResponse__Output>): grpc.ClientUnaryCall;
  
  BrowserWatchTab(argument: _verdor_core_v1_BrowserWatchTabRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BrowserWatchTabResponse__Output>;
  BrowserWatchTab(argument: _verdor_core_v1_BrowserWatchTabRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BrowserWatchTabResponse__Output>;
  browserWatchTab(argument: _verdor_core_v1_BrowserWatchTabRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BrowserWatchTabResponse__Output>;
  browserWatchTab(argument: _verdor_core_v1_BrowserWatchTabRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BrowserWatchTabResponse__Output>;
  
  GetBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserRuntimeStatus(argument: _verdor_core_v1_GetBrowserRuntimeStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  InstallExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  installExternalPlugin(argument: _verdor_core_v1_InstallExternalPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_InstallExternalPluginResponse__Output>): grpc.ClientUnaryCall;
  
  InstallManagedBrowserRuntime(argument: _verdor_core_v1_InstallManagedBrowserRuntimeRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output>;
  InstallManagedBrowserRuntime(argument: _verdor_core_v1_InstallManagedBrowserRuntimeRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output>;
  installManagedBrowserRuntime(argument: _verdor_core_v1_InstallManagedBrowserRuntimeRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output>;
  installManagedBrowserRuntime(argument: _verdor_core_v1_InstallManagedBrowserRuntimeRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output>;
  
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _verdor_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_verdor_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _verdor_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _verdor_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _verdor_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_verdor_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalExternalPlugins(argument: _verdor_core_v1_ScanLocalExternalPluginsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalExternalPluginsResponse__Output>): grpc.ClientUnaryCall;
  
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _verdor_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_verdor_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  UninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  uninstallPlugin(argument: _verdor_core_v1_UninstallPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallPluginResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  UpdateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  updateImportedPlugin(argument: _verdor_core_v1_UpdateImportedPluginRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateImportedPluginResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface PluginServiceHandlers extends grpc.UntypedServiceImplementation {
  BrowserControl: grpc.handleUnaryCall<_verdor_core_v1_BrowserControlRequest__Output, _verdor_core_v1_BrowserControlResponse>;
  
  BrowserDispatchInput: grpc.handleUnaryCall<_verdor_core_v1_BrowserDispatchInputRequest__Output, _verdor_core_v1_BrowserDispatchInputResponse>;
  
  BrowserImportCookies: grpc.handleUnaryCall<_verdor_core_v1_BrowserImportCookiesRequest__Output, _verdor_core_v1_BrowserImportCookiesResponse>;
  
  BrowserListTabs: grpc.handleUnaryCall<_verdor_core_v1_BrowserListTabsRequest__Output, _verdor_core_v1_BrowserListTabsResponse>;
  
  BrowserNavigate: grpc.handleUnaryCall<_verdor_core_v1_BrowserNavigateRequest__Output, _verdor_core_v1_BrowserNavigateResponse>;
  
  BrowserOpenTab: grpc.handleUnaryCall<_verdor_core_v1_BrowserOpenTabRequest__Output, _verdor_core_v1_BrowserOpenTabResponse>;
  
  BrowserWatchTab: grpc.handleServerStreamingCall<_verdor_core_v1_BrowserWatchTabRequest__Output, _verdor_core_v1_BrowserWatchTabResponse>;
  
  GetBrowserRuntimeStatus: grpc.handleUnaryCall<_verdor_core_v1_GetBrowserRuntimeStatusRequest__Output, _verdor_core_v1_GetBrowserRuntimeStatusResponse>;
  
  GetPluginView: grpc.handleUnaryCall<_verdor_core_v1_GetPluginViewRequest__Output, _verdor_core_v1_GetPluginViewResponse>;
  
  InspectExternalPlugin: grpc.handleUnaryCall<_verdor_core_v1_InspectExternalPluginRequest__Output, _verdor_core_v1_InspectExternalPluginResponse>;
  
  InstallExternalPlugin: grpc.handleUnaryCall<_verdor_core_v1_InstallExternalPluginRequest__Output, _verdor_core_v1_InstallExternalPluginResponse>;
  
  InstallManagedBrowserRuntime: grpc.handleServerStreamingCall<_verdor_core_v1_InstallManagedBrowserRuntimeRequest__Output, _verdor_core_v1_InstallManagedBrowserRuntimeResponse>;
  
  InvokePluginAction: grpc.handleUnaryCall<_verdor_core_v1_InvokePluginActionRequest__Output, _verdor_core_v1_InvokePluginActionResponse>;
  
  ListPluginBoardStatus: grpc.handleUnaryCall<_verdor_core_v1_ListPluginBoardStatusRequest__Output, _verdor_core_v1_ListPluginBoardStatusResponse>;
  
  ListPlugins: grpc.handleUnaryCall<_verdor_core_v1_ListPluginsRequest__Output, _verdor_core_v1_ListPluginsResponse>;
  
  PreviewLink: grpc.handleUnaryCall<_verdor_core_v1_PreviewLinkRequest__Output, _verdor_core_v1_PreviewLinkResponse>;
  
  ReadPluginAsset: grpc.handleUnaryCall<_verdor_core_v1_ReadPluginAssetRequest__Output, _verdor_core_v1_ReadPluginAssetResponse>;
  
  RenderPluginTui: grpc.handleUnaryCall<_verdor_core_v1_RenderPluginTuiRequest__Output, _verdor_core_v1_RenderPluginTuiResponse>;
  
  ScanLocalExternalPlugins: grpc.handleUnaryCall<_verdor_core_v1_ScanLocalExternalPluginsRequest__Output, _verdor_core_v1_ScanLocalExternalPluginsResponse>;
  
  SetPluginTrust: grpc.handleUnaryCall<_verdor_core_v1_SetPluginTrustRequest__Output, _verdor_core_v1_SetPluginTrustResponse>;
  
  UninstallPlugin: grpc.handleUnaryCall<_verdor_core_v1_UninstallPluginRequest__Output, _verdor_core_v1_UninstallPluginResponse>;
  
  UpdateImportedPlugin: grpc.handleUnaryCall<_verdor_core_v1_UpdateImportedPluginRequest__Output, _verdor_core_v1_UpdateImportedPluginResponse>;
  
}

export interface PluginServiceDefinition extends grpc.ServiceDefinition {
  BrowserControl: MethodDefinition<_verdor_core_v1_BrowserControlRequest, _verdor_core_v1_BrowserControlResponse, _verdor_core_v1_BrowserControlRequest__Output, _verdor_core_v1_BrowserControlResponse__Output>
  BrowserDispatchInput: MethodDefinition<_verdor_core_v1_BrowserDispatchInputRequest, _verdor_core_v1_BrowserDispatchInputResponse, _verdor_core_v1_BrowserDispatchInputRequest__Output, _verdor_core_v1_BrowserDispatchInputResponse__Output>
  BrowserImportCookies: MethodDefinition<_verdor_core_v1_BrowserImportCookiesRequest, _verdor_core_v1_BrowserImportCookiesResponse, _verdor_core_v1_BrowserImportCookiesRequest__Output, _verdor_core_v1_BrowserImportCookiesResponse__Output>
  BrowserListTabs: MethodDefinition<_verdor_core_v1_BrowserListTabsRequest, _verdor_core_v1_BrowserListTabsResponse, _verdor_core_v1_BrowserListTabsRequest__Output, _verdor_core_v1_BrowserListTabsResponse__Output>
  BrowserNavigate: MethodDefinition<_verdor_core_v1_BrowserNavigateRequest, _verdor_core_v1_BrowserNavigateResponse, _verdor_core_v1_BrowserNavigateRequest__Output, _verdor_core_v1_BrowserNavigateResponse__Output>
  BrowserOpenTab: MethodDefinition<_verdor_core_v1_BrowserOpenTabRequest, _verdor_core_v1_BrowserOpenTabResponse, _verdor_core_v1_BrowserOpenTabRequest__Output, _verdor_core_v1_BrowserOpenTabResponse__Output>
  BrowserWatchTab: MethodDefinition<_verdor_core_v1_BrowserWatchTabRequest, _verdor_core_v1_BrowserWatchTabResponse, _verdor_core_v1_BrowserWatchTabRequest__Output, _verdor_core_v1_BrowserWatchTabResponse__Output>
  GetBrowserRuntimeStatus: MethodDefinition<_verdor_core_v1_GetBrowserRuntimeStatusRequest, _verdor_core_v1_GetBrowserRuntimeStatusResponse, _verdor_core_v1_GetBrowserRuntimeStatusRequest__Output, _verdor_core_v1_GetBrowserRuntimeStatusResponse__Output>
  GetPluginView: MethodDefinition<_verdor_core_v1_GetPluginViewRequest, _verdor_core_v1_GetPluginViewResponse, _verdor_core_v1_GetPluginViewRequest__Output, _verdor_core_v1_GetPluginViewResponse__Output>
  InspectExternalPlugin: MethodDefinition<_verdor_core_v1_InspectExternalPluginRequest, _verdor_core_v1_InspectExternalPluginResponse, _verdor_core_v1_InspectExternalPluginRequest__Output, _verdor_core_v1_InspectExternalPluginResponse__Output>
  InstallExternalPlugin: MethodDefinition<_verdor_core_v1_InstallExternalPluginRequest, _verdor_core_v1_InstallExternalPluginResponse, _verdor_core_v1_InstallExternalPluginRequest__Output, _verdor_core_v1_InstallExternalPluginResponse__Output>
  InstallManagedBrowserRuntime: MethodDefinition<_verdor_core_v1_InstallManagedBrowserRuntimeRequest, _verdor_core_v1_InstallManagedBrowserRuntimeResponse, _verdor_core_v1_InstallManagedBrowserRuntimeRequest__Output, _verdor_core_v1_InstallManagedBrowserRuntimeResponse__Output>
  InvokePluginAction: MethodDefinition<_verdor_core_v1_InvokePluginActionRequest, _verdor_core_v1_InvokePluginActionResponse, _verdor_core_v1_InvokePluginActionRequest__Output, _verdor_core_v1_InvokePluginActionResponse__Output>
  ListPluginBoardStatus: MethodDefinition<_verdor_core_v1_ListPluginBoardStatusRequest, _verdor_core_v1_ListPluginBoardStatusResponse, _verdor_core_v1_ListPluginBoardStatusRequest__Output, _verdor_core_v1_ListPluginBoardStatusResponse__Output>
  ListPlugins: MethodDefinition<_verdor_core_v1_ListPluginsRequest, _verdor_core_v1_ListPluginsResponse, _verdor_core_v1_ListPluginsRequest__Output, _verdor_core_v1_ListPluginsResponse__Output>
  PreviewLink: MethodDefinition<_verdor_core_v1_PreviewLinkRequest, _verdor_core_v1_PreviewLinkResponse, _verdor_core_v1_PreviewLinkRequest__Output, _verdor_core_v1_PreviewLinkResponse__Output>
  ReadPluginAsset: MethodDefinition<_verdor_core_v1_ReadPluginAssetRequest, _verdor_core_v1_ReadPluginAssetResponse, _verdor_core_v1_ReadPluginAssetRequest__Output, _verdor_core_v1_ReadPluginAssetResponse__Output>
  RenderPluginTui: MethodDefinition<_verdor_core_v1_RenderPluginTuiRequest, _verdor_core_v1_RenderPluginTuiResponse, _verdor_core_v1_RenderPluginTuiRequest__Output, _verdor_core_v1_RenderPluginTuiResponse__Output>
  ScanLocalExternalPlugins: MethodDefinition<_verdor_core_v1_ScanLocalExternalPluginsRequest, _verdor_core_v1_ScanLocalExternalPluginsResponse, _verdor_core_v1_ScanLocalExternalPluginsRequest__Output, _verdor_core_v1_ScanLocalExternalPluginsResponse__Output>
  SetPluginTrust: MethodDefinition<_verdor_core_v1_SetPluginTrustRequest, _verdor_core_v1_SetPluginTrustResponse, _verdor_core_v1_SetPluginTrustRequest__Output, _verdor_core_v1_SetPluginTrustResponse__Output>
  UninstallPlugin: MethodDefinition<_verdor_core_v1_UninstallPluginRequest, _verdor_core_v1_UninstallPluginResponse, _verdor_core_v1_UninstallPluginRequest__Output, _verdor_core_v1_UninstallPluginResponse__Output>
  UpdateImportedPlugin: MethodDefinition<_verdor_core_v1_UpdateImportedPluginRequest, _verdor_core_v1_UpdateImportedPluginResponse, _verdor_core_v1_UpdateImportedPluginRequest__Output, _verdor_core_v1_UpdateImportedPluginResponse__Output>
}
