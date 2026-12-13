// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface SuggestRepoNameResponse {
  'suggestedName'?: (string);
  'revision'?: (number | string | Long);
}

export interface SuggestRepoNameResponse__Output {
  'suggestedName': (string);
  'revision': (string);
}
