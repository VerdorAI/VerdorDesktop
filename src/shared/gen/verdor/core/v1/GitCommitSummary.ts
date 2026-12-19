// Original file: proto/verdor/core/v1/workspace.proto

import type { GitRefDecoration as _verdor_core_v1_GitRefDecoration, GitRefDecoration__Output as _verdor_core_v1_GitRefDecoration__Output } from '../../../verdor/core/v1/GitRefDecoration';
import type { Long } from '@grpc/proto-loader';

export interface GitCommitSummary {
  'hash'?: (string);
  'shortHash'?: (string);
  'parentHashes'?: (string)[];
  'subject'?: (string);
  'authorName'?: (string);
  'authorEmail'?: (string);
  'authorTimeUnix'?: (number | string | Long);
  'refs'?: (_verdor_core_v1_GitRefDecoration)[];
  'isHead'?: (boolean);
}

export interface GitCommitSummary__Output {
  'hash': (string);
  'shortHash': (string);
  'parentHashes': (string)[];
  'subject': (string);
  'authorName': (string);
  'authorEmail': (string);
  'authorTimeUnix': (string);
  'refs': (_verdor_core_v1_GitRefDecoration__Output)[];
  'isHead': (boolean);
}
