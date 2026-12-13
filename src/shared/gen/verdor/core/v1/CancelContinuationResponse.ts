// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationPhase as _verdor_core_v1_ContinuationPhase, ContinuationPhase__Output as _verdor_core_v1_ContinuationPhase__Output } from '../../../verdor/core/v1/ContinuationPhase';

export interface CancelContinuationResponse {
  'phase'?: (_verdor_core_v1_ContinuationPhase);
  'released'?: (boolean);
}

export interface CancelContinuationResponse__Output {
  'phase': (_verdor_core_v1_ContinuationPhase__Output);
  'released': (boolean);
}
