// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactHoldState as _verdor_core_v1_ArtifactHoldState, ArtifactHoldState__Output as _verdor_core_v1_ArtifactHoldState__Output } from '../../../verdor/core/v1/ArtifactHoldState';

export interface ArtifactHoldChangedEvent {
  'artifactId'?: (string);
  'held'?: (boolean);
  'hold'?: (_verdor_core_v1_ArtifactHoldState | null);
}

export interface ArtifactHoldChangedEvent__Output {
  'artifactId': (string);
  'held': (boolean);
  'hold': (_verdor_core_v1_ArtifactHoldState__Output | null);
}
