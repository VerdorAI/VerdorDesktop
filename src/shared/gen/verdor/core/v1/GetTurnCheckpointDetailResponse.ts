// Original file: proto/verdor/core/v1/session.proto

import type { TurnCheckpointSummary as _verdor_core_v1_TurnCheckpointSummary, TurnCheckpointSummary__Output as _verdor_core_v1_TurnCheckpointSummary__Output } from '../../../verdor/core/v1/TurnCheckpointSummary';

export interface GetTurnCheckpointDetailResponse {
  'checkpoint'?: (_verdor_core_v1_TurnCheckpointSummary | null);
  'hasExternalUncommittedDrift'?: (boolean);
  'externalDriftFiles'?: (string)[];
}

export interface GetTurnCheckpointDetailResponse__Output {
  'checkpoint': (_verdor_core_v1_TurnCheckpointSummary__Output | null);
  'hasExternalUncommittedDrift': (boolean);
  'externalDriftFiles': (string)[];
}
