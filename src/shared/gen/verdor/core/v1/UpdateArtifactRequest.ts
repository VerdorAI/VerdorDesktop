// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactFileInput as _verdor_core_v1_ArtifactFileInput, ArtifactFileInput__Output as _verdor_core_v1_ArtifactFileInput__Output } from '../../../verdor/core/v1/ArtifactFileInput';
import type { ArtifactTextEdit as _verdor_core_v1_ArtifactTextEdit, ArtifactTextEdit__Output as _verdor_core_v1_ArtifactTextEdit__Output } from '../../../verdor/core/v1/ArtifactTextEdit';
import type { Long } from '@grpc/proto-loader';

export interface UpdateArtifactRequest {
  'artifactId'?: (string);
  'baseVersion'?: (number | string | Long);
  'sessionId'?: (string);
  'title'?: (string);
  'note'?: (string);
  'replaceAllFiles'?: (boolean);
  'files'?: (_verdor_core_v1_ArtifactFileInput)[];
  'edits'?: (_verdor_core_v1_ArtifactTextEdit)[];
  'deletePaths'?: (string)[];
  'linkedExpectedSha256'?: (string);
}

export interface UpdateArtifactRequest__Output {
  'artifactId': (string);
  'baseVersion': (string);
  'sessionId': (string);
  'title': (string);
  'note': (string);
  'replaceAllFiles': (boolean);
  'files': (_verdor_core_v1_ArtifactFileInput__Output)[];
  'edits': (_verdor_core_v1_ArtifactTextEdit__Output)[];
  'deletePaths': (string)[];
  'linkedExpectedSha256': (string);
}
