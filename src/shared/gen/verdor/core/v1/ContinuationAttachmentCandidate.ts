// Original file: proto/verdor/core/v1/session.proto

import type { AttachmentKind as _verdor_core_v1_AttachmentKind, AttachmentKind__Output as _verdor_core_v1_AttachmentKind__Output } from '../../../verdor/core/v1/AttachmentKind';
import type { Long } from '@grpc/proto-loader';

export interface ContinuationAttachmentCandidate {
  'attachmentKey'?: (string);
  'messageId'?: (string);
  'turnNumber'?: (number);
  'name'?: (string);
  'mimeType'?: (string);
  'kind'?: (_verdor_core_v1_AttachmentKind);
  'sizeBytes'?: (number | string | Long);
  'availableLocally'?: (boolean);
  'supportedByTarget'?: (boolean);
  'unavailableReason'?: (string);
}

export interface ContinuationAttachmentCandidate__Output {
  'attachmentKey': (string);
  'messageId': (string);
  'turnNumber': (number);
  'name': (string);
  'mimeType': (string);
  'kind': (_verdor_core_v1_AttachmentKind__Output);
  'sizeBytes': (string);
  'availableLocally': (boolean);
  'supportedByTarget': (boolean);
  'unavailableReason': (string);
}
