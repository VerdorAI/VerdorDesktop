// Original file: proto/verdor/core/v1/workspace.proto

import type { GitCommitSummary as _verdor_core_v1_GitCommitSummary, GitCommitSummary__Output as _verdor_core_v1_GitCommitSummary__Output } from '../../../verdor/core/v1/GitCommitSummary';
import type { GitCommitFileChange as _verdor_core_v1_GitCommitFileChange, GitCommitFileChange__Output as _verdor_core_v1_GitCommitFileChange__Output } from '../../../verdor/core/v1/GitCommitFileChange';
import type { Long } from '@grpc/proto-loader';

export interface GetGitCommitDetailResponse {
  'commit'?: (_verdor_core_v1_GitCommitSummary | null);
  'body'?: (string);
  'committerName'?: (string);
  'committerEmail'?: (string);
  'committerTimeUnix'?: (number | string | Long);
  'files'?: (_verdor_core_v1_GitCommitFileChange)[];
  'filesTruncated'?: (boolean);
}

export interface GetGitCommitDetailResponse__Output {
  'commit': (_verdor_core_v1_GitCommitSummary__Output | null);
  'body': (string);
  'committerName': (string);
  'committerEmail': (string);
  'committerTimeUnix': (string);
  'files': (_verdor_core_v1_GitCommitFileChange__Output)[];
  'filesTruncated': (boolean);
}
