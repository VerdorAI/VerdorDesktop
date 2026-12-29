// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ContextBreakdownSubItem {
  'key'?: (string);
  'label'?: (string);
  'kind'?: (string);
  'tokens'?: (number | string | Long);
  'itemCount'?: (number);
  'activeCount'?: (number);
}

export interface ContextBreakdownSubItem__Output {
  'key': (string);
  'label': (string);
  'kind': (string);
  'tokens': (string);
  'itemCount': (number);
  'activeCount': (number);
}
