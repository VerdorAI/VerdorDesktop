// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface WatchNoticesRequest {
  'afterNoticeId'?: (number | string | Long);
}

export interface WatchNoticesRequest__Output {
  'afterNoticeId': (string);
}
