// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { AttachmentContentBlock as _verdor_core_v1_AttachmentContentBlock, AttachmentContentBlock__Output as _verdor_core_v1_AttachmentContentBlock__Output } from '../../../verdor/core/v1/AttachmentContentBlock';
import type { Long } from '@grpc/proto-loader';

export interface RollbackSessionResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'seq'?: (number | string | Long);
  'rolledBackTurns'?: (number);
  'restoredPrompt'?: (string);
  'restoredMentions'?: (string)[];
  'restoredAttachments'?: (_verdor_core_v1_AttachmentContentBlock)[];
  'restoredFilesCount'?: (number);
  'skippedLargeFiles'?: (string)[];
}

export interface RollbackSessionResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'seq': (string);
  'rolledBackTurns': (number);
  'restoredPrompt': (string);
  'restoredMentions': (string)[];
  'restoredAttachments': (_verdor_core_v1_AttachmentContentBlock__Output)[];
  'restoredFilesCount': (number);
  'skippedLargeFiles': (string)[];
}
