// Original file: proto/verdor/core/v1/workspace.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CommitWorkspaceChangesRequest as _verdor_core_v1_CommitWorkspaceChangesRequest, CommitWorkspaceChangesRequest__Output as _verdor_core_v1_CommitWorkspaceChangesRequest__Output } from '../../../verdor/core/v1/CommitWorkspaceChangesRequest';
import type { CommitWorkspaceChangesResponse as _verdor_core_v1_CommitWorkspaceChangesResponse, CommitWorkspaceChangesResponse__Output as _verdor_core_v1_CommitWorkspaceChangesResponse__Output } from '../../../verdor/core/v1/CommitWorkspaceChangesResponse';
import type { CompleteMentionRequest as _verdor_core_v1_CompleteMentionRequest, CompleteMentionRequest__Output as _verdor_core_v1_CompleteMentionRequest__Output } from '../../../verdor/core/v1/CompleteMentionRequest';
import type { CompleteMentionResponse as _verdor_core_v1_CompleteMentionResponse, CompleteMentionResponse__Output as _verdor_core_v1_CompleteMentionResponse__Output } from '../../../verdor/core/v1/CompleteMentionResponse';
import type { CreateWorktreeRequest as _verdor_core_v1_CreateWorktreeRequest, CreateWorktreeRequest__Output as _verdor_core_v1_CreateWorktreeRequest__Output } from '../../../verdor/core/v1/CreateWorktreeRequest';
import type { CreateWorktreeResponse as _verdor_core_v1_CreateWorktreeResponse, CreateWorktreeResponse__Output as _verdor_core_v1_CreateWorktreeResponse__Output } from '../../../verdor/core/v1/CreateWorktreeResponse';
import type { DiscardWorkspaceFilesRequest as _verdor_core_v1_DiscardWorkspaceFilesRequest, DiscardWorkspaceFilesRequest__Output as _verdor_core_v1_DiscardWorkspaceFilesRequest__Output } from '../../../verdor/core/v1/DiscardWorkspaceFilesRequest';
import type { DiscardWorkspaceFilesResponse as _verdor_core_v1_DiscardWorkspaceFilesResponse, DiscardWorkspaceFilesResponse__Output as _verdor_core_v1_DiscardWorkspaceFilesResponse__Output } from '../../../verdor/core/v1/DiscardWorkspaceFilesResponse';
import type { GetFileDiffContentsRequest as _verdor_core_v1_GetFileDiffContentsRequest, GetFileDiffContentsRequest__Output as _verdor_core_v1_GetFileDiffContentsRequest__Output } from '../../../verdor/core/v1/GetFileDiffContentsRequest';
import type { GetFileDiffContentsResponse as _verdor_core_v1_GetFileDiffContentsResponse, GetFileDiffContentsResponse__Output as _verdor_core_v1_GetFileDiffContentsResponse__Output } from '../../../verdor/core/v1/GetFileDiffContentsResponse';
import type { GetFileDiffRequest as _verdor_core_v1_GetFileDiffRequest, GetFileDiffRequest__Output as _verdor_core_v1_GetFileDiffRequest__Output } from '../../../verdor/core/v1/GetFileDiffRequest';
import type { GetFileDiffResponse as _verdor_core_v1_GetFileDiffResponse, GetFileDiffResponse__Output as _verdor_core_v1_GetFileDiffResponse__Output } from '../../../verdor/core/v1/GetFileDiffResponse';
import type { GetGitCommitDetailRequest as _verdor_core_v1_GetGitCommitDetailRequest, GetGitCommitDetailRequest__Output as _verdor_core_v1_GetGitCommitDetailRequest__Output } from '../../../verdor/core/v1/GetGitCommitDetailRequest';
import type { GetGitCommitDetailResponse as _verdor_core_v1_GetGitCommitDetailResponse, GetGitCommitDetailResponse__Output as _verdor_core_v1_GetGitCommitDetailResponse__Output } from '../../../verdor/core/v1/GetGitCommitDetailResponse';
import type { GetGitCommitFileDiffRequest as _verdor_core_v1_GetGitCommitFileDiffRequest, GetGitCommitFileDiffRequest__Output as _verdor_core_v1_GetGitCommitFileDiffRequest__Output } from '../../../verdor/core/v1/GetGitCommitFileDiffRequest';
import type { GetGitStatusRequest as _verdor_core_v1_GetGitStatusRequest, GetGitStatusRequest__Output as _verdor_core_v1_GetGitStatusRequest__Output } from '../../../verdor/core/v1/GetGitStatusRequest';
import type { GetGitStatusResponse as _verdor_core_v1_GetGitStatusResponse, GetGitStatusResponse__Output as _verdor_core_v1_GetGitStatusResponse__Output } from '../../../verdor/core/v1/GetGitStatusResponse';
import type { ImportSkillRequest as _verdor_core_v1_ImportSkillRequest, ImportSkillRequest__Output as _verdor_core_v1_ImportSkillRequest__Output } from '../../../verdor/core/v1/ImportSkillRequest';
import type { ImportSkillResponse as _verdor_core_v1_ImportSkillResponse, ImportSkillResponse__Output as _verdor_core_v1_ImportSkillResponse__Output } from '../../../verdor/core/v1/ImportSkillResponse';
import type { ListCommandsRequest as _verdor_core_v1_ListCommandsRequest, ListCommandsRequest__Output as _verdor_core_v1_ListCommandsRequest__Output } from '../../../verdor/core/v1/ListCommandsRequest';
import type { ListCommandsResponse as _verdor_core_v1_ListCommandsResponse, ListCommandsResponse__Output as _verdor_core_v1_ListCommandsResponse__Output } from '../../../verdor/core/v1/ListCommandsResponse';
import type { ListDirectoryRequest as _verdor_core_v1_ListDirectoryRequest, ListDirectoryRequest__Output as _verdor_core_v1_ListDirectoryRequest__Output } from '../../../verdor/core/v1/ListDirectoryRequest';
import type { ListDirectoryResponse as _verdor_core_v1_ListDirectoryResponse, ListDirectoryResponse__Output as _verdor_core_v1_ListDirectoryResponse__Output } from '../../../verdor/core/v1/ListDirectoryResponse';
import type { ListGitCommitsRequest as _verdor_core_v1_ListGitCommitsRequest, ListGitCommitsRequest__Output as _verdor_core_v1_ListGitCommitsRequest__Output } from '../../../verdor/core/v1/ListGitCommitsRequest';
import type { ListGitCommitsResponse as _verdor_core_v1_ListGitCommitsResponse, ListGitCommitsResponse__Output as _verdor_core_v1_ListGitCommitsResponse__Output } from '../../../verdor/core/v1/ListGitCommitsResponse';
import type { ListSkillsRequest as _verdor_core_v1_ListSkillsRequest, ListSkillsRequest__Output as _verdor_core_v1_ListSkillsRequest__Output } from '../../../verdor/core/v1/ListSkillsRequest';
import type { ListSkillsResponse as _verdor_core_v1_ListSkillsResponse, ListSkillsResponse__Output as _verdor_core_v1_ListSkillsResponse__Output } from '../../../verdor/core/v1/ListSkillsResponse';
import type { ListWorktreesRequest as _verdor_core_v1_ListWorktreesRequest, ListWorktreesRequest__Output as _verdor_core_v1_ListWorktreesRequest__Output } from '../../../verdor/core/v1/ListWorktreesRequest';
import type { ListWorktreesResponse as _verdor_core_v1_ListWorktreesResponse, ListWorktreesResponse__Output as _verdor_core_v1_ListWorktreesResponse__Output } from '../../../verdor/core/v1/ListWorktreesResponse';
import type { ReadExternalFileRequest as _verdor_core_v1_ReadExternalFileRequest, ReadExternalFileRequest__Output as _verdor_core_v1_ReadExternalFileRequest__Output } from '../../../verdor/core/v1/ReadExternalFileRequest';
import type { ReadExternalFileResponse as _verdor_core_v1_ReadExternalFileResponse, ReadExternalFileResponse__Output as _verdor_core_v1_ReadExternalFileResponse__Output } from '../../../verdor/core/v1/ReadExternalFileResponse';
import type { ReadSkillContentRequest as _verdor_core_v1_ReadSkillContentRequest, ReadSkillContentRequest__Output as _verdor_core_v1_ReadSkillContentRequest__Output } from '../../../verdor/core/v1/ReadSkillContentRequest';
import type { ReadSkillContentResponse as _verdor_core_v1_ReadSkillContentResponse, ReadSkillContentResponse__Output as _verdor_core_v1_ReadSkillContentResponse__Output } from '../../../verdor/core/v1/ReadSkillContentResponse';
import type { ReadWorkspaceFileRequest as _verdor_core_v1_ReadWorkspaceFileRequest, ReadWorkspaceFileRequest__Output as _verdor_core_v1_ReadWorkspaceFileRequest__Output } from '../../../verdor/core/v1/ReadWorkspaceFileRequest';
import type { ReadWorkspaceFileResponse as _verdor_core_v1_ReadWorkspaceFileResponse, ReadWorkspaceFileResponse__Output as _verdor_core_v1_ReadWorkspaceFileResponse__Output } from '../../../verdor/core/v1/ReadWorkspaceFileResponse';
import type { RemoveWorktreeRequest as _verdor_core_v1_RemoveWorktreeRequest, RemoveWorktreeRequest__Output as _verdor_core_v1_RemoveWorktreeRequest__Output } from '../../../verdor/core/v1/RemoveWorktreeRequest';
import type { RemoveWorktreeResponse as _verdor_core_v1_RemoveWorktreeResponse, RemoveWorktreeResponse__Output as _verdor_core_v1_RemoveWorktreeResponse__Output } from '../../../verdor/core/v1/RemoveWorktreeResponse';
import type { ScanLocalSkillsRequest as _verdor_core_v1_ScanLocalSkillsRequest, ScanLocalSkillsRequest__Output as _verdor_core_v1_ScanLocalSkillsRequest__Output } from '../../../verdor/core/v1/ScanLocalSkillsRequest';
import type { ScanLocalSkillsResponse as _verdor_core_v1_ScanLocalSkillsResponse, ScanLocalSkillsResponse__Output as _verdor_core_v1_ScanLocalSkillsResponse__Output } from '../../../verdor/core/v1/ScanLocalSkillsResponse';
import type { StageWorkspaceFilesRequest as _verdor_core_v1_StageWorkspaceFilesRequest, StageWorkspaceFilesRequest__Output as _verdor_core_v1_StageWorkspaceFilesRequest__Output } from '../../../verdor/core/v1/StageWorkspaceFilesRequest';
import type { StageWorkspaceFilesResponse as _verdor_core_v1_StageWorkspaceFilesResponse, StageWorkspaceFilesResponse__Output as _verdor_core_v1_StageWorkspaceFilesResponse__Output } from '../../../verdor/core/v1/StageWorkspaceFilesResponse';
import type { SuggestCommitMessageRequest as _verdor_core_v1_SuggestCommitMessageRequest, SuggestCommitMessageRequest__Output as _verdor_core_v1_SuggestCommitMessageRequest__Output } from '../../../verdor/core/v1/SuggestCommitMessageRequest';
import type { SuggestCommitMessageResponse as _verdor_core_v1_SuggestCommitMessageResponse, SuggestCommitMessageResponse__Output as _verdor_core_v1_SuggestCommitMessageResponse__Output } from '../../../verdor/core/v1/SuggestCommitMessageResponse';
import type { UpdateSessionSkillsRequest as _verdor_core_v1_UpdateSessionSkillsRequest, UpdateSessionSkillsRequest__Output as _verdor_core_v1_UpdateSessionSkillsRequest__Output } from '../../../verdor/core/v1/UpdateSessionSkillsRequest';
import type { UpdateSessionSkillsResponse as _verdor_core_v1_UpdateSessionSkillsResponse, UpdateSessionSkillsResponse__Output as _verdor_core_v1_UpdateSessionSkillsResponse__Output } from '../../../verdor/core/v1/UpdateSessionSkillsResponse';
import type { WatchWorkspaceDirsRequest as _verdor_core_v1_WatchWorkspaceDirsRequest, WatchWorkspaceDirsRequest__Output as _verdor_core_v1_WatchWorkspaceDirsRequest__Output } from '../../../verdor/core/v1/WatchWorkspaceDirsRequest';
import type { WatchWorkspaceDirsResponse as _verdor_core_v1_WatchWorkspaceDirsResponse, WatchWorkspaceDirsResponse__Output as _verdor_core_v1_WatchWorkspaceDirsResponse__Output } from '../../../verdor/core/v1/WatchWorkspaceDirsResponse';
import type { WriteWorkspaceFileRequest as _verdor_core_v1_WriteWorkspaceFileRequest, WriteWorkspaceFileRequest__Output as _verdor_core_v1_WriteWorkspaceFileRequest__Output } from '../../../verdor/core/v1/WriteWorkspaceFileRequest';
import type { WriteWorkspaceFileResponse as _verdor_core_v1_WriteWorkspaceFileResponse, WriteWorkspaceFileResponse__Output as _verdor_core_v1_WriteWorkspaceFileResponse__Output } from '../../../verdor/core/v1/WriteWorkspaceFileResponse';

