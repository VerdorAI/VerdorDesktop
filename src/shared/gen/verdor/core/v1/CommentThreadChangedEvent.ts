// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentTargetKind as _verdor_core_v1_CommentTargetKind, CommentTargetKind__Output as _verdor_core_v1_CommentTargetKind__Output } from '../../../verdor/core/v1/CommentTargetKind';
import type { CommentThread as _verdor_core_v1_CommentThread, CommentThread__Output as _verdor_core_v1_CommentThread__Output } from '../../../verdor/core/v1/CommentThread';

export interface CommentThreadChangedEvent {
  'targetKind'?: (_verdor_core_v1_CommentTargetKind);
  'targetId'?: (string);
  'action'?: (string);
  'thread'?: (_verdor_core_v1_CommentThread | null);
  'deletedThreadId'?: (string);
}

export interface CommentThreadChangedEvent__Output {
  'targetKind': (_verdor_core_v1_CommentTargetKind__Output);
  'targetId': (string);
  'action': (string);
  'thread': (_verdor_core_v1_CommentThread__Output | null);
  'deletedThreadId': (string);
}
