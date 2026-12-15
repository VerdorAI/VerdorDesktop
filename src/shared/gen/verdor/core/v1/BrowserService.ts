// Original file: proto/verdor/core/v1/browser.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { BrowserClientFrame as _verdor_core_v1_BrowserClientFrame, BrowserClientFrame__Output as _verdor_core_v1_BrowserClientFrame__Output } from '../../../verdor/core/v1/BrowserClientFrame';
import type { BrowserDaemonFrame as _verdor_core_v1_BrowserDaemonFrame, BrowserDaemonFrame__Output as _verdor_core_v1_BrowserDaemonFrame__Output } from '../../../verdor/core/v1/BrowserDaemonFrame';
import type { GetBrowserControlStatusRequest as _verdor_core_v1_GetBrowserControlStatusRequest, GetBrowserControlStatusRequest__Output as _verdor_core_v1_GetBrowserControlStatusRequest__Output } from '../../../verdor/core/v1/GetBrowserControlStatusRequest';
import type { GetBrowserControlStatusResponse as _verdor_core_v1_GetBrowserControlStatusResponse, GetBrowserControlStatusResponse__Output as _verdor_core_v1_GetBrowserControlStatusResponse__Output } from '../../../verdor/core/v1/GetBrowserControlStatusResponse';
import type { UpdateBrowserTabControlRequest as _verdor_core_v1_UpdateBrowserTabControlRequest, UpdateBrowserTabControlRequest__Output as _verdor_core_v1_UpdateBrowserTabControlRequest__Output } from '../../../verdor/core/v1/UpdateBrowserTabControlRequest';
import type { UpdateBrowserTabControlResponse as _verdor_core_v1_UpdateBrowserTabControlResponse, UpdateBrowserTabControlResponse__Output as _verdor_core_v1_UpdateBrowserTabControlResponse__Output } from '../../../verdor/core/v1/UpdateBrowserTabControlResponse';

export interface BrowserServiceClient extends grpc.Client {
  AttachBrowserClient(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_BrowserClientFrame, _verdor_core_v1_BrowserDaemonFrame__Output>;
  AttachBrowserClient(options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_BrowserClientFrame, _verdor_core_v1_BrowserDaemonFrame__Output>;
  attachBrowserClient(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_BrowserClientFrame, _verdor_core_v1_BrowserDaemonFrame__Output>;
  attachBrowserClient(options?: grpc.CallOptions): grpc.ClientDuplexStream<_verdor_core_v1_BrowserClientFrame, _verdor_core_v1_BrowserDaemonFrame__Output>;
  
  GetBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  GetBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  getBrowserControlStatus(argument: _verdor_core_v1_GetBrowserControlStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBrowserControlStatusResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  UpdateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  UpdateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  UpdateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  updateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  updateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  updateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  updateBrowserTabControl(argument: _verdor_core_v1_UpdateBrowserTabControlRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateBrowserTabControlResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface BrowserServiceHandlers extends grpc.UntypedServiceImplementation {
  AttachBrowserClient: grpc.handleBidiStreamingCall<_verdor_core_v1_BrowserClientFrame__Output, _verdor_core_v1_BrowserDaemonFrame>;
  
  GetBrowserControlStatus: grpc.handleUnaryCall<_verdor_core_v1_GetBrowserControlStatusRequest__Output, _verdor_core_v1_GetBrowserControlStatusResponse>;
  
  UpdateBrowserTabControl: grpc.handleUnaryCall<_verdor_core_v1_UpdateBrowserTabControlRequest__Output, _verdor_core_v1_UpdateBrowserTabControlResponse>;
  
}

export interface BrowserServiceDefinition extends grpc.ServiceDefinition {
  AttachBrowserClient: MethodDefinition<_verdor_core_v1_BrowserClientFrame, _verdor_core_v1_BrowserDaemonFrame, _verdor_core_v1_BrowserClientFrame__Output, _verdor_core_v1_BrowserDaemonFrame__Output>
  GetBrowserControlStatus: MethodDefinition<_verdor_core_v1_GetBrowserControlStatusRequest, _verdor_core_v1_GetBrowserControlStatusResponse, _verdor_core_v1_GetBrowserControlStatusRequest__Output, _verdor_core_v1_GetBrowserControlStatusResponse__Output>
  UpdateBrowserTabControl: MethodDefinition<_verdor_core_v1_UpdateBrowserTabControlRequest, _verdor_core_v1_UpdateBrowserTabControlResponse, _verdor_core_v1_UpdateBrowserTabControlRequest__Output, _verdor_core_v1_UpdateBrowserTabControlResponse__Output>
}
