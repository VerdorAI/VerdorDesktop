// Original file: proto/zephyr/core/v1/node.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { HandshakeRequest as _zephyr_core_v1_HandshakeRequest, HandshakeRequest__Output as _zephyr_core_v1_HandshakeRequest__Output } from '../../../zephyr/core/v1/HandshakeRequest';
import type { HandshakeResponse as _zephyr_core_v1_HandshakeResponse, HandshakeResponse__Output as _zephyr_core_v1_HandshakeResponse__Output } from '../../../zephyr/core/v1/HandshakeResponse';
import type { ListHarnessesRequest as _zephyr_core_v1_ListHarnessesRequest, ListHarnessesRequest__Output as _zephyr_core_v1_ListHarnessesRequest__Output } from '../../../zephyr/core/v1/ListHarnessesRequest';
import type { ListHarnessesResponse as _zephyr_core_v1_ListHarnessesResponse, ListHarnessesResponse__Output as _zephyr_core_v1_ListHarnessesResponse__Output } from '../../../zephyr/core/v1/ListHarnessesResponse';

export interface NodeServiceClient extends grpc.Client {
  Handshake(argument: _zephyr_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _zephyr_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _zephyr_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _zephyr_core_v1_HandshakeRequest, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _zephyr_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _zephyr_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _zephyr_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _zephyr_core_v1_HandshakeRequest, callback: grpc.requestCallback<_zephyr_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  
  ListHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _zephyr_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface NodeServiceHandlers extends grpc.UntypedServiceImplementation {
  Handshake: grpc.handleUnaryCall<_zephyr_core_v1_HandshakeRequest__Output, _zephyr_core_v1_HandshakeResponse>;
  
  ListHarnesses: grpc.handleUnaryCall<_zephyr_core_v1_ListHarnessesRequest__Output, _zephyr_core_v1_ListHarnessesResponse>;
  
}

export interface NodeServiceDefinition extends grpc.ServiceDefinition {
  Handshake: MethodDefinition<_zephyr_core_v1_HandshakeRequest, _zephyr_core_v1_HandshakeResponse, _zephyr_core_v1_HandshakeRequest__Output, _zephyr_core_v1_HandshakeResponse__Output>
  ListHarnesses: MethodDefinition<_zephyr_core_v1_ListHarnessesRequest, _zephyr_core_v1_ListHarnessesResponse, _zephyr_core_v1_ListHarnessesRequest__Output, _zephyr_core_v1_ListHarnessesResponse__Output>
}
