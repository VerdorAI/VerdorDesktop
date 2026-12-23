// Original file: proto/verdor/core/v1/artifact.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { AbortArtifactBlobUploadRequest as _verdor_core_v1_AbortArtifactBlobUploadRequest, AbortArtifactBlobUploadRequest__Output as _verdor_core_v1_AbortArtifactBlobUploadRequest__Output } from '../../../verdor/core/v1/AbortArtifactBlobUploadRequest';
import type { AbortArtifactBlobUploadResponse as _verdor_core_v1_AbortArtifactBlobUploadResponse, AbortArtifactBlobUploadResponse__Output as _verdor_core_v1_AbortArtifactBlobUploadResponse__Output } from '../../../verdor/core/v1/AbortArtifactBlobUploadResponse';
import type { CreateArtifactRequest as _verdor_core_v1_CreateArtifactRequest, CreateArtifactRequest__Output as _verdor_core_v1_CreateArtifactRequest__Output } from '../../../verdor/core/v1/CreateArtifactRequest';
import type { CreateArtifactResponse as _verdor_core_v1_CreateArtifactResponse, CreateArtifactResponse__Output as _verdor_core_v1_CreateArtifactResponse__Output } from '../../../verdor/core/v1/CreateArtifactResponse';
import type { CreateCommentThreadRequest as _verdor_core_v1_CreateCommentThreadRequest, CreateCommentThreadRequest__Output as _verdor_core_v1_CreateCommentThreadRequest__Output } from '../../../verdor/core/v1/CreateCommentThreadRequest';
import type { CreateCommentThreadResponse as _verdor_core_v1_CreateCommentThreadResponse, CreateCommentThreadResponse__Output as _verdor_core_v1_CreateCommentThreadResponse__Output } from '../../../verdor/core/v1/CreateCommentThreadResponse';
import type { DeleteArtifactRequest as _verdor_core_v1_DeleteArtifactRequest, DeleteArtifactRequest__Output as _verdor_core_v1_DeleteArtifactRequest__Output } from '../../../verdor/core/v1/DeleteArtifactRequest';
import type { DeleteArtifactResponse as _verdor_core_v1_DeleteArtifactResponse, DeleteArtifactResponse__Output as _verdor_core_v1_DeleteArtifactResponse__Output } from '../../../verdor/core/v1/DeleteArtifactResponse';
import type { DeleteCommentThreadRequest as _verdor_core_v1_DeleteCommentThreadRequest, DeleteCommentThreadRequest__Output as _verdor_core_v1_DeleteCommentThreadRequest__Output } from '../../../verdor/core/v1/DeleteCommentThreadRequest';
import type { DeleteCommentThreadResponse as _verdor_core_v1_DeleteCommentThreadResponse, DeleteCommentThreadResponse__Output as _verdor_core_v1_DeleteCommentThreadResponse__Output } from '../../../verdor/core/v1/DeleteCommentThreadResponse';
import type { DeleteUnsentCommentRequest as _verdor_core_v1_DeleteUnsentCommentRequest, DeleteUnsentCommentRequest__Output as _verdor_core_v1_DeleteUnsentCommentRequest__Output } from '../../../verdor/core/v1/DeleteUnsentCommentRequest';
import type { DeleteUnsentCommentResponse as _verdor_core_v1_DeleteUnsentCommentResponse, DeleteUnsentCommentResponse__Output as _verdor_core_v1_DeleteUnsentCommentResponse__Output } from '../../../verdor/core/v1/DeleteUnsentCommentResponse';
import type { EraseArtifactRequest as _verdor_core_v1_EraseArtifactRequest, EraseArtifactRequest__Output as _verdor_core_v1_EraseArtifactRequest__Output } from '../../../verdor/core/v1/EraseArtifactRequest';
import type { EraseArtifactResponse as _verdor_core_v1_EraseArtifactResponse, EraseArtifactResponse__Output as _verdor_core_v1_EraseArtifactResponse__Output } from '../../../verdor/core/v1/EraseArtifactResponse';
import type { GetArtifactDiffRequest as _verdor_core_v1_GetArtifactDiffRequest, GetArtifactDiffRequest__Output as _verdor_core_v1_GetArtifactDiffRequest__Output } from '../../../verdor/core/v1/GetArtifactDiffRequest';
import type { GetArtifactDiffResponse as _verdor_core_v1_GetArtifactDiffResponse, GetArtifactDiffResponse__Output as _verdor_core_v1_GetArtifactDiffResponse__Output } from '../../../verdor/core/v1/GetArtifactDiffResponse';
import type { GetArtifactRequest as _verdor_core_v1_GetArtifactRequest, GetArtifactRequest__Output as _verdor_core_v1_GetArtifactRequest__Output } from '../../../verdor/core/v1/GetArtifactRequest';
import type { GetArtifactResponse as _verdor_core_v1_GetArtifactResponse, GetArtifactResponse__Output as _verdor_core_v1_GetArtifactResponse__Output } from '../../../verdor/core/v1/GetArtifactResponse';
import type { GetArtifactTypeGuidanceRequest as _verdor_core_v1_GetArtifactTypeGuidanceRequest, GetArtifactTypeGuidanceRequest__Output as _verdor_core_v1_GetArtifactTypeGuidanceRequest__Output } from '../../../verdor/core/v1/GetArtifactTypeGuidanceRequest';
import type { GetArtifactTypeGuidanceResponse as _verdor_core_v1_GetArtifactTypeGuidanceResponse, GetArtifactTypeGuidanceResponse__Output as _verdor_core_v1_GetArtifactTypeGuidanceResponse__Output } from '../../../verdor/core/v1/GetArtifactTypeGuidanceResponse';
import type { GetArtifactVersionRequest as _verdor_core_v1_GetArtifactVersionRequest, GetArtifactVersionRequest__Output as _verdor_core_v1_GetArtifactVersionRequest__Output } from '../../../verdor/core/v1/GetArtifactVersionRequest';
import type { GetArtifactVersionResponse as _verdor_core_v1_GetArtifactVersionResponse, GetArtifactVersionResponse__Output as _verdor_core_v1_GetArtifactVersionResponse__Output } from '../../../verdor/core/v1/GetArtifactVersionResponse';
import type { ListArtifactTypesRequest as _verdor_core_v1_ListArtifactTypesRequest, ListArtifactTypesRequest__Output as _verdor_core_v1_ListArtifactTypesRequest__Output } from '../../../verdor/core/v1/ListArtifactTypesRequest';
import type { ListArtifactTypesResponse as _verdor_core_v1_ListArtifactTypesResponse, ListArtifactTypesResponse__Output as _verdor_core_v1_ListArtifactTypesResponse__Output } from '../../../verdor/core/v1/ListArtifactTypesResponse';
import type { ListArtifactVersionsRequest as _verdor_core_v1_ListArtifactVersionsRequest, ListArtifactVersionsRequest__Output as _verdor_core_v1_ListArtifactVersionsRequest__Output } from '../../../verdor/core/v1/ListArtifactVersionsRequest';
import type { ListArtifactVersionsResponse as _verdor_core_v1_ListArtifactVersionsResponse, ListArtifactVersionsResponse__Output as _verdor_core_v1_ListArtifactVersionsResponse__Output } from '../../../verdor/core/v1/ListArtifactVersionsResponse';
import type { ListArtifactsRequest as _verdor_core_v1_ListArtifactsRequest, ListArtifactsRequest__Output as _verdor_core_v1_ListArtifactsRequest__Output } from '../../../verdor/core/v1/ListArtifactsRequest';
import type { ListArtifactsResponse as _verdor_core_v1_ListArtifactsResponse, ListArtifactsResponse__Output as _verdor_core_v1_ListArtifactsResponse__Output } from '../../../verdor/core/v1/ListArtifactsResponse';
import type { ListCommentThreadsRequest as _verdor_core_v1_ListCommentThreadsRequest, ListCommentThreadsRequest__Output as _verdor_core_v1_ListCommentThreadsRequest__Output } from '../../../verdor/core/v1/ListCommentThreadsRequest';
import type { ListCommentThreadsResponse as _verdor_core_v1_ListCommentThreadsResponse, ListCommentThreadsResponse__Output as _verdor_core_v1_ListCommentThreadsResponse__Output } from '../../../verdor/core/v1/ListCommentThreadsResponse';
import type { MarkArtifactSeenRequest as _verdor_core_v1_MarkArtifactSeenRequest, MarkArtifactSeenRequest__Output as _verdor_core_v1_MarkArtifactSeenRequest__Output } from '../../../verdor/core/v1/MarkArtifactSeenRequest';
import type { MarkArtifactSeenResponse as _verdor_core_v1_MarkArtifactSeenResponse, MarkArtifactSeenResponse__Output as _verdor_core_v1_MarkArtifactSeenResponse__Output } from '../../../verdor/core/v1/MarkArtifactSeenResponse';
import type { MarkCommentsSentRequest as _verdor_core_v1_MarkCommentsSentRequest, MarkCommentsSentRequest__Output as _verdor_core_v1_MarkCommentsSentRequest__Output } from '../../../verdor/core/v1/MarkCommentsSentRequest';
import type { MarkCommentsSentResponse as _verdor_core_v1_MarkCommentsSentResponse, MarkCommentsSentResponse__Output as _verdor_core_v1_MarkCommentsSentResponse__Output } from '../../../verdor/core/v1/MarkCommentsSentResponse';
import type { PullArtifactBlobRequest as _verdor_core_v1_PullArtifactBlobRequest, PullArtifactBlobRequest__Output as _verdor_core_v1_PullArtifactBlobRequest__Output } from '../../../verdor/core/v1/PullArtifactBlobRequest';
import type { PullArtifactBlobResponse as _verdor_core_v1_PullArtifactBlobResponse, PullArtifactBlobResponse__Output as _verdor_core_v1_PullArtifactBlobResponse__Output } from '../../../verdor/core/v1/PullArtifactBlobResponse';
import type { PurgeExpiredArtifactsRequest as _verdor_core_v1_PurgeExpiredArtifactsRequest, PurgeExpiredArtifactsRequest__Output as _verdor_core_v1_PurgeExpiredArtifactsRequest__Output } from '../../../verdor/core/v1/PurgeExpiredArtifactsRequest';
import type { PurgeExpiredArtifactsResponse as _verdor_core_v1_PurgeExpiredArtifactsResponse, PurgeExpiredArtifactsResponse__Output as _verdor_core_v1_PurgeExpiredArtifactsResponse__Output } from '../../../verdor/core/v1/PurgeExpiredArtifactsResponse';
import type { RenameArtifactRequest as _verdor_core_v1_RenameArtifactRequest, RenameArtifactRequest__Output as _verdor_core_v1_RenameArtifactRequest__Output } from '../../../verdor/core/v1/RenameArtifactRequest';
import type { RenameArtifactResponse as _verdor_core_v1_RenameArtifactResponse, RenameArtifactResponse__Output as _verdor_core_v1_RenameArtifactResponse__Output } from '../../../verdor/core/v1/RenameArtifactResponse';
import type { ReplyCommentThreadRequest as _verdor_core_v1_ReplyCommentThreadRequest, ReplyCommentThreadRequest__Output as _verdor_core_v1_ReplyCommentThreadRequest__Output } from '../../../verdor/core/v1/ReplyCommentThreadRequest';
import type { ReplyCommentThreadResponse as _verdor_core_v1_ReplyCommentThreadResponse, ReplyCommentThreadResponse__Output as _verdor_core_v1_ReplyCommentThreadResponse__Output } from '../../../verdor/core/v1/ReplyCommentThreadResponse';
import type { RestoreArtifactVersionRequest as _verdor_core_v1_RestoreArtifactVersionRequest, RestoreArtifactVersionRequest__Output as _verdor_core_v1_RestoreArtifactVersionRequest__Output } from '../../../verdor/core/v1/RestoreArtifactVersionRequest';
import type { RestoreArtifactVersionResponse as _verdor_core_v1_RestoreArtifactVersionResponse, RestoreArtifactVersionResponse__Output as _verdor_core_v1_RestoreArtifactVersionResponse__Output } from '../../../verdor/core/v1/RestoreArtifactVersionResponse';
import type { RestoreDeletedArtifactRequest as _verdor_core_v1_RestoreDeletedArtifactRequest, RestoreDeletedArtifactRequest__Output as _verdor_core_v1_RestoreDeletedArtifactRequest__Output } from '../../../verdor/core/v1/RestoreDeletedArtifactRequest';
import type { RestoreDeletedArtifactResponse as _verdor_core_v1_RestoreDeletedArtifactResponse, RestoreDeletedArtifactResponse__Output as _verdor_core_v1_RestoreDeletedArtifactResponse__Output } from '../../../verdor/core/v1/RestoreDeletedArtifactResponse';
import type { SetCommentThreadResolvedRequest as _verdor_core_v1_SetCommentThreadResolvedRequest, SetCommentThreadResolvedRequest__Output as _verdor_core_v1_SetCommentThreadResolvedRequest__Output } from '../../../verdor/core/v1/SetCommentThreadResolvedRequest';
import type { SetCommentThreadResolvedResponse as _verdor_core_v1_SetCommentThreadResolvedResponse, SetCommentThreadResolvedResponse__Output as _verdor_core_v1_SetCommentThreadResolvedResponse__Output } from '../../../verdor/core/v1/SetCommentThreadResolvedResponse';
import type { UpdateArtifactRequest as _verdor_core_v1_UpdateArtifactRequest, UpdateArtifactRequest__Output as _verdor_core_v1_UpdateArtifactRequest__Output } from '../../../verdor/core/v1/UpdateArtifactRequest';
import type { UpdateArtifactResponse as _verdor_core_v1_UpdateArtifactResponse, UpdateArtifactResponse__Output as _verdor_core_v1_UpdateArtifactResponse__Output } from '../../../verdor/core/v1/UpdateArtifactResponse';
import type { UploadArtifactBlobChunkRequest as _verdor_core_v1_UploadArtifactBlobChunkRequest, UploadArtifactBlobChunkRequest__Output as _verdor_core_v1_UploadArtifactBlobChunkRequest__Output } from '../../../verdor/core/v1/UploadArtifactBlobChunkRequest';
import type { UploadArtifactBlobChunkResponse as _verdor_core_v1_UploadArtifactBlobChunkResponse, UploadArtifactBlobChunkResponse__Output as _verdor_core_v1_UploadArtifactBlobChunkResponse__Output } from '../../../verdor/core/v1/UploadArtifactBlobChunkResponse';
import type { WatchArtifactEventsRequest as _verdor_core_v1_WatchArtifactEventsRequest, WatchArtifactEventsRequest__Output as _verdor_core_v1_WatchArtifactEventsRequest__Output } from '../../../verdor/core/v1/WatchArtifactEventsRequest';
import type { WatchArtifactEventsResponse as _verdor_core_v1_WatchArtifactEventsResponse, WatchArtifactEventsResponse__Output as _verdor_core_v1_WatchArtifactEventsResponse__Output } from '../../../verdor/core/v1/WatchArtifactEventsResponse';

