// Original file: proto/verdor/core/v1/workspace.proto

import type { GitFileChange as _verdor_core_v1_GitFileChange, GitFileChange__Output as _verdor_core_v1_GitFileChange__Output } from '../../../verdor/core/v1/GitFileChange';

export interface GetGitStatusResponse {
  'isGitRepo'?: (boolean);
  'branch'?: (string);
  'headCommit'?: (string);
  'dirty'?: (boolean);
  'ahead'?: (number);
  'behind'?: (number);
  'changes'?: (_verdor_core_v1_GitFileChange)[];
}

export interface GetGitStatusResponse__Output {
  'isGitRepo': (boolean);
  'branch': (string);
  'headCommit': (string);
  'dirty': (boolean);
  'ahead': (number);
  'behind': (number);
  'changes': (_verdor_core_v1_GitFileChange__Output)[];
}
