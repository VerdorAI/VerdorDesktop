// Original file: proto/verdor/core/v1/callback.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CallbackFrame as _verdor_core_v1_CallbackFrame, CallbackFrame__Output as _verdor_core_v1_CallbackFrame__Output } from '../../../verdor/core/v1/CallbackFrame';
import type { SubscribeCallbacksRequest as _verdor_core_v1_SubscribeCallbacksRequest, SubscribeCallbacksRequest__Output as _verdor_core_v1_SubscribeCallbacksRequest__Output } from '../../../verdor/core/v1/SubscribeCallbacksRequest';

export interface CallbackServiceClient extends grpc.Client {
  SubscribeCallbacks(argument: _verdor_core_v1_SubscribeCallbacksRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CallbackFrame__Output>;
  SubscribeCallbacks(argument: _verdor_core_v1_SubscribeCallbacksRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CallbackFrame__Output>;
  subscribeCallbacks(argument: _verdor_core_v1_SubscribeCallbacksRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CallbackFrame__Output>;
  subscribeCallbacks(argument: _verdor_core_v1_SubscribeCallbacksRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CallbackFrame__Output>;
  
}

export interface CallbackServiceHandlers extends grpc.UntypedServiceImplementation {
  SubscribeCallbacks: grpc.handleServerStreamingCall<_verdor_core_v1_SubscribeCallbacksRequest__Output, _verdor_core_v1_CallbackFrame>;
  
}

export interface CallbackServiceDefinition extends grpc.ServiceDefinition {
  SubscribeCallbacks: MethodDefinition<_verdor_core_v1_SubscribeCallbacksRequest, _verdor_core_v1_CallbackFrame, _verdor_core_v1_SubscribeCallbacksRequest__Output, _verdor_core_v1_CallbackFrame__Output>
}
