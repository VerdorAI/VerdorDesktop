// Original file: proto/verdor/core/v1/workspace.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CompleteMentionRequest as _verdor_core_v1_CompleteMentionRequest, CompleteMentionRequest__Output as _verdor_core_v1_CompleteMentionRequest__Output } from '../../../verdor/core/v1/CompleteMentionRequest';
import type { CompleteMentionResponse as _verdor_core_v1_CompleteMentionResponse, CompleteMentionResponse__Output as _verdor_core_v1_CompleteMentionResponse__Output } from '../../../verdor/core/v1/CompleteMentionResponse';
import type { CreateWorktreeRequest as _verdor_core_v1_CreateWorktreeRequest, CreateWorktreeRequest__Output as _verdor_core_v1_CreateWorktreeRequest__Output } from '../../../verdor/core/v1/CreateWorktreeRequest';
import type { CreateWorktreeResponse as _verdor_core_v1_CreateWorktreeResponse, CreateWorktreeResponse__Output as _verdor_core_v1_CreateWorktreeResponse__Output } from '../../../verdor/core/v1/CreateWorktreeResponse';
import type { GetGitStatusRequest as _verdor_core_v1_GetGitStatusRequest, GetGitStatusRequest__Output as _verdor_core_v1_GetGitStatusRequest__Output } from '../../../verdor/core/v1/GetGitStatusRequest';
import type { GetGitStatusResponse as _verdor_core_v1_GetGitStatusResponse, GetGitStatusResponse__Output as _verdor_core_v1_GetGitStatusResponse__Output } from '../../../verdor/core/v1/GetGitStatusResponse';
import type { ListCommandsRequest as _verdor_core_v1_ListCommandsRequest, ListCommandsRequest__Output as _verdor_core_v1_ListCommandsRequest__Output } from '../../../verdor/core/v1/ListCommandsRequest';
import type { ListCommandsResponse as _verdor_core_v1_ListCommandsResponse, ListCommandsResponse__Output as _verdor_core_v1_ListCommandsResponse__Output } from '../../../verdor/core/v1/ListCommandsResponse';
import type { ListSkillsRequest as _verdor_core_v1_ListSkillsRequest, ListSkillsRequest__Output as _verdor_core_v1_ListSkillsRequest__Output } from '../../../verdor/core/v1/ListSkillsRequest';
import type { ListSkillsResponse as _verdor_core_v1_ListSkillsResponse, ListSkillsResponse__Output as _verdor_core_v1_ListSkillsResponse__Output } from '../../../verdor/core/v1/ListSkillsResponse';
import type { ListWorktreesRequest as _verdor_core_v1_ListWorktreesRequest, ListWorktreesRequest__Output as _verdor_core_v1_ListWorktreesRequest__Output } from '../../../verdor/core/v1/ListWorktreesRequest';
import type { ListWorktreesResponse as _verdor_core_v1_ListWorktreesResponse, ListWorktreesResponse__Output as _verdor_core_v1_ListWorktreesResponse__Output } from '../../../verdor/core/v1/ListWorktreesResponse';
import type { RemoveWorktreeRequest as _verdor_core_v1_RemoveWorktreeRequest, RemoveWorktreeRequest__Output as _verdor_core_v1_RemoveWorktreeRequest__Output } from '../../../verdor/core/v1/RemoveWorktreeRequest';
import type { RemoveWorktreeResponse as _verdor_core_v1_RemoveWorktreeResponse, RemoveWorktreeResponse__Output as _verdor_core_v1_RemoveWorktreeResponse__Output } from '../../../verdor/core/v1/RemoveWorktreeResponse';

