// Original file: proto/verdor/core/v1/automation.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CreateAutomationRequest as _verdor_core_v1_CreateAutomationRequest, CreateAutomationRequest__Output as _verdor_core_v1_CreateAutomationRequest__Output } from '../../../verdor/core/v1/CreateAutomationRequest';
import type { CreateAutomationResponse as _verdor_core_v1_CreateAutomationResponse, CreateAutomationResponse__Output as _verdor_core_v1_CreateAutomationResponse__Output } from '../../../verdor/core/v1/CreateAutomationResponse';
import type { DeleteAutomationRequest as _verdor_core_v1_DeleteAutomationRequest, DeleteAutomationRequest__Output as _verdor_core_v1_DeleteAutomationRequest__Output } from '../../../verdor/core/v1/DeleteAutomationRequest';
import type { DeleteAutomationResponse as _verdor_core_v1_DeleteAutomationResponse, DeleteAutomationResponse__Output as _verdor_core_v1_DeleteAutomationResponse__Output } from '../../../verdor/core/v1/DeleteAutomationResponse';
import type { GetAutomationRequest as _verdor_core_v1_GetAutomationRequest, GetAutomationRequest__Output as _verdor_core_v1_GetAutomationRequest__Output } from '../../../verdor/core/v1/GetAutomationRequest';
import type { GetAutomationResponse as _verdor_core_v1_GetAutomationResponse, GetAutomationResponse__Output as _verdor_core_v1_GetAutomationResponse__Output } from '../../../verdor/core/v1/GetAutomationResponse';
import type { GetAutomationRunRequest as _verdor_core_v1_GetAutomationRunRequest, GetAutomationRunRequest__Output as _verdor_core_v1_GetAutomationRunRequest__Output } from '../../../verdor/core/v1/GetAutomationRunRequest';
import type { GetAutomationRunResponse as _verdor_core_v1_GetAutomationRunResponse, GetAutomationRunResponse__Output as _verdor_core_v1_GetAutomationRunResponse__Output } from '../../../verdor/core/v1/GetAutomationRunResponse';
import type { ListAutomationRunsRequest as _verdor_core_v1_ListAutomationRunsRequest, ListAutomationRunsRequest__Output as _verdor_core_v1_ListAutomationRunsRequest__Output } from '../../../verdor/core/v1/ListAutomationRunsRequest';
import type { ListAutomationRunsResponse as _verdor_core_v1_ListAutomationRunsResponse, ListAutomationRunsResponse__Output as _verdor_core_v1_ListAutomationRunsResponse__Output } from '../../../verdor/core/v1/ListAutomationRunsResponse';
import type { ListAutomationsRequest as _verdor_core_v1_ListAutomationsRequest, ListAutomationsRequest__Output as _verdor_core_v1_ListAutomationsRequest__Output } from '../../../verdor/core/v1/ListAutomationsRequest';
import type { ListAutomationsResponse as _verdor_core_v1_ListAutomationsResponse, ListAutomationsResponse__Output as _verdor_core_v1_ListAutomationsResponse__Output } from '../../../verdor/core/v1/ListAutomationsResponse';
import type { PreviewAutomationScheduleRequest as _verdor_core_v1_PreviewAutomationScheduleRequest, PreviewAutomationScheduleRequest__Output as _verdor_core_v1_PreviewAutomationScheduleRequest__Output } from '../../../verdor/core/v1/PreviewAutomationScheduleRequest';
import type { PreviewAutomationScheduleResponse as _verdor_core_v1_PreviewAutomationScheduleResponse, PreviewAutomationScheduleResponse__Output as _verdor_core_v1_PreviewAutomationScheduleResponse__Output } from '../../../verdor/core/v1/PreviewAutomationScheduleResponse';
import type { RotateAutomationWebhookSecretRequest as _verdor_core_v1_RotateAutomationWebhookSecretRequest, RotateAutomationWebhookSecretRequest__Output as _verdor_core_v1_RotateAutomationWebhookSecretRequest__Output } from '../../../verdor/core/v1/RotateAutomationWebhookSecretRequest';
import type { RotateAutomationWebhookSecretResponse as _verdor_core_v1_RotateAutomationWebhookSecretResponse, RotateAutomationWebhookSecretResponse__Output as _verdor_core_v1_RotateAutomationWebhookSecretResponse__Output } from '../../../verdor/core/v1/RotateAutomationWebhookSecretResponse';
import type { RunAutomationRequest as _verdor_core_v1_RunAutomationRequest, RunAutomationRequest__Output as _verdor_core_v1_RunAutomationRequest__Output } from '../../../verdor/core/v1/RunAutomationRequest';
import type { RunAutomationResponse as _verdor_core_v1_RunAutomationResponse, RunAutomationResponse__Output as _verdor_core_v1_RunAutomationResponse__Output } from '../../../verdor/core/v1/RunAutomationResponse';
import type { UpdateAutomationRequest as _verdor_core_v1_UpdateAutomationRequest, UpdateAutomationRequest__Output as _verdor_core_v1_UpdateAutomationRequest__Output } from '../../../verdor/core/v1/UpdateAutomationRequest';
import type { UpdateAutomationResponse as _verdor_core_v1_UpdateAutomationResponse, UpdateAutomationResponse__Output as _verdor_core_v1_UpdateAutomationResponse__Output } from '../../../verdor/core/v1/UpdateAutomationResponse';

