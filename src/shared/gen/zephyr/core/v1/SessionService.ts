// Original file: proto/zephyr/core/v1/session.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CreateSessionRequest as _zephyr_core_v1_CreateSessionRequest, CreateSessionRequest__Output as _zephyr_core_v1_CreateSessionRequest__Output } from '../../../zephyr/core/v1/CreateSessionRequest';
import type { CreateSessionResponse as _zephyr_core_v1_CreateSessionResponse, CreateSessionResponse__Output as _zephyr_core_v1_CreateSessionResponse__Output } from '../../../zephyr/core/v1/CreateSessionResponse';
import type { DeleteSessionRequest as _zephyr_core_v1_DeleteSessionRequest, DeleteSessionRequest__Output as _zephyr_core_v1_DeleteSessionRequest__Output } from '../../../zephyr/core/v1/DeleteSessionRequest';
import type { DeleteSessionResponse as _zephyr_core_v1_DeleteSessionResponse, DeleteSessionResponse__Output as _zephyr_core_v1_DeleteSessionResponse__Output } from '../../../zephyr/core/v1/DeleteSessionResponse';
import type { GetSessionSnapshotRequest as _zephyr_core_v1_GetSessionSnapshotRequest, GetSessionSnapshotRequest__Output as _zephyr_core_v1_GetSessionSnapshotRequest__Output } from '../../../zephyr/core/v1/GetSessionSnapshotRequest';
import type { GetSessionSnapshotResponse as _zephyr_core_v1_GetSessionSnapshotResponse, GetSessionSnapshotResponse__Output as _zephyr_core_v1_GetSessionSnapshotResponse__Output } from '../../../zephyr/core/v1/GetSessionSnapshotResponse';
import type { ListSessionsRequest as _zephyr_core_v1_ListSessionsRequest, ListSessionsRequest__Output as _zephyr_core_v1_ListSessionsRequest__Output } from '../../../zephyr/core/v1/ListSessionsRequest';
import type { ListSessionsResponse as _zephyr_core_v1_ListSessionsResponse, ListSessionsResponse__Output as _zephyr_core_v1_ListSessionsResponse__Output } from '../../../zephyr/core/v1/ListSessionsResponse';
import type { SendSessionCommandRequest as _zephyr_core_v1_SendSessionCommandRequest, SendSessionCommandRequest__Output as _zephyr_core_v1_SendSessionCommandRequest__Output } from '../../../zephyr/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse as _zephyr_core_v1_SendSessionCommandResponse, SendSessionCommandResponse__Output as _zephyr_core_v1_SendSessionCommandResponse__Output } from '../../../zephyr/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame as _zephyr_core_v1_SessionServerFrame, SessionServerFrame__Output as _zephyr_core_v1_SessionServerFrame__Output } from '../../../zephyr/core/v1/SessionServerFrame';
import type { WatchSessionRequest as _zephyr_core_v1_WatchSessionRequest, WatchSessionRequest__Output as _zephyr_core_v1_WatchSessionRequest__Output } from '../../../zephyr/core/v1/WatchSessionRequest';

export interface SessionServiceClient extends grpc.Client {
  CreateSession(argument: _zephyr_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _zephyr_core_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _zephyr_core_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _zephyr_core_v1_CreateSessionRequest, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _zephyr_core_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _zephyr_core_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _zephyr_core_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _zephyr_core_v1_CreateSessionRequest, callback: grpc.requestCallback<_zephyr_core_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _zephyr_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_zephyr_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _zephyr_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_zephyr_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  
  ListSessions(argument: _zephyr_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _zephyr_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _zephyr_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _zephyr_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _zephyr_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _zephyr_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _zephyr_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _zephyr_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_zephyr_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  
  SendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _zephyr_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_zephyr_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  
  WatchSession(argument: _zephyr_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_SessionServerFrame__Output>;
  WatchSession(argument: _zephyr_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _zephyr_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _zephyr_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_SessionServerFrame__Output>;
  
}

export interface SessionServiceHandlers extends grpc.UntypedServiceImplementation {
  CreateSession: grpc.handleUnaryCall<_zephyr_core_v1_CreateSessionRequest__Output, _zephyr_core_v1_CreateSessionResponse>;
  
  DeleteSession: grpc.handleUnaryCall<_zephyr_core_v1_DeleteSessionRequest__Output, _zephyr_core_v1_DeleteSessionResponse>;
  
  GetSessionSnapshot: grpc.handleUnaryCall<_zephyr_core_v1_GetSessionSnapshotRequest__Output, _zephyr_core_v1_GetSessionSnapshotResponse>;
  
  ListSessions: grpc.handleUnaryCall<_zephyr_core_v1_ListSessionsRequest__Output, _zephyr_core_v1_ListSessionsResponse>;
  
  SendSessionCommand: grpc.handleUnaryCall<_zephyr_core_v1_SendSessionCommandRequest__Output, _zephyr_core_v1_SendSessionCommandResponse>;
  
  WatchSession: grpc.handleServerStreamingCall<_zephyr_core_v1_WatchSessionRequest__Output, _zephyr_core_v1_SessionServerFrame>;
  
}

export interface SessionServiceDefinition extends grpc.ServiceDefinition {
  CreateSession: MethodDefinition<_zephyr_core_v1_CreateSessionRequest, _zephyr_core_v1_CreateSessionResponse, _zephyr_core_v1_CreateSessionRequest__Output, _zephyr_core_v1_CreateSessionResponse__Output>
  DeleteSession: MethodDefinition<_zephyr_core_v1_DeleteSessionRequest, _zephyr_core_v1_DeleteSessionResponse, _zephyr_core_v1_DeleteSessionRequest__Output, _zephyr_core_v1_DeleteSessionResponse__Output>
  GetSessionSnapshot: MethodDefinition<_zephyr_core_v1_GetSessionSnapshotRequest, _zephyr_core_v1_GetSessionSnapshotResponse, _zephyr_core_v1_GetSessionSnapshotRequest__Output, _zephyr_core_v1_GetSessionSnapshotResponse__Output>
  ListSessions: MethodDefinition<_zephyr_core_v1_ListSessionsRequest, _zephyr_core_v1_ListSessionsResponse, _zephyr_core_v1_ListSessionsRequest__Output, _zephyr_core_v1_ListSessionsResponse__Output>
  SendSessionCommand: MethodDefinition<_zephyr_core_v1_SendSessionCommandRequest, _zephyr_core_v1_SendSessionCommandResponse, _zephyr_core_v1_SendSessionCommandRequest__Output, _zephyr_core_v1_SendSessionCommandResponse__Output>
  WatchSession: MethodDefinition<_zephyr_core_v1_WatchSessionRequest, _zephyr_core_v1_SessionServerFrame, _zephyr_core_v1_WatchSessionRequest__Output, _zephyr_core_v1_SessionServerFrame__Output>
}
