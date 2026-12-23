import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { ArtifactServiceClient as _verdor_core_v1_ArtifactServiceClient, ArtifactServiceDefinition as _verdor_core_v1_ArtifactServiceDefinition } from './verdor/core/v1/ArtifactService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        AbortArtifactBlobUploadRequest: MessageTypeDefinition
        AbortArtifactBlobUploadResponse: MessageTypeDefinition
        ArtifactDiffChangeKind: EnumTypeDefinition
        ArtifactDiffEntry: MessageTypeDefinition
        ArtifactFileInput: MessageTypeDefinition
        ArtifactHoldChangedEvent: MessageTypeDefinition
        ArtifactHoldState: MessageTypeDefinition
        ArtifactService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_ArtifactServiceClient> & { service: _verdor_core_v1_ArtifactServiceDefinition }
        ArtifactSummary: MessageTypeDefinition
        ArtifactTextEdit: MessageTypeDefinition
        ArtifactTypeDescriptor: MessageTypeDefinition
        ArtifactTypeReferenceSummary: MessageTypeDefinition
        ArtifactVersionChangedEvent: MessageTypeDefinition
        ArtifactVersionFile: MessageTypeDefinition
        ArtifactVersionSummary: MessageTypeDefinition
        ArtifactWritingEvent: MessageTypeDefinition
        CommentAnchor: MessageTypeDefinition
        CommentAuthorKind: EnumTypeDefinition
        CommentEntry: MessageTypeDefinition
        CommentTargetKind: EnumTypeDefinition
        CommentThread: MessageTypeDefinition
        CommentThreadChangedEvent: MessageTypeDefinition
        CommentThreadStatus: EnumTypeDefinition
        CreateArtifactRequest: MessageTypeDefinition
        CreateArtifactResponse: MessageTypeDefinition
        CreateCommentThreadRequest: MessageTypeDefinition
        CreateCommentThreadResponse: MessageTypeDefinition
        DeleteArtifactRequest: MessageTypeDefinition
        DeleteArtifactResponse: MessageTypeDefinition
        DeleteCommentThreadRequest: MessageTypeDefinition
        DeleteCommentThreadResponse: MessageTypeDefinition
        DeleteUnsentCommentRequest: MessageTypeDefinition
        DeleteUnsentCommentResponse: MessageTypeDefinition
        EraseArtifactRequest: MessageTypeDefinition
        EraseArtifactResponse: MessageTypeDefinition
        GetArtifactDiffRequest: MessageTypeDefinition
        GetArtifactDiffResponse: MessageTypeDefinition
        GetArtifactRequest: MessageTypeDefinition
        GetArtifactResponse: MessageTypeDefinition
        GetArtifactTypeGuidanceRequest: MessageTypeDefinition
        GetArtifactTypeGuidanceResponse: MessageTypeDefinition
        GetArtifactVersionRequest: MessageTypeDefinition
        GetArtifactVersionResponse: MessageTypeDefinition
        ListArtifactTypesRequest: MessageTypeDefinition
        ListArtifactTypesResponse: MessageTypeDefinition
        ListArtifactVersionsRequest: MessageTypeDefinition
        ListArtifactVersionsResponse: MessageTypeDefinition
        ListArtifactsRequest: MessageTypeDefinition
        ListArtifactsResponse: MessageTypeDefinition
        ListCommentThreadsRequest: MessageTypeDefinition
        ListCommentThreadsResponse: MessageTypeDefinition
        MarkArtifactSeenRequest: MessageTypeDefinition
        MarkArtifactSeenResponse: MessageTypeDefinition
        MarkCommentsSentRequest: MessageTypeDefinition
        MarkCommentsSentResponse: MessageTypeDefinition
        PullArtifactBlobRequest: MessageTypeDefinition
        PullArtifactBlobResponse: MessageTypeDefinition
        PurgeExpiredArtifactsRequest: MessageTypeDefinition
        PurgeExpiredArtifactsResponse: MessageTypeDefinition
        RenameArtifactRequest: MessageTypeDefinition
        RenameArtifactResponse: MessageTypeDefinition
        ReplyCommentThreadRequest: MessageTypeDefinition
        ReplyCommentThreadResponse: MessageTypeDefinition
        RestoreArtifactVersionRequest: MessageTypeDefinition
        RestoreArtifactVersionResponse: MessageTypeDefinition
        RestoreDeletedArtifactRequest: MessageTypeDefinition
        RestoreDeletedArtifactResponse: MessageTypeDefinition
        SetCommentThreadResolvedRequest: MessageTypeDefinition
        SetCommentThreadResolvedResponse: MessageTypeDefinition
        UpdateArtifactRequest: MessageTypeDefinition
        UpdateArtifactResponse: MessageTypeDefinition
        UploadArtifactBlobChunkRequest: MessageTypeDefinition
        UploadArtifactBlobChunkResponse: MessageTypeDefinition
        WatchArtifactEventsRequest: MessageTypeDefinition
        WatchArtifactEventsResponse: MessageTypeDefinition
      }
    }
  }
}

