// Original file: proto/verdor/core/v1/project.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { AddWorkspaceToSessionRequest as _verdor_core_v1_AddWorkspaceToSessionRequest, AddWorkspaceToSessionRequest__Output as _verdor_core_v1_AddWorkspaceToSessionRequest__Output } from '../../../verdor/core/v1/AddWorkspaceToSessionRequest';
import type { AddWorkspaceToSessionResponse as _verdor_core_v1_AddWorkspaceToSessionResponse, AddWorkspaceToSessionResponse__Output as _verdor_core_v1_AddWorkspaceToSessionResponse__Output } from '../../../verdor/core/v1/AddWorkspaceToSessionResponse';
import type { ApplyRepoNameRequest as _verdor_core_v1_ApplyRepoNameRequest, ApplyRepoNameRequest__Output as _verdor_core_v1_ApplyRepoNameRequest__Output } from '../../../verdor/core/v1/ApplyRepoNameRequest';
import type { ApplyRepoNameResponse as _verdor_core_v1_ApplyRepoNameResponse, ApplyRepoNameResponse__Output as _verdor_core_v1_ApplyRepoNameResponse__Output } from '../../../verdor/core/v1/ApplyRepoNameResponse';
import type { AttachProjectMountRequest as _verdor_core_v1_AttachProjectMountRequest, AttachProjectMountRequest__Output as _verdor_core_v1_AttachProjectMountRequest__Output } from '../../../verdor/core/v1/AttachProjectMountRequest';
import type { AttachProjectMountResponse as _verdor_core_v1_AttachProjectMountResponse, AttachProjectMountResponse__Output as _verdor_core_v1_AttachProjectMountResponse__Output } from '../../../verdor/core/v1/AttachProjectMountResponse';
import type { AttachTempCloneMountRequest as _verdor_core_v1_AttachTempCloneMountRequest, AttachTempCloneMountRequest__Output as _verdor_core_v1_AttachTempCloneMountRequest__Output } from '../../../verdor/core/v1/AttachTempCloneMountRequest';
import type { AttachTempCloneMountResponse as _verdor_core_v1_AttachTempCloneMountResponse, AttachTempCloneMountResponse__Output as _verdor_core_v1_AttachTempCloneMountResponse__Output } from '../../../verdor/core/v1/AttachTempCloneMountResponse';
import type { BatchUpdateRepoTagsRequest as _verdor_core_v1_BatchUpdateRepoTagsRequest, BatchUpdateRepoTagsRequest__Output as _verdor_core_v1_BatchUpdateRepoTagsRequest__Output } from '../../../verdor/core/v1/BatchUpdateRepoTagsRequest';
import type { BatchUpdateRepoTagsResponse as _verdor_core_v1_BatchUpdateRepoTagsResponse, BatchUpdateRepoTagsResponse__Output as _verdor_core_v1_BatchUpdateRepoTagsResponse__Output } from '../../../verdor/core/v1/BatchUpdateRepoTagsResponse';
import type { CreateProjectRequest as _verdor_core_v1_CreateProjectRequest, CreateProjectRequest__Output as _verdor_core_v1_CreateProjectRequest__Output } from '../../../verdor/core/v1/CreateProjectRequest';
import type { CreateProjectResponse as _verdor_core_v1_CreateProjectResponse, CreateProjectResponse__Output as _verdor_core_v1_CreateProjectResponse__Output } from '../../../verdor/core/v1/CreateProjectResponse';
import type { DeleteProjectRequest as _verdor_core_v1_DeleteProjectRequest, DeleteProjectRequest__Output as _verdor_core_v1_DeleteProjectRequest__Output } from '../../../verdor/core/v1/DeleteProjectRequest';
import type { DeleteProjectResponse as _verdor_core_v1_DeleteProjectResponse, DeleteProjectResponse__Output as _verdor_core_v1_DeleteProjectResponse__Output } from '../../../verdor/core/v1/DeleteProjectResponse';
import type { DeleteWorkspacePresetRequest as _verdor_core_v1_DeleteWorkspacePresetRequest, DeleteWorkspacePresetRequest__Output as _verdor_core_v1_DeleteWorkspacePresetRequest__Output } from '../../../verdor/core/v1/DeleteWorkspacePresetRequest';
import type { DeleteWorkspacePresetResponse as _verdor_core_v1_DeleteWorkspacePresetResponse, DeleteWorkspacePresetResponse__Output as _verdor_core_v1_DeleteWorkspacePresetResponse__Output } from '../../../verdor/core/v1/DeleteWorkspacePresetResponse';
import type { DetachProjectMountRequest as _verdor_core_v1_DetachProjectMountRequest, DetachProjectMountRequest__Output as _verdor_core_v1_DetachProjectMountRequest__Output } from '../../../verdor/core/v1/DetachProjectMountRequest';
import type { DetachProjectMountResponse as _verdor_core_v1_DetachProjectMountResponse, DetachProjectMountResponse__Output as _verdor_core_v1_DetachProjectMountResponse__Output } from '../../../verdor/core/v1/DetachProjectMountResponse';
import type { DiscoverProjectWorktreesRequest as _verdor_core_v1_DiscoverProjectWorktreesRequest, DiscoverProjectWorktreesRequest__Output as _verdor_core_v1_DiscoverProjectWorktreesRequest__Output } from '../../../verdor/core/v1/DiscoverProjectWorktreesRequest';
import type { DiscoverProjectWorktreesResponse as _verdor_core_v1_DiscoverProjectWorktreesResponse, DiscoverProjectWorktreesResponse__Output as _verdor_core_v1_DiscoverProjectWorktreesResponse__Output } from '../../../verdor/core/v1/DiscoverProjectWorktreesResponse';
import type { GetProjectRequest as _verdor_core_v1_GetProjectRequest, GetProjectRequest__Output as _verdor_core_v1_GetProjectRequest__Output } from '../../../verdor/core/v1/GetProjectRequest';
import type { GetProjectResponse as _verdor_core_v1_GetProjectResponse, GetProjectResponse__Output as _verdor_core_v1_GetProjectResponse__Output } from '../../../verdor/core/v1/GetProjectResponse';
import type { InspectRegisteredRepoRequest as _verdor_core_v1_InspectRegisteredRepoRequest, InspectRegisteredRepoRequest__Output as _verdor_core_v1_InspectRegisteredRepoRequest__Output } from '../../../verdor/core/v1/InspectRegisteredRepoRequest';
import type { InspectRegisteredRepoResponse as _verdor_core_v1_InspectRegisteredRepoResponse, InspectRegisteredRepoResponse__Output as _verdor_core_v1_InspectRegisteredRepoResponse__Output } from '../../../verdor/core/v1/InspectRegisteredRepoResponse';
import type { InspectTempCloneMountRequest as _verdor_core_v1_InspectTempCloneMountRequest, InspectTempCloneMountRequest__Output as _verdor_core_v1_InspectTempCloneMountRequest__Output } from '../../../verdor/core/v1/InspectTempCloneMountRequest';
import type { InspectTempCloneMountResponse as _verdor_core_v1_InspectTempCloneMountResponse, InspectTempCloneMountResponse__Output as _verdor_core_v1_InspectTempCloneMountResponse__Output } from '../../../verdor/core/v1/InspectTempCloneMountResponse';
import type { ListProjectsRequest as _verdor_core_v1_ListProjectsRequest, ListProjectsRequest__Output as _verdor_core_v1_ListProjectsRequest__Output } from '../../../verdor/core/v1/ListProjectsRequest';
import type { ListProjectsResponse as _verdor_core_v1_ListProjectsResponse, ListProjectsResponse__Output as _verdor_core_v1_ListProjectsResponse__Output } from '../../../verdor/core/v1/ListProjectsResponse';
import type { ListRegisteredReposRequest as _verdor_core_v1_ListRegisteredReposRequest, ListRegisteredReposRequest__Output as _verdor_core_v1_ListRegisteredReposRequest__Output } from '../../../verdor/core/v1/ListRegisteredReposRequest';
import type { ListRegisteredReposResponse as _verdor_core_v1_ListRegisteredReposResponse, ListRegisteredReposResponse__Output as _verdor_core_v1_ListRegisteredReposResponse__Output } from '../../../verdor/core/v1/ListRegisteredReposResponse';
import type { ListWorkspacePresetsRequest as _verdor_core_v1_ListWorkspacePresetsRequest, ListWorkspacePresetsRequest__Output as _verdor_core_v1_ListWorkspacePresetsRequest__Output } from '../../../verdor/core/v1/ListWorkspacePresetsRequest';
import type { ListWorkspacePresetsResponse as _verdor_core_v1_ListWorkspacePresetsResponse, ListWorkspacePresetsResponse__Output as _verdor_core_v1_ListWorkspacePresetsResponse__Output } from '../../../verdor/core/v1/ListWorkspacePresetsResponse';
import type { PromoteTempCloneMountRequest as _verdor_core_v1_PromoteTempCloneMountRequest, PromoteTempCloneMountRequest__Output as _verdor_core_v1_PromoteTempCloneMountRequest__Output } from '../../../verdor/core/v1/PromoteTempCloneMountRequest';
import type { PromoteTempCloneMountResponse as _verdor_core_v1_PromoteTempCloneMountResponse, PromoteTempCloneMountResponse__Output as _verdor_core_v1_PromoteTempCloneMountResponse__Output } from '../../../verdor/core/v1/PromoteTempCloneMountResponse';
import type { RegisterRepoRequest as _verdor_core_v1_RegisterRepoRequest, RegisterRepoRequest__Output as _verdor_core_v1_RegisterRepoRequest__Output } from '../../../verdor/core/v1/RegisterRepoRequest';
import type { RegisterRepoResponse as _verdor_core_v1_RegisterRepoResponse, RegisterRepoResponse__Output as _verdor_core_v1_RegisterRepoResponse__Output } from '../../../verdor/core/v1/RegisterRepoResponse';
import type { SaveWorkspacePresetRequest as _verdor_core_v1_SaveWorkspacePresetRequest, SaveWorkspacePresetRequest__Output as _verdor_core_v1_SaveWorkspacePresetRequest__Output } from '../../../verdor/core/v1/SaveWorkspacePresetRequest';
import type { SaveWorkspacePresetResponse as _verdor_core_v1_SaveWorkspacePresetResponse, SaveWorkspacePresetResponse__Output as _verdor_core_v1_SaveWorkspacePresetResponse__Output } from '../../../verdor/core/v1/SaveWorkspacePresetResponse';
import type { SuggestRepoDescriptionRequest as _verdor_core_v1_SuggestRepoDescriptionRequest, SuggestRepoDescriptionRequest__Output as _verdor_core_v1_SuggestRepoDescriptionRequest__Output } from '../../../verdor/core/v1/SuggestRepoDescriptionRequest';
import type { SuggestRepoDescriptionResponse as _verdor_core_v1_SuggestRepoDescriptionResponse, SuggestRepoDescriptionResponse__Output as _verdor_core_v1_SuggestRepoDescriptionResponse__Output } from '../../../verdor/core/v1/SuggestRepoDescriptionResponse';
import type { SuggestRepoNameRequest as _verdor_core_v1_SuggestRepoNameRequest, SuggestRepoNameRequest__Output as _verdor_core_v1_SuggestRepoNameRequest__Output } from '../../../verdor/core/v1/SuggestRepoNameRequest';
import type { SuggestRepoNameResponse as _verdor_core_v1_SuggestRepoNameResponse, SuggestRepoNameResponse__Output as _verdor_core_v1_SuggestRepoNameResponse__Output } from '../../../verdor/core/v1/SuggestRepoNameResponse';
import type { SwitchMountWorktreeRequest as _verdor_core_v1_SwitchMountWorktreeRequest, SwitchMountWorktreeRequest__Output as _verdor_core_v1_SwitchMountWorktreeRequest__Output } from '../../../verdor/core/v1/SwitchMountWorktreeRequest';
import type { SwitchMountWorktreeResponse as _verdor_core_v1_SwitchMountWorktreeResponse, SwitchMountWorktreeResponse__Output as _verdor_core_v1_SwitchMountWorktreeResponse__Output } from '../../../verdor/core/v1/SwitchMountWorktreeResponse';
import type { TranslateProjectPathsRequest as _verdor_core_v1_TranslateProjectPathsRequest, TranslateProjectPathsRequest__Output as _verdor_core_v1_TranslateProjectPathsRequest__Output } from '../../../verdor/core/v1/TranslateProjectPathsRequest';
import type { TranslateProjectPathsResponse as _verdor_core_v1_TranslateProjectPathsResponse, TranslateProjectPathsResponse__Output as _verdor_core_v1_TranslateProjectPathsResponse__Output } from '../../../verdor/core/v1/TranslateProjectPathsResponse';
import type { UnarchiveProjectRequest as _verdor_core_v1_UnarchiveProjectRequest, UnarchiveProjectRequest__Output as _verdor_core_v1_UnarchiveProjectRequest__Output } from '../../../verdor/core/v1/UnarchiveProjectRequest';
import type { UnarchiveProjectResponse as _verdor_core_v1_UnarchiveProjectResponse, UnarchiveProjectResponse__Output as _verdor_core_v1_UnarchiveProjectResponse__Output } from '../../../verdor/core/v1/UnarchiveProjectResponse';
import type { UnregisterRepoRequest as _verdor_core_v1_UnregisterRepoRequest, UnregisterRepoRequest__Output as _verdor_core_v1_UnregisterRepoRequest__Output } from '../../../verdor/core/v1/UnregisterRepoRequest';
import type { UnregisterRepoResponse as _verdor_core_v1_UnregisterRepoResponse, UnregisterRepoResponse__Output as _verdor_core_v1_UnregisterRepoResponse__Output } from '../../../verdor/core/v1/UnregisterRepoResponse';
import type { UpdateProjectMountOptionsRequest as _verdor_core_v1_UpdateProjectMountOptionsRequest, UpdateProjectMountOptionsRequest__Output as _verdor_core_v1_UpdateProjectMountOptionsRequest__Output } from '../../../verdor/core/v1/UpdateProjectMountOptionsRequest';
import type { UpdateProjectMountOptionsResponse as _verdor_core_v1_UpdateProjectMountOptionsResponse, UpdateProjectMountOptionsResponse__Output as _verdor_core_v1_UpdateProjectMountOptionsResponse__Output } from '../../../verdor/core/v1/UpdateProjectMountOptionsResponse';
import type { UpdateRegisteredRepoRequest as _verdor_core_v1_UpdateRegisteredRepoRequest, UpdateRegisteredRepoRequest__Output as _verdor_core_v1_UpdateRegisteredRepoRequest__Output } from '../../../verdor/core/v1/UpdateRegisteredRepoRequest';
import type { UpdateRegisteredRepoResponse as _verdor_core_v1_UpdateRegisteredRepoResponse, UpdateRegisteredRepoResponse__Output as _verdor_core_v1_UpdateRegisteredRepoResponse__Output } from '../../../verdor/core/v1/UpdateRegisteredRepoResponse';

