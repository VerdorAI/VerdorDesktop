// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface SuggestRepoDescriptionResponse {
  'suggestedDescription'?: (string);
  'revision'?: (number | string | Long);
}

export interface SuggestRepoDescriptionResponse__Output {
  'suggestedDescription': (string);
  'revision': (string);
}
