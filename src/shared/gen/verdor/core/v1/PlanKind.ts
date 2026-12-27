// Original file: proto/verdor/core/v1/session.proto

export const PlanKind = {
  PLAN_KIND_UNSPECIFIED: 'PLAN_KIND_UNSPECIFIED',
  PLAN_KIND_CHECKLIST: 'PLAN_KIND_CHECKLIST',
  PLAN_KIND_MARKDOWN: 'PLAN_KIND_MARKDOWN',
} as const;

export type PlanKind =
  | 'PLAN_KIND_UNSPECIFIED'
  | 0
  | 'PLAN_KIND_CHECKLIST'
  | 1
  | 'PLAN_KIND_MARKDOWN'
  | 2

export type PlanKind__Output = typeof PlanKind[keyof typeof PlanKind]
