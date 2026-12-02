// Original file: proto/zephyr/core/v1/plugin.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { PreviewLinkRequest as _zephyr_core_v1_PreviewLinkRequest, PreviewLinkRequest__Output as _zephyr_core_v1_PreviewLinkRequest__Output } from '../../../zephyr/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse as _zephyr_core_v1_PreviewLinkResponse, PreviewLinkResponse__Output as _zephyr_core_v1_PreviewLinkResponse__Output } from '../../../zephyr/core/v1/PreviewLinkResponse';

export interface PluginServiceClient extends grpc.Client {
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  PreviewLink(argument: _zephyr_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  previewLink(argument: _zephyr_core_v1_PreviewLinkRequest, callback: grpc.requestCallback<_zephyr_core_v1_PreviewLinkResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface PluginServiceHandlers extends grpc.UntypedServiceImplementation {
  PreviewLink: grpc.handleUnaryCall<_zephyr_core_v1_PreviewLinkRequest__Output, _zephyr_core_v1_PreviewLinkResponse>;
  
}

export interface PluginServiceDefinition extends grpc.ServiceDefinition {
  PreviewLink: MethodDefinition<_zephyr_core_v1_PreviewLinkRequest, _zephyr_core_v1_PreviewLinkResponse, _zephyr_core_v1_PreviewLinkRequest__Output, _zephyr_core_v1_PreviewLinkResponse__Output>
}