export interface WorkspaceServiceClient extends grpc.Client {
  CommitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  CommitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  CommitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  CommitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  commitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  commitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  commitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  commitWorkspaceChanges(argument: _verdor_core_v1_CommitWorkspaceChangesRequest, callback: grpc.requestCallback<_verdor_core_v1_CommitWorkspaceChangesResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  DiscardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  DiscardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  DiscardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  DiscardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  discardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  discardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  discardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  discardWorkspaceFiles(argument: _verdor_core_v1_DiscardWorkspaceFilesRequest, callback: grpc.requestCallback<_verdor_core_v1_DiscardWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  
  GetFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getFileDiff(argument: _verdor_core_v1_GetFileDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  
  GetFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  GetFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  getFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  getFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  getFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  getFileDiffContents(argument: _verdor_core_v1_GetFileDiffContentsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffContentsResponse__Output>): grpc.ClientUnaryCall;
  
  GetGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitDetail(argument: _verdor_core_v1_GetGitCommitDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitCommitDetailResponse__Output>): grpc.ClientUnaryCall;
  
  GetGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  GetGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  getGitCommitFileDiff(argument: _verdor_core_v1_GetGitCommitFileDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetFileDiffResponse__Output>): grpc.ClientUnaryCall;
  
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  GetGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  getGitStatus(argument: _verdor_core_v1_GetGitStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetGitStatusResponse__Output>): grpc.ClientUnaryCall;
  
  ImportSkill(argument: _verdor_core_v1_ImportSkillRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  ImportSkill(argument: _verdor_core_v1_ImportSkillRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  ImportSkill(argument: _verdor_core_v1_ImportSkillRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  ImportSkill(argument: _verdor_core_v1_ImportSkillRequest, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  importSkill(argument: _verdor_core_v1_ImportSkillRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  importSkill(argument: _verdor_core_v1_ImportSkillRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  importSkill(argument: _verdor_core_v1_ImportSkillRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  importSkill(argument: _verdor_core_v1_ImportSkillRequest, callback: grpc.requestCallback<_verdor_core_v1_ImportSkillResponse__Output>): grpc.ClientUnaryCall;
  
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  ListCommands(argument: _verdor_core_v1_ListCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  listCommands(argument: _verdor_core_v1_ListCommandsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommandsResponse__Output>): grpc.ClientUnaryCall;
  
  ListDirectory(argument: _verdor_core_v1_ListDirectoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  ListDirectory(argument: _verdor_core_v1_ListDirectoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  ListDirectory(argument: _verdor_core_v1_ListDirectoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  ListDirectory(argument: _verdor_core_v1_ListDirectoryRequest, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  listDirectory(argument: _verdor_core_v1_ListDirectoryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  listDirectory(argument: _verdor_core_v1_ListDirectoryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  listDirectory(argument: _verdor_core_v1_ListDirectoryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  listDirectory(argument: _verdor_core_v1_ListDirectoryRequest, callback: grpc.requestCallback<_verdor_core_v1_ListDirectoryResponse__Output>): grpc.ClientUnaryCall;
  
  ListGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  ListGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  ListGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  ListGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  listGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  listGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  listGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  listGitCommits(argument: _verdor_core_v1_ListGitCommitsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListGitCommitsResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  ReadExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  ReadExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  ReadExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  ReadExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  readExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  readExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  readExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  readExternalFile(argument: _verdor_core_v1_ReadExternalFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadExternalFileResponse__Output>): grpc.ClientUnaryCall;
  
  ReadSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  ReadSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  ReadSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  ReadSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  readSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  readSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  readSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  readSkillContent(argument: _verdor_core_v1_ReadSkillContentRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadSkillContentResponse__Output>): grpc.ClientUnaryCall;
  
  ReadWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  ReadWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  ReadWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  ReadWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  readWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  readWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  readWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  readWorkspaceFile(argument: _verdor_core_v1_ReadWorkspaceFileRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  RemoveWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  removeWorktree(argument: _verdor_core_v1_RemoveWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_RemoveWorktreeResponse__Output>): grpc.ClientUnaryCall;
  
  ScanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  ScanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  scanLocalSkills(argument: _verdor_core_v1_ScanLocalSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_ScanLocalSkillsResponse__Output>): grpc.ClientUnaryCall;
  
  StageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  StageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  StageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  StageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  stageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  stageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  stageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  stageWorkspaceFiles(argument: _verdor_core_v1_StageWorkspaceFilesRequest, callback: grpc.requestCallback<_verdor_core_v1_StageWorkspaceFilesResponse__Output>): grpc.ClientUnaryCall;
  
  SuggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  SuggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  suggestCommitMessage(argument: _verdor_core_v1_SuggestCommitMessageRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestCommitMessageResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  updateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  updateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  updateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  updateSessionSkills(argument: _verdor_core_v1_UpdateSessionSkillsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionSkillsResponse__Output>): grpc.ClientUnaryCall;
  
  WatchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  WatchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  WatchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  WatchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  watchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  watchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  watchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  watchWorkspaceDirs(argument: _verdor_core_v1_WatchWorkspaceDirsRequest, callback: grpc.requestCallback<_verdor_core_v1_WatchWorkspaceDirsResponse__Output>): grpc.ClientUnaryCall;
  
  WriteWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  WriteWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  WriteWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  WriteWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  writeWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  writeWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  writeWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  writeWorkspaceFile(argument: _verdor_core_v1_WriteWorkspaceFileRequest, callback: grpc.requestCallback<_verdor_core_v1_WriteWorkspaceFileResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface WorkspaceServiceHandlers extends grpc.UntypedServiceImplementation {
  CommitWorkspaceChanges: grpc.handleUnaryCall<_verdor_core_v1_CommitWorkspaceChangesRequest__Output, _verdor_core_v1_CommitWorkspaceChangesResponse>;
  
  CompleteMention: grpc.handleUnaryCall<_verdor_core_v1_CompleteMentionRequest__Output, _verdor_core_v1_CompleteMentionResponse>;
  
  CreateWorktree: grpc.handleUnaryCall<_verdor_core_v1_CreateWorktreeRequest__Output, _verdor_core_v1_CreateWorktreeResponse>;
  
  DiscardWorkspaceFiles: grpc.handleUnaryCall<_verdor_core_v1_DiscardWorkspaceFilesRequest__Output, _verdor_core_v1_DiscardWorkspaceFilesResponse>;
  
  GetFileDiff: grpc.handleUnaryCall<_verdor_core_v1_GetFileDiffRequest__Output, _verdor_core_v1_GetFileDiffResponse>;
  
  GetFileDiffContents: grpc.handleUnaryCall<_verdor_core_v1_GetFileDiffContentsRequest__Output, _verdor_core_v1_GetFileDiffContentsResponse>;
  
  GetGitCommitDetail: grpc.handleUnaryCall<_verdor_core_v1_GetGitCommitDetailRequest__Output, _verdor_core_v1_GetGitCommitDetailResponse>;
  
  GetGitCommitFileDiff: grpc.handleUnaryCall<_verdor_core_v1_GetGitCommitFileDiffRequest__Output, _verdor_core_v1_GetFileDiffResponse>;
  
  GetGitStatus: grpc.handleUnaryCall<_verdor_core_v1_GetGitStatusRequest__Output, _verdor_core_v1_GetGitStatusResponse>;
  
  ImportSkill: grpc.handleUnaryCall<_verdor_core_v1_ImportSkillRequest__Output, _verdor_core_v1_ImportSkillResponse>;
  
  ListCommands: grpc.handleUnaryCall<_verdor_core_v1_ListCommandsRequest__Output, _verdor_core_v1_ListCommandsResponse>;
  
  ListDirectory: grpc.handleUnaryCall<_verdor_core_v1_ListDirectoryRequest__Output, _verdor_core_v1_ListDirectoryResponse>;
  
  ListGitCommits: grpc.handleUnaryCall<_verdor_core_v1_ListGitCommitsRequest__Output, _verdor_core_v1_ListGitCommitsResponse>;
  
  ListSkills: grpc.handleUnaryCall<_verdor_core_v1_ListSkillsRequest__Output, _verdor_core_v1_ListSkillsResponse>;
  
  ListWorktrees: grpc.handleUnaryCall<_verdor_core_v1_ListWorktreesRequest__Output, _verdor_core_v1_ListWorktreesResponse>;
  
  ReadExternalFile: grpc.handleUnaryCall<_verdor_core_v1_ReadExternalFileRequest__Output, _verdor_core_v1_ReadExternalFileResponse>;
  
  ReadSkillContent: grpc.handleUnaryCall<_verdor_core_v1_ReadSkillContentRequest__Output, _verdor_core_v1_ReadSkillContentResponse>;
  
  ReadWorkspaceFile: grpc.handleUnaryCall<_verdor_core_v1_ReadWorkspaceFileRequest__Output, _verdor_core_v1_ReadWorkspaceFileResponse>;
  
  RemoveWorktree: grpc.handleUnaryCall<_verdor_core_v1_RemoveWorktreeRequest__Output, _verdor_core_v1_RemoveWorktreeResponse>;
  
  ScanLocalSkills: grpc.handleUnaryCall<_verdor_core_v1_ScanLocalSkillsRequest__Output, _verdor_core_v1_ScanLocalSkillsResponse>;
  
  StageWorkspaceFiles: grpc.handleUnaryCall<_verdor_core_v1_StageWorkspaceFilesRequest__Output, _verdor_core_v1_StageWorkspaceFilesResponse>;
  
  SuggestCommitMessage: grpc.handleUnaryCall<_verdor_core_v1_SuggestCommitMessageRequest__Output, _verdor_core_v1_SuggestCommitMessageResponse>;
  
  UpdateSessionSkills: grpc.handleUnaryCall<_verdor_core_v1_UpdateSessionSkillsRequest__Output, _verdor_core_v1_UpdateSessionSkillsResponse>;
  
  WatchWorkspaceDirs: grpc.handleUnaryCall<_verdor_core_v1_WatchWorkspaceDirsRequest__Output, _verdor_core_v1_WatchWorkspaceDirsResponse>;
  
  WriteWorkspaceFile: grpc.handleUnaryCall<_verdor_core_v1_WriteWorkspaceFileRequest__Output, _verdor_core_v1_WriteWorkspaceFileResponse>;
  
}

export interface WorkspaceServiceDefinition extends grpc.ServiceDefinition {
  CommitWorkspaceChanges: MethodDefinition<_verdor_core_v1_CommitWorkspaceChangesRequest, _verdor_core_v1_CommitWorkspaceChangesResponse, _verdor_core_v1_CommitWorkspaceChangesRequest__Output, _verdor_core_v1_CommitWorkspaceChangesResponse__Output>
  CompleteMention: MethodDefinition<_verdor_core_v1_CompleteMentionRequest, _verdor_core_v1_CompleteMentionResponse, _verdor_core_v1_CompleteMentionRequest__Output, _verdor_core_v1_CompleteMentionResponse__Output>
  CreateWorktree: MethodDefinition<_verdor_core_v1_CreateWorktreeRequest, _verdor_core_v1_CreateWorktreeResponse, _verdor_core_v1_CreateWorktreeRequest__Output, _verdor_core_v1_CreateWorktreeResponse__Output>
  DiscardWorkspaceFiles: MethodDefinition<_verdor_core_v1_DiscardWorkspaceFilesRequest, _verdor_core_v1_DiscardWorkspaceFilesResponse, _verdor_core_v1_DiscardWorkspaceFilesRequest__Output, _verdor_core_v1_DiscardWorkspaceFilesResponse__Output>
  GetFileDiff: MethodDefinition<_verdor_core_v1_GetFileDiffRequest, _verdor_core_v1_GetFileDiffResponse, _verdor_core_v1_GetFileDiffRequest__Output, _verdor_core_v1_GetFileDiffResponse__Output>
  GetFileDiffContents: MethodDefinition<_verdor_core_v1_GetFileDiffContentsRequest, _verdor_core_v1_GetFileDiffContentsResponse, _verdor_core_v1_GetFileDiffContentsRequest__Output, _verdor_core_v1_GetFileDiffContentsResponse__Output>
  GetGitCommitDetail: MethodDefinition<_verdor_core_v1_GetGitCommitDetailRequest, _verdor_core_v1_GetGitCommitDetailResponse, _verdor_core_v1_GetGitCommitDetailRequest__Output, _verdor_core_v1_GetGitCommitDetailResponse__Output>
  GetGitCommitFileDiff: MethodDefinition<_verdor_core_v1_GetGitCommitFileDiffRequest, _verdor_core_v1_GetFileDiffResponse, _verdor_core_v1_GetGitCommitFileDiffRequest__Output, _verdor_core_v1_GetFileDiffResponse__Output>
  GetGitStatus: MethodDefinition<_verdor_core_v1_GetGitStatusRequest, _verdor_core_v1_GetGitStatusResponse, _verdor_core_v1_GetGitStatusRequest__Output, _verdor_core_v1_GetGitStatusResponse__Output>
  ImportSkill: MethodDefinition<_verdor_core_v1_ImportSkillRequest, _verdor_core_v1_ImportSkillResponse, _verdor_core_v1_ImportSkillRequest__Output, _verdor_core_v1_ImportSkillResponse__Output>
  ListCommands: MethodDefinition<_verdor_core_v1_ListCommandsRequest, _verdor_core_v1_ListCommandsResponse, _verdor_core_v1_ListCommandsRequest__Output, _verdor_core_v1_ListCommandsResponse__Output>
  ListDirectory: MethodDefinition<_verdor_core_v1_ListDirectoryRequest, _verdor_core_v1_ListDirectoryResponse, _verdor_core_v1_ListDirectoryRequest__Output, _verdor_core_v1_ListDirectoryResponse__Output>
  ListGitCommits: MethodDefinition<_verdor_core_v1_ListGitCommitsRequest, _verdor_core_v1_ListGitCommitsResponse, _verdor_core_v1_ListGitCommitsRequest__Output, _verdor_core_v1_ListGitCommitsResponse__Output>
  ListSkills: MethodDefinition<_verdor_core_v1_ListSkillsRequest, _verdor_core_v1_ListSkillsResponse, _verdor_core_v1_ListSkillsRequest__Output, _verdor_core_v1_ListSkillsResponse__Output>
  ListWorktrees: MethodDefinition<_verdor_core_v1_ListWorktreesRequest, _verdor_core_v1_ListWorktreesResponse, _verdor_core_v1_ListWorktreesRequest__Output, _verdor_core_v1_ListWorktreesResponse__Output>
  ReadExternalFile: MethodDefinition<_verdor_core_v1_ReadExternalFileRequest, _verdor_core_v1_ReadExternalFileResponse, _verdor_core_v1_ReadExternalFileRequest__Output, _verdor_core_v1_ReadExternalFileResponse__Output>
  ReadSkillContent: MethodDefinition<_verdor_core_v1_ReadSkillContentRequest, _verdor_core_v1_ReadSkillContentResponse, _verdor_core_v1_ReadSkillContentRequest__Output, _verdor_core_v1_ReadSkillContentResponse__Output>
  ReadWorkspaceFile: MethodDefinition<_verdor_core_v1_ReadWorkspaceFileRequest, _verdor_core_v1_ReadWorkspaceFileResponse, _verdor_core_v1_ReadWorkspaceFileRequest__Output, _verdor_core_v1_ReadWorkspaceFileResponse__Output>
  RemoveWorktree: MethodDefinition<_verdor_core_v1_RemoveWorktreeRequest, _verdor_core_v1_RemoveWorktreeResponse, _verdor_core_v1_RemoveWorktreeRequest__Output, _verdor_core_v1_RemoveWorktreeResponse__Output>
  ScanLocalSkills: MethodDefinition<_verdor_core_v1_ScanLocalSkillsRequest, _verdor_core_v1_ScanLocalSkillsResponse, _verdor_core_v1_ScanLocalSkillsRequest__Output, _verdor_core_v1_ScanLocalSkillsResponse__Output>
  StageWorkspaceFiles: MethodDefinition<_verdor_core_v1_StageWorkspaceFilesRequest, _verdor_core_v1_StageWorkspaceFilesResponse, _verdor_core_v1_StageWorkspaceFilesRequest__Output, _verdor_core_v1_StageWorkspaceFilesResponse__Output>
  SuggestCommitMessage: MethodDefinition<_verdor_core_v1_SuggestCommitMessageRequest, _verdor_core_v1_SuggestCommitMessageResponse, _verdor_core_v1_SuggestCommitMessageRequest__Output, _verdor_core_v1_SuggestCommitMessageResponse__Output>
  UpdateSessionSkills: MethodDefinition<_verdor_core_v1_UpdateSessionSkillsRequest, _verdor_core_v1_UpdateSessionSkillsResponse, _verdor_core_v1_UpdateSessionSkillsRequest__Output, _verdor_core_v1_UpdateSessionSkillsResponse__Output>
  WatchWorkspaceDirs: MethodDefinition<_verdor_core_v1_WatchWorkspaceDirsRequest, _verdor_core_v1_WatchWorkspaceDirsResponse, _verdor_core_v1_WatchWorkspaceDirsRequest__Output, _verdor_core_v1_WatchWorkspaceDirsResponse__Output>
  WriteWorkspaceFile: MethodDefinition<_verdor_core_v1_WriteWorkspaceFileRequest, _verdor_core_v1_WriteWorkspaceFileResponse, _verdor_core_v1_WriteWorkspaceFileRequest__Output, _verdor_core_v1_WriteWorkspaceFileResponse__Output>
}
