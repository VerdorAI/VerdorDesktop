// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactTypeReferenceSummary as _verdor_core_v1_ArtifactTypeReferenceSummary, ArtifactTypeReferenceSummary__Output as _verdor_core_v1_ArtifactTypeReferenceSummary__Output } from '../../../verdor/core/v1/ArtifactTypeReferenceSummary';

export interface GetArtifactTypeGuidanceResponse {
  'typeName'?: (string);
  'formatVersion'?: (number);
  'guidanceMarkdown'?: (string);
  'referenceName'?: (string);
  'referenceMarkdown'?: (string);
  'references'?: (_verdor_core_v1_ArtifactTypeReferenceSummary)[];
}

export interface GetArtifactTypeGuidanceResponse__Output {
  'typeName': (string);
  'formatVersion': (number);
  'guidanceMarkdown': (string);
  'referenceName': (string);
  'referenceMarkdown': (string);
  'references': (_verdor_core_v1_ArtifactTypeReferenceSummary__Output)[];
}
