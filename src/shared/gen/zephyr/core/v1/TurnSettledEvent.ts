// Original file: proto/zephyr/core/v1/session.proto

import type { TurnStatus as _zephyr_core_v1_TurnStatus, TurnStatus__Output as _zephyr_core_v1_TurnStatus__Output } from '../../../zephyr/core/v1/TurnStatus';
import type { UsageMetrics as _zephyr_core_v1_UsageMetrics, UsageMetrics__Output as _zephyr_core_v1_UsageMetrics__Output } from '../../../zephyr/core/v1/UsageMetrics';

export interface TurnSettledEvent {
  'status'?: (_zephyr_core_v1_TurnStatus);
  'errorMessage'?: (string);
  'turnUsage'?: (_zephyr_core_v1_UsageMetrics | null);
  'undoCount'?: (number);
}

export interface TurnSettledEvent__Output {
  'status': (_zephyr_core_v1_TurnStatus__Output);
  'errorMessage': (string);
  'turnUsage': (_zephyr_core_v1_UsageMetrics__Output | null);
  'undoCount': (number);
}
