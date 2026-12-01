// Original file: proto/zephyr/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface BackgroundHeartbeatEvent {
  'daemonEpoch'?: (string);
  'latestOffset'?: (number | string | Long);
}

export interface BackgroundHeartbeatEvent__Output {
  'daemonEpoch': (string);
  'latestOffset': (string);
}
