// Original file: proto/verdor/core/v1/config.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { DeleteProviderAuthRequest as _verdor_core_v1_DeleteProviderAuthRequest, DeleteProviderAuthRequest__Output as _verdor_core_v1_DeleteProviderAuthRequest__Output } from '../../../verdor/core/v1/DeleteProviderAuthRequest';
import type { DeleteProviderAuthResponse as _verdor_core_v1_DeleteProviderAuthResponse, DeleteProviderAuthResponse__Output as _verdor_core_v1_DeleteProviderAuthResponse__Output } from '../../../verdor/core/v1/DeleteProviderAuthResponse';
import type { GetConfigSummaryRequest as _verdor_core_v1_GetConfigSummaryRequest, GetConfigSummaryRequest__Output as _verdor_core_v1_GetConfigSummaryRequest__Output } from '../../../verdor/core/v1/GetConfigSummaryRequest';
import type { GetConfigSummaryResponse as _verdor_core_v1_GetConfigSummaryResponse, GetConfigSummaryResponse__Output as _verdor_core_v1_GetConfigSummaryResponse__Output } from '../../../verdor/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsRequest as _verdor_core_v1_GetDiagnosticsRequest, GetDiagnosticsRequest__Output as _verdor_core_v1_GetDiagnosticsRequest__Output } from '../../../verdor/core/v1/GetDiagnosticsRequest';
import type { GetDiagnosticsResponse as _verdor_core_v1_GetDiagnosticsResponse, GetDiagnosticsResponse__Output as _verdor_core_v1_GetDiagnosticsResponse__Output } from '../../../verdor/core/v1/GetDiagnosticsResponse';
import type { GetIdentityRequest as _verdor_core_v1_GetIdentityRequest, GetIdentityRequest__Output as _verdor_core_v1_GetIdentityRequest__Output } from '../../../verdor/core/v1/GetIdentityRequest';
import type { GetIdentityResponse as _verdor_core_v1_GetIdentityResponse, GetIdentityResponse__Output as _verdor_core_v1_GetIdentityResponse__Output } from '../../../verdor/core/v1/GetIdentityResponse';
import type { ListMcpServersRequest as _verdor_core_v1_ListMcpServersRequest, ListMcpServersRequest__Output as _verdor_core_v1_ListMcpServersRequest__Output } from '../../../verdor/core/v1/ListMcpServersRequest';
import type { ListMcpServersResponse as _verdor_core_v1_ListMcpServersResponse, ListMcpServersResponse__Output as _verdor_core_v1_ListMcpServersResponse__Output } from '../../../verdor/core/v1/ListMcpServersResponse';
import type { SetProviderAuthRequest as _verdor_core_v1_SetProviderAuthRequest, SetProviderAuthRequest__Output as _verdor_core_v1_SetProviderAuthRequest__Output } from '../../../verdor/core/v1/SetProviderAuthRequest';
import type { SetProviderAuthResponse as _verdor_core_v1_SetProviderAuthResponse, SetProviderAuthResponse__Output as _verdor_core_v1_SetProviderAuthResponse__Output } from '../../../verdor/core/v1/SetProviderAuthResponse';
import type { TestProviderConnectionRequest as _verdor_core_v1_TestProviderConnectionRequest, TestProviderConnectionRequest__Output as _verdor_core_v1_TestProviderConnectionRequest__Output } from '../../../verdor/core/v1/TestProviderConnectionRequest';
import type { TestProviderConnectionResponse as _verdor_core_v1_TestProviderConnectionResponse, TestProviderConnectionResponse__Output as _verdor_core_v1_TestProviderConnectionResponse__Output } from '../../../verdor/core/v1/TestProviderConnectionResponse';
import type { UpdateHarnessConfigRequest as _verdor_core_v1_UpdateHarnessConfigRequest, UpdateHarnessConfigRequest__Output as _verdor_core_v1_UpdateHarnessConfigRequest__Output } from '../../../verdor/core/v1/UpdateHarnessConfigRequest';
import type { UpdateHarnessConfigResponse as _verdor_core_v1_UpdateHarnessConfigResponse, UpdateHarnessConfigResponse__Output as _verdor_core_v1_UpdateHarnessConfigResponse__Output } from '../../../verdor/core/v1/UpdateHarnessConfigResponse';
import type { UpdateSettingsRequest as _verdor_core_v1_UpdateSettingsRequest, UpdateSettingsRequest__Output as _verdor_core_v1_UpdateSettingsRequest__Output } from '../../../verdor/core/v1/UpdateSettingsRequest';
import type { UpdateSettingsResponse as _verdor_core_v1_UpdateSettingsResponse, UpdateSettingsResponse__Output as _verdor_core_v1_UpdateSettingsResponse__Output } from '../../../verdor/core/v1/UpdateSettingsResponse';
import type { UpsertModelProviderRequest as _verdor_core_v1_UpsertModelProviderRequest, UpsertModelProviderRequest__Output as _verdor_core_v1_UpsertModelProviderRequest__Output } from '../../../verdor/core/v1/UpsertModelProviderRequest';
import type { UpsertModelProviderResponse as _verdor_core_v1_UpsertModelProviderResponse, UpsertModelProviderResponse__Output as _verdor_core_v1_UpsertModelProviderResponse__Output } from '../../../verdor/core/v1/UpsertModelProviderResponse';

