// Original file: proto/verdor/core/v1/workspace.proto

import type { GitCommitSortOrder as _verdor_core_v1_GitCommitSortOrder, GitCommitSortOrder__Output as _verdor_core_v1_GitCommitSortOrder__Output } from '../../../verdor/core/v1/GitCommitSortOrder';

export interface ListGitCommitsRequest {
  'workspaceRoot'?: (string);
  'refFilter'?: (string);
  'searchQuery'?: (string);
  'pageSize'?: (number);
  'skip'?: (number);
  'sortOrder'?: (_verdor_core_v1_GitCommitSortOrder);
}

export interface ListGitCommitsRequest__Output {
  'workspaceRoot': (string);
  'refFilter': (string);
  'searchQuery': (string);
  'pageSize': (number);
  'skip': (number);
  'sortOrder': (_verdor_core_v1_GitCommitSortOrder__Output);
}
