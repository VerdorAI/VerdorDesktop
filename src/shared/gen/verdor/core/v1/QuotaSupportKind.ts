// Original file: proto/verdor/core/v1/usage.proto

export const QuotaSupportKind = {
  QUOTA_SUPPORT_KIND_UNSPECIFIED: 'QUOTA_SUPPORT_KIND_UNSPECIFIED',
  QUOTA_SUPPORT_KIND_LIVE_PLAN: 'QUOTA_SUPPORT_KIND_LIVE_PLAN',
  QUOTA_SUPPORT_KIND_PAY_AS_YOU_GO: 'QUOTA_SUPPORT_KIND_PAY_AS_YOU_GO',
  QUOTA_SUPPORT_KIND_LOCAL_ONLY: 'QUOTA_SUPPORT_KIND_LOCAL_ONLY',
} as const;

export type QuotaSupportKind =
  | 'QUOTA_SUPPORT_KIND_UNSPECIFIED'
  | 0
  | 'QUOTA_SUPPORT_KIND_LIVE_PLAN'
  | 1
  | 'QUOTA_SUPPORT_KIND_PAY_AS_YOU_GO'
  | 2
  | 'QUOTA_SUPPORT_KIND_LOCAL_ONLY'
  | 3

export type QuotaSupportKind__Output = typeof QuotaSupportKind[keyof typeof QuotaSupportKind]
