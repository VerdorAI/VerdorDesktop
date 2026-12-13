// Original file: proto/verdor/core/v1/usage.proto

export const QuotaPacingState = {
  QUOTA_PACING_STATE_UNSPECIFIED: 'QUOTA_PACING_STATE_UNSPECIFIED',
  QUOTA_PACING_STATE_STEADY: 'QUOTA_PACING_STATE_STEADY',
  QUOTA_PACING_STATE_FAST: 'QUOTA_PACING_STATE_FAST',
  QUOTA_PACING_STATE_CRITICAL: 'QUOTA_PACING_STATE_CRITICAL',
} as const;

export type QuotaPacingState =
  | 'QUOTA_PACING_STATE_UNSPECIFIED'
  | 0
  | 'QUOTA_PACING_STATE_STEADY'
  | 1
  | 'QUOTA_PACING_STATE_FAST'
  | 2
  | 'QUOTA_PACING_STATE_CRITICAL'
  | 3

export type QuotaPacingState__Output = typeof QuotaPacingState[keyof typeof QuotaPacingState]
