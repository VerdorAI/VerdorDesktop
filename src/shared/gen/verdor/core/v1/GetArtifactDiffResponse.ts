// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactDiffEntry as _verdor_core_v1_ArtifactDiffEntry, ArtifactDiffEntry__Output as _verdor_core_v1_ArtifactDiffEntry__Output } from '../../../verdor/core/v1/ArtifactDiffEntry';
import type { Long } from '@grpc/proto-loader';

export interface GetArtifactDiffResponse {
  'artifactId'?: (string);
  'fromVersion'?: (number | string | Long);
  'toVersion'?: (number | string | Long);
  'entries'?: (_verdor_core_v1_ArtifactDiffEntry)[];
  'changedPaths'?: (string)[];
}

export interface GetArtifactDiffResponse__Output {
  'artifactId': (string);
  'fromVersion': (string);
  'toVersion': (string);
  'entries': (_verdor_core_v1_ArtifactDiffEntry__Output)[];
  'changedPaths': (string)[];
}
