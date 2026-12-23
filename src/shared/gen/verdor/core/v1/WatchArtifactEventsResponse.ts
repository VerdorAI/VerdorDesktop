// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactVersionChangedEvent as _verdor_core_v1_ArtifactVersionChangedEvent, ArtifactVersionChangedEvent__Output as _verdor_core_v1_ArtifactVersionChangedEvent__Output } from '../../../verdor/core/v1/ArtifactVersionChangedEvent';
import type { ArtifactWritingEvent as _verdor_core_v1_ArtifactWritingEvent, ArtifactWritingEvent__Output as _verdor_core_v1_ArtifactWritingEvent__Output } from '../../../verdor/core/v1/ArtifactWritingEvent';
import type { ArtifactHoldChangedEvent as _verdor_core_v1_ArtifactHoldChangedEvent, ArtifactHoldChangedEvent__Output as _verdor_core_v1_ArtifactHoldChangedEvent__Output } from '../../../verdor/core/v1/ArtifactHoldChangedEvent';
import type { CommentThreadChangedEvent as _verdor_core_v1_CommentThreadChangedEvent, CommentThreadChangedEvent__Output as _verdor_core_v1_CommentThreadChangedEvent__Output } from '../../../verdor/core/v1/CommentThreadChangedEvent';
import type { Long } from '@grpc/proto-loader';

export interface WatchArtifactEventsResponse {
  'eventSeq'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'versionChanged'?: (_verdor_core_v1_ArtifactVersionChangedEvent | null);
  'writing'?: (_verdor_core_v1_ArtifactWritingEvent | null);
  'holdChanged'?: (_verdor_core_v1_ArtifactHoldChangedEvent | null);
  'commentChanged'?: (_verdor_core_v1_CommentThreadChangedEvent | null);
  'event'?: "versionChanged"|"writing"|"holdChanged"|"commentChanged";
}

export interface WatchArtifactEventsResponse__Output {
  'eventSeq': (string);
  'timestampUnixMs': (string);
  'versionChanged'?: (_verdor_core_v1_ArtifactVersionChangedEvent__Output | null);
  'writing'?: (_verdor_core_v1_ArtifactWritingEvent__Output | null);
  'holdChanged'?: (_verdor_core_v1_ArtifactHoldChangedEvent__Output | null);
  'commentChanged'?: (_verdor_core_v1_CommentThreadChangedEvent__Output | null);
  'event'?: "versionChanged"|"writing"|"holdChanged"|"commentChanged";
}
