// Original file: proto/verdor/core/v1/project.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { ApplyRepoNameRequest as _verdor_core_v1_ApplyRepoNameRequest, ApplyRepoNameRequest__Output as _verdor_core_v1_ApplyRepoNameRequest__Output } from '../../../verdor/core/v1/ApplyRepoNameRequest';
import type { ApplyRepoNameResponse as _verdor_core_v1_ApplyRepoNameResponse, ApplyRepoNameResponse__Output as _verdor_core_v1_ApplyRepoNameResponse__Output } from '../../../verdor/core/v1/ApplyRepoNameResponse';
import type { AttachProjectMountRequest as _verdor_core_v1_AttachProjectMountRequest, AttachProjectMountRequest__Output as _verdor_core_v1_AttachProjectMountRequest__Output } from '../../../verdor/core/v1/AttachProjectMountRequest';
import type { AttachProjectMountResponse as _verdor_core_v1_AttachProjectMountResponse, AttachProjectMountResponse__Output as _verdor_core_v1_AttachProjectMountResponse__Output } from '../../../verdor/core/v1/AttachProjectMountResponse';
import type { CreateProjectRequest as _verdor_core_v1_CreateProjectRequest, CreateProjectRequest__Output as _verdor_core_v1_CreateProjectRequest__Output } from '../../../verdor/core/v1/CreateProjectRequest';
import type { CreateProjectResponse as _verdor_core_v1_CreateProjectResponse, CreateProjectResponse__Output as _verdor_core_v1_CreateProjectResponse__Output } from '../../../verdor/core/v1/CreateProjectResponse';
import type { DeleteProjectRequest as _verdor_core_v1_DeleteProjectRequest, DeleteProjectRequest__Output as _verdor_core_v1_DeleteProjectRequest__Output } from '../../../verdor/core/v1/DeleteProjectRequest';
import type { DeleteProjectResponse as _verdor_core_v1_DeleteProjectResponse, DeleteProjectResponse__Output as _verdor_core_v1_DeleteProjectResponse__Output } from '../../../verdor/core/v1/DeleteProjectResponse';
import type { DetachProjectMountRequest as _verdor_core_v1_DetachProjectMountRequest, DetachProjectMountRequest__Output as _verdor_core_v1_DetachProjectMountRequest__Output } from '../../../verdor/core/v1/DetachProjectMountRequest';
import type { DetachProjectMountResponse as _verdor_core_v1_DetachProjectMountResponse, DetachProjectMountResponse__Output as _verdor_core_v1_DetachProjectMountResponse__Output } from '../../../verdor/core/v1/DetachProjectMountResponse';
import type { GetProjectRequest as _verdor_core_v1_GetProjectRequest, GetProjectRequest__Output as _verdor_core_v1_GetProjectRequest__Output } from '../../../verdor/core/v1/GetProjectRequest';
import type { GetProjectResponse as _verdor_core_v1_GetProjectResponse, GetProjectResponse__Output as _verdor_core_v1_GetProjectResponse__Output } from '../../../verdor/core/v1/GetProjectResponse';
import type { ListProjectsRequest as _verdor_core_v1_ListProjectsRequest, ListProjectsRequest__Output as _verdor_core_v1_ListProjectsRequest__Output } from '../../../verdor/core/v1/ListProjectsRequest';
import type { ListProjectsResponse as _verdor_core_v1_ListProjectsResponse, ListProjectsResponse__Output as _verdor_core_v1_ListProjectsResponse__Output } from '../../../verdor/core/v1/ListProjectsResponse';
import type { ListRegisteredReposRequest as _verdor_core_v1_ListRegisteredReposRequest, ListRegisteredReposRequest__Output as _verdor_core_v1_ListRegisteredReposRequest__Output } from '../../../verdor/core/v1/ListRegisteredReposRequest';
import type { ListRegisteredReposResponse as _verdor_core_v1_ListRegisteredReposResponse, ListRegisteredReposResponse__Output as _verdor_core_v1_ListRegisteredReposResponse__Output } from '../../../verdor/core/v1/ListRegisteredReposResponse';
import type { RegisterRepoRequest as _verdor_core_v1_RegisterRepoRequest, RegisterRepoRequest__Output as _verdor_core_v1_RegisterRepoRequest__Output } from '../../../verdor/core/v1/RegisterRepoRequest';
import type { RegisterRepoResponse as _verdor_core_v1_RegisterRepoResponse, RegisterRepoResponse__Output as _verdor_core_v1_RegisterRepoResponse__Output } from '../../../verdor/core/v1/RegisterRepoResponse';
import type { SuggestRepoNameRequest as _verdor_core_v1_SuggestRepoNameRequest, SuggestRepoNameRequest__Output as _verdor_core_v1_SuggestRepoNameRequest__Output } from '../../../verdor/core/v1/SuggestRepoNameRequest';
import type { SuggestRepoNameResponse as _verdor_core_v1_SuggestRepoNameResponse, SuggestRepoNameResponse__Output as _verdor_core_v1_SuggestRepoNameResponse__Output } from '../../../verdor/core/v1/SuggestRepoNameResponse';
import type { SwitchMountWorktreeRequest as _verdor_core_v1_SwitchMountWorktreeRequest, SwitchMountWorktreeRequest__Output as _verdor_core_v1_SwitchMountWorktreeRequest__Output } from '../../../verdor/core/v1/SwitchMountWorktreeRequest';
import type { SwitchMountWorktreeResponse as _verdor_core_v1_SwitchMountWorktreeResponse, SwitchMountWorktreeResponse__Output as _verdor_core_v1_SwitchMountWorktreeResponse__Output } from '../../../verdor/core/v1/SwitchMountWorktreeResponse';
import type { TranslateProjectPathsRequest as _verdor_core_v1_TranslateProjectPathsRequest, TranslateProjectPathsRequest__Output as _verdor_core_v1_TranslateProjectPathsRequest__Output } from '../../../verdor/core/v1/TranslateProjectPathsRequest';
import type { TranslateProjectPathsResponse as _verdor_core_v1_TranslateProjectPathsResponse, TranslateProjectPathsResponse__Output as _verdor_core_v1_TranslateProjectPathsResponse__Output } from '../../../verdor/core/v1/TranslateProjectPathsResponse';
import type { UnregisterRepoRequest as _verdor_core_v1_UnregisterRepoRequest, UnregisterRepoRequest__Output as _verdor_core_v1_UnregisterRepoRequest__Output } from '../../../verdor/core/v1/UnregisterRepoRequest';
import type { UnregisterRepoResponse as _verdor_core_v1_UnregisterRepoResponse, UnregisterRepoResponse__Output as _verdor_core_v1_UnregisterRepoResponse__Output } from '../../../verdor/core/v1/UnregisterRepoResponse';
import type { UpdateRegisteredRepoRequest as _verdor_core_v1_UpdateRegisteredRepoRequest, UpdateRegisteredRepoRequest__Output as _verdor_core_v1_UpdateRegisteredRepoRequest__Output } from '../../../verdor/core/v1/UpdateRegisteredRepoRequest';
import type { UpdateRegisteredRepoResponse as _verdor_core_v1_UpdateRegisteredRepoResponse, UpdateRegisteredRepoResponse__Output as _verdor_core_v1_UpdateRegisteredRepoResponse__Output } from '../../../verdor/core/v1/UpdateRegisteredRepoResponse';

