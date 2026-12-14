// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface ConfigChangedNotice {
  'scope'?: (string);
  'revision'?: (number | string | Long);
}

export interface ConfigChangedNotice__Output {
  'scope': (string);
  'revision': (string);
}
