// Original file: proto/verdor/core/v1/node.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { HandshakeRequest as _verdor_core_v1_HandshakeRequest, HandshakeRequest__Output as _verdor_core_v1_HandshakeRequest__Output } from '../../../verdor/core/v1/HandshakeRequest';
import type { HandshakeResponse as _verdor_core_v1_HandshakeResponse, HandshakeResponse__Output as _verdor_core_v1_HandshakeResponse__Output } from '../../../verdor/core/v1/HandshakeResponse';
import type { ListHarnessesRequest as _verdor_core_v1_ListHarnessesRequest, ListHarnessesRequest__Output as _verdor_core_v1_ListHarnessesRequest__Output } from '../../../verdor/core/v1/ListHarnessesRequest';
import type { ListHarnessesResponse as _verdor_core_v1_ListHarnessesResponse, ListHarnessesResponse__Output as _verdor_core_v1_ListHarnessesResponse__Output } from '../../../verdor/core/v1/ListHarnessesResponse';
import type { WarmupHarnessRequest as _verdor_core_v1_WarmupHarnessRequest, WarmupHarnessRequest__Output as _verdor_core_v1_WarmupHarnessRequest__Output } from '../../../verdor/core/v1/WarmupHarnessRequest';
import type { WarmupHarnessResponse as _verdor_core_v1_WarmupHarnessResponse, WarmupHarnessResponse__Output as _verdor_core_v1_WarmupHarnessResponse__Output } from '../../../verdor/core/v1/WarmupHarnessResponse';

export interface NodeServiceClient extends grpc.Client {
  Handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface NodeServiceHandlers extends grpc.UntypedServiceImplementation {
  Handshake: grpc.handleUnaryCall<_verdor_core_v1_HandshakeRequest__Output, _verdor_core_v1_HandshakeResponse>;
  
  ListHarnesses: grpc.handleUnaryCall<_verdor_core_v1_ListHarnessesRequest__Output, _verdor_core_v1_ListHarnessesResponse>;
  
  WarmupHarness: grpc.handleUnaryCall<_verdor_core_v1_WarmupHarnessRequest__Output, _verdor_core_v1_WarmupHarnessResponse>;
  
}

export interface NodeServiceDefinition extends grpc.ServiceDefinition {
  Handshake: MethodDefinition<_verdor_core_v1_HandshakeRequest, _verdor_core_v1_HandshakeResponse, _verdor_core_v1_HandshakeRequest__Output, _verdor_core_v1_HandshakeResponse__Output>
  ListHarnesses: MethodDefinition<_verdor_core_v1_ListHarnessesRequest, _verdor_core_v1_ListHarnessesResponse, _verdor_core_v1_ListHarnessesRequest__Output, _verdor_core_v1_ListHarnessesResponse__Output>
  WarmupHarness: MethodDefinition<_verdor_core_v1_WarmupHarnessRequest, _verdor_core_v1_WarmupHarnessResponse, _verdor_core_v1_WarmupHarnessRequest__Output, _verdor_core_v1_WarmupHarnessResponse__Output>
}
