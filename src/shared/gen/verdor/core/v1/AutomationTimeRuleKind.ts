// Original file: proto/verdor/core/v1/automation.proto

export const AutomationTimeRuleKind = {
  AUTOMATION_TIME_RULE_KIND_UNSPECIFIED: 'AUTOMATION_TIME_RULE_KIND_UNSPECIFIED',
  AUTOMATION_TIME_RULE_KIND_AT: 'AUTOMATION_TIME_RULE_KIND_AT',
  AUTOMATION_TIME_RULE_KIND_EVERY: 'AUTOMATION_TIME_RULE_KIND_EVERY',
  AUTOMATION_TIME_RULE_KIND_CRON: 'AUTOMATION_TIME_RULE_KIND_CRON',
} as const;

export type AutomationTimeRuleKind =
  | 'AUTOMATION_TIME_RULE_KIND_UNSPECIFIED'
  | 0
  | 'AUTOMATION_TIME_RULE_KIND_AT'
  | 1
  | 'AUTOMATION_TIME_RULE_KIND_EVERY'
  | 2
  | 'AUTOMATION_TIME_RULE_KIND_CRON'
  | 3

export type AutomationTimeRuleKind__Output = typeof AutomationTimeRuleKind[keyof typeof AutomationTimeRuleKind]
