// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactSummary as _verdor_core_v1_ArtifactSummary, ArtifactSummary__Output as _verdor_core_v1_ArtifactSummary__Output } from '../../../verdor/core/v1/ArtifactSummary';
import type { ArtifactVersionSummary as _verdor_core_v1_ArtifactVersionSummary, ArtifactVersionSummary__Output as _verdor_core_v1_ArtifactVersionSummary__Output } from '../../../verdor/core/v1/ArtifactVersionSummary';
import type { ArtifactVersionFile as _verdor_core_v1_ArtifactVersionFile, ArtifactVersionFile__Output as _verdor_core_v1_ArtifactVersionFile__Output } from '../../../verdor/core/v1/ArtifactVersionFile';

export interface GetArtifactResponse {
  'artifact'?: (_verdor_core_v1_ArtifactSummary | null);
  'headVersionMeta'?: (_verdor_core_v1_ArtifactVersionSummary | null);
  'headFiles'?: (_verdor_core_v1_ArtifactVersionFile)[];
}

export interface GetArtifactResponse__Output {
  'artifact': (_verdor_core_v1_ArtifactSummary__Output | null);
  'headVersionMeta': (_verdor_core_v1_ArtifactVersionSummary__Output | null);
  'headFiles': (_verdor_core_v1_ArtifactVersionFile__Output)[];
}