export interface ProjectServiceClient extends grpc.Client {
  AddWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  AddWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  AddWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  AddWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  addWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  addWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  addWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  addWorkspaceToSession(argument: _verdor_core_v1_AddWorkspaceToSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_AddWorkspaceToSessionResponse__Output>): grpc.ClientUnaryCall;
  
  ApplyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  ApplyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  ApplyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  ApplyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  applyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  applyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  applyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  applyRepoName(argument: _verdor_core_v1_ApplyRepoNameRequest, callback: grpc.requestCallback<_verdor_core_v1_ApplyRepoNameResponse__Output>): grpc.ClientUnaryCall;
  
  AttachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  AttachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  AttachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  AttachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  attachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  attachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  attachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  attachProjectMount(argument: _verdor_core_v1_AttachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_AttachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  
  AttachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  AttachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  AttachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  AttachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  attachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  attachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  attachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  attachTempCloneMount(argument: _verdor_core_v1_AttachTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_AttachTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  
  BatchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateRepoTags(argument: _verdor_core_v1_BatchUpdateRepoTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateRepoTagsResponse__Output>): grpc.ClientUnaryCall;
  
  CreateProject(argument: _verdor_core_v1_CreateProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  CreateProject(argument: _verdor_core_v1_CreateProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  CreateProject(argument: _verdor_core_v1_CreateProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  CreateProject(argument: _verdor_core_v1_CreateProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  createProject(argument: _verdor_core_v1_CreateProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  createProject(argument: _verdor_core_v1_CreateProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  createProject(argument: _verdor_core_v1_CreateProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  createProject(argument: _verdor_core_v1_CreateProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateProjectResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteProject(argument: _verdor_core_v1_DeleteProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  DeleteProject(argument: _verdor_core_v1_DeleteProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  DeleteProject(argument: _verdor_core_v1_DeleteProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  DeleteProject(argument: _verdor_core_v1_DeleteProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  deleteProject(argument: _verdor_core_v1_DeleteProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  deleteProject(argument: _verdor_core_v1_DeleteProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  deleteProject(argument: _verdor_core_v1_DeleteProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  deleteProject(argument: _verdor_core_v1_DeleteProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProjectResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  DeleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  DeleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  DeleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  deleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  deleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  deleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  deleteWorkspacePreset(argument: _verdor_core_v1_DeleteWorkspacePresetRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  
  DiscoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  DiscoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  DiscoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  DiscoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  discoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  discoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  discoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  discoverProjectWorktrees(argument: _verdor_core_v1_DiscoverProjectWorktreesRequest, callback: grpc.requestCallback<_verdor_core_v1_DiscoverProjectWorktreesResponse__Output>): grpc.ClientUnaryCall;
  
  GetProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  
  InspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  InspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  InspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  InspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  inspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  inspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  inspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  inspectRegisteredRepo(argument: _verdor_core_v1_InspectRegisteredRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  
  InspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  InspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  InspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  InspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  inspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  inspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  inspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  inspectTempCloneMount(argument: _verdor_core_v1_InspectTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_InspectTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  
  ListProjects(argument: _verdor_core_v1_ListProjectsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  ListProjects(argument: _verdor_core_v1_ListProjectsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  ListProjects(argument: _verdor_core_v1_ListProjectsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  ListProjects(argument: _verdor_core_v1_ListProjectsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  listProjects(argument: _verdor_core_v1_ListProjectsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  listProjects(argument: _verdor_core_v1_ListProjectsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  listProjects(argument: _verdor_core_v1_ListProjectsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  listProjects(argument: _verdor_core_v1_ListProjectsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListProjectsResponse__Output>): grpc.ClientUnaryCall;
  
  ListRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  ListRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  ListRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  ListRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  listRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  listRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  listRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  listRegisteredRepos(argument: _verdor_core_v1_ListRegisteredReposRequest, callback: grpc.requestCallback<_verdor_core_v1_ListRegisteredReposResponse__Output>): grpc.ClientUnaryCall;
  
  ListWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  ListWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  ListWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  ListWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  listWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  listWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  listWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  listWorkspacePresets(argument: _verdor_core_v1_ListWorkspacePresetsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListWorkspacePresetsResponse__Output>): grpc.ClientUnaryCall;
  
  PromoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  PromoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  PromoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  PromoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  promoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  promoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  promoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  promoteTempCloneMount(argument: _verdor_core_v1_PromoteTempCloneMountRequest, callback: grpc.requestCallback<_verdor_core_v1_PromoteTempCloneMountResponse__Output>): grpc.ClientUnaryCall;
  
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  
  SaveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  SaveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  SaveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  SaveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  saveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  saveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  saveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  saveWorkspacePreset(argument: _verdor_core_v1_SaveWorkspacePresetRequest, callback: grpc.requestCallback<_verdor_core_v1_SaveWorkspacePresetResponse__Output>): grpc.ClientUnaryCall;
  
  SuggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoDescription(argument: _verdor_core_v1_SuggestRepoDescriptionRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoDescriptionResponse__Output>): grpc.ClientUnaryCall;
  
  SuggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  SuggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  suggestRepoName(argument: _verdor_core_v1_SuggestRepoNameRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestRepoNameResponse__Output>): grpc.ClientUnaryCall;
  
  SwitchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  SwitchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  SwitchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  SwitchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  switchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  switchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  switchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  switchMountWorktree(argument: _verdor_core_v1_SwitchMountWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_SwitchMountWorktreeResponse__Output>): grpc.ClientUnaryCall;
  
  TranslateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  TranslateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  TranslateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  TranslateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  translateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  translateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  translateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  translateProjectPaths(argument: _verdor_core_v1_TranslateProjectPathsRequest, callback: grpc.requestCallback<_verdor_core_v1_TranslateProjectPathsResponse__Output>): grpc.ClientUnaryCall;
  
  UnarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  unarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  unarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  unarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  unarchiveProject(argument: _verdor_core_v1_UnarchiveProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveProjectResponse__Output>): grpc.ClientUnaryCall;
  
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  UpdateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  UpdateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  UpdateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  updateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  updateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  updateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  updateProjectMountOptions(argument: _verdor_core_v1_UpdateProjectMountOptionsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateProjectMountOptionsResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  UpdateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  UpdateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  UpdateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  updateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  updateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  updateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  updateRegisteredRepo(argument: _verdor_core_v1_UpdateRegisteredRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateRegisteredRepoResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface ProjectServiceHandlers extends grpc.UntypedServiceImplementation {
  AddWorkspaceToSession: grpc.handleUnaryCall<_verdor_core_v1_AddWorkspaceToSessionRequest__Output, _verdor_core_v1_AddWorkspaceToSessionResponse>;
  
  ApplyRepoName: grpc.handleUnaryCall<_verdor_core_v1_ApplyRepoNameRequest__Output, _verdor_core_v1_ApplyRepoNameResponse>;
  
  AttachProjectMount: grpc.handleUnaryCall<_verdor_core_v1_AttachProjectMountRequest__Output, _verdor_core_v1_AttachProjectMountResponse>;
  
  AttachTempCloneMount: grpc.handleUnaryCall<_verdor_core_v1_AttachTempCloneMountRequest__Output, _verdor_core_v1_AttachTempCloneMountResponse>;
  
  BatchUpdateRepoTags: grpc.handleUnaryCall<_verdor_core_v1_BatchUpdateRepoTagsRequest__Output, _verdor_core_v1_BatchUpdateRepoTagsResponse>;
  
  CreateProject: grpc.handleUnaryCall<_verdor_core_v1_CreateProjectRequest__Output, _verdor_core_v1_CreateProjectResponse>;
  
  DeleteProject: grpc.handleUnaryCall<_verdor_core_v1_DeleteProjectRequest__Output, _verdor_core_v1_DeleteProjectResponse>;
  
  DeleteWorkspacePreset: grpc.handleUnaryCall<_verdor_core_v1_DeleteWorkspacePresetRequest__Output, _verdor_core_v1_DeleteWorkspacePresetResponse>;
  
  DetachProjectMount: grpc.handleUnaryCall<_verdor_core_v1_DetachProjectMountRequest__Output, _verdor_core_v1_DetachProjectMountResponse>;
  
  DiscoverProjectWorktrees: grpc.handleUnaryCall<_verdor_core_v1_DiscoverProjectWorktreesRequest__Output, _verdor_core_v1_DiscoverProjectWorktreesResponse>;
  
  GetProject: grpc.handleUnaryCall<_verdor_core_v1_GetProjectRequest__Output, _verdor_core_v1_GetProjectResponse>;
  
  InspectRegisteredRepo: grpc.handleUnaryCall<_verdor_core_v1_InspectRegisteredRepoRequest__Output, _verdor_core_v1_InspectRegisteredRepoResponse>;
  
  InspectTempCloneMount: grpc.handleUnaryCall<_verdor_core_v1_InspectTempCloneMountRequest__Output, _verdor_core_v1_InspectTempCloneMountResponse>;
  
  ListProjects: grpc.handleUnaryCall<_verdor_core_v1_ListProjectsRequest__Output, _verdor_core_v1_ListProjectsResponse>;
  
  ListRegisteredRepos: grpc.handleUnaryCall<_verdor_core_v1_ListRegisteredReposRequest__Output, _verdor_core_v1_ListRegisteredReposResponse>;
  
  ListWorkspacePresets: grpc.handleUnaryCall<_verdor_core_v1_ListWorkspacePresetsRequest__Output, _verdor_core_v1_ListWorkspacePresetsResponse>;
  
  PromoteTempCloneMount: grpc.handleUnaryCall<_verdor_core_v1_PromoteTempCloneMountRequest__Output, _verdor_core_v1_PromoteTempCloneMountResponse>;
  
  RegisterRepo: grpc.handleUnaryCall<_verdor_core_v1_RegisterRepoRequest__Output, _verdor_core_v1_RegisterRepoResponse>;
  
  SaveWorkspacePreset: grpc.handleUnaryCall<_verdor_core_v1_SaveWorkspacePresetRequest__Output, _verdor_core_v1_SaveWorkspacePresetResponse>;
  
  SuggestRepoDescription: grpc.handleUnaryCall<_verdor_core_v1_SuggestRepoDescriptionRequest__Output, _verdor_core_v1_SuggestRepoDescriptionResponse>;
  
  SuggestRepoName: grpc.handleUnaryCall<_verdor_core_v1_SuggestRepoNameRequest__Output, _verdor_core_v1_SuggestRepoNameResponse>;
  
  SwitchMountWorktree: grpc.handleUnaryCall<_verdor_core_v1_SwitchMountWorktreeRequest__Output, _verdor_core_v1_SwitchMountWorktreeResponse>;
  
  TranslateProjectPaths: grpc.handleUnaryCall<_verdor_core_v1_TranslateProjectPathsRequest__Output, _verdor_core_v1_TranslateProjectPathsResponse>;
  
  UnarchiveProject: grpc.handleUnaryCall<_verdor_core_v1_UnarchiveProjectRequest__Output, _verdor_core_v1_UnarchiveProjectResponse>;
  
  UnregisterRepo: grpc.handleUnaryCall<_verdor_core_v1_UnregisterRepoRequest__Output, _verdor_core_v1_UnregisterRepoResponse>;
  
  UpdateProjectMountOptions: grpc.handleUnaryCall<_verdor_core_v1_UpdateProjectMountOptionsRequest__Output, _verdor_core_v1_UpdateProjectMountOptionsResponse>;
  
  UpdateRegisteredRepo: grpc.handleUnaryCall<_verdor_core_v1_UpdateRegisteredRepoRequest__Output, _verdor_core_v1_UpdateRegisteredRepoResponse>;
  
}

export interface ProjectServiceDefinition extends grpc.ServiceDefinition {
  AddWorkspaceToSession: MethodDefinition<_verdor_core_v1_AddWorkspaceToSessionRequest, _verdor_core_v1_AddWorkspaceToSessionResponse, _verdor_core_v1_AddWorkspaceToSessionRequest__Output, _verdor_core_v1_AddWorkspaceToSessionResponse__Output>
  ApplyRepoName: MethodDefinition<_verdor_core_v1_ApplyRepoNameRequest, _verdor_core_v1_ApplyRepoNameResponse, _verdor_core_v1_ApplyRepoNameRequest__Output, _verdor_core_v1_ApplyRepoNameResponse__Output>
  AttachProjectMount: MethodDefinition<_verdor_core_v1_AttachProjectMountRequest, _verdor_core_v1_AttachProjectMountResponse, _verdor_core_v1_AttachProjectMountRequest__Output, _verdor_core_v1_AttachProjectMountResponse__Output>
  AttachTempCloneMount: MethodDefinition<_verdor_core_v1_AttachTempCloneMountRequest, _verdor_core_v1_AttachTempCloneMountResponse, _verdor_core_v1_AttachTempCloneMountRequest__Output, _verdor_core_v1_AttachTempCloneMountResponse__Output>
  BatchUpdateRepoTags: MethodDefinition<_verdor_core_v1_BatchUpdateRepoTagsRequest, _verdor_core_v1_BatchUpdateRepoTagsResponse, _verdor_core_v1_BatchUpdateRepoTagsRequest__Output, _verdor_core_v1_BatchUpdateRepoTagsResponse__Output>
  CreateProject: MethodDefinition<_verdor_core_v1_CreateProjectRequest, _verdor_core_v1_CreateProjectResponse, _verdor_core_v1_CreateProjectRequest__Output, _verdor_core_v1_CreateProjectResponse__Output>
  DeleteProject: MethodDefinition<_verdor_core_v1_DeleteProjectRequest, _verdor_core_v1_DeleteProjectResponse, _verdor_core_v1_DeleteProjectRequest__Output, _verdor_core_v1_DeleteProjectResponse__Output>
  DeleteWorkspacePreset: MethodDefinition<_verdor_core_v1_DeleteWorkspacePresetRequest, _verdor_core_v1_DeleteWorkspacePresetResponse, _verdor_core_v1_DeleteWorkspacePresetRequest__Output, _verdor_core_v1_DeleteWorkspacePresetResponse__Output>
  DetachProjectMount: MethodDefinition<_verdor_core_v1_DetachProjectMountRequest, _verdor_core_v1_DetachProjectMountResponse, _verdor_core_v1_DetachProjectMountRequest__Output, _verdor_core_v1_DetachProjectMountResponse__Output>
  DiscoverProjectWorktrees: MethodDefinition<_verdor_core_v1_DiscoverProjectWorktreesRequest, _verdor_core_v1_DiscoverProjectWorktreesResponse, _verdor_core_v1_DiscoverProjectWorktreesRequest__Output, _verdor_core_v1_DiscoverProjectWorktreesResponse__Output>
  GetProject: MethodDefinition<_verdor_core_v1_GetProjectRequest, _verdor_core_v1_GetProjectResponse, _verdor_core_v1_GetProjectRequest__Output, _verdor_core_v1_GetProjectResponse__Output>
  InspectRegisteredRepo: MethodDefinition<_verdor_core_v1_InspectRegisteredRepoRequest, _verdor_core_v1_InspectRegisteredRepoResponse, _verdor_core_v1_InspectRegisteredRepoRequest__Output, _verdor_core_v1_InspectRegisteredRepoResponse__Output>
  InspectTempCloneMount: MethodDefinition<_verdor_core_v1_InspectTempCloneMountRequest, _verdor_core_v1_InspectTempCloneMountResponse, _verdor_core_v1_InspectTempCloneMountRequest__Output, _verdor_core_v1_InspectTempCloneMountResponse__Output>
  ListProjects: MethodDefinition<_verdor_core_v1_ListProjectsRequest, _verdor_core_v1_ListProjectsResponse, _verdor_core_v1_ListProjectsRequest__Output, _verdor_core_v1_ListProjectsResponse__Output>
  ListRegisteredRepos: MethodDefinition<_verdor_core_v1_ListRegisteredReposRequest, _verdor_core_v1_ListRegisteredReposResponse, _verdor_core_v1_ListRegisteredReposRequest__Output, _verdor_core_v1_ListRegisteredReposResponse__Output>
  ListWorkspacePresets: MethodDefinition<_verdor_core_v1_ListWorkspacePresetsRequest, _verdor_core_v1_ListWorkspacePresetsResponse, _verdor_core_v1_ListWorkspacePresetsRequest__Output, _verdor_core_v1_ListWorkspacePresetsResponse__Output>
  PromoteTempCloneMount: MethodDefinition<_verdor_core_v1_PromoteTempCloneMountRequest, _verdor_core_v1_PromoteTempCloneMountResponse, _verdor_core_v1_PromoteTempCloneMountRequest__Output, _verdor_core_v1_PromoteTempCloneMountResponse__Output>
  RegisterRepo: MethodDefinition<_verdor_core_v1_RegisterRepoRequest, _verdor_core_v1_RegisterRepoResponse, _verdor_core_v1_RegisterRepoRequest__Output, _verdor_core_v1_RegisterRepoResponse__Output>
  SaveWorkspacePreset: MethodDefinition<_verdor_core_v1_SaveWorkspacePresetRequest, _verdor_core_v1_SaveWorkspacePresetResponse, _verdor_core_v1_SaveWorkspacePresetRequest__Output, _verdor_core_v1_SaveWorkspacePresetResponse__Output>
  SuggestRepoDescription: MethodDefinition<_verdor_core_v1_SuggestRepoDescriptionRequest, _verdor_core_v1_SuggestRepoDescriptionResponse, _verdor_core_v1_SuggestRepoDescriptionRequest__Output, _verdor_core_v1_SuggestRepoDescriptionResponse__Output>
  SuggestRepoName: MethodDefinition<_verdor_core_v1_SuggestRepoNameRequest, _verdor_core_v1_SuggestRepoNameResponse, _verdor_core_v1_SuggestRepoNameRequest__Output, _verdor_core_v1_SuggestRepoNameResponse__Output>
  SwitchMountWorktree: MethodDefinition<_verdor_core_v1_SwitchMountWorktreeRequest, _verdor_core_v1_SwitchMountWorktreeResponse, _verdor_core_v1_SwitchMountWorktreeRequest__Output, _verdor_core_v1_SwitchMountWorktreeResponse__Output>
  TranslateProjectPaths: MethodDefinition<_verdor_core_v1_TranslateProjectPathsRequest, _verdor_core_v1_TranslateProjectPathsResponse, _verdor_core_v1_TranslateProjectPathsRequest__Output, _verdor_core_v1_TranslateProjectPathsResponse__Output>
  UnarchiveProject: MethodDefinition<_verdor_core_v1_UnarchiveProjectRequest, _verdor_core_v1_UnarchiveProjectResponse, _verdor_core_v1_UnarchiveProjectRequest__Output, _verdor_core_v1_UnarchiveProjectResponse__Output>
  UnregisterRepo: MethodDefinition<_verdor_core_v1_UnregisterRepoRequest, _verdor_core_v1_UnregisterRepoResponse, _verdor_core_v1_UnregisterRepoRequest__Output, _verdor_core_v1_UnregisterRepoResponse__Output>
  UpdateProjectMountOptions: MethodDefinition<_verdor_core_v1_UpdateProjectMountOptionsRequest, _verdor_core_v1_UpdateProjectMountOptionsResponse, _verdor_core_v1_UpdateProjectMountOptionsRequest__Output, _verdor_core_v1_UpdateProjectMountOptionsResponse__Output>
  UpdateRegisteredRepo: MethodDefinition<_verdor_core_v1_UpdateRegisteredRepoRequest, _verdor_core_v1_UpdateRegisteredRepoResponse, _verdor_core_v1_UpdateRegisteredRepoRequest__Output, _verdor_core_v1_UpdateRegisteredRepoResponse__Output>
}
