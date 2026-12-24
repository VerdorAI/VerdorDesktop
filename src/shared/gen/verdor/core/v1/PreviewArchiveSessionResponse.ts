// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveSessionPreviewItem as _verdor_core_v1_ArchiveSessionPreviewItem, ArchiveSessionPreviewItem__Output as _verdor_core_v1_ArchiveSessionPreviewItem__Output } from '../../../verdor/core/v1/ArchiveSessionPreviewItem';

export interface PreviewArchiveSessionResponse {
  'items'?: (_verdor_core_v1_ArchiveSessionPreviewItem)[];
  'snapshotRetentionDays'?: (number);
}

export interface PreviewArchiveSessionResponse__Output {
  'items': (_verdor_core_v1_ArchiveSessionPreviewItem__Output)[];
  'snapshotRetentionDays': (number);
}
