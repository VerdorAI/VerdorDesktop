// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactSummary as _verdor_core_v1_ArtifactSummary, ArtifactSummary__Output as _verdor_core_v1_ArtifactSummary__Output } from '../../../verdor/core/v1/ArtifactSummary';

export interface ArtifactVersionChangedEvent {
  'artifact'?: (_verdor_core_v1_ArtifactSummary | null);
  'action'?: (string);
}

export interface ArtifactVersionChangedEvent__Output {
  'artifact': (_verdor_core_v1_ArtifactSummary__Output | null);
  'action': (string);
}
