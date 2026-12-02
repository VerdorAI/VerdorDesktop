// Original file: proto/zephyr/core/v1/plugin.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { GetPluginViewRequest as _zephyr_core_v1_GetPluginViewRequest, GetPluginViewRequest__Output as _zephyr_core_v1_GetPluginViewRequest__Output } from '../../../zephyr/core/v1/GetPluginViewRequest';
import type { GetPluginViewResponse as _zephyr_core_v1_GetPluginViewResponse, GetPluginViewResponse__Output as _zephyr_core_v1_GetPluginViewResponse__Output } from '../../../zephyr/core/v1/GetPluginViewResponse';
import type { InvokePluginActionRequest as _zephyr_core_v1_InvokePluginActionRequest, InvokePluginActionRequest__Output as _zephyr_core_v1_InvokePluginActionRequest__Output } from '../../../zephyr/core/v1/InvokePluginActionRequest';
import type { InvokePluginActionResponse as _zephyr_core_v1_InvokePluginActionResponse, InvokePluginActionResponse__Output as _zephyr_core_v1_InvokePluginActionResponse__Output } from '../../../zephyr/core/v1/InvokePluginActionResponse';
import type { ListPluginBoardStatusRequest as _zephyr_core_v1_ListPluginBoardStatusRequest, ListPluginBoardStatusRequest__Output as _zephyr_core_v1_ListPluginBoardStatusRequest__Output } from '../../../zephyr/core/v1/ListPluginBoardStatusRequest';
import type { ListPluginBoardStatusResponse as _zephyr_core_v1_ListPluginBoardStatusResponse, ListPluginBoardStatusResponse__Output as _zephyr_core_v1_ListPluginBoardStatusResponse__Output } from '../../../zephyr/core/v1/ListPluginBoardStatusResponse';
import type { ListPluginsRequest as _zephyr_core_v1_ListPluginsRequest, ListPluginsRequest__Output as _zephyr_core_v1_ListPluginsRequest__Output } from '../../../zephyr/core/v1/ListPluginsRequest';
import type { ListPluginsResponse as _zephyr_core_v1_ListPluginsResponse, ListPluginsResponse__Output as _zephyr_core_v1_ListPluginsResponse__Output } from '../../../zephyr/core/v1/ListPluginsResponse';
import type { PreviewLinkRequest as _zephyr_core_v1_PreviewLinkRequest, PreviewLinkRequest__Output as _zephyr_core_v1_PreviewLinkRequest__Output } from '../../../zephyr/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse as _zephyr_core_v1_PreviewLinkResponse, PreviewLinkResponse__Output as _zephyr_core_v1_PreviewLinkResponse__Output } from '../../../zephyr/core/v1/PreviewLinkResponse';
import type { ReadPluginAssetRequest as _zephyr_core_v1_ReadPluginAssetRequest, ReadPluginAssetRequest__Output as _zephyr_core_v1_ReadPluginAssetRequest__Output } from '../../../zephyr/core/v1/ReadPluginAssetRequest';
import type { ReadPluginAssetResponse as _zephyr_core_v1_ReadPluginAssetResponse, ReadPluginAssetResponse__Output as _zephyr_core_v1_ReadPluginAssetResponse__Output } from '../../../zephyr/core/v1/ReadPluginAssetResponse';
import type { RenderPluginTuiRequest as _zephyr_core_v1_RenderPluginTuiRequest, RenderPluginTuiRequest__Output as _zephyr_core_v1_RenderPluginTuiRequest__Output } from '../../../zephyr/core/v1/RenderPluginTuiRequest';
import type { RenderPluginTuiResponse as _zephyr_core_v1_RenderPluginTuiResponse, RenderPluginTuiResponse__Output as _zephyr_core_v1_RenderPluginTuiResponse__Output } from '../../../zephyr/core/v1/RenderPluginTuiResponse';
import type { SetPluginTrustRequest as _zephyr_core_v1_SetPluginTrustRequest, SetPluginTrustRequest__Output as _zephyr_core_v1_SetPluginTrustRequest__Output } from '../../../zephyr/core/v1/SetPluginTrustRequest';
import type { SetPluginTrustResponse as _zephyr_core_v1_SetPluginTrustResponse, SetPluginTrustResponse__Output as _zephyr_core_v1_SetPluginTrustResponse__Output } from '../../../zephyr/core/v1/SetPluginTrustResponse';

export interface PluginServiceClient extends grpc.Client {
  GetPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  GetPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  getPluginView(argument: _zephyr_core_v1_GetPluginViewRequest, callback: grpc.requestCallback<_zephyr_core_v1_GetPluginViewResponse__Output>): grpc.ClientUnaryCall;
  
  InvokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  InvokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  invokePluginAction(argument: _zephyr_core_v1_InvokePluginActionRequest, callback: grpc.requestCallback<_zephyr_core_v1_InvokePluginActionResponse__Output>): grpc.ClientUnaryCall;
  
  ListPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  ListPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  listPluginBoardStatus(argument: _zephyr_core_v1_ListPluginBoardStatusRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginBoardStatusResponse__Output>): grpc.ClientUnaryCall;
  
