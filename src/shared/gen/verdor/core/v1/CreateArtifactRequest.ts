// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactFileInput as _verdor_core_v1_ArtifactFileInput, ArtifactFileInput__Output as _verdor_core_v1_ArtifactFileInput__Output } from '../../../verdor/core/v1/ArtifactFileInput';

export interface CreateArtifactRequest {
  'projectId'?: (string);
  'sessionId'?: (string);
  'title'?: (string);
  'typeName'?: (string);
  'note'?: (string);
  'files'?: (_verdor_core_v1_ArtifactFileInput)[];
  'linkedMountId'?: (string);
  'linkedRelativePath'?: (string);
}

export interface CreateArtifactRequest__Output {
  'projectId': (string);
  'sessionId': (string);
  'title': (string);
  'typeName': (string);
  'note': (string);
  'files': (_verdor_core_v1_ArtifactFileInput__Output)[];
  'linkedMountId': (string);
  'linkedRelativePath': (string);
}
