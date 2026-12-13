// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationMode as _verdor_core_v1_ContinuationMode, ContinuationMode__Output as _verdor_core_v1_ContinuationMode__Output } from '../../../verdor/core/v1/ContinuationMode';
import type { TurnAttachment as _verdor_core_v1_TurnAttachment, TurnAttachment__Output as _verdor_core_v1_TurnAttachment__Output } from '../../../verdor/core/v1/TurnAttachment';
import type { Long } from '@grpc/proto-loader';

export interface CommitContinuationRequest {
  'sessionId'?: (string);
  'previewId'?: (string);
  'operationId'?: (string);
  'mode'?: (_verdor_core_v1_ContinuationMode);
  'confirmedHistoryVersion'?: (string);
  'confirmedPurifiedContentSha256'?: (string);
  'confirmedTargetRecipientFingerprint'?: (string);
  'selectedHistoryAttachmentKeys'?: (string)[];
  'confirmedSummaryText'?: (string);
  'draftVersion'?: (number | string | Long);
  'prompt'?: (string);
  'mentions'?: (string)[];
  'attachments'?: (_verdor_core_v1_TurnAttachment)[];
}

export interface CommitContinuationRequest__Output {
  'sessionId': (string);
  'previewId': (string);
  'operationId': (string);
  'mode': (_verdor_core_v1_ContinuationMode__Output);
  'confirmedHistoryVersion': (string);
  'confirmedPurifiedContentSha256': (string);
  'confirmedTargetRecipientFingerprint': (string);
  'selectedHistoryAttachmentKeys': (string)[];
  'confirmedSummaryText': (string);
  'draftVersion': (string);
  'prompt': (string);
  'mentions': (string)[];
  'attachments': (_verdor_core_v1_TurnAttachment__Output)[];
}
