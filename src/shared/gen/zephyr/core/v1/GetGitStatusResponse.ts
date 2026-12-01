// Original file: proto/zephyr/core/v1/workspace.proto

import type { GitFileChange as _zephyr_core_v1_GitFileChange, GitFileChange__Output as _zephyr_core_v1_GitFileChange__Output } from '../../../zephyr/core/v1/GitFileChange';

export interface GetGitStatusResponse {
  'isGitRepo'?: (boolean);
  'branch'?: (string);
  'headCommit'?: (string);
  'dirty'?: (boolean);
  'ahead'?: (number);
  'behind'?: (number);
  'changes'?: (_zephyr_core_v1_GitFileChange)[];
}

export interface GetGitStatusResponse__Output {
  'isGitRepo': (boolean);
  'branch': (string);
  'headCommit': (string);
  'dirty': (boolean);
  'ahead': (number);
  'behind': (number);
  'changes': (_zephyr_core_v1_GitFileChange__Output)[];
}
