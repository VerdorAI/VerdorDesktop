// Original file: proto/verdor/core/v1/session.proto

import type { AttachmentKind as _verdor_core_v1_AttachmentKind, AttachmentKind__Output as _verdor_core_v1_AttachmentKind__Output } from '../../../verdor/core/v1/AttachmentKind';
import type { Long } from '@grpc/proto-loader';

export interface TurnAttachment {
  'name'?: (string);
  'mimeType'?: (string);
  'kind'?: (_verdor_core_v1_AttachmentKind);
  'data'?: (Buffer | Uint8Array | string);
  'localPath'?: (string);
  'sizeBytes'?: (number | string | Long);
  'thumbnailData'?: (Buffer | Uint8Array | string);
}

export interface TurnAttachment__Output {
  'name': (string);
  'mimeType': (string);
  'kind': (_verdor_core_v1_AttachmentKind__Output);
  'data': (Buffer);
  'localPath': (string);
  'sizeBytes': (string);
  'thumbnailData': (Buffer);
}
