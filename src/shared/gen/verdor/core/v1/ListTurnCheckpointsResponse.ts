// Original file: proto/verdor/core/v1/session.proto

import type { TurnCheckpointSummary as _verdor_core_v1_TurnCheckpointSummary, TurnCheckpointSummary__Output as _verdor_core_v1_TurnCheckpointSummary__Output } from '../../../verdor/core/v1/TurnCheckpointSummary';

export interface ListTurnCheckpointsResponse {
  'checkpoints'?: (_verdor_core_v1_TurnCheckpointSummary)[];
  'hasExternalUncommittedDrift'?: (boolean);
  'externalDriftFiles'?: (string)[];
}

export interface ListTurnCheckpointsResponse__Output {
  'checkpoints': (_verdor_core_v1_TurnCheckpointSummary__Output)[];
  'hasExternalUncommittedDrift': (boolean);
  'externalDriftFiles': (string)[];
}
