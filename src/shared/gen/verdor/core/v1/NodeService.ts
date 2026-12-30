// Original file: proto/verdor/core/v1/node.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CheckDaemonUpdateRequest as _verdor_core_v1_CheckDaemonUpdateRequest, CheckDaemonUpdateRequest__Output as _verdor_core_v1_CheckDaemonUpdateRequest__Output } from '../../../verdor/core/v1/CheckDaemonUpdateRequest';
import type { CheckDaemonUpdateResponse as _verdor_core_v1_CheckDaemonUpdateResponse, CheckDaemonUpdateResponse__Output as _verdor_core_v1_CheckDaemonUpdateResponse__Output } from '../../../verdor/core/v1/CheckDaemonUpdateResponse';
import type { CheckHarnessCatalogUpdatesRequest as _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, CheckHarnessCatalogUpdatesRequest__Output as _verdor_core_v1_CheckHarnessCatalogUpdatesRequest__Output } from '../../../verdor/core/v1/CheckHarnessCatalogUpdatesRequest';
import type { CheckHarnessCatalogUpdatesResponse as _verdor_core_v1_CheckHarnessCatalogUpdatesResponse, CheckHarnessCatalogUpdatesResponse__Output as _verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output } from '../../../verdor/core/v1/CheckHarnessCatalogUpdatesResponse';
import type { CreateDirectPairLinkRequest as _verdor_core_v1_CreateDirectPairLinkRequest, CreateDirectPairLinkRequest__Output as _verdor_core_v1_CreateDirectPairLinkRequest__Output } from '../../../verdor/core/v1/CreateDirectPairLinkRequest';
import type { CreateDirectPairLinkResponse as _verdor_core_v1_CreateDirectPairLinkResponse, CreateDirectPairLinkResponse__Output as _verdor_core_v1_CreateDirectPairLinkResponse__Output } from '../../../verdor/core/v1/CreateDirectPairLinkResponse';
import type { GetRuntimeMonitorSnapshotRequest as _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, GetRuntimeMonitorSnapshotRequest__Output as _verdor_core_v1_GetRuntimeMonitorSnapshotRequest__Output } from '../../../verdor/core/v1/GetRuntimeMonitorSnapshotRequest';
import type { GetRuntimeMonitorSnapshotResponse as _verdor_core_v1_GetRuntimeMonitorSnapshotResponse, GetRuntimeMonitorSnapshotResponse__Output as _verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output } from '../../../verdor/core/v1/GetRuntimeMonitorSnapshotResponse';
import type { HandshakeRequest as _verdor_core_v1_HandshakeRequest, HandshakeRequest__Output as _verdor_core_v1_HandshakeRequest__Output } from '../../../verdor/core/v1/HandshakeRequest';
import type { HandshakeResponse as _verdor_core_v1_HandshakeResponse, HandshakeResponse__Output as _verdor_core_v1_HandshakeResponse__Output } from '../../../verdor/core/v1/HandshakeResponse';
import type { InstallHarnessRequest as _verdor_core_v1_InstallHarnessRequest, InstallHarnessRequest__Output as _verdor_core_v1_InstallHarnessRequest__Output } from '../../../verdor/core/v1/InstallHarnessRequest';
import type { InstallHarnessResponse as _verdor_core_v1_InstallHarnessResponse, InstallHarnessResponse__Output as _verdor_core_v1_InstallHarnessResponse__Output } from '../../../verdor/core/v1/InstallHarnessResponse';
import type { IssueDirectCredentialRequest as _verdor_core_v1_IssueDirectCredentialRequest, IssueDirectCredentialRequest__Output as _verdor_core_v1_IssueDirectCredentialRequest__Output } from '../../../verdor/core/v1/IssueDirectCredentialRequest';
import type { IssueDirectCredentialResponse as _verdor_core_v1_IssueDirectCredentialResponse, IssueDirectCredentialResponse__Output as _verdor_core_v1_IssueDirectCredentialResponse__Output } from '../../../verdor/core/v1/IssueDirectCredentialResponse';
import type { ListDirectCredentialsRequest as _verdor_core_v1_ListDirectCredentialsRequest, ListDirectCredentialsRequest__Output as _verdor_core_v1_ListDirectCredentialsRequest__Output } from '../../../verdor/core/v1/ListDirectCredentialsRequest';
import type { ListDirectCredentialsResponse as _verdor_core_v1_ListDirectCredentialsResponse, ListDirectCredentialsResponse__Output as _verdor_core_v1_ListDirectCredentialsResponse__Output } from '../../../verdor/core/v1/ListDirectCredentialsResponse';
import type { ListHarnessesRequest as _verdor_core_v1_ListHarnessesRequest, ListHarnessesRequest__Output as _verdor_core_v1_ListHarnessesRequest__Output } from '../../../verdor/core/v1/ListHarnessesRequest';
import type { ListHarnessesResponse as _verdor_core_v1_ListHarnessesResponse, ListHarnessesResponse__Output as _verdor_core_v1_ListHarnessesResponse__Output } from '../../../verdor/core/v1/ListHarnessesResponse';
import type { LogoutHarnessRequest as _verdor_core_v1_LogoutHarnessRequest, LogoutHarnessRequest__Output as _verdor_core_v1_LogoutHarnessRequest__Output } from '../../../verdor/core/v1/LogoutHarnessRequest';
import type { LogoutHarnessResponse as _verdor_core_v1_LogoutHarnessResponse, LogoutHarnessResponse__Output as _verdor_core_v1_LogoutHarnessResponse__Output } from '../../../verdor/core/v1/LogoutHarnessResponse';
import type { RevokeDirectCredentialRequest as _verdor_core_v1_RevokeDirectCredentialRequest, RevokeDirectCredentialRequest__Output as _verdor_core_v1_RevokeDirectCredentialRequest__Output } from '../../../verdor/core/v1/RevokeDirectCredentialRequest';
import type { RevokeDirectCredentialResponse as _verdor_core_v1_RevokeDirectCredentialResponse, RevokeDirectCredentialResponse__Output as _verdor_core_v1_RevokeDirectCredentialResponse__Output } from '../../../verdor/core/v1/RevokeDirectCredentialResponse';
import type { RuntimeMonitorSnapshot as _verdor_core_v1_RuntimeMonitorSnapshot, RuntimeMonitorSnapshot__Output as _verdor_core_v1_RuntimeMonitorSnapshot__Output } from '../../../verdor/core/v1/RuntimeMonitorSnapshot';
import type { SampleLocalClientProcessesRequest as _verdor_core_v1_SampleLocalClientProcessesRequest, SampleLocalClientProcessesRequest__Output as _verdor_core_v1_SampleLocalClientProcessesRequest__Output } from '../../../verdor/core/v1/SampleLocalClientProcessesRequest';
import type { SampleLocalClientProcessesResponse as _verdor_core_v1_SampleLocalClientProcessesResponse, SampleLocalClientProcessesResponse__Output as _verdor_core_v1_SampleLocalClientProcessesResponse__Output } from '../../../verdor/core/v1/SampleLocalClientProcessesResponse';
import type { StartHarnessAuthRequest as _verdor_core_v1_StartHarnessAuthRequest, StartHarnessAuthRequest__Output as _verdor_core_v1_StartHarnessAuthRequest__Output } from '../../../verdor/core/v1/StartHarnessAuthRequest';
import type { StartHarnessAuthResponse as _verdor_core_v1_StartHarnessAuthResponse, StartHarnessAuthResponse__Output as _verdor_core_v1_StartHarnessAuthResponse__Output } from '../../../verdor/core/v1/StartHarnessAuthResponse';
import type { UninstallHarnessRequest as _verdor_core_v1_UninstallHarnessRequest, UninstallHarnessRequest__Output as _verdor_core_v1_UninstallHarnessRequest__Output } from '../../../verdor/core/v1/UninstallHarnessRequest';
import type { UninstallHarnessResponse as _verdor_core_v1_UninstallHarnessResponse, UninstallHarnessResponse__Output as _verdor_core_v1_UninstallHarnessResponse__Output } from '../../../verdor/core/v1/UninstallHarnessResponse';
import type { UpdateDaemonRequest as _verdor_core_v1_UpdateDaemonRequest, UpdateDaemonRequest__Output as _verdor_core_v1_UpdateDaemonRequest__Output } from '../../../verdor/core/v1/UpdateDaemonRequest';
import type { UpdateDaemonResponse as _verdor_core_v1_UpdateDaemonResponse, UpdateDaemonResponse__Output as _verdor_core_v1_UpdateDaemonResponse__Output } from '../../../verdor/core/v1/UpdateDaemonResponse';
import type { WarmupHarnessRequest as _verdor_core_v1_WarmupHarnessRequest, WarmupHarnessRequest__Output as _verdor_core_v1_WarmupHarnessRequest__Output } from '../../../verdor/core/v1/WarmupHarnessRequest';
import type { WarmupHarnessResponse as _verdor_core_v1_WarmupHarnessResponse, WarmupHarnessResponse__Output as _verdor_core_v1_WarmupHarnessResponse__Output } from '../../../verdor/core/v1/WarmupHarnessResponse';
import type { WatchRuntimeMonitorRequest as _verdor_core_v1_WatchRuntimeMonitorRequest, WatchRuntimeMonitorRequest__Output as _verdor_core_v1_WatchRuntimeMonitorRequest__Output } from '../../../verdor/core/v1/WatchRuntimeMonitorRequest';

