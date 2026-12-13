// Original file: proto/verdor/core/v1/session.proto

export const ContinuationMode = {
  CONTINUATION_MODE_UNSPECIFIED: 'CONTINUATION_MODE_UNSPECIFIED',
  CONTINUATION_MODE_FULL_TRANSCRIPT: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
  CONTINUATION_MODE_SUMMARY: 'CONTINUATION_MODE_SUMMARY',
} as const;

export type ContinuationMode =
  | 'CONTINUATION_MODE_UNSPECIFIED'
  | 0
  | 'CONTINUATION_MODE_FULL_TRANSCRIPT'
  | 1
  | 'CONTINUATION_MODE_SUMMARY'
  | 2

export type ContinuationMode__Output = typeof ContinuationMode[keyof typeof ContinuationMode]
