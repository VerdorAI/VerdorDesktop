// Original file: proto/verdor/core/v1/background.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { BackgroundServerFrame as _verdor_core_v1_BackgroundServerFrame, BackgroundServerFrame__Output as _verdor_core_v1_BackgroundServerFrame__Output } from '../../../verdor/core/v1/BackgroundServerFrame';
import type { ControlBackgroundRequest as _verdor_core_v1_ControlBackgroundRequest, ControlBackgroundRequest__Output as _verdor_core_v1_ControlBackgroundRequest__Output } from '../../../verdor/core/v1/ControlBackgroundRequest';
import type { ControlBackgroundResponse as _verdor_core_v1_ControlBackgroundResponse, ControlBackgroundResponse__Output as _verdor_core_v1_ControlBackgroundResponse__Output } from '../../../verdor/core/v1/ControlBackgroundResponse';
import type { CreateUserTerminalRequest as _verdor_core_v1_CreateUserTerminalRequest, CreateUserTerminalRequest__Output as _verdor_core_v1_CreateUserTerminalRequest__Output } from '../../../verdor/core/v1/CreateUserTerminalRequest';
import type { CreateUserTerminalResponse as _verdor_core_v1_CreateUserTerminalResponse, CreateUserTerminalResponse__Output as _verdor_core_v1_CreateUserTerminalResponse__Output } from '../../../verdor/core/v1/CreateUserTerminalResponse';
import type { DeleteBackgroundTaskHistoryRequest as _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, DeleteBackgroundTaskHistoryRequest__Output as _verdor_core_v1_DeleteBackgroundTaskHistoryRequest__Output } from '../../../verdor/core/v1/DeleteBackgroundTaskHistoryRequest';
import type { DeleteBackgroundTaskHistoryResponse as _verdor_core_v1_DeleteBackgroundTaskHistoryResponse, DeleteBackgroundTaskHistoryResponse__Output as _verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output } from '../../../verdor/core/v1/DeleteBackgroundTaskHistoryResponse';
import type { GetBackgroundTaskHistoryRequest as _verdor_core_v1_GetBackgroundTaskHistoryRequest, GetBackgroundTaskHistoryRequest__Output as _verdor_core_v1_GetBackgroundTaskHistoryRequest__Output } from '../../../verdor/core/v1/GetBackgroundTaskHistoryRequest';
import type { GetBackgroundTaskHistoryResponse as _verdor_core_v1_GetBackgroundTaskHistoryResponse, GetBackgroundTaskHistoryResponse__Output as _verdor_core_v1_GetBackgroundTaskHistoryResponse__Output } from '../../../verdor/core/v1/GetBackgroundTaskHistoryResponse';
import type { GetQuickShellTranscriptRequest as _verdor_core_v1_GetQuickShellTranscriptRequest, GetQuickShellTranscriptRequest__Output as _verdor_core_v1_GetQuickShellTranscriptRequest__Output } from '../../../verdor/core/v1/GetQuickShellTranscriptRequest';
import type { GetQuickShellTranscriptResponse as _verdor_core_v1_GetQuickShellTranscriptResponse, GetQuickShellTranscriptResponse__Output as _verdor_core_v1_GetQuickShellTranscriptResponse__Output } from '../../../verdor/core/v1/GetQuickShellTranscriptResponse';
import type { ListBackgroundTasksRequest as _verdor_core_v1_ListBackgroundTasksRequest, ListBackgroundTasksRequest__Output as _verdor_core_v1_ListBackgroundTasksRequest__Output } from '../../../verdor/core/v1/ListBackgroundTasksRequest';
import type { ListBackgroundTasksResponse as _verdor_core_v1_ListBackgroundTasksResponse, ListBackgroundTasksResponse__Output as _verdor_core_v1_ListBackgroundTasksResponse__Output } from '../../../verdor/core/v1/ListBackgroundTasksResponse';
import type { RunQuickShellRequest as _verdor_core_v1_RunQuickShellRequest, RunQuickShellRequest__Output as _verdor_core_v1_RunQuickShellRequest__Output } from '../../../verdor/core/v1/RunQuickShellRequest';
import type { RunQuickShellResponse as _verdor_core_v1_RunQuickShellResponse, RunQuickShellResponse__Output as _verdor_core_v1_RunQuickShellResponse__Output } from '../../../verdor/core/v1/RunQuickShellResponse';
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
  
  DeleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  DeleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  DeleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  DeleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  deleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  deleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  deleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  deleteBackgroundTaskHistory(argument: _verdor_core_v1_DeleteBackgroundTaskHistoryRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  
  GetBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  GetBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  GetBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  GetBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  getBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  getBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  getBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  getBackgroundTaskHistory(argument: _verdor_core_v1_GetBackgroundTaskHistoryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>): grpc.ClientUnaryCall;
  
  GetQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  GetQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  GetQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  GetQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  getQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  getQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  getQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  getQuickShellTranscript(argument: _verdor_core_v1_GetQuickShellTranscriptRequest, callback: grpc.requestCallback<_verdor_core_v1_GetQuickShellTranscriptResponse__Output>): grpc.ClientUnaryCall;
  
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  ListBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  listBackgroundTasks(argument: _verdor_core_v1_ListBackgroundTasksRequest, callback: grpc.requestCallback<_verdor_core_v1_ListBackgroundTasksResponse__Output>): grpc.ClientUnaryCall;
  
  RunQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  RunQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  RunQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  RunQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  runQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  runQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  runQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  runQuickShell(argument: _verdor_core_v1_RunQuickShellRequest, callback: grpc.requestCallback<_verdor_core_v1_RunQuickShellResponse__Output>): grpc.ClientUnaryCall;
  
  WatchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  WatchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  watchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  watchBackground(argument: _verdor_core_v1_WatchBackgroundRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_BackgroundServerFrame__Output>;
  
}

export interface BackgroundServiceHandlers extends grpc.UntypedServiceImplementation {
  ControlBackground: grpc.handleUnaryCall<_verdor_core_v1_ControlBackgroundRequest__Output, _verdor_core_v1_ControlBackgroundResponse>;
  
  CreateUserTerminal: grpc.handleUnaryCall<_verdor_core_v1_CreateUserTerminalRequest__Output, _verdor_core_v1_CreateUserTerminalResponse>;
  
  DeleteBackgroundTaskHistory: grpc.handleUnaryCall<_verdor_core_v1_DeleteBackgroundTaskHistoryRequest__Output, _verdor_core_v1_DeleteBackgroundTaskHistoryResponse>;
  
  GetBackgroundTaskHistory: grpc.handleUnaryCall<_verdor_core_v1_GetBackgroundTaskHistoryRequest__Output, _verdor_core_v1_GetBackgroundTaskHistoryResponse>;
  
  GetQuickShellTranscript: grpc.handleUnaryCall<_verdor_core_v1_GetQuickShellTranscriptRequest__Output, _verdor_core_v1_GetQuickShellTranscriptResponse>;
  
  ListBackgroundTasks: grpc.handleUnaryCall<_verdor_core_v1_ListBackgroundTasksRequest__Output, _verdor_core_v1_ListBackgroundTasksResponse>;
  
  RunQuickShell: grpc.handleUnaryCall<_verdor_core_v1_RunQuickShellRequest__Output, _verdor_core_v1_RunQuickShellResponse>;
  
  WatchBackground: grpc.handleServerStreamingCall<_verdor_core_v1_WatchBackgroundRequest__Output, _verdor_core_v1_BackgroundServerFrame>;
  
}

export interface BackgroundServiceDefinition extends grpc.ServiceDefinition {
  ControlBackground: MethodDefinition<_verdor_core_v1_ControlBackgroundRequest, _verdor_core_v1_ControlBackgroundResponse, _verdor_core_v1_ControlBackgroundRequest__Output, _verdor_core_v1_ControlBackgroundResponse__Output>
  CreateUserTerminal: MethodDefinition<_verdor_core_v1_CreateUserTerminalRequest, _verdor_core_v1_CreateUserTerminalResponse, _verdor_core_v1_CreateUserTerminalRequest__Output, _verdor_core_v1_CreateUserTerminalResponse__Output>
  DeleteBackgroundTaskHistory: MethodDefinition<_verdor_core_v1_DeleteBackgroundTaskHistoryRequest, _verdor_core_v1_DeleteBackgroundTaskHistoryResponse, _verdor_core_v1_DeleteBackgroundTaskHistoryRequest__Output, _verdor_core_v1_DeleteBackgroundTaskHistoryResponse__Output>
  GetBackgroundTaskHistory: MethodDefinition<_verdor_core_v1_GetBackgroundTaskHistoryRequest, _verdor_core_v1_GetBackgroundTaskHistoryResponse, _verdor_core_v1_GetBackgroundTaskHistoryRequest__Output, _verdor_core_v1_GetBackgroundTaskHistoryResponse__Output>
  GetQuickShellTranscript: MethodDefinition<_verdor_core_v1_GetQuickShellTranscriptRequest, _verdor_core_v1_GetQuickShellTranscriptResponse, _verdor_core_v1_GetQuickShellTranscriptRequest__Output, _verdor_core_v1_GetQuickShellTranscriptResponse__Output>
  ListBackgroundTasks: MethodDefinition<_verdor_core_v1_ListBackgroundTasksRequest, _verdor_core_v1_ListBackgroundTasksResponse, _verdor_core_v1_ListBackgroundTasksRequest__Output, _verdor_core_v1_ListBackgroundTasksResponse__Output>
  RunQuickShell: MethodDefinition<_verdor_core_v1_RunQuickShellRequest, _verdor_core_v1_RunQuickShellResponse, _verdor_core_v1_RunQuickShellRequest__Output, _verdor_core_v1_RunQuickShellResponse__Output>
  WatchBackground: MethodDefinition<_verdor_core_v1_WatchBackgroundRequest, _verdor_core_v1_BackgroundServerFrame, _verdor_core_v1_WatchBackgroundRequest__Output, _verdor_core_v1_BackgroundServerFrame__Output>
}
