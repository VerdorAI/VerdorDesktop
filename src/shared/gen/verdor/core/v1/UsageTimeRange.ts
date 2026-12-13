// Original file: proto/verdor/core/v1/usage.proto

export const UsageTimeRange = {
  USAGE_TIME_RANGE_UNSPECIFIED: 'USAGE_TIME_RANGE_UNSPECIFIED',
  USAGE_TIME_RANGE_7D: 'USAGE_TIME_RANGE_7D',
  USAGE_TIME_RANGE_30D: 'USAGE_TIME_RANGE_30D',
  USAGE_TIME_RANGE_ALL: 'USAGE_TIME_RANGE_ALL',
} as const;

export type UsageTimeRange =
  | 'USAGE_TIME_RANGE_UNSPECIFIED'
  | 0
  | 'USAGE_TIME_RANGE_7D'
  | 1
  | 'USAGE_TIME_RANGE_30D'
  | 2
  | 'USAGE_TIME_RANGE_ALL'
  | 3

export type UsageTimeRange__Output = typeof UsageTimeRange[keyof typeof UsageTimeRange]