export interface WorkspaceServiceClient extends grpc.Client {
  CompleteMention(argument: _verdor_core_v1_CompleteMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  CompleteMention(argument: _verdor_core_v1_CompleteMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  CompleteMention(argument: _verdor_core_v1_CompleteMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  CompleteMention(argument: _verdor_core_v1_CompleteMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  completeMention(argument: _verdor_core_v1_CompleteMentionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  completeMention(argument: _verdor_core_v1_CompleteMentionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  completeMention(argument: _verdor_core_v1_CompleteMentionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  completeMention(argument: _verdor_core_v1_CompleteMentionRequest, callback: grpc.requestCallback<_verdor_core_v1_CompleteMentionResponse__Output>): grpc.ClientUnaryCall;
  
  CreateWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  CreateWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  CreateWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  CreateWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  createWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  createWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  createWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  createWorktree(argument: _verdor_core_v1_CreateWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateWorktreeResponse__Output>): grpc.ClientUnaryCall;
  
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  
  ListSkills(argument: _verdor_core_v1_ListSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  ListSkills(argument: _verdor_core_v1_ListSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  ListSkills(argument: _verdor_core_v1_ListSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  ListSkills(argument: _verdor_core_v1_ListSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  listSkills(argument: _verdor_core_v1_ListSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  listSkills(argument: _verdor_core_v1_ListSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  listSkills(argument: _verdor_core_v1_ListSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  listSkills(argument: _verdor_core_v1_ListSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSkillsResponse__Output>): grpc.ClientUnaryCall;
  
  ListWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  ListWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  ListWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  ListWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  listWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  listWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  listWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  listWorktrees(argument: _verdor_core_v1_ListWorktreesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListWorktreesResponse__Output>): grpc.ClientUnaryCall;
  
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface WorkspaceServiceHandlers extends grpc.UntypedServiceImplementation {
  CompleteMention: grpc.handleUnaryCall<_verdor_core_v1_CompleteMentionRequest__Output, _verdor_core_v1_CompleteMentionResponse>;
  
  CreateWorktree: grpc.handleUnaryCall<_verdor_core_v1_CreateWorktreeRequest__Output, _verdor_core_v1_CreateWorktreeResponse>;
  
  GetGitStatus: grpc.handleUnaryCall<_verdor_core_v1_GetGitStatusRequest__Output, _verdor_core_v1_GetGitStatusResponse>;
  
  ListCommands: grpc.handleUnaryCall<_verdor_core_v1_ListCommandsRequest__Output, _verdor_core_v1_ListCommandsResponse>;
  
  ListSkills: grpc.handleUnaryCall<_verdor_core_v1_ListSkillsRequest__Output, _verdor_core_v1_ListSkillsResponse>;
  
  ListWorktrees: grpc.handleUnaryCall<_verdor_core_v1_ListWorktreesRequest__Output, _verdor_core_v1_ListWorktreesResponse>;
  
  RemoveWorktree: grpc.handleUnaryCall<_verdor_core_v1_RemoveWorktreeRequest__Output, _verdor_core_v1_RemoveWorktreeResponse>;
  
}

export interface WorkspaceServiceDefinition extends grpc.ServiceDefinition {
  CompleteMention: MethodDefinition<_verdor_core_v1_CompleteMentionRequest, _verdor_core_v1_CompleteMentionResponse, _verdor_core_v1_CompleteMentionRequest__Output, _verdor_core_v1_CompleteMentionResponse__Output>
  CreateWorktree: MethodDefinition<_verdor_core_v1_CreateWorktreeRequest, _verdor_core_v1_CreateWorktreeResponse, _verdor_core_v1_CreateWorktreeRequest__Output, _verdor_core_v1_CreateWorktreeResponse__Output>
  GetGitStatus: MethodDefinition<_verdor_core_v1_GetGitStatusRequest, _verdor_core_v1_GetGitStatusResponse, _verdor_core_v1_GetGitStatusRequest__Output, _verdor_core_v1_GetGitStatusResponse__Output>
  ListCommands: MethodDefinition<_verdor_core_v1_ListCommandsRequest, _verdor_core_v1_ListCommandsResponse, _verdor_core_v1_ListCommandsRequest__Output, _verdor_core_v1_ListCommandsResponse__Output>
  ListSkills: MethodDefinition<_verdor_core_v1_ListSkillsRequest, _verdor_core_v1_ListSkillsResponse, _verdor_core_v1_ListSkillsRequest__Output, _verdor_core_v1_ListSkillsResponse__Output>
  ListWorktrees: MethodDefinition<_verdor_core_v1_ListWorktreesRequest, _verdor_core_v1_ListWorktreesResponse, _verdor_core_v1_ListWorktreesRequest__Output, _verdor_core_v1_ListWorktreesResponse__Output>
  RemoveWorktree: MethodDefinition<_verdor_core_v1_RemoveWorktreeRequest, _verdor_core_v1_RemoveWorktreeResponse, _verdor_core_v1_RemoveWorktreeRequest__Output, _verdor_core_v1_RemoveWorktreeResponse__Output>
}
