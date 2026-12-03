// Original file: proto/verdor/core/v1/background.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { BackgroundServerFrame as _verdor_core_v1_BackgroundServerFrame, BackgroundServerFrame__Output as _verdor_core_v1_BackgroundServerFrame__Output } from '../../../verdor/core/v1/BackgroundServerFrame';
import type { ControlBackgroundRequest as _verdor_core_v1_ControlBackgroundRequest, ControlBackgroundRequest__Output as _verdor_core_v1_ControlBackgroundRequest__Output } from '../../../verdor/core/v1/ControlBackgroundRequest';
import type { ControlBackgroundResponse as _verdor_core_v1_ControlBackgroundResponse, ControlBackgroundResponse__Output as _verdor_core_v1_ControlBackgroundResponse__Output } from '../../../verdor/core/v1/ControlBackgroundResponse';
import type { CreateUserTerminalRequest as _verdor_core_v1_CreateUserTerminalRequest, CreateUserTerminalRequest__Output as _verdor_core_v1_CreateUserTerminalRequest__Output } from '../../../verdor/core/v1/CreateUserTerminalRequest';
import type { CreateUserTerminalResponse as _verdor_core_v1_CreateUserTerminalResponse, CreateUserTerminalResponse__Output as _verdor_core_v1_CreateUserTerminalResponse__Output } from '../../../verdor/core/v1/CreateUserTerminalResponse';
import type { ListBackgroundTasksRequest as _verdor_core_v1_ListBackgroundTasksRequest, ListBackgroundTasksRequest__Output as _verdor_core_v1_ListBackgroundTasksRequest__Output } from '../../../verdor/core/v1/ListBackgroundTasksRequest';
import type { ListBackgroundTasksResponse as _verdor_core_v1_ListBackgroundTasksResponse, ListBackgroundTasksResponse__Output as _verdor_core_v1_ListBackgroundTasksResponse__Output } from '../../../verdor/core/v1/ListBackgroundTasksResponse';
import type { WatchBackgroundRequest as _verdor_core_v1_WatchBackgroundRequest, WatchBackgroundRequest__Output as _verdor_core_v1_WatchBackgroundRequest__Output } from '../../../verdor/core/v1/WatchBackgroundRequest';

export interface BackgroundServiceClient extends grpc.Client {
  ControlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  ControlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  ControlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  ControlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  controlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  controlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  controlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  controlBackground(argument: _verdor_core_v1_ControlBackgroundRequest, callback: grpc.requestCallback<_verdor_core_v1_ControlBackgroundResponse__Output>): grpc.ClientUnaryCall;
  
  CreateUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  CreateUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  CreateUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  CreateUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  createUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  createUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  createUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  createUserTerminal(argument: _verdor_core_v1_CreateUserTerminalRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateUserTerminalResponse__Output>): grpc.ClientUnaryCall;
  
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  
  WatchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  WatchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  watchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  watchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  
}

export interface BackgroundServiceHandlers extends grpc.UntypedServiceImplementation {
  ControlBackground: grpc.handleUnaryCall<_verdor_core_v1_ControlBackgroundRequest__Output, _verdor_core_v1_ControlBackgroundResponse>;
  
  CreateUserTerminal: grpc.handleUnaryCall<_verdor_core_v1_CreateUserTerminalRequest__Output, _verdor_core_v1_CreateUserTerminalResponse>;
  
  ListBackgroundTasks: grpc.handleUnaryCall<_verdor_core_v1_ListBackgroundTasksRequest__Output, _verdor_core_v1_ListBackgroundTasksResponse>;
  
  WatchBackground: grpc.handleServerStreamingCall<_verdor_core_v1_WatchBackgroundRequest__Output, _verdor_core_v1_BackgroundServerFrame>;
  
}

export interface BackgroundServiceDefinition extends grpc.ServiceDefinition {
  ControlBackground: MethodDefinition<_verdor_core_v1_ControlBackgroundRequest, _verdor_core_v1_ControlBackgroundResponse, _verdor_core_v1_ControlBackgroundRequest__Output, _verdor_core_v1_ControlBackgroundResponse__Output>
  CreateUserTerminal: MethodDefinition<_verdor_core_v1_CreateUserTerminalRequest, _verdor_core_v1_CreateUserTerminalResponse, _verdor_core_v1_CreateUserTerminalRequest__Output, _verdor_core_v1_CreateUserTerminalResponse__Output>
  ListBackgroundTasks: MethodDefinition<_verdor_core_v1_ListBackgroundTasksRequest, _verdor_core_v1_ListBackgroundTasksResponse, _verdor_core_v1_ListBackgroundTasksRequest__Output, _verdor_core_v1_ListBackgroundTasksResponse__Output>
  WatchBackground: MethodDefinition<_verdor_core_v1_WatchBackgroundRequest, _verdor_core_v1_BackgroundServerFrame, _verdor_core_v1_WatchBackgroundRequest__Output, _verdor_core_v1_BackgroundServerFrame__Output>
}
