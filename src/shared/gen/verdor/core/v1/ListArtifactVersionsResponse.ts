// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactVersionSummary as _verdor_core_v1_ArtifactVersionSummary, ArtifactVersionSummary__Output as _verdor_core_v1_ArtifactVersionSummary__Output } from '../../../verdor/core/v1/ArtifactVersionSummary';

export interface ListArtifactVersionsResponse {
  'versions'?: (_verdor_core_v1_ArtifactVersionSummary)[];
  'nextCursor'?: (string);
}

export interface ListArtifactVersionsResponse__Output {
  'versions': (_verdor_core_v1_ArtifactVersionSummary__Output)[];
  'nextCursor': (string);
}
