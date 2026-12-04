// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ListSessionMessagesRequest {
  'sessionId'?: (string);
  'beforeSeq'?: (number | string | Long);
  'limit'?: (number);
}

export interface ListSessionMessagesRequest__Output {
  'sessionId': (string);
  'beforeSeq': (string);
  'limit': (number);
}
