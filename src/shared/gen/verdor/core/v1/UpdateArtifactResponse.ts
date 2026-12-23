// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactSummary as _verdor_core_v1_ArtifactSummary, ArtifactSummary__Output as _verdor_core_v1_ArtifactSummary__Output } from '../../../verdor/core/v1/ArtifactSummary';
import type { ArtifactVersionSummary as _verdor_core_v1_ArtifactVersionSummary, ArtifactVersionSummary__Output as _verdor_core_v1_ArtifactVersionSummary__Output } from '../../../verdor/core/v1/ArtifactVersionSummary';
import type { ArtifactVersionFile as _verdor_core_v1_ArtifactVersionFile, ArtifactVersionFile__Output as _verdor_core_v1_ArtifactVersionFile__Output } from '../../../verdor/core/v1/ArtifactVersionFile';
import type { Long } from '@grpc/proto-loader';

export interface UpdateArtifactResponse {
  'artifact'?: (_verdor_core_v1_ArtifactSummary | null);
  'versionMeta'?: (_verdor_core_v1_ArtifactVersionSummary | null);
  'files'?: (_verdor_core_v1_ArtifactVersionFile)[];
  'conflict'?: (boolean);
  'latestVersion'?: (number | string | Long);
  'changedPaths'?: (string)[];
}

export interface UpdateArtifactResponse__Output {
  'artifact': (_verdor_core_v1_ArtifactSummary__Output | null);
  'versionMeta': (_verdor_core_v1_ArtifactVersionSummary__Output | null);
  'files': (_verdor_core_v1_ArtifactVersionFile__Output)[];
  'conflict': (boolean);
  'latestVersion': (string);
  'changedPaths': (string)[];
}
