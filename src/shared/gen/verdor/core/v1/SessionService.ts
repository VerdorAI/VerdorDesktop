// Original file: proto/verdor/core/v1/session.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { ArchiveSessionRequest as _verdor_core_v1_ArchiveSessionRequest, ArchiveSessionRequest__Output as _verdor_core_v1_ArchiveSessionRequest__Output } from '../../../verdor/core/v1/ArchiveSessionRequest';
import type { ArchiveSessionResponse as _verdor_core_v1_ArchiveSessionResponse, ArchiveSessionResponse__Output as _verdor_core_v1_ArchiveSessionResponse__Output } from '../../../verdor/core/v1/ArchiveSessionResponse';
import type { BatchDeleteTagDefinitionsRequest as _verdor_core_v1_BatchDeleteTagDefinitionsRequest, BatchDeleteTagDefinitionsRequest__Output as _verdor_core_v1_BatchDeleteTagDefinitionsRequest__Output } from '../../../verdor/core/v1/BatchDeleteTagDefinitionsRequest';
import type { BatchDeleteTagDefinitionsResponse as _verdor_core_v1_BatchDeleteTagDefinitionsResponse, BatchDeleteTagDefinitionsResponse__Output as _verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output } from '../../../verdor/core/v1/BatchDeleteTagDefinitionsResponse';
import type { BatchUpdateSessionTagsRequest as _verdor_core_v1_BatchUpdateSessionTagsRequest, BatchUpdateSessionTagsRequest__Output as _verdor_core_v1_BatchUpdateSessionTagsRequest__Output } from '../../../verdor/core/v1/BatchUpdateSessionTagsRequest';
import type { BatchUpdateSessionTagsResponse as _verdor_core_v1_BatchUpdateSessionTagsResponse, BatchUpdateSessionTagsResponse__Output as _verdor_core_v1_BatchUpdateSessionTagsResponse__Output } from '../../../verdor/core/v1/BatchUpdateSessionTagsResponse';
import type { CancelContinuationRequest as _verdor_core_v1_CancelContinuationRequest, CancelContinuationRequest__Output as _verdor_core_v1_CancelContinuationRequest__Output } from '../../../verdor/core/v1/CancelContinuationRequest';
import type { CancelContinuationResponse as _verdor_core_v1_CancelContinuationResponse, CancelContinuationResponse__Output as _verdor_core_v1_CancelContinuationResponse__Output } from '../../../verdor/core/v1/CancelContinuationResponse';
import type { ClearSessionRecapRequest as _verdor_core_v1_ClearSessionRecapRequest, ClearSessionRecapRequest__Output as _verdor_core_v1_ClearSessionRecapRequest__Output } from '../../../verdor/core/v1/ClearSessionRecapRequest';
import type { ClearSessionRecapResponse as _verdor_core_v1_ClearSessionRecapResponse, ClearSessionRecapResponse__Output as _verdor_core_v1_ClearSessionRecapResponse__Output } from '../../../verdor/core/v1/ClearSessionRecapResponse';
import type { CommitContinuationRequest as _verdor_core_v1_CommitContinuationRequest, CommitContinuationRequest__Output as _verdor_core_v1_CommitContinuationRequest__Output } from '../../../verdor/core/v1/CommitContinuationRequest';
import type { CommitContinuationResponse as _verdor_core_v1_CommitContinuationResponse, CommitContinuationResponse__Output as _verdor_core_v1_CommitContinuationResponse__Output } from '../../../verdor/core/v1/CommitContinuationResponse';
import type { ContinuationSummaryFrame as _verdor_core_v1_ContinuationSummaryFrame, ContinuationSummaryFrame__Output as _verdor_core_v1_ContinuationSummaryFrame__Output } from '../../../verdor/core/v1/ContinuationSummaryFrame';
import type { CreateSessionRequest as _verdor_core_v1_CreateSessionRequest, CreateSessionRequest__Output as _verdor_core_v1_CreateSessionRequest__Output } from '../../../verdor/core/v1/CreateSessionRequest';
import type { CreateSessionResponse as _verdor_core_v1_CreateSessionResponse, CreateSessionResponse__Output as _verdor_core_v1_CreateSessionResponse__Output } from '../../../verdor/core/v1/CreateSessionResponse';
import type { CreateSessionStreamFrame as _verdor_core_v1_CreateSessionStreamFrame, CreateSessionStreamFrame__Output as _verdor_core_v1_CreateSessionStreamFrame__Output } from '../../../verdor/core/v1/CreateSessionStreamFrame';
import type { DeleteComposerDraftRequest as _verdor_core_v1_DeleteComposerDraftRequest, DeleteComposerDraftRequest__Output as _verdor_core_v1_DeleteComposerDraftRequest__Output } from '../../../verdor/core/v1/DeleteComposerDraftRequest';
import type { DeleteComposerDraftResponse as _verdor_core_v1_DeleteComposerDraftResponse, DeleteComposerDraftResponse__Output as _verdor_core_v1_DeleteComposerDraftResponse__Output } from '../../../verdor/core/v1/DeleteComposerDraftResponse';
import type { DeleteSessionRequest as _verdor_core_v1_DeleteSessionRequest, DeleteSessionRequest__Output as _verdor_core_v1_DeleteSessionRequest__Output } from '../../../verdor/core/v1/DeleteSessionRequest';
import type { DeleteSessionResponse as _verdor_core_v1_DeleteSessionResponse, DeleteSessionResponse__Output as _verdor_core_v1_DeleteSessionResponse__Output } from '../../../verdor/core/v1/DeleteSessionResponse';
import type { DeleteSessionRightSideStateRequest as _verdor_core_v1_DeleteSessionRightSideStateRequest, DeleteSessionRightSideStateRequest__Output as _verdor_core_v1_DeleteSessionRightSideStateRequest__Output } from '../../../verdor/core/v1/DeleteSessionRightSideStateRequest';
import type { DeleteSessionRightSideStateResponse as _verdor_core_v1_DeleteSessionRightSideStateResponse, DeleteSessionRightSideStateResponse__Output as _verdor_core_v1_DeleteSessionRightSideStateResponse__Output } from '../../../verdor/core/v1/DeleteSessionRightSideStateResponse';
import type { DeleteTagDefinitionRequest as _verdor_core_v1_DeleteTagDefinitionRequest, DeleteTagDefinitionRequest__Output as _verdor_core_v1_DeleteTagDefinitionRequest__Output } from '../../../verdor/core/v1/DeleteTagDefinitionRequest';
import type { DeleteTagDefinitionResponse as _verdor_core_v1_DeleteTagDefinitionResponse, DeleteTagDefinitionResponse__Output as _verdor_core_v1_DeleteTagDefinitionResponse__Output } from '../../../verdor/core/v1/DeleteTagDefinitionResponse';
import type { ForkSessionRequest as _verdor_core_v1_ForkSessionRequest, ForkSessionRequest__Output as _verdor_core_v1_ForkSessionRequest__Output } from '../../../verdor/core/v1/ForkSessionRequest';
import type { ForkSessionResponse as _verdor_core_v1_ForkSessionResponse, ForkSessionResponse__Output as _verdor_core_v1_ForkSessionResponse__Output } from '../../../verdor/core/v1/ForkSessionResponse';
import type { GenerateContinuationSummaryRequest as _verdor_core_v1_GenerateContinuationSummaryRequest, GenerateContinuationSummaryRequest__Output as _verdor_core_v1_GenerateContinuationSummaryRequest__Output } from '../../../verdor/core/v1/GenerateContinuationSummaryRequest';
import type { GetComposerDraftRequest as _verdor_core_v1_GetComposerDraftRequest, GetComposerDraftRequest__Output as _verdor_core_v1_GetComposerDraftRequest__Output } from '../../../verdor/core/v1/GetComposerDraftRequest';
import type { GetComposerDraftResponse as _verdor_core_v1_GetComposerDraftResponse, GetComposerDraftResponse__Output as _verdor_core_v1_GetComposerDraftResponse__Output } from '../../../verdor/core/v1/GetComposerDraftResponse';
import type { GetContinuationRequest as _verdor_core_v1_GetContinuationRequest, GetContinuationRequest__Output as _verdor_core_v1_GetContinuationRequest__Output } from '../../../verdor/core/v1/GetContinuationRequest';
import type { GetContinuationResponse as _verdor_core_v1_GetContinuationResponse, GetContinuationResponse__Output as _verdor_core_v1_GetContinuationResponse__Output } from '../../../verdor/core/v1/GetContinuationResponse';
import type { GetSessionArchiveSnapshotRequest as _verdor_core_v1_GetSessionArchiveSnapshotRequest, GetSessionArchiveSnapshotRequest__Output as _verdor_core_v1_GetSessionArchiveSnapshotRequest__Output } from '../../../verdor/core/v1/GetSessionArchiveSnapshotRequest';
import type { GetSessionArchiveSnapshotResponse as _verdor_core_v1_GetSessionArchiveSnapshotResponse, GetSessionArchiveSnapshotResponse__Output as _verdor_core_v1_GetSessionArchiveSnapshotResponse__Output } from '../../../verdor/core/v1/GetSessionArchiveSnapshotResponse';
import type { GetSessionCommandResultRequest as _verdor_core_v1_GetSessionCommandResultRequest, GetSessionCommandResultRequest__Output as _verdor_core_v1_GetSessionCommandResultRequest__Output } from '../../../verdor/core/v1/GetSessionCommandResultRequest';
import type { GetSessionCommandResultResponse as _verdor_core_v1_GetSessionCommandResultResponse, GetSessionCommandResultResponse__Output as _verdor_core_v1_GetSessionCommandResultResponse__Output } from '../../../verdor/core/v1/GetSessionCommandResultResponse';
import type { GetSessionRightSideStateRequest as _verdor_core_v1_GetSessionRightSideStateRequest, GetSessionRightSideStateRequest__Output as _verdor_core_v1_GetSessionRightSideStateRequest__Output } from '../../../verdor/core/v1/GetSessionRightSideStateRequest';
import type { GetSessionRightSideStateResponse as _verdor_core_v1_GetSessionRightSideStateResponse, GetSessionRightSideStateResponse__Output as _verdor_core_v1_GetSessionRightSideStateResponse__Output } from '../../../verdor/core/v1/GetSessionRightSideStateResponse';
import type { GetSessionSnapshotRequest as _verdor_core_v1_GetSessionSnapshotRequest, GetSessionSnapshotRequest__Output as _verdor_core_v1_GetSessionSnapshotRequest__Output } from '../../../verdor/core/v1/GetSessionSnapshotRequest';
import type { GetSessionSnapshotResponse as _verdor_core_v1_GetSessionSnapshotResponse, GetSessionSnapshotResponse__Output as _verdor_core_v1_GetSessionSnapshotResponse__Output } from '../../../verdor/core/v1/GetSessionSnapshotResponse';
import type { GetTurnCheckpointDetailRequest as _verdor_core_v1_GetTurnCheckpointDetailRequest, GetTurnCheckpointDetailRequest__Output as _verdor_core_v1_GetTurnCheckpointDetailRequest__Output } from '../../../verdor/core/v1/GetTurnCheckpointDetailRequest';
import type { GetTurnCheckpointDetailResponse as _verdor_core_v1_GetTurnCheckpointDetailResponse, GetTurnCheckpointDetailResponse__Output as _verdor_core_v1_GetTurnCheckpointDetailResponse__Output } from '../../../verdor/core/v1/GetTurnCheckpointDetailResponse';
import type { GetTurnCheckpointDiffRequest as _verdor_core_v1_GetTurnCheckpointDiffRequest, GetTurnCheckpointDiffRequest__Output as _verdor_core_v1_GetTurnCheckpointDiffRequest__Output } from '../../../verdor/core/v1/GetTurnCheckpointDiffRequest';
import type { GetTurnCheckpointDiffResponse as _verdor_core_v1_GetTurnCheckpointDiffResponse, GetTurnCheckpointDiffResponse__Output as _verdor_core_v1_GetTurnCheckpointDiffResponse__Output } from '../../../verdor/core/v1/GetTurnCheckpointDiffResponse';
import type { ListSessionForkPointsRequest as _verdor_core_v1_ListSessionForkPointsRequest, ListSessionForkPointsRequest__Output as _verdor_core_v1_ListSessionForkPointsRequest__Output } from '../../../verdor/core/v1/ListSessionForkPointsRequest';
import type { ListSessionForkPointsResponse as _verdor_core_v1_ListSessionForkPointsResponse, ListSessionForkPointsResponse__Output as _verdor_core_v1_ListSessionForkPointsResponse__Output } from '../../../verdor/core/v1/ListSessionForkPointsResponse';
import type { ListSessionMessagesRequest as _verdor_core_v1_ListSessionMessagesRequest, ListSessionMessagesRequest__Output as _verdor_core_v1_ListSessionMessagesRequest__Output } from '../../../verdor/core/v1/ListSessionMessagesRequest';
import type { ListSessionMessagesResponse as _verdor_core_v1_ListSessionMessagesResponse, ListSessionMessagesResponse__Output as _verdor_core_v1_ListSessionMessagesResponse__Output } from '../../../verdor/core/v1/ListSessionMessagesResponse';
import type { ListSessionsRequest as _verdor_core_v1_ListSessionsRequest, ListSessionsRequest__Output as _verdor_core_v1_ListSessionsRequest__Output } from '../../../verdor/core/v1/ListSessionsRequest';
import type { ListSessionsResponse as _verdor_core_v1_ListSessionsResponse, ListSessionsResponse__Output as _verdor_core_v1_ListSessionsResponse__Output } from '../../../verdor/core/v1/ListSessionsResponse';
import type { ListTagDefinitionsRequest as _verdor_core_v1_ListTagDefinitionsRequest, ListTagDefinitionsRequest__Output as _verdor_core_v1_ListTagDefinitionsRequest__Output } from '../../../verdor/core/v1/ListTagDefinitionsRequest';
import type { ListTagDefinitionsResponse as _verdor_core_v1_ListTagDefinitionsResponse, ListTagDefinitionsResponse__Output as _verdor_core_v1_ListTagDefinitionsResponse__Output } from '../../../verdor/core/v1/ListTagDefinitionsResponse';
import type { ListTurnCheckpointsRequest as _verdor_core_v1_ListTurnCheckpointsRequest, ListTurnCheckpointsRequest__Output as _verdor_core_v1_ListTurnCheckpointsRequest__Output } from '../../../verdor/core/v1/ListTurnCheckpointsRequest';
import type { ListTurnCheckpointsResponse as _verdor_core_v1_ListTurnCheckpointsResponse, ListTurnCheckpointsResponse__Output as _verdor_core_v1_ListTurnCheckpointsResponse__Output } from '../../../verdor/core/v1/ListTurnCheckpointsResponse';
import type { MergeTagDefinitionsRequest as _verdor_core_v1_MergeTagDefinitionsRequest, MergeTagDefinitionsRequest__Output as _verdor_core_v1_MergeTagDefinitionsRequest__Output } from '../../../verdor/core/v1/MergeTagDefinitionsRequest';
import type { MergeTagDefinitionsResponse as _verdor_core_v1_MergeTagDefinitionsResponse, MergeTagDefinitionsResponse__Output as _verdor_core_v1_MergeTagDefinitionsResponse__Output } from '../../../verdor/core/v1/MergeTagDefinitionsResponse';
import type { PrepareContinuationRequest as _verdor_core_v1_PrepareContinuationRequest, PrepareContinuationRequest__Output as _verdor_core_v1_PrepareContinuationRequest__Output } from '../../../verdor/core/v1/PrepareContinuationRequest';
import type { PrepareContinuationResponse as _verdor_core_v1_PrepareContinuationResponse, PrepareContinuationResponse__Output as _verdor_core_v1_PrepareContinuationResponse__Output } from '../../../verdor/core/v1/PrepareContinuationResponse';
import type { PreviewArchiveSessionRequest as _verdor_core_v1_PreviewArchiveSessionRequest, PreviewArchiveSessionRequest__Output as _verdor_core_v1_PreviewArchiveSessionRequest__Output } from '../../../verdor/core/v1/PreviewArchiveSessionRequest';
import type { PreviewArchiveSessionResponse as _verdor_core_v1_PreviewArchiveSessionResponse, PreviewArchiveSessionResponse__Output as _verdor_core_v1_PreviewArchiveSessionResponse__Output } from '../../../verdor/core/v1/PreviewArchiveSessionResponse';
import type { ReadContinuationPreviewRequest as _verdor_core_v1_ReadContinuationPreviewRequest, ReadContinuationPreviewRequest__Output as _verdor_core_v1_ReadContinuationPreviewRequest__Output } from '../../../verdor/core/v1/ReadContinuationPreviewRequest';
import type { ReadContinuationPreviewResponse as _verdor_core_v1_ReadContinuationPreviewResponse, ReadContinuationPreviewResponse__Output as _verdor_core_v1_ReadContinuationPreviewResponse__Output } from '../../../verdor/core/v1/ReadContinuationPreviewResponse';
import type { ReclaimArchivedWorktreeRequest as _verdor_core_v1_ReclaimArchivedWorktreeRequest, ReclaimArchivedWorktreeRequest__Output as _verdor_core_v1_ReclaimArchivedWorktreeRequest__Output } from '../../../verdor/core/v1/ReclaimArchivedWorktreeRequest';
import type { ReclaimArchivedWorktreeResponse as _verdor_core_v1_ReclaimArchivedWorktreeResponse, ReclaimArchivedWorktreeResponse__Output as _verdor_core_v1_ReclaimArchivedWorktreeResponse__Output } from '../../../verdor/core/v1/ReclaimArchivedWorktreeResponse';
import type { RedoSessionRequest as _verdor_core_v1_RedoSessionRequest, RedoSessionRequest__Output as _verdor_core_v1_RedoSessionRequest__Output } from '../../../verdor/core/v1/RedoSessionRequest';
import type { RedoSessionResponse as _verdor_core_v1_RedoSessionResponse, RedoSessionResponse__Output as _verdor_core_v1_RedoSessionResponse__Output } from '../../../verdor/core/v1/RedoSessionResponse';
import type { RefreshSessionRecapRequest as _verdor_core_v1_RefreshSessionRecapRequest, RefreshSessionRecapRequest__Output as _verdor_core_v1_RefreshSessionRecapRequest__Output } from '../../../verdor/core/v1/RefreshSessionRecapRequest';
import type { RefreshSessionRecapResponse as _verdor_core_v1_RefreshSessionRecapResponse, RefreshSessionRecapResponse__Output as _verdor_core_v1_RefreshSessionRecapResponse__Output } from '../../../verdor/core/v1/RefreshSessionRecapResponse';
import type { RegenerateSessionTitleRequest as _verdor_core_v1_RegenerateSessionTitleRequest, RegenerateSessionTitleRequest__Output as _verdor_core_v1_RegenerateSessionTitleRequest__Output } from '../../../verdor/core/v1/RegenerateSessionTitleRequest';
import type { RegenerateSessionTitleResponse as _verdor_core_v1_RegenerateSessionTitleResponse, RegenerateSessionTitleResponse__Output as _verdor_core_v1_RegenerateSessionTitleResponse__Output } from '../../../verdor/core/v1/RegenerateSessionTitleResponse';
import type { RollbackSessionRequest as _verdor_core_v1_RollbackSessionRequest, RollbackSessionRequest__Output as _verdor_core_v1_RollbackSessionRequest__Output } from '../../../verdor/core/v1/RollbackSessionRequest';
import type { RollbackSessionResponse as _verdor_core_v1_RollbackSessionResponse, RollbackSessionResponse__Output as _verdor_core_v1_RollbackSessionResponse__Output } from '../../../verdor/core/v1/RollbackSessionResponse';
import type { SendSessionCommandRequest as _verdor_core_v1_SendSessionCommandRequest, SendSessionCommandRequest__Output as _verdor_core_v1_SendSessionCommandRequest__Output } from '../../../verdor/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse as _verdor_core_v1_SendSessionCommandResponse, SendSessionCommandResponse__Output as _verdor_core_v1_SendSessionCommandResponse__Output } from '../../../verdor/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame as _verdor_core_v1_SessionServerFrame, SessionServerFrame__Output as _verdor_core_v1_SessionServerFrame__Output } from '../../../verdor/core/v1/SessionServerFrame';
import type { SuggestSessionTagsRequest as _verdor_core_v1_SuggestSessionTagsRequest, SuggestSessionTagsRequest__Output as _verdor_core_v1_SuggestSessionTagsRequest__Output } from '../../../verdor/core/v1/SuggestSessionTagsRequest';
import type { SuggestSessionTagsResponse as _verdor_core_v1_SuggestSessionTagsResponse, SuggestSessionTagsResponse__Output as _verdor_core_v1_SuggestSessionTagsResponse__Output } from '../../../verdor/core/v1/SuggestSessionTagsResponse';
import type { UnarchiveSessionRequest as _verdor_core_v1_UnarchiveSessionRequest, UnarchiveSessionRequest__Output as _verdor_core_v1_UnarchiveSessionRequest__Output } from '../../../verdor/core/v1/UnarchiveSessionRequest';
import type { UnarchiveSessionResponse as _verdor_core_v1_UnarchiveSessionResponse, UnarchiveSessionResponse__Output as _verdor_core_v1_UnarchiveSessionResponse__Output } from '../../../verdor/core/v1/UnarchiveSessionResponse';
import type { UpdateSessionMetadataRequest as _verdor_core_v1_UpdateSessionMetadataRequest, UpdateSessionMetadataRequest__Output as _verdor_core_v1_UpdateSessionMetadataRequest__Output } from '../../../verdor/core/v1/UpdateSessionMetadataRequest';
import type { UpdateSessionMetadataResponse as _verdor_core_v1_UpdateSessionMetadataResponse, UpdateSessionMetadataResponse__Output as _verdor_core_v1_UpdateSessionMetadataResponse__Output } from '../../../verdor/core/v1/UpdateSessionMetadataResponse';
import type { UpsertComposerDraftRequest as _verdor_core_v1_UpsertComposerDraftRequest, UpsertComposerDraftRequest__Output as _verdor_core_v1_UpsertComposerDraftRequest__Output } from '../../../verdor/core/v1/UpsertComposerDraftRequest';
import type { UpsertComposerDraftResponse as _verdor_core_v1_UpsertComposerDraftResponse, UpsertComposerDraftResponse__Output as _verdor_core_v1_UpsertComposerDraftResponse__Output } from '../../../verdor/core/v1/UpsertComposerDraftResponse';
import type { UpsertSessionRightSideStateRequest as _verdor_core_v1_UpsertSessionRightSideStateRequest, UpsertSessionRightSideStateRequest__Output as _verdor_core_v1_UpsertSessionRightSideStateRequest__Output } from '../../../verdor/core/v1/UpsertSessionRightSideStateRequest';
import type { UpsertSessionRightSideStateResponse as _verdor_core_v1_UpsertSessionRightSideStateResponse, UpsertSessionRightSideStateResponse__Output as _verdor_core_v1_UpsertSessionRightSideStateResponse__Output } from '../../../verdor/core/v1/UpsertSessionRightSideStateResponse';
import type { UpsertTagDefinitionRequest as _verdor_core_v1_UpsertTagDefinitionRequest, UpsertTagDefinitionRequest__Output as _verdor_core_v1_UpsertTagDefinitionRequest__Output } from '../../../verdor/core/v1/UpsertTagDefinitionRequest';
import type { UpsertTagDefinitionResponse as _verdor_core_v1_UpsertTagDefinitionResponse, UpsertTagDefinitionResponse__Output as _verdor_core_v1_UpsertTagDefinitionResponse__Output } from '../../../verdor/core/v1/UpsertTagDefinitionResponse';
import type { WatchSessionRequest as _verdor_core_v1_WatchSessionRequest, WatchSessionRequest__Output as _verdor_core_v1_WatchSessionRequest__Output } from '../../../verdor/core/v1/WatchSessionRequest';

