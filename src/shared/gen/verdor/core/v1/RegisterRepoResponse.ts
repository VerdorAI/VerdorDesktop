// Original file: proto/verdor/core/v1/project.proto

import type { RegisteredRepo as _verdor_core_v1_RegisteredRepo, RegisteredRepo__Output as _verdor_core_v1_RegisteredRepo__Output } from '../../../verdor/core/v1/RegisteredRepo';

export interface RegisterRepoResponse {
  'repo'?: (_verdor_core_v1_RegisteredRepo | null);
  'descriptionPending'?: (boolean);
}

export interface RegisterRepoResponse__Output {
  'repo': (_verdor_core_v1_RegisteredRepo__Output | null);
  'descriptionPending': (boolean);
}