export interface ProjectServiceClient extends grpc.Client {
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
  
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  DetachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  detachProjectMount(argument: _verdor_core_v1_DetachProjectMountRequest, callback: grpc.requestCallback<_verdor_core_v1_DetachProjectMountResponse__Output>): grpc.ClientUnaryCall;
  
  GetProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  GetProject(argument: _verdor_core_v1_GetProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  getProject(argument: _verdor_core_v1_GetProjectRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProjectResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  RegisterRepo(argument: _verdor_core_v1_RegisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  registerRepo(argument: _verdor_core_v1_RegisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_RegisterRepoResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  UnregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  unregisterRepo(argument: _verdor_core_v1_UnregisterRepoRequest, callback: grpc.requestCallback<_verdor_core_v1_UnregisterRepoResponse__Output>): grpc.ClientUnaryCall;
  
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
  ApplyRepoName: grpc.handleUnaryCall<_verdor_core_v1_ApplyRepoNameRequest__Output, _verdor_core_v1_ApplyRepoNameResponse>;
  
  AttachProjectMount: grpc.handleUnaryCall<_verdor_core_v1_AttachProjectMountRequest__Output, _verdor_core_v1_AttachProjectMountResponse>;
  
  CreateProject: grpc.handleUnaryCall<_verdor_core_v1_CreateProjectRequest__Output, _verdor_core_v1_CreateProjectResponse>;
  
  DeleteProject: grpc.handleUnaryCall<_verdor_core_v1_DeleteProjectRequest__Output, _verdor_core_v1_DeleteProjectResponse>;
  
  DetachProjectMount: grpc.handleUnaryCall<_verdor_core_v1_DetachProjectMountRequest__Output, _verdor_core_v1_DetachProjectMountResponse>;
  
  GetProject: grpc.handleUnaryCall<_verdor_core_v1_GetProjectRequest__Output, _verdor_core_v1_GetProjectResponse>;
  
  ListProjects: grpc.handleUnaryCall<_verdor_core_v1_ListProjectsRequest__Output, _verdor_core_v1_ListProjectsResponse>;
  
  ListRegisteredRepos: grpc.handleUnaryCall<_verdor_core_v1_ListRegisteredReposRequest__Output, _verdor_core_v1_ListRegisteredReposResponse>;
  
  RegisterRepo: grpc.handleUnaryCall<_verdor_core_v1_RegisterRepoRequest__Output, _verdor_core_v1_RegisterRepoResponse>;
  
  SuggestRepoName: grpc.handleUnaryCall<_verdor_core_v1_SuggestRepoNameRequest__Output, _verdor_core_v1_SuggestRepoNameResponse>;
  
  SwitchMountWorktree: grpc.handleUnaryCall<_verdor_core_v1_SwitchMountWorktreeRequest__Output, _verdor_core_v1_SwitchMountWorktreeResponse>;
  
  TranslateProjectPaths: grpc.handleUnaryCall<_verdor_core_v1_TranslateProjectPathsRequest__Output, _verdor_core_v1_TranslateProjectPathsResponse>;
  
  UnregisterRepo: grpc.handleUnaryCall<_verdor_core_v1_UnregisterRepoRequest__Output, _verdor_core_v1_UnregisterRepoResponse>;
  
  UpdateRegisteredRepo: grpc.handleUnaryCall<_verdor_core_v1_UpdateRegisteredRepoRequest__Output, _verdor_core_v1_UpdateRegisteredRepoResponse>;
  
}

export interface ProjectServiceDefinition extends grpc.ServiceDefinition {
  ApplyRepoName: MethodDefinition<_verdor_core_v1_ApplyRepoNameRequest, _verdor_core_v1_ApplyRepoNameResponse, _verdor_core_v1_ApplyRepoNameRequest__Output, _verdor_core_v1_ApplyRepoNameResponse__Output>
  AttachProjectMount: MethodDefinition<_verdor_core_v1_AttachProjectMountRequest, _verdor_core_v1_AttachProjectMountResponse, _verdor_core_v1_AttachProjectMountRequest__Output, _verdor_core_v1_AttachProjectMountResponse__Output>
  CreateProject: MethodDefinition<_verdor_core_v1_CreateProjectRequest, _verdor_core_v1_CreateProjectResponse, _verdor_core_v1_CreateProjectRequest__Output, _verdor_core_v1_CreateProjectResponse__Output>
  DeleteProject: MethodDefinition<_verdor_core_v1_DeleteProjectRequest, _verdor_core_v1_DeleteProjectResponse, _verdor_core_v1_DeleteProjectRequest__Output, _verdor_core_v1_DeleteProjectResponse__Output>
  DetachProjectMount: MethodDefinition<_verdor_core_v1_DetachProjectMountRequest, _verdor_core_v1_DetachProjectMountResponse, _verdor_core_v1_DetachProjectMountRequest__Output, _verdor_core_v1_DetachProjectMountResponse__Output>
  GetProject: MethodDefinition<_verdor_core_v1_GetProjectRequest, _verdor_core_v1_GetProjectResponse, _verdor_core_v1_GetProjectRequest__Output, _verdor_core_v1_GetProjectResponse__Output>
  ListProjects: MethodDefinition<_verdor_core_v1_ListProjectsRequest, _verdor_core_v1_ListProjectsResponse, _verdor_core_v1_ListProjectsRequest__Output, _verdor_core_v1_ListProjectsResponse__Output>
  ListRegisteredRepos: MethodDefinition<_verdor_core_v1_ListRegisteredReposRequest, _verdor_core_v1_ListRegisteredReposResponse, _verdor_core_v1_ListRegisteredReposRequest__Output, _verdor_core_v1_ListRegisteredReposResponse__Output>
  RegisterRepo: MethodDefinition<_verdor_core_v1_RegisterRepoRequest, _verdor_core_v1_RegisterRepoResponse, _verdor_core_v1_RegisterRepoRequest__Output, _verdor_core_v1_RegisterRepoResponse__Output>
  SuggestRepoName: MethodDefinition<_verdor_core_v1_SuggestRepoNameRequest, _verdor_core_v1_SuggestRepoNameResponse, _verdor_core_v1_SuggestRepoNameRequest__Output, _verdor_core_v1_SuggestRepoNameResponse__Output>
  SwitchMountWorktree: MethodDefinition<_verdor_core_v1_SwitchMountWorktreeRequest, _verdor_core_v1_SwitchMountWorktreeResponse, _verdor_core_v1_SwitchMountWorktreeRequest__Output, _verdor_core_v1_SwitchMountWorktreeResponse__Output>
  TranslateProjectPaths: MethodDefinition<_verdor_core_v1_TranslateProjectPathsRequest, _verdor_core_v1_TranslateProjectPathsResponse, _verdor_core_v1_TranslateProjectPathsRequest__Output, _verdor_core_v1_TranslateProjectPathsResponse__Output>
  UnregisterRepo: MethodDefinition<_verdor_core_v1_UnregisterRepoRequest, _verdor_core_v1_UnregisterRepoResponse, _verdor_core_v1_UnregisterRepoRequest__Output, _verdor_core_v1_UnregisterRepoResponse__Output>
  UpdateRegisteredRepo: MethodDefinition<_verdor_core_v1_UpdateRegisteredRepoRequest, _verdor_core_v1_UpdateRegisteredRepoResponse, _verdor_core_v1_UpdateRegisteredRepoRequest__Output, _verdor_core_v1_UpdateRegisteredRepoResponse__Output>
}