  ListPlugins(argument: _zephyr_core_v1_ListPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _zephyr_core_v1_ListPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _zephyr_core_v1_ListPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  ListPlugins(argument: _zephyr_core_v1_ListPluginsRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _zephyr_core_v1_ListPluginsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _zephyr_core_v1_ListPluginsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _zephyr_core_v1_ListPluginsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  listPlugins(argument: _zephyr_core_v1_ListPluginsRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListPluginsResponse__Output>): grpc.ClientUnaryCall;
  
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  
  ReadPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  ReadPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  readPluginAsset(argument: _zephyr_core_v1_ReadPluginAssetRequest, callback: grpc.requestCallback<_zephyr_core_v1_ReadPluginAssetResponse__Output>): grpc.ClientUnaryCall;
  
  RenderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  RenderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  renderPluginTui(argument: _zephyr_core_v1_RenderPluginTuiRequest, callback: grpc.requestCallback<_zephyr_core_v1_RenderPluginTuiResponse__Output>): grpc.ClientUnaryCall;
  
  SetPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  SetPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  setPluginTrust(argument: _zephyr_core_v1_SetPluginTrustRequest, callback: grpc.requestCallback<_zephyr_core_v1_SetPluginTrustResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface PluginServiceHandlers extends grpc.UntypedServiceImplementation {
  GetPluginView: grpc.handleUnaryCall<_zephyr_core_v1_GetPluginViewRequest__Output, _zephyr_core_v1_GetPluginViewResponse>;
  
  InvokePluginAction: grpc.handleUnaryCall<_zephyr_core_v1_InvokePluginActionRequest__Output, _zephyr_core_v1_InvokePluginActionResponse>;
  
  ListPluginBoardStatus: grpc.handleUnaryCall<_zephyr_core_v1_ListPluginBoardStatusRequest__Output, _zephyr_core_v1_ListPluginBoardStatusResponse>;
  
  ListPlugins: grpc.handleUnaryCall<_zephyr_core_v1_ListPluginsRequest__Output, _zephyr_core_v1_ListPluginsResponse>;
  
  PreviewLink: grpc.handleUnaryCall<_zephyr_core_v1_PreviewLinkRequest__Output, _zephyr_core_v1_PreviewLinkResponse>;
  
  ReadPluginAsset: grpc.handleUnaryCall<_zephyr_core_v1_ReadPluginAssetRequest__Output, _zephyr_core_v1_ReadPluginAssetResponse>;
  
  RenderPluginTui: grpc.handleUnaryCall<_zephyr_core_v1_RenderPluginTuiRequest__Output, _zephyr_core_v1_RenderPluginTuiResponse>;
  
  SetPluginTrust: grpc.handleUnaryCall<_zephyr_core_v1_SetPluginTrustRequest__Output, _zephyr_core_v1_SetPluginTrustResponse>;
  
}

export interface PluginServiceDefinition extends grpc.ServiceDefinition {
  GetPluginView: MethodDefinition<_zephyr_core_v1_GetPluginViewRequest, _zephyr_core_v1_GetPluginViewResponse, _zephyr_core_v1_GetPluginViewRequest__Output, _zephyr_core_v1_GetPluginViewResponse__Output>
  InvokePluginAction: MethodDefinition<_zephyr_core_v1_InvokePluginActionRequest, _zephyr_core_v1_InvokePluginActionResponse, _zephyr_core_v1_InvokePluginActionRequest__Output, _zephyr_core_v1_InvokePluginActionResponse__Output>
  ListPluginBoardStatus: MethodDefinition<_zephyr_core_v1_ListPluginBoardStatusRequest, _zephyr_core_v1_ListPluginBoardStatusResponse, _zephyr_core_v1_ListPluginBoardStatusRequest__Output, _zephyr_core_v1_ListPluginBoardStatusResponse__Output>
  ListPlugins: MethodDefinition<_zephyr_core_v1_ListPluginsRequest, _zephyr_core_v1_ListPluginsResponse, _zephyr_core_v1_ListPluginsRequest__Output, _zephyr_core_v1_ListPluginsResponse__Output>
  PreviewLink: MethodDefinition<_zephyr_core_v1_PreviewLinkRequest, _zephyr_core_v1_PreviewLinkResponse, _zephyr_core_v1_PreviewLinkRequest__Output, _zephyr_core_v1_PreviewLinkResponse__Output>
  ReadPluginAsset: MethodDefinition<_zephyr_core_v1_ReadPluginAssetRequest, _zephyr_core_v1_ReadPluginAssetResponse, _zephyr_core_v1_ReadPluginAssetRequest__Output, _zephyr_core_v1_ReadPluginAssetResponse__Output>
  RenderPluginTui: MethodDefinition<_zephyr_core_v1_RenderPluginTuiRequest, _zephyr_core_v1_RenderPluginTuiResponse, _zephyr_core_v1_RenderPluginTuiRequest__Output, _zephyr_core_v1_RenderPluginTuiResponse__Output>
  SetPluginTrust: MethodDefinition<_zephyr_core_v1_SetPluginTrustRequest, _zephyr_core_v1_SetPluginTrustResponse, _zephyr_core_v1_SetPluginTrustRequest__Output, _zephyr_core_v1_SetPluginTrustResponse__Output>
}
