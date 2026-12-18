// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface QuotaThresholdNotice {
  'providerId'?: (string);
  'displayName'?: (string);
  'windowId'?: (string);
  'usedPercent'?: (number | string);
  'resetsAtUnixMs'?: (number | string | Long);
  'level'?: (string);
  'accountId'?: (string);
  'accountLabel'?: (string);
}

export interface QuotaThresholdNotice__Output {
  'providerId': (string);
  'displayName': (string);
  'windowId': (string);
  'usedPercent': (number);
  'resetsAtUnixMs': (string);
  'level': (string);
  'accountId': (string);
  'accountLabel': (string);
}
