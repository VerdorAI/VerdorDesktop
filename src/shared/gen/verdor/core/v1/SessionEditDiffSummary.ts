// Original file: proto/verdor/core/v1/common.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionEditDiffSummary {
  'additions'?: (number);
  'deletions'?: (number);
  'filesChanged'?: (number);
  'updatedUnixMs'?: (number | string | Long);
}

export interface SessionEditDiffSummary__Output {
  'additions': (number);
  'deletions': (number);
  'filesChanged': (number);
  'updatedUnixMs': (string);
}
