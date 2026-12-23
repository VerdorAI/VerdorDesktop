// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface MarkCommentsSentResponse {
  'markedThreads'?: (number);
  'sentUnixMs'?: (number | string | Long);
}

export interface MarkCommentsSentResponse__Output {
  'markedThreads': (number);
  'sentUnixMs': (string);
}