export interface SessionServiceClient extends grpc.Client {
  ArchiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  ArchiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  ArchiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  ArchiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  archiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  archiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  archiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  archiveSession(argument: _verdor_core_v1_ArchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_ArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  
  BatchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  BatchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  BatchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  BatchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  batchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  batchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  batchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  batchDeleteTagDefinitions(argument: _verdor_core_v1_BatchDeleteTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  
  BatchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  BatchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  batchUpdateSessionTags(argument: _verdor_core_v1_BatchUpdateSessionTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_BatchUpdateSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  
  CancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  CancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  CancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  CancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  cancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  cancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  cancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  cancelContinuation(argument: _verdor_core_v1_CancelContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_CancelContinuationResponse__Output>): grpc.ClientUnaryCall;
  
  ClearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  ClearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  ClearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  ClearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  clearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  clearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  clearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  clearSessionRecap(argument: _verdor_core_v1_ClearSessionRecapRequest, callback: grpc.requestCallback<_verdor_core_v1_ClearSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  
  CommitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  CommitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  CommitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  CommitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  commitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  commitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  commitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  commitContinuation(argument: _verdor_core_v1_CommitContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_CommitContinuationResponse__Output>): grpc.ClientUnaryCall;
  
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
  
  DeleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  DeleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  DeleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  DeleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  deleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  deleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  deleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  deleteComposerDraft(argument: _verdor_core_v1_DeleteComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  DeleteSession(argument: _verdor_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  deleteSession(argument: _verdor_core_v1_DeleteSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  DeleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  DeleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  DeleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  deleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  deleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  deleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  deleteSessionRightSideState(argument: _verdor_core_v1_DeleteSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  DeleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  DeleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  DeleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  deleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  deleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  deleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  deleteTagDefinition(argument: _verdor_core_v1_DeleteTagDefinitionRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  
  ForkSession(argument: _verdor_core_v1_ForkSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  ForkSession(argument: _verdor_core_v1_ForkSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  ForkSession(argument: _verdor_core_v1_ForkSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  ForkSession(argument: _verdor_core_v1_ForkSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  forkSession(argument: _verdor_core_v1_ForkSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  forkSession(argument: _verdor_core_v1_ForkSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  forkSession(argument: _verdor_core_v1_ForkSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  forkSession(argument: _verdor_core_v1_ForkSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_ForkSessionResponse__Output>): grpc.ClientUnaryCall;
  
  GenerateContinuationSummary(argument: _verdor_core_v1_GenerateContinuationSummaryRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_ContinuationSummaryFrame__Output>;
  GenerateContinuationSummary(argument: _verdor_core_v1_GenerateContinuationSummaryRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_ContinuationSummaryFrame__Output>;
  generateContinuationSummary(argument: _verdor_core_v1_GenerateContinuationSummaryRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_ContinuationSummaryFrame__Output>;
  generateContinuationSummary(argument: _verdor_core_v1_GenerateContinuationSummaryRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_ContinuationSummaryFrame__Output>;
  
  GetComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  GetComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  GetComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  GetComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  getComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  getComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  getComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  getComposerDraft(argument: _verdor_core_v1_GetComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_GetComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  
  GetContinuation(argument: _verdor_core_v1_GetContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  GetContinuation(argument: _verdor_core_v1_GetContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  GetContinuation(argument: _verdor_core_v1_GetContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  GetContinuation(argument: _verdor_core_v1_GetContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  getContinuation(argument: _verdor_core_v1_GetContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  getContinuation(argument: _verdor_core_v1_GetContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  getContinuation(argument: _verdor_core_v1_GetContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  getContinuation(argument: _verdor_core_v1_GetContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_GetContinuationResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionArchiveSnapshot(argument: _verdor_core_v1_GetSessionArchiveSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  GetSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  GetSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  GetSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  getSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  getSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  getSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  getSessionCommandResult(argument: _verdor_core_v1_GetSessionCommandResultRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionCommandResultResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  GetSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  GetSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  GetSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  getSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  getSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  getSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  getSessionRightSideState(argument: _verdor_core_v1_GetSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  GetSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  getSessionSnapshot(argument: _verdor_core_v1_GetSessionSnapshotRequest, callback: grpc.requestCallback<_verdor_core_v1_GetSessionSnapshotResponse__Output>): grpc.ClientUnaryCall;
  
  GetTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDetail(argument: _verdor_core_v1_GetTurnCheckpointDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDetailResponse__Output>): grpc.ClientUnaryCall;
  
  GetTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  GetTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  getTurnCheckpointDiff(argument: _verdor_core_v1_GetTurnCheckpointDiffRequest, callback: grpc.requestCallback<_verdor_core_v1_GetTurnCheckpointDiffResponse__Output>): grpc.ClientUnaryCall;
  
  ListSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  ListSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  ListSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  ListSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  listSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  listSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  listSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  listSessionForkPoints(argument: _verdor_core_v1_ListSessionForkPointsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionForkPointsResponse__Output>): grpc.ClientUnaryCall;
  
  ListSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  ListSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  ListSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  ListSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  listSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  listSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  listSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  listSessionMessages(argument: _verdor_core_v1_ListSessionMessagesRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionMessagesResponse__Output>): grpc.ClientUnaryCall;
  
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  ListSessions(argument: _verdor_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  listSessions(argument: _verdor_core_v1_ListSessionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListSessionsResponse__Output>): grpc.ClientUnaryCall;
  
  ListTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  ListTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  ListTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  ListTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  listTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  listTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  listTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  listTagDefinitions(argument: _verdor_core_v1_ListTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  
  ListTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  ListTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  ListTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  ListTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  listTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  listTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  listTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  listTurnCheckpoints(argument: _verdor_core_v1_ListTurnCheckpointsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListTurnCheckpointsResponse__Output>): grpc.ClientUnaryCall;
  
  MergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  MergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  MergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  MergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  mergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  mergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  mergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  mergeTagDefinitions(argument: _verdor_core_v1_MergeTagDefinitionsRequest, callback: grpc.requestCallback<_verdor_core_v1_MergeTagDefinitionsResponse__Output>): grpc.ClientUnaryCall;
  
  PrepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  PrepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  PrepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  PrepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  prepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  prepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  prepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  prepareContinuation(argument: _verdor_core_v1_PrepareContinuationRequest, callback: grpc.requestCallback<_verdor_core_v1_PrepareContinuationResponse__Output>): grpc.ClientUnaryCall;
  
  PreviewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  PreviewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  PreviewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  PreviewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  previewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  previewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  previewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  previewArchiveSession(argument: _verdor_core_v1_PreviewArchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_PreviewArchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  
  ReadContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  ReadContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  ReadContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  ReadContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  readContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  readContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  readContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  readContinuationPreview(argument: _verdor_core_v1_ReadContinuationPreviewRequest, callback: grpc.requestCallback<_verdor_core_v1_ReadContinuationPreviewResponse__Output>): grpc.ClientUnaryCall;
  
  ReclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  ReclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  ReclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  ReclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  reclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  reclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  reclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  reclaimArchivedWorktree(argument: _verdor_core_v1_ReclaimArchivedWorktreeRequest, callback: grpc.requestCallback<_verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>): grpc.ClientUnaryCall;
  
  RedoSession(argument: _verdor_core_v1_RedoSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  RedoSession(argument: _verdor_core_v1_RedoSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  RedoSession(argument: _verdor_core_v1_RedoSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  RedoSession(argument: _verdor_core_v1_RedoSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  redoSession(argument: _verdor_core_v1_RedoSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  redoSession(argument: _verdor_core_v1_RedoSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  redoSession(argument: _verdor_core_v1_RedoSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  redoSession(argument: _verdor_core_v1_RedoSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_RedoSessionResponse__Output>): grpc.ClientUnaryCall;
  
  RefreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  RefreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  RefreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  RefreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  refreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  refreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  refreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  refreshSessionRecap(argument: _verdor_core_v1_RefreshSessionRecapRequest, callback: grpc.requestCallback<_verdor_core_v1_RefreshSessionRecapResponse__Output>): grpc.ClientUnaryCall;
  
  RegenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  RegenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  RegenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  RegenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  regenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  regenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  regenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  regenerateSessionTitle(argument: _verdor_core_v1_RegenerateSessionTitleRequest, callback: grpc.requestCallback<_verdor_core_v1_RegenerateSessionTitleResponse__Output>): grpc.ClientUnaryCall;
  
  RollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  RollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  RollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  RollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  rollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  rollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  rollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  rollbackSession(argument: _verdor_core_v1_RollbackSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_RollbackSessionResponse__Output>): grpc.ClientUnaryCall;
  
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  SendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  sendSessionCommand(argument: _verdor_core_v1_SendSessionCommandRequest, callback: grpc.requestCallback<_verdor_core_v1_SendSessionCommandResponse__Output>): grpc.ClientUnaryCall;
  
  SuggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  SuggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  SuggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  SuggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  suggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  suggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  suggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  suggestSessionTags(argument: _verdor_core_v1_SuggestSessionTagsRequest, callback: grpc.requestCallback<_verdor_core_v1_SuggestSessionTagsResponse__Output>): grpc.ClientUnaryCall;
  
  UnarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  UnarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  unarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  unarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  unarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  unarchiveSession(argument: _verdor_core_v1_UnarchiveSessionRequest, callback: grpc.requestCallback<_verdor_core_v1_UnarchiveSessionResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  UpdateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  updateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  updateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  updateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  updateSessionMetadata(argument: _verdor_core_v1_UpdateSessionMetadataRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSessionMetadataResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  UpsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  UpsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  UpsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  upsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  upsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  upsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  upsertComposerDraft(argument: _verdor_core_v1_UpsertComposerDraftRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertComposerDraftResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  UpsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  UpsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  UpsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  upsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  upsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  upsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  upsertSessionRightSideState(argument: _verdor_core_v1_UpsertSessionRightSideStateRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertSessionRightSideStateResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  UpsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  UpsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  UpsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  upsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  upsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  upsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  upsertTagDefinition(argument: _verdor_core_v1_UpsertTagDefinitionRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertTagDefinitionResponse__Output>): grpc.ClientUnaryCall;
  
  WatchSession(argument: _verdor_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  WatchSession(argument: _verdor_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _verdor_core_v1_WatchSessionRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  watchSession(argument: _verdor_core_v1_WatchSessionRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_SessionServerFrame__Output>;
  
}

export interface SessionServiceHandlers extends grpc.UntypedServiceImplementation {
  ArchiveSession: grpc.handleUnaryCall<_verdor_core_v1_ArchiveSessionRequest__Output, _verdor_core_v1_ArchiveSessionResponse>;
  
  BatchDeleteTagDefinitions: grpc.handleUnaryCall<_verdor_core_v1_BatchDeleteTagDefinitionsRequest__Output, _verdor_core_v1_BatchDeleteTagDefinitionsResponse>;
  
  BatchUpdateSessionTags: grpc.handleUnaryCall<_verdor_core_v1_BatchUpdateSessionTagsRequest__Output, _verdor_core_v1_BatchUpdateSessionTagsResponse>;
  
  CancelContinuation: grpc.handleUnaryCall<_verdor_core_v1_CancelContinuationRequest__Output, _verdor_core_v1_CancelContinuationResponse>;
  
  ClearSessionRecap: grpc.handleUnaryCall<_verdor_core_v1_ClearSessionRecapRequest__Output, _verdor_core_v1_ClearSessionRecapResponse>;
  
  CommitContinuation: grpc.handleUnaryCall<_verdor_core_v1_CommitContinuationRequest__Output, _verdor_core_v1_CommitContinuationResponse>;
  
  CreateSession: grpc.handleUnaryCall<_verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionResponse>;
  
  CreateSessionStream: grpc.handleServerStreamingCall<_verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionStreamFrame>;
  
  DeleteComposerDraft: grpc.handleUnaryCall<_verdor_core_v1_DeleteComposerDraftRequest__Output, _verdor_core_v1_DeleteComposerDraftResponse>;
  
  DeleteSession: grpc.handleUnaryCall<_verdor_core_v1_DeleteSessionRequest__Output, _verdor_core_v1_DeleteSessionResponse>;
  
  DeleteSessionRightSideState: grpc.handleUnaryCall<_verdor_core_v1_DeleteSessionRightSideStateRequest__Output, _verdor_core_v1_DeleteSessionRightSideStateResponse>;
  
  DeleteTagDefinition: grpc.handleUnaryCall<_verdor_core_v1_DeleteTagDefinitionRequest__Output, _verdor_core_v1_DeleteTagDefinitionResponse>;
  
  ForkSession: grpc.handleUnaryCall<_verdor_core_v1_ForkSessionRequest__Output, _verdor_core_v1_ForkSessionResponse>;
  
  GenerateContinuationSummary: grpc.handleServerStreamingCall<_verdor_core_v1_GenerateContinuationSummaryRequest__Output, _verdor_core_v1_ContinuationSummaryFrame>;
  
  GetComposerDraft: grpc.handleUnaryCall<_verdor_core_v1_GetComposerDraftRequest__Output, _verdor_core_v1_GetComposerDraftResponse>;
  
  GetContinuation: grpc.handleUnaryCall<_verdor_core_v1_GetContinuationRequest__Output, _verdor_core_v1_GetContinuationResponse>;
  
  GetSessionArchiveSnapshot: grpc.handleUnaryCall<_verdor_core_v1_GetSessionArchiveSnapshotRequest__Output, _verdor_core_v1_GetSessionArchiveSnapshotResponse>;
  
  GetSessionCommandResult: grpc.handleUnaryCall<_verdor_core_v1_GetSessionCommandResultRequest__Output, _verdor_core_v1_GetSessionCommandResultResponse>;
  
  GetSessionRightSideState: grpc.handleUnaryCall<_verdor_core_v1_GetSessionRightSideStateRequest__Output, _verdor_core_v1_GetSessionRightSideStateResponse>;
  
  GetSessionSnapshot: grpc.handleUnaryCall<_verdor_core_v1_GetSessionSnapshotRequest__Output, _verdor_core_v1_GetSessionSnapshotResponse>;
  
  GetTurnCheckpointDetail: grpc.handleUnaryCall<_verdor_core_v1_GetTurnCheckpointDetailRequest__Output, _verdor_core_v1_GetTurnCheckpointDetailResponse>;
  
  GetTurnCheckpointDiff: grpc.handleUnaryCall<_verdor_core_v1_GetTurnCheckpointDiffRequest__Output, _verdor_core_v1_GetTurnCheckpointDiffResponse>;
  
  ListSessionForkPoints: grpc.handleUnaryCall<_verdor_core_v1_ListSessionForkPointsRequest__Output, _verdor_core_v1_ListSessionForkPointsResponse>;
  
  ListSessionMessages: grpc.handleUnaryCall<_verdor_core_v1_ListSessionMessagesRequest__Output, _verdor_core_v1_ListSessionMessagesResponse>;
  
  ListSessions: grpc.handleUnaryCall<_verdor_core_v1_ListSessionsRequest__Output, _verdor_core_v1_ListSessionsResponse>;
  
  ListTagDefinitions: grpc.handleUnaryCall<_verdor_core_v1_ListTagDefinitionsRequest__Output, _verdor_core_v1_ListTagDefinitionsResponse>;
  
  ListTurnCheckpoints: grpc.handleUnaryCall<_verdor_core_v1_ListTurnCheckpointsRequest__Output, _verdor_core_v1_ListTurnCheckpointsResponse>;
  
  MergeTagDefinitions: grpc.handleUnaryCall<_verdor_core_v1_MergeTagDefinitionsRequest__Output, _verdor_core_v1_MergeTagDefinitionsResponse>;
  
  PrepareContinuation: grpc.handleUnaryCall<_verdor_core_v1_PrepareContinuationRequest__Output, _verdor_core_v1_PrepareContinuationResponse>;
  
  PreviewArchiveSession: grpc.handleUnaryCall<_verdor_core_v1_PreviewArchiveSessionRequest__Output, _verdor_core_v1_PreviewArchiveSessionResponse>;
  
  ReadContinuationPreview: grpc.handleUnaryCall<_verdor_core_v1_ReadContinuationPreviewRequest__Output, _verdor_core_v1_ReadContinuationPreviewResponse>;
  
  ReclaimArchivedWorktree: grpc.handleUnaryCall<_verdor_core_v1_ReclaimArchivedWorktreeRequest__Output, _verdor_core_v1_ReclaimArchivedWorktreeResponse>;
  
  RedoSession: grpc.handleUnaryCall<_verdor_core_v1_RedoSessionRequest__Output, _verdor_core_v1_RedoSessionResponse>;
  
  RefreshSessionRecap: grpc.handleUnaryCall<_verdor_core_v1_RefreshSessionRecapRequest__Output, _verdor_core_v1_RefreshSessionRecapResponse>;
  
  RegenerateSessionTitle: grpc.handleUnaryCall<_verdor_core_v1_RegenerateSessionTitleRequest__Output, _verdor_core_v1_RegenerateSessionTitleResponse>;
  
  RollbackSession: grpc.handleUnaryCall<_verdor_core_v1_RollbackSessionRequest__Output, _verdor_core_v1_RollbackSessionResponse>;
  
  SendSessionCommand: grpc.handleUnaryCall<_verdor_core_v1_SendSessionCommandRequest__Output, _verdor_core_v1_SendSessionCommandResponse>;
  
  SuggestSessionTags: grpc.handleUnaryCall<_verdor_core_v1_SuggestSessionTagsRequest__Output, _verdor_core_v1_SuggestSessionTagsResponse>;
  
  UnarchiveSession: grpc.handleUnaryCall<_verdor_core_v1_UnarchiveSessionRequest__Output, _verdor_core_v1_UnarchiveSessionResponse>;
  
  UpdateSessionMetadata: grpc.handleUnaryCall<_verdor_core_v1_UpdateSessionMetadataRequest__Output, _verdor_core_v1_UpdateSessionMetadataResponse>;
  
  UpsertComposerDraft: grpc.handleUnaryCall<_verdor_core_v1_UpsertComposerDraftRequest__Output, _verdor_core_v1_UpsertComposerDraftResponse>;
  
  UpsertSessionRightSideState: grpc.handleUnaryCall<_verdor_core_v1_UpsertSessionRightSideStateRequest__Output, _verdor_core_v1_UpsertSessionRightSideStateResponse>;
  
  UpsertTagDefinition: grpc.handleUnaryCall<_verdor_core_v1_UpsertTagDefinitionRequest__Output, _verdor_core_v1_UpsertTagDefinitionResponse>;
  
  WatchSession: grpc.handleServerStreamingCall<_verdor_core_v1_WatchSessionRequest__Output, _verdor_core_v1_SessionServerFrame>;
  
}

export interface SessionServiceDefinition extends grpc.ServiceDefinition {
  ArchiveSession: MethodDefinition<_verdor_core_v1_ArchiveSessionRequest, _verdor_core_v1_ArchiveSessionResponse, _verdor_core_v1_ArchiveSessionRequest__Output, _verdor_core_v1_ArchiveSessionResponse__Output>
  BatchDeleteTagDefinitions: MethodDefinition<_verdor_core_v1_BatchDeleteTagDefinitionsRequest, _verdor_core_v1_BatchDeleteTagDefinitionsResponse, _verdor_core_v1_BatchDeleteTagDefinitionsRequest__Output, _verdor_core_v1_BatchDeleteTagDefinitionsResponse__Output>
  BatchUpdateSessionTags: MethodDefinition<_verdor_core_v1_BatchUpdateSessionTagsRequest, _verdor_core_v1_BatchUpdateSessionTagsResponse, _verdor_core_v1_BatchUpdateSessionTagsRequest__Output, _verdor_core_v1_BatchUpdateSessionTagsResponse__Output>
  CancelContinuation: MethodDefinition<_verdor_core_v1_CancelContinuationRequest, _verdor_core_v1_CancelContinuationResponse, _verdor_core_v1_CancelContinuationRequest__Output, _verdor_core_v1_CancelContinuationResponse__Output>
  ClearSessionRecap: MethodDefinition<_verdor_core_v1_ClearSessionRecapRequest, _verdor_core_v1_ClearSessionRecapResponse, _verdor_core_v1_ClearSessionRecapRequest__Output, _verdor_core_v1_ClearSessionRecapResponse__Output>
  CommitContinuation: MethodDefinition<_verdor_core_v1_CommitContinuationRequest, _verdor_core_v1_CommitContinuationResponse, _verdor_core_v1_CommitContinuationRequest__Output, _verdor_core_v1_CommitContinuationResponse__Output>
  CreateSession: MethodDefinition<_verdor_core_v1_CreateSessionRequest, _verdor_core_v1_CreateSessionResponse, _verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionResponse__Output>
  CreateSessionStream: MethodDefinition<_verdor_core_v1_CreateSessionRequest, _verdor_core_v1_CreateSessionStreamFrame, _verdor_core_v1_CreateSessionRequest__Output, _verdor_core_v1_CreateSessionStreamFrame__Output>
  DeleteComposerDraft: MethodDefinition<_verdor_core_v1_DeleteComposerDraftRequest, _verdor_core_v1_DeleteComposerDraftResponse, _verdor_core_v1_DeleteComposerDraftRequest__Output, _verdor_core_v1_DeleteComposerDraftResponse__Output>
  DeleteSession: MethodDefinition<_verdor_core_v1_DeleteSessionRequest, _verdor_core_v1_DeleteSessionResponse, _verdor_core_v1_DeleteSessionRequest__Output, _verdor_core_v1_DeleteSessionResponse__Output>
  DeleteSessionRightSideState: MethodDefinition<_verdor_core_v1_DeleteSessionRightSideStateRequest, _verdor_core_v1_DeleteSessionRightSideStateResponse, _verdor_core_v1_DeleteSessionRightSideStateRequest__Output, _verdor_core_v1_DeleteSessionRightSideStateResponse__Output>
  DeleteTagDefinition: MethodDefinition<_verdor_core_v1_DeleteTagDefinitionRequest, _verdor_core_v1_DeleteTagDefinitionResponse, _verdor_core_v1_DeleteTagDefinitionRequest__Output, _verdor_core_v1_DeleteTagDefinitionResponse__Output>
  ForkSession: MethodDefinition<_verdor_core_v1_ForkSessionRequest, _verdor_core_v1_ForkSessionResponse, _verdor_core_v1_ForkSessionRequest__Output, _verdor_core_v1_ForkSessionResponse__Output>
  GenerateContinuationSummary: MethodDefinition<_verdor_core_v1_GenerateContinuationSummaryRequest, _verdor_core_v1_ContinuationSummaryFrame, _verdor_core_v1_GenerateContinuationSummaryRequest__Output, _verdor_core_v1_ContinuationSummaryFrame__Output>
  GetComposerDraft: MethodDefinition<_verdor_core_v1_GetComposerDraftRequest, _verdor_core_v1_GetComposerDraftResponse, _verdor_core_v1_GetComposerDraftRequest__Output, _verdor_core_v1_GetComposerDraftResponse__Output>
  GetContinuation: MethodDefinition<_verdor_core_v1_GetContinuationRequest, _verdor_core_v1_GetContinuationResponse, _verdor_core_v1_GetContinuationRequest__Output, _verdor_core_v1_GetContinuationResponse__Output>
  GetSessionArchiveSnapshot: MethodDefinition<_verdor_core_v1_GetSessionArchiveSnapshotRequest, _verdor_core_v1_GetSessionArchiveSnapshotResponse, _verdor_core_v1_GetSessionArchiveSnapshotRequest__Output, _verdor_core_v1_GetSessionArchiveSnapshotResponse__Output>
  GetSessionCommandResult: MethodDefinition<_verdor_core_v1_GetSessionCommandResultRequest, _verdor_core_v1_GetSessionCommandResultResponse, _verdor_core_v1_GetSessionCommandResultRequest__Output, _verdor_core_v1_GetSessionCommandResultResponse__Output>
  GetSessionRightSideState: MethodDefinition<_verdor_core_v1_GetSessionRightSideStateRequest, _verdor_core_v1_GetSessionRightSideStateResponse, _verdor_core_v1_GetSessionRightSideStateRequest__Output, _verdor_core_v1_GetSessionRightSideStateResponse__Output>
  GetSessionSnapshot: MethodDefinition<_verdor_core_v1_GetSessionSnapshotRequest, _verdor_core_v1_GetSessionSnapshotResponse, _verdor_core_v1_GetSessionSnapshotRequest__Output, _verdor_core_v1_GetSessionSnapshotResponse__Output>
  GetTurnCheckpointDetail: MethodDefinition<_verdor_core_v1_GetTurnCheckpointDetailRequest, _verdor_core_v1_GetTurnCheckpointDetailResponse, _verdor_core_v1_GetTurnCheckpointDetailRequest__Output, _verdor_core_v1_GetTurnCheckpointDetailResponse__Output>
  GetTurnCheckpointDiff: MethodDefinition<_verdor_core_v1_GetTurnCheckpointDiffRequest, _verdor_core_v1_GetTurnCheckpointDiffResponse, _verdor_core_v1_GetTurnCheckpointDiffRequest__Output, _verdor_core_v1_GetTurnCheckpointDiffResponse__Output>
  ListSessionForkPoints: MethodDefinition<_verdor_core_v1_ListSessionForkPointsRequest, _verdor_core_v1_ListSessionForkPointsResponse, _verdor_core_v1_ListSessionForkPointsRequest__Output, _verdor_core_v1_ListSessionForkPointsResponse__Output>
  ListSessionMessages: MethodDefinition<_verdor_core_v1_ListSessionMessagesRequest, _verdor_core_v1_ListSessionMessagesResponse, _verdor_core_v1_ListSessionMessagesRequest__Output, _verdor_core_v1_ListSessionMessagesResponse__Output>
  ListSessions: MethodDefinition<_verdor_core_v1_ListSessionsRequest, _verdor_core_v1_ListSessionsResponse, _verdor_core_v1_ListSessionsRequest__Output, _verdor_core_v1_ListSessionsResponse__Output>
  ListTagDefinitions: MethodDefinition<_verdor_core_v1_ListTagDefinitionsRequest, _verdor_core_v1_ListTagDefinitionsResponse, _verdor_core_v1_ListTagDefinitionsRequest__Output, _verdor_core_v1_ListTagDefinitionsResponse__Output>
  ListTurnCheckpoints: MethodDefinition<_verdor_core_v1_ListTurnCheckpointsRequest, _verdor_core_v1_ListTurnCheckpointsResponse, _verdor_core_v1_ListTurnCheckpointsRequest__Output, _verdor_core_v1_ListTurnCheckpointsResponse__Output>
  MergeTagDefinitions: MethodDefinition<_verdor_core_v1_MergeTagDefinitionsRequest, _verdor_core_v1_MergeTagDefinitionsResponse, _verdor_core_v1_MergeTagDefinitionsRequest__Output, _verdor_core_v1_MergeTagDefinitionsResponse__Output>
  PrepareContinuation: MethodDefinition<_verdor_core_v1_PrepareContinuationRequest, _verdor_core_v1_PrepareContinuationResponse, _verdor_core_v1_PrepareContinuationRequest__Output, _verdor_core_v1_PrepareContinuationResponse__Output>
  PreviewArchiveSession: MethodDefinition<_verdor_core_v1_PreviewArchiveSessionRequest, _verdor_core_v1_PreviewArchiveSessionResponse, _verdor_core_v1_PreviewArchiveSessionRequest__Output, _verdor_core_v1_PreviewArchiveSessionResponse__Output>
  ReadContinuationPreview: MethodDefinition<_verdor_core_v1_ReadContinuationPreviewRequest, _verdor_core_v1_ReadContinuationPreviewResponse, _verdor_core_v1_ReadContinuationPreviewRequest__Output, _verdor_core_v1_ReadContinuationPreviewResponse__Output>
  ReclaimArchivedWorktree: MethodDefinition<_verdor_core_v1_ReclaimArchivedWorktreeRequest, _verdor_core_v1_ReclaimArchivedWorktreeResponse, _verdor_core_v1_ReclaimArchivedWorktreeRequest__Output, _verdor_core_v1_ReclaimArchivedWorktreeResponse__Output>
  RedoSession: MethodDefinition<_verdor_core_v1_RedoSessionRequest, _verdor_core_v1_RedoSessionResponse, _verdor_core_v1_RedoSessionRequest__Output, _verdor_core_v1_RedoSessionResponse__Output>
  RefreshSessionRecap: MethodDefinition<_verdor_core_v1_RefreshSessionRecapRequest, _verdor_core_v1_RefreshSessionRecapResponse, _verdor_core_v1_RefreshSessionRecapRequest__Output, _verdor_core_v1_RefreshSessionRecapResponse__Output>
  RegenerateSessionTitle: MethodDefinition<_verdor_core_v1_RegenerateSessionTitleRequest, _verdor_core_v1_RegenerateSessionTitleResponse, _verdor_core_v1_RegenerateSessionTitleRequest__Output, _verdor_core_v1_RegenerateSessionTitleResponse__Output>
  RollbackSession: MethodDefinition<_verdor_core_v1_RollbackSessionRequest, _verdor_core_v1_RollbackSessionResponse, _verdor_core_v1_RollbackSessionRequest__Output, _verdor_core_v1_RollbackSessionResponse__Output>
  SendSessionCommand: MethodDefinition<_verdor_core_v1_SendSessionCommandRequest, _verdor_core_v1_SendSessionCommandResponse, _verdor_core_v1_SendSessionCommandRequest__Output, _verdor_core_v1_SendSessionCommandResponse__Output>
  SuggestSessionTags: MethodDefinition<_verdor_core_v1_SuggestSessionTagsRequest, _verdor_core_v1_SuggestSessionTagsResponse, _verdor_core_v1_SuggestSessionTagsRequest__Output, _verdor_core_v1_SuggestSessionTagsResponse__Output>
  UnarchiveSession: MethodDefinition<_verdor_core_v1_UnarchiveSessionRequest, _verdor_core_v1_UnarchiveSessionResponse, _verdor_core_v1_UnarchiveSessionRequest__Output, _verdor_core_v1_UnarchiveSessionResponse__Output>
  UpdateSessionMetadata: MethodDefinition<_verdor_core_v1_UpdateSessionMetadataRequest, _verdor_core_v1_UpdateSessionMetadataResponse, _verdor_core_v1_UpdateSessionMetadataRequest__Output, _verdor_core_v1_UpdateSessionMetadataResponse__Output>
  UpsertComposerDraft: MethodDefinition<_verdor_core_v1_UpsertComposerDraftRequest, _verdor_core_v1_UpsertComposerDraftResponse, _verdor_core_v1_UpsertComposerDraftRequest__Output, _verdor_core_v1_UpsertComposerDraftResponse__Output>
  UpsertSessionRightSideState: MethodDefinition<_verdor_core_v1_UpsertSessionRightSideStateRequest, _verdor_core_v1_UpsertSessionRightSideStateResponse, _verdor_core_v1_UpsertSessionRightSideStateRequest__Output, _verdor_core_v1_UpsertSessionRightSideStateResponse__Output>
  UpsertTagDefinition: MethodDefinition<_verdor_core_v1_UpsertTagDefinitionRequest, _verdor_core_v1_UpsertTagDefinitionResponse, _verdor_core_v1_UpsertTagDefinitionRequest__Output, _verdor_core_v1_UpsertTagDefinitionResponse__Output>
  WatchSession: MethodDefinition<_verdor_core_v1_WatchSessionRequest, _verdor_core_v1_SessionServerFrame, _verdor_core_v1_WatchSessionRequest__Output, _verdor_core_v1_SessionServerFrame__Output>
}