export interface ArtifactServiceClient extends grpc.Client {
  AbortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  AbortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  AbortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  AbortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  abortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  abortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  abortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  abortArtifactBlobUpload(argument: _verdor_core_v1_AbortArtifactBlobUploadRequest, callback: grpc.requestCallback<_verdor_core_v1_AbortArtifactBlobUploadResponse__Output>): grpc.ClientUnaryCall;
  
  CreateArtifact(argument: _verdor_core_v1_CreateArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  CreateArtifact(argument: _verdor_core_v1_CreateArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  CreateArtifact(argument: _verdor_core_v1_CreateArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  CreateArtifact(argument: _verdor_core_v1_CreateArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  createArtifact(argument: _verdor_core_v1_CreateArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  createArtifact(argument: _verdor_core_v1_CreateArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  createArtifact(argument: _verdor_core_v1_CreateArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  createArtifact(argument: _verdor_core_v1_CreateArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  CreateCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  CreateCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  CreateCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  CreateCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  createCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  createCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  createCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  createCommentThread(argument: _verdor_core_v1_CreateCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  DeleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  DeleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  DeleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  deleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  deleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  deleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  deleteArtifact(argument: _verdor_core_v1_DeleteArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  DeleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  DeleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  DeleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  deleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  deleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  deleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  deleteCommentThread(argument: _verdor_core_v1_DeleteCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  DeleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  DeleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  DeleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  deleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  deleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  deleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  deleteUnsentComment(argument: _verdor_core_v1_DeleteUnsentCommentRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteUnsentCommentResponse__Output>): grpc.ClientUnaryCall;
  
  EraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  EraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  EraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  EraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  eraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  eraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  eraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  eraseArtifact(argument: _verdor_core_v1_EraseArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_EraseArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  GetArtifact(argument: _verdor_core_v1_GetArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  GetArtifact(argument: _verdor_core_v1_GetArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  GetArtifact(argument: _verdor_core_v1_GetArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  GetArtifact(argument: _verdor_core_v1_GetArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  getArtifact(argument: _verdor_core_v1_GetArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  getArtifact(argument: _verdor_core_v1_GetArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  getArtifact(argument: _verdor_core_v1_GetArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  getArtifact(argument: _verdor_core_v1_GetArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  GetArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  getArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  getArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  getArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  getArtifactDiff(argument: _verdor_core_v1_GetArtifactDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactDiffResponse__Output>): grpc.ClientUnaryCall;
  
  GetArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  getArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  getArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  getArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  getArtifactTypeGuidance(argument: _verdor_core_v1_GetArtifactTypeGuidanceRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>): grpc.ClientUnaryCall;
  
  GetArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  GetArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  getArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  getArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  getArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  getArtifactVersion(argument: _verdor_core_v1_GetArtifactVersionRequest, callback: grpc.requestCallback<_verdor_core_v1_GetArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  
  ListArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  listArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  listArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  listArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  listArtifactTypes(argument: _verdor_core_v1_ListArtifactTypesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactTypesResponse__Output>): grpc.ClientUnaryCall;
  
  ListArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  listArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  listArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  listArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  listArtifactVersions(argument: _verdor_core_v1_ListArtifactVersionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactVersionsResponse__Output>): grpc.ClientUnaryCall;
  
  ListArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  ListArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  listArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  listArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  listArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  listArtifacts(argument: _verdor_core_v1_ListArtifactsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListArtifactsResponse__Output>): grpc.ClientUnaryCall;
  
  ListCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  ListCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  ListCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  ListCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  listCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  listCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  listCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  listCommentThreads(argument: _verdor_core_v1_ListCommentThreadsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListCommentThreadsResponse__Output>): grpc.ClientUnaryCall;
  
  MarkArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  MarkArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  MarkArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  MarkArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  markArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  markArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  markArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  markArtifactSeen(argument: _verdor_core_v1_MarkArtifactSeenRequest, callback: grpc.requestCallback<_verdor_core_v1_MarkArtifactSeenResponse__Output>): grpc.ClientUnaryCall;
  
  MarkCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  MarkCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  MarkCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  MarkCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  markCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  markCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  markCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  markCommentsSent(argument: _verdor_core_v1_MarkCommentsSentRequest, callback: grpc.requestCallback<_verdor_core_v1_MarkCommentsSentResponse__Output>): grpc.ClientUnaryCall;
  
  PullArtifactBlob(argument: _verdor_core_v1_PullArtifactBlobRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_PullArtifactBlobResponse__Output>;
  PullArtifactBlob(argument: _verdor_core_v1_PullArtifactBlobRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_PullArtifactBlobResponse__Output>;
  pullArtifactBlob(argument: _verdor_core_v1_PullArtifactBlobRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_PullArtifactBlobResponse__Output>;
  pullArtifactBlob(argument: _verdor_core_v1_PullArtifactBlobRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_PullArtifactBlobResponse__Output>;
  
  PurgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  PurgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  PurgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  PurgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  purgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  purgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  purgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  purgeExpiredArtifacts(argument: _verdor_core_v1_PurgeExpiredArtifactsRequest, callback: grpc.requestCallback<_verdor_core_v1_PurgeExpiredArtifactsResponse__Output>): grpc.ClientUnaryCall;
  
  RenameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  RenameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  RenameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  RenameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  renameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  renameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  renameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  renameArtifact(argument: _verdor_core_v1_RenameArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_RenameArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  ReplyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  ReplyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  ReplyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  ReplyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  replyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  replyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  replyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  replyCommentThread(argument: _verdor_core_v1_ReplyCommentThreadRequest, callback: grpc.requestCallback<_verdor_core_v1_ReplyCommentThreadResponse__Output>): grpc.ClientUnaryCall;
  
  RestoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  RestoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  RestoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  RestoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  restoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  restoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  restoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  restoreArtifactVersion(argument: _verdor_core_v1_RestoreArtifactVersionRequest, callback: grpc.requestCallback<_verdor_core_v1_RestoreArtifactVersionResponse__Output>): grpc.ClientUnaryCall;
  
  RestoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  RestoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  RestoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  RestoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  restoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  restoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  restoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  restoreDeletedArtifact(argument: _verdor_core_v1_RestoreDeletedArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_RestoreDeletedArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  SetCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  SetCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  SetCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  SetCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  setCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  setCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  setCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  setCommentThreadResolved(argument: _verdor_core_v1_SetCommentThreadResolvedRequest, callback: grpc.requestCallback<_verdor_core_v1_SetCommentThreadResolvedResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  UpdateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  UpdateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  UpdateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  updateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  updateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  updateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  updateArtifact(argument: _verdor_core_v1_UpdateArtifactRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateArtifactResponse__Output>): grpc.ClientUnaryCall;
  
  UploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  UploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  UploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  UploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  uploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  uploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  uploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  uploadArtifactBlobChunk(argument: _verdor_core_v1_UploadArtifactBlobChunkRequest, callback: grpc.requestCallback<_verdor_core_v1_UploadArtifactBlobChunkResponse__Output>): grpc.ClientUnaryCall;
  
  WatchArtifactEvents(argument: _verdor_core_v1_WatchArtifactEventsRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_WatchArtifactEventsResponse__Output>;
  WatchArtifactEvents(argument: _verdor_core_v1_WatchArtifactEventsRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_WatchArtifactEventsResponse__Output>;
  watchArtifactEvents(argument: _verdor_core_v1_WatchArtifactEventsRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_WatchArtifactEventsResponse__Output>;
  watchArtifactEvents(argument: _verdor_core_v1_WatchArtifactEventsRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_WatchArtifactEventsResponse__Output>;
  
}

export interface ArtifactServiceHandlers extends grpc.UntypedServiceImplementation {
  AbortArtifactBlobUpload: grpc.handleUnaryCall<_verdor_core_v1_AbortArtifactBlobUploadRequest__Output, _verdor_core_v1_AbortArtifactBlobUploadResponse>;
  
  CreateArtifact: grpc.handleUnaryCall<_verdor_core_v1_CreateArtifactRequest__Output, _verdor_core_v1_CreateArtifactResponse>;
  
  CreateCommentThread: grpc.handleUnaryCall<_verdor_core_v1_CreateCommentThreadRequest__Output, _verdor_core_v1_CreateCommentThreadResponse>;
  
  DeleteArtifact: grpc.handleUnaryCall<_verdor_core_v1_DeleteArtifactRequest__Output, _verdor_core_v1_DeleteArtifactResponse>;
  
  DeleteCommentThread: grpc.handleUnaryCall<_verdor_core_v1_DeleteCommentThreadRequest__Output, _verdor_core_v1_DeleteCommentThreadResponse>;
  
  DeleteUnsentComment: grpc.handleUnaryCall<_verdor_core_v1_DeleteUnsentCommentRequest__Output, _verdor_core_v1_DeleteUnsentCommentResponse>;
  
  EraseArtifact: grpc.handleUnaryCall<_verdor_core_v1_EraseArtifactRequest__Output, _verdor_core_v1_EraseArtifactResponse>;
  
  GetArtifact: grpc.handleUnaryCall<_verdor_core_v1_GetArtifactRequest__Output, _verdor_core_v1_GetArtifactResponse>;
  
  GetArtifactDiff: grpc.handleUnaryCall<_verdor_core_v1_GetArtifactDiffRequest__Output, _verdor_core_v1_GetArtifactDiffResponse>;
  
  GetArtifactTypeGuidance: grpc.handleUnaryCall<_verdor_core_v1_GetArtifactTypeGuidanceRequest__Output, _verdor_core_v1_GetArtifactTypeGuidanceResponse>;
  
  GetArtifactVersion: grpc.handleUnaryCall<_verdor_core_v1_GetArtifactVersionRequest__Output, _verdor_core_v1_GetArtifactVersionResponse>;
  
  ListArtifactTypes: grpc.handleUnaryCall<_verdor_core_v1_ListArtifactTypesRequest__Output, _verdor_core_v1_ListArtifactTypesResponse>;
  
  ListArtifactVersions: grpc.handleUnaryCall<_verdor_core_v1_ListArtifactVersionsRequest__Output, _verdor_core_v1_ListArtifactVersionsResponse>;
  
  ListArtifacts: grpc.handleUnaryCall<_verdor_core_v1_ListArtifactsRequest__Output, _verdor_core_v1_ListArtifactsResponse>;
  
  ListCommentThreads: grpc.handleUnaryCall<_verdor_core_v1_ListCommentThreadsRequest__Output, _verdor_core_v1_ListCommentThreadsResponse>;
  
  MarkArtifactSeen: grpc.handleUnaryCall<_verdor_core_v1_MarkArtifactSeenRequest__Output, _verdor_core_v1_MarkArtifactSeenResponse>;
  
  MarkCommentsSent: grpc.handleUnaryCall<_verdor_core_v1_MarkCommentsSentRequest__Output, _verdor_core_v1_MarkCommentsSentResponse>;
  
  PullArtifactBlob: grpc.handleServerStreamingCall<_verdor_core_v1_PullArtifactBlobRequest__Output, _verdor_core_v1_PullArtifactBlobResponse>;
  
  PurgeExpiredArtifacts: grpc.handleUnaryCall<_verdor_core_v1_PurgeExpiredArtifactsRequest__Output, _verdor_core_v1_PurgeExpiredArtifactsResponse>;
  
  RenameArtifact: grpc.handleUnaryCall<_verdor_core_v1_RenameArtifactRequest__Output, _verdor_core_v1_RenameArtifactResponse>;
  
  ReplyCommentThread: grpc.handleUnaryCall<_verdor_core_v1_ReplyCommentThreadRequest__Output, _verdor_core_v1_ReplyCommentThreadResponse>;
  
  RestoreArtifactVersion: grpc.handleUnaryCall<_verdor_core_v1_RestoreArtifactVersionRequest__Output, _verdor_core_v1_RestoreArtifactVersionResponse>;
  
  RestoreDeletedArtifact: grpc.handleUnaryCall<_verdor_core_v1_RestoreDeletedArtifactRequest__Output, _verdor_core_v1_RestoreDeletedArtifactResponse>;
  
  SetCommentThreadResolved: grpc.handleUnaryCall<_verdor_core_v1_SetCommentThreadResolvedRequest__Output, _verdor_core_v1_SetCommentThreadResolvedResponse>;
  
  UpdateArtifact: grpc.handleUnaryCall<_verdor_core_v1_UpdateArtifactRequest__Output, _verdor_core_v1_UpdateArtifactResponse>;
  
  UploadArtifactBlobChunk: grpc.handleUnaryCall<_verdor_core_v1_UploadArtifactBlobChunkRequest__Output, _verdor_core_v1_UploadArtifactBlobChunkResponse>;
  
  WatchArtifactEvents: grpc.handleServerStreamingCall<_verdor_core_v1_WatchArtifactEventsRequest__Output, _verdor_core_v1_WatchArtifactEventsResponse>;
  
}

export interface ArtifactServiceDefinition extends grpc.ServiceDefinition {
  AbortArtifactBlobUpload: MethodDefinition<_verdor_core_v1_AbortArtifactBlobUploadRequest, _verdor_core_v1_AbortArtifactBlobUploadResponse, _verdor_core_v1_AbortArtifactBlobUploadRequest__Output, _verdor_core_v1_AbortArtifactBlobUploadResponse__Output>
  CreateArtifact: MethodDefinition<_verdor_core_v1_CreateArtifactRequest, _verdor_core_v1_CreateArtifactResponse, _verdor_core_v1_CreateArtifactRequest__Output, _verdor_core_v1_CreateArtifactResponse__Output>
  CreateCommentThread: MethodDefinition<_verdor_core_v1_CreateCommentThreadRequest, _verdor_core_v1_CreateCommentThreadResponse, _verdor_core_v1_CreateCommentThreadRequest__Output, _verdor_core_v1_CreateCommentThreadResponse__Output>
  DeleteArtifact: MethodDefinition<_verdor_core_v1_DeleteArtifactRequest, _verdor_core_v1_DeleteArtifactResponse, _verdor_core_v1_DeleteArtifactRequest__Output, _verdor_core_v1_DeleteArtifactResponse__Output>
  DeleteCommentThread: MethodDefinition<_verdor_core_v1_DeleteCommentThreadRequest, _verdor_core_v1_DeleteCommentThreadResponse, _verdor_core_v1_DeleteCommentThreadRequest__Output, _verdor_core_v1_DeleteCommentThreadResponse__Output>
  DeleteUnsentComment: MethodDefinition<_verdor_core_v1_DeleteUnsentCommentRequest, _verdor_core_v1_DeleteUnsentCommentResponse, _verdor_core_v1_DeleteUnsentCommentRequest__Output, _verdor_core_v1_DeleteUnsentCommentResponse__Output>
  EraseArtifact: MethodDefinition<_verdor_core_v1_EraseArtifactRequest, _verdor_core_v1_EraseArtifactResponse, _verdor_core_v1_EraseArtifactRequest__Output, _verdor_core_v1_EraseArtifactResponse__Output>
  GetArtifact: MethodDefinition<_verdor_core_v1_GetArtifactRequest, _verdor_core_v1_GetArtifactResponse, _verdor_core_v1_GetArtifactRequest__Output, _verdor_core_v1_GetArtifactResponse__Output>
  GetArtifactDiff: MethodDefinition<_verdor_core_v1_GetArtifactDiffRequest, _verdor_core_v1_GetArtifactDiffResponse, _verdor_core_v1_GetArtifactDiffRequest__Output, _verdor_core_v1_GetArtifactDiffResponse__Output>
  GetArtifactTypeGuidance: MethodDefinition<_verdor_core_v1_GetArtifactTypeGuidanceRequest, _verdor_core_v1_GetArtifactTypeGuidanceResponse, _verdor_core_v1_GetArtifactTypeGuidanceRequest__Output, _verdor_core_v1_GetArtifactTypeGuidanceResponse__Output>
  GetArtifactVersion: MethodDefinition<_verdor_core_v1_GetArtifactVersionRequest, _verdor_core_v1_GetArtifactVersionResponse, _verdor_core_v1_GetArtifactVersionRequest__Output, _verdor_core_v1_GetArtifactVersionResponse__Output>
  ListArtifactTypes: MethodDefinition<_verdor_core_v1_ListArtifactTypesRequest, _verdor_core_v1_ListArtifactTypesResponse, _verdor_core_v1_ListArtifactTypesRequest__Output, _verdor_core_v1_ListArtifactTypesResponse__Output>
  ListArtifactVersions: MethodDefinition<_verdor_core_v1_ListArtifactVersionsRequest, _verdor_core_v1_ListArtifactVersionsResponse, _verdor_core_v1_ListArtifactVersionsRequest__Output, _verdor_core_v1_ListArtifactVersionsResponse__Output>
  ListArtifacts: MethodDefinition<_verdor_core_v1_ListArtifactsRequest, _verdor_core_v1_ListArtifactsResponse, _verdor_core_v1_ListArtifactsRequest__Output, _verdor_core_v1_ListArtifactsResponse__Output>
  ListCommentThreads: MethodDefinition<_verdor_core_v1_ListCommentThreadsRequest, _verdor_core_v1_ListCommentThreadsResponse, _verdor_core_v1_ListCommentThreadsRequest__Output, _verdor_core_v1_ListCommentThreadsResponse__Output>
  MarkArtifactSeen: MethodDefinition<_verdor_core_v1_MarkArtifactSeenRequest, _verdor_core_v1_MarkArtifactSeenResponse, _verdor_core_v1_MarkArtifactSeenRequest__Output, _verdor_core_v1_MarkArtifactSeenResponse__Output>
  MarkCommentsSent: MethodDefinition<_verdor_core_v1_MarkCommentsSentRequest, _verdor_core_v1_MarkCommentsSentResponse, _verdor_core_v1_MarkCommentsSentRequest__Output, _verdor_core_v1_MarkCommentsSentResponse__Output>
  PullArtifactBlob: MethodDefinition<_verdor_core_v1_PullArtifactBlobRequest, _verdor_core_v1_PullArtifactBlobResponse, _verdor_core_v1_PullArtifactBlobRequest__Output, _verdor_core_v1_PullArtifactBlobResponse__Output>
  PurgeExpiredArtifacts: MethodDefinition<_verdor_core_v1_PurgeExpiredArtifactsRequest, _verdor_core_v1_PurgeExpiredArtifactsResponse, _verdor_core_v1_PurgeExpiredArtifactsRequest__Output, _verdor_core_v1_PurgeExpiredArtifactsResponse__Output>
  RenameArtifact: MethodDefinition<_verdor_core_v1_RenameArtifactRequest, _verdor_core_v1_RenameArtifactResponse, _verdor_core_v1_RenameArtifactRequest__Output, _verdor_core_v1_RenameArtifactResponse__Output>
  ReplyCommentThread: MethodDefinition<_verdor_core_v1_ReplyCommentThreadRequest, _verdor_core_v1_ReplyCommentThreadResponse, _verdor_core_v1_ReplyCommentThreadRequest__Output, _verdor_core_v1_ReplyCommentThreadResponse__Output>
  RestoreArtifactVersion: MethodDefinition<_verdor_core_v1_RestoreArtifactVersionRequest, _verdor_core_v1_RestoreArtifactVersionResponse, _verdor_core_v1_RestoreArtifactVersionRequest__Output, _verdor_core_v1_RestoreArtifactVersionResponse__Output>
  RestoreDeletedArtifact: MethodDefinition<_verdor_core_v1_RestoreDeletedArtifactRequest, _verdor_core_v1_RestoreDeletedArtifactResponse, _verdor_core_v1_RestoreDeletedArtifactRequest__Output, _verdor_core_v1_RestoreDeletedArtifactResponse__Output>
  SetCommentThreadResolved: MethodDefinition<_verdor_core_v1_SetCommentThreadResolvedRequest, _verdor_core_v1_SetCommentThreadResolvedResponse, _verdor_core_v1_SetCommentThreadResolvedRequest__Output, _verdor_core_v1_SetCommentThreadResolvedResponse__Output>
  UpdateArtifact: MethodDefinition<_verdor_core_v1_UpdateArtifactRequest, _verdor_core_v1_UpdateArtifactResponse, _verdor_core_v1_UpdateArtifactRequest__Output, _verdor_core_v1_UpdateArtifactResponse__Output>
  UploadArtifactBlobChunk: MethodDefinition<_verdor_core_v1_UploadArtifactBlobChunkRequest, _verdor_core_v1_UploadArtifactBlobChunkResponse, _verdor_core_v1_UploadArtifactBlobChunkRequest__Output, _verdor_core_v1_UploadArtifactBlobChunkResponse__Output>
  WatchArtifactEvents: MethodDefinition<_verdor_core_v1_WatchArtifactEventsRequest, _verdor_core_v1_WatchArtifactEventsResponse, _verdor_core_v1_WatchArtifactEventsRequest__Output, _verdor_core_v1_WatchArtifactEventsResponse__Output>
}
