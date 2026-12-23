// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactVersionSummary as _verdor_core_v1_ArtifactVersionSummary, ArtifactVersionSummary__Output as _verdor_core_v1_ArtifactVersionSummary__Output } from '../../../verdor/core/v1/ArtifactVersionSummary';
import type { ArtifactVersionFile as _verdor_core_v1_ArtifactVersionFile, ArtifactVersionFile__Output as _verdor_core_v1_ArtifactVersionFile__Output } from '../../../verdor/core/v1/ArtifactVersionFile';

export interface GetArtifactVersionResponse {
  'versionMeta'?: (_verdor_core_v1_ArtifactVersionSummary | null);
  'files'?: (_verdor_core_v1_ArtifactVersionFile)[];
}

export interface GetArtifactVersionResponse__Output {
  'versionMeta': (_verdor_core_v1_ArtifactVersionSummary__Output | null);
  'files': (_verdor_core_v1_ArtifactVersionFile__Output)[];
}
