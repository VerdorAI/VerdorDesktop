// Original file: proto/verdor/core/v1/callback.proto

import type { WorkspaceDiffFileUpdate as _verdor_core_v1_WorkspaceDiffFileUpdate, WorkspaceDiffFileUpdate__Output as _verdor_core_v1_WorkspaceDiffFileUpdate__Output } from '../../../verdor/core/v1/WorkspaceDiffFileUpdate';
import type { Long } from '@grpc/proto-loader';

export interface WorkspaceDiffChangedCallback {
  'workspaceRoot'?: (string);
  'revision'?: (number | string | Long);
  'gitMetaChanged'?: (boolean);
  'changedPaths'?: (string)[];
  'fileUpdates'?: (_verdor_core_v1_WorkspaceDiffFileUpdate)[];
  'overflow'?: (boolean);
  'branch'?: (string);
  'headCommit'?: (string);
  'ahead'?: (number);
  'behind'?: (number);
  'hasGitSummary'?: (boolean);
}

export interface WorkspaceDiffChangedCallback__Output {
  'workspaceRoot': (string);
  'revision': (string);
  'gitMetaChanged': (boolean);
  'changedPaths': (string)[];
  'fileUpdates': (_verdor_core_v1_WorkspaceDiffFileUpdate__Output)[];
  'overflow': (boolean);
  'branch': (string);
  'headCommit': (string);
  'ahead': (number);
  'behind': (number);
  'hasGitSummary': (boolean);
}
