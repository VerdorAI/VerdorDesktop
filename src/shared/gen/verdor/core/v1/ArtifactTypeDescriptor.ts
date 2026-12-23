// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactTypeReferenceSummary as _verdor_core_v1_ArtifactTypeReferenceSummary, ArtifactTypeReferenceSummary__Output as _verdor_core_v1_ArtifactTypeReferenceSummary__Output } from '../../../verdor/core/v1/ArtifactTypeReferenceSummary';

export interface ArtifactTypeDescriptor {
  'typeName'?: (string);
  'displayName'?: (string);
  'formatVersion'?: (number);
  'entryFile'?: (string);
  'builtin'?: (boolean);
  'providerPluginId'?: (string);
  'viewerKind'?: (string);
  'available'?: (boolean);
  'description'?: (string);
  'references'?: (_verdor_core_v1_ArtifactTypeReferenceSummary)[];
}

export interface ArtifactTypeDescriptor__Output {
  'typeName': (string);
  'displayName': (string);
  'formatVersion': (number);
  'entryFile': (string);
  'builtin': (boolean);
  'providerPluginId': (string);
  'viewerKind': (string);
  'available': (boolean);
  'description': (string);
  'references': (_verdor_core_v1_ArtifactTypeReferenceSummary__Output)[];
}
