// Original file: proto/verdor/core/v1/session.proto

import type { SessionTagDefinition as _verdor_core_v1_SessionTagDefinition, SessionTagDefinition__Output as _verdor_core_v1_SessionTagDefinition__Output } from '../../../verdor/core/v1/SessionTagDefinition';

export interface MergeTagDefinitionsResponse {
  'targetTag'?: (_verdor_core_v1_SessionTagDefinition | null);
  'mergedTagCount'?: (number);
  'affectedSessionCount'?: (number);
  'affectedRepoCount'?: (number);
}

export interface MergeTagDefinitionsResponse__Output {
  'targetTag': (_verdor_core_v1_SessionTagDefinition__Output | null);
  'mergedTagCount': (number);
  'affectedSessionCount': (number);
  'affectedRepoCount': (number);
}
