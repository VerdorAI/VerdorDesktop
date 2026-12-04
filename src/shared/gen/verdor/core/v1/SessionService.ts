// Original file: proto/verdor/core/v1/session.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CreateSessionRequest as _verdor_core_v1_CreateSessionRequest, CreateSessionRequest__Output as _verdor_core_v1_CreateSessionRequest__Output } from '../../../verdor/core/v1/CreateSessionRequest';
import type { CreateSessionResponse as _verdor_core_v1_CreateSessionResponse, CreateSessionResponse__Output as _verdor_core_v1_CreateSessionResponse__Output } from '../../../verdor/core/v1/CreateSessionResponse';
import type { CreateSessionStreamFrame as _verdor_core_v1_CreateSessionStreamFrame, CreateSessionStreamFrame__Output as _verdor_core_v1_CreateSessionStreamFrame__Output } from '../../../verdor/core/v1/CreateSessionStreamFrame';
import type { DeleteSessionRequest as _verdor_core_v1_DeleteSessionRequest, DeleteSessionRequest__Output as _verdor_core_v1_DeleteSessionRequest__Output } from '../../../verdor/core/v1/DeleteSessionRequest';
import type { DeleteSessionResponse as _verdor_core_v1_DeleteSessionResponse, DeleteSessionResponse__Output as _verdor_core_v1_DeleteSessionResponse__Output } from '../../../verdor/core/v1/DeleteSessionResponse';
import type { GetSessionSnapshotRequest as _verdor_core_v1_GetSessionSnapshotRequest, GetSessionSnapshotRequest__Output as _verdor_core_v1_GetSessionSnapshotRequest__Output } from '../../../verdor/core/v1/GetSessionSnapshotRequest';
import type { GetSessionSnapshotResponse as _verdor_core_v1_GetSessionSnapshotResponse, GetSessionSnapshotResponse__Output as _verdor_core_v1_GetSessionSnapshotResponse__Output } from '../../../verdor/core/v1/GetSessionSnapshotResponse';
import type { ListSessionsRequest as _verdor_core_v1_ListSessionsRequest, ListSessionsRequest__Output as _verdor_core_v1_ListSessionsRequest__Output } from '../../../verdor/core/v1/ListSessionsRequest';
import type { ListSessionsResponse as _verdor_core_v1_ListSessionsResponse, ListSessionsResponse__Output as _verdor_core_v1_ListSessionsResponse__Output } from '../../../verdor/core/v1/ListSessionsResponse';
import type { SendSessionCommandRequest as _verdor_core_v1_SendSessionCommandRequest, SendSessionCommandRequest__Output as _verdor_core_v1_SendSessionCommandRequest__Output } from '../../../verdor/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse as _verdor_core_v1_SendSessionCommandResponse, SendSessionCommandResponse__Output as _verdor_core_v1_SendSessionCommandResponse__Output } from '../../../verdor/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame as _verdor_core_v1_SessionServerFrame, SessionServerFrame__Output as _verdor_core_v1_SessionServerFrame__Output } from '../../../verdor/core/v1/SessionServerFrame';
import type { WatchSessionRequest as _verdor_core_v1_WatchSessionRequest, WatchSessionRequest__Output as _verdor_core_v1_WatchSessionRequest__Output } from '../../../verdor/core/v1/WatchSessionRequest';

export interface SessionServiceClient extends grpc.Client {
  CreateSession(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _verdor_core_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _verdor_core_v1_CreateSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _verdor_core_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _verdor_core_v1_CreateSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  
  CreateSessionStream(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CreateSessionStreamFrame__Output>;
  CreateSessionStream(argument: _verdor_core_v1_CreateSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CreateSessionStreamFrame__Output>;
  createSessionStream(argument: _verdor_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CreateSessionStreamFrame__Output>;
  createSessionStream(argument: _verdor_core_v1_CreateSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_CreateSessionStreamFrame__Output>;
  
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  
  WatchSession(argument: _verdor_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  WatchSession(argument: _verdor_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _verdor_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _verdor_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  
}

export interface SessionServiceHandlers extends grpc.UntypedServiceImplementation {
  CreateSession: grpc.handleUnaryCall<_verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionResponse>;
  
  CreateSessionStream: grpc.handleServerStreamingCall<_verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionStreamFrame>;
  
  DeleteSession: grpc.handleUnaryCall<_verdor_core_v1_DeleteSessionRequest__Output, _verdor_core_v1_DeleteSessionResponse>;
  
  GetSessionSnapshot: grpc.handleUnaryCall<_verdor_core_v1_GetSessionSnapshotRequest__Output, _verdor_core_v1_GetSessionSnapshotResponse>;
  
  ListSessions: grpc.handleUnaryCall<_verdor_core_v1_ListSessionsRequest__Output, _verdor_core_v1_ListSessionsResponse>;
  
  SendSessionCommand: grpc.handleUnaryCall<_verdor_core_v1_SendSessionCommandRequest__Output, _verdor_core_v1_SendSessionCommandResponse>;
  
  WatchSession: grpc.handleServerStreamingCall<_verdor_core_v1_WatchSessionRequest__Output, _verdor_core_v1_SessionServerFrame>;
  
}

export interface SessionServiceDefinition extends grpc.ServiceDefinition {
  CreateSession: MethodDefinition<_verdor_core_v1_CreateSessionRequest, _verdor_core_v1_CreateSessionResponse, _verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionResponse__Output>
  CreateSessionStream: MethodDefinition<_verdor_core_v1_CreateSessionRequest, _verdor_core_v1_CreateSessionStreamFrame, _verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionStreamFrame__Output>
  DeleteSession: MethodDefinition<_verdor_core_v1_DeleteSessionRequest, _verdor_core_v1_DeleteSessionResponse, _verdor_core_v1_DeleteSessionRequest__Output, _verdor_core_v1_DeleteSessionResponse__Output>
  GetSessionSnapshot: MethodDefinition<_verdor_core_v1_GetSessionSnapshotRequest, _verdor_core_v1_GetSessionSnapshotResponse, _verdor_core_v1_GetSessionSnapshotRequest__Output, _verdor_core_v1_GetSessionSnapshotResponse__Output>
  ListSessions: MethodDefinition<_verdor_core_v1_ListSessionsRequest, _verdor_core_v1_ListSessionsResponse, _verdor_core_v1_ListSessionsRequest__Output, _verdor_core_v1_ListSessionsResponse__Output>
  SendSessionCommand: MethodDefinition<_verdor_core_v1_SendSessionCommandRequest, _verdor_core_v1_SendSessionCommandResponse, _verdor_core_v1_SendSessionCommandRequest__Output, _verdor_core_v1_SendSessionCommandResponse__Output>
  WatchSession: MethodDefinition<_verdor_core_v1_WatchSessionRequest, _verdor_core_v1_SessionServerFrame, _verdor_core_v1_WatchSessionRequest__Output, _verdor_core_v1_SessionServerFrame__Output>
}