export interface ConfigServiceClient extends grpc.Client {
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface ConfigServiceHandlers extends grpc.UntypedServiceImplementation {
  DeleteProviderAuth: grpc.handleUnaryCall<_verdor_core_v1_DeleteProviderAuthRequest__Output, _verdor_core_v1_DeleteProviderAuthResponse>;
  
  GetConfigSummary: grpc.handleUnaryCall<_verdor_core_v1_GetConfigSummaryRequest__Output, _verdor_core_v1_GetConfigSummaryResponse>;
  
  GetDiagnostics: grpc.handleUnaryCall<_verdor_core_v1_GetDiagnosticsRequest__Output, _verdor_core_v1_GetDiagnosticsResponse>;
  
  GetIdentity: grpc.handleUnaryCall<_verdor_core_v1_GetIdentityRequest__Output, _verdor_core_v1_GetIdentityResponse>;
  
  ListMcpServers: grpc.handleUnaryCall<_verdor_core_v1_ListMcpServersRequest__Output, _verdor_core_v1_ListMcpServersResponse>;
  
  SetProviderAuth: grpc.handleUnaryCall<_verdor_core_v1_SetProviderAuthRequest__Output, _verdor_core_v1_SetProviderAuthResponse>;
  
  TestProviderConnection: grpc.handleUnaryCall<_verdor_core_v1_TestProviderConnectionRequest__Output, _verdor_core_v1_TestProviderConnectionResponse>;
  
  UpdateHarnessConfig: grpc.handleUnaryCall<_verdor_core_v1_UpdateHarnessConfigRequest__Output, _verdor_core_v1_UpdateHarnessConfigResponse>;
  
  UpdateSettings: grpc.handleUnaryCall<_verdor_core_v1_UpdateSettingsRequest__Output, _verdor_core_v1_UpdateSettingsResponse>;
  
  UpsertModelProvider: grpc.handleUnaryCall<_verdor_core_v1_UpsertModelProviderRequest__Output, _verdor_core_v1_UpsertModelProviderResponse>;
  
}

export interface ConfigServiceDefinition extends grpc.ServiceDefinition {
  DeleteProviderAuth: MethodDefinition<_verdor_core_v1_DeleteProviderAuthRequest, _verdor_core_v1_DeleteProviderAuthResponse, _verdor_core_v1_DeleteProviderAuthRequest__Output, _verdor_core_v1_DeleteProviderAuthResponse__Output>
  GetConfigSummary: MethodDefinition<_verdor_core_v1_GetConfigSummaryRequest, _verdor_core_v1_GetConfigSummaryResponse, _verdor_core_v1_GetConfigSummaryRequest__Output, _verdor_core_v1_GetConfigSummaryResponse__Output>
  GetDiagnostics: MethodDefinition<_verdor_core_v1_GetDiagnosticsRequest, _verdor_core_v1_GetDiagnosticsResponse, _verdor_core_v1_GetDiagnosticsRequest__Output, _verdor_core_v1_GetDiagnosticsResponse__Output>
  GetIdentity: MethodDefinition<_verdor_core_v1_GetIdentityRequest, _verdor_core_v1_GetIdentityResponse, _verdor_core_v1_GetIdentityRequest__Output, _verdor_core_v1_GetIdentityResponse__Output>
  ListMcpServers: MethodDefinition<_verdor_core_v1_ListMcpServersRequest, _verdor_core_v1_ListMcpServersResponse, _verdor_core_v1_ListMcpServersRequest__Output, _verdor_core_v1_ListMcpServersResponse__Output>
  SetProviderAuth: MethodDefinition<_verdor_core_v1_SetProviderAuthRequest, _verdor_core_v1_SetProviderAuthResponse, _verdor_core_v1_SetProviderAuthRequest__Output, _verdor_core_v1_SetProviderAuthResponse__Output>
  TestProviderConnection: MethodDefinition<_verdor_core_v1_TestProviderConnectionRequest, _verdor_core_v1_TestProviderConnectionResponse, _verdor_core_v1_TestProviderConnectionRequest__Output, _verdor_core_v1_TestProviderConnectionResponse__Output>
  UpdateHarnessConfig: MethodDefinition<_verdor_core_v1_UpdateHarnessConfigRequest, _verdor_core_v1_UpdateHarnessConfigResponse, _verdor_core_v1_UpdateHarnessConfigRequest__Output, _verdor_core_v1_UpdateHarnessConfigResponse__Output>
  UpdateSettings: MethodDefinition<_verdor_core_v1_UpdateSettingsRequest, _verdor_core_v1_UpdateSettingsResponse, _verdor_core_v1_UpdateSettingsRequest__Output, _verdor_core_v1_UpdateSettingsResponse__Output>
  UpsertModelProvider: MethodDefinition<_verdor_core_v1_UpsertModelProviderRequest, _verdor_core_v1_UpsertModelProviderResponse, _verdor_core_v1_UpsertModelProviderRequest__Output, _verdor_core_v1_UpsertModelProviderResponse__Output>
}
