// Original file: proto/verdor/core/v1/computer.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { ComputerClientFrame as _verdor_core_v1_ComputerClientFrame, ComputerClientFrame__Output as _verdor_core_v1_ComputerClientFrame__Output } from '../../../verdor/core/v1/ComputerClientFrame';
import type { ComputerDaemonFrame as _verdor_core_v1_ComputerDaemonFrame, ComputerDaemonFrame__Output as _verdor_core_v1_ComputerDaemonFrame__Output } from '../../../verdor/core/v1/ComputerDaemonFrame';
import type { GetComputerControlStatusRequest as _verdor_core_v1_GetComputerControlStatusRequest, GetComputerControlStatusRequest__Output as _verdor_core_v1_GetComputerControlStatusRequest__Output } from '../../../verdor/core/v1/GetComputerControlStatusRequest';
import type { GetComputerControlStatusResponse as _verdor_core_v1_GetComputerControlStatusResponse, GetComputerControlStatusResponse__Output as _verdor_core_v1_GetComputerControlStatusResponse__Output } from '../../../verdor/core/v1/GetComputerControlStatusResponse';

export interface ComputerServiceClient extends grpc.Client {
  AttachComputerClient(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_ComputerClientFrame, _verdor_core_v1_ComputerDaemonFrame__Output>;
  AttachComputerClient(options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_ComputerClientFrame, _verdor_core_v1_ComputerDaemonFrame__Output>;
  attachComputerClient(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_ComputerClientFrame, _verdor_core_v1_ComputerDaemonFrame__Output>;
  attachComputerClient(options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_ComputerClientFrame, _verdor_core_v1_ComputerDaemonFrame__Output>;
  
  GetComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getComputerControlStatus(argument: _verdor_core_v1_GetComputerControlStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetComputerControlStatusResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface ComputerServiceHandlers extends grpc.UntypedServiceImplementation {
  AttachComputerClient: grpc.handleBidiStreamingCall<_verdor_core_v1_ComputerClientFrame__Output, _verdor_core_v1_ComputerDaemonFrame>;
  
  GetComputerControlStatus: grpc.handleUnaryCall<_verdor_core_v1_GetComputerControlStatusRequest__Output, _verdor_core_v1_GetComputerControlStatusResponse>;
  
}

export interface ComputerServiceDefinition extends grpc.ServiceDefinition {
  AttachComputerClient: MethodDefinition<_verdor_core_v1_ComputerClientFrame, _verdor_core_v1_ComputerDaemonFrame, _verdor_core_v1_ComputerClientFrame__Output, _verdor_core_v1_ComputerDaemonFrame__Output>
  GetComputerControlStatus: MethodDefinition<_verdor_core_v1_GetComputerControlStatusRequest, _verdor_core_v1_GetComputerControlStatusResponse, _verdor_core_v1_GetComputerControlStatusRequest__Output, _verdor_core_v1_GetComputerControlStatusResponse__Output>
}