export interface AutomationServiceClient extends grpc.Client {
  CreateAutomation(argument: _verdor_core_v1_CreateAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  CreateAutomation(argument: _verdor_core_v1_CreateAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  CreateAutomation(argument: _verdor_core_v1_CreateAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  CreateAutomation(argument: _verdor_core_v1_CreateAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  createAutomation(argument: _verdor_core_v1_CreateAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  createAutomation(argument: _verdor_core_v1_CreateAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  createAutomation(argument: _verdor_core_v1_CreateAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  createAutomation(argument: _verdor_core_v1_CreateAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateAutomationResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  DeleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  DeleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  DeleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  deleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  deleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  deleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  deleteAutomation(argument: _verdor_core_v1_DeleteAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteAutomationResponse__Output>): grpc.ClientUnaryCall;
  
  GetAutomation(argument: _verdor_core_v1_GetAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  GetAutomation(argument: _verdor_core_v1_GetAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  GetAutomation(argument: _verdor_core_v1_GetAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  GetAutomation(argument: _verdor_core_v1_GetAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  getAutomation(argument: _verdor_core_v1_GetAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  getAutomation(argument: _verdor_core_v1_GetAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  getAutomation(argument: _verdor_core_v1_GetAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  getAutomation(argument: _verdor_core_v1_GetAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationResponse__Output>): grpc.ClientUnaryCall;
  
  GetAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  GetAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  GetAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  GetAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  getAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  getAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  getAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  getAutomationRun(argument: _verdor_core_v1_GetAutomationRunRequest, callback: grpc.requestCallback<_verdor_core_v1_GetAutomationRunResponse__Output>): grpc.ClientUnaryCall;
  
  ListAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  listAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  listAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  listAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  listAutomationRuns(argument: _verdor_core_v1_ListAutomationRunsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationRunsResponse__Output>): grpc.ClientUnaryCall;
  
  ListAutomations(argument: _verdor_core_v1_ListAutomationsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomations(argument: _verdor_core_v1_ListAutomationsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomations(argument: _verdor_core_v1_ListAutomationsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  ListAutomations(argument: _verdor_core_v1_ListAutomationsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  listAutomations(argument: _verdor_core_v1_ListAutomationsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  listAutomations(argument: _verdor_core_v1_ListAutomationsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  listAutomations(argument: _verdor_core_v1_ListAutomationsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  listAutomations(argument: _verdor_core_v1_ListAutomationsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListAutomationsResponse__Output>): grpc.ClientUnaryCall;
  
  PreviewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  PreviewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  PreviewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  PreviewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  previewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  previewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  previewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  previewAutomationSchedule(argument: _verdor_core_v1_PreviewAutomationScheduleRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewAutomationScheduleResponse__Output>): grpc.ClientUnaryCall;
  
  RotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  RotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  RotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  RotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  rotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  rotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  rotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  rotateAutomationWebhookSecret(argument: _verdor_core_v1_RotateAutomationWebhookSecretRequest, callback: grpc.requestCallback<_verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>): grpc.ClientUnaryCall;
  
  RunAutomation(argument: _verdor_core_v1_RunAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  RunAutomation(argument: _verdor_core_v1_RunAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  RunAutomation(argument: _verdor_core_v1_RunAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  RunAutomation(argument: _verdor_core_v1_RunAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  runAutomation(argument: _verdor_core_v1_RunAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  runAutomation(argument: _verdor_core_v1_RunAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  runAutomation(argument: _verdor_core_v1_RunAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  runAutomation(argument: _verdor_core_v1_RunAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_RunAutomationResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  UpdateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  UpdateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  UpdateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  updateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  updateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  updateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  updateAutomation(argument: _verdor_core_v1_UpdateAutomationRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateAutomationResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface AutomationServiceHandlers extends grpc.UntypedServiceImplementation {
  CreateAutomation: grpc.handleUnaryCall<_verdor_core_v1_CreateAutomationRequest__Output, _verdor_core_v1_CreateAutomationResponse>;
  
  DeleteAutomation: grpc.handleUnaryCall<_verdor_core_v1_DeleteAutomationRequest__Output, _verdor_core_v1_DeleteAutomationResponse>;
  
  GetAutomation: grpc.handleUnaryCall<_verdor_core_v1_GetAutomationRequest__Output, _verdor_core_v1_GetAutomationResponse>;
  
  GetAutomationRun: grpc.handleUnaryCall<_verdor_core_v1_GetAutomationRunRequest__Output, _verdor_core_v1_GetAutomationRunResponse>;
  
  ListAutomationRuns: grpc.handleUnaryCall<_verdor_core_v1_ListAutomationRunsRequest__Output, _verdor_core_v1_ListAutomationRunsResponse>;
  
  ListAutomations: grpc.handleUnaryCall<_verdor_core_v1_ListAutomationsRequest__Output, _verdor_core_v1_ListAutomationsResponse>;
  
  PreviewAutomationSchedule: grpc.handleUnaryCall<_verdor_core_v1_PreviewAutomationScheduleRequest__Output, _verdor_core_v1_PreviewAutomationScheduleResponse>;
  
  RotateAutomationWebhookSecret: grpc.handleUnaryCall<_verdor_core_v1_RotateAutomationWebhookSecretRequest__Output, _verdor_core_v1_RotateAutomationWebhookSecretResponse>;
  
  RunAutomation: grpc.handleUnaryCall<_verdor_core_v1_RunAutomationRequest__Output, _verdor_core_v1_RunAutomationResponse>;
  
  UpdateAutomation: grpc.handleUnaryCall<_verdor_core_v1_UpdateAutomationRequest__Output, _verdor_core_v1_UpdateAutomationResponse>;
  
}

export interface AutomationServiceDefinition extends grpc.ServiceDefinition {
  CreateAutomation: MethodDefinition<_verdor_core_v1_CreateAutomationRequest, _verdor_core_v1_CreateAutomationResponse, _verdor_core_v1_CreateAutomationRequest__Output, _verdor_core_v1_CreateAutomationResponse__Output>
  DeleteAutomation: MethodDefinition<_verdor_core_v1_DeleteAutomationRequest, _verdor_core_v1_DeleteAutomationResponse, _verdor_core_v1_DeleteAutomationRequest__Output, _verdor_core_v1_DeleteAutomationResponse__Output>
  GetAutomation: MethodDefinition<_verdor_core_v1_GetAutomationRequest, _verdor_core_v1_GetAutomationResponse, _verdor_core_v1_GetAutomationRequest__Output, _verdor_core_v1_GetAutomationResponse__Output>
  GetAutomationRun: MethodDefinition<_verdor_core_v1_GetAutomationRunRequest, _verdor_core_v1_GetAutomationRunResponse, _verdor_core_v1_GetAutomationRunRequest__Output, _verdor_core_v1_GetAutomationRunResponse__Output>
  ListAutomationRuns: MethodDefinition<_verdor_core_v1_ListAutomationRunsRequest, _verdor_core_v1_ListAutomationRunsResponse, _verdor_core_v1_ListAutomationRunsRequest__Output, _verdor_core_v1_ListAutomationRunsResponse__Output>
  ListAutomations: MethodDefinition<_verdor_core_v1_ListAutomationsRequest, _verdor_core_v1_ListAutomationsResponse, _verdor_core_v1_ListAutomationsRequest__Output, _verdor_core_v1_ListAutomationsResponse__Output>
  PreviewAutomationSchedule: MethodDefinition<_verdor_core_v1_PreviewAutomationScheduleRequest, _verdor_core_v1_PreviewAutomationScheduleResponse, _verdor_core_v1_PreviewAutomationScheduleRequest__Output, _verdor_core_v1_PreviewAutomationScheduleResponse__Output>
  RotateAutomationWebhookSecret: MethodDefinition<_verdor_core_v1_RotateAutomationWebhookSecretRequest, _verdor_core_v1_RotateAutomationWebhookSecretResponse, _verdor_core_v1_RotateAutomationWebhookSecretRequest__Output, _verdor_core_v1_RotateAutomationWebhookSecretResponse__Output>
  RunAutomation: MethodDefinition<_verdor_core_v1_RunAutomationRequest, _verdor_core_v1_RunAutomationResponse, _verdor_core_v1_RunAutomationRequest__Output, _verdor_core_v1_RunAutomationResponse__Output>
  UpdateAutomation: MethodDefinition<_verdor_core_v1_UpdateAutomationRequest, _verdor_core_v1_UpdateAutomationResponse, _verdor_core_v1_UpdateAutomationRequest__Output, _verdor_core_v1_UpdateAutomationResponse__Output>
}
