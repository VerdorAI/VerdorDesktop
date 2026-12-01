// Original file: proto/zephyr/core/v1/session.proto

import type { UsageMetrics as _zephyr_core_v1_UsageMetrics, UsageMetrics__Output as _zephyr_core_v1_UsageMetrics__Output } from '../../../zephyr/core/v1/UsageMetrics';

export interface UsageUpdatedEvent {
  'turnUsage'?: (_zephyr_core_v1_UsageMetrics | null);
  'sessionTotal'?: (_zephyr_core_v1_UsageMetrics | null);
}

export interface UsageUpdatedEvent__Output {
  'turnUsage': (_zephyr_core_v1_UsageMetrics__Output | null);
  'sessionTotal': (_zephyr_core_v1_UsageMetrics__Output | null);
}
