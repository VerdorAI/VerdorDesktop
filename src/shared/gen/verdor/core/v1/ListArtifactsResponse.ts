// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactSummary as _verdor_core_v1_ArtifactSummary, ArtifactSummary__Output as _verdor_core_v1_ArtifactSummary__Output } from '../../../verdor/core/v1/ArtifactSummary';

export interface ListArtifactsResponse {
  'artifacts'?: (_verdor_core_v1_ArtifactSummary)[];
  'nextCursor'?: (string);
}

export interface ListArtifactsResponse__Output {
  'artifacts': (_verdor_core_v1_ArtifactSummary__Output)[];
  'nextCursor': (string);
}
