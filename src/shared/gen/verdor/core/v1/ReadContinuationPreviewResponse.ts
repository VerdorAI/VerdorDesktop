// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationPreviewRecord as _verdor_core_v1_ContinuationPreviewRecord, ContinuationPreviewRecord__Output as _verdor_core_v1_ContinuationPreviewRecord__Output } from '../../../verdor/core/v1/ContinuationPreviewRecord';
import type { ContinuationExclusionSummary as _verdor_core_v1_ContinuationExclusionSummary, ContinuationExclusionSummary__Output as _verdor_core_v1_ContinuationExclusionSummary__Output } from '../../../verdor/core/v1/ContinuationExclusionSummary';

export interface ReadContinuationPreviewResponse {
  'records'?: (_verdor_core_v1_ContinuationPreviewRecord)[];
  'nextCursor'?: (string);
  'hasMore'?: (boolean);
  'exclusions'?: (_verdor_core_v1_ContinuationExclusionSummary | null);
}

export interface ReadContinuationPreviewResponse__Output {
  'records': (_verdor_core_v1_ContinuationPreviewRecord__Output)[];
  'nextCursor': (string);
  'hasMore': (boolean);
  'exclusions': (_verdor_core_v1_ContinuationExclusionSummary__Output | null);
}
