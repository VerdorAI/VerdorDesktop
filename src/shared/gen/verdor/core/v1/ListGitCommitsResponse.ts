// Original file: proto/verdor/core/v1/workspace.proto

import type { GitCommitSummary as _verdor_core_v1_GitCommitSummary, GitCommitSummary__Output as _verdor_core_v1_GitCommitSummary__Output } from '../../../verdor/core/v1/GitCommitSummary';
import type { GitRefDecoration as _verdor_core_v1_GitRefDecoration, GitRefDecoration__Output as _verdor_core_v1_GitRefDecoration__Output } from '../../../verdor/core/v1/GitRefDecoration';

export interface ListGitCommitsResponse {
  'isGitRepo'?: (boolean);
  'headCommit'?: (string);
  'currentBranch'?: (string);
  'commits'?: (_verdor_core_v1_GitCommitSummary)[];
  'hasMore'?: (boolean);
  'nextSkip'?: (number);
  'isShallow'?: (boolean);
  'availableRefs'?: (_verdor_core_v1_GitRefDecoration)[];
}

export interface ListGitCommitsResponse__Output {
  'isGitRepo': (boolean);
  'headCommit': (string);
  'currentBranch': (string);
  'commits': (_verdor_core_v1_GitCommitSummary__Output)[];
  'hasMore': (boolean);
  'nextSkip': (number);
  'isShallow': (boolean);
  'availableRefs': (_verdor_core_v1_GitRefDecoration__Output)[];
}
