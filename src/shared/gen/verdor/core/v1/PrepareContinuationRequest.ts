// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationTargetRef as _verdor_core_v1_ContinuationTargetRef, ContinuationTargetRef__Output as _verdor_core_v1_ContinuationTargetRef__Output } from '../../../verdor/core/v1/ContinuationTargetRef';
import type { Long } from '@grpc/proto-loader';

export interface PrepareContinuationRequest {
  'sessionId'?: (string);
  'expectedSegmentId'?: (number | string | Long);
  'target'?: (_verdor_core_v1_ContinuationTargetRef | null);
  'selectedHistoryAttachmentKeys'?: (string)[];
  'draftVersion'?: (number | string | Long);
  'draftCharCount'?: (number | string | Long);
  'newAttachmentsBytes'?: (number | string | Long);
}

export interface PrepareContinuationRequest__Output {
  'sessionId': (string);
  'expectedSegmentId': (string);
  'target': (_verdor_core_v1_ContinuationTargetRef__Output | null);
  'selectedHistoryAttachmentKeys': (string)[];
  'draftVersion': (string);
  'draftCharCount': (string);
  'newAttachmentsBytes': (string);
}
