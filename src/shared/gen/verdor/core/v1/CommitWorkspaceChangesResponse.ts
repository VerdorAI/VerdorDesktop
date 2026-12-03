// Original file: proto/verdor/core/v1/workspace.proto

import type { GetGitStatusResponse as _verdor_core_v1_GetGitStatusResponse, GetGitStatusResponse__Output as _verdor_core_v1_GetGitStatusResponse__Output } from '../../../verdor/core/v1/GetGitStatusResponse';

export interface CommitWorkspaceChangesResponse {
  'commitHash'?: (string);
  'status'?: (_verdor_core_v1_GetGitStatusResponse | null);
}

export interface CommitWorkspaceChangesResponse__Output {
  'commitHash': (string);
  'status': (_verdor_core_v1_GetGitStatusResponse__Output | null);
}
