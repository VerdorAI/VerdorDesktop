// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentTargetKind as _verdor_core_v1_CommentTargetKind, CommentTargetKind__Output as _verdor_core_v1_CommentTargetKind__Output } from '../../../verdor/core/v1/CommentTargetKind';
import type { CommentAnchor as _verdor_core_v1_CommentAnchor, CommentAnchor__Output as _verdor_core_v1_CommentAnchor__Output } from '../../../verdor/core/v1/CommentAnchor';
import type { CommentThreadStatus as _verdor_core_v1_CommentThreadStatus, CommentThreadStatus__Output as _verdor_core_v1_CommentThreadStatus__Output } from '../../../verdor/core/v1/CommentThreadStatus';
import type { CommentEntry as _verdor_core_v1_CommentEntry, CommentEntry__Output as _verdor_core_v1_CommentEntry__Output } from '../../../verdor/core/v1/CommentEntry';
import type { Long } from '@grpc/proto-loader';

export interface CommentThread {
  'threadId'?: (string);
  'targetKind'?: (_verdor_core_v1_CommentTargetKind);
  'targetId'?: (string);
  'creatorSessionId'?: (string);
  'anchor'?: (_verdor_core_v1_CommentAnchor | null);
  'status'?: (_verdor_core_v1_CommentThreadStatus);
  'sentSessionId'?: (string);
  'sentUnixMs'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'resolvedUnixMs'?: (number | string | Long);
  'entries'?: (_verdor_core_v1_CommentEntry)[];
}

export interface CommentThread__Output {
  'threadId': (string);
  'targetKind': (_verdor_core_v1_CommentTargetKind__Output);
  'targetId': (string);
  'creatorSessionId': (string);
  'anchor': (_verdor_core_v1_CommentAnchor__Output | null);
  'status': (_verdor_core_v1_CommentThreadStatus__Output);
  'sentSessionId': (string);
  'sentUnixMs': (string);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'resolvedUnixMs': (string);
  'entries': (_verdor_core_v1_CommentEntry__Output)[];
}
