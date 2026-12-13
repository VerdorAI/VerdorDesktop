// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationMarker as _verdor_core_v1_ContinuationMarker, ContinuationMarker__Output as _verdor_core_v1_ContinuationMarker__Output } from '../../../verdor/core/v1/ContinuationMarker';
import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';

export interface ContinuationCommittedEvent {
  'marker'?: (_verdor_core_v1_ContinuationMarker | null);
  'updatedSession'?: (_verdor_core_v1_SessionSummary | null);
}

export interface ContinuationCommittedEvent__Output {
  'marker': (_verdor_core_v1_ContinuationMarker__Output | null);
  'updatedSession': (_verdor_core_v1_SessionSummary__Output | null);
}