export interface NodeServiceClient extends grpc.Client {
  CheckDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  CheckDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  CheckDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  CheckDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  checkDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  checkDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  checkDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  checkDaemonUpdate(argument: _verdor_core_v1_CheckDaemonUpdateRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckDaemonUpdateResponse__Output>): grpc.ClientUnaryCall;
  
  CheckHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  CheckHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  checkHarnessCatalogUpdates(argument: _verdor_core_v1_CheckHarnessCatalogUpdatesRequest, callback: grpc.requestCallback<_verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>): grpc.ClientUnaryCall;
  
  CreateDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  CreateDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  CreateDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  CreateDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  createDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  createDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  createDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  createDirectPairLink(argument: _verdor_core_v1_CreateDirectPairLinkRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateDirectPairLinkResponse__Output>): grpc.ClientUnaryCall;
  
  GetRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getRuntimeMonitorSnapshot(argument: _verdor_core_v1_GetRuntimeMonitorSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>): grpc.ClientUnaryCall;
  
  Handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  Handshake(argument: _verdor_core_v1_HandshakeRequest, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  handshake(argument: _verdor_core_v1_HandshakeRequest, callback: grpc.requestCallback<_verdor_core_v1_HandshakeResponse__Output>): grpc.ClientUnaryCall;
  
  InstallHarness(argument: _verdor_core_v1_InstallHarnessRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallHarnessResponse__Output>;
  InstallHarness(argument: _verdor_core_v1_InstallHarnessRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallHarnessResponse__Output>;
  installHarness(argument: _verdor_core_v1_InstallHarnessRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallHarnessResponse__Output>;
  installHarness(argument: _verdor_core_v1_InstallHarnessRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_InstallHarnessResponse__Output>;
  
  IssueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  IssueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  IssueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  IssueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  issueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  issueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  issueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  issueDirectCredential(argument: _verdor_core_v1_IssueDirectCredentialRequest, callback: grpc.requestCallback<_verdor_core_v1_IssueDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  
  ListDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  ListDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  ListDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  ListDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  listDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  listDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  listDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  listDirectCredentials(argument: _verdor_core_v1_ListDirectCredentialsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListDirectCredentialsResponse__Output>): grpc.ClientUnaryCall;
  
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  ListHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  listHarnesses(argument: _verdor_core_v1_ListHarnessesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessesResponse__Output>): grpc.ClientUnaryCall;
  
  LogoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  LogoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  LogoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  LogoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  logoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  logoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  logoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  logoutHarness(argument: _verdor_core_v1_LogoutHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_LogoutHarnessResponse__Output>): grpc.ClientUnaryCall;
  
  RevokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  RevokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  RevokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  RevokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  revokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  revokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  revokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  revokeDirectCredential(argument: _verdor_core_v1_RevokeDirectCredentialRequest, callback: grpc.requestCallback<_verdor_core_v1_RevokeDirectCredentialResponse__Output>): grpc.ClientUnaryCall;
  
  SampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  SampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  SampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  SampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  sampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  sampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  sampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  sampleLocalClientProcesses(argument: _verdor_core_v1_SampleLocalClientProcessesRequest, callback: grpc.requestCallback<_verdor_core_v1_SampleLocalClientProcessesResponse__Output>): grpc.ClientUnaryCall;
  
  StartHarnessAuth(argument: _verdor_core_v1_StartHarnessAuthRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_StartHarnessAuthResponse__Output>;
  StartHarnessAuth(argument: _verdor_core_v1_StartHarnessAuthRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_StartHarnessAuthResponse__Output>;
  startHarnessAuth(argument: _verdor_core_v1_StartHarnessAuthRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_StartHarnessAuthResponse__Output>;
  startHarnessAuth(argument: _verdor_core_v1_StartHarnessAuthRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_StartHarnessAuthResponse__Output>;
  
  UninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  UninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  UninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  UninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  uninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  uninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  uninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  uninstallHarness(argument: _verdor_core_v1_UninstallHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_UninstallHarnessResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateDaemon(argument: _verdor_core_v1_UpdateDaemonRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_UpdateDaemonResponse__Output>;
  UpdateDaemon(argument: _verdor_core_v1_UpdateDaemonRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_UpdateDaemonResponse__Output>;
  updateDaemon(argument: _verdor_core_v1_UpdateDaemonRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_UpdateDaemonResponse__Output>;
  updateDaemon(argument: _verdor_core_v1_UpdateDaemonRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_UpdateDaemonResponse__Output>;
  
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  WarmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  warmupHarness(argument: _verdor_core_v1_WarmupHarnessRequest, callback: grpc.requestCallback<_verdor_core_v1_WarmupHarnessResponse__Output>): grpc.ClientUnaryCall;
  
  WatchRuntimeMonitor(argument: _verdor_core_v1_WatchRuntimeMonitorRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_RuntimeMonitorSnapshot__Output>;
  WatchRuntimeMonitor(argument: _verdor_core_v1_WatchRuntimeMonitorRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_RuntimeMonitorSnapshot__Output>;
  watchRuntimeMonitor(argument: _verdor_core_v1_WatchRuntimeMonitorRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_RuntimeMonitorSnapshot__Output>;
  watchRuntimeMonitor(argument: _verdor_core_v1_WatchRuntimeMonitorRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_RuntimeMonitorSnapshot__Output>;
  
}

export interface NodeServiceHandlers extends grpc.UntypedServiceImplementation {
  CheckDaemonUpdate: grpc.handleUnaryCall<_verdor_core_v1_CheckDaemonUpdateRequest__Output, _verdor_core_v1_CheckDaemonUpdateResponse>;
  
  CheckHarnessCatalogUpdates: grpc.handleUnaryCall<_verdor_core_v1_CheckHarnessCatalogUpdatesRequest__Output, _verdor_core_v1_CheckHarnessCatalogUpdatesResponse>;
  
  CreateDirectPairLink: grpc.handleUnaryCall<_verdor_core_v1_CreateDirectPairLinkRequest__Output, _verdor_core_v1_CreateDirectPairLinkResponse>;
  
  GetRuntimeMonitorSnapshot: grpc.handleUnaryCall<_verdor_core_v1_GetRuntimeMonitorSnapshotRequest__Output, _verdor_core_v1_GetRuntimeMonitorSnapshotResponse>;
  
  Handshake: grpc.handleUnaryCall<_verdor_core_v1_HandshakeRequest__Output, _verdor_core_v1_HandshakeResponse>;
  
  InstallHarness: grpc.handleServerStreamingCall<_verdor_core_v1_InstallHarnessRequest__Output, _verdor_core_v1_InstallHarnessResponse>;
  
  IssueDirectCredential: grpc.handleUnaryCall<_verdor_core_v1_IssueDirectCredentialRequest__Output, _verdor_core_v1_IssueDirectCredentialResponse>;
  
  ListDirectCredentials: grpc.handleUnaryCall<_verdor_core_v1_ListDirectCredentialsRequest__Output, _verdor_core_v1_ListDirectCredentialsResponse>;
  
  ListHarnesses: grpc.handleUnaryCall<_verdor_core_v1_ListHarnessesRequest__Output, _verdor_core_v1_ListHarnessesResponse>;
  
  LogoutHarness: grpc.handleUnaryCall<_verdor_core_v1_LogoutHarnessRequest__Output, _verdor_core_v1_LogoutHarnessResponse>;
  
  RevokeDirectCredential: grpc.handleUnaryCall<_verdor_core_v1_RevokeDirectCredentialRequest__Output, _verdor_core_v1_RevokeDirectCredentialResponse>;
  
  SampleLocalClientProcesses: grpc.handleUnaryCall<_verdor_core_v1_SampleLocalClientProcessesRequest__Output, _verdor_core_v1_SampleLocalClientProcessesResponse>;
  
  StartHarnessAuth: grpc.handleServerStreamingCall<_verdor_core_v1_StartHarnessAuthRequest__Output, _verdor_core_v1_StartHarnessAuthResponse>;
  
  UninstallHarness: grpc.handleUnaryCall<_verdor_core_v1_UninstallHarnessRequest__Output, _verdor_core_v1_UninstallHarnessResponse>;
  
  UpdateDaemon: grpc.handleServerStreamingCall<_verdor_core_v1_UpdateDaemonRequest__Output, _verdor_core_v1_UpdateDaemonResponse>;
  
  WarmupHarness: grpc.handleUnaryCall<_verdor_core_v1_WarmupHarnessRequest__Output, _verdor_core_v1_WarmupHarnessResponse>;
  
  WatchRuntimeMonitor: grpc.handleServerStreamingCall<_verdor_core_v1_WatchRuntimeMonitorRequest__Output, _verdor_core_v1_RuntimeMonitorSnapshot>;
  
}

export interface NodeServiceDefinition extends grpc.ServiceDefinition {
  CheckDaemonUpdate: MethodDefinition<_verdor_core_v1_CheckDaemonUpdateRequest, _verdor_core_v1_CheckDaemonUpdateResponse, _verdor_core_v1_CheckDaemonUpdateRequest__Output, _verdor_core_v1_CheckDaemonUpdateResponse__Output>
  CheckHarnessCatalogUpdates: MethodDefinition<_verdor_core_v1_CheckHarnessCatalogUpdatesRequest, _verdor_core_v1_CheckHarnessCatalogUpdatesResponse, _verdor_core_v1_CheckHarnessCatalogUpdatesRequest__Output, _verdor_core_v1_CheckHarnessCatalogUpdatesResponse__Output>
  CreateDirectPairLink: MethodDefinition<_verdor_core_v1_CreateDirectPairLinkRequest, _verdor_core_v1_CreateDirectPairLinkResponse, _verdor_core_v1_CreateDirectPairLinkRequest__Output, _verdor_core_v1_CreateDirectPairLinkResponse__Output>
  GetRuntimeMonitorSnapshot: MethodDefinition<_verdor_core_v1_GetRuntimeMonitorSnapshotRequest, _verdor_core_v1_GetRuntimeMonitorSnapshotResponse, _verdor_core_v1_GetRuntimeMonitorSnapshotRequest__Output, _verdor_core_v1_GetRuntimeMonitorSnapshotResponse__Output>
  Handshake: MethodDefinition<_verdor_core_v1_HandshakeRequest, _verdor_core_v1_HandshakeResponse, _verdor_core_v1_HandshakeRequest__Output, _verdor_core_v1_HandshakeResponse__Output>
  InstallHarness: MethodDefinition<_verdor_core_v1_InstallHarnessRequest, _verdor_core_v1_InstallHarnessResponse, _verdor_core_v1_InstallHarnessRequest__Output, _verdor_core_v1_InstallHarnessResponse__Output>
  IssueDirectCredential: MethodDefinition<_verdor_core_v1_IssueDirectCredentialRequest, _verdor_core_v1_IssueDirectCredentialResponse, _verdor_core_v1_IssueDirectCredentialRequest__Output, _verdor_core_v1_IssueDirectCredentialResponse__Output>
  ListDirectCredentials: MethodDefinition<_verdor_core_v1_ListDirectCredentialsRequest, _verdor_core_v1_ListDirectCredentialsResponse, _verdor_core_v1_ListDirectCredentialsRequest__Output, _verdor_core_v1_ListDirectCredentialsResponse__Output>
  ListHarnesses: MethodDefinition<_verdor_core_v1_ListHarnessesRequest, _verdor_core_v1_ListHarnessesResponse, _verdor_core_v1_ListHarnessesRequest__Output, _verdor_core_v1_ListHarnessesResponse__Output>
  LogoutHarness: MethodDefinition<_verdor_core_v1_LogoutHarnessRequest, _verdor_core_v1_LogoutHarnessResponse, _verdor_core_v1_LogoutHarnessRequest__Output, _verdor_core_v1_LogoutHarnessResponse__Output>
  RevokeDirectCredential: MethodDefinition<_verdor_core_v1_RevokeDirectCredentialRequest, _verdor_core_v1_RevokeDirectCredentialResponse, _verdor_core_v1_RevokeDirectCredentialRequest__Output, _verdor_core_v1_RevokeDirectCredentialResponse__Output>
  SampleLocalClientProcesses: MethodDefinition<_verdor_core_v1_SampleLocalClientProcessesRequest, _verdor_core_v1_SampleLocalClientProcessesResponse, _verdor_core_v1_SampleLocalClientProcessesRequest__Output, _verdor_core_v1_SampleLocalClientProcessesResponse__Output>
  StartHarnessAuth: MethodDefinition<_verdor_core_v1_StartHarnessAuthRequest, _verdor_core_v1_StartHarnessAuthResponse, _verdor_core_v1_StartHarnessAuthRequest__Output, _verdor_core_v1_StartHarnessAuthResponse__Output>
  UninstallHarness: MethodDefinition<_verdor_core_v1_UninstallHarnessRequest, _verdor_core_v1_UninstallHarnessResponse, _verdor_core_v1_UninstallHarnessRequest__Output, _verdor_core_v1_UninstallHarnessResponse__Output>
  UpdateDaemon: MethodDefinition<_verdor_core_v1_UpdateDaemonRequest, _verdor_core_v1_UpdateDaemonResponse, _verdor_core_v1_UpdateDaemonRequest__Output, _verdor_core_v1_UpdateDaemonResponse__Output>
  WarmupHarness: MethodDefinition<_verdor_core_v1_WarmupHarnessRequest, _verdor_core_v1_WarmupHarnessResponse, _verdor_core_v1_WarmupHarnessRequest__Output, _verdor_core_v1_WarmupHarnessResponse__Output>
  WatchRuntimeMonitor: MethodDefinition<_verdor_core_v1_WatchRuntimeMonitorRequest, _verdor_core_v1_RuntimeMonitorSnapshot, _verdor_core_v1_WatchRuntimeMonitorRequest__Output, _verdor_core_v1_RuntimeMonitorSnapshot__Output>
}
